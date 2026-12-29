import { expect } from "bun:test";
import { alpha, beta, fixture, lead, test } from "./fixture.mjs";
import { automatic, projectStore } from "../../src/teams/store.ts";
import { active, newId } from "../../src/teams/participants.ts";
import { joinCall } from "../../src/teams/participation.ts";
import { messageKey, submit } from "../../src/teams/mail.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";

const reader = { ...lead("other"), harness: "codex" }, route = newId() + newId();

function setup() {
  const f = fixture(), { api, clock, peer } = f;
  automatic(true, "codex");
  const project = projectStore(peer, clock, "codex"), edit = project.edit;
  api.join(alpha);
  const second = api.join(beta).participant;
  const address = edit((s, now, archived) => joinCall(s, reader, route, now, archived));
  expect(address).toBeString();
  const send = to => api.message(alpha, { key: messageKey(clock()), to, request: false, text: "Wait for the index." });
  const member = (s, now) => active(s.members, reader, now);
  const permit = (name, input = {}) => edit((s, now) => approveRequest(s, member(s, now), now, name, input));
  return { ...f, second, address, send, project, edit, member, permit };
}

test("an existing lead cannot become a Codex lead, and a Codex lead's approval is spent once", async () => {
  const { api, member, project, permit, edit } = setup();
  expect(edit((s, now, archived) => joinCall(s, alpha, newId() + newId(), now, archived))).toBeUndefined();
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
