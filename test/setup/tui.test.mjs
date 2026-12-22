// tui.ts: the prompts setup asks with, driven by key events on a fake terminal.
import { EventEmitter } from "node:events";
import { stripVTControlCharacters } from "node:util";
import { expect, test } from "bun:test";
import { accessibleOk, BACK, CANCEL, colourOk, createUI, unicodeOk } from "../../src/cli/tui.ts";

// A terminal routr can draw on and type into: `keys(...)` sends key presses after the prompt is drawn.
function terminal({ env = { TERM: "xterm-256color" }, platform = "darwin", colour = true, columns = 80, rows = 24 } = {}) {
  const input = new EventEmitter();
  const raw = [];
  input.setRawMode = (on) => raw.push(on);
  input.resume = () => {}; input.pause = () => {};
  let out = "";
  const output = Object.assign(new EventEmitter(), { isTTY: colour, columns, rows, write: (s) => { out += s; } });
  const ui = createUI({ input, output, env, platform, accessible: false });
  const press = (...keys) => setTimeout(() => { for (const k of keys) input.emit("keypress", typeof k === "string" && k.length === 1 ? k : undefined, typeof k === "string" ? (k.length === 1 ? { name: k === " " ? "space" : k } : { name: k }) : k); }, 0);
  // `narrow(n)`: the terminal is resized to n columns, as a person dragging the window does.
  const narrow = (n) => { output.columns = n; output.emit("resize"); };
  return { ui, press, raw, narrow, output: () => stripVTControlCharacters(out), rawOutput: () => out };
}

test("select: arrows and j/k move, a number jumps, Enter chooses; the answer collapses to one line", async () => {
  const t = terminal();
  const options = [{ value: "basic", label: "basic" }, { value: "standard", label: "standard", hint: "find something out" }, { value: "strong", label: "strong" }];
  t.press("down", "down", "up", "return");
  expect(await t.ui.select({ message: "Hardest work", options, initial: "basic" })).toBe("standard");
  expect(t.output()).toContain("◆  Hardest work");
  expect(t.output()).toContain("◇  Hardest work"); // collapsed once answered
  expect(t.output()).toContain("find something out"); // the hint of the highlighted option
  t.press("3", "return"); // a number moves to that option; Enter still chooses
  expect(await t.ui.select({ message: "Again", options, initial: "basic" })).toBe("strong");
  t.press("j", "return");
  expect(await t.ui.select({ message: "Vim keys", options, initial: "basic" })).toBe("standard");
});

test("Esc goes back one step and Ctrl+C cancels, and closing restores the terminal", async () => {
  const t = terminal();
  const options = [{ value: 1, label: "one" }];
  t.press("escape");
  expect(await t.ui.select({ message: "m", options })).toBe(BACK);
  t.press({ name: "c", ctrl: true });
  expect(await t.ui.select({ message: "m", options })).toBe(CANCEL);
  t.ui.close();
  expect(t.raw).toEqual([true, false]); // raw mode on for the prompts, off at the end
  expect(t.rawOutput().endsWith("\x1b[?25h")).toBe(true); // the grok shown again
});

test("multiselect: Space toggles, a toggles all, and a required choice says so until one is made", async () => {
  const t = terminal();
  const options = ["claude", "codex", "agy"].map((v) => ({ value: v, label: v }));
  t.press(" ", "down", "down", " ", "return");
  expect(await t.ui.multiselect({ message: "Which?", options })).toEqual(["claude", "agy"]);
  t.press("a", "a", "return", " ", "return");
  expect(await t.ui.multiselect({ message: "Which?", options, min: 1 })).toEqual(["claude"]);
  expect(t.output()).toContain("choose at least 1");
});

test("multiselect: a disabled option is shown greyed with why, is skipped by a, and says why when chosen", async () => {
  const t = terminal();
  const options = [{ value: "claude", label: "Claude Code" }, { value: "kiro", label: "Kiro", disabled: "not signed in: run `kiro-cli login`" }];
  t.press("a", "down", " ", "return");
  expect(await t.ui.multiselect({ message: "Which?", options, initial: ["kiro"], min: 1 })).toEqual(["claude"]);
  expect(t.output()).toContain("◻ Kiro (not signed in: run `kiro-cli login`)");
  expect(t.output()).toContain("Kiro: not signed in: run `kiro-cli login`"); // the refusal
});

test("search: typing filters a long list, Backspace widens it, and nothing matching is said", async () => {
  const t = terminal();
  const options = [...Array.from({ length: 230 }, (_, i) => `vendor-model-${i}`), "cursor-grok-4.6-high", "grok-4.7-high"].map((v) => ({ value: v, label: v }));
  t.press(..."4.7 hig".split(""), "return");
  expect(await t.ui.search({ message: "Model", options })).toBe("grok-4.7-high");
  expect(t.output()).toContain("(1 match)");
  expect(t.output()).toContain("…"); // a window over the long list, never all 232
  t.press(..."zzz".split(""), "return", "backspace", "backspace", "backspace", ..."grok high".split(""), "down", "return");
  expect(await t.ui.search({ message: "Model", options, pinned: [{ value: "", label: "leave it to the lead agent" }] })).toBe("grok-4.7-high");
  expect(t.output()).toContain("nothing matches");
});

test("search with typed: an id not listed is offered as typed, and never chosen by accident", async () => {
  const t = terminal();
  const options = ["fable", "opus", "sonnet"].map((v) => ({ value: v, label: v }));
  t.press(..."claude-fable-5".split(""), "return");
  expect(await t.ui.search({ message: "Model", options, typed: true })).toBe("claude-fable-5");
  expect(t.output()).toContain("as typed");
  t.press(..."opus".split(""), "return"); // a listed id comes first
  expect(await t.ui.search({ message: "Model", options, typed: true })).toBe("opus");
  t.press(..."claude-x".split(""), "return", ..."zz".split(""), "escape");
  const without = t.ui.search({ message: "Model", options }); // no typed: nothing matches, Enter says so
  expect(await without).toBe(BACK);
  expect(t.output()).toContain("nothing matches: change the search");
  const said = [], lines = ["claude-fable-5", "1", "sonn"];
  const ui = createUI({ accessible: true, ask: async (q) => { said.push(q); return lines.shift(); }, output: { write: () => {} } });
  expect(await ui.search({ message: "Model", options, typed: true })).toBe("claude-fable-5");
  expect(said[1]).toContain("1. claude-fable-5 (as typed)");
  expect(await ui.search({ message: "Model", options, typed: true })).toBe("sonnet"); // one listed match is chosen at once
  // A word that starts with a dash is a flag to the harness, never an id.
  t.press(..."-m".split(""), "return", "escape");
  expect(await t.ui.search({ message: "Model", options, typed: true })).toBe(BACK);
  // From the docs audit: Esc typed in accessible mode is a control character, never an id.
  let escSaid = "";
  const esc = ["\u001b", "b"], back = createUI({ accessible: true, ask: async () => esc.shift(), output: { write: (s) => { escSaid += s; } } });
  expect(await back.search({ message: "Model", options, typed: true })).toBe(BACK);
  expect(escSaid).toContain("nothing matches");
  expect(escSaid).not.toContain("as typed");
});

test("confirm and text: y/n answer at once, and a bad value is shown in yellow until it is fixed", async () => {
  const t = terminal();
  t.press("y");
  expect(await t.ui.confirm({ message: "Share?", initial: false })).toBe(true);
  const parse = (s) => { const n = Number(s.replace("%", "")); if (!(n >= 0 && n <= 100)) throw new Error("a share from 0% to 100%"); return n / 100; };
  t.press("2", "0", "0", "return", "backspace", "backspace", "5", "return");
  expect(await t.ui.text({ message: "Reserve", parse })).toBe(0.25);
  expect(t.output()).toContain("▲");
  expect(t.output()).toContain("a share from 0% to 100%");
});

test("the look falls back: ASCII where the terminal cannot draw it, no colour when asked, numbered questions for screen readers", () => {
  expect(unicodeOk({}, "win32")).toBe(false); // the old Windows console
  expect(unicodeOk({ WT_SESSION: "1" }, "win32")).toBe(true); // Windows Terminal
  expect(unicodeOk({ TERM: "linux" }, "linux")).toBe(false);
  expect(colourOk({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
  expect(colourOk({ isTTY: false }, {})).toBe(false);
  expect(colourOk({ isTTY: false }, { FORCE_COLOR: "1" })).toBe(true);
  expect(Boolean(accessibleOk({ ACCESSIBLE: "1" }))).toBe(true);
  expect(Boolean(accessibleOk({ ACCESSIBLE: "false" }))).toBe(false);
  expect(Boolean(accessibleOk({ TERM: "dumb" }))).toBe(true);
  const plain = terminal({ env: { NO_COLOR: "1" }, platform: "win32" });
  expect(plain.ui.glyphs.active).toBe("*");
  plain.press("return");
  return plain.ui.select({ message: "m", options: [{ value: 1, label: "one" }] }).then(() => expect(plain.rawOutput()).not.toMatch(/\x1b\[3\dm/));
});

test("accessible mode asks numbered questions line by line, and b goes back", async () => {
  const lines = ["9", "2", "b", "", "n"], asked = [];
  const ui = createUI({ accessible: true, ask: async (q) => { asked.push(q); return lines.shift(); }, output: { write: () => {} } });
  const options = [{ value: "a", label: "A" }, { value: "b", label: "B" }];
  expect(await ui.select({ message: "Pick", options, initial: "a" })).toBe("b"); // 9 is not an option: asked again, saying why
  expect(asked[0]).toContain("  1. A [current]");
  expect(await ui.select({ message: "Pick", options })).toBe(BACK);
  expect(await ui.confirm({ message: "Sure?", initial: true })).toBe(true); // Enter keeps the default
  expect(await ui.confirm({ message: "Sure?", initial: true })).toBe(false);
});

test("long lines wrap inside the gutter, at word boundaries", async () => {
  const { wrap } = await import("../../src/cli/tui.ts");
  expect(wrap("one two three four", 9)).toEqual(["one two", "three", "four"]);
  expect(wrap("a https://example.com/a/very/long/url b", 10)).toEqual(["a", "https://example.com/a/very/long/url", "b"]);
  const t = terminal({ columns: 30 });
  t.ui.line("routr can share anonymous outcomes with its maintainers once a day");
  const lines = t.output().split("\n").filter(Boolean);
  expect(lines.length).toBeGreaterThan(2);
  expect(lines.every((l) => l.startsWith("│  ") && l.length <= 30)).toBe(true);
});

// ---- Terminal UI regression cases, checked 2026-09-26: input, redraw and cancellation.
test("ACCESSIBLE=1 without a line reader given (as routr setup runs it) reads the terminal itself instead of crashing", async () => {
  const { PassThrough } = await import("node:stream");
  const input = new PassThrough();
  const ui = createUI({ env: { ACCESSIBLE: "1" }, input, output: { write: () => {}, isTTY: true, columns: 80, rows: 24 } });
  setTimeout(() => input.write("2\n"), 0);
  expect(await ui.select({ message: "Pick", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] })).toBe("b");
  ui.close();
});
test("a prompt after something else turned raw mode off and paused input (the key prompt) takes the terminal back", async () => {
  const input = new EventEmitter(), calls = [];
  input.isRaw = false; input.paused = true;
  input.setRawMode = (on) => { input.isRaw = on; calls.push(`raw ${on}`); }; input.resume = () => { input.paused = false; calls.push("resume"); }; input.pause = () => { input.paused = true; };
  const ui = createUI({ input, output: Object.assign(new EventEmitter(), { isTTY: true, columns: 80, rows: 24, write: () => {} }), env: {}, accessible: false });
  const press = (name) => setTimeout(() => input.emit("keypress", undefined, { name }), 0);
  press("return");
  expect(await ui.select({ message: "first", options: [{ value: 1, label: "one" }] })).toBe(1);
  // As the key prompt leaves it: raw mode off, input paused.
  input.setRawMode(false); input.pause(); calls.length = 0;
  press("return");
  expect(await ui.select({ message: "second", options: [{ value: 2, label: "two" }] })).toBe(2);
  expect(calls).toEqual(["raw true", "resume"]);
  expect([input.isRaw, input.paused]).toEqual([true, false]);
  ui.close();
});
test("accessible mode answers again after something else paused input (the key prompt)", async () => {
  const { PassThrough } = await import("node:stream");
  const input = new PassThrough(), output = new PassThrough();
  const ui = createUI({ input, output, env: {}, accessible: true });
  setTimeout(() => input.write("2\n"), 0);
  expect(await ui.select({ message: "first", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] })).toBe("b");
  input.pause(); // as the key prompt leaves it
  setTimeout(() => input.write("1\n"), 0);
  const answer = await Promise.race([ui.select({ message: "second", options: [{ value: "c", label: "C" }] }), new Promise((done) => setTimeout(() => done("no answer"), 300))]);
  expect(answer).toBe("c");
  ui.close();
});
test("raw mode is switched off even when writing to the terminal throws", () => {
  const input = new EventEmitter(), raw = [];
  input.setRawMode = (on) => raw.push(on); input.resume = () => {}; input.pause = () => {};
  let broken = false;
  const ui = createUI({ input, output: { isTTY: true, columns: 80, rows: 24, write: () => { if (broken) throw new Error("EPIPE"); } }, env: {}, accessible: false });
  ui.select({ message: "m", options: [{ value: 1, label: "one" }] });
  broken = true;
  ui.close();
  expect(raw).toEqual([true, false]);
});
test("after the terminal narrows, the redraw moves up over the re-wrapped frame, and a resize redraws", () => {
  const t = terminal({ columns: 80 });
  t.ui.select({ message: "A question long enough to wrap once the terminal is only thirty columns wide", options: [{ value: 1, label: "one" }, { value: 2, label: "two" }] });
  t.narrow(30);
  t.press("down");
  return new Promise((done) => setTimeout(() => {
    const ups = [...t.rawOutput().matchAll(/\x1b\[(\d+)A/g)].map((m) => Number(m[1]));
    expect(ups.at(-1)).toBeGreaterThan(6); // six rows at 80 columns; more once the long question wraps at 30
    t.press({ name: "c", ctrl: true }); done();
  }, 20));
});
test("a search on a short terminal draws a frame that fits it", async () => {
  const t = terminal({ rows: 10 });
  const options = Array.from({ length: 40 }, (_, i) => ({ value: i, label: `model-${i}` }));
  t.press("return");
  await t.ui.search({ message: "Model", options });
  const frames = t.output().split("\x1b[?2026h").filter(Boolean);
  const first = stripVTControlCharacters(frames[0] ?? t.output()).split("\n").filter(Boolean);
  expect(first.length).toBeLessThanOrEqual(10);
});
test("the spinner stays on one line however long its message, and close() stops it", async () => {
  const t = terminal({ columns: 40 });
  const spin = t.ui.spinner("Checking your harnesses, their sign-in, and your TypeSafe key");
  expect(t.output().split("\r").every((l) => stripVTControlCharacters(l).replace(/\x1b\[2K/g, "").length <= 40)).toBe(true);
  t.ui.close();
  const after = t.output().length;
  await new Promise((r) => setTimeout(r, 250));
  expect(t.output().length).toBe(after); // no ticks once closed
  spin.stop();
});
test("ASCII mode uses plain words in the help line and the caret, and Enter named 'enter' submits", async () => {
  const t = terminal({ env: { TERM: "linux" }, platform: "linux" });
  t.press({ name: "enter" });
  expect(await t.ui.select({ message: "m", options: [{ value: 1, label: "one" }] })).toBe(1);
  expect(t.output()).toContain("up/down move - enter choose - esc back");
  expect(t.output()).not.toContain("↑/↓");
});
test("a required choice cannot be met by an initial value that is not an option, and accessible mode says why it asks again", async () => {
  const t = terminal();
  t.press("return", " ", "return");
  expect(await t.ui.multiselect({ message: "Which?", options: [{ value: "a", label: "A" }], initial: ["nope"], min: 1 })).toEqual(["a"]);
  let said = "";
  const lines = ["", "1", "", "zzz", "1"];
  const ui = createUI({ accessible: true, ask: async () => lines.shift(), output: { write: (s) => { said += s; } } });
  expect(await ui.multiselect({ message: "Which?", options: [{ value: "a", label: "A" }], min: 1 })).toEqual(["a"]);
  expect(said).toContain("choose at least 1");
  expect(await ui.search({ message: "Model", options: [{ value: "m", label: "model" }], initial: null })).toBe("m");
  expect(said).toContain('nothing matches "zzz"');
});

test("from the verification pass: in ASCII mode too the spinner line fits the width", () => {
  const t = terminal({ columns: 40, env: { TERM: "linux" }, platform: "linux" });
  const spin = t.ui.spinner("Checking your harnesses, their sign-in, and your TypeSafe key");
  spin.stop();
  expect(t.output().split(/[\r\n]/).every((l) => l.length <= 40)).toBe(true);
});
