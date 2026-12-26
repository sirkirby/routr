import { expect } from "bun:test";
import { alpha, beta, fixture, lead, spec, test } from "./fixture.mjs";
import { automatic, excludeProject, projectStore } from "../../src/teams/store.ts";
import { active, newId, projectLeads, validMembers } from "../../src/teams/participants.ts";
import { joinAnnouncements } from "../../src/teams/participation.ts";
import { messageKey, submit, validMail } from "../../src/teams/mail.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";

const reader = lead("other"), route = newId() + newId();
const launchArgs = path => ({ name: "mistake", model: "fixture", effort: "medium", worktree: "topic", base: "main",
  task_file: path, advice: path });

function setup() {
  const f = fixture(), { api, clock, peer } = f;
  automatic(true, "codex");
  const project = projectStore(peer, clock), edit = project.edit;
  const first = api.join(alpha).participant, second = api.join(beta).participant;
  const enroll = () => edit((s, now, archived) => joinAnnouncements(s, reader, route, now, archived));
  const address = enroll();
  expect(address).toBeString();
  const send = (to, request = false, who = alpha) =>
    api.message(who, { key: messageKey(clock()), to, request, text: "Wait for the index." });
  const member = (s, now) => active(s.members, reader, now);
  const permit = (name, input = {}) => edit((s, now) => approveRequest(s, member(s, now), now, name, input));
  return { ...f, first, second, address, send, project, edit, enroll, member, permit };
}

test("project notices cross linked worktrees without widening questions or direct mail", () => {
  const { api, first, second, address, send, edit, enroll } = setup();
  expect(enroll()).toBeUndefined();
  expect(api.roster(alpha).find(m => m.participant === address)).toMatchObject({ role: "lead", delivery: "project" });
  const view = edit((s, now) => projectLeads(s.members, active(s.members, alpha, now), now));
  expect(view.leads.find(m => m.participant === address).delivery).toBe("project");
  expect(send("project", true).recipients.map(r => r.participant)).toEqual([second]);
  expect(() => send(address)).toThrow("unavailable");
  expect(() => send(address, true)).toThrow("unavailable");
  expect(() => send(first, false, reader)).toThrow("unavailable");
  expect(() => send("project", true, reader)).toThrow("unavailable");
  expect(send("project", false, reader).recipients.map(r => r.participant)).toEqual([first, second]);
  expect(api.inbox(reader)).toEqual([]);
  const sent = send("project");
  expect(sent.recipients.map(r => r.participant)).toEqual([second, address]);
  expect(api.inbox(reader)).toMatchObject([{ message_id: sent.message_id, read: false }]);
  api.read(reader, sent.message_id);
  expect(api.status(alpha, sent.message_id).recipients[1]).toMatchObject({ read: true, acknowledged: false });
});

test("announcement access cannot authorize worker operations or promote an existing lead", async () => {
  const { api, clock, member, project, permit, edit, reserve } = setup();
  expect(edit((s, now, archived) => joinAnnouncements(s, alpha, newId() + newId(), now, archived))).toBeUndefined();
  expect(permit("message", { key: messageKey(clock()), to: "project", request: true, text: "ready?" })).toBeUndefined();
  expect(permit("peer_history")).toBeUndefined();
  const launch = launchArgs(project.path);
  expect(permit("launch_worker", launch)).toBeUndefined();
  expect(() => reserve(reader, spec("mistake", "1"))).toThrow();
  const callId = permit("roster");
  expect(callId).toBeString();
  const result = await invokeRequest(project, member, async () => true, "roster", { callId });
  expect(result.members).toHaveLength(3);
  expect(await invokeRequest(project, member, async () => true, "roster", { callId })).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(3);
});

test("exclusion and disable retire announcement recipients even with pending reads", () => {
  for (const global of [false, true]) {
    const { api, cwd, peer, send, address, enroll, clock } = setup();
    const receipt = send("project");
    if (global) { automatic(false, "codex"); automatic(true, "codex"); }
    else { excludeProject(cwd, true, clock); excludeProject(peer, false, clock); }
    expect(enroll()).toBeUndefined();
    expect(() => api.read(reader, receipt.message_id)).toThrow();
    expect(api.roster(alpha).some(m => m.participant === address)).toBe(false);
    expect(api.status(alpha, receipt.message_id).recipients[1]).toMatchObject({ delivery: "unavailable", read: false });
  }
});

test("stored restrictions reject unsupported flags, worker ownership and widened deliveries", () => {
  const { start, send, edit, address, second } = setup();
  start(alpha, spec("checked", "3"));
  send(second);
  send("project", true);
  const { members, messages } = edit(s => s);
  const restricted = members.find(m => m.id === address);
  const worker = members.find(m => m.worker);
  expect(validMembers(members)).toBe(true);
  for (const value of [false, "yes", null]) expect(validMembers([{ ...restricted, announcements: value }])).toBe(false);
  expect(validMembers([restricted, { ...worker, worker: { ...worker.worker, owner: address } }])).toBe(false);
  for (const m of messages) {
    const recipient = m.recipients[0];
    if (m.to !== "project") m.to = address;
    recipient.participant = address;
    expect(validMail([m], members, [])).toBe(false);
    if (m.to !== "project") m.to = second;
    recipient.participant = second;
    expect(validMail([m], members, [])).toBe(true);
    m.sender = address;
    expect(validMail([m], members, [])).toBe(false);
  }
});

for (const name of ["progress", "launch_worker"]) {
  test(`an earlier ${name} approval cannot override the current announcement restriction`, async () => {
    const { project, edit } = setup();
    automatic(true);
    const member = (s, now) => active(s.members, alpha, now);
    const args = name === "progress" ? { runs: [] } : launchArgs(project.path);
    const callId = edit((s, now) => {
      const me = member(s, now);
      me.route = newId() + newId();
      return approveRequest(s, me, now, name, args);
    });
    expect(callId).toBeString();
    // A malformed snapshot can retain a grant issued before the scope changed.
    edit((s, now) => { member(s, now).announcements = true; });
    let started = false;
    const use = () => invokeRequest(project, member, async () => true, name, { callId, ...args },
      { start: async () => { started = true; } });
    if (name === "progress") await expect(use()).rejects.toThrow("lead required");
    else await use();
    expect(started).toBe(false);
    expect(await use()).toBeUndefined();
  });
}

test("rejected announcement starts never change the project roster", () => {
  const { edit, clock } = setup();
  const state = edit(s => s);
  const fresh = lead("fresh"), next = newId() + newId();
  for (const [change, who, key, retired] of [
    [{ codex: undefined }, fresh, next, false],
    [{ excluded: true }, fresh, next, false],
    [{}, fresh, "invalid", false],
    [{}, fresh, route, false],
    [{}, fresh, next, true],
    [{}, { ...fresh, role: "worker", run: newId() }, next, false],
    [{}, { ...reader, instance: "replacement" }, next, false],
  ]) {
    const attempt = { ...structuredClone(state), ...change };
    expect(joinAnnouncements(attempt, who, key, clock(), () => retired)).toBeUndefined();
    expect(attempt.members).toEqual(state.members);
  }
});

test("a generic join or resume cannot displace an announcement session with mail waiting", () => {
  const { api, send, edit, member, address } = setup();
  const pending = send("project");
  const replacement = { ...reader, instance: "replacement" };
  for (const previous of [undefined, reader.instance]) {
    expect(() => api.join(replacement, previous)).toThrow();
    expect(edit((s, now) => member(s, now))).toMatchObject({ id: address, route, announcements: true, status: "open" });
    expect(() => api.inbox(replacement)).toThrow();
    expect(api.inbox(reader)).toMatchObject([{ message_id: pending.message_id, read: false }]);
  }
});

test("a full announcement address cannot block a project notice to other leads", () => {
  const { edit, address, send, second, api } = setup();
  edit((s, now) => {
    const me = active(s.members, alpha, now);
    for (let i = 0; i < 256; i++) submit(s, me, now, {
      key: messageKey(now), to: "project", request: false, text: "queued",
    }, target => target.id === address);
  });
  expect(send("project").recipients.map(r => r.participant)).toEqual([second]);
  expect(api.inbox(reader)).toHaveLength(256);
  expect(api.inbox(beta)).toHaveLength(1);
});
