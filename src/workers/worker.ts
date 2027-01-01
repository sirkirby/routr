// The worker module: what the worker commands do to one worker, whatever runs it. `workers()` finds workers by name in a
// record store; each Worker looks, sends, stops and checks it is still itself through the adapter for its backend,
// chosen from its record in one table (ADAPTERS), and nowhere else: launch starts a worker through the same table. Looking follows the name: the record
// there now. Acting follows the identity: the record an action starts with, its id checked where it acts. What a backend's own files and
// processes say (a holder's probe states and replies, hc's answers) is classified inside its adapter: a command gets
// fixed codes, routr's own words, paths and checked numbers, never text from outside. A refusal is a `Refused`, carrying
// the warnings and next steps gathered before it. Finishing a worker (cleanup --worker) is here too: under its lock, only
// while it is still the worker that was looked at, its backend's part, then its worktree and run folder.
import { warning } from "../cli/warnings.ts";
import { linkWorker } from "../observability/traces.ts";
import { existsSync } from "node:fs";
import { recordStore, skippedStop, unreadableWhy, usableRecord } from "./worker-record.ts";
import { ADAPTERS, workerFor } from "./adapters.ts";
import { git } from "../platform/worktree.ts";
import { worktreesFromGit } from "../platform/worktree-status.ts";
import { HARNESSES, notReady } from "../harnesses/harnesses.ts";
import { configOf, workerDisabled } from "../setup/config.ts";
import { displayCommand, doNext, recordNext, runNext, sendTemplate, takeOverNext } from "../cli/next.ts";
import { CLOSING, OFF } from "../cli/wording.ts";
import { inCore } from "../launch/backends.ts";
import { folderId, isFolder, realOr, STATE_DIR } from "../platform/state-files.ts";
import { isDeepStrictEqual } from "node:util";
import { fixesSent, note, removeRunFolder, rowLink, runIn } from "../ledger/observed.ts";
import { usedBy, usedStep } from "../ledger/used.ts";
import { awaitsJudgement, FIX_CALLS, FIX_CHECKPOINT } from "../ledger/ledger.ts";

// The states of a send the worker took (every backend's words for it).
import type { ManagedRecord, Stored } from "./worker-record.ts";
import type { Context, Worker, Look } from "./adapters.ts";
import type { Cleanup } from "./cleanup.ts";
import type { Step } from "../cli/next.ts";
import type { Options } from "../launch/launch.ts";
import { BAGGAGE_MEMBERS, savedCarriers } from "../platform/worker-env.ts";
import { sessionId } from "../observability/trace-context.ts";
import { fields } from "../platform/fields.ts";

type Registry = typeof ADAPTERS;
type Adapter = Registry[keyof Registry];
type RecordHere = ManagedRecord;
// Older headless and terminal records can name the launching session only in the
// two leading members routr wrote together. An inherited conversation alone proves nothing.
function scopeOf(worker: Stored) {
  const owner = worker.lead_session;
  let legacy = null;
  if (owner === undefined) {
    const [lead, name] = savedCarriers(worker.carriers).carriers.BAGGAGE?.split(",", 2) ?? [];
    const prefix = BAGGAGE_MEMBERS.lead + "=";
    if (lead?.startsWith(prefix) && name === BAGGAGE_MEMBERS.name + "=" + worker.name) legacy = sessionId(lead.slice(prefix.length));
  }
  return { lead: worker.lead, backend: worker.backend, owner, legacy, record: worker };
}
type Scope = ReturnType<typeof scopeOf>;
type Found = { worker?: RecordHere; scope?: Scope; unreadable?: string; invalidId?: unknown };
type Setup = Partial<Omit<Context, "store">> & { root?: string; adapters?: Registry; usedRead?: Parameters<typeof usedBy>[2] };
type Finish = { dryRun?: boolean; deleteBranch?: boolean; expect?: { id?: string; states?: string[] }; settleMs?: number };
type Send = { settings: NonNullable<Options["settings"]>; as: string; call?: string; why?: string };
type Observe = Partial<Look> & { kept?: boolean; only?(scope: Scope): boolean };
const TAKEN = new Set(["delivered", "queued", "resumed"]);
// A worker's own session as its backend holds it, or why it holds none: a backend with no way to say has none.
const sessionOf = async (adapter: Adapter, me: Worker, done: {worktree?: string}) => { try { return (await adapter.session?.(me, done)) ?? { missing: "no_source" }; } catch { return { missing: "not_found" }; } };
const manageable = (record: Stored): record is ManagedRecord => usableRecord(record, HARNESSES);
const adapterFor = (adapters: Registry, record: Stored) => (typeof record.backend === "string" && Object.hasOwn(adapters, record.backend) ? adapters[record.backend as keyof Registry] : adapters.headless);

export class Refused extends Error {
  state: string;
  warnings: string[];
  next: Step[];
  constructor(message: string, { state = "failed", warnings = [], next = [] }: {state?: string; warnings?: string[]; next?: Step[]} = {}) { super(message); this.name = "Refused"; this.state = state; this.warnings = warnings; this.next = next; }
}
// Any failure as a Refused, with what was gathered before it first: its words, and the steps it carried.
const refusedWith = (e: unknown, warnings: string[] = [], next: Step[] = []) => {
  if (e instanceof Refused) { e.warnings = [...warnings, ...e.warnings]; e.next = [...next, ...e.next]; return e; }
  return new Refused(String(fields(e).message ?? e), { warnings, next: [...next, ...(e instanceof Error && 'next' in e && Array.isArray(e.next) ? e.next : [])] });
};

// The lead's own checkpoint on repeated fixes: from the third, send hands nothing over until the lead says what it takes
// the fix to be and why, and from the fourth it also asks the lead to look at the code itself. routr only asks, when the
// fix is about to go: it has no opinion on the answer, and no number of fixes is refused once there is one. Why here: a
// lead under load passed five tasks' review findings on 4 to 15 times, past a guide that said to step back (issue 261).
function checkpoint(name: string, { fixes: { count }, launch_id, ledger }: ReturnType<typeof fixesSent>) {
  const asked = "is the design underneath wrong (design: change that, not one more instance of it), is it an edge case hardly anyone will meet (edge-case: it may need no fix), or is it a real new defect (defect)?";
  return { ok: false, state: "refused", message: { code: "refused", why: "call_needed" },
    said: `${count} fixes have gone to ${name}'s work already; nothing was sent: say what this one is first`,
    next: [doNext(count + 1 === FIX_CHECKPOINT ? `Question this fix before you send it: ${asked} Then send it with your call and a short reason, or do not send it.`
      : `Get involved before another round: read the code yourself and check the design it rests on. Then question this fix: ${asked} Send it with your call and a short reason, or make the change another way.`,
    sendTemplate(name, ["fix", "--call", `<${FIX_CALLS.join("|")}>`, "--why", "<reason>"])),
    ...(launch_id ? [takeOverNext(launch_id, ledger)] : [])] };
}

// A worker file that stays unreadable (its permissions, or damage), and routr acts on none of the worker: what a person
// does then. `w` is its record when that was read, for its worktree.
const damagedNext = (dir: string, name: string, w: Worker["record"] = null, code?: string | null) => {
  const tree = w?.worktree ? `, finish its worktree with ${displayCommand(["routr", "cleanup", "--cwd", w.worktree.source, "--path", w.worktree.path])}` : w ? "" : ", identify and finish any worktree it used";
  const finish = `make sure nothing of it still runs${tree}, keep what you need from ${dir}, then remove that folder yourself.`;
  if (code === "invalid") return [doNext(`Inspect ${name}'s malformed record and state. Before manual cleanup, ${finish}`)];
  return [runNext("Look again in a moment.", ["routr", "workers", "--name", name]),
    doNext(`If it stays unreadable, routr will not act on ${name}: check the file's permissions, or whether it is damaged; then ${finish}`)];
};
// A worker whose record cannot be read, as every command shows it: there, with nothing it would have said.
const unreadableView = (name: string) => ({ name, kind: null, model: null, effort: null, cwd: null, state: "unreadable", gen: 0, turn: 0, seconds_since_event: null,
  last_tool: null, tasks: 0, queued: 0, session: null, report: null, turns: [] });

// `root`: the state folder the records are under. `env`, `ready`, `spawn` and `hc` are what an adapter starts or asks
// with; a test passes fakes, and `adapters` to replace the table. `usedRead`: what the read of a session's count runs
// with (used.ts's seams), for a test.
export function workers({ root = STATE_DIR(), adapters = ADAPTERS, env = process.env, ready = notReady, spawn, hc, herdr, usedRead = {} }: Setup = {}) {
  const store = recordStore(root), ctx = { env, ready, spawn, hc, herdr, store };
  // Every record a command reads is linked to its launch's span, where that command is traced.
  const read = (name: string): Found => {
    const { worker, unreadable } = store.read(name);
    if (!worker) return { unreadable };
    // An invalid command input does not erase the lead a parsed record belongs to.
    const scope = scopeOf(worker);
    if (!manageable(worker)) return { scope, unreadable: "invalid", invalidId: worker.id };
    linkWorker(worker);
    return { worker, scope };
  };

  // Identity: the record under the name now against the id an action started with, compared as they are written, as
  // send and watch always have. A name is not an identity.
  const identity = (name: string, id: unknown, prior: RecordHere | null): ReturnType<Worker["still"]> => { const r = store.read(name); return r.unreadable ? { unreadable: r.unreadable } : !r.worker ? "gone" : r.worker.id !== id ? "replaced"
    : !manageable(r.worker) ? { unreadable: "invalid" }
    : prior?.backend === "pane" && ["backend", "pane", "pane_terminal", "pane_opened", "herdr_socket"].some((key) => prior[key] !== r.worker?.[key]) ? "replaced" : "same"; };
  // The worker as one read found it, for an action: its record (or why there is none), the adapter that record picks
  // from the table, and `me`, what that adapter is given. With no record to say, the run folder's own markers say whose
  // it is, or nothing does. `me.still()` checks the record's id as read here.
  const actor = (name: string, found: Found) => {
    const dir = store.runDir(name), record = found.worker ?? null, unreadable = found.unreadable ?? null;
    const backend = record ? record.backend : (Object.keys(adapters) as (keyof Registry)[]).find((k) => adapters[k].owns?.(dir)) ?? null;
    const adapter = record ? adapterFor(adapters, record) : backend ? adapters[backend as keyof Registry] : null, id = record ? record.id : found.invalidId;
    return { record, unreadable, backend, adapter, me: workerFor(name, dir, record, unreadable, damagedNext, () => identity(name, id, record)) };
  };
  const refuseIfFollowed = (act: ReturnType<typeof actor>, op: string) => { const off = act.record ? act.adapter!.follows(act.me, op) : null; if (off) throw new Refused(off.why, { state: "refused", next: off.next }); };
  // An action reads the worker again where it starts, as the commands always have: never from what an earlier read found.
  const actorNow = (name: string) => {
    const act = actor(name, read(name));
    if (!act.record && !act.unreadable) throw new Refused(`no worker named ${name}; routr workers lists them`);
    return act;
  };

  // A worker by its name, as `found` (the store's read) found it: a record, one that cannot be read, or a folder with no
  // record of routr's (`all({ strangers })` only). Observations (look, pending) follow the name: each reads the record
  // there now and answers for it, through the adapter it picks. Actions (send, stop) follow the identity: each reads the
  // record where it starts, and its adapter checks that record's id (`still()`) where it acts. What was found here
  // decides only `follows` (whether a command acts on it at all), the adapter a wait keeps looking through, and the id
  // `still()` compares with (watch's).
  const handle = (name: string, found: Found) => {
    const start = actor(name, found), dir = start.me.dir;
    // A wait looks at what it watches through the adapter it chose when it began; one whose record could not be read
    // then is looked at as headless, as every worker was before terminal workers.
    const kept = start.record ? start.adapter! : adapters.headless;
    const meFor = (r: RecordHere) => workerFor(name, dir, r, null, damagedNext, () => identity(name, r.id, r));
    return {
      name, dir, scope: found.scope, record: start.record, unreadable: start.unreadable, backend: start.backend, still: start.me.still,
      follows: (op: string) => (start.record ? start.adapter!.follows(start.me, op) : null),
      // What it looks like now: { view, next }, or null when no record of routr's is there (cleaned up). One whose record
      // cannot be read is shown, as `unreadable`, never left out as no worker. `kept`: through the adapter chosen when
      // this handle was made, as a wait does for what it watches; otherwise through the one the record now picks.
      // `only`: asked of the record this look reads, before anything is asked of its backend; where it says no, the
      // answer is `{ left: true }` and nothing was looked at. The read and the question are one step, so a look is
      // never made of a worker its caller does not cover.
      async look({ check = true, ms, kept: keep = false, wait = false, at, only }: Observe = {}) {
        const now = read(name);
        if (only && now.scope && !only(now.scope)) return { left: true as const };
        if (now.unreadable) return { view: unreadableView(name), malformed: now.unreadable === "invalid",
          next: now.unreadable === "invalid" ? damagedNext(dir, name, null, now.unreadable) : [] };
        if (!now.worker) return null;
        const me = meFor(now.worker);
        const result = await (keep ? kept : adapterFor(adapters, now.worker)).look(me, { check, ms, wait, ...(at == null ? {} : { at }) }, ctx);
        return wait ? { ...result, still: me.still, worktree: now.worker.worktree } : result;
      },
      // Whether a wait with no names watches it, from what is there now. One whose record cannot be read is: it may be
      // running. A folder with no record of routr's is asked as a headless worker's would be, and the wait refuses it
      // when it runs.
      pending(reported: number) {
        const now = read(name);
        if (now.unreadable) return true;
        return Boolean((now.worker ? adapterFor(adapters, now.worker) : adapters.headless).pending(now.worker ? meFor(now.worker) : { ...start.me, record: null }, reported, ctx));
      },
      // A message for it, from `message()` (read only after the warnings that come before it), and what its lead says it
      // is (`as`, `call`, `why`). Answers { state, ok, message, said, warnings, next, fixes } or throws Refused.
      async send(message: () => string, { settings, as, call, why }: Send) {
        const warnings: string[] = [];
        try {
          const act = actorNow(name), { record, adapter, me } = act;
          if (!record || !adapter) throw new Refused(unreadableWhy(name, "worker.json", act.unreadable ?? "invalid"), { next: me.damaged() });
          refuseIfFollowed(act, "send");
          const sent = fixesSent(me.dir), fix = as === "fix";
          if (fix && !call && sent.fixes.count + 1 >= FIX_CHECKPOINT) return { ...checkpoint(name, sent), warnings, fixes: sent.fixes };
          if (fix && !sent.fixes.all) warnings.push(warning("fixes_unknown", `routr could not count every fix sent to ${name} (its notes do not say, or cannot be read): there may be more than ${sent.fixes.count}`));
          warnings.push(...(adapter.beforeSend?.(me) ?? []));
          const text = message();
          if (!text?.trim()) throw new Error("The message must not be empty");
          const full = `${text.trim()}\n\n${CLOSING}`, big = adapter.limit?.(full);
          if (big) throw new Error(big);
          const loaded = settings(), config = configOf(loaded);
          warnings.push(...("notes" in loaded ? loaded.notes : []));
          if (workerDisabled(config, record)) throw new Error(OFF.launch(record.subscription ?? HARNESSES[record.kind].label, record.subscription ?? record.kind));
          const r = await adapter.send(me, full, ctx);
          // Noted when the worker has the message, however it took it: into its running turn, queued as its next, or
          // by resuming its session. A refusal, or a delivery routr could not confirm, notes nothing.
          const took = r.ok === true && TAKEN.has(r.state) && me.still() === "same";
          // Counted again from the notes, where another send may have landed meanwhile; what could not be noted is said.
          const noted = took && note(me.dir, "sent", { as, call, why }), { count, calls } = sent.fixes;
          if (took && fix && !noted) warnings.push(warning("fixes_unknown", `routr could not note this fix in ${me.dir}, so the next count will not have it`));
          const fixes = noted ? fixesSent(me.dir).fixes : took && fix ? { count: count + 1, calls: [...calls, ...(call ? [call] : [])], all: false } : sent.fixes;
          return { ...r, fixes, warnings: [...warnings, ...(r.warnings ?? [])] };
        } catch (e) { throw refusedWith(e, warnings); }
      },
      // Stop it: { state, ok, said, warnings, next }. A record that cannot be read is still stopped where the run folder
      // says what runs it; where nothing does, what runs of it is not known.
      async stop() {
        try {
          const act = actorNow(name);
          refuseIfFollowed(act, "stop");
          // Only a headless holder can prove its identity through its channel without a readable record.
          if (act.adapter?.stop && (act.record || act.backend === "headless")) {
            const { adapter, me } = act, folder = act.unreadable ? folderId(me.dir) : null;
            const same = () => (folder ? folderId(me.dir) === folder : me.still() === "same");
            const asked = Date.now();
            const r = await adapter.stop(me, ctx);
            if (r.state === "stopped" && same()) {
              // Noted, not closed: the row is closed once, by the command that removes this folder, which reads the note.
              // At the time the stop was asked for: a message the worker took while the answer was on its way resumed it.
              note(me.dir, "ended", { at: asked, end: "stopped" });
            }
            return r;
          }
          return { state: "unknown", ok: false, said: skippedStop(name, "worker.json", act.unreadable ?? "invalid"), warnings: [], next: act.me.damaged() };
        } catch (e) { throw refusedWith(e); }
      },
    };
  };
  const found = (name: string) => { const r = read(name); return r.worker || r.unreadable ? handle(name, r) : null; };

  return {
    // The worker of this name, or Refused when there is none of routr's (one whose record cannot be read is one).
    one: (name: string) => found(name) ?? (() => { throw new Refused(`no worker named ${name}; routr workers lists them`); })(),
    find: found,
    // Every worker in the store, in name order: an unreadable one kept, and a folder that is not one of routr's left out,
    // or, with `strangers`, kept with no record (for an unnamed wait, which says it is not a worker when it runs).
    all: ({ strangers = false } = {}) => store.names().map((n) => { const r = read(n); return r.worker || r.unreadable || strangers ? handle(n, r) : null; }).filter((w) => w != null),
    // `cleanup --worker`: removes a worker's run folder (its reports with it) once nothing of it runs, under the lock a
    // new holder is started under. A worktree launch made for it goes first, through cleanup's own checks (nothing
    // uncommitted, no file the worker made, no commit no branch holds), and the run folder stays when cleanup keeps the
    // worktree. Without one, its work, in its folder, is the lead's to integrate: cleanup touches no repository. Its
    // backend's part comes first: a headless worker's holder must be gone, a terminal worker's terminal is ended.
    // `expect: { id, states }` is for an action that finishes one worker it was shown: refused unless, under the lock,
    // the record is still that id and its look is in one of `states`. `out` is cleanup's answer, filled in place.
    async finish(name: string, { dryRun = false, deleteBranch = false, expect, settleMs }: Finish = {}, out: Cleanup): Promise<Cleanup> {
      const step = (s: string, ok: boolean, detail: string) => out.steps.push({ step: s, ok, detail });
      const refuse = (why: string, next: Step | Step[]) => { out.ok = false; out.state = "refused"; out.headline = `routr: kept ${name}: ${why}`; out.next.push(...(Array.isArray(next) ? next : [next])); step("refused", false, why); return out; };
      const dir = store.runDir(name);
      out.name = name;
      const first = read(name);
      if (first.unreadable) return refuse(unreadableWhy(name, "worker.json", first.unreadable), damagedNext(dir, name, null, first.unreadable));
      if (!first.worker) {
        if (existsSync(dir)) return refuse("its folder is not one routr's launch wrote", doNext(`Look at ${dir} yourself.`));
        out.ok = true; out.state = "absent"; out.headline = `routr: nothing to remove: no worker ${name}`; return out;
      }
      const it = actor(name, first);
      return store.lock(name, async (assertLock) => {
        // Read again under the lock: it may have changed while cleanup waited for it. Still this worker, by its id: one
        // cleaned up and launched again under that name meanwhile is another, and is not finished on this one's checks.
        const again = read(name), w = again.worker, same = it.me.still();
        if (!w || same !== "same") return refuse(again.unreadable ? unreadableWhy(name, "worker.json", again.unreadable) : "its record changed while cleanup waited", damagedNext(dir, name, null, again.unreadable));
        // A finish for a worker someone was shown binds its id: a record with none, or an action that names none, is
        // never finished by its name and state alone.
        if (expect) {
          if (typeof expect.id !== "string" || !expect.id || expect.id !== w.id) return refuse("its record changed while cleanup waited", damagedNext(dir, name));
          const seen = (await handle(name, again).look())?.view?.state ?? "gone";
          if (!expect.states?.includes(seen)) return refuse(`${name} is ${seen} now, not ${expect.states?.join(" or ")}`, runNext("Look at it.", ["routr", "workers", "--name", name]));
        }
        // On the record as it is now, under the lock: what a launch took from it while cleanup waited (the session id
        // of an agent it adopted) is not acted on.
        const { adapter, me } = actor(name, again);
        if (!adapter) return refuse("worker record unavailable", damagedNext(dir, name));
        // A lock excludes cooperating commands. The record itself may have been edited
        // during a live lookup, so check its authority again where each removal acts.
        const assertOwned = () => {
          assertLock();
          const current = read(name);
          if (current.unreadable) throw new Refused(unreadableWhy(name, "worker.json", current.unreadable), { state: "refused", next: damagedNext(dir, name, w, current.unreadable) });
          if (!current.worker || !isDeepStrictEqual(current.worker, w)) throw new Refused("the worker record changed during cleanup", { state: "refused", next: [runNext("Check the worker again.", ["routr", "workers", "--name", name])] });
        };
        const held = await adapter.end(me, { dryRun, out, assertOwned }, ctx);
        if (held) return refuse(held.why, held.next);
        let worktree; // what removing its worktree answered, for a backend whose worker ends with it (a pane's)
        if (w.worktree) {
          const { cleanup } = await import("./cleanup.ts");
          // The worktree at that path must still be this worker's: on its branch. One put there since is someone else's.
          const listed = await git(w.worktree.source, ["worktree", "list", "--porcelain"]);
          const there = listed.ok ? worktreesFromGit(listed.out).worktrees.find((x) => x.is_linked_worktree && realOr(x.path) === realOr(w.worktree!.path)) : null;
          if (!listed.ok) return refuse(`git could not list the worktrees of ${w.worktree.source} (${listed.code})`, runNext("Look at them.", ["git", "-C", w.worktree.source, "worktree", "list"]));
          const finish = doNext(`Look at ${w.worktree.path}; finish it with routr cleanup --cwd ${w.worktree.source} --path ${w.worktree.path} if it should go.`);
          // A detached one may still be the worker's own (it checked out a commit): never removed on that guess either.
          if (there?.is_detached && w.worktree.folder && isFolder(w.worktree.path, w.worktree.folder)) return refuse(`the worktree at ${w.worktree.path} is detached, no longer on ${w.worktree.branch}: what it holds is not checked`, finish);
          if (there && there.branch !== w.worktree.branch) return refuse(`the worktree at ${w.worktree.path} is ${there.branch ? `on branch ${there.branch}` : "detached"}, not on ${w.worktree.branch}: it is not the one launch made`, finish);
          if (there && !(w.worktree.folder && isFolder(w.worktree.path, w.worktree.folder))) return refuse(`the worktree at ${w.worktree.path} was made again since launch: it is not the one launch made`, finish);
          // Through git, as launch made it; in herdr-core with core's terminals checked too, but for this worker's own.
          // A pane worker's was opened by herdr as a workspace: removed through herdr, which sees what runs in its
          // panes and closes them with it (its adapter has checked this is the session it runs in).
          const core = w.backend === "pane" ? { HERDR_ENV: "1", ...(env.HERDR_PANE_ID ? { HERDR_PANE_ID: env.HERDR_PANE_ID } : {}), ...(env.HERDR_SOCKET_PATH ? { HERDR_SOCKET_PATH: env.HERDR_SOCKET_PATH } : {}) } : inCore(env) ? { HC_TERMINAL_ID: env.HC_TERMINAL_ID } : {};
          const r = await cleanup(["--cwd", w.worktree.source, "--path", w.worktree.path, ...(deleteBranch ? ["--delete-branch"] : []), ...(dryRun ? ["--dry-run"] : [])],
            { env: core, assertOwned, ...(hc ? { hc } : {}), ...(herdr && w.backend === "pane" ? { run: herdr } : {}), ownWorker: w.id, ownWorkerName: name, ownBranch: w.worktree.branch, settleMs, ...(w.worktree.folder ? { ownFolder: w.worktree.folder } : {}), ...(w.backend === "pane" ? { ownTerminal: w.pane_terminal } : {}) });
          out.ran.push(...r.ran); out.unavailable.push(...r.unavailable);
          // The worker's own process and its harness's process group were checked above; what that cannot see is said here.
          const label = HARNESSES[w.kind]?.label ?? "the harness";
          out.warnings.push(...r.warnings.filter((x) => !/cannot see whether anything runs/.test(x)),
            warning("detached_unseen", `cleanup cannot see a command ${name} started that left ${label}'s process group or detached itself${process.platform === "win32" ? ` (on Windows, anything once ${label} has ended)` : ""}: stop any such command before cleanup`));
          const why = r.steps.find((x) => x.step === "refused")?.detail;
          // What it did before it stopped is said too: a copy or a workspace it had already removed or closed.
          if (["refused", "failed"].includes(r.state)) out.steps.push(...r.steps.filter((x) => x.step !== r.state));
          if (!["removed", "absent", "planned"].includes(r.state)) return refuse(r.state === "failed" ? `its worktree could not be checked (${r.error})` : why ?? r.headline ?? "Could not check worktree", r.next);
          // git lists no worktree there, yet a folder is: whose it is cannot be told, so it and the worker's record stay.
          if (r.state === "absent" && existsSync(w.worktree.path)) return refuse(`git lists no worktree at ${w.worktree.path}, yet a folder is there: routr cannot tell it is the one launch made`, doNext(`Look at ${w.worktree.path}; remove it yourself if nothing in it is needed, then run cleanup again.`));
          worktree = r.state;
          out.worktree = r.worktree ?? { path: w.worktree.path, branch: w.worktree.branch };
          if (r.branch) out.branch = r.branch;
          for (const s of r.steps) out.steps.push(s);
          if (r.state === "removed") out.next.push(...r.next);
        }
        if (dryRun) { out.ok = true; out.state = "planned"; out.headline = `routr: would remove ${dir}${w.worktree ? ` and ${w.worktree.path}` : ""}`; step("plan", true, `Would remove ${dir} and its reports`); return out; }
        assertOwned();
        adapter.release(me, assertOwned);
        assertOwned();
        const foundRun = runIn(dir), ownLedger = rowLink(dir)?.ledger ?? null;
        // What its harness says the session used, for a run that has a row still open: asked now, with the worker's
        // harness ended above and its folder (which may hold its session id) still there.
        const turns = adapter.keptTurns?.(me);
        const used = foundRun && !foundRun.run.observed?.ended_at ? await usedBy(w, await sessionOf(adapter, me, { worktree }), { ...usedRead, ready, env, ...(turns ? { turns } : {}) }) : undefined;
        if (used) step("used", true, used.missing ? `No count of what its session used (${used.missing})` : usedStep(w));
        assertOwned();
        removeRunFolder(dir, { turns: adapter.observedTurns?.(dir), used });
        step("remove", true, `Removed ${dir} and its reports`);
        out.ok = true; out.state = "removed"; out.headline = `routr: removed worker ${name}`;
        if (!w.worktree) out.warnings.push(warning("work_kept", `${name} worked in ${w.cwd}: its changes there are yours to check and keep`));
        if (foundRun && awaitsJudgement(foundRun.run)) {
          out.warnings.push(warning("run_unjudged", "this run has no verdict yet"));
          // The template its launch gave, with the ledger that launch named: a verdict goes where the row is.
          out.next.push(recordNext({ ledger: ownLedger }, { launchId: foundRun.run.launch_id }));
        }
        return out;
      });
    },
  };
}
