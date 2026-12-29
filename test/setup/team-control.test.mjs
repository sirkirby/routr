import { expect, test } from "bun:test";
import { teamCommand } from "../../src/setup/team-control.ts";

// `routr team` with stand-in installers: what each harness's own settings hold is its installer's test.
function fixture({ unready = {}, fail = [] } = {}) {
  const calls = [], out = [];
  const run = (...args) => teamCommand(args, {
    installer: async (harness) => ({
      configure: async (action) => { calls.push(harness + " " + action); return { ok: !fail.includes(harness), text: action + " done" }; },
    }),
    unready: async (harness) => unready[harness],
    print: (line) => out.push((line.ok ? "" : "! ") + line.text),
  });
  return { run, calls, out };
}

test("a team setting covers every lead harness, a name narrows it to one, and enable takes the ones that are ready", async () => {
  const all = fixture();
  expect(await all.run("status")).toBe(0);
  expect(all.out).toEqual(["Claude Code: status done", "Codex: status done"]);
  expect(await all.run("disable", "codex")).toBe(0);
  expect(all.calls).toEqual(["claude status", "codex status", "codex disable"]);
  // Not a setting: the caller says how the command is used.
  for (const args of [["enable", "nothing"], ["status", "codex", "claude"], ["exclude", "codex"], ["remove"], []])
    expect(await all.run(...args)).toBeUndefined();
  expect(all.calls).toHaveLength(3);

  const one = fixture({ unready: { codex: "`codex` was not found on PATH" } });
  expect(await one.run("enable")).toBe(0);
  expect([one.calls, one.out]).toEqual([["claude enable"], ["Claude Code: enable done", "Codex: left as it is, `codex` was not found on PATH."]]);
  // Named, the same harness is a failure; and disable never asks whether a harness is ready.
  expect(await one.run("enable", "codex")).toBe(1);
  expect(one.out.at(-1)).toBe("! Codex: not registered, `codex` was not found on PATH.");
  expect(await one.run("disable")).toBe(0);
  expect(one.calls).toEqual(["claude enable", "claude disable", "codex disable"]);

  const none = fixture({ unready: { claude: "not signed in", codex: "not signed in" } });
  expect(await none.run("enable")).toBe(1);
  expect(none.calls).toEqual([]);
  // One harness's failure leaves the other's setting done, and the exit says so.
  const broken = fixture({ fail: ["claude"] });
  expect(await broken.run("disable")).toBe(1);
  expect([broken.calls, broken.out]).toEqual([["claude disable", "codex disable"], ["! Claude Code: disable done", "Codex: disable done"]]);
});
