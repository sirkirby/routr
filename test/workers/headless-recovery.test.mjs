import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { machineStart } from "../../src/platform/process-claim.ts";
import { claim, connect, endpointFor, generations, markReady, ownEndpoint, probe, serve, SOCKET_DIR, writeSecret } from "../../src/workers/channel.ts";
import { watchCommand } from "../../src/workers/watch.ts";
import { workers } from "../../src/workers/worker.ts";
import { sendCommand } from "../../src/workers/workers.ts";
import { launch } from "../../src/launch/launch.ts";
import { start, stop } from "../../src/platform/processes.ts";
import { cfg, scratch } from "../helpers.mjs";
import { shortHome, POSIX, until, BRIEF, SENT, removedOnce, world } from "./headless-fixture.mjs";

// A worker's state that is there and cannot be read is never taken for one not written yet: no command answers "no
// session" or "nothing runs" from it, and no holder starts over it (one that did would write over its session).
test("a worker state routr cannot read is unknown to every command, never absent, and no holder starts over it", async () => {
  const w = world(), name = "u1", dir = w.runDir(name);
  expect(w.launch(name, w.task(BRIEF)).ok).toBe(true);
  expect(await w.settled(name)).toBe(true);
  expect(await until(() => existsSync(join(dir, "gen-1.released")))).toBe(true);
  const keep = (f) => readFileSync(join(dir, f), "utf8"), put = (f, text) => writeFileSync(join(dir, f), text);
  const good = keep("state.json"), record = keep("worker.json"), released = keep("gen-1.released"), ready = keep("gen-1.ready"), broken = '{"format":1,"turn":';
  expect(JSON.parse(good).session_id).toBeTruthy();
  expect(w.run(["wait", "--timeout", "300ms"]).state).toBe("finished"); // its turn is reported: nothing new after this
  expect(w.run(["wait", "--timeout", "110"])).toMatchObject({ ok: false, error: "--timeout needs its unit: write 110s for 110 seconds, or 110ms for milliseconds" });
  expect(w.run(["wait", "--timeout", "3000"])).toMatchObject({ ok: false, error: "--timeout needs its unit: write 3000s for 3000 seconds, or 3000ms for milliseconds" });
  expect(w.run(["wait", "--timeout", "1s"]).ok).toBe(true);
  const why = (file) => `${name}'s ${file} could not be read just now (not_json), so what it is doing is not known: try again in a moment`;
  const damaged = expect.objectContaining({ kind: "do", why: expect.stringContaining(`If it stays unreadable, routr will not act on ${name}`) });
  // Its state, then its record: each unknown, never absent.
  for (const [file, more] of [["state.json", {}], ["worker.json", { kind: null }]]) {
    put(file, broken);
    expect([file, w.run(["workers", "--name", name]).workers[0]]).toEqual([file, expect.objectContaining({ name, state: "unreadable", ...more })]);
    for (const named of [["--name", name], []]) expect(w.run(["wait", ...named, "--timeout", "300ms"])).toMatchObject({ ok: true, state: "running", headline: `routr: still running: ${name} (its state could not be read)` });
    const sent = w.run(["send", "--name", name, "--kind", "other", "--task", SENT]);
    expect([file, sent.ok, sent.error, sent.next]).toEqual([file, false, why(file), expect.arrayContaining([damaged])]);
    const stopped = w.run(["stop", "--name", name]);
    expect([file, stopped.ok, stopped.state, stopped.headline, stopped.next]).toEqual([file, false, "unknown", `routr: No stop was attempted. ${why(file)}`, expect.arrayContaining([damaged])]);
    const kept = w.run(["cleanup", "--worker", name]);
    expect([file, kept.state, kept.headline, kept.next]).toEqual([file, "refused", `routr: kept ${name}: ${why(file)}`, expect.arrayContaining([damaged])]);
    // A holder asked to start (as send or launch would) leaves it as it is and claims nothing.
    w.run(["workers", "--hold", name]);
    expect([keep(file), existsSync(join(dir, "gen-2.claim"))]).toEqual([broken, false]);
    put(file, file === "state.json" ? good : record);
  }
  for (const patch of [{ turn: "damaged" }, { session_id: ["damaged"] }]) {
    put("state.json", JSON.stringify({ ...JSON.parse(good), ...patch }));
    expect(w.run(["workers", "--name", name]).workers[0].state).toBe("unreadable");
    expect(w.run(["send", "--name", name, "--kind", "other", "--task", SENT])).toMatchObject({ ok: false, error: expect.stringContaining("state.json") });
    expect(existsSync(join(dir, "gen-2.claim"))).toBe(false);
  }
  put("state.json", good);
  // A released marker that is there and cannot be read says neither that it ended nor that it did not.
  put("gen-1.released", "{");
  const marker = why("gen-1.released");
  const unstopped = w.run(["stop", "--name", name]);
  expect([unstopped.ok, unstopped.state, unstopped.headline, unstopped.next]).toEqual([false, "unreachable", `routr: No stop was attempted. ${marker}`, expect.arrayContaining([damaged])]);
  const unkept = w.run(["cleanup", "--worker", name]);
  expect([unkept.state, unkept.headline, unkept.next]).toEqual(["refused", `routr: kept ${name}: ${marker}`, expect.arrayContaining([damaged])]);
  expect(w.run(["send", "--name", name, "--kind", "other", "--task", SENT])).toMatchObject({ ok: false, error: marker });
  put("gen-1.released", released);
  // So is a claim with no ready or released marker beside it.
  const claim = keep("gen-1.claim");
  for (const f of ["gen-1.ready", "gen-1.released"]) rmSync(join(dir, f));
  put("gen-1.claim", "{");
  expect(w.run(["stop", "--name", name])).toMatchObject({ ok: false, state: "unreachable", headline: `routr: No stop was attempted. ${why("gen-1.claim")}` });
  put("gen-1.claim", claim); put("gen-1.ready", ready); put("gen-1.released", released);
  // A readable release is the holder's word, whatever its ready marker now holds.
  put("gen-1.ready", "{");
  expect(w.run(["stop", "--name", name])).toMatchObject({ ok: true, state: "absent" });
  put("gen-1.ready", ready);
  expect(w.run(["cleanup", "--worker", name]).state).toBe("removed");
}, 90000);

test("a Grok Build turn that leaves a command in its group blocks cleanup and drops the queue on stop", async () => {
  if (!POSIX) return; // process groups: macOS and Linux
  const w = world();
  afterAll(() => { try { process.kill(Number(readFileSync(w.linger, "utf8")), "SIGKILL"); } catch {} });
  expect(w.launch("u5", w.task(`${BRIEF} HOLD LINGER`), [], undefined, "grok").state).toBe("prompted");
  expect(w.run(["send", "--name", "u5", "--kind", "other", "--task", `${SENT} TAG-late`]).state).toBe("queued");
  w.release();
  // Its turn ends and Grok Build exits; the holder looks at the group for up to 2 s, with the message still kept.
  expect(await until(() => w.state("u5").turns?.[0]?.outcome === "finished" && existsSync(w.linger))).toBe(true);
  await Bun.sleep(400);
  const s = w.run(["stop", "--name", "u5"]);
  expect([s.state, s.warnings.some((x) => x.startsWith("1 queued message was dropped"))]).toEqual(["still_exiting", true]);
  await w.settled("u5");
  expect(w.state("u5").turns.map((t) => t.outcome)).toEqual(["finished"]);
  expect(w.run(["cleanup", "--worker", "u5"]).state).toBe("refused");
  process.kill(Number(readFileSync(w.linger, "utf8")), "SIGKILL");
  expect(await removedOnce(w, "u5")).toBe(true);
}, 60000);

test("after a failed turn, wait reports the failure once, then the turn a follow-up resumes", async () => {
  const w = world();
  expect(w.launch("f1", w.task(`${BRIEF} FAIL`)).state).toBe("prompted");
  const first = w.run(["wait", "--name", "f1", "--timeout", "20000ms"]);
  expect(first.workers[0].turns).toMatchObject([{ turn: 1, outcome: "failed" }]);
  // Caught before its holder settles, the turn is said as failed, never as finished.
  expect(["routr: f1's turn 1 failed", "routr: f1 failed"]).toContain(first.headline);
  await w.settled("f1");
  // The worker's failed state is said once: with its turn, or by the next wait, never twice.
  const later = [w.run(["wait", "--name", "f1", "--timeout", "2000ms"]), w.run(["wait", "--name", "f1", "--timeout", "1000ms"])];
  expect([first, ...later].filter((r) => r.headline === "routr: f1 failed").length).toBe(1);
  expect(later[1]).toMatchObject({ state: "idle" });
  expect(w.run(["send", "--name", "f1", "--kind", "other", "--task", "try again"]).state).toBe("resumed");
  const second = w.run(["wait", "--name", "f1", "--timeout", "20000ms"]);
  expect(second.workers[0].turns).toMatchObject([{ turn: 2, outcome: "finished" }]);
  await w.settled("f1");
  w.run(["cleanup", "--worker", "f1"]);
}, 60000);

test("a harness that ends before its session leaves a failed worker that send will not resume", async () => {
  const w = world();
  const l = w.launch("c1", w.task(`${BRIEF} CRASH`));
  expect([l.ok, l.state, l.error]).toEqual([false, "failed", "Launch failed after prompt submission: Claude Code ended before it started the task (harness_ended)"]);
  expect(l.next.map((n) => n.argv ?? n.template)).toEqual(expect.arrayContaining([["routr", "workers", "--name", "c1"], ["routr", "cleanup", "--worker", "c1"]]));
  await w.settled("c1");
  expect(w.state("c1")).toMatchObject({ state: "failed", session_id: null, turns: [expect.objectContaining({ outcome: "no_finish" })] });
  expect(w.run(["send", "--name", "c1", "--kind", "other", "--task", "again"]).error).toBe("c1 has no session to resume; launch the work again");
  expect(w.run(["send", "--name", "nobody", "--kind", "other", "--task", "x"]).error).toBe("no worker named nobody; routr workers lists them");
  w.run(["cleanup", "--worker", "c1"]);
}, 60000);

test.skipIf(!POSIX)("a killed holder stays lost in watch and wait, and its live group prevents cleanup", async () => {
  const w = world();
  expect(w.launch("k1", w.task(`${BRIEF} HOLD`)).state).toBe("prompted");
  const st = w.state("k1");
  // Drive watch through its normal polls, advancing a clock instead of sleeping between them.
  const dir = w.runDir("k1"), record = join(dir, "worker.json"), output = [];
  let polls = 0, now = 0;
  const pause = async (ms) => {
    now += ms;
    if (++polls === 1) chmodSync(record, 0o000);
    if (polls === 2) {
      chmodSync(record, 0o600);
      process.kill(st.holder_pid, "SIGKILL");
      expect(await until(() => w.run(["workers", "--name", "k1"]).workers[0].state === "lost")).toBe(true);
    }
    if (polls === 5) {
      expect(w.run(["workers", "--name", "k1"]).workers[0]).toMatchObject({ state: "lost", harness_group: st.harness_pgid });
      expect(w.run(["cleanup", "--worker", "k1"])).toMatchObject({ state: "refused", headline: `routr: kept k1: k1's harness may still be running (process group ${st.harness_pgid})` });
      expect(w.run(["send", "--name", "k1", "--kind", "other", "--task", "x"]).error).toStartWith("k1's harness may still be running");
      expect(w.run(["stop", "--name", "k1"])).toMatchObject({ ok: false, state: "lost" });
      expect(w.run(["wait", "--name", "k1", "--timeout", "5000ms"])).toMatchObject({ state: "finished", headline: "routr: k1 lost" });
      try { process.kill(-st.harness_pgid, "SIGKILL"); } catch {}
      await until(() => { try { process.kill(-st.harness_pgid, 0); return false; } catch { return true; } });
      expect(w.run(["cleanup", "--worker", "k1"])).toMatchObject({ ok: true, state: "removed" });
    }
    if (polls > 5) throw new Error("watch continued after cleanup");
  };
  try {
    const ws = workers({ root: dirname(dirname(dir)) });
    expect(await watchCommand(["--name", "k1"], { workers: ws, env: { HC_TERMINAL_ID: "t3" }, write: (v) => output.push(v), pause, now: () => now })).toBe(0);
    const text = output.join("");
    expect(text).toContain("lost, turn 1");
    const after = text.slice(text.indexOf("lost, turn 1"));
    expect(after).not.toContain("working");
    expect(after).not.toContain("state=working");
    expect(after).toContain("  cleaned up\n");
  } finally { w.release(); }
}, 60000);

test.skipIf(!POSIX)("a process left in Claude's group after it exits keeps the worker from being resumed or removed", async () => {
  const w = world();
  afterAll(() => { try { process.kill(Number(readFileSync(w.linger, "utf8")), "SIGKILL"); } catch {} }); // never left running
  expect(w.launch("g1", w.task(`${BRIEF} LINGER`)).state).toBe("prompted");
  w.run(["wait", "--name", "g1", "--timeout", "20000ms"]);
  await w.settled("g1");
  const st = w.state("g1");
  expect([st.state, Number.isInteger(st.harness_pgid)]).toEqual(["idle", true]);
  expect(w.run(["cleanup", "--worker", "g1"]).headline).toBe(`routr: kept g1: g1's harness may still be running (process group ${st.harness_pgid})`);
  expect(w.run(["send", "--name", "g1", "--kind", "other", "--task", "x"]).error).toStartWith("g1's harness may still be running");
  // stop does not signal a group whose Claude has gone (the id may be someone else's by then): it says so.
  expect(w.run(["stop", "--name", "g1"])).toMatchObject({ ok: false, state: "lost" });
  process.kill(Number(readFileSync(w.linger, "utf8")), "SIGKILL");
  await until(() => { try { process.kill(-st.harness_pgid, 0); return false; } catch { return true; } });
  expect(w.run(["cleanup", "--worker", "g1"])).toMatchObject({ ok: true, state: "removed" });
}, 60000);

test("the channel: one claimant per generation, and nothing for a peer that has not proved the secret", async () => {
  const home = shortHome(), saved = [process.env.HOME, process.env.USERPROFILE];
  process.env.HOME = process.env.USERPROFILE = home;
  try {
    const dir = join(home, "run"); mkdirSync(dir, { mode: 0o700 }); writeSecret(dir);
    // routr never leaves a claim half written; one with no readable pid is not routr's, and nothing is assumed of it.
    writeFileSync(join(dir, "gen-1.claim"), "");
    expect((await probe(dir)).state).toBe("unreachable");
    rmSync(join(dir, "gen-1.claim"));
    expect([claim(dir, 1), claim(dir, 1), generations(dir)]).toEqual([true, false, [1]]);
    const endpoint = endpointFor("abcdef0123456789", 1);
    expect([ownEndpoint("abcdef0123456789", endpoint), ownEndpoint("abcdef0123456789", `${SOCKET_DIR()}X${endpoint.split(/[\\/]/).pop()}`), ownEndpoint("ffffffff01234567", endpoint)]).toEqual([true, false, false]);
    const server = await serve(dir, 1, endpoint, async (op, m) => ({ code: "ok", op, text: m.text }));
    const c = await connect(dir, 1, endpoint);
    expect(await c.request("send", { text: "hi" })).toMatchObject({ t: "res", code: "ok", op: "send", text: "hi" });
    c.close();
    expect(await connect(dir, 1, endpoint, { secret: "wrong" }).then(() => "connected", (e) => e.code)).toBe("server_unproven");
    expect(await connect(dir, 2, endpoint).then(() => "connected", (e) => e.code)).toBe("server_unproven"); // another generation's proof
    // Malformed handshakes get a fixed code and leave the server answering: an old protocol, a proof of the right
    // length in characters but not in bytes.
    const raw = (lines) => new Promise((r) => { const s = net.createConnection(endpoint); let got = ""; s.setEncoding("utf8");
      s.on("connect", () => { for (const l of lines) s.write(JSON.stringify(l) + "\n"); }); s.on("data", (d) => { got += d; }); s.on("close", () => r(got)); s.on("error", () => r(got)); setTimeout(() => { s.destroy(); r(got); }, 3000); });
    expect(await raw([{ t: "hello", v: 0, nc: "a".repeat(32) }])).toContain('"proto_mismatch"');
    expect(await raw([{ t: "hello", v: 1, nc: "a".repeat(32) }, { t: "proof", pc: "é".repeat(64) }])).toContain('"unproven"');
    const again = await connect(dir, 1, endpoint);
    expect((await again.request("ping")).code).toBe("ok");
    again.close(); server.close();
    // A holder that said it was ready and whose channel now refuses: that alone does not say it is gone, since a
    // sandbox around a command refuses for a live holder too. Its process is this test, still here: unreachable.
    // It is gone when its claim was made in another start of the machine (its id is another program's now), nothing
    // is said of one whose claim names another process namespace, and an earlier routr's claim reads as it did.
    markReady(dir, 1, { endpoint });
    const file = join(dir, "gen-1.claim"), own = JSON.parse(readFileSync(file, "utf8"));
    const read = async (c) => { writeFileSync(file, JSON.stringify({ ...own, ...c })); return (await probe(dir)).state; };
    for (let i = 0; i < 100 && await read({}) === "alive"; i++) await Bun.sleep(50);
    const earlier = async () => { writeFileSync(file, JSON.stringify({ pid: own.pid, at: own.at })); return (await probe(dir)).state; };
    expect([await read({}), await read({ boot: "00000000-0000-0000-0000-000000000000" }), await read({ ns: "pid:[1]" }), await earlier()])
      .toEqual(POSIX ? ["unreachable", machineStart() ? "dead" : "unreachable", "unreachable", "dead"] : ["dead", "dead", "dead", "dead"]); // where the system names no start of the machine, nothing is concluded from one
  } finally { [process.env.HOME, process.env.USERPROFILE] = saved; }
});

test.skipIf(!POSIX)("stop with group: true ends what a detached child started in its group, SIGTERM first", async () => {
  const dir = scratch("group"), pidFile = join(dir, "grandchild");
  const code = `const { spawn } = require("node:child_process"); const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(g.pid)); setInterval(() => {}, 1000);`;
  const child = start(process.execPath, ["-e", code], { stdio: "ignore", detached: true });
  await until(() => existsSync(pidFile));
  const g = Number(readFileSync(pidFile, "utf8"));
  const exited = new Promise((r) => child.once("exit", r));
  stop(child, { group: true });
  await exited;
  expect(await until(() => { try { process.kill(g, 0); return false; } catch { return true; } }, 3000)).toBe(true);
});

for (const connection of [0, 1, 2]) for (const malformed of connection ? [true, false] : [false]) test(`a live holder receives no task if the record changes during handshake ${connection} (malformed: ${malformed})`, async () => {
  const { holderRecordHash } = await import("../../src/workers/backends/headless.ts");
  const { markReady } = await import("../../src/workers/channel.ts");
  const w = world(), file = w.task(BRIEF), advice = w.advise(file);
  const saved = [process.env.HOME, process.env.USERPROFILE], dir = w.runDir("changing"), ops = [];
  process.env.HOME = process.env.USERPROFILE = w.home;
  let serving;
  try {
    const result = await launch(["--subscription", "claude", "--name", "changing", "--model", "m", "--task-file", file, "--advice", advice, "--cwd", w.work], {
      env: {}, settings: () => cfg(), ready: async () => null, spawn: () => {
        const record = join(dir, "worker.json"), before = JSON.parse(readFileSync(record, "utf8"));
        // With connection zero the original is back on disk before the first ping.
        const loaded = connection ? before : { ...before, cwd: dir };
        const recordHash = holderRecordHash(loaded);
        const endpoint = endpointFor(before.id, 1);
        claim(dir, 1);
        serving = serve(dir, 1, endpoint, async (op) => {
          ops.push(op);
          return { code: "ok", recordHash };
        }).then((server) => {
          let seen = 0;
          server.on("connection", () => {
            if (++seen === connection) writeFileSync(record, JSON.stringify({ ...before, cwd: malformed ? "relative" : dir }));
          });
          markReady(dir, 1, { endpoint });
          return server;
        });
        return true;
      },
    });
    expect(ops).toEqual(["ping"]);
    expect(result.error).toContain(malformed ? "malformed" : "changed during startup");
    expect(existsSync(dir)).toBe(true);
    expect(result.next.some((s) => s.why.includes("Inspect"))).toBe(true);
  } finally {
    (await serving)?.close();
    [process.env.HOME, process.env.USERPROFILE] = saved;
  }
});

test("a holder and its channel accept only literal worker identifiers", async () => {
  const { holderRecord } = await import("../../src/workers/backends/headless-state.ts");
  const record = { backend: "headless", kind: "claude", model: "m", cwd: process.cwd() };
  expect(holderRecord({ ...record, id: "legacy-id" })).toBe(true);
  for (const id of ["", "a/b", "a\\b", "a\0b", "a.b"]) {
    expect(holderRecord({ ...record, id })).toBe(false);
    expect(() => endpointFor(id, 1)).toThrow("invalid_worker_id");
    expect(ownEndpoint(id, "other")).toBe(false);
  }
});

test("a live worker can receive messages despite unreadable saved state", async () => {
  const w = world(), name = "live";
  expect(w.launch(name, w.task(`${BRIEF} HOLD`)).ok).toBe(true);
  try {
    for (const state of ["{", JSON.stringify({ turns: [null] })]) {
      writeFileSync(join(w.runDir(name), "state.json"), state);
      const sent = w.run(["send", "--name", name, "--kind", "other", "--task", SENT]);
      expect(sent.state).toBe("delivered");
    }
  } finally { w.release(); await w.settled(name); }
});

test("resume refuses a signed-out harness or a changed working directory before spawning a holder", async () => {
  const w = world(), name = "changed";
  expect(w.launch(name, w.task(BRIEF)).ok).toBe(true);
  expect(await w.settled(name)).toBe(true);
  const dir = w.runDir(name), file = join(dir, "worker.json");
  expect(await until(() => existsSync(join(dir, "gen-1.released")))).toBe(true);
  let spawned = false;
  const root = dirname(dirname(dir)), spawn = () => { spawned = true; return false; };
  const resume = (ready) => sendCommand(["--name", name, "--kind", "other", "--task", SENT],
    { workers: workers({ root, env: {}, ready, spawn }), settings: () => cfg(), env: {} });
  const refused = await resume(async () => "not signed in");
  expect(refused.ok).toBe(false);
  expect(refused.error).toContain("not signed in");
  expect(spawned).toBe(false);
  const result = await resume(async () => {
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), cwd: dir }));
    return null;
  });
  expect(spawned).toBe(false);
  expect(result.error).toContain("changed before startup");
  expect(result.next.some((s) => s.why.includes("Inspect"))).toBe(true);
});
