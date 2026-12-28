import { expect } from "bun:test";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { participate } from "../../src/teams/claude-session.ts";
import { alpha, atNextCheck, beta, fill, test } from "./fixture.mjs";
import { setup } from "./session-fixture.mjs";

const permits = file => (JSON.parse(readFileSync(file, "utf8")).permits ?? []).length;

test("only an independent interactive session may approve or use a call", async () => {
  const { open, connect, env } = await setup();
  const { server, approve, use } = await connect();
  // The evidence is read again at use: a call approved before it changed is refused.
  for (const [name, value] of [["ROUTR_WORKER", "1"], ["CLAUDE_CODE_ENTRYPOINT", "sdk-cli"], ["CLAUDE_CODE_ENTRYPOINT", undefined]]) {
    const prior = env[name], grant = await approve("requests");
    if (value === undefined) delete env[name]; else env[name] = value;
    expect(await open()).toBeUndefined();
    expect(await server.invoke("requests", grant)).toBeUndefined();
    if (prior === undefined) delete env[name]; else env[name] = prior;
  }
  // Another session of the same process is not this server's session.
  const grant = await approve("requests"), session = env.CLAUDE_CODE_SESSION_ID;
  env.CLAUDE_CODE_SESSION_ID = crypto.randomUUID();
  expect(await server.invoke("requests", grant)).toBeUndefined();
  env.CLAUDE_CODE_SESSION_ID = session;
  expect(await use("requests")).toEqual([]);
});

test("an explicit reply reaches only the selected sender and no approval survives withdrawal", async () => {
  const { connect, hook, event, api, cwd, file, open, start, session, clock } = await setup();
  const { server, ask, approve, use } = await connect();
  const a = ask(alpha, "first private ticket"), b = ask(beta, "selected ticket");
  const args = { message_id: b }, reply = { reply_to: b, text: "private answer" };
  const list = await use("requests");
  expect(list.map(m => m.message_id)).toEqual([a,b]);
  expect(JSON.stringify(list)).not.toContain("ticket");
  for (const e of [event("reply", reply), event("inbox", { participant: session }), event("unknown"), event("answer", { text: "x" }), event("requests", null),
    event("read", { ...args, callId: "injected" }), { ...event("read", args), parent_thread_id: session }])
    expect(await hook(e)).toBeUndefined();
  const wrong = await approve("read", args);
  expect(await server.invoke("read", { ...wrong, message_id: a })).toBeUndefined();
  expect(await server.invoke("read", wrong)).toBeUndefined();
  expect((await use("read", args)).correspondence).toBe("selected ticket");
  const grant = await approve("reply", reply);
  for (const secret of [grant.callId, reply.text]) expect(readFileSync(file, "utf8")).not.toContain(secret);
  participate(cwd, true, clock);
  const answer = await server.invoke("reply", grant);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  expect(api.read(beta, answer.message_id).text).toBe(reply.text);
  expect(api.status(alpha, a).recipients[0]).toMatchObject({ read: false, answer: null });
  const pending = await approve("read", { message_id: a }), old = await open();
  participate(cwd, false, clock);
  expect(await open()).toBeUndefined();
  participate(cwd, true, clock);
  await old.hook(start);
  expect(await (await open()).connect()).toBeUndefined();
  expect(await server.invoke("read", pending)).toBeUndefined();
  expect(api.status(alpha, a).recipients[0].read).toBe(false);
  expect(api.roster(alpha)).toHaveLength(2);
});

test("a failed reply spends its approval even when the inbox has room on replay", async () => {
  const { connect, owner, api, cwd, clock } = await setup();
  const { server, ask, approve, use } = await connect();
  const reply_to = ask(alpha, "question");
  await use("read", { message_id: reply_to });
  const grant = await approve("reply", { reply_to, text: "message" });
  const first = fill(cwd, clock, owner);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  api.cancel(beta, first);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  expect(api.status(alpha, reply_to).recipients[0].answer).toBeNull();
  expect(await use("reply", { reply_to, text: "message" })).toHaveProperty("message_id");
});

test("an approval does not outlive its lifetime or an opt-out", async () => {
  for (const change of ["expiry", "opt-out"]) {
    const { connect, api, cwd, clock, advance } = await setup();
    const { server, ask, approve } = await connect();
    const message_id = ask(alpha, "question");
    const grant = await approve("read", { message_id });
    expect(grant.callId).toBeString();
    if (change === "expiry") {
      const timely = await approve("requests");
      advance(9_999);
      expect(await server.invoke("requests", timely)).toMatchObject([{ message_id, read: false }]);
      advance(1);
    } else { participate(cwd, false, clock); participate(cwd, true, clock); }
    expect(await server.invoke("read", grant)).toBeUndefined();
    expect(api.status(alpha, message_id).recipients[0].read).toBe(false);
  }
});

test("an approval already spent on a call does not outlive its lifetime or an opt-out before the result is published", async () => {
  for (const change of ["expiry", "opt-out"]) {
    const { connect, api, cwd, clock, advance, env, file } = await setup();
    const { server, ask, approve } = await connect();
    const message_id = ask(alpha, "question");
    const grant = await approve("read", { message_id });
    expect(permits(file)).toBe(1);
    // The session swallows what a failed check throws, so the change reports its own completion.
    let left, changed = false;
    atNextCheck(env, file, () => {
      left = permits(file);
      if (change === "expiry") advance(10_000);
      else { participate(cwd, false, clock); participate(cwd, true, clock); }
      changed = true;
    });
    expect(await server.invoke("read", grant)).toBeUndefined();
    expect(left).toBe(0);
    expect(changed).toBe(true);
    expect(api.status(alpha, message_id).recipients[0].read).toBe(false);
  }
});

test("a fresh approval recovers a lost reply receipt without changing or duplicating the answer", async () => {
  const { connect, file } = await setup();
  const { ask, use, approve } = await connect();
  const reply_to = ask(alpha, "retry"), args = { reply_to, text: "original" };
  await use("read", { message_id: reply_to });
  const saved = await use("reply", args);
  expect(saved).toHaveProperty("message_id");
  expect((await approve("reply", { ...args, text: "replacement" })).callId).toBeUndefined();
  expect(await use("reply", args)).toEqual(saved);
  const answers = JSON.parse(readFileSync(file, "utf8")).messages.filter(m => m.reply_to === reply_to);
  expect(answers).toHaveLength(1);
  expect(answers[0].keys).toHaveLength(1);
});

test("a failed approval write cannot authorize the same Claude call again", async () => {
  const { connect, file } = await setup();
  const { approve, server } = await connect();
  const grant = await approve("roster"), tmp = file + ".tmp." + process.pid;
  writeFileSync(tmp, "occupied");
  const refused = server.invoke("roster", grant);
  await Bun.sleep(20);
  unlinkSync(tmp);
  expect(await refused).toBeUndefined();
  expect(await server.invoke("roster", grant)).toBeUndefined();
  expect(await server.invoke("roster", await approve("roster"))).toBeDefined();

  // A duplicated approval in a damaged mailbox must never buy a second read.
  const pending = await approve("inbox"), state = JSON.parse(readFileSync(file, "utf8"));
  state.permits.push(state.permits[0]);
  const damaged = JSON.stringify(state);
  writeFileSync(file, damaged);
  expect(await server.invoke("inbox", pending)).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(damaged);
});
