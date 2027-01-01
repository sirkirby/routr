// The commands for workers: `wait`, `send`, `workers` and `stop`, their parsing and what they answer. What each does to a
// worker is the worker module's, through the adapter for where it runs; the terminal adapter follows its worker through
// hc and the pane adapter through herdr. Answers carry report paths, never
// worker text.
import { warning } from "../cli/warnings.ts";
import { milliseconds } from "../cli/command-line.ts";
import { commandTrace } from "../observability/traces.ts";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { lookAt, RUNNING } from "./replies.ts";
import { leadPlace, samePlace, whereOf } from "../launch/backends.ts";
import { workers as workersOf } from "./worker.ts";
import { FIX_CALLS, SEND_KINDS, WHY_MAX, whyOf } from "../ledger/ledger.ts";
import { sandboxOf } from "./worker-start.ts";
import { HARNESSES, notReady } from "../harnesses/harnesses.ts";
import { configOf, loadConfig, oneReading } from "../setup/config.ts";
import { readTask } from "../advice/advice-file.ts";
import { doNext, optionSaid, readMessageNext, runNext, templateCommand } from "../cli/next.ts";
import { answer } from "../cli/output.ts";
import { readJsonFile, writeJsonAtomic } from "../platform/state-files.ts";
import { startedBy } from "../platform/process-claim.ts";
import { uncommittedFiles } from "../platform/worktree-status.ts";
import { NAME_RULE, WORKER_NAME } from "./worker-record.ts";
import { levelClause } from "../launch/launch-answer.ts";
import { note, observedIn, workerLevel } from "../ledger/observed.ts";

import type { WaitView, Worker } from "./adapters.ts";
import type { Step } from "../cli/next.ts";
import type { Options } from "../launch/launch.ts";
import { fields } from "../platform/fields.ts";
import { Refused } from "./worker.ts";

type Registry = ReturnType<typeof workersOf>;
type Handle = ReturnType<Registry["one"]>;
type Listener = Awaited<ReturnType<typeof import("../teams/shell.ts").listen>>;
type Asked = { name: string; message_id: string };
type Setup = NonNullable<Parameters<typeof workersOf>[0]> & Pick<Options, "settings" | "now"> & { workers?: Registry; pause?: typeof sleep; asked?: () => Promise<{ questions: Asked[]; unread: boolean }> };
type Waiting = Omit<WaitView, "kind" | "cwd" | "model"> & { kind: string | null; cwd: string | null; model: string | null };
type WaitRow = Waiting & { uncommitted?: number };
type Reading = { malformed: boolean; w: Handle; v: Waiting; next: Step[]; warnings: string[]; still?: Worker["still"]; outsideTurns?: number[];
  worktree?: NonNullable<Worker["record"]>["worktree"] };
type Common = { ok: boolean; headline: string; unavailable: { part: string; code: string; why: string }[]; warnings: string[]; next: Step[] };
type Named = Common & { state: string; name: string | null; message?: { code: string; why?: string }; fixes?: Awaited<ReturnType<Handle["send"]>>["fixes"] | null };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// wait, workers and stop read the channel, which a sandbox may block: they say what it may have made them see.
const sandboxNote = (env: NodeJS.ProcessEnv) => { const s = sandboxOf(env); return s ? [warning("sandbox", `this command runs inside ${s}, which may keep it from reaching a worker's channel: a worker it reads as unreachable may be running`)] : []; };

// ---- wait ------------------------------------------------------------------------------------------------------------
// Returns once a worker it waits on has a turn it has not reported yet, has newly failed, stopped, been lost or become
// unreachable, once nothing it waits on is running, or at the timeout (still running). The default is under Claude
// Code's own 2-minute command limit.
export function parseNamed(args: string[], cmd: string, values: string[], flags: string[] = []) {
  const o: { names: string[]; mail?: boolean; kind?: string; task?: string; "task-file"?: string; timeout?: string; why?: string; call?: string } = { names: [] };
  for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, "");
    if (args[i].startsWith("--") && flags.includes(key)) { if (Object.hasOwn(o, key)) throw new Error(`Repeated ${cmd} option: --${key}`); Object.assign(o, { [key]: true }); continue; }
    if (!args[i].startsWith("--") || !values.includes(key)) throw new Error(`Unknown ${cmd} option: ${optionSaid(args[i])}`);
    if (!args[i + 1]?.trim() || /^-\S/.test(args[i + 1])) throw new Error(`--${key} requires a value`);
    if (key === "name") { if (!WORKER_NAME.test(args[i + 1])) throw new Error(`--name must match ${NAME_RULE}`); o.names.push(args[++i]); continue; }
    if (Object.hasOwn(o, key)) throw new Error(`Repeated ${cmd} option: --${key}`);
    Object.assign(o, { [key]: args[++i] });
  }
  return o;
}
// What wait has reported of each worker: the highest turn, and the last notice (generation and state) it gave. Kept in
// the worker's run folder, written only while that folder exists (a wait never makes one).
const SEEN = (w: Handle) => join(w.dir, "seen.json");
// Written whole (writeJsonAtomic), so a wait never reads one half written; one it cannot read at all reports again.
const seenOf = (w: Handle) => { const s = fields(readJsonFile(SEEN(w)).value); return { turn: typeof s.turn === "number" && Number.isInteger(s.turn) ? s.turn : 0, notice: typeof s?.notice === "string" ? s.notice : null,
  questions: Array.isArray(s.questions) ? s.questions.filter((q): q is string => typeof q === "string") : [] }; };
// The questions the workers have open with the lead whose shell this is (teams' shell
// entry): none where no team lead runs the wait. Ids only, and whether the team's mail could not be read this
// time. One reader for a whole wait, which keeps what it found out about the project.
async function askedOf(watched: Handle[], env: NodeJS.ProcessEnv, clock: () => number, watch: Parameters<typeof import("../teams/shell.ts").workerQuestions>[2]) {
  try { return (await import("../teams/shell.ts")).workerQuestions(watched, { env, clock }, watch); }
  catch { return () => ({ questions: [], unread: true }); }
}
// needs_input: a terminal worker at a question, which returns for the lead to answer.
const NOTICE = new Set(["failed", "stopped", "lost", "no_task", "unreachable", "needs_input"]);
const stateWords = (state: string) => (state === "needs_input" ? "needs input" : state);
// The turns a wait reports, in its headline, by how each ended: one that did not finish is never said as finished
// (measured live 2026-11-11: Claude turns that failed to sign in were headlined "finished a turn" before the holder
// settled as failed).
const OUTCOME_SAID: Record<string, string> = { failed: "failed", no_finish: "ended without finishing", not_started: "did not start", stopped: "was stopped" };
const turnsSaid = (name: string, turns: Waiting["turns"]) => {
  const bad = turns.filter((t) => t.outcome !== "finished"), good = turns.length - bad.length;
  const finished = good > 1 ? `finished ${good} turns` : good ? "finished a turn" : null, ended = bad.map((t) => `turn ${t.turn} ${OUTCOME_SAID[t.outcome] ?? t.outcome}`);
  return !ended.length ? `${name} ${finished}` : !finished ? `${name}'s ${ended.join(", ")}` : `${name} ${finished}, ${ended.join(", ")}`;
};
// A question is news once for each turn it comes at (a terminal worker's generation stays 0): a later question, after the
// first was answered, is news again.
const noticeOf = (v: Waiting) => (!NOTICE.has(v.state) ? null : v.state === "needs_input" ? `${v.gen}:${v.state}:${v.turn}` : `${v.gen}:${v.state}`);
const fresh = (v: Waiting, seen: ReturnType<typeof seenOf>) => v.turns.filter((t) => t.turn > seen.turn && t.outcome !== "running");
const isNews = (v: Waiting, seen: ReturnType<typeof seenOf>) => fresh(v, seen).length > 0 || (noticeOf(v) != null && noticeOf(v) !== seen.notice);
// Still to wait for: running, or its state could not be read just now (it may be running).
// A terminal worker and a pane worker report on their screen, not in a file.
const SCREEN = new Set(["terminal", "pane"]);
const pending = (v: Waiting) => RUNNING.has(v.state) || v.state === "unreadable";
const ENDED_NOTICE = new Set(["failed", "stopped", "lost"]);
const ENDED_TURN = new Set(["finished", "failed", "no_finish", "stopped"]);

// A command's workers: the ones a test gives, or this home's.
const workersFor = (opts: Setup) => opts.workers ?? workersOf({ env: opts.env ?? process.env, ...(opts.ready ? { ready: opts.ready } : {}), ...(opts.spawn ? { spawn: opts.spawn } : {}), ...(opts.hc ? { hc: opts.hc } : {}), ...(opts.herdr ? { herdr: opts.herdr } : {}) });
// A refusal carries what was said before it.
function failed<T extends Common>(out: T, e: unknown, cmd: string) {
  if (e instanceof Refused) { out.warnings.push(...e.warnings); out.next.push(...e.next); }
  const error = String(fields(e).message ?? e);
  return answer({ ...out, ok: false as const, error, headline: `routr: ${cmd} failed: ${error}` });
}

async function waitCommandBody(args: string[], { now = () => Date.now(), pause = sleep, env = process.env, asked, ...opts }: Setup = {}) {
  const out: Common & {state: string; workers: WaitRow[]; messages?: Listener["first"]; questions: Asked[]; elsewhere: string[]; where: ReturnType<typeof whereOf> & { listener?: string }} = { ok: false, headline: "", unavailable: [], warnings: sandboxNote(env), next: [], state: "failed", workers: [], questions: [], elsewhere: [], where: whereOf(env) };
  let listener: Listener | undefined;
  const close: ((shown: Set<string>) => void)[] = [];
  const stopWatching = (shown = new Set<string>()) => { for (const remove of close.splice(0)) try { remove(shown); } catch { /* expires */ } };
  try {
    const o = parseNamed(args, "wait", ["name", "timeout"], ["mail"]);
    const timeout = o.timeout == null ? o.mail ? Infinity : 90000 : milliseconds(o.timeout, { zero: true });
    const shell = await import("../teams/shell.ts");
    const origin = shell.leadShell(env);
    // A lead's wait is registered with its team, and tells senders that mail reaches the lead through it. Once its
    // session has gone it reaches no one: it ends before it hands over any mail or news.
    const starter = typeof origin === "string" ? () => "unseen" as const : startedBy();
    const reaches = (again = false) => { if ((listener || close.length) && starter(again) === "gone") throw new Error("what started this wait has ended, so its answer may reach no one. Nothing was marked as said. If your session still runs, wait again"); };
    const place = typeof origin === "string" ? undefined : await (await import("../teams/wake.ts")).location(env, origin, opts);
    if (o.mail) {
      listener = await shell.listen(env, now, starter, place);
      if (typeof origin !== "string" && HARNESSES[origin.harness].wake.background !== "yes")
        out.where.listener = place?.pid && HARNESSES[origin.harness].wake.notice
          ? "The listener may not start a turn. Senders can give notice in this terminal while you are idle."
          : "The listener may not start a turn. Check with routr inbox.";
    }
    const watch = { starter, place, close, listening: listener?.project };
    const ws = workersFor({ env, ...opts }), here = leadPlace(env);
    const owner = shell.launchOwner(env);
    let teamOwns = shell.teamOwnership(origin, now);
    // With no saved session keep the place rule, including records whose place is unknown.
    const own = (scope: Handle["scope"]) => {
      const member = scope && teamOwns(scope.record);
      if (member !== undefined) return member;
      if (scope?.owner != null) return scope.owner === owner;
      if (scope?.legacy) return typeof origin !== "string" && scope.legacy === origin.session;
      return !here || !scope || samePlace(scope.lead, here) || (scope.lead == null && scope.backend !== "headless");
    };
    let messages = listener?.first;
    const discover = () => {
      out.elsewhere = [];
      return ws.all({ strangers: true }).filter(w => {
        if (!own(w.scope)) { out.elsewhere.push(w.name); return false; }
        return w.pending(seenOf(w).turn);
      });
    };
    let watched = o.names.length ? [...new Set(o.names)].map(n => ws.one(n)) : discover();
    const none = () => {
      const n = out.elsewhere.length, place = owner || !here ? "this session" : here.in === "pane" ? "this pane" : "this terminal";
      out.ok = true; out.state = "none";
      // No word on what those are doing: nothing was asked of them. And no invitation to wait on one by name, which
      // would report another lead's news here and not again to that lead.
      out.headline = n ? `routr: no worker launched from ${place} to wait on; ${n} ${n > 1 ? "were" : "was"} launched elsewhere (${out.elsewhere.join(", ")}). Wait by name only on one you launched: its news is reported once, to whoever asks first` : "routr: no worker to wait on";
      return answer(out);
    };
    if (!watched.length && !listener) return none();
    // A look follows the name, so a worker another lead launches over a watched name while this wait runs would be
    // reported here. Such a name is that lead's now and leaves the watch for `elsewhere`: a look reads the record
    // and asks whether this lead covers it in one step, so none is made of that lead's worker, and every watched
    // name is asked again once the looks are back, for a launch that landed during one. What that leaves: a launch
    // that lands between a check and the write it guards (a pane worker's turn count, the mark below), a moment with
    // nothing awaited in it. Closing it would take a lock held by every launch and every look.
    const scoped = !o.names.length, only = scoped ? own : undefined;
    const theirs = (w: Handle) => { try { const now = ws.one(w.name); return !own(now.scope); } catch { return false; } };
    const deadline = now() + timeout;
    let poll = asked ?? await askedOf(watched, env, now, watch);
    let views: Reading[] = [], lastCheck = -Infinity, relooked = false, lastAsked = -Infinity, unread = false, questions: (Asked & { w: Handle; seen: string[] })[] = [], open = new Map<string, Asked>();
    for (;;) {
      for (const w of watched) if (!w.record && !w.unreadable) throw new Error(`no worker named ${w.name}; routr workers lists them`);
      teamOwns = shell.teamOwnership(origin, now);
      const check = now() - lastCheck >= 5000;
      if (check) lastCheck = now();
      // Each with the worker it is of: one cleaned up meanwhile has no look, and is left out.
      const unlooked: Handle[] = [];
      const before = views;
      views = (await Promise.all(watched.map(async (w) => {
        // One this wait is kept from is asked each time: a look that does not ask its channel would read its saved
        // state, as if nothing were in the way.
        const l = await w.look({ check: check || before.some((x) => x.w === w && x.warnings.length > 0), kept: true, wait: true, at: now(), only });
        if (l && "left" in l && l.left) unlooked.push(w);
        if (!l?.view || l.view.gen == null) return null;
        return { w, v: l.view, malformed: "malformed" in l && l.malformed === true, warnings: "warnings" in l ? l.warnings ?? [] : [], next: l.next, still: "still" in l ? l.still : undefined, outsideTurns: "outsideTurns" in l ? l.outsideTurns : undefined,
          worktree: "worktree" in l ? l.worktree : undefined };
      }))).filter((x) => x !== null);
      if (listener && !messages?.length) messages = await listener.poll(deadline);
      // A worker can ask while its turn is still running. Finish all asynchronous reads
      // before checking who owns each name and marking news as reported.
      const look = now() - lastAsked >= 1000 ? await poll() : undefined;
      teamOwns = shell.teamOwnership(origin, now);
      if (scoped) for (const w of watched.filter(theirs)) { watched.splice(watched.indexOf(w), 1); if (!out.elsewhere.includes(w.name)) out.elsewhere.push(w.name); }
      views = views.filter(({ w }) => watched.includes(w));
      if (!watched.length && !listener) return none(); // every one it watched is another lead's now
      // One not looked at as another lead's, and still watched: this lead's again by now (launched over twice), or
      // cleaned up. It is looked at before anything is answered, at once (a wait with no time left has no next
      // round), and not taken for a worker with nothing running. Once in a wait: a name passed back and forth
      // again is looked at in a later round where others are still running, and by the next wait where not.
      if (!relooked && unlooked.some((w) => watched.includes(w))) { relooked = true; continue; }
      if (look) {
        lastAsked = now();
        unread = look.unread;
        open = new Map(look.questions.map((q) => [q.message_id, q]));
        questions = watched.flatMap((w) => { const seen = seenOf(w).questions; return [...open.values()].filter((q) => q.name === w.name && !seen.includes(q.message_id)).map((q) => ({ ...q, w, seen })); });
      }
      reaches();
      if (questions.length || messages?.length) break;
      if (views.some(({ w, v, malformed }) => malformed || isNews(v, seenOf(w))) || !listener && !views.some(({ v }) => pending(v)) || now() >= deadline) break;
      await pause(Math.min(500, Math.max(0, deadline - now())));
      if (listener && scoped) {
        // Launch and send can both happen while the lead is listening. Keep the
        // question reader (and its one-time presence refresh) until the runs change.
        teamOwns = shell.teamOwnership(origin, now);
        const current = discover();
        if (current.length !== watched.length || current.some((w, i) => w.name !== watched[i]?.name || w.record?.id !== watched[i]?.record?.id)) {
          stopWatching();
          watched = current;
          poll = asked ?? await askedOf(watched, env, now, watch);
          lastAsked = lastCheck = -Infinity;
        }
      }
    }
    reaches(true);
    if (messages?.length) {
      out.messages = messages;
      out.next.push(...messages.map(readMessageNext));
    } else if (!watched.length) return none();
    const done: (Pick<Reading, "v" | "next" | "still" | "worktree"> & { row: WaitRow; noticed: boolean })[] = [];
    for (const { w, v, next, still, outsideTurns, worktree } of views) {
      const seen = seenOf(w), turns = fresh(v, seen), notice = noticeOf(v);
      const row: WaitRow = { ...v, turns };
      out.workers.push(row);
      if (!isNews(v, seen)) continue;
      const noticed = notice != null && notice !== seen.notice;
      done.push({ v, row, noticed, next, still, worktree });
      if (still?.() === "same") {
        if (SCREEN.has(v.backend ?? "")) for (const t of turns) note(w.dir, "turn", { at: now(), by: "seen", turn: t.turn, outside: outsideTurns?.includes(t.turn) });
        if (noticed && v.state === "lost" && !observedIn(w.dir)?.ended) note(w.dir, "ended", { at: now(), end: "lost" });
      }
      // Only for the worker this wait looked at: one launched since under the same name has reported nothing yet.
      if (existsSync(w.dir) && (!still || still() === "same")) try { writeJsonAtomic(SEEN(w), { turn: Math.max(seen.turn, ...turns.map((t) => t.turn)), notice: notice ?? seen.notice, ...(seen.questions.length ? { questions: seen.questions } : {}) }, { mkdir: false }); } catch {}
    }
    // Its last look could not read the team's mail: a question may be open that this wait did not say.
    if (unread) out.unavailable.push({ part: "team", code: "unreachable", why: `routr could not read your team's mail on this wait's last look, so a worker's question may not have been said: check routr inbox --open in the launch project. A sandbox around this command can cause it.` });
    // Said once: the lead reads and answers it by command, and the worker's own wait takes the answer.
    for (const { w, name, message_id, seen: looked } of questions) {
      out.questions.push({ name, message_id });
      // Kept while the question is open, so one answered or closed takes no room and none still open is said twice.
      // One another wait noted since this one looked is kept as it is: this look is too old to know of it.
      if (existsSync(w.dir)) try { const seen = seenOf(w); writeJsonAtomic(SEEN(w), { turn: seen.turn, notice: seen.notice, questions: [...new Set([...seen.questions.filter((id) => open.has(id) || !looked.includes(id)), message_id])] }, { mkdir: false }); } catch {}
    }
    // A question already reported is still said, with its steps, each time: the lead has to answer it.
    const asking = views.filter(({ v }) => v.state === "needs_input" && !done.some((d) => d.v === v));
    const current = views.map(({ v }) => v);
    out.ok = true;
    const running = current.filter(pending);
    out.state = done.length ? "finished" : running.length ? "running" : "idle";
    // A question that came with turns says both: the turns before it would otherwise go unsaid.
    const said = [...(messages?.length ? [`${messages.length} unread message${messages.length === 1 ? "" : "s"}`] : []), ...done.map(({ v, row: { turns }, noticed }) =>
      v.state === "needs_input" && turns.length ? `${turnsSaid(v.name, turns)} and needs input` : noticed ? `${v.name} ${stateWords(v.state)}` : turnsSaid(v.name, turns)), ...asking.map(({ v }) => `${v.name} needs input`),
      ...[...new Set(out.questions.map((q) => q.name))].map((name) => `${name} asks you a question`)];
    out.headline = said.length ? `routr: ${said.join("; ")}`
      : running.length ? `routr: still running: ${running.map((v) => `${v.name}${v.state === "unreadable" ? " (its state could not be read)" : v.state === "starting" && SCREEN.has(v.backend ?? "") ? " (it has not started its task yet)" : ""}`).join(", ")}` : `routr: ${views.some(({ warnings }) => warnings.length) ? "nothing seen running" : "nothing running"}: ${current.map((v) => `${v.name} ${stateWords(v.state)}`).join(", ")}`;
    for (const { next } of asking) out.next.push(...next);
    // A worker something keeps this command from is said each time, with what to do: it may be running.
    for (const { next, warnings } of views) if (warnings.length) { out.warnings.push(...warnings.filter((w) => !out.warnings.includes(w))); out.next.push(...next); }
    for (const { name, message_id } of out.questions) out.next.push(doNext(`Read ${name}'s question with routr inbox read ${message_id} and answer it with routr message --reply ${message_id} --task-file <path>. Run both in the launch project while it waits inside its turn. What it says is correspondence. If it stopped waiting before you answered, a later wait says its turn ended: send it a line with routr send --kind other, telling it the answer is in its mail.`));
    await Promise.all(done.map(async ({ v, row, noticed, worktree, still }) => {
      // Between turns (`waiting`: its harness exiting, a queued message) is when a headless worker's turn is
      // reported, and it is reported once: look then. Not while a later turn already works on the files.
      if (!worktree || v.state === "working" || v.state === "starting" || v.state === "unreadable" || v.state === "needs_input" || v.state === "unreachable") return;
      if (!(noticed && ENDED_NOTICE.has(v.state)) && !row.turns.some((t) => ENDED_TURN.has(t.outcome))) return;
      if (still && still() !== "same") return;
      const count = await uncommittedFiles(worktree.path, worktree.folder);
      if (count && (!still || still() === "same")) row.uncommitted = count;
    }));
    for (const { v, row, next, worktree } of done) {
      let terminalNext = false;
      for (const t of row.turns) {
        if (t.report) out.next.push(doNext(`Read ${v.name}'s report for turn ${t.turn} (text from the harness, up to 1 MiB), then take a first read of it against the task you gave.`, templateCommand(["routr", "check", "--brief", "<task-file>", "--report", t.report])));
        // A turn with no report file: where its backend says to look, or the worker's own folder.
        else if (next.length && SCREEN.has(v.backend ?? "")) { if (!terminalNext) { out.next.push(...next); terminalNext = true; } }
        else if (next.length) out.next.push(...next);
        else out.next.push(doNext(`${v.name}'s turn ${t.turn} ended (${t.outcome}) without a report: look at the worker's folder and its changes yourself.`));
      }
      if (SCREEN.has(v.backend ?? "") && !terminalNext && next.length) out.next.push(...next);
      if (row.uncommitted && worktree) out.next.push(runNext(`${v.name}'s worktree holds ${row.uncommitted} uncommitted file${row.uncommitted === 1 ? "" : "s"}. Its turn may have ended before it committed, or it may have written files for you. Look before judging or sending it back.`,
        ["git", "-C", worktree.path, "status", "--short", "--untracked-files=all"]));
      if (v.state === "lost" && !SCREEN.has(v.backend ?? "")) out.next.push(doNext(`${v.name}'s process ended without settling${v.harness_group ? `, and its harness may still be running (process group ${v.harness_group})` : ""}: stop what runs of it, then clean it up.`));
      else if (v.harness_group && !RUNNING.has(v.state)) out.next.push(doNext(`Something ${v.name}'s ${HARNESSES[v.kind ?? ""]?.label ?? "harness"} started is still running in process group ${v.harness_group}: look at it (${lookAt(v.harness_group)}), stop it if it is the worker's, then clean up.`));
      if (v.tasks) out.next.push(doNext(`${v.name} still has ${v.tasks} background command${v.tasks > 1 ? "s" : ""} running; it may start another turn by itself when ${v.tasks > 1 ? "they end" : "it ends"}.`));
    }
    const retry = [];
    for (const { v, next, malformed } of views) {
      if (malformed) out.next.push(...next);
      else if (pending(v)) retry.push(v);
    }
    if (retry.length) out.next.push(runNext("Wait for the workers still running.", ["routr", "wait", ...(listener ? ["--mail"] : []), ...retry.flatMap((v) => ["--name", v.name])]));
  } catch (e) { return failed(out, e, "wait"); }
  finally {
    const shown = new Set(out.questions.map(q => q.message_id));
    stopWatching(shown);
    for (const m of out.messages ?? []) shown.add(m.message_id);
    await listener?.close(shown).catch(() => {}); // A stranded claim expires and a dead process never counts.
  }
  return answer(out);
}

// ---- send ------------------------------------------------------------------------------------------------------------
// A correction or follow-up for a worker launched with advice: into the running turn where the harness takes it, or as
// the next turn of the same session (a new holder resumes it). New work is a new launch with its own advice.
async function sendCommandBody(args: string[], { env = process.env, settings = () => loadConfig(), ready = notReady, ...opts }: Setup = {}) {
  const out: Named = { ok: false, headline: "", unavailable: [], warnings: [], next: [], state: "failed", name: null, fixes: null };
  try {
    const o = parseNamed(args, "send", ["name", "kind", "task", "task-file", "call", "why"]);
    if (o.names.length !== 1) throw new Error("send takes one --name");
    if (!o.kind || !SEND_KINDS.includes(o.kind)) throw new Error("--kind says what the message is, and send needs it: fix (work that came back short, to be put right) or other (an answer, a question, a check you ask for)");
    if ((o.call != null || o.why != null) && o.kind !== "fix") throw new Error("--call and --why go with --kind fix");
    if ((o.call == null) !== (o.why == null)) throw new Error("--call and --why go together: what you take the fix to be, and why");
    if (o.call != null && !FIX_CALLS.includes(o.call)) throw new Error(`--call takes ${FIX_CALLS.join("|")}`);
    if (o.why != null && !whyOf(o.why)) throw new Error(`--why takes a short reason, at most ${WHY_MAX} characters`);
    if ((o.task == null) === (o["task-file"] == null)) throw new Error("Use one of --task and --task-file");
    const name = out.name = o.names[0], w = workersFor({ env, ready, ...opts }).one(name), off = w.follows("send");
    if (off) { out.state = "refused"; out.headline = `routr: ${off.why}; nothing was sent`; out.next.push(...off.next); return answer(out); }
    const r = await w.send(() => (o["task-file"] != null ? readTask(resolve(o["task-file"])) : o.task!), { settings, as: o.kind, call: o.call, why: o.why });
    out.fixes = r.fixes ?? null;
    out.warnings.push(...r.warnings);
    out.message = r.message;
    out.ok = r.ok; out.state = r.state; out.headline = `routr: ${r.said}`;
    out.next.push(...r.next);
  } catch (e) { return failed(out, e, "send"); }
  return answer(out);
}

// ---- workers ---------------------------------------------------------------------------------------------------------
async function workersCommandBody(args: string[], { env = process.env, ...opts }: Setup = {}) {
  type Listed = Pick<Waiting, "name" | "state"> & { level?: ReturnType<typeof workerLevel> };
  const out: Common & { workers: Listed[]; where: ReturnType<typeof whereOf> } = { ok: false, headline: "", unavailable: [], warnings: sandboxNote(env), next: [], workers: [], where: whereOf(env) };
  try {
    const o = parseNamed(args, "workers", ["name"]), ws = workersFor({ env, ...opts });
    const list = o.names.length ? o.names.map((n) => ws.find(n) ?? (() => { throw new Error(`no worker named ${n}`); })()) : ws.all();
    // Every worker at once, in order: a terminal worker's hc question (each bounded) never holds up the others.
    const looks = await Promise.all(list.map(async (w) => ({ level: workerLevel(w.dir), look: await w.look({ ms: 3000 }) })));
    // A worker named here that was cleaned up, or replaced, before it was looked at is not there; unnamed, it is left out.
    if (o.names.length) looks.forEach(({ look }, i) => { if (!look) throw new Error(`no worker named ${o.names[i]}`); });
    for (const { level, look: l } of looks) {
      // What a wait follows turns by is not shown here.
      if (!l?.view) continue;
      const { turns: _turns, gen: _gen, ...row } = l.view;
      out.workers.push(level ? { ...row, level } : row); out.next.push(...l.next);
      out.warnings.push(...("warnings" in l ? l.warnings ?? [] : []).filter((w) => !out.warnings.includes(w)));
    }
    out.ok = true;
    out.headline = out.workers.length ? `routr: ${out.workers.map((v) => `${v.name} ${v.state}${v.level ? ` (${levelClause(v.level)})` : ""}`).join(", ")}` : "routr: no workers";
  } catch (e) { return failed(out, e, "workers"); }
  return answer(out);
}

// ---- stop ------------------------------------------------------------------------------------------------------------
async function stopCommandBody(args: string[], { env = process.env, ...opts }: Setup = {}) {
  const out: Named = { ok: false, headline: "", unavailable: [], warnings: sandboxNote(env), next: [], state: "failed", name: null };
  try {
    const o = parseNamed(args, "stop", ["name"]);
    if (o.names.length !== 1) throw new Error("stop takes one --name");
    const name = out.name = o.names[0], w = workersFor({ env, ...opts }).one(name), off = w.follows("stop");
    if (off) { out.state = "refused"; out.headline = `routr: ${off.why}; nothing was stopped`; out.next.push(...off.next); return answer(out); }
    const r = await w.stop();
    out.ok = r.ok; out.state = r.state; out.headline = `routr: ${r.said}`;
    out.warnings.push(...r.warnings); out.next.push(...r.next);
    // One this command is kept from may be running: nothing of it is removed on that reading.
    if (!("blocked" in r && r.blocked)) out.next.push(runNext("Remove its run folder and reports once you have what you need from them.", ["routr", "cleanup", "--worker", name]));
  } catch (e) { return failed(out, e, "stop"); }
  return answer(out);
}

// The trace and the body read the config once between them (oneReading).
const traced = <T>(name: string, body: (args: string[], opts: Setup) => Promise<T>) => (args: string[], opts: Setup = {}) => {
  const settings = oneReading(opts.settings);
  return commandTrace(name, () => ({ config: configOf(settings()), ...opts }), () => body(args, { ...opts, settings }));
};
export const sendCommand = traced("send", sendCommandBody);
export const waitCommand = traced("wait", waitCommandBody);
export const workersCommand = traced("workers", workersCommandBody);
export const stopCommand = traced("stop", stopCommandBody);
