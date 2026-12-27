// A linked answer and its notice have different lifetimes. The holder durably claims
// the notice before the first possible write. Losing either response never repeats it.
import { createHash } from "node:crypto";
import { fields } from "../platform/fields.ts";
import { awaitingReminder, expire, status, submit } from "./mail.ts";
import { current, exact, identifier, matchesWorker, newId, reachable, sameSession, type Caller, type Member } from "./participants.ts";
import type { Project, State } from "./store.ts";

// A clear keeps the MCP process alive. Bind the holder's claim to the
// approving hook as well, without changing the size of a pending notice.
function approvalOwner(m: Member) {
  if (!m.instance) throw new Error("missing sender instance");
  return m.hook ? createHash("sha256").update(m.instance + m.hook).digest("hex") : m.instance;
}
type Answer = { key: string; reply_to: string; text: string; run: string; kind: "other"; retry?: boolean };
export type Sender = Caller | ((s: State, now: number) => Member | undefined);
export function publish(project: Project, who: Sender, action: Answer, generation: (m: Member, enrollment: string | undefined) => number,
  gone?: (m: Member, gen: number, expired: boolean) => boolean) {
  return project.edit((s, now) => {
    const me = typeof who === "function" ? who(s, now) : current(s.members, who, now);
    if (!me) throw new Error("unavailable");
    me.seen = now;
    const { key, reply_to, text, run, kind, retry } = action;
    if (!exact(fields(action), ["key", "text", "reply_to", "run", "kind", ...(retry === undefined ? [] : ["retry"])]) ||
      kind !== "other" || retry !== undefined && typeof retry !== "boolean" || me.worker || !me.instance || !identifier(run))
      throw new Error("invalid continuation");
    const request = s.messages.find((m) => m.id === reply_to && m.request);
    const target = s.members.find((m) => m.id === request?.sender);
    if (!target?.worker || target.worker.owner !== me.id || target.worker.run !== run || request?.to !== me.id)
      throw new Error("wrong recipient");
    const prior = request.recipients[0]?.answer;
    const replay = s.messages.some((m) => m.sender === me.id && m.keys.includes(key));
    if (!prior && retry) throw new Error("no prior answer");
    // submit checks the target for a new answer. A retry reuses that answer, so it
    // must check the current run separately. Ordinary replays have no external effect.
    let checked: number | undefined;
    const result = submit(s, me, now, { key, reply_to, text }, (m) => { checked = generation(m, s.participation?.generation); return true; });
    const answer = s.messages.find((m) => m.id === result.message_id)!;
    // A new explicit retry can atomically fence an abandoned publication. If a
    // holder claimed first, uncertainty is durable and no replacement may run.
    const phase = answer.continuation?.phase;
    if (prior && (!answer.text || replay || !retry || phase !== "refused" && phase !== "pending")) return { result };
    if (!reachable(target) || !target.instance || !awaitingReminder(answer)) throw new Error("unavailable");
    // Unsettled notices retain both references beyond body expiry. Bound
    // new notices independently so a lost holder cannot fill the project.
    // Replacing a pending notice takes no additional slot.
    if (phase !== "pending") {
      const outstanding = s.messages.filter(m => m.continuation?.phase === "pending" || m.continuation?.phase === "uncertain");
      if (outstanding.length >= 256) {
        // Only reconcile under pressure. A lost claim is never a refusal.
        // Preserve the original answer and normal expiry and replay fences.
        const people = new Map(s.members.map(m => [m.id, m]));
        let remaining = outstanding.length;
        for (const m of outstanding) {
          const c = m.continuation!, member = people.get(m.to);
          if (!member || !gone?.(member, c.gen, m.text === null)) continue;
          c.phase = c.phase === "pending" ? "refused" : "orphaned";
          remaining--;
        }
        if (remaining >= 256) throw new Error("too many unresolved handoffs");
        expire(s, now);
      }
    }
    const gen = checked ?? generation(target, s.participation?.generation), attempt = newId();
    answer.continuation = { attempt, gen, owner: approvalOwner(me), worker: target.route ?? target.instance, phase: "pending" };
    return { result: status(s, answer), notice: { name: target.worker.name, run, gen, attempt } };
  });
}

type Holder = { name: string; run: string; gen: number; session: string; harness: string; pid?: number };
export function accept(project: Project, attempt: string, holder: Holder) {
  return project.edit((s) => {
    const answer = s.messages.find((m) => m.continuation?.attempt === attempt), c = answer?.continuation;
    if (!answer || !c || c.phase !== "pending" || c.gen !== holder.gen || !awaitingReminder(answer)) return false;
    const owner = s.members.find((m) => m.id === answer.sender), target = s.members.find((m) => m.id === answer.to);
    if (!owner || !reachable(owner) || approvalOwner(owner) !== c.owner || !target?.worker || !reachable(target) ||
      (target.route ?? target.instance) !== c.worker || target.worker.run !== holder.run || target.worker.name !== holder.name ||
      target.worker.owner !== owner.id || !sameSession(target, holder)) return false;
    if (target.route && !matchesWorker(target, project.project, s.participation?.generation, holder.session, holder.pid)) return false;
    c.phase = "uncertain";
    return true;
  });
}

// Only the holder can confirm a write. A disconnected sender may withdraw an unclaimed
// attempt under the same guard, preventing even a delayed channel request from taking it.
export function finish(project: Project, attempt: string, outcome: "unclaimed" | "written" | "not_written", { recorded = true, message }: { recorded?: boolean; message?: string } = {}) {
  return project.edit((s) => {
    const answer = s.messages.find((m) => message ? m.id === message : m.continuation?.attempt === attempt), c = answer?.continuation;
    if (!answer || !c) throw new Error("unknown continuation");
    // A late response to a superseded send may observe, never settle, its replacement.
    if (c.attempt !== attempt) return status(s, answer);
    if (outcome === "written" && c.phase === "uncertain") {
      c.phase = "written";
      if (!recorded) c.send_recorded = false;
    }
    if (outcome === "unclaimed" && c.phase === "pending" || outcome === "not_written" && c.phase === "uncertain")
      c.phase = "refused";
    return status(s, answer);
  });
}
