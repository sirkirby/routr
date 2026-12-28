import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { connect, probe, writeSecret } from "../../src/workers/channel.ts";
import { test as teamTest, alpha, worker as teamWorker } from "../teams/fixture.mjs";
import { team } from "../../src/teams/team.ts";
import { participate } from "../../src/teams/claude-session.ts";
import { workerInstance } from "../../src/teams/participants.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { finish, publish } from "../../src/teams/continuation.ts";
import { projectStore } from "../../src/teams/store.ts";
import { notifyRunning } from "../../src/workers/backends/backend-headless.ts";
import { newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { isLaunchId } from "../../src/launch/launch-identity.ts";
import { OBSERVED_FILE } from "../../src/ledger/observed.ts";
import { until, BRIEF, SENT, world, repo } from "./headless-fixture.mjs";

// Drive the internal launch integration from a separate process with fixture-only
// harnesses. The setup callback runs before spawn, when a direct hook can first join.
teamTest("a bound session arriving before the initial write cannot acknowledge a failed task", async () => {
  const session = "33333333-4444-4333-8444-555555555555", name = "writer";
  for (const submitted of [false, true]) {
    const w = world(), dir = w.runDir(name);
    process.env.ROUTR_HOME = w.env.ROUTR_HOME = w.home;
    mkdirSync(dir, { recursive: true });
    recordStore().write(dir, newRecord({ name, kind: "claude", model: "haiku", cwd: w.work }, { backend: "headless" }));
    writeSecret(dir);
    // Exercise the real holder channel. The adapter supplies the session first
    // in both cases, then resolves the initial write without a live harness.
    const script = join(w.home, "early.ts");
    writeFileSync(script, `
      import { hold, ADAPTERS } from ${JSON.stringify(new URL("../../src/workers/backends/headless.ts", import.meta.url).href)};
      const connect = ADAPTERS.claude.connect;
      ADAPTERS.claude.connect = (c, o) => {
        const h = connect(c, o);
        return { ...h, begin: async text => { o.emit({ session: "${session}" }); return ${submitted} && h.begin(text); } };
      };
      await hold("writer", { noTaskMs: 5000 });
    `);
    const child = Bun.spawn([process.execPath, script], { cwd: w.work, env: w.env, stdin: "ignore", stderr: "inherit" });
    try {
      expect(await until(() => existsSync(join(dir, "gen-1.ready")) || child.exitCode != null)).toBe(true);
      const p = await probe(dir);
      expect(p.state).toBe("alive");
      const channel = await connect(dir, p.gen, p.ready.endpoint);
      try {
        const reply = await channel.request("start_bound", { session, text: BRIEF }, 5000);
        expect(reply).toMatchObject(submitted ? { code: "prompted", session } : { code: "failed", why: "task_not_written" });
      } finally { channel.close(); }
    } finally {
      w.release();
      w.run(["stop", "--name", name]);
      await child.exited;
    }
  }
});

test("enrolled launch confirms the reserved session only after submission and keeps failures separate", () => {
  for (const mode of ["no-write", "normal", "wrong", "crash", "refused", "unavailable"]) {
    const w = world(mode === "wrong" ? { FAKE_WRONG_SESSION: "1" } : mode === "no-write" ? { FAKE_NO_WRITE: "1", FAKE_TEAM_HOLDER: "1" } : {});
    repo(w);
    const file = w.task(BRIEF + (mode === "crash" ? " CRASH" : " HOLD"));
    const script = join(w.home, "enroll.ts");
    writeFileSync(script, `
      import { launch } from ${JSON.stringify(new URL("../../src/launch/launch.ts", import.meta.url).href)};
      import { team } from ${JSON.stringify(new URL("../../src/teams/team.ts", import.meta.url).href)};
      const api = team(process.cwd()), lead = { role: "lead", session: "private-parent", harness: "fixture", instance: "private-instance" };
      const mode = process.argv[2];
      api.join(lead);
      let early, worker, outcome;
      const result = await launch(process.argv.slice(3), {
        async enroll(spec) {
          if (mode === "unavailable") throw new Error("private-error");
          const settle = await api.enrollment(lead, false)(spec);
          worker = { role: "worker", session: spec.session, instance: "private-worker", harness: spec.harness, run: spec.run };
          early = api.join(worker).state;
          return async (state) => outcome = await settle(state);
        },
        ...(mode === "refused" && { spawn: () => false }),
        ...(mode === "no-write" && { spawn(args) {
          const child = Bun.spawn([process.execPath, ${JSON.stringify(join(w.home, "routr.ts"))}, ...args],
            { stdin: "ignore", stdout: "ignore", stderr: "inherit" });
          child.unref();
          return true;
        } }),
      });
      let late = "denied";
      if (worker) try { late = api.join(worker).state; } catch {}
      console.log(JSON.stringify({ early, late, result, outcome, roster: api.roster(lead).map((p) => p.delivery) }));
    `);
    try {
      const r = Bun.spawnSync([process.execPath, script, mode, "--subscription", "claude", "--name", "writer", "--model", "haiku",
        "--task-file", file, "--advice", w.advise(file)], { cwd: w.work, env: w.env, stdin: "ignore" });
      expect(r.exitCode).toBe(0);
      const { result, early, late, outcome, roster } = JSON.parse(r.stdout.toString());
      expect(JSON.stringify(result) + r.stderr.toString()).not.toContain("private-");
      if (mode !== "unavailable") expect(early).toBe("pending");
      if (mode === "normal") {
        expect([result.ok, outcome, late, roster]).toEqual([true, "accepted", "joined", ["inbox", "inbox"]]);
        const argv = JSON.parse(readFileSync(join(w.home, "argv.jsonl"), "utf8").trim());
        expect(result.start.argv).toEqual(argv);
        expect(result.ran.some(line => line.includes("--session-id " + result.worker.session))).toBe(true);
        expect(argv.filter((v) => v === "--session-id")).toHaveLength(1);
        expect(argv[argv.indexOf("--session-id") + 1]).toBe(result.worker.session);
        expect(argv).not.toContain("--resume");
      } else if (mode === "no-write") {
        expect([result.ok, outcome, late, roster]).toEqual([false, "refused", "denied", ["inbox"]]);
      } else if (mode === "wrong" || mode === "crash") {
        expect(result.ok).toBe(mode === "wrong");
        expect([outcome, late, roster]).toEqual(["uncertain", "pending", ["inbox", "unavailable"]]);
        expect(result.unavailable.some((u) => u.code === "unconfirmed")).toBe(true);
      } else {
        expect([result.ok, outcome, late, roster]).toEqual([false, mode === "refused" ? "refused" : undefined, "denied", ["inbox"]]);
        expect(existsSync(join(w.home, "argv.jsonl"))).toBe(false);
        expect(existsSync(w.runDir("writer"))).toBe(false);
      }
    } finally {
      w.release();
      if (existsSync(w.runDir("writer"))) {
        w.run(["stop", "--name", "writer"]);
        w.run(["cleanup", "--worker", "writer"]);
      }
    }
  }
}, 60000);

teamTest("a linked answer signals the exact running holder once, never a stopped or replaced worker", async () => {
  const w = world({ FAKE_TEAM_HOLDER: "1", FAKE_BUSY_SETTLEMENT: "1" }), name = "writer";
  repo(w);
  process.env.ROUTR_HOME = w.home;
  const api = team(w.work), project = projectStore(w.work), store = recordStore(), to = api.join(alpha).participant;
  const task = w.task(BRIEF + " HOLD");
  try {
    const start = w.launch(name, task);
    expect(start.state).toBe("prompted");
    const binding = { run: store.read(name).worker.id, name, harness: "claude", session: start.worker.session, isolated: false };
    participate(w.work, true);
    const generation = project.edit(s => s.participation.generation);
    const agent = { ...teamWorker(binding), instance: workerInstance(project.project, generation, binding.run,
      binding.session, w.state(name).harness_pid) };
    store.tryRead(name, () => api.reserve(alpha, binding));
    api.launch(alpha, binding.run, "accepted");
    api.join(agent);
    const ask = () => {
      const request = api.message(agent, { to, request: true, key: messageKey(), text: "Private question" });
      api.read(alpha, request.message_id);
      return { run: binding.run, kind: "other", key: messageKey(), text: SENT, reply_to: request.message_id };
    };
    // The answer was published while enabled. Disable this subscription before
    // the holder can accept its notice. A later explicit retry reuses the answer.
    const answer = ask(), pending = publish(project, alpha, answer, () => w.state(name).gen);
    const path = join(w.home, ".config/routr/config.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ subscriptions: { claude: { enabled: false } } }));
    await notifyRunning(store, pending.notice);
    expect(finish(project, pending.notice.attempt, "unclaimed").continuation).toBe("refused");
    expect(w.state(name).turns[0].delivered).toBe(0);
    expect(api.inbox(agent).map((m) => m.message_id)).toEqual([pending.result.message_id]);
    writeFileSync(path, "{}");
    expect((await api.answerAndContinue(alpha, answer)).continuation).toBe("refused");
    // The holder refuses the first write and takes the second. Each
    // settlement encounters five busy transactions after the write.
    const retry = () => api.answerAndContinue(alpha, { ...answer, key: messageKey(), retry: true });
    const attempts = () => readFileSync(join(w.home, "attempts"), "utf8").length;
    expect((await retry()).continuation).toBe("refused");
    expect(attempts()).toBe(1);
    expect(w.state(name).turns[0].delivered).toBe(0);
    // Complete the retry through the production tool with a fresh grant.
    const me = s => s.members.find(m => m.id === to);
    project.edit(s => {
      me(s).route = "a".repeat(64);
      s.members.find(m => m.worker?.run === binding.run).route = "b".repeat(64);
    });
    const args = { run: answer.run, reply_to: answer.reply_to, text: answer.text, key: messageKey(), retry: true };
    const notify = async (live = async () => true) => {
      const callId = project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", args));
      return invokeRequest(project, me, live, "reply_and_notify", { ...args, callId });
    };
    let checks = 0;
    expect((await notify(async () => ++checks === 1)).continuation).toBe("refused");
    expect(checks).toBe(2);
    expect(attempts()).toBe(1);
    args.key = messageKey();
    const result = await notify();
    expect(await notify()).toEqual(result);
    expect(readFileSync(join(w.home, "reminders"), "utf8")).toBe(JSON.stringify("Your lead answered a question. Check your routr inbox."));
    expect(attempts()).toBe(2);
    expect(result.message_id).toBe(pending.result.message_id);
    expect(result.continuation).toBe("written");
    expect(await api.answerAndContinue(alpha, { ...answer, key: messageKey() })).toEqual(api.status(alpha, result.message_id));
    expect(api.read(agent, result.message_id).text).toBe(SENT);
    const late = publish(project, alpha, ask(), () => w.state(name).gen);
    const cancelled = publish(project, alpha, ask(), () => w.state(name).gen);
    api.cancel(alpha, cancelled.result.message_id);
    await notifyRunning(store, cancelled.notice);
    expect(w.state(name).turns[0].delivered).toBe(1);
    const log = readFileSync(join(w.runDir(name), OBSERVED_FILE), "utf8");
    const sends = log.trim().split("\n").map((line) => JSON.parse(line)).filter((e) => e.kind === "sent");
    expect(sends.map((e) => e.as)).toEqual(["other"]);
    const retained = log + JSON.stringify(w.state(name)) + readFileSync(join(w.home, "argv.jsonl"), "utf8");
    for (const secret of [SENT, "Private question", answer.reply_to, result.message_id, late.notice.attempt]) expect(retained).not.toContain(secret);
    expect(w.run(["stop", "--name", name]).state).toBe("stopped");
    await notifyRunning(store, late.notice);
    expect(w.state(name)).toMatchObject({ gen: 1, state: "stopped" });
    expect(w.run(["cleanup", "--worker", name]).state).toBe("removed");
    expect(w.launch(name, task).state).toBe("prompted");
    await notifyRunning(store, late.notice);
    expect(finish(project, late.notice.attempt, "unclaimed").continuation).toBe("refused");
    expect(w.state(name).turns[0].delivered).toBe(0);
  } finally {
    w.release();
    w.run(["stop", "--name", name]);
    w.run(["cleanup", "--worker", name]);
  }
});

test("a lead's launch_worker call binds one headless worker through normal advice and worktree checks", () => {
  const w = world(), git = repo(w);
  const file = w.task(BRIEF + " HOLD"), advice = w.advise(file);
  const savedAdvice = JSON.parse(readFileSync(advice, "utf8"));
  savedAdvice.subscriptions = { ranked: [{ subscription: "claude", usable: 0.75 }] };
  writeFileSync(advice, JSON.stringify(savedAdvice));
  delete w.env.ROUTR_WORKER;
  delete w.env.CLAUDE_CODE_CHILD_SESSION;
  const script = join(w.home, "lead.ts");
  writeFileSync(script, `
    import { claudeSession, participate } from ${JSON.stringify(new URL("../../src/teams/claude-session.ts", import.meta.url).href)};
    import { claudeProtocol, hookResponse } from ${JSON.stringify(new URL("../../src/teams/protocol.ts", import.meta.url).href)};
    const cwd = process.cwd(), session = crypto.randomUUID();
    const env = { ...process.env, CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
    participate(cwd, true);
    const open = () => claudeSession(cwd, { env });
    const hook = async data => (await hookResponse(await open(), { session_id: session, cwd, ...data }))?.hookSpecificOutput;
    await hook({ hook_event_name: "SessionStart", source: "startup" });
    const server = claudeProtocol(await open());
    let id = 0;
    const rpc = (method, params) => server.respond({ jsonrpc: "2.0", method, params, id: ++id });
    await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
    await server.respond({ jsonrpc: "2.0", method: "notifications/initialized" });
    await rpc("tools/list");
    const args = JSON.parse(process.argv[2]);
    const authorize = async input => (await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__launch_worker", tool_input: input }))?.updatedInput;
    const use = async input => (await rpc("tools/call", { name: "launch_worker", arguments: input })).result;
    const fake = await authorize({ ...args, lead_session: "untrusted" });
    const first = await authorize(args);
    const changed = await use({ ...first, worktree: "wrong" });
    const replay = await use(first);
    process.env.CLAUDE_CONFIG_DIR = "";
    const override = await use(await authorize(args));
    delete process.env.CLAUDE_CONFIG_DIR;
    const fresh = await authorize(args);
    const accepted = await use(fresh);
    const again = await use(fresh);
    const taken = await use(await authorize(args));
    await server.close();
    console.log(JSON.stringify({ fake, changed, replay, accepted, again, taken, override }));
  `);
  const input = { name: "teamworker", task_file: file, advice, model: "haiku", effort: "low", worktree: "owned/work", base: git("rev-parse", "HEAD") };
  try {
    const r = Bun.spawnSync([process.execPath, script, JSON.stringify(input)], { cwd: w.work,
      env: { ...w.env, HC_TERMINAL_ID: "t01", HC_TERMINAL_SOCKET: "fixture" }, stdin: "ignore", timeout: 30000 });
    expect(r.exitCode).toBe(0);
    const output = r.stdout.toString();
    expect(output + r.stderr.toString()).not.toContain(BRIEF);
    expect(output).not.toContain(file);
    const reply = JSON.parse(output);
    expect(reply.fake).toBeUndefined();
    for (const result of [reply.changed, reply.replay, reply.again]) expect(result.isError).toBe(true);
    expect(JSON.parse(reply.override.content[0].text)).toMatchObject({ state: "refused", stage: "route" });
    const saved = JSON.parse(reply.accepted.content[0].text);
    expect(saved).toMatchObject({ name: "teamworker", state: "prompted", enrollment: "confirmed" });
    expect(JSON.parse(reply.taken.content[0].text)).toMatchObject({ state: "refused", stage: "name", enrollment: "none" });
    expect(isLaunchId(saved.launch_id)).toBe(true);
    expect(saved.run).toHaveLength(32);
    expect(git("branch", "--list", "wrong")).toBe("");
    expect(git("branch", "--list", "owned/work")).toContain("owned/work");
    expect(w.state("teamworker").state).toBe("working");
  } finally {
    w.release();
    if (existsSync(w.runDir("teamworker"))) {
      w.run(["stop", "--name", "teamworker"]);
      w.run(["cleanup", "--worker", "teamworker", "--delete-branch"]);
    }
  }
}, 45000);
