// Hook stdin is one document. MCP stdin is newline-delimited JSON. Never
// write diagnostics or unrelated CLI output to either protocol's stdout.
import type { Readable } from "node:stream";
import { envOn } from "../platform/worker-env.ts";
import { leadHarness, type Options } from "./leads.ts";
import { protocol } from "./protocol.ts";

const limit = 64 * 1024;
const decode = (raw: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
type Write = (line: string, signal?: AbortSignal) => Promise<void>;

// A worker's harness has the same hooks and server registered as its lead's. They answer nothing
// there: a worker reads and sends its mail with commands in its own shell.
const worker = (options?: Options) => envOn(options?.env ?? process.env, "ROUTR_WORKER") === "1";

// One hook event of a lead harness, on standard input: `harness` is its key in the lead table.
export async function teamHook(harness: string, cwd: string, input: Readable, write: Write, options?: Options) {
  return readHook(input, write, async (event, deliver) => {
    if (worker(options)) return;
    return (await leadHarness(harness)!.endpoints()).hook(cwd, event, deliver, options);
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
  } catch { /* No hook response means no new authority. */ }
}

// The tool server of a lead harness, on standard input and output.
export async function teamServer(harness: string, cwd: string, input: Readable, write: Write, options?: Options) {
  // Loaded before the first byte is read: a request that arrives with the end of input is answered only if
  // the server opened in the same turn, and a load in between would lose it. A stream that fails during the
  // load is heard here, and ends the server quietly once it is read below.
  input.on("error", () => {});
  const lead = leadHarness(harness)!, endpoints = await lead.endpoints();
  return stdio(input, write, async (signal) => {
    let server;
    try { if (!worker(options)) server = await endpoints.server(cwd, options, signal); } catch { /* no lead here */ }
    return protocol(server, lead.proof === "call");
  });
}
async function stdio(input: Readable, write: Write, open: (signal: AbortSignal) => Promise<ReturnType<typeof protocol>>) {
  // Keep reading while a request waits for startup or the mailbox.
  // Pausing reads inside a request also delays EOF, which revokes authority.
  const controller = new AbortController(), { signal } = controller;
  const opening = open(signal);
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
