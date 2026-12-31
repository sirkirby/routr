// Commands that observe or act on a terminal. Launch and the terminal runner own the process itself.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { delivered, handingOver } from "../../observability/traces.ts";
import { nothingSent, sentAs } from "../replies.ts";
import { HARNESSES } from "../../harnesses/harnesses.ts";
import { doNext, runNext, sendTemplate, templateCommand } from "../../cli/next.ts";
import { STARTUP_INPUT } from "../../launch/launch-answer.ts";
import { sendToTerminal, actHc, isAddress, client, statusWord, turnOf } from "../../platform/hc.ts";
import { readJsonFile, writeJsonAtomic } from "../../platform/state-files.ts";
import { unreadableWhy } from "../worker-record.ts";
import type { Worker, Context, Look, Stop } from "../adapters.ts";
import { RUN_FILE, SILENT_MS, unreported, silentWhy, addressOf, readStep, followSteps, observeTerminal,
  endTerminal, runRecord, sessionNow, launchTerminal } from "./backend-terminal.ts";

const SEND_FILE = "send.json", MESSAGE_FILE = "message";
type RecordHere = NonNullable<Worker["record"]>;
type Recorded = Worker & { record: RecordHere };
const nextMessage = (file: string) => `Your message is in ${file}. Read that whole file now and do what it says.`;
const TERMINAL_FOLLOWED = (w: RecordHere) => `${w.name} runs in ${w.terminal ? `terminal ${w.terminal}` : "a herdr-core terminal"}: follow it with hc`;
// An action follows the terminal that `observeTerminal` checked, never its reusable name. The record is checked too:
// replacing a worker between that look and the action does not let the old action reach the new worker.
const checkedTarget = (me: Worker, t: unknown): { why: string; code?: string } | { target: string } => {
  const same = me.still();
  if (typeof same === "object" && same.unreadable) return { why: unreadableWhy(me.name, "worker.json", same.unreadable), code: same.unreadable };
  if (same !== "same") return { why: `${me.name} was cleaned up and launched again meanwhile` };
  if (!t || typeof t !== "object" || !("address" in t) || !isAddress(t.address)) return { why: `${me.name} has no checked terminal address` };
  return { target: t.address };
};
const lookAgain = (name: string) => [runNext("Look again in a moment.", ["routr", "workers", "--name", name])];
const actionLook = (w: RecordHere, action: "send" | "stop" | "wait") => [runNext(`Look for ${w.name}'s terminal from the core that started it.`, ["hc", "ls", "--all"]),
  action === "send" ? doNext("Then send the message again.", sendTemplate(w.name))
    : action === "wait" ? runNext("Then wait for it again.", ["routr", "wait", "--name", w.name])
      : runNext("Then stop it again.", ["routr", "stop", "--name", w.name])];
const cleanupStep = (w: RecordHere, state: string) => runNext(`${w.name}'s terminal ${state === "gone" ? "is gone" : "has finished"}: finish the worker, which removes its worktree through its checks and then its record.`, ["routr", "cleanup", "--worker", w.name]);

// ---- the adapter: what the worker commands do to a terminal worker ---------------------------------------------------
// `me` and `ctx` as the worker module gives them (backend-headless.ts says what each holds). Only watch stays on the
// worker's own terminal.
export const terminal = {
  start: launchTerminal,
  // The runner's record in the run folder: what decides where a worker whose record cannot be read runs.
  owns: (dir: string) => existsSync(join(dir, RUN_FILE)),
  follows: (me: Worker, op: string) => {
    const w = me.record;
    if (!w) return null;
    return op === "watch" ? { why: TERMINAL_FOLLOWED(w), next: [] } : null;
  },
  // In `workers`: its record, and where its terminal is (observeTerminal). A finished or gone one is finished with
  // cleanup --worker, never by removing its worktree: its record would stay, and so would its row there.
  async look(me: Recorded, { ms, wait = false, at = Date.now() }: Partial<Look> = {}, { hc }: Pick<Context, "hc"> = {}) {
    const w = me.record, seen = await observeTerminal(w, me.dir, { ...(hc ? { hc } : {}), ms }), status = seen.terminal ? statusWord(seen.terminal) : null;
    // Wait asks explicitly for a headless-shaped view, with one report-less turn for each turn hc counted. A successful
    // send records the turn it started: an idle reading at or before that turn stays pending until core advances it.
    if (wait) {
      const turn = seen.terminal ? turnOf(seen.terminal) : 0;
      const sent = readJsonFile(join(me.dir, SEND_FILE)).value;
      const last = sent && typeof sent === "object" && "turn" in sent ? sent.turn : null;
      const sentTurn = typeof last === "number" && Number.isSafeInteger(last) && last >= 0 ? last : null;
      // A question returns as needs_input, for the lead to answer: `blocked`, or launch's rule for one the harness reports
      // nothing for, counted from when its runner started it (measured live 2026-11-11: Claude Code at its folder question
      // gave status null, turn 0, reported false, and a wait read it as starting until its timeout). Before that, at turn
      // 0 with nothing sent, an idle or silent harness has not started its task: once a startup question is answered, hc
      // reports idle at turn 0 until the harness takes up its prompt. It is waited on as starting, not reported idle.
      const live = seen.state === "in_terminal", h = HARNESSES[w.kind as keyof typeof HARNESSES], ran = live ? runRecord(w.name, me.dir).value : null;
      const since = ran && typeof ran === "object" && "started_at" in ran ? Date.parse(String(ran.started_at)) : NaN;
      const asking = !live ? null : status === "blocked" ? `${h.label} is waiting at a question.`
        : unreported(seen.terminal, ran) && at - since >= SILENT_MS ? silentWhy(h) : null;
      const state = seen.state === "unknown" ? "unreachable" : seen.state === "gone" ? "lost" : seen.state === "finished" ? "stopped"
        : asking ? "needs_input" : status === "working" || (sentTurn != null && turn <= sentTurn) ? "working" : status === "error" ? "failed"
        : turn === 0 && sentTurn == null && (status === "idle" || status == null) ? "starting" : "idle";
      const answerStep = turn === 0 && sentTurn == null
        ? doNext(`${STARTUP_INPUT} Once it is answered the worker goes on by itself: do not launch it again.`, templateCommand(["hc", "keys", addressOf(w), "<keys>"]))
        : doNext("Answer it within the task's scope, or ask the user and leave it waiting; ask the user for a secret or sign-in.", templateCommand(["hc", "keys", addressOf(w), "<keys>"]));
      const next = seen.state === "unknown" ? actionLook(w, "wait") : seen.state === "gone" ? [cleanupStep(w, "gone")]
        : seen.state === "finished" ? [readStep(w), cleanupStep(w, "finished")]
        : asking ? [readStep(w), answerStep, runNext("Once it is answered, wait again.", ["routr", "wait", "--name", w.name])] : [readStep(w)];
      const known = await sessionNow(w, me.dir);
      return { view: { name: w.name, kind: w.kind, model: w.model, effort: w.effort ?? null, cwd: w.cwd, backend: "terminal", terminal: w.terminal ?? null, state, gen: 0, turn,
        seconds_since_event: null, last_tool: null, tasks: 0, queued: 0, session: known.session ?? null, ...("missing" in known && known.missing ? { session_missing: known.missing } : {}), report: null,
        ...(seen.state === "in_terminal" ? { status } : {}), ...(seen.why ? { why: seen.why } : asking ? { why: asking } : {}),
        turns: Array.from({ length: turn }, (_, i) => ({ turn: i + 1, outcome: "finished", report: null, delivered: 0 })) },
      next };
    }
    const known = await sessionNow(w, me.dir);
    const view = { name: w.name, kind: w.kind, model: w.model, effort: w.effort ?? null, cwd: w.cwd, backend: "terminal", terminal: w.terminal ?? null, state: seen.state,
      ...(seen.state === "in_terminal" ? { status } : {}), ...(seen.why ? { why: seen.why } : {}), session: known.session ?? null, ...("missing" in known && known.missing ? { session_missing: known.missing } : {}) };
    const next = seen.state === "in_terminal" ? followSteps(w)
      : seen.state === "unknown" ? [seen.next]
      : [cleanupStep(w, seen.state)];
    return { view, next };
  },
  // A terminal may be working or have an unseen hc turn. Its current status decides which.
  pending: () => true,
  async send(me: Recorded, message: string, { hc = client }: Pick<Context, "hc"> = {}) {
    const w = me.record, seen = await observeTerminal(w, me.dir, { hc });
    if (seen.state !== "in_terminal") return ["finished", "gone"].includes(seen.state)
      ? nothingSent(`${w.name} is not running`, [cleanupStep(w, seen.state)], { code: "refused", why: "ended" })
      : nothingSent(`whether ${w.name}'s terminal runs is not known`, actionLook(w, "send"));
    const checked = checkedTarget(me, seen.terminal);
    if ("why" in checked) return nothingSent(checked.why, checked.code ? me.damaged(checked.code) : lookAgain(w.name));
    // Never typed into a harness at a question: hc presses Enter, and at Claude Code's folder question that picks its
    // default, "No, exit" (seen 2026-11-10: the worker's terminal finished). A harness that has reported no status
    // yet is starting or at a question it reports nothing for. `blocked` is at one.
    const word = statusWord(seen.terminal);
    if (word == null || word === "blocked") {
      const answer = [readStep(w), doNext("Read the question and answer it only when it is yours to answer; then send the message again.", templateCommand(["hc", "keys", checked.target, "<keys>"]))];
      return nothingSent(word === "blocked" ? `${w.name} is at a question` : `${w.name} has reported no status yet: it is starting, or at a question it reports nothing for`, answer);
    }
    const file = join(me.dir, `${MESSAGE_FILE}-${randomUUID().replace(/-/g, "")}.md`);
    writeFileSync(file, message, { flag: "wx", mode: 0o600 });
    handingOver();
    const reply = await sendToTerminal(checked.target, nextMessage(file), hc, word);
    // Bookkeeping for wait: a write that fails never turns a delivered message into a failed send.
    if (reply.code === "handed_to_harness" && reply.turn != null) try { writeJsonAtomic(join(me.dir, SEND_FILE), { turn: reply.turn }, { mkdir: false, mode: 0o600 }); } catch {}
    const sent = sentAs(w.name, w.kind, reply);
    // The id it took the message under, looked up again: one its harness wrote after launch looked is found now.
    if (sent.ok) delivered({ ...w, backend: "terminal" }, await sessionNow(w, me.dir).catch(() => null));
    if (reply.code === "refused") sent.next.push(readStep(w), doNext("Read the question and answer it only when it is yours to answer.", templateCommand(["hc", "keys", checked.target, "<keys>"])));
    return sent;
  },
  async stop(me: Recorded, { hc = client }: Pick<Context, "hc"> = {}): Promise<Stop> {
    const w = me.record, seen = await observeTerminal(w, me.dir, { hc }), base = { warnings: [], next: [] };
    if (["finished", "gone"].includes(seen.state)) return { state: "absent", ok: true, said: `${w.name} is not running`, ...base };
    if (seen.state === "unknown") return { state: "unknown", ok: false, said: `whether ${w.name}'s terminal runs is not known; nothing was stopped`, warnings: [], next: actionLook(w, "stop") };
    const checked = checkedTarget(me, seen.terminal);
    if ("why" in checked) return { state: "unknown", ok: false, said: `${checked.why}; nothing was stopped`, warnings: [], next: checked.code ? me.damaged(checked.code) : lookAgain(w.name) };
    const killed = await actHc(["kill", checked.target], hc, 15000);
    if (killed.ok) return { state: "stopped", ok: true, said: `stopped ${w.name}`, ...base };
    if (killed.code === "not_found") return { state: "absent", ok: true, said: `${w.name} is not running`, ...base };
    return { state: "unknown", ok: false, said: killed.code === "refused" ? `hc refused to stop ${w.name}; nothing was stopped` : `whether hc received the request to stop ${w.name} is not known`, warnings: [], next: lookAgain(w.name) };
  },
  end: (me: Recorded, opts: { dryRun: boolean; out: Pick<import("../../launch/launch-answer.ts").LaunchResult, "steps" | "warnings" | "ran">; assertOwned(): void }, { hc }: Pick<Context, "hc"> = {}) => endTerminal(me.record, me.dir, { ...opts, ...(hc ? { hc } : {}) }),
  // The worker's own session, as sessionNow has it: `{ session }`, or `{ missing }`.
  session: (me: Recorded) => sessionNow(me.record, me.dir),
  // Nothing of a terminal worker outlives its terminal but its run folder.
  release: () => {},
};
