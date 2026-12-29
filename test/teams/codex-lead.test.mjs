import { expect } from "bun:test";
import { alpha, beta, fixture, lead, spec, test } from "./fixture.mjs";
import { automatic, projectStore } from "../../src/teams/store.ts";
import { active, enrol, newId } from "../../src/teams/participants.ts";
import { joinCodex } from "../../src/teams/participation.ts";
import { messageKey, submit } from "../../src/teams/mail.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";

const reader = lead("other"), route = newId() + newId();

function setup() {
  const f = fixture(), { api, clock, peer } = f;
  automatic(true, "codex");
  const project = projectStore(peer, clock), edit = project.edit;
  api.join(alpha);
  const second = api.join(beta).participant;
  const address = edit((s, now, archived) => joinCodex(s, reader, route, now, archived));
  expect(address).toBeString();
  const send = to => api.message(alpha, { key: messageKey(clock()), to, request: false, text: "Wait for the index." });
  const member = (s, now) => active(s.members, reader, now);
  const permit = (name, input = {}) => edit((s, now) => approveRequest(s, member(s, now), now, name, input));
  return { ...f, second, address, send, project, edit, member, permit };
}

test("a Codex lead cannot run worker operations, and an existing lead cannot become one", async () => {
  const { api, member, project, permit, edit, prepare } = setup();
  expect(edit((s, now, archived) => joinCodex(s, alpha, newId() + newId(), now, archived))).toBeUndefined();
  for (const [name, input] of [["peer_history", {}], ["wait", {}], ["peers", { left: newId(), right: newId(), allow: true }]]) expect(permit(name, input)).toBeUndefined();
  // Nor own a worker: a launch from its shell starts one outside any team.
  prepare(spec("mistake", "1"));
  expect(() => edit((s, now, archived) => enrol(s.members, member(s, now), spec("mistake", "1"), now, archived))).toThrow();
  const callId = permit("roster");
  expect(callId).toBeString();
  const result = await invokeRequest(project, member, async () => true, "roster", { callId });
  expect(result.members).toHaveLength(3);
  expect(await invokeRequest(project, member, async () => true, "roster", { callId })).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(3);
});

test("a generic join or resume cannot displace a Codex session with mail waiting", () => {
  const { api, send, edit, member, address } = setup();
  const pending = send("project");
  const replacement = { ...reader, instance: "replacement" };
  for (const previous of [undefined, reader.instance]) {
    expect(() => api.join(replacement, previous)).toThrow();
    expect(edit((s, now) => member(s, now))).toMatchObject({ id: address, route, harness: "codex", status: "open" });
    expect(() => api.inbox(replacement)).toThrow();
    expect(api.inbox(reader)).toMatchObject([{ message_id: pending.message_id, read: false }]);
  }
});

test("a full Codex inbox cannot block a project notice to other leads", () => {
  const { edit, address, send, second, api } = setup();
  edit((s, now) => {
    const me = active(s.members, alpha, now);
    for (let i = 0; i < 256; i++) submit(s, me, now, {
      key: messageKey(now), to: "project", request: false, text: "queued",
    }, target => target.id === address);
  });
  expect(() => send(address)).toThrow("unavailable");
  expect(send("project").recipients.map(r => r.participant)).toEqual([second]);
  expect(api.inbox(reader)).toHaveLength(256);
  expect(api.inbox(beta)).toHaveLength(1);
});
