// Hook stdin is one document. MCP stdin is newline-delimited JSON. Never
// write diagnostics or unrelated CLI output to either protocol's stdout.
import { statSync } from "node:fs";
import type { Readable } from "node:stream";
import { fields } from "../platform/fields.ts";
import { standalone } from "../platform/processes.ts";
import { envOn } from "../platform/worker-env.ts";
import { hookLimit, type Loaded, type Options } from "./leads.ts";
import { protocol } from "./protocol.ts";

const limit = 64 * 1024;
const decode = (raw: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
type Write = (line: string, signal?: AbortSignal) => Promise<void>;

// A worker's harness has the same hooks and server registered as its lead's. They answer nothing
// there: a worker reads and sends its mail with commands in its own shell.
const worker = (options?: Options) => envOn(options?.env ?? process.env, "ROUTR_WORKER") === "1";

// One hook event of a lead harness, on standard input: `lead` is its entry of the lead table, loaded.
export async function teamHook(lead: Loaded, cwd: string, input: Readable, write: Write, options?: Options) {
  // Until we have read the event it could be the three-second Codex end hook.
  const start = performance.now(), regular = start + hookLimit.waitMs, shortest = lead.endHookMs ? start + lead.endHookMs : regular;
  const timer = setTimeout(() => input.destroy(), shortest - start);
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of input) {
      length += chunk.length;
      if (length > limit || performance.now() >= shortest) return;
      chunks.push(chunk);
    }
    clearTimeout(timer);
    if (performance.now() >= shortest) return;
    const event = decode(Buffer.concat(chunks));
    // Ignore events from older registrations before opening a project or touching the store. A tool call's
    // event is for a harness whose server is held by one session: its calls name no session (the lead table).
    const name = fields(event).hook_event_name;
    if (worker(options) || name !== "SessionStart" && name !== "UserPromptSubmit" && name !== "SessionEnd" && name !== "Stop" &&
      !(name === "PreToolUse" && !lead.shared)) return;
    const deadline = name === "SessionEnd" ? shortest : regular;
    await lead.endpoints.hook(cwd, event, async result => {
      if (performance.now() >= deadline) throw new Error("hook expired");
      await write(JSON.stringify(result) + "\n");
    }, { ...options, deadline });
  } catch { /* An unreadable or late event gets no response. */ }
  finally { clearTimeout(timer); }
}

// The file a program runs from, as it is on disk now. An update, a reinstall or a removal changes it, and a tool
// server started before that goes on running the routr it started with for as long as its harness keeps it: hooks
// and shell commands start the installed one each time, and what that writes an older one may refuse to read.
// A change of the file is all this can see: not whether the routr behind it differs. A build run from source has
// the runtime as its program, which says nothing of routr, so it does not look.
// A file that cannot be looked at (a folder above it closed to this user) is neither changed nor gone: unknown.
const onDisk = (path: string) => {
  try { const s = statSync(path); return `${s.ino} ${s.size} ${s.mtimeMs}`; }
  catch (e) { return (e as NodeJS.ErrnoException)?.code === "ENOENT" ? "gone" : undefined; }
};

// The tool server of a lead harness, on standard input and output.
export async function teamServer(lead: Loaded, cwd: string, input: Readable, write: Write, options?: Options) {
  const program = options?.program ?? (standalone() ? process.execPath : ""), started = program ? onDisk(program) : undefined;
  const outlived = () => { const now = started === undefined || started === "gone" ? undefined : onDisk(program); return now !== undefined && now !== started; };
  // The handshake needs no project. Only opening the connection for tools
  // does, once per stream, after discovery or initialization.
  return stdio(input, write, protocol({
    async connect(signal) {
      if (worker(options) || signal.aborted) return;
      try {
        const server = await lead.endpoints.server(cwd, options);
        return await server?.connect(signal);
      } catch { return; }
    },
  }, lead.shared, outlived));
}
async function stdio(input: Readable, write: Write, server: ReturnType<typeof protocol>) {
  // Keep reading while a request waits for startup or the mailbox.
  // Reading EOF promptly lets us cancel pending work when the client disconnects.
  const controller = new AbortController(), { signal } = controller;
  let closed = false, count = 0, bytes = 0, pending = Promise.resolve();
  // Only one write may be pending. Let EOF release the queue even when a
  // client has stopped draining its output pipe.
  let unblock: (() => void) | undefined;
  async function send(line: string) {
    if (closed) return;
    const abandoned = new Promise<void>(resolve => { unblock = resolve; });
    try { await Promise.race([write(line, signal), abandoned]); }
    finally { unblock = undefined; }
  }
  const close = () => {
    closed = true;
    controller.abort();
    unblock?.();
    return server.close();
  };
  input.once("close", close);
  try {
    const frame = Buffer.alloc(limit);
    let size = 0;
    for await (const chunk of input) {
      for (const byte of chunk) {
        if (byte !== 10) {
          if (size < limit) frame[size] = byte;
          size = Math.min(size + 1, limit + 1);
          continue;
        }
        // Bound the serialized queue as well as individual lines. If the
        // client outruns the pipe, withdraw the connection and pending work.
        const length = size;
        if (++count > 64 || (bytes += length) > 4 * limit) { void close(); return; }
        const raw = length > limit ? undefined : Buffer.from(frame.subarray(0, length));
        size = 0;
        pending = pending.then(async () => {
          if (closed) return;
          let request: unknown;
          try {
            if (!raw) throw new Error();
            request = decode(raw);
          } catch {
            await send(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
            return;
          }
          const result = await server.respond(request);
          if (!closed && result) await send(JSON.stringify(result) + "\n");
        }).catch(() => {
          void close();
          input.destroy();
        }).finally(() => { count--; bytes -= length; });
      }
    }
  } catch { /* A failed stream cannot be retried as a second call. */ }
  finally {
    await close();
    input.off("close", close);
    await pending;
  }
}
