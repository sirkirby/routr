import { expect, test } from "bun:test";
import { paneView, waitForShell } from "../../src/platform/herdr.ts";

test("a direct pane client must supply valid process data before two settled shell prompts count", async () => {
  const valid = { shell_pid: 1, foreground_processes: [{ pid: 1, name: "bash" }] };
  for (const malformed of [
    { shell_pid: "1", foreground_processes: [{ pid: "1", name: "bash" }] },
    { shell_pid: 1, foreground_processes: [null] },
  ]) {
    let reads = 0;
    const pane = paneView(async ([, action]) => ({ ok: true, data: { result: action === "read" ? "$ " :
      { process_info: ++reads <= 2 ? malformed : valid } } }), "w1:p1");
    const result = await waitForShell(pane, { sleep: async () => {}, remaining() {
      if (reads > 4) throw new Error("the valid process list did not recover");
      return 500;
    } });
    expect(result).toMatchObject({ ok: true, name: "bash" });
    expect(reads).toBe(4);
  }
});
