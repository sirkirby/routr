// The prompts `routr setup` asks with: node built-ins only (readline keypress events, raw mode, ANSI escapes).
// The look and the keys follow @clack/prompts (a │ gutter, ◆ on the question being answered, ◇ once answered, each
// answer collapsed to one dim line) and Charm's huh (an accessible mode of numbered questions for screen readers).
// Research notes: routr-lab, 2026-09-26. Every prompt returns its value, BACK (Esc: one step back), or CANCEL (Ctrl+C).
// Drawn on stderr, so stdout stays free for --json; the terminal is always restored (cursor shown, raw mode off).
import { type Key, type Interface, createInterface, emitKeypressEvents } from "node:readline";
import { stripVTControlCharacters } from "node:util";

export const BACK = Symbol("back"), CANCEL = Symbol("cancel");

// Unicode where the terminal draws it (is-unicode-supported's rules), ASCII in the old Windows console and TERM=linux.
export function unicodeOk(env = process.env, platform = process.platform) {
  if (platform !== "win32") return env.TERM !== "linux";
  return Boolean(env.WT_SESSION || env.TERMINUS_SUBLIME || env.ConEmuTask === "{cmd::Cmder}" || env.TERM_PROGRAM === "Terminus-Sublime"
    || env.TERM_PROGRAM === "vscode" || env.TERM === "xterm-256color" || env.TERM === "alacritty" || env.TERMINAL_EMULATOR === "JetBrains-JediTerm");
}
// Colour only for a terminal, never under NO_COLOR (https://no-color.org) or TERM=dumb; FORCE_COLOR wins.
export function colourOk(stream: { isTTY?: boolean }, env = process.env) {
  if (env.FORCE_COLOR && env.FORCE_COLOR !== "0") return true;
  return Boolean(stream?.isTTY) && !env.NO_COLOR && env.TERM !== "dumb";
}
// Accessible mode: numbered questions, one line at a time, no redrawing (huh's ACCESSIBLE; TERM=dumb has no cursor).
export const accessibleOk = (env = process.env) => (env.ACCESSIBLE && !/^(0|false)$/i.test(env.ACCESSIBLE)) || env.TERM === "dumb";

const GLYPHS = {
  unicode: { updown: "↑/↓", leftright: "←/→", sep: " · ", caret: "▏", bar: "│", start: "┌", end: "└", active: "◆", done: "◇", error: "▲", cancel: "■", on: "●", off: "○", checked: "◼", unchecked: "◻", more: "…", arrow: "→", spin: ["◒", "◐", "◓", "◑"], full: "█", empty: "░", pick: "›", enter: "⏎" },
  ascii: { updown: "up/down", leftright: "left/right", sep: " - ", caret: "_", bar: "|", start: "T", end: "-", active: "*", done: "o", error: "x", cancel: "x", on: ">", off: " ", checked: "[+]", unchecked: "[ ]", more: "...", arrow: "->", spin: ["-", "\\", "|", "/"], full: "#", empty: ".", pick: ">", enter: "enter" },
};
const SGR = { cyan: 36, green: 32, yellow: 33, red: 31, gray: 90, dim: 2, bold: 1, strike: 9, inverse: 7 };
// The glyphs this terminal draws, and a style per SGR name (plain text without colour): every routr screen draws with these.
export const glyphsFor = (env = process.env, platform = process.platform) => GLYPHS[unicodeOk(env, platform) ? "unicode" : "ascii"];
export const styler = (colour: boolean): Record<keyof typeof SGR, (s: unknown) => string> => Object.fromEntries(Object.entries(SGR).map(([k, n]) => [k, (s: unknown) => (colour ? `\x1b[${n}m${s}\x1b[${n === 1 || n === 2 ? 22 : n === 9 ? 29 : n === 7 ? 27 : 39}m` : String(s))])) as Record<keyof typeof SGR, (s: unknown) => string>;

// Plain text broken into lines that fit beside the gutter, at word boundaries (a word longer than a line stays whole).
export function wrap(text: string | null, width: number) {
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      if (line && line.length + 1 + word.length > width) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

// The number of screen rows a frame takes at this width (wide characters are counted as one column: a known limit).
const rows = (text: string, width: number) => text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(stripVTControlCharacters(line).length / Math.max(1, width))), 0);

// `input` and `output` are streams (a test passes fakes: an EventEmitter with setRawMode, and a writer).
// `ask(question)` reads one line: accessible mode's only way in.
export type Navigation = typeof BACK | typeof CANCEL;
export type UI = ReturnType<typeof createUI>;
export type Ask = (q: string) => Promise<string | typeof CANCEL>;
type Display = { write(s: string): unknown; isTTY?: boolean; columns?: number; rows?: number } & Partial<Pick<NodeJS.WriteStream, "on" | "removeListener">>;
type Option<T> = { value: T; label: string; hint?: string; disabled?: string; typed?: boolean };
type Selection<T> = { message: string; options: Option<T>[]; initial?: T };
type Answer<T> = Promise<T | Navigation>;
type Prompt<S, T> = { message: string; init: S; view(state: S, error: string | null): string[];
  key(state: S, s: string, key: Key): S | { error: string } | { submit: T }; answer(value: T): string };
export function createUI({ input = process.stdin, output = process.stderr, env = process.env, platform = process.platform, accessible = accessibleOk(env), ask }: { input?: NodeJS.ReadStream; output?: Display; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; accessible?: boolean; ask?: Ask } = {}) {
  const g = glyphsFor(env, platform);
  const c = styler(colourOk(output, env));
  const write = (s: string) => { output.write(s); };
  const width = () => output.columns || 80, height = () => output.rows || 24;
  let rawOn = false, prev: string | null = null, timer: ReturnType<typeof setInterval> | undefined, lines: string[] | null = null;
  // Accessible mode reads a line at a time: from the caller, or from the terminal itself.
  let reader: Interface | undefined;
  // Each question resumes input first: the key prompt pauses it when it is done, which left the next question unanswered.
  if (accessible && !ask) { const rl = reader = createInterface({ input, terminal: false }); ask = (q) => new Promise((done) => {
    // Ctrl+C at a question cancels the run as it does at a drawn prompt, so what the run did so far is still said:
    // read a line at a time, the terminal sends it to the process, and unhandled it ends routr with nothing said.
    // The line is listened for here, not with readline's question: a question left pending would swallow the next one.
    const line = (a: string) => { process.off("SIGINT", stop); done(a); }, stop = () => { rl.off("line", line); write("\n"); done(CANCEL); };
    input.resume?.(); process.once("SIGINT", stop); write(q); rl.once("line", line);
  }); }
  // Raw mode off first: a terminal left in raw mode is the worst way to leave, so nothing that can throw comes before it.
  const restore = () => {
    if (rawOn) { try { input.setRawMode(false); } catch {} rawOn = false; }
    if (timer) { clearInterval(timer); timer = undefined; }
    if (!accessible) try { write("\x1b[?25h"); } catch {}
  };
  process.once?.("exit", restore);
  if (!accessible && typeof input.read === "function") emitKeypressEvents(input);

  // Redraw in place: back to the start of what was drawn, erase below, write the new frame in one write. The last frame
  // is measured at the width the terminal has NOW: after a resize the terminal has already re-wrapped it.
  const draw = (next: string[]) => {
    lines = next;
    const frame = next.join("\n"), shown = prev == null ? 0 : rows(prev, width());
    const up = shown > 1 ? `\x1b[${shown - 1}A` : "";
    write(`\x1b[?2026h${prev != null ? `\r${up}\x1b[J` : "\x1b[?25l"}${frame}\x1b[?2026l`);
    prev = frame;
  };
  const settle = (next: string[]) => { draw(next); write("\n"); prev = null; lines = null; };
  const onResize = () => { if (lines) draw(lines); };
  output.on?.("resize", onResize);

  // One prompt: `view(state, error)` gives its lines, `key(state, str, k)` gives the next state, or { submit }, BACK, CANCEL.
  const run = <S, T>({ message, view, key, init, answer }: Prompt<S, T>): Answer<T> => new Promise<T | Navigation>((resolve) => {
    let state = init, error: string | null = null;
    const frame = (mark: string) => [c.gray(g.bar), `${mark}  ${message}`, ...view(state, error).map((l) => `${c.cyan(g.bar)}  ${l}`), error ? c.yellow(`${g.end}  ${error}`) : c.cyan(g.end)];
    const onKey = (str: string, k: Key = {}) => {
      if (k.ctrl && k.name === "c") return finish(CANCEL);
      if (k.name === "escape") return finish(BACK);
      if (k.name === "enter") k = { ...k, name: "return" }; // Node names a line feed "enter": the same key to a person
      const next = key(state, str, k);
      if (next && typeof next === "object" && "error" in next) { error = next.error; return draw(frame(c.yellow(g.error))); }
      error = null;
      if (next && typeof next === "object" && "submit" in next) return finish(next.submit);
      state = next ?? state;
      draw(frame(c.cyan(g.active)));
    };
    const finish = (value: T | Navigation) => {
      input.removeListener("keypress", onKey);
      const said = value === CANCEL ? c.strike(c.dim("cancelled")) : value === BACK ? c.dim("back") : c.dim(answer(value));
      settle([c.gray(g.bar), `${value === CANCEL ? c.red(g.cancel) : c.green(g.done)}  ${message}`, `${c.gray(g.bar)}  ${said}`]);
      resolve(value);
    };
    // Every prompt takes the terminal back as it needs it: something else that read the terminal in between (the key
    // prompt reads a hidden line, then turns raw mode off and pauses input) would otherwise leave this one deaf.
    if (!rawOn || input.isRaw === false) { try { input.setRawMode?.(true); rawOn = true; } catch {} }
    input.resume?.();
    input.on("keypress", onKey);
    draw(frame(c.cyan(g.active)));
  });

  // Help lines are written with ↑/↓ and · and shown with the glyph table's words, so ASCII terminals get plain ones.
  const help = (s: string) => c.dim(s.replaceAll("↑/↓", g.updown).replaceAll("←/→", g.leftright).replaceAll(" · ", g.sep));
  const plain = async (question: string): Promise<string | typeof CANCEL> => { const a = await ask!(question); return a === CANCEL ? CANCEL : a.trim(); };
  const listed = <T>(opts: Option<T>[], current?: T) => opts.map((o, i) => `  ${String(i + 1).padStart(2)}. ${o.label}${o.hint ? ` (${o.hint})` : ""}${o.value === current ? " [current]" : ""}`).join("\n");

  type Text = { message: string; initial?: string; placeholder?: string };
  function text<T>(prompt: Text & { parse(t: string): T }): Answer<T>;
  function text(prompt: Text): Answer<string>;
  async function text<T>({ message, initial = "", placeholder = "", parse }: Text & { parse?(t: string): T }): Answer<string | T> {
    if (accessible) {
      for (;;) {
        const a = await plain(`${message}${initial ? ` [Enter = ${initial}]` : ""} (b = back): `);
        if (a === CANCEL) return CANCEL;
        if (/^b(ack)?$/i.test(a)) return BACK;
        try { return parse ? parse(a || initial) : a || initial; } catch (e) { write(`  ${e instanceof Error ? e.message : String(e)}\n`); }
      }
    }
    return run<string, string | T>({ message, init: initial,
      view: (t) => [t ? `${t}${c.cyan(g.caret)}` : c.dim(placeholder || " "), help("enter confirm · esc back")],
      key: (t, s, k) => {
        if (k.name === "return") { try { return { submit: parse ? parse(t) : t }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; } }
        if (k.name === "backspace") return t.slice(0, -1);
        if (s && !k.ctrl && !k.meta && s.length === 1 && s >= " ") return t + s;
        return t;
      },
      answer: (v) => String(v) });
  }

  const ui = {
    glyphs: g, style: c, accessible,
    intro: (title: string) => write(`${c.gray(g.start)}  ${c.bold(title)}\n`),
    outro: (text: string) => write(`${c.gray(g.bar)}\n${c.gray(g.end)}  ${text}\n`),
    cancel: (text: string) => write(`${c.gray(g.bar)}\n${c.red(g.end)}  ${text}\n`),
    // A boxed block of lines under a title, for the settings summary and the review.
    // Lines are plain text, wrapped inside the gutter; `{ dim: true }` greys them.
    note: (title: string, lines: string[], { dim = false } = {}) => write(`${c.gray(g.bar)}\n${c.green(g.done)}  ${title}\n${lines.flatMap((l) => wrap(l, width() - 4)).map((l) => `${c.gray(g.bar)}  ${dim ? c.dim(l) : l}`).join("\n")}\n`),
    line: (text: string, { dim = false } = {}) => write(`${wrap(text, width() - 4).map((l) => `${c.gray(g.bar)}  ${dim ? c.dim(l) : l}`).join("\n")}\n`),
    // A step that takes a while; `stop(summary)` replaces it with its result.
    spinner: (message: string) => {
      if (accessible) { write(`${message}\n`); return { stop: (summary?: string) => { if (summary) write(`${summary}\n`); } }; }
      // One line, cut to the width: a wrapped line would leave its first rows behind on every tick.
      const fit = (t: string) => (t.length > width() - 4 ? `${t.slice(0, Math.max(1, width() - 4 - g.more.length))}${g.more}` : t); // glyph, two spaces, text
      let i = 0; write("\x1b[?25l");
      const tick = () => write(`\r\x1b[2K${c.cyan(g.spin[i++ % g.spin.length])}  ${fit(message)}`);
      tick(); timer = setInterval(tick, 80); timer.unref?.();
      return { stop: (summary?: string) => { clearInterval(timer); timer = undefined; write(`\r\x1b[2K${c.green(g.done)}  ${fit(summary ?? message)}\n`); } };
    },

    // One of `options` ({ value, label, hint }). ↑/↓ (or j/k) move, a number jumps, Enter chooses.
    select: async <const T>({ message, options, initial }: Selection<T>): Answer<T> => {
      if (accessible) {
        for (;;) {
          const cur = options.findIndex((o) => o.value === initial);
          const a = await plain(`${message}\n${listed(options, initial)}\nNumber${cur >= 0 ? ` [Enter = ${cur + 1}]` : ""} (b = back): `);
          if (a === CANCEL) return CANCEL;
          if (!a && cur >= 0) return options[cur].value;
          if (/^b(ack)?$/i.test(a)) return BACK;
          if (/^\d+$/.test(a) && options[Number(a) - 1]) return options[Number(a) - 1].value;
          write(`  a number from 1 to ${options.length}${cur >= 0 ? ", or Enter" : ""}\n`);
        }
      }
      return run<number, T>({ message, init: Math.max(0, options.findIndex((o) => o.value === initial)),
        view: (i) => [...options.map((o, j) => (j === i ? `${c.green(g.on)} ${o.label}${o.hint ? ` ${c.dim(`(${o.hint})`)}` : ""}` : c.dim(`${g.off} ${o.label}`))), help("↑/↓ move · enter choose · esc back")],
        key: (i, s, k) => (k.name === "up" || s === "k" ? (i - 1 + options.length) % options.length
          : k.name === "down" || s === "j" ? (i + 1) % options.length
          : /^[1-9]$/.test(s ?? "") && options[Number(s) - 1] ? Number(s) - 1
          : k.name === "return" ? { submit: options[i].value } : i),
        answer: (v) => options.find((o) => o.value === v)?.label ?? String(v) });
    },

    // Any of `options`. Space toggles, `a` toggles all, Enter confirms; `min` is how many must be chosen.
    // An option with `disabled: "why"` is shown, greyed, with why beside it, and cannot be chosen: a harness that is
    // installed but not signed in is listed where the person looks for it, with what to run.
    multiselect: async <T>({ message, options, initial: given = [], min = 0 }: Omit<Selection<T>, "initial"> & { initial?: T[]; min?: number }): Answer<T[]> => {
      const need = `choose at least ${min}`;
      const open = options.filter((o) => !o.disabled);
      const initial = given.filter((v) => open.some((o) => o.value === v)); // a value that is not an option counts for nothing
      const why = (o: Option<T>) => `${o.label}: ${o.disabled}`;
      if (accessible) {
        const chosen = new Set(initial);
        for (;;) {
          const a = await plain(`${message}\n${options.map((o, i) => `  ${String(i + 1).padStart(2)}. [${o.disabled ? "-" : chosen.has(o.value) ? "x" : " "}] ${o.label}${o.disabled ? ` (${o.disabled})` : o.hint ? ` (${o.hint})` : ""}`).join("\n")}\nNumbers to switch on or off, Enter when done (b = back): `);
          if (a === CANCEL) return CANCEL;
          if (/^b(ack)?$/i.test(a)) return BACK;
          if (!a) { if (chosen.size >= min) return options.filter((o) => chosen.has(o.value)).map((o) => o.value); write(`  ${need}\n`); continue; }
          for (const n of a.split(/[\s,]+/)) { const o = options[Number(n) - 1]; if (o?.disabled) write(`  ${why(o)}\n`); else if (o) chosen.has(o.value) ? chosen.delete(o.value) : chosen.add(o.value); }
        }
      }
      return run<{ i: number; on: Set<T> }, T[]>({ message, init: { i: Math.max(0, options.findIndex((o) => !o.disabled)), on: new Set(initial) },
        view: ({ i, on }) => [...options.map((o, j) => (o.disabled ? c.dim(`${g.unchecked} ${o.label} (${o.disabled})`)
          : `${on.has(o.value) ? c.green(g.checked) : c.dim(g.unchecked)} ${j === i ? o.label : c.dim(o.label)}${j === i && o.hint ? ` ${c.dim(`(${o.hint})`)}` : ""}`)), help("↑/↓ move · space choose · a all · enter confirm · esc back")],
        key: ({ i, on }, s, k) => {
          if (k.name === "up" || s === "k") return { i: (i - 1 + options.length) % options.length, on };
          if (k.name === "down" || s === "j") return { i: (i + 1) % options.length, on };
          if (k.name === "space") { if (options[i].disabled) return { error: why(options[i]) }; const n = new Set(on); n.has(options[i].value) ? n.delete(options[i].value) : n.add(options[i].value); return { i, on: n }; }
          if (s === "a") return { i, on: on.size === open.length ? new Set<T>() : new Set(open.map((o) => o.value)) };
          if (k.name === "return") return on.size >= min ? { submit: options.filter((o) => on.has(o.value)).map((o) => o.value) } : { error: need };
          return { i, on };
        },
        answer: (vs) => (vs.length ? options.filter((o) => vs.includes(o.value)).map((o) => o.label).join(", ") : "none") });
    },

    // One of a long list: typing filters it (every word must appear), ↑/↓ move within what matches, Enter chooses.
    // `typed: true` adds what was typed as the last choice, for a list that is not every value there is (a model id
    // the harness takes but does not list); it is one word, as ids are, and no flag.
    search: async ({ message, options, initial, pinned = [], typed = false }: Selection<string> & { pinned?: Option<string>[]; typed?: boolean }): Answer<string> => {
      const all = [...pinned, ...options];
      const own = (q: string) => { const t = q.trim(); return typed && /^[^\s\p{Cc}-][^\s\p{Cc}]*$/u.test(t) && !all.some((o) => o.value === t) ? [{ value: t, label: t, hint: "as typed", typed: true }] : []; };
      const match = (q: string) => { const words = q.toLowerCase().split(/\s+/).filter(Boolean); return [...all.filter((o) => words.every((w) => `${o.label} ${o.value}`.toLowerCase().includes(w))), ...own(q)]; };
      if (accessible) {
        let shown = all.length <= 20 ? all : [];
        for (;;) {
          const cur = initial != null ? ` [Enter = ${all.find((o) => o.value === initial)?.label ?? initial}]` : "";
          const a = await plain(`${message}${shown.length ? `\n${listed(shown, initial)}` : ` (${all.length} to choose from)`}\n${shown.length ? "Number, or" : ""} text to search${cur} (b = back): `);
          if (a === CANCEL) return CANCEL;
          if (!a && initial != null) return initial;
          if (/^b(ack)?$/i.test(a)) return BACK;
          if (/^\d+$/.test(a) && shown[Number(a) - 1]) return shown[Number(a) - 1].value;
          const hits = match(a), listedHits = hits.filter((o) => !o.typed);
          if (listedHits.length === 1) return listedHits[0].value; // as in the screen, where a listed match comes first
          if (hits.length === 1) { shown = hits; continue; } // an unlisted id is chosen by its number, never by a typo's accident
          if (!hits.length) { write(`  nothing matches "${a}"\n`); continue; } // the list shown before stays, numbers and all
          shown = hits.slice(0, 40);
        }
      }
      // The list window fits the terminal: the rest of the frame (gutter, question, search line, "…" marks, help, end)
      // takes about 8 rows, and a frame taller than the screen cannot be redrawn in place.
      const size = () => Math.max(1, Math.min(10, height() - 9));
      return run<{ q: string; i: number }, string>({ message, init: { q: "", i: Math.max(0, all.findIndex((o) => o.value === initial)) },
        view: ({ q, i }) => {
          const hits = match(q), n = size(), top = Math.min(Math.max(0, i - Math.floor(n / 2)), Math.max(0, hits.length - n));
          const lines = [`${c.dim("search:")} ${q}${c.dim(q ? ` (${hits.length} match${hits.length === 1 ? "" : "es"})` : ` (${all.length}, type to filter${typed ? " or to use an id not listed" : ""})`)}`];
          if (!hits.length) lines.push(c.yellow("nothing matches"));
          if (top > 0) lines.push(c.dim(g.more));
          hits.slice(top, top + n).forEach((o, j) => lines.push(top + j === i ? `${c.green(g.on)} ${o.label}${o.hint ? ` ${c.dim(`(${o.hint})`)}` : ""}` : c.dim(`${g.off} ${o.label}`)));
          if (top + n < hits.length) lines.push(c.dim(g.more));
          return [...lines, help("type to filter · ↑/↓ move · enter choose · esc back")];
        },
        key: ({ q, i }, s, k) => {
          const hits = match(q);
          if (k.name === "up") return { q, i: Math.max(0, i - 1) };
          if (k.name === "down") return { q, i: Math.min(Math.max(0, hits.length - 1), i + 1) };
          if (k.name === "return") return hits[i] ? { submit: hits[i].value } : { error: "nothing matches: change the search" };
          if (k.name === "backspace") return { q: q.slice(0, -1), i: 0 };
          if (s && !k.ctrl && !k.meta && s.length === 1 && s >= " ") return { q: q + s, i: 0 };
          return { q, i };
        },
        answer: (v) => all.find((o) => o.value === v)?.label ?? String(v) });
    },

    // Yes or no. y/n answer at once, ←/→ switch, Enter confirms.
    confirm: async ({ message, initial = true }: { message: string; initial?: boolean }): Answer<boolean> => {
      if (accessible) {
        for (;;) {
          const a = await plain(`${message} ${initial ? "[Y/n]" : "[y/N]"} (b = back): `);
          if (a === CANCEL) return CANCEL;
          if (!a) return initial;
          if (/^b(ack)?$/i.test(a)) return BACK;
          if (/^y/i.test(a)) return true;
          if (/^n/i.test(a)) return false;
        }
      }
      return run<boolean, boolean>({ message, init: initial,
        view: (v) => [`${v ? `${c.green(g.on)} Yes` : c.dim(`${g.off} Yes`)} ${c.dim("/")} ${!v ? `${c.green(g.on)} No` : c.dim(`${g.off} No`)}`, help("y/n · ←/→ switch · enter confirm · esc back")],
        key: (v, s, k) => (s === "y" || s === "Y" ? { submit: true } : s === "n" || s === "N" ? { submit: false }
          : k.name === "left" || k.name === "right" ? !v : k.name === "return" ? { submit: v } : v),
        answer: (v) => (v ? "Yes" : "No") });
    },

    // A line of text; `parse(text)` gives the value, or throws with what is wrong (shown in yellow until the next key).
    text,
    // Give the terminal to another program for a while (a harness's own sign-in): raw mode off, the cursor back, and
    // nothing of this UI reading the keyboard while it runs. The next question takes the terminal back as it needs it.
    handOff: async <T>(run: () => Promise<T>) => {
      restore(); reader?.pause(); input.pause?.();
      try { return await run(); } finally { reader?.resume(); }
    },
    close: () => { restore(); reader?.close(); output.removeListener?.("resize", onResize); input.pause?.(); process.removeListener?.("exit", restore); },
  };
  return ui;
}
