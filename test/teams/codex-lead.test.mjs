import { expect } from "bun:test";
import { alpha, beta, fixture, lead, test } from "./fixture.mjs";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey, submit } from "../../src/teams/mail.ts";

test("a full Codex inbox cannot block a project notice to other leads", () => {
  const { api, peer, clock } = fixture(), { edit } = projectStore(peer, clock, "project");
  const reader = { ...lead("other"), harness: "codex" };
  const first = api.join(alpha).participant, second = api.join(beta).participant, address = api.join(reader).participant;
  const send = to => api.message(alpha, { key: messageKey(clock()), to, request: false, text: "Wait for the index." });
  edit((s, now) => {
    const me = s.members.find(m => m.id === first);
    for (let i = 0; i < 256; i++) submit(s, me, now, {
      key: messageKey(now), to: "project", request: false, text: "queued",
    }, target => target.id === address);
  });
  expect(() => send(address)).toThrow("unavailable");
  expect(send("project").recipients.map(r => r.participant)).toEqual([second]);
  expect(api.inbox(reader)).toHaveLength(256);
  expect(api.inbox(beta)).toHaveLength(1);
});
