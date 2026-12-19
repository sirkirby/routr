// `routr dash`: one HTML page of this machine's ledger, all of it, the latest revision of each run. It counts what was
// asked, what was chosen and how it turned out. It calls no harness and makes no network call. The page is embedded
// the way the guides are, so a compiled binary writes it with no checkout beside it. Each row is projected field by
// field: never a note, a brief's hash or length, an advice id, a run id or a path.
import page from "./dash.html" with { type: "text" };
import { chmodSync, lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { judgedRuns, LEDGER_PATH, projectAdvised, projectChose, projectName, read, unjudgedRuns, projectLabel } from "../ledger/ledger.mjs";
import { firstReportMinutes, firstTime, workTypeOf } from "../ledger/assessment.mjs";
import { doNext } from "../cli/next.ts";
import { answer, refusal } from "../cli/output.ts";
import { readFlags } from "../cli/command-line.mjs";
import { CACHE_DIR, home, writeTextAtomic } from "../platform/state-files.mjs";
import { openInBrowser } from "../platform/processes.mjs";
import { HARNESSES, KINDS } from "../harnesses/harnesses.mjs";

const LEDGER_WHY = "The ledger could not be read: runs are not shown, and their counts are unknown";
// The page carries this, and `--out` replaces a file only when the file already carries it.
export const DASH_PAGE = '<meta name="generator" content="routr dash">';
type Row = Record<string, unknown>;
const obj = (v: unknown): v is Row => v !== null && typeof v === "object" && !Array.isArray(v);

// One row the page can draw. Names are the page's. advised and chose are the ledger's scalars; anything else stays out.
export function dashRow(e: Row) {
  const advised = projectAdvised(e.advised), chose = projectChose(e.chose), outcome = obj(e.outcome) ? e.outcome : null;
  const headroom = obj(e.headroom) ? e.headroom : {};
  return {
    t: typeof e.ts === "string" ? e.ts : null, p: typeof e.project === "string" ? e.project : null,
    a: advised?.level ?? null, unsure: advised?.sure === false, risk: !!advised?.high_risk,
    c: chose?.level ?? null, s: chose?.subscription ?? null, m: chose?.model ?? null, f: chose?.effort ?? null,
    // The kind of work routr read, when it is a kind routr asks about, and the minutes to the worker's first report
    // where the row can say (the same assessment rules dispatch uses).
    w: workTypeOf(e), r1: firstReportMinutes(e),
    first: outcome ? firstTime({ outcome }) : false, attempts: outcome && Number.isInteger(outcome.attempts) ? outcome.attempts : null,
    fail: outcome?.check === "fail", causes: Array.isArray(outcome?.causes) ? outcome.causes.filter((x) => typeof x === "string") : [],
    room: Object.fromEntries(Object.entries(headroom).flatMap(([k, v]) => (obj(v) && typeof v.usable === "number" && Number.isFinite(v.usable) ? [[k, v.usable]] : []))),
  };
}
export const dashRows = (entries: Row[]): ReturnType<typeof dashRow>[] => judgedRuns(entries).map(dashRow);

// `<` becomes a JSON escape, so a name cannot close the script tag the JSON sits in. The page draws with textContent.
// `names`: each harness's label, in the registry's order, which the page keeps for its accounts (a colour each, by key).
export function dashHtml({ rows, unjudged = [], at, project, unavailable = null }: {
  rows: ReturnType<typeof dashRow>[]; unjudged?: { t: string | null; p: string | null }[]; at: string; project: string | null; unavailable?: string | null }) {
  const registry: Record<string, { label: string }> = HARNESSES;
  const names = Object.fromEntries(KINDS.map((k) => [k, registry[k].label]));
  const json = JSON.stringify({ rows, unjudged, at, project, unavailable, names }).replace(/</g, "\\u003c");
  return page.replace("/*DATA*/", () => json);
}

// Each once: `--cwd` an existing folder, `--out` a file that is not a folder, `--no-open`.
const parse = (words: string[]): { cwd?: string; out?: string; noOpen?: boolean } => readFlags("dash", words, { "--cwd": "folder", "--out": "file", "--no-open": "switch" });

// null: nothing is there to replace (including a parent that is a file). false: something is there and it is not a
// page this command wrote, so `--out` refuses. A symlink is read for that check and, when it is a page, replaced.
function dashPage(file: string) {
  try {
    const st = lstatSync(file);
    if (!st.isFile() && !st.isSymbolicLink()) return false;
    return readFileSync(file, "utf8").includes(DASH_PAGE);
  } catch (e) { return e && typeof e === "object" && "code" in e && (e.code === "ENOENT" || e.code === "ENOTDIR") ? null : false; }
}

function writePage(file: string, html: string) {
  writeTextAtomic(file, html, { mode: 0o600 }); // rename over the path: a symlink there is replaced, not followed
  if (process.platform !== "win32") chmodSync(file, 0o600); // the mode flag is masked by the umask; this is the mode asked for
}

// `home` is where the default file goes. `open` is the browser start (openInBrowser). `output.isTTY` is the terminal.
export function dashCommand(words: string[], { warnings = [], ledger = LEDGER_PATH(), home: homeDir = home(), cwd = process.cwd(), output = process.stdout, open = openInBrowser, now = () => new Date().toISOString() }: {
  warnings?: string[]; ledger?: string; home?: string; cwd?: string; output?: { isTTY?: boolean }; open?: (file: string) => boolean; now?: () => string } = {}) {
  let o;
  try { o = parse(words); } catch (e) { return refusal("no dash", e instanceof Error ? e.message : String(e), warnings); }
  const folder = o.cwd ?? resolve(cwd), project = projectName(folder) || null, file = o.out ?? join(CACHE_DIR(homeDir), "dash.html");
  if (o.out) {
    const own = dashPage(file);
    if (own === false) return refusal("no dash", `dash: ${file} is not a page routr dash wrote; choose another`, warnings);
  }
  let entries: Row[] = [], unreadable = false;
  try { entries = read(ledger); } catch { unreadable = true; }
  const rows = unreadable ? [] : dashRows(entries), runs = unreadable ? null : rows.length;
  const awaiting = unreadable ? [] : unjudgedRuns(entries).map((e: Row) => ({
    t: obj(e.observed) && typeof e.observed.launched_at === "string" ? e.observed.launched_at : null,
    p: projectLabel(e.project),
  }));
  const unjudged = unreadable ? null : awaiting.length;
  const unavailable = unreadable ? [{ part: "ledger", code: "unreadable", why: LEDGER_WHY }] : [];
  const html = dashHtml({ rows, unjudged: awaiting, at: now(), project, unavailable: unreadable ? LEDGER_WHY : null });
  try { writePage(file, html); } catch { return refusal("no dash", `dash: could not write ${file}`, warnings); }
  const terminal = Boolean(output.isTTY), tryOpen = terminal && !o.noOpen;
  let opened = false;
  if (tryOpen) try { opened = open(file) === true; } catch { opened = false; }
  const count = runs == null ? "" : ` (${runs} recorded, ${unjudged} awaiting judgement)`;
  const openBit = opened ? " and opened it" : tryOpen ? "; could not open it" : "";
  const lead = unreadable ? "the ledger could not be read; " : "";
  return answer({ ok: true, headline: `routr: ${lead}wrote ${file}${count}${openBit}`, unavailable, warnings: [...warnings],
    next: opened ? [] : [doNext(`Give the person this path: ${file}`)], file, opened, runs, unjudged, project });
}
