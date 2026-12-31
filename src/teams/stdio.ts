// Hook stdin is one document. MCP stdin is newline-delimited JSON. Never
// write diagnostics or unrelated CLI output to either protocol's stdout.
import { statSync } from "node:fs";
import type { Readable } from "node:stream";
import { fields } from "../platform/fields.ts";
import { standalone } from "../platform/processes.ts";
import { envOn } from "../platform/worker-env.ts";
import type { Loaded, Options } from "./leads.ts";
import { protocol } from "./protocol.ts";

const limit = 64 * 1024;
const decode = (raw: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
type Write = (line: string, signal?: AbortSignal) => Promise<void>;

// A worker's harness has the same hooks and server registered as its lead's. They answer nothing
// there: a worker reads and sends its mail with commands in its own shell.
const worker = (options?: Options) => envOn(options?.env ?? process.env, "ROUTR_WORKER") === "1";

// One hook event of a lead harness, on standard input: `lead` is its entry of the lead table, loaded.
export async function teamHook(lead: Loaded, cwd: string, input: Readable, write: Write, options?: Options) {
  return readHook(input, write, async (event, deliver) => {
    // Ignore events from older registrations before opening a project or touching the store. A tool call's
    // event is for a harness whose server is held by one session: its calls name no session (the lead table).
    const name = fields(event).hook_event_name;
    if (worker(options) || name !== "SessionStart" && name !== "UserPromptSubmit" && name !== "SessionEnd" && name !== "Stop" &&
      !(name === "PreToolUse" && !lead.shared)) return;
    return lead.endpoints.hook(cwd, event, deliver, options);
  });
}
async function readHook(input: Readable, write: Write, respond: (event: unknown, deliver: (result: object) => Promise<void>) => Promise<unknown>) {
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of input) {
      length += chunk.length;
      if (length > limit) return;
      chunks.push(chunk);
    }
    const event = decode(Buffer.concat(chunks));
    await respond(event, result => write(JSON.stringify(result) + "\n"));
  } catch { /* An unreadable event gets no response. */ }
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
  return stdio(input, write, async () => {
    let server;
    try { if (!worker(options)) server = await lead.endpoints.server(cwd, options); } catch { /* no lead here */ }
    return protocol(server, lead.shared, outlived);
  });
}
async function stdio(input: Readable, write: Write, open: () => Promise<ReturnType<typeof protocol>>) {
  // Keep reading while a request waits for startup or the mailbox.
  // Reading EOF promptly lets us cancel pending work when the client disconnects.
  const controller = new AbortController(), { signal } = controller;
  const opening = open();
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
    return opening.then(server => server.close());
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
          const server = await opening;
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
