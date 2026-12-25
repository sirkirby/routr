// Hook stdin is one document. MCP stdin is newline-delimited JSON. Never
// write diagnostics or unrelated CLI output to either protocol's stdout.
import type { Readable } from "node:stream";
import { claudeSession } from "./claude-session.ts";
import { claudeProtocol, hookResponse } from "./claude-protocol.ts";

const limit = 64 * 1024;
const decode = (raw: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
type Write = (line: string) => Promise<void>;
type Options = Parameters<typeof claudeSession>[1];

export async function claudeHook(cwd: string, input: Readable, write: Write, options?: Options) {
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of input) {
      length += chunk.length;
      if (length > limit) return;
      chunks.push(chunk);
    }
    const event = decode(Buffer.concat(chunks));
    const result = await hookResponse(await claudeSession(cwd, options), event);
    if (result) await write(JSON.stringify(result) + "\n");
  } catch { /* No hook response means no new authority. */ }
}

export async function claudeStdio(cwd: string, input: Readable, write: Write, options?: Options) {
  const endpoint = await claudeSession(cwd, options).catch(() => undefined);
  const server = claudeProtocol(endpoint);
  const close = () => server.close();
  input.once("end", close);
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
        let request: unknown;
        try {
          if (size > limit) throw new Error();
          request = decode(frame.subarray(0, size));
        } catch {
          size = 0;
          await write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
          continue;
        }
        size = 0;
        const result = await server.respond(request);
        if (result) await write(JSON.stringify(result) + "\n");
      }
    }
  } catch { /* A failed stream cannot be retried as a second call. */ }
  finally {
    await close();
    input.off("end", close);
    input.off("close", close);
  }
}
