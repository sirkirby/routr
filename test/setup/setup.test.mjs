// setup.ts, doctor.ts, uninstall.ts: what the user sees when setting routr up and taking it down
import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { loadConfig } from "../../src/setup/config.ts";
import { claudeSnapshot } from "../../src/usage/usage.ts";
import { HARDEST, LEVEL_MEANING, RESERVE } from "../../src/cli/wording.ts";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { formatCommandHelp } from "../../src/cli/help.ts";
import { cliEnv, NOW, row, scratch, SCRIPT } from "../helpers.mjs";

test("doctor reports opted-in telemetry sends in text and JSON and flags failures or stale pending rows", () => {
  const home = scratch("doctor-telemetry"), env = cliEnv(home, { PATH: home, ROUTR_NO_UPDATE: "1" });
  const config = join(home, ".config/routr/config.json"), state = join(home, ".local/share/routr/telemetry.json");
  const ledger = join(home, ".local/share/routr/ledger.jsonl"), log = join(home, ".cache/routr/telemetry.log");
  const json = () => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  const text = () => Bun.spawnSync([process.execPath, SCRIPT, "doctor"], { env }).stdout.toString();
  try {
    mkdirSync(dirname(config), { recursive: true });
    writeFileSync(config, JSON.stringify({ telemetry: false }));
    expect(json().telemetry).toEqual({ on: false, why_off: "not turned on (the default): routr telemetry on" });
    expect(text()).not.toContain("telemetry sends");
    const old = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    writeFileSync(config, JSON.stringify({ telemetry: true }));
    mkdirSync(dirname(state), { recursive: true });
    writeFileSync(state, JSON.stringify({ opted_in_at: old, sent_through: old }));
    writeFileSync(ledger, JSON.stringify(row({ ts: new Date().toISOString() })) + "\n");
    // Opted in 72 h ago, a row pending, nothing ever sent: no send for over 48 h.
    expect(json().telemetry).toMatchObject({ on: true, last_send: null, pending: 1, quiet_hours: 72, needs_attention: true });
    expect(text()).toContain("!! telemetry sends: nothing sent yet · running from source: the daily job never runs here; use routr telemetry send · no send for over 48 h, 1 row pending");
    expect(text()).toContain("Telemetry is on but not sending: `routr telemetry status` says why");
    expect(text()).not.toContain("Everything routr needs is in place.");
    mkdirSync(dirname(log), { recursive: true });
    // A failed send from before the current yes (off, then on again) raises nothing now (from the verification of #40).
    writeFileSync(log, JSON.stringify({ at: new Date(Date.now() - 100 * 3600000).toISOString(), ok: false, sent: 0, error: "endpoint answered 500" }) + "\n");
    expect(json().telemetry).toMatchObject({ last_send: null, quiet_hours: 72 });
    writeFileSync(log, JSON.stringify({ at: new Date(Date.now() - 5 * 3600000).toISOString(), ok: true, sent: 3 }) + "\n");
    // From source the daily job never runs, so a pending row needs a hand send, however recent the last one.
    expect(json().telemetry).toMatchObject({ last_send: { ok: true, sent: 3 }, needs_attention: true });
    expect(text()).toContain("telemetry sends: last sent 5 h ago (3 rows) · running from source: the daily job never runs here; use routr telemetry send · 1 row pending"); // hours, as the updates line says them
    writeFileSync(log, JSON.stringify({ at: old, ok: true, sent: 3 }) + "\n");
    expect(json().telemetry.needs_attention).toBe(true);
    expect(text()).toContain("last sent 72 h ago (3 rows)");
    expect(text()).toContain("no send for over 48 h, 1 row pending");
    writeFileSync(log, JSON.stringify({ at: new Date().toISOString(), ok: false, sent: 0, error: "endpoint answered 500" }) + "\n");
    expect(json().telemetry).toMatchObject({ last_send: { ok: false, error: "endpoint answered 500" }, needs_attention: true });
    expect(text()).toContain("!! telemetry sends: last send failed 0 h ago: endpoint answered 500");
  } finally { rmSync(home, { recursive: true, force: true }); }
});
test("doctor's next steps name the command for each thing missing, most important first", async () => {
  const { nextSteps, starterConfig } = await import("../../src/setup/doctor.ts");
  const { ROUTR_VERSION } = await import("../../src/platform/version.ts");
  const base = { decision: [{ works: true }], config: { exists: true, subscriptions: ["claude"] }, harnesses: { claude: { installed: true, signed_in: true } }, skill: [{ where: "~/.agents/skills/routr", version: ROUTR_VERSION.split("-")[0] }, { name: "routr-orchestrate", where: "~/.agents/skills/routr-orchestrate", version: ROUTR_VERSION.split("-")[0] }], herdr: { path: "/x", skill: true } };
  expect(nextSteps(base)).toEqual([]);
  // A reader that has failed for over a day is a step; one turned off is not.
  const stale = "claude's usage has not been read for 30 h";
  expect(nextSteps({ ...base, harnesses: { claude: { installed: true, signed_in: true, usage_stale: stale } } })).toEqual([stale]);
  expect(nextSteps({ ...base, config: { ...base.config, off: ["claude"] }, harnesses: { claude: { installed: true, signed_in: true, usage_stale: stale } } })).toEqual([]);
  // Claude's usage is read through its own /usage: no statusline is ever a step.
  const fresh = nextSteps({ ...base, decision: [{ works: false, found: false }], config: { exists: false, subscriptions: [] } });
  expect(fresh[0]).toContain("routr key set");
  expect(fresh[1]).toContain("routr setup");
  expect(fresh.length).toBe(2);
  expect(fresh.join(" ")).not.toContain("statusline");
  expect(nextSteps({ ...base, harnesses: { claude: { installed: true, signed_in: true }, codex: { installed: true, signed_in: true } } })[0]).toContain("codex");
  // Signed out: not offered to set up, and a configured one says how to sign in again.
  expect(nextSteps({ ...base, harnesses: { claude: { installed: true, signed_in: true }, codex: { installed: true, signed_in: false, sign_in: "not signed in: run `codex login`" } } })).toEqual([]);
  expect(nextSteps({ ...base, harnesses: { claude: { installed: true, signed_in: false, sign_in: "not signed in: run `claude auth login`" } } })).toEqual(["Claude Code is set up in routr but gets no work: not signed in: run `claude auth login`"]);
  // Turned off by the user: no nagging to sign in.
  expect(nextSteps({ ...base, config: { ...base.config, off: ["claude"] }, harnesses: { claude: { installed: true, signed_in: false, sign_in: "not signed in: run `claude auth login`" } } })).toEqual([]);
  // Claude answered and sent no windows: the user says whether the seat has a quota; once `billing` is set, nothing to do.
  const reading = (snap) => { const u = claudeSnapshot(snap, NOW / 1000); return { installed: true, signed_in: true, usage_class: u.class, usage_note: u.note, ...(u.reason ? { usage_reason: u.reason } : {}) }; };
  const noWindows = { ...base, harnesses: { claude: reading({ ts: NOW / 1000, rate_limits: null, answered: true, seen: null }) } };
  expect(nextSteps(noWindows)[0]).toContain('"billing": "metered"'); expect(nextSteps(noWindows)[0]).toContain('"billing": "included"');
  expect(nextSteps({ ...noWindows, config: { ...base.config, billing: { claude: "metered" } } })).toEqual([]);
  expect(nextSteps({ ...noWindows, config: { ...base.config, billing: { claude: "included" } } })).toEqual([]);
  expect(nextSteps({ ...noWindows, harnesses: { claude: reading({ ts: NOW / 1000, rate_limits: null, answered: false, seen: null }) } })).toEqual([]); // before the first response: nothing to say yet
  // The starter config never carries a placeholder: a model is there only when the user chose one.
  const c = starterConfig(["claude", "agy"], { claude: "sonnet" });
  expect(c.subscriptions.claude).toEqual({ hardest_work: "strong", reserve: 0.25, default_model: "sonnet", default_effort: "medium" });
  expect(c.subscriptions.agy).toEqual({ hardest_work: "standard", reserve: 0.1 });
  // Kiro starts on its own router with effort left to the model; a model the user picks replaces auto.
  expect(starterConfig(["kiro"]).subscriptions.kiro).toEqual({ hardest_work: "standard", reserve: 0.1, default_model: "auto", default_effort: "auto" });
  expect(starterConfig(["kiro"], { kiro: "glm-5" }).subscriptions.kiro.default_model).toBe("glm-5");

});

test("--model takes repeatable subscription=id pairs", async () => {
  const { parseModels } = await import("../../src/setup/setup.ts");
  expect(parseModels(["--yes", "--model", "claude=sonnet", "--model", "codex=m"])).toEqual({ claude: "sonnet", codex: "m" });
  expect(() => parseModels(["--model", "gpt=4"])).toThrow();
});

test("routr setup --yes writes the config once, keeps it afterwards, and starts no harness", () => {
  const home = scratch("setup");
  // An empty PATH: no harness is found, so none is started (a logged-out harness opens a browser to sign in).
  const env = cliEnv(home, { PATH: home });
  const first = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--json"], { env });
  expect(first.exitCode).toBe(0);
  const file = join(home, ".config/routr/config.json");
  expect(JSON.parse(first.stdout.toString()).did.join("\n")).toContain("wrote");
  expect(existsSync(join(home, ".agents/skills/routr/SKILL.md"))).toBe(true);              // a missing skill is repaired too
  expect(JSON.parse(readFileSync(file, "utf8")).subscriptions).toEqual({});
  writeFileSync(file, JSON.stringify({ subscriptions: {}, sure_at: 0.9 }));
  const again = Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--fix", "--yes", "--json"], { env }); // the same command under its familiar name
  expect(JSON.parse(again.stdout.toString()).did).toEqual([]);
  expect(JSON.parse(readFileSync(file, "utf8")).sure_at).toBe(0.9);
  const bad = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--model", "codex=m"], { env });
  expect(bad.exitCode).toBe(1);
  expect(Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--use", "codex=normal"], { env }).exitCode).toBe(1); // codex is not found on an empty PATH
});

test("setup refuses removed and unknown flags before changing anything", () => {
  const home = scratch("setup-unknown"), env = cliEnv(home, { PATH: home }), file = join(home, "config.json");
  const original = JSON.stringify({ telemetry: false, subscriptions: { codex: { hardest_work: "strong", reserve: 0.2, billing: "metered", metered_rank: "after" } } });
  writeFileSync(file, original);
  for (const extra of [["--metered", "codex=after"], ["--metered", "codex=with"], ["--typo"], ["--reserve", "codex=10%", "--typo"], ["--show", "--typo"]]) {
    const r = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--config", file, "--json", ...extra], { env });
    expect(r.exitCode).toBe(1);
    const out = JSON.parse(r.stdout.toString());
    expect(out.ok).toBe(false); expect(out.error).toContain("Unknown setup");
    expect(out.error).toContain("--use <name>=first, normal or fallback");
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(existsSync(`${file}.bak`)).toBe(false);
    expect(existsSync(join(home, ".agents/skills"))).toBe(false);
  }
});

test("setup reads old account settings without writing, then drops them when saving any account", () => {
  for (const extra of [["--reserve", "codex=10%"], ["--use", "codex=fallback"], ["--force"], []]) {
    const home = scratch("setup-old-keys"), env = cliEnv(home, { PATH: home }), file = join(home, "config.json");
    const original = JSON.stringify({ telemetry: false, subscriptions: {
      codex: { hardest_work: "strong", reserve: 0.2, billing: "metered", metered_rank: "after" },
      grok: { hardest_work: "standard", reserve: 0.1, assumed_headroom: 0.5, use: "fallback" },
    } });
    writeFileSync(file, original);
    const run = (...args) => Bun.spawnSync([process.execPath, SCRIPT, "setup", "--config", file, "--json", ...args], { env });
    const before = run("--show"); expect(before.exitCode).toBe(0);
    const warning = JSON.parse(before.stdout.toString()).notes.find((n) => n.startsWith("subscriptions.codex:"));
    expect(warning).toContain("no longer do anything");
    expect(warning).toContain("next routr setup change removes them");
    expect(warning).toContain("delete them by hand");
    expect(warning).toContain("routr setup --use codex=fallback");
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(existsSync(`${file}.bak`)).toBe(false);
    const saved = run("--yes", ...extra); expect(saved.exitCode).toBe(0);
    const changes = JSON.parse(saved.stdout.toString()).did.join(" ");
    if (!extra.includes("--force")) {
      expect(changes).toContain("codex.metered_rank removed (no longer used); this seat now takes everyday work unless --use codex=fallback is set");
      expect(changes).not.toContain("grok.assumed_headroom removed (no longer used); this seat");
    }
    const config = JSON.parse(readFileSync(file, "utf8"));
    for (const sub of Object.values(config.subscriptions)) {
      expect(sub).not.toHaveProperty("metered_rank"); expect(sub).not.toHaveProperty("assumed_headroom");
    }
    if (!extra.includes("--force")) {
      expect(config.subscriptions.codex.billing).toBe("metered");
      expect(config.subscriptions.codex.use).toBe(extra.includes("--use") ? "fallback" : undefined);
      expect(config.subscriptions.grok.use).toBe("fallback");
    }
    expect(readFileSync(`${file}.bak`, "utf8")).toBe(original);
    const after = run("--show"); expect(after.exitCode).toBe(0);
    expect((JSON.parse(after.stdout.toString()).notes ?? []).join(" ")).not.toContain("no longer do anything");
  }
});

test("hardest_work and reserve are read from flags, and a bad value is refused", async () => {
  const { parseLevel, parseShare, parseHardest, parseReserve } = await import("../../src/setup/setup.ts");
  expect([parseLevel("Strong"), parseLevel("1"), parseLevel("3"), parseLevel("s"), parseLevel("")]).toEqual(["strong", "basic", "strong", null, null]);
  expect([parseShare("0.25"), parseShare("25%"), parseShare(".1"), parseShare("0"), parseShare("1.5"), parseShare("-1"), parseShare("x"), parseShare("")]).toEqual([0.25, 0.25, 0.1, 0, null, null, null, null]);
  expect(parseHardest(["--hardest", "grok=strong", "--hardest", "agy=2"])).toEqual({ grok: "strong", agy: "standard" });
  expect(parseReserve(["--reserve", "claude=30%"])).toEqual({ claude: 0.3 });
  for (const bad of [["--hardest", "grok=huge"], ["--hardest", "gpt=strong"], ["--reserve", "claude=2"], ["--reserve", "claude"]])
    expect(() => (bad[0] === "--hardest" ? parseHardest : parseReserve)(bad)).toThrow();
});

test("routr setup changes a setting on an existing config, fills one that is missing, and doctor flags it until then", () => {
  const home = scratch("settings");
  const env = cliEnv(home, { PATH: home });
  const file = join(home, ".config/routr/config.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "m" }, claude: { reserve: 0.37 } } }));
  const doctor = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  expect(doctor.config.problems.join(" ")).toContain("subscriptions.claude.hardest_work is not set");
  expect(doctor.next_steps.join(" ")).toContain("routr setup --hardest claude=");
  const r = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--json", "--hardest", "grok=strong", "--reserve", "grok=20%"], { env });
  expect(r.exitCode).toBe(0);
  const out = JSON.parse(r.stdout.toString());
  expect(out.did.join(" ")).toContain('grok.hardest_work "standard" → "strong"');
  expect(out.did.join(" ")).toContain('claude.hardest_work set to "strong"');
  const saved = JSON.parse(readFileSync(file, "utf8"));
  expect(saved.subscriptions.grok).toEqual({ hardest_work: "strong", reserve: 0.2, default_model: "m" });
  expect(saved.subscriptions.claude).toEqual({ reserve: 0.37, hardest_work: "strong" }); // the reserve it had is the person's: only the missing setting is filled
  expect(out.did.join(" ")).not.toContain("claude.reserve");
  expect(JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString()).config.problems).toEqual([]);
  // A subscription neither configured nor found cannot be set.
  expect(Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--hardest", "agy=strong"], { env }).exitCode).toBe(1);
});

// setup, driven end to end as a person would: scripted answers, a fake machine, nothing written outside a temp folder.
// Every question asked is recorded, and a question the scenario did not expect fails it.
async function runSetup({ home, registerTeam, install, config, args = [], answers = [], skipLevelModels = true, found = ["agy", "grok"], signedOut = [], keyWorks = true, keysSaved = [], env = {}, efforts = async () => null, models = {}, skill = [{ where: "~/.agents/skills/routr", version: "0.0.0-dev" }, { name: "routr-orchestrate", where: "~/.agents/skills/routr-orchestrate", version: "0.0.0-dev" }], usage = {}, print = () => {}, isStandalone, otel = [], raw } = {}) {
  const { setup } = await import("../../src/setup/setup.ts");
  const path = home ? join(home, ".config/routr/config.json") : join(scratch("setup-run"), "config.json");
  if (home) {
    expect(process.env.HOME).toBe(home);
    mkdirSync(dirname(path), { recursive: true });
  }
  if (config) writeFileSync(path, JSON.stringify(config));
  if (raw !== undefined) writeFileSync(path, raw); // a file as the person left it, valid JSON or not
  const asked = [], shared = [], installs = [], keys = [];
  const inspect = async () => {
    let saved = null; try { saved = JSON.parse(readFileSync(path, "utf8")); } catch {}
    return { harnesses: Object.fromEntries(["claude", "codex", "grok", "agy", "kiro"].map((n) => [n, { installed: found.includes(n) || signedOut.includes(n), signed_in: found.includes(n), ...(signedOut.includes(n) ? { sign_in: `not signed in: run \`${n}-cli login\`` } : {}), models: models[n] ?? [], usage_class: usage[n] ?? "included", usage_note: usage[n] === "metered" ? "metered: unlimited credits" : undefined }])),
      config: { path, exists: existsSync(path), subscriptions: Object.keys(saved?.subscriptions ?? {}), off: Object.keys(saved?.subscriptions ?? {}).filter((n) => saved.subscriptions[n].enabled === false) }, skill,
      decision: [{ works: keyWorks }], next_steps: [] };
  };
  const queue = [...answers];
  // These scenarios keep export off; the exporter tests drive its new consent question separately. They add no extra
  // account either: the account tests drive that question.
  const question = async (q) => { asked.push(q.trim()); if (q.startsWith("Export OpenTelemetry to your own endpoint?")) return otel.length ? otel.shift() : "n"; if (q.startsWith("Do you have another")) return ""; if (skipLevelModels && q.includes(": set a model per work level?")) return ""; if (!queue.length) throw new Error(`unexpected question: ${q.trim()}`); return queue.shift(); };
  const r = await setup([...(home ? [] : ["--config", path]), "--json", ...args], { registerTeam, inspect, question, interactive: true, env,
    install: install ?? (() => installs.push(1)), share: (on) => shared.push(on), key: async () => { keys.push(1); return { ok: false, error: "none given" }; }, hasKey: (p) => keysSaved.includes(p), print, efforts, ...(isStandalone ? { isStandalone } : {}) });
  const saved = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  return { r, asked, saved, shared, installs, keys, left: queue.length };
}

test("installed setup fills local team registrations only for selected signed-in defaults", async () => {
  const env = process.env, before = new Map(["HOME", "USERPROFILE", "ROUTR_HOME"].map(k => [k, env[k]]));
  const calls = [];
  try {
    const run = async (args, options = {}) => {
      const home = scratch("setup-teams");
      if (options.unsafeParent) {
        mkdirSync(join(home, ".local/state/routr/teams"), { recursive: true, mode: 0o700 });
        chmodSync(join(home, ".local"), 0o777);
      }
      env.HOME = env.USERPROFILE = home;
      delete env.ROUTR_HOME;
      const registerTeam = async name => {
        calls.push(name);
        return { ok: name === "codex", text: name === "codex" ? "review /hooks" : "check settings" };
      };
      calls.length = 0;
      return (await runSetup({ home, args, registerTeam, isStandalone: () => true, found: ["claude", "codex", "grok"], ...options })).r;
    };
    const first = await run(["--yes", "--reserve", "codex=20%"]);
    expect(calls).toEqual(["claude", "codex"]);
    expect(first.skipped.join(" ")).toContain("check settings");
    expect(first.did.join(" ")).toContain("review /hooks");
    await run(["--yes", "--no-teams"]);
    expect(calls).toEqual([]);
    await run(["--yes", "--disable", "claude"]);
    expect(calls).toEqual(["codex"]);
    await run(["--yes"], { found: ["claude"], signedOut: ["codex"] });
    expect(calls).toEqual(["claude"]);
    await run(["--yes"], { isStandalone: () => false });
    expect(calls).toEqual([]);
    const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0.25 }, codex: { hardest_work: "strong", reserve: 0.2 } } };
    await run(["--yes", "--reserve", "codex=20%"], { config });
    expect(calls).toEqual([]);
    await run(["--yes"], { config });
    expect(calls).toEqual(["claude", "codex"]);
    const said = [];
    const rerun = { config, found: ["codex"], print: line => said.push(line) };
    if (process.platform !== "win32") {
      const options = { ...rerun, unsafeParent: true };
      expect((await run(["--yes"], options)).skipped.join(" ")).toContain("~/.local");
      expect((await run([], { ...options, answers: ["7"] })).ok).toBe(true);
      expect(said.join(" ")).toContain("~/.local");
      expect(calls).toEqual([]);
    }
    const skipped = await run([], { ...rerun, answers: ["8"] });
    expect(skipped.ok).toBe(true);
    expect(skipped.skipped).toContain("nothing changed");
    expect(calls).toEqual([]);
    const reviewedSkip = await run([], { ...rerun, answers: ["7", "2"] });
    expect(reviewedSkip.ok).toBe(true);
    expect(reviewedSkip.skipped).toContain("nothing changed");
    expect(calls).toEqual([]);
    const withEdit = await run([], { ...rerun, answers: ["3", "2", "7", "2"] });
    expect(withEdit.ok).toBe(true);
    expect(withEdit.did).toContain('changed update_channel set to "beta"');
    expect(calls).toEqual([]);
    const quit = await run([], { ...rerun, answers: ["7", "4"] });
    expect(quit.ok).toBe(false);
    expect(calls).toEqual([]);
    expect(reviewed(said)).toContain("register user hooks");
    await run([], { ...rerun, answers: ["7", "1"] });
    expect(calls).toEqual(["codex"]);
    const failed = await run(["--yes"], { config, skill: [], install: () => ({ failed: [{ where: "fixture", error: "failed" }] }) });
    expect(failed.ok).toBe(false);
    expect(calls).toEqual([]);
    expect(failed.skipped.filter(line => line.includes("routr setup again"))).toHaveLength(2);
    expect((await run(["--show", "--no-teams"])).ok).toBe(false);
    expect(calls).toEqual([]);
  } finally {
    for (const [k, v] of before) if (v === undefined) delete env[k]; else env[k] = v;
  }
});

// The guided flow, answered line by line (the tui's accessible mode takes the same answers a screen reader user types).
const q = (asked, start) => asked.filter((x) => x.startsWith(start)).length;

test("setup, new install: which subscriptions, then each one's settings, telemetry off by default, then save and exit", async () => {
  // grok then agy (the registry's order): model (Enter: leave it to the lead), hardest work, reserve; then telemetry; then Save and exit.
  const x = await runSetup({ answers: ["", "", "", "3", "4", "", "", "", "", "", "n", ""] });
  expect(x.r.ok).toBe(true);
  expect(x.asked[0]).toMatch(/^Which subscriptions may routr hand work to\?/);
  expect(q(x.asked, "Grok Build: the hardest work routr may send there")).toBe(1);
  // Grok Build lists no effort levels, so it is asked in words, with the starter as its answer; Antigravity takes none.
  expect(q(x.asked, "Grok Build: everyday effort")).toBe(1);
  expect(q(x.asked, "Grok Build: set a model per work level?")).toBe(1);
  expect(q(x.asked, "Antigravity: set a model per work level?")).toBe(1);
  expect(x.saved.subscriptions.grok).not.toHaveProperty("by_level");
  expect(q(x.asked, "Antigravity: everyday effort")).toBe(0);
  expect(x.saved.subscriptions.grok.default_effort).toBe("medium");
  expect(x.saved.subscriptions.agy).not.toHaveProperty("default_effort");
  expect(q(x.asked, "Antigravity: reserve")).toBe(1);
  expect(q(x.asked, "Share anonymous outcomes once a day? [y/N]")).toBe(1);
  expect(q(x.asked, "Save your changes?")).toBe(1);
  expect(x.saved.subscriptions.grok).toMatchObject({ hardest_work: "strong", reserve: 0.25, enabled: true });
  expect(x.saved.subscriptions.agy).toMatchObject({ hardest_work: "standard", reserve: 0.1, enabled: true });
  expect(x.shared).toEqual([false]);
  expect(x.left).toBe(0);
});

test("setup, new install: a harness left unticked is added turned off, with its settings, to turn on later", async () => {
  const x = await runSetup({ answers: ["2", "", "", "", "", "", "", "n", ""] }); // choose Grok Build, confirm, model/effort/hardest/reserve/use, telemetry, Save
  expect(x.saved.subscriptions.agy).toMatchObject({ enabled: false, hardest_work: "standard", reserve: 0.1 });
  expect(x.saved.subscriptions.grok).toMatchObject({ enabled: true });
  expect(q(x.asked, "Antigravity:")).toBe(0); // nothing asked about one that is off
});

test("guided setup walks only the selected work levels, goes back from effort, and shows the choices at review", async () => {
  const said = [];
  const x = await runSetup({ found: ["codex"], models: { codex: ["one", "two"] }, efforts: async () => ["low", "high"], skipLevelModels: false,
    // Everyday model and effort, standard ceiling, then back from the first effort and choose a different model.
    answers: ["", "2", "", "2", "y", "2", "b", "3", "3", "2", "", "", "", "n", ""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.subscriptions.codex.by_level]).toEqual([true, 0, { basic: { model: "two", effort: "high" }, standard: { model: "one" } }]);
  expect(x.asked.filter((s) => /model for .* work/.test(s)).map((s) => s.split("\n")[0])).toEqual([
    expect.stringContaining("model for basic work"), expect.stringContaining("model for basic work"), expect.stringContaining("model for standard work"),
  ]);
  expect(said.join("\n").replace(/\n[│|]\s+/g, " ")).toContain("basic two @ high, standard one");
});

test("guided setup, run again: the per-level question names the table already saved, and No keeps it", async () => {
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "one", by_level: { basic: { model: "one" }, standard: { model: "two" } } } } };
  const opts = { config, found: ["grok"], models: { grok: ["one", "two"] }, skipLevelModels: false };
  // Subscriptions → Grok Build → Models by work level (6th) → Enter (No) → Back twice → Exit.
  const kept = await runSetup({ ...opts, answers: ["", "", "6", "", "b", "b", "7"] });
  const asked = kept.asked.find((s) => s.includes("per work level?"));
  expect(asked).toStartWith("Grok Build: change its models per work level?");
  expect(asked).toContain("now basic one, standard two; No keeps them");
  expect([kept.left, kept.saved, kept.asked.some((s) => s.includes("set a model per work level?"))]).toEqual([0, config, false]);
  // Yes walks the levels from what is saved: basic changed to the second model, standard kept with Enter.
  const changed = await runSetup({ ...opts, answers: ["", "", "6", "y", "3", "", "b", "b", "7"] });
  expect([changed.left, changed.saved.subscriptions.grok.by_level]).toEqual([0, { basic: { model: "two" }, standard: { model: "two" } }]);
});

test("guided setup --force starts from the table and the use the rebuild keeps, and no entry removes a level", async () => {
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "one", use: "fallback", by_level: { basic: { model: "one" }, standard: { model: "two" } } } } };
  const opts = { config, found: ["grok"], models: { grok: ["one", "two"] }, skipLevelModels: false, args: ["--force"] };
  // Which subscriptions, model, effort, hardest work; the table left as it is; reserve, use; then Save.
  const kept = await runSetup({ ...opts, answers: ["", "", "", "", "", "", "", ""] });
  expect(kept.asked.find((s) => s.includes("per work level?"))).toStartWith("Grok Build: change its models per work level? (now basic one, standard two; No keeps them)");
  expect(kept.asked.find((s) => s.startsWith("Grok Build: how may routr use this account?"))).toContain("Fallback (only once no other account that can do the work has room) [current]");
  expect([kept.left, kept.saved.subscriptions.grok.by_level, kept.saved.subscriptions.grok.use]).toEqual([0, config.subscriptions.grok.by_level, "fallback"]);
  // Yes, then "no entry" for basic and standard kept: the level goes from the file.
  const removed = await runSetup({ ...opts, answers: ["", "", "", "", "y", "1", "", "", "", ""] });
  expect([removed.left, removed.saved.subscriptions.grok.by_level, removed.saved.subscriptions.grok.use]).toEqual([0, { standard: { model: "two" } }, "fallback"]);
  // And every level taken out leaves no table.
  const none = await runSetup({ ...opts, answers: ["", "", "", "", "y", "1", "1", "", "", ""] });
  expect([none.left, Object.hasOwn(none.saved.subscriptions.grok, "by_level")]).toEqual([0, false]);
});

test("guided setup --force keeps a subscription off and a launch share as the rebuild does, and no share removes one", async () => {
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, share: 3, enabled: false }, agy: { hardest_work: "standard", reserve: 0.1 }, codex: { hardest_work: "standard", reserve: 0.1, share: 2 } } };
  const opts = { config, found: ["grok", "agy", "codex"], usage: { grok: "metered", agy: "metered", codex: "metered" }, args: ["--force"] };
  // Every question answered with Enter: which subscriptions; Codex's and Antigravity's four each; the two launch
  // shares; Save.
  const kept = await runSetup({ ...opts, answers: Array(12).fill("") });
  expect(kept.asked[0]).toContain("[ ] Grok Build"); // off in the file, so not ticked: Enter does not turn it on
  expect(q(kept.asked, "Grok Build:")).toBe(0);
  expect(kept.asked.find((s) => s.startsWith("Codex: launch share"))).toContain("2 [current]");
  expect([kept.left, kept.saved.subscriptions.grok.enabled, kept.saved.subscriptions.grok.share, kept.saved.subscriptions.codex.share]).toEqual([0, false, 3, 2]);
  // "no share" for Codex (the 10th answer) takes the kept one out of the file.
  const cleared = await runSetup({ ...opts, answers: [...Array(9).fill(""), "1", "", ""] });
  expect([cleared.left, Object.hasOwn(cleared.saved.subscriptions.codex, "share"), cleared.saved.subscriptions.grok.share]).toEqual([0, false, 3]);
  // Ticking the one that was off turns it on, as a choice.
  const on = await runSetup({ ...opts, answers: ["2", ...Array(20).fill("")] }).catch(() => null);
  expect(on?.saved.subscriptions.grok.enabled).toBe(true);
});

// A guided --force run is given the rebuild baseline, what the rebuild writes when nothing is answered: its questions
// start from it, and its review says what the rebuild changes from the file, then what was answered.
// What the screen printed, on one line per note. The arrow is plain where the terminal draws no symbols (the old Windows
// console): read here as the one arrow, so a test says a line once.
const reviewed = (said) => said.join("\n").replace(/\n[│|]\s+/g, " ").replaceAll(" -> ", " → ");
test("routr setup --yes --force says what the rebuild itself changed, in the guided review's words, then what its flags changed", async () => {
  // It said the keys it renamed or removed and which harnesses it wrote: nothing of an entry it dropped, of a setting
  // it put back to the suggestion, or of what a flag given with --force changed.
  const config = { telemetry: false, sure_at: 0.8, subscriptions: { grok: { hardest_work: "strong", reserve: 0.2, default_model: "one", metered_rank: "after", use: "fallback" }, kiro: { hardest_work: "basic", reserve: 0 }, foo: { reserve: 0.5 }, constructor: { reserve: 0.4 } } };
  const forced = (did) => did.filter((d) => d.startsWith("--force: ")).map((d) => d.slice(9)), rest = (did) => did.filter((d) => !d.startsWith("--force: ") && !d.startsWith("wrote "));
  const x = await runSetup({ config, found: ["grok", "agy"], signedOut: ["kiro"], models: { grok: ["one", "two"] }, args: ["--yes", "--json", "--force"] });
  expect([x.r.ok, Object.keys(x.saved.subscriptions), x.saved.subscriptions.grok.use]).toEqual([true, ["grok", "agy"], "fallback"]);
  expect(forced(x.r.did)).toEqual(["Grok Build: everyday model back to the suggestion, one → none", "Grok Build: everyday effort back to the suggestion, none → medium", "Grok Build: hardest work back to the suggestion, strong → standard",
    "Grok Build: reserve back to the suggestion, 20% → 10%", "Grok Build: metered_rank not kept", "Kiro: no longer in the file, with its settings (not signed in: run `kiro-cli login`)",
    "foo: no longer in the file, with its settings", "constructor: no longer in the file, with its settings", "Antigravity: added · model left to the lead agent · standard work · reserve 10%"]);
  // Each thing is said once: a sure_at of 0.8 in its own line, which says how to put it back.
  expect(rest(x.r.did)).toEqual([expect.stringMatching(/^dropped sure_at 0\.8, an older setup's default/)]);
  // A flag given with --force is applied on top, and said as a change from the rebuild: the file holds 30% and strong.
  const flags = await runSetup({ config, found: ["grok", "agy"], signedOut: ["kiro"], models: { grok: ["one", "two"] }, args: ["--yes", "--json", "--force", "--reserve", "grok=30%", "--hardest", "grok=strong"] });
  expect([flags.saved.subscriptions.grok.reserve, flags.saved.subscriptions.grok.hardest_work, forced(flags.r.did)]).toEqual([0.3, "strong", forced(x.r.did)]);
  expect(rest(flags.r.did)[1]).toBe('changed grok.hardest_work "standard" → "strong", grok.reserve 0.1 → 0.3');
  // What a run says in a line it has in any run is left out of the list, so each thing is said once: an entry under a
  // former name that the rebuild writes no entry for, and a key that does nothing on an entry kept for its extra
  // accounts, one written as null too.
  const kept = await runSetup({ config: { telemetry: false, subscriptions: { cursor: { reserve: 0.2 }, codex: { hardest_work: "strong", reserve: 0.1, metered_rank: "first", assumed_headroom: null, accounts: { b: "~/codex-b" } } } }, found: ["agy"], args: ["--yes", "--json", "--force"] });
  expect([forced(kept.r.did), rest(kept.r.did)]).toEqual([["Antigravity: added · model left to the lead agent · standard work · reserve 10%"],
    ["changed codex.metered_rank removed (no longer used); this seat now takes everyday work unless --use codex=fallback is set, codex.assumed_headroom removed (no longer used), subscriptions.cursor removed (--force rebuilt the file, and Grok Build was not found)"]]);
  // A key that is no setting is said to go whatever it held, null too; a setting written as null was none to lose.
  const nulls = await runSetup({ config: { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1, metered_rank: null, assumed_headroom: null, share: null, use: null } } }, found: ["agy"], args: ["--yes", "--json", "--force"] });
  expect(forced(nulls.r.did)).toEqual(["Antigravity: metered_rank, assumed_headroom not kept"]);
  const top = await runSetup({ config: { ...nulls.saved, otel: null, sure_at: null, unknown_top: null }, found: ["agy"], args: ["--yes", "--json", "--force"] });
  expect(forced(top.r.did)).toEqual(["unknown_top null: not kept"]);
  // An entry that holds no settings had none to lose: a list's places are not named as settings.
  const unheld = await runSetup({ config: { telemetry: false, subscriptions: { agy: [null, "x"], codex: "text" } }, found: ["agy"], args: ["--yes", "--json", "--force"] });
  expect(forced(unheld.r.did).filter((d) => /not kept|with its settings/.test(d))).toEqual([]);
  expect(forced(unheld.r.did).some((d) => d.startsWith("Codex: no longer in the file ("))).toBe(true);
  // A rebuild that changes nothing draws no such line, and without --force nothing is rebuilt.
  const same = await runSetup({ config: x.saved, found: ["grok", "agy"], args: ["--yes", "--json", "--force"] });
  const plain = await runSetup({ config, found: ["grok", "agy"], signedOut: ["kiro"], args: ["--yes", "--json", "--reserve", "grok=30%"] });
  expect([same.r.ok, forced(same.r.did), forced(plain.r.did)]).toEqual([true, [], []]);
});

test("guided setup --force reviews what the rebuild itself changes, before the answers, including a subscription it no longer writes", async () => {
  const said = [], config = { telemetry: false, sure_at: 0.8, subscriptions: { grok: { hardest_work: "strong", reserve: 0.2, default_model: "one", metered_rank: "after" }, kiro: { hardest_work: "basic", reserve: 0 } } };
  // Which subscriptions; Grok Build's model, effort, hardest work, reserve 30% (the 5th preset), use; Antigravity's
  // model, hardest work, reserve, use; then Save.
  const x = await runSetup({ config, found: ["grok", "agy"], signedOut: ["kiro"], models: { grok: ["one", "two"] }, args: ["--force"], answers: ["", "", "", "", "5", "", "", "", "", "", ""], print: (t) => said.push(t) });
  const text = reviewed(said);
  expect([x.r.ok, x.left, Object.keys(x.saved.subscriptions), x.saved.subscriptions.grok.reserve]).toEqual([true, 0, ["grok", "agy"], 0.3]);
  expect(x.saved).not.toHaveProperty("sure_at");
  expect(x.saved.subscriptions.grok).not.toHaveProperty("metered_rank");
  // What the rebuild adds, and what else it does not keep, of a subscription and of the file.
  expect(text).toContain("Antigravity: added · model left to the lead agent · standard work · reserve 10%");
  expect(text).toContain("Grok Build: metered_rank not kept");
  expect(text).toContain("sure_at 0.8: not kept");
  // The model question starts from the suggestion the rebuild writes, so Enter left it there.
  expect(x.asked.find((s) => s.startsWith("Grok Build: everyday model"))).toContain("[Enter = leave it to the lead agent]");
  expect(text).toContain("Grok Build: everyday model back to the suggestion, one → none");
  expect(text).toContain("Grok Build: hardest work back to the suggestion, strong → standard");
  expect(text).toContain("Grok Build: reserve back to the suggestion, 20% → 10%");
  expect(text).toContain("Kiro: no longer in the file, with its settings (not signed in: run `kiro-cli login`)");
  // The answer is a change from the baseline (the suggested 10%), not from the old file's 20%.
  expect(text).toContain("Grok Build: reserve 10% → 30%");
  expect(text.indexOf("What --force changes")).toBeLessThan(text.indexOf("Your changes"));
  expect(text.indexOf("Kiro: no longer in the file")).toBeLessThan(text.indexOf("Your changes"));
  // A value the old file held that routr did not read is said as it was written: a reserve in quotes that spells the
  // suggestion is not "10% → 10%", nor a misspelt level a level.
  const odd = [], y = await runSetup({ config: { telemetry: false, subscriptions: { grok: { hardest_work: "extreme", reserve: "0.1" } } }, found: ["grok"], args: ["--force"], answers: ["", "", "", "", "", "", ""], print: (t) => odd.push(t) });
  expect([y.r.ok, y.left, y.saved.subscriptions.grok.hardest_work, y.saved.subscriptions.grok.reserve]).toEqual([true, 0, "standard", 0.1]);
  expect(reviewed(odd)).toContain('Grok Build: hardest work back to the suggestion, "extreme" → standard');
  expect(reviewed(odd)).toContain('Grok Build: reserve back to the suggestion, "0.1" → 10%');
});

test("guided setup --force with no subscription found still reviews the rebuild and saves it", async () => {
  const said = [], config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1 } } };
  const x = await runSetup({ config, found: [], args: ["--force"], answers: [""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.subscriptions]).toEqual([true, 0, {}]);
  expect(reviewed(said)).toContain("Grok Build: no longer in the file, with its settings");
});

test("guided setup --force keeps a saved OpenTelemetry export without asking a fresh opt-in", async () => {
  const otel = { endpoint: "https://example.test", consent: "a".repeat(32) }, config = { telemetry: false, otel, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1 } } };
  const x = await runSetup({ config, found: ["grok"], args: ["--force"], answers: Array(7).fill("") });
  expect(q(x.asked, "Export OpenTelemetry to your own endpoint?")).toBe(0);
  expect([x.r.ok, x.saved.otel]).toEqual([true, otel]);
});

test("guided setup: an export endpoint given and then taken back with No is not written", async () => {
  const said = [], config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1 } } };
  // Which subscriptions and Grok Build's five; Yes and an endpoint; at the review, Go back; the same again; No; Save.
  const walk = Array(6).fill("");
  const x = await runSetup({ config, found: ["grok"], args: ["--force"], otel: ["y", "n"], answers: [...walk, "http://localhost:4318", "2", ...walk, "1"], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, q(x.asked, "Export OpenTelemetry to your own endpoint?"), x.saved.otel]).toEqual([true, 0, 2, undefined]);
  const reviews = reviewed(said).split("Your changes");
  expect(reviews[1]).toContain("OpenTelemetry export: on");
  expect(reviews.at(-1)).not.toContain("OpenTelemetry export");
});

test("guided setup --force starts the decision model from the one saved, and accepting it keeps it", async () => {
  const said = [], config = { telemetry: false, decision: [{ provider: "openai" }], subscriptions: { grok: { hardest_work: "standard", reserve: 0.1 } } };
  // The decision model and its backup (Enter keeps each), then the rest of the run with Enter, and Save.
  const x = await runSetup({ config, found: ["grok"], keyWorks: false, args: ["--force"], answers: Array(9).fill(""), print: (t) => said.push(t) });
  expect(x.asked.find((s) => s.startsWith("Which decision model reads each brief?"))).toMatch(/\[Enter = \d+\]/);
  expect(x.asked.find((s) => s.startsWith("Which decision model reads each brief?")).match(/(\d+)\. OpenAI[^\n]*\[current\]/)).not.toBeNull();
  expect([x.r.ok, x.saved.decision]).toEqual([true, config.decision]);
  expect(reviewed(said)).not.toContain("decision model:");
});

test("guided setup --force asks the launch share of a subscription whose billing it keeps as metered", async () => {
  const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0.2, billing: "metered" }, codex: { hardest_work: "strong", reserve: 0.1 } } };
  const x = await runSetup({ config, found: ["claude", "codex"], usage: { claude: "unknown", codex: "metered" }, args: ["--force"], answers: Array(20).fill("") });
  expect([q(x.asked, "Claude Code: launch share"), q(x.asked, "Codex: launch share")]).toEqual([1, 1]);
  expect(x.saved.subscriptions.claude.billing).toBe("metered");
});

test("guided setup, first run: leaving Kiro's model to the lead agent is saved as no model, as the review says", async () => {
  const said = [];
  // Which subscriptions; model: 1 is "leave it to the lead agent"; hardest work, reserve, use; telemetry No; Save.
  const x = await runSetup({ found: ["kiro"], models: { kiro: ["auto", "glm-5"] }, answers: ["", "1", "", "", "", "n", ""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, Object.hasOwn(x.saved.subscriptions.kiro, "default_model")]).toEqual([true, 0, false]);
  expect(reviewed(said)).toContain("Kiro: added · model left to the lead agent");
});

// What the guided review shows is what is saved, in every corner of a rebuild and of the answers.
const GROK = { default_effort: "medium", hardest_work: "standard", reserve: 0.1, use: "normal" }; // Grok Build's suggestions, use answered
test("guided setup: an effort cleared on the way and left cleared after going back is saved cleared, as the review says", async () => {
  const said = [], config = { telemetry: false, subscriptions: { grok: { ...GROK, default_model: "one" } } };
  // Which subscriptions; model 3 (one-high: the effort is in the id); hardest work, reserve, use; Go back; the same with
  // model 1 (leave it to the lead agent) and the effort kept empty; Save.
  const x = await runSetup({ config, found: ["grok"], models: { grok: ["one", "one-high"] }, args: ["--force"], answers: ["", "3", "", "", "", "2", "", "1", "", "", "", "", "1"], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, Object.hasOwn(x.saved.subscriptions.grok, "default_effort")]).toEqual([true, 0, false]);
  expect(reviewed(said).split("Your changes").at(-1)).toContain("Grok Build: effort medium → none");
});

test("guided setup --force with nothing that can be turned on goes on to the review and saves the rebuild", async () => {
  const config = { telemetry: false, sure_at: 0.8, subscriptions: { codex: { hardest_work: "strong", reserve: 0.2, enabled: false, accounts: { b: { folder: "/acct/b", enabled: false } } } } };
  const x = await runSetup({ config, found: [], args: ["--force"], answers: [""] });
  expect([x.r.ok, x.left, x.saved.sure_at, x.saved.subscriptions.codex]).toEqual([true, 0, undefined, config.subscriptions.codex]);
  expect(x.asked.some((q) => q.startsWith("Which subscriptions"))).toBe(false); // neither Codex nor its account, both off and signed out, can be ticked
});

test("guided setup --force over a file that is not JSON says so in the review, and saving rewrites it", async () => {
  const said = [];
  const x = await runSetup({ raw: "{not json", found: [], env: { ROUTR_TELEMETRY: "0" }, args: ["--force"], answers: [""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved?.subscriptions]).toEqual([true, 0, {}]);
  expect(reviewed(said)).toContain("is not valid JSON: the rebuild writes it anew");
  // JSON that is no settings object is rewritten the same way.
  const list = [], y = await runSetup({ raw: "[1]", found: [], env: { ROUTR_TELEMETRY: "0" }, args: ["--force"], answers: [""], print: (t) => list.push(t) });
  expect([y.r.ok, y.left, y.saved?.subscriptions]).toEqual([true, 0, {}]);
  expect(reviewed(list)).toContain("holds no settings object: the rebuild writes it anew");
});

test("guided setup --force says a key under Grok Build's former name is renamed or removed, and saves it with nothing else changed", async () => {
  for (const [subscriptions, line] of [[{ cursor: GROK }, "subscriptions.cursor renamed to subscriptions.grok"], [{ cursor: GROK, grok: GROK }, "subscriptions.cursor removed (subscriptions.grok is used)"]]) {
    const said = [];
    const x = await runSetup({ config: { telemetry: false, subscriptions }, found: ["grok"], args: ["--force"], answers: Array(7).fill(""), print: (t) => said.push(t) });
    expect([x.r.ok, x.left, Object.keys(x.saved.subscriptions)]).toEqual([true, 0, ["grok"]]);
    expect(reviewed(said).split("Your changes")[0]).toContain(line);
  }
});

test("guided setup --force reviews and reports a decision list it repairs", async () => {
  const said = [], config = { telemetry: false, decision: [{ provider: "openai", model: "not-measured" }], subscriptions: { grok: GROK } };
  const { modelsHere, PROVIDER_NAMES } = await import("../../src/advice/providers.ts");
  const openai = String(PROVIDER_NAMES.flatMap((n) => modelsHere(n).map(() => n)).indexOf("openai") + 1);
  // OpenAI chosen, no backup; which subscriptions; Grok Build's five, reserve 30%; Save. The move says the entry it takes out.
  const x = await runSetup({ config, found: ["grok"], keyWorks: false, args: ["--force"], answers: [openai, "", "", "", "", "", "5", "", ""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.decision]).toEqual([true, 0, [{ provider: "openai", model: null }]]);
  expect(reviewed(said)).toMatch(/decision model: TypeSafe · \S+ → OpenAI · \S+, and 1 entry routr cannot use is taken out of the file/);
  expect(x.r.did.join("\n")).toMatch(/decision TypeSafe · \S+ → OpenAI · \S+ \(1 dropped entry removed from the file\)/);
  // The question starts from the list in effect: Enter keeps the one entry routr can use, and adds no provider.
  const kept = [], mixed = { telemetry: false, decision: [{ provider: "nope" }, { provider: "openai" }], subscriptions: { grok: GROK } };
  const y = await runSetup({ config: mixed, found: ["grok"], keyWorks: false, args: ["--force"], answers: ["", "", "", "", "", "", "5", "", ""], print: (t) => kept.push(t) });
  expect([y.r.ok, y.left, y.saved.decision]).toEqual([true, 0, [{ provider: "openai", model: null }]]);
  expect(reviewed(kept)).toMatch(/decision model: stays OpenAI · \S+, and 1 entry routr cannot use is taken out of the file/);
});

test("guided setup: the decision question before the screen starts from the saved order, so Enter changes nothing", async () => {
  const { modelsHere } = await import("../../src/advice/providers.ts");
  if (!modelsHere("ollama").length) return; // a local model saved first needs a machine that offers one
  const said = [], config = { telemetry: false, decision: [{ provider: "ollama", model: null }, { provider: "openai", model: null }], subscriptions: { grok: GROK } };
  // Both decision questions kept with Enter; which subscriptions; Grok Build's five, reserve 30%; Save.
  // Setup asks a local model whether it is ready: answered here, so the test reaches no Ollama on this machine.
  const real = globalThis.fetch, called = [];
  globalThis.fetch = async (url) => { called.push(String(url)); throw new Error("no Ollama in a test"); };
  try {
    const x = await runSetup({ config, found: ["grok"], keyWorks: false, args: ["--force"], answers: ["", "", "", "", "", "", "5", "", ""], print: (t) => said.push(t) });
    expect([x.r.ok, x.left, x.saved.decision]).toEqual([true, 0, config.decision]);
    expect(reviewed(said)).not.toContain("decision model:");
  } finally { globalThis.fetch = real; }
});

test("guided setup reviews and makes the repair of a decision list whose effective list stays as it is", async () => {
  const said = [], config = { telemetry: false, decision: [{ provider: "openai" }, { provider: "openai" }], subscriptions: { grok: GROK } };
  // The decision model kept with Enter, "No backup" (1); which subscriptions; Grok Build's five, reserve 30%; Save.
  const x = await runSetup({ config, found: ["grok"], keyWorks: false, args: ["--force"], answers: ["", "1", "", "", "", "", "5", "", ""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.decision]).toEqual([true, 0, [{ provider: "openai", model: null }]]);
  expect(reviewed(said)).toMatch(/decision model: stays OpenAI · \S+, and 1 entry routr cannot use is taken out of the file/);
  expect(x.r.did.join("\n")).toContain("decision file to remove 1 dropped entry");
});

test("guided setup: a decision model chosen first and changed back in the menu is not written", async () => {
  const { modelsHere, PROVIDER_NAMES } = await import("../../src/advice/providers.ts");
  const at = (p) => String(PROVIDER_NAMES.flatMap((n) => modelsHere(n).map(() => n)).indexOf(p) + 1);
  const config = { telemetry: false, decision: [{ provider: "openai" }], subscriptions: { grok: GROK } };
  // TypeSafe first, no backup; then Decision model (4th) back to OpenAI, no backup; Subscriptions → Grok Build →
  // Reserve (4th) → 30% (5th); back twice; Save and exit (7th).
  const x = await runSetup({ config, found: ["grok"], keyWorks: false, answers: [at("typesafe"), "", "4", at("openai"), "", "1", "1", "4", "5", "b", "b", "7"] });
  expect([x.r.ok, x.left, x.saved.decision, x.saved.subscriptions.grok.reserve]).toEqual([true, 0, config.decision, 0.3]);
});

test("guided setup --force reviews the old keys it takes out of an entry it otherwise keeps as it was", async () => {
  const said = [], config = { telemetry: false, subscriptions: { grok: GROK, claude: { hardest_work: "strong", reserve: 0.2, metered_rank: "after", accounts: { work: "/acct/w" } } } };
  const x = await runSetup({ config, found: ["grok"], args: ["--force"], answers: ["", "", "", "", "5", "", ""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.subscriptions.claude]).toEqual([true, 0, { hardest_work: "strong", reserve: 0.2, accounts: { work: "/acct/w" } }]);
  expect(reviewed(said).split("Your changes")[0]).toContain("Claude Code: metered_rank not kept");
});

test("setup --force does not call a harness left out when the rebuild keeps its entry for its extra accounts", async () => {
  const config = { telemetry: false, subscriptions: { grok: GROK, codex: { hardest_work: "strong", reserve: 0.2, accounts: { b: "/acct/b" } } } };
  const x = await runSetup({ config, found: ["grok"], signedOut: ["codex"], args: ["--force"], answers: ["", "", "", "", "5", "", ""] });
  expect([x.r.ok, x.left, x.saved.subscriptions.codex]).toEqual([true, 0, config.subscriptions.codex]);
  expect(x.r.skipped.join("\n")).not.toContain("Codex left out");
  const plain = await runSetup({ config, found: ["grok"], signedOut: ["codex"], args: ["--yes", "--force"] });
  expect(plain.r.skipped.join("\n")).not.toContain("Codex left out");
});

test("guided setup --force writes no hardest work or reserve into an entry it keeps as it was; a run over the file fills them and says so", async () => {
  const said = [], config = { telemetry: false, subscriptions: { grok: GROK, codex: { accounts: { work: "/acct/w" } } } };
  const x = await runSetup({ config, found: ["grok"], signedOut: ["codex"], args: ["--force"], answers: ["", "", "", "", "5", "", ""], print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.subscriptions.codex, x.saved.subscriptions.grok.reserve]).toEqual([true, 0, config.subscriptions.codex, 0.3]);
  expect(reviewed(said).split("Your changes").at(-1)).not.toContain("Codex");
  // A run over the file as it is fills them when it saves, as setup always has, and its review says the fill: here
  // only the update channel is changed (the menu's 3rd, then beta, then Save and exit).
  const fill = [], y = await runSetup({ config: { telemetry: false, subscriptions: { grok: { use: "normal" } } }, found: ["grok"], answers: ["3", "2", "7"], print: (t) => fill.push(t) });
  expect([y.r.ok, y.left, y.saved.subscriptions.grok]).toEqual([true, 0, { use: "normal", hardest_work: "standard", reserve: 0.1 }]);
  expect(reviewed(fill)).toContain("Grok Build: hardest work none → standard");
  expect(reviewed(fill)).toContain("Grok Build: reserve 0% → 10%");
  // One written as null is not missing: the write leaves it, and so does the screen.
  const nulls = { use: "normal", hardest_work: null, reserve: null }, kept = [], z = await runSetup({ config: { telemetry: false, subscriptions: { grok: nulls } }, found: ["grok"], answers: ["3", "2", "7"], print: (t) => kept.push(t) });
  expect([z.r.ok, z.left, z.saved.subscriptions.grok, z.saved.update_channel, reviewed(kept).includes("Grok Build:")]).toEqual([true, 0, nulls, "beta", false]);
});

test("setup --force says its unasked steps after what the flags changed", async () => {
  const x = await runSetup({ config: { telemetry: false, otel: { endpoint: "http://127.0.0.1:4318" }, subscriptions: { cursor: GROK } }, found: ["grok"], args: ["--yes", "--force", "--otel-off"] });
  const did = x.r.did.join("\n");
  expect(did.indexOf("OpenTelemetry")).toBeGreaterThan(-1);
  expect(did.indexOf("OpenTelemetry")).toBeLessThan(did.indexOf("subscriptions.cursor renamed to subscriptions.grok"));
});

test("guided setup shows a reserve as it is, not rounded to a whole percent", async () => {
  const said = [], config = { telemetry: false, subscriptions: { grok: { ...GROK, reserve: 0.104 } } };
  const x = await runSetup({ config, found: ["grok"], args: ["--force"], answers: Array(7).fill(""), print: (t) => said.push(t) });
  expect([x.r.ok, x.left, x.saved.subscriptions.grok.reserve]).toEqual([true, 0, 0.1]);
  expect(reviewed(said)).toContain("Grok Build: reserve back to the suggestion, 10.4% → 10%");
  const fine = [], y = await runSetup({ config: { telemetry: false, subscriptions: { grok: { ...GROK, reserve: 0.10004 } } }, found: ["grok"], args: ["--force"], answers: Array(7).fill(""), print: (t) => fine.push(t) });
  expect([y.saved.subscriptions.grok.reserve, reviewed(fine).includes("Grok Build: reserve back to the suggestion, 10.004% → 10%")]).toEqual([0.1, true]);
});

test("guided setup says when a saved effort is one the model no longer lists, in place of showing another as saved", async () => {
  const config = { telemetry: false, subscriptions: { codex: { hardest_work: "basic", reserve: 0.1, default_model: "one", default_effort: "max", by_level: { basic: { model: "one", effort: "max" } } } } };
  const opts = { config, found: ["codex"], models: { codex: ["one", "two"] }, efforts: async () => ["low", "high"], skipLevelModels: false };
  // Subscriptions → Codex → Models by work level (6th) → Yes → model kept → effort: low → Back twice → Save.
  const x = await runSetup({ ...opts, answers: ["", "", "6", "y", "", "2", "b", "b", "7"] });
  expect(x.asked.find((s) => s.startsWith("Codex: effort for basic work"))).toStartWith("Codex: effort for basic work (max is saved, and one does not list it: choose one that is)");
  expect([x.left, x.saved.subscriptions.codex.by_level]).toEqual([0, { basic: { model: "one", effort: "low" } }]);
  // The everyday effort says the same, and one that is listed says nothing.
  const everyday = await runSetup({ ...opts, answers: ["", "", "2", "", "b", "b", "7"] });
  expect(everyday.asked.find((s) => s.startsWith("Codex: everyday effort"))).toStartWith("Codex: everyday effort (max is saved, and one does not list it: choose one that is)");
  // Walking through everything, the same model chosen again leaves the effort for its own question to say.
  const walked = await runSetup({ ...opts, answers: ["5", ...Array(12).fill("")] }).catch((e) => ({ asked: [], err: e }));
  expect(walked.asked.find((s) => s.startsWith("Codex: everyday effort"))).toStartWith("Codex: everyday effort (max is saved, and one does not list it: choose one that is)");
  const listed = await runSetup({ ...opts, config: { telemetry: false, subscriptions: { codex: { ...config.subscriptions.codex, default_effort: "high" } } }, answers: ["", "", "2", "", "b", "b", "7"] });
  expect(listed.asked.find((s) => s.startsWith("Codex: everyday effort")).split("\n")[0]).toBe("Codex: everyday effort");
});

test("guided setup offers no per-level effort for a harness that lists none and keeps nothing on cancel", async () => {
  const opts = { found: ["grok"], models: { grok: ["one"] }, skipLevelModels: false };
  const set = await runSetup({ ...opts, answers: ["", "", "", "2", "y", "2", "1", "", "", "n", ""] });
  expect([set.r.ok, set.left, set.saved.subscriptions.grok.by_level]).toEqual([true, 0, { basic: { model: "one" } }]);
  expect(set.asked.some((s) => /effort for .* work/.test(s))).toBe(false);
  const cancelled = await runSetup({ ...opts, answers: ["", "", "", "2", "y", "2", "1", "", "", "n", "3"] });
  expect([cancelled.r.cancelled, cancelled.left, cancelled.saved]).toEqual([true, 0, null]);
});

test("guided setup: back from a question goes to the one asked before it, past a question that did not apply", async () => {
  // Grok Build's model ends in an effort, so its effort question does not apply: back from hardest work is the model again.
  const x = await runSetup({ found: ["grok"], models: { grok: ["one-high", "two"] }, answers: ["", "2", "b", "3", "", "", "", "", "n", ""] });
  expect(x.asked.slice(1, 5).map((s) => s.split("\n")[0].replace(/ \(.*/, ""))).toEqual(["Grok Build: everyday model", "Grok Build: the hardest work routr may send there", "Grok Build: everyday model", "Grok Build: everyday effort"]);
  expect([x.r.ok, x.left, x.saved.subscriptions.grok.default_model]).toEqual([true, 0, "two"]);
});

test("setup: a harness installed but not signed in is listed, greyed, with what to run, once per question, and cannot be chosen", async () => {
  // First run: Kiro is on the list with its sign-in; choosing it (3) says why and asks again; Enter keeps the two signed in.
  const said = [];
  const x = await runSetup({ signedOut: ["kiro"], answers: ["3", "", "", "", "", "", "", "", "", "", "", "n", ""], print: (t) => said.push(t) });
  expect(said.filter((t) => t.includes("Kiro: not signed in"))).toEqual(["  Kiro: not signed in: run `kiro-cli login`"]); // only as the reason a choice was refused
  const list = x.asked[0];
  expect(list).toContain("[-] Kiro (not signed in: run `kiro-cli login`)");
  expect(x.asked[1]).toMatch(/^Which subscriptions may routr hand work to\?/); // asked again after the refused choice
  expect(x.saved.subscriptions.kiro).toBeUndefined();
  expect(Object.keys(x.saved.subscriptions).sort()).toEqual(["agy", "grok"]);
  expect(x.r.skipped).toContain("Kiro left out: not signed in: run `kiro-cli login`, then routr setup again");
  // An agent's run says it too, in the JSON it reads, for any harness: nothing is set up for one signed out.
  const agent = await runSetup({ args: ["--yes"], found: ["claude"], signedOut: ["codex", "kiro"] });
  expect(agent.r.skipped.filter((x) => x.includes("left out"))).toEqual(["Codex left out: not signed in: run `codex-cli login`, then routr setup again", "Kiro left out: not signed in: run `kiro-cli login`, then routr setup again"]);
  expect(Object.keys(agent.saved.subscriptions)).toEqual(["claude"]);
  // Run again: "Choose which subscriptions", Esc, and again: Kiro is on the list each time, and nothing is written.
  const told = [];
  const again = await runSetup({ config: x.saved, signedOut: ["kiro"], answers: ["2", "b", "2", "b", "8"], print: (t) => told.push(t) }); // …, then Exit (8th, after OpenTelemetry)
  expect(told.join("\n").match(/not signed in/g)).toHaveLength(1); // in the summary of settings, once
  const lists = again.asked.filter((a) => a.startsWith("Which subscriptions"));
  expect(lists.length).toBe(2);
  expect(lists.every((a) => a.includes("[-] Kiro (not signed in: run `kiro-cli login`)"))).toBe(true);
  expect(again.saved).toEqual(x.saved);
  expect(again.left).toBe(0);
});

test("one set up but signed out is never asked anything and is not turned on, and a run that changes nothing still says who was left out", async () => {
  const called = [];
  const efforts = async (n) => { called.push(n); return ["low", "medium", "high"]; };
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, use: "normal" }, kiro: { hardest_work: "standard", reserve: 0.1, enabled: false }, codex: { hardest_work: "strong", reserve: 0.2 } } };
  // Walk through everything (5th with telemetry answered): Kiro, off, is a greyed row; Codex, on, can be turned off; Enter
  // keeps things; only Grok Build's settings are walked; then Save (nothing changed, so none is offered: Exit).
  const x = await runSetup({ config, found: ["grok"], signedOut: ["kiro", "codex"], efforts, answers: ["5", "", "", "", "", "", "", "7"] });
  expect(x.left).toBe(0);
  const list = x.asked.find((a) => a.startsWith("Which subscriptions"));
  expect(list).toContain("[-] Kiro (not signed in: run `kiro-cli login`)");
  expect(list).toContain("[x] Codex (strong work · reserve 20% · not signed in: run `codex-cli login`)".replace("strong work", "model left to the lead agent · strong work"));
  expect(x.asked.some((a) => a.startsWith("Kiro:") || a.startsWith("Codex:"))).toBe(false);
  expect(called.filter((n) => n !== "grok")).toEqual([]);
  expect(x.saved).toEqual(config);
  expect(x.r.skipped).toEqual(["nothing changed"]); // both are set up: nothing was left out
  // "Subscriptions" on one signed out says what to run and opens nothing.
  const said = [];
  const one = await runSetup({ config, found: ["grok"], signedOut: ["kiro", "codex"], efforts, answers: ["", "1", "b", "7"], print: (t) => said.push(t) }); // Codex, told, back, Exit
  expect(one.left).toBe(0);
  expect(one.asked.find((a) => a.startsWith("Subscriptions"))).toContain("Codex (model left to the lead agent · strong work · reserve 20% · not signed in: run `codex-cli login`)");
  expect(said.join("\n")).toContain("Codex: not signed in: run `codex-cli login`, then change its settings here.");
  expect(one.asked.some((a) => a.startsWith("Codex: which setting?"))).toBe(false);
  // An agent cannot turn it on either; it can still turn one off, or change a setting that asks nothing of the harness.
  expect((await runSetup({ config, found: ["grok"], signedOut: ["kiro"], args: ["--yes", "--enable", "kiro"] })).r.error).toBe("--enable kiro: not signed in: run `kiro-cli login`");
  // --force sets up only what is signed in now, so one set up before is left out, and says so.
  const forced = await runSetup({ config, found: ["grok"], signedOut: ["kiro"], args: ["--yes", "--force"] });
  expect(Object.keys(forced.saved.subscriptions)).toEqual(["grok"]);
  expect(forced.r.skipped).toContain("Kiro left out: not signed in: run `kiro-cli login`, then routr setup again");
  const off = await runSetup({ config, found: ["grok"], signedOut: ["codex"], args: ["--yes", "--disable", "codex", "--hardest", "codex=standard"] });
  expect(off.saved.subscriptions.codex).toMatchObject({ enabled: false, hardest_work: "standard" });
  // A person who exits without a change still hears about one not set up, as an agent's run does.
  const quiet = await runSetup({ config, found: ["grok"], signedOut: ["agy"], answers: ["7"] }); // Exit
  expect(quiet.r.skipped).toEqual(["Antigravity left out: not signed in: run `agy-cli login`, then routr setup again", "nothing changed"]);
});

test("setup, run again: a menu to change one thing, then save and exit, and only that is written", async () => {
  const config = { subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 }, grok: { hardest_work: "standard", reserve: 0.1, default_model: "m" } } };
  // Change one subscription → Grok Build → Hardest work (3rd, after model and effort) → strong; Back to the subscriptions
  // (7th), Back to the menu (3rd); then Save and exit (8th), with no second question.
  const x = await runSetup({ config, answers: ["", "", "3", "3", "7", "3", "8"] });
  expect(x.asked[0]).toMatch(/^What would you like to do\?/);
  expect(x.saved.subscriptions.grok).toEqual({ hardest_work: "strong", reserve: 0.1, default_model: "m" });
  expect(x.saved.subscriptions.agy).toEqual({ hardest_work: "standard", reserve: 0.1 });
  expect(x.r.did.join(" ")).toContain('grok.hardest_work "standard" → "strong"');
  expect(x.shared).toEqual([]); // telemetry was on the menu, and not chosen: left as it was
  expect(x.left).toBe(0);
});

test("setup, run again: Exit changes nothing, and exiting without saving after a change writes nothing", async () => {
  const config = { telemetry: true, subscriptions: { agy: { hardest_work: "strong", reserve: 0.3 } } };
  const done = await runSetup({ config, found: ["agy"], answers: ["7"] }); // one, choose, channel, decision model, all, OpenTelemetry, Exit
  expect(done.saved).toEqual(config);
  expect(done.r.skipped).toContain("nothing changed");
  const quit = await runSetup({ config, found: ["agy"], answers: ["", "", "2", "1", "b", "b", "8"] }); // agy → hardest → basic, Esc twice, Exit without saving (8th)
  expect(quit.r).toMatchObject({ ok: false, cancelled: true });
  expect(quit.saved).toEqual(config);
});

test("setup: the everyday model is picked from the harness's live list by typing part of its name", async () => {
  const list = [...Array.from({ length: 230 }, (_, i) => `vendor-model-${i}`), "cursor-grok-4.6-high", "grok-4.7-high", "grok-4.7-low"];
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "cursor-grok-4.6-high" } } };
  // Change one → Grok Build (only one) → Everyday model → "4.7 high" (one match) → Esc twice → Save and exit (7th: telemetry is answered).
  const x = await runSetup({ config, found: ["grok"], models: { grok: list }, answers: ["", "", "", "4.7 high", "b", "b", "7"] });
  expect(x.saved.subscriptions.grok.default_model).toBe("grok-4.7-high");
  expect(x.asked.find((a) => a.startsWith("Grok Build: everyday model"))).toContain("234 to choose from"); // searched, never printed whole
});

test("setup: a harness whose list is a sample (Claude Code's aliases) takes an id it does not list, typed or by flag", async () => {
  const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0.25, default_model: "opus" } } };
  // Change one → Claude (only one) → Everyday model → a full name → offered "as typed", chosen by its number → Esc twice → Save and exit.
  const x = await runSetup({ config, found: ["claude"], models: { claude: ["fable", "opus", "sonnet"] }, answers: ["", "", "", "claude-fable-5", "1", "b", "b", "7"] });
  expect(x.asked.some((a) => a.includes("claude-fable-5 (as typed)"))).toBe(true);
  expect(x.saved.subscriptions.claude.default_model).toBe("claude-fable-5");
  // Opened again, the saved id is just current: off a sample list is not gone.
  const again = await runSetup({ config: x.saved, found: ["claude"], models: { claude: ["fable", "opus", "sonnet"] }, answers: ["", "", "", "b", "b", "b", "7"] });
  const shown = again.asked.find((a) => a.startsWith("Claude Code: everyday model"));
  expect(shown).toContain("claude-fable-5 (current)");
  expect(shown).not.toContain("not in the harness's list now");
  const flag = await runSetup({ config, found: ["claude", "codex"], models: { claude: ["fable", "opus", "sonnet"], codex: ["gpt-5.5"] }, args: ["--yes", "--model", "claude=claude-fable-5"] });
  expect(flag.saved.subscriptions.claude.default_model).toBe("claude-fable-5");
  // A harness whose list is every id it takes still refuses one it does not list.
  const codex = await runSetup({ config, found: ["claude", "codex"], models: { codex: ["gpt-5.5"] }, args: ["--yes", "--model", "codex=gpt-9"] });
  expect(codex.r.error).toBe("--model codex=gpt-9: not in the harness's current list (gpt-5.5)");
  // An effort is not part of --model: a second `=` is refused, where it was once dropped unsaid.
  const pair = await runSetup({ config, found: ["claude", "codex"], models: { codex: ["gpt-5.5"] }, args: ["--yes", "--model", "codex=gpt-5.5=high"] });
  expect([pair.r.error, pair.saved]).toEqual([expect.stringContaining("--model takes <subscription>=<model id>"), config]);
});

test("setup: effort is chosen from the levels the harness takes for that model", async () => {
  const efforts = async (n, model) => (n === "codex" ? (model === "gpt-5.5" ? ["low", "medium", "high", "xhigh"] : null) : null);
  const x = await runSetup({ found: ["codex"], models: { codex: ["gpt-5.5", "gpt-5.6-terra"] }, efforts, answers: ["", "2", "3", "", "", "", "n", ""] }); // 1 is "leave it to the lead agent"
  expect(x.asked.find((a) => a.startsWith("Codex: everyday effort"))).toContain("xhigh");
  expect(x.saved.subscriptions.codex).toMatchObject({ default_model: "gpt-5.5", default_effort: "high" });
});

test.each(["basic", "standard", "strong"])("setup --%s sets, replaces and removes a checked per-level model", async (level) => {
  const flag = `--${level}`, other = level === "basic" ? "strong" : "basic";
  const beside = { [other]: { model: "first" } };
  const config = { subscriptions: { codex: { hardest_work: "strong", reserve: 0.2, default_model: "first", default_effort: "high", by_level: beside } } };
  const found = ["codex", "grok", "claude", "agy"], models = { codex: ["first", "second"], claude: ["first"], grok: ["first"], agy: ["first"] };
  const efforts = async (h, model) => h === "codex" && model === "second" ? ["low"] : ["high"];
  const run = (value, file = config, more = {}) => runSetup({ config: file, found, models, efforts, args: ["--yes", flag, value], ...more });
  const set = await run("codex=first=HIGH");
  expect(set.r.ok).toBe(true);
  expect(set.saved.subscriptions.codex).toEqual({ ...config.subscriptions.codex, by_level: { ...beside, [level]: { model: "first", effort: "high" } } });
  const replace = await run("codex=second", set.saved);
  expect(replace.saved.subscriptions.codex.by_level).toEqual({ ...beside, [level]: { model: "second" } });
  const off = await run("codex=off", replace.saved);
  expect([off.r.ok, off.saved.subscriptions.codex]).toEqual([true, config.subscriptions.codex]);
  // Taking an entry out asks nothing of the harness: it works signed out, or with the harness gone, and `off` in any case.
  for (const more of [{ found: ["grok"], signedOut: ["codex"] }, { found: ["grok"] }]) {
    const gone = await run("codex=OFF", replace.saved, more);
    expect([gone.r.ok, gone.saved.subscriptions.codex]).toEqual([true, config.subscriptions.codex]);
  }
  // A rebuild keeps the table of a subscription it keeps.
  const forced = await runSetup({ config: set.saved, found, models, efforts, args: ["--yes", "--force"] });
  expect([forced.r.ok, forced.saved.subscriptions.codex.by_level]).toEqual([true, set.saved.subscriptions.codex.by_level]);
  const repeated = await run("", config, { args: ["--yes", flag, "codex=first", flag, "claude=typed=high", flag, "codex=second=low", flag, "grok=first-high"] });
  expect([repeated.r.ok, repeated.saved.subscriptions.codex.by_level, repeated.saved.subscriptions.claude.by_level, repeated.saved.subscriptions.grok.by_level]).toEqual([
    true, { ...beside, [level]: { model: "second", effort: "low" } }, { [level]: { model: "typed", effort: "high" } }, { [level]: { model: "first-high" } },
  ]);
  for (const [value, why, more] of [
    ["codex=unlisted", "not in the harness's current list"], ["codex=second=high", "Codex takes low for second"],
    ["grok=first-high=high", "first-high already ends in an effort (high)"], ["agy=first=high", "agy encodes effort in --model"],
    ["kiro=first", "`kiro-cli` was not found on this machine"], ["codex=first", "not signed in: run `codex-cli login`", { found: ["grok"], signedOut: ["codex"] }],
    ["codex=first=", "takes <subscription>=<model>[=<effort>]|off"], ["codex=-m", "takes <subscription>=<model>[=<effort>]|off"], ["codex=off=low", "takes <subscription>=<model>[=<effort>]|off"],
    ["kiro=off", "kiro is not configured and `kiro-cli` was not found on this machine"], // as --share kiro=off is: a name that is not set up has no entry
  ]) {
    const refused = await run(value, config, more);
    expect([refused.r.ok, refused.r.error, refused.saved]).toEqual([false, expect.stringContaining(why), config]);
  }
});

test("setup with a setting flag at a terminal changes just that, and asks nothing", async () => {
  const config = { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } };
  const x = await runSetup({ config, found: ["agy"], args: ["--hardest", "agy=basic"] });
  expect(x.asked).toEqual([]);
  expect(x.saved.subscriptions.agy).toEqual({ hardest_work: "basic", reserve: 0.1 });
});

test("setup run by an agent (--yes) asks nothing, takes suggestions, never turns telemetry on, and never asks for the key", async () => {
  const x = await runSetup({ args: ["--yes"], keyWorks: false });
  expect(x.asked).toEqual([]);
  expect(x.saved.subscriptions.agy).toMatchObject({ hardest_work: "standard", reserve: 0.1 });
  expect(x.shared).toEqual([]);
  expect(x.keys).toEqual([]);
  expect(x.r.skipped.join(" ")).toContain("Ask the user whether to share");
  // A person at a terminal whose decision model does not answer is asked which one to use, then for its key, first:
  // nothing routr advises works without it. Enter keeps the one set (TypeSafe's Jev), which needs a key.
  const person = await runSetup({ keyWorks: false, found: ["agy"], answers: ["", "", "", "", "", "", "", "n", ""] });
  expect(person.asked[0]).toMatch(/^Which decision model reads each brief\?/);
  expect(person.keys).toEqual([1]);
});

test("the decision model: --decision writes it, a key is the person's to set, and the menu changes it too", async () => {
  const config = { telemetry: false, sure_at: 0.8, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } };
  const env = { CLOUDFLARE_API_TOKEN: "", CLOUDFLARE_ACCOUNT_ID: "" };
  const cf = await runSetup({ config, found: ["agy"], args: ["--yes", "--decision", "cloudflare"], env });
  expect(cf.saved.decision).toEqual([{ provider: "cloudflare", model: null }]);        // the default model: follows routr's pin
  expect(cf.saved.sure_at).toBeUndefined();                                            // Jev's 0.8, written by an older setup, gives way to Clef's own
  expect(cf.r.did.join(" ")).toContain("decision TypeSafe · jev-1.16.0 → Cloudflare Workers AI · clef");
  expect(cf.keys).toEqual([]);                                                         // an agent's run never asks for a key
  const flash = await runSetup({ config: cf.saved, found: ["agy"], args: ["--yes", "--decision", "cloudflare:clef-flash"] });
  expect(flash.saved.decision).toEqual([{ provider: "cloudflare", model: "clef-flash" }]);
  expect((await runSetup({ config, found: ["agy"], args: ["--yes", "--decision", "cloudflare:gpt-5"] })).r.error).toContain("not one routr has measured on cloudflare (clef, clef-flash)");
  expect((await runSetup({ config, found: ["agy"], args: ["--yes", "--decision", "openrouter"] })).r.error).toContain("--decision takes <provider>[:<model>]");
  const forced = await runSetup({ config: flash.saved, found: ["agy"], args: ["--yes", "--force"] });
  expect(forced.saved.decision).toEqual([{ provider: "cloudflare", model: "clef-flash" }]); // --force keeps the person's choice
  const same = await runSetup({ config: { ...config, sure_at: 0.9 }, found: ["agy"], args: ["--yes", "--decision", "typesafe"] });
  expect(same.r.skipped).toContain("config " + same.r.config + " already covers every harness found: kept as it is"); // no change, nothing written
  // At a terminal: the menu's Decision model (4th, after the update channel) → Cloudflare Clef (2nd), then Save (7th); the
  // key is asked for because none is saved.
  const menu = await runSetup({ config, found: ["agy"], answers: ["4", "2", "1", "7"], env });
  expect(menu.asked[1]).toMatch(/^Which decision model reads each brief\?/);
  expect(menu.saved.decision).toEqual([{ provider: "cloudflare", model: null }]);
  expect(menu.keys).toEqual([1]);
  const saved = await runSetup({ config, found: ["agy"], answers: ["4", "2", "1", "7"], keysSaved: ["cloudflare"] });
  expect(saved.keys).toEqual([]);                                                      // a key already saved is not asked for again
  expect((await runSetup({ config, found: ["agy"], args: ["--yes", "--decision", "cloudflare"] })).r.skipped.join(" ")).toContain("the user runs routr key set cloudflare in their own terminal");
});

// The decision models setup offers on this machine, in its order: "<provider>:<model>".
const { PROVIDER_NAMES: PN, modelsHere: MH } = await import("../../src/advice/providers.ts");
const PROVIDER_ORDER = PN.flatMap((p) => MH(p).map((m) => `${p}:${m}`));

test("each decision-model finding stays fixed", async () => {
  const cf = { telemetry: false, decision: { provider: "cloudflare" }, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } };
  // The provider that failed, then another model on it: its key is asked once, not twice.
  const x = await runSetup({ config: cf, found: ["agy"], keyWorks: false, answers: ["3", "1", "7"] }); // Clef Flash; then Save on the menu
  expect(x.keys).toEqual([1]);
  expect(x.saved.decision).toEqual([{ provider: "cloudflare", model: "clef-flash" }]);
  // Leaving without saving after a key was typed says the settings were not changed, not that nothing was written.
  const savedKey = async () => ({ ok: true, file: "/k/env", works: true });
  const { setup } = await import("../../src/setup/setup.ts");
  const dir = scratch("stop"), path = join(dir, "config.json"); writeFileSync(path, JSON.stringify(cf));
  const queue = ["3", "1", "8"]; // Clef Flash; then Exit without saving (the menu has a pending change)
  const inspect = async () => ({ harnesses: { agy: { installed: true, signed_in: true, models: [] } }, config: { path, exists: true, subscriptions: ["agy"], off: [] }, skill: [{ where: "~/.agents/skills/routr", version: "0.0.0-dev" }, { name: "routr-orchestrate", where: "~/.agents/skills/routr-orchestrate", version: "0.0.0-dev" }], decision: [{ provider: "cloudflare", works: false }], next_steps: [] });
  const stop = await setup(["--config", path, "--json"], { inspect, question: async () => queue.shift() ?? "", interactive: true, env: {}, install: () => {}, share: () => {}, key: savedKey, hasKey: () => false, print: () => {} });
  expect(stop).toMatchObject({ ok: false, cancelled: true });
  expect(stop.error).toContain("your settings were not changed (saved the Cloudflare Workers AI key to /k/env and it works)");
  // "cloudflare:" is the provider's default model, never an empty one.
  expect((await runSetup({ config: cf, found: ["agy"], args: ["--yes", "--decision", "typesafe:"] })).saved.decision).toEqual([{ provider: "typesafe", model: null }]);
  // --force keeps a sure_at the person set; 0.8, an older setup's default, is dropped and said.
  expect((await runSetup({ config: { ...cf, sure_at: 0.9 }, found: ["agy"], args: ["--yes", "--force"] })).saved.sure_at).toBe(0.9);
  const dropped = await runSetup({ config: { ...cf, sure_at: 0.8 }, found: ["agy"], args: ["--yes", "--force"] });
  expect(dropped.saved.sure_at).toBeUndefined(); expect(dropped.r.did.join(" ")).toContain("dropped sure_at 0.8");
  // An agent choosing Ollama is told whether the model is pulled, from Ollama's own list.
  const server = Bun.serve({ port: 0, fetch: () => Response.json({ models: [{ name: "gemma4:26b", model: "gemma4:26b", digest: "x" }] }) });
  try {
    const local = await runSetup({ config: cf, found: ["agy"], args: ["--yes", "--decision", "ollama:clef-flash:9b-q8_0"], env: { OLLAMA_HOST: `127.0.0.1:${server.port}` } });
    // Off Apple Silicon this build is Ollama's default, written as null (follow the default); on a Mac it is named.
    const { decisionTarget } = await import("../../src/advice/providers.ts");
    expect(decisionTarget(local.saved, {})).toMatchObject({ provider: "ollama", model: "clef-flash:9b-q8_0" });
    expect(local.r.skipped.join(" ")).toContain("clef-flash:9b-q8_0 is not pulled yet: run ollama pull clef-flash:9b-q8_0 (a download of more than 10 GB: ask the user first)");
  } finally { server.stop(true); }
  // In a guided run, each local model chosen is checked, not only the first (from the verification pass).
  const server2 = Bun.serve({ port: 0, fetch: () => Response.json({ models: [{ name: "clef-flash:9b-q8_0", model: "clef-flash:9b-q8_0", digest: "x" }] }) });
  try {
    const said = [];
    const gguf = PROVIDER_ORDER.indexOf("ollama:clef-flash:9b-q8_0") + 1, other = PROVIDER_ORDER.indexOf("ollama:clef-flash:9b-mxfp8") + 1;
    if (other > 0) { // Apple Silicon offers both builds: pick the unpulled MLX one first, then the pulled GGUF one from the menu
      await runSetup({ config: cf, found: ["agy"], keyWorks: false, env: { OLLAMA_HOST: `127.0.0.1:${server2.port}` }, answers: [String(other), "1", "4", String(gguf), "1", "7"], print: (t) => said.push(t) });
      expect(said.join("\n")).toContain("clef-flash:9b-mxfp8 is not pulled yet");
      expect(said.join("\n")).toContain("clef-flash:9b-q8_0 is pulled and Ollama is running");
    }
  } finally { server2.stop(true); }
  // A model that is pulled into an Ollama too old to run it is not called ready (Windows, 0.40.0).
  const server3 = Bun.serve({ port: 0, fetch: (req) => new URL(req.url).pathname === "/api/version" ? Response.json({ version: "0.40.0" }) : Response.json({ models: [{ name: "clef-flash:9b-q8_0", model: "clef-flash:9b-q8_0", digest: "x" }] }) });
  try {
    const old = await runSetup({ config: cf, found: ["agy"], args: ["--yes", "--decision", "ollama:clef-flash:9b-q8_0"], env: { OLLAMA_HOST: `127.0.0.1:${server3.port}` } });
    expect(old.r.skipped.join(" ")).toContain("Ollama 0.40.0 is running; Clef needs 0.40.1 or later: update Ollama");
  } finally { server3.stop(true); }
  const down = await runSetup({ config: cf, found: ["agy"], args: ["--yes", "--decision", "ollama:clef-flash:9b-q8_0"], env: { OLLAMA_HOST: "127.0.0.1:9" } });
  expect(down.r.skipped.join(" ")).toContain("Ollama is not running at http://127.0.0.1:9");
});

test("doctor names the decision model, its provider, and the fix that provider needs", async () => {
  const { nextSteps, render: painted } = await import("../../src/setup/doctor.ts");
  // Doctor colours its marks when stdout is a terminal (bun test run by hand); the words are what is checked.
  const render = (x) => painted(x).replace(/\x1b\[[0-9;]*m/g, "");
  const r = (key) => ({ runtime: "routr 0.0.0-dev (from source)", from_source: true, herdr: { path: "/bin/herdr", skill: true }, skill: [], harnesses: {}, decision: [key],
    config: { path: "/c.json", exists: true, subscriptions: [], off: [], problems: [], notes: [] }, auto_update: { on: false, why_off: "running from source" }, next_steps: [] });
  expect(render(r({ provider: "typesafe", label: "TypeSafe", asked: "jev-1.16.0", model: "jev-1.16.0", works: true, ms: 271, measured: true }))).toContain("ok decision model TypeSafe: jev-1.16.0 answers (271 ms)");
  expect(render(r({ provider: "cloudflare", label: "Cloudflare Workers AI", asked: "clef", model: "clef", works: true, ms: 577, measured: true, unversioned: true }))).toContain("Cloudflare Workers AI does not version this name");
  expect(render(r({ provider: "openai", label: "OpenAI", asked: "gpt-6-luna", model: "gpt-6-luna", works: true, ms: 230, measured: true, unversioned: true }))).toContain("OpenAI does not version this name");
  expect(render(r({ provider: "typesafe", label: "TypeSafe", asked: "jev-preview", model: "jev-1.15.0", works: true, ms: 300, measured: false }))).toContain("jev-1.15.0, asked as jev-preview answers (300 ms) · not a model routr has measured");
  // Each provider's own fix, first among the next steps.
  expect(nextSteps(r({ provider: "cloudflare", works: false, found: false, error: "no token" }))[0]).toContain("Add your Cloudflare Workers AI key. Create an API token with Workers AI Read (Account > Workers AI > Read)");
  expect(nextSteps(r({ provider: "typesafe", works: false, found: true, error: "TypeSafe 401" }))[0]).toContain("The TypeSafe key was found but the test call failed (TypeSafe 401)");
  expect(nextSteps(r({ provider: "ollama", local: true, works: false, error: "Ollama (local) is not running at http://127.0.0.1:11434" }))[0]).toBe("Make the local decision model answer: Ollama (local) is not running at http://127.0.0.1:11434");
  const stale = nextSteps(r({ provider: "ollama", local: true, works: true, note: "clef-flash:9b-mxfp8 here is build 0123456789ab, not bc72638064ee, the one routr measured" }));
  expect(stale[0]).toContain("not bc72638064ee, the one routr measured");                       // a build other than the one measured is said
});

test("the settings are worded once: setup, help, doctor and docs/ranking.md say the same", () => {
  // Every level's meaning, and the reserve's rule and "none", appear word for word in the user docs.
  const doc = readFileSync(new URL("../../docs/ranking.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  for (const m of Object.values(LEVEL_MEANING)) expect(doc).toContain(m);
  expect(doc).toContain(RESERVE.none);
  // The help shows the same definitions the questions use.
  const help = formatCommandHelp(COMMANDS.setup);
  expect(help).toContain(HARDEST.flag);
  expect(help).toContain(RESERVE.flag);
  // A missing reserve and 0% mean the same thing, and doctor's note names the command that sets it.
  const dir = scratch("words"), f = join(dir, "c.json");
  writeFileSync(f, JSON.stringify({ subscriptions: { claude: { hardest_work: "strong" } } }));
  const { config, notes } = loadConfig(f);
  expect(config.subscriptions.claude.reserve).toBe(0);
  expect(notes).toEqual([`${RESERVE.unset("claude")}. ${RESERVE.choose("claude")}`]);
  writeFileSync(f, JSON.stringify({ subscriptions: { claude: { hardest_work: "strong", reserve: 0 } } }));
  expect(loadConfig(f).notes).toEqual([]); // 0% is a choice, not a problem
});

test("routr uninstall keeps the user's data unless purged, removes only routr's skills (a developer's link stays), and removes only its own statusline", async () => {
  const { uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { installSkill } = await import("../../src/setup/skill-install.ts");
  const home = scratch("un");
  const checkout = join(home, "checkout"); mkdirSync(checkout); writeFileSync(join(checkout, "SKILL.md"), "mine");
  for (const d of [".config/routr", ".local/share/routr", ".cache/routr", ".claude", ".kiro"]) mkdirSync(join(home, d), { recursive: true });
  installSkill({ home });
  writeFileSync(join(home, ".config/routr/config.json"), "{}");
  const linked = process.platform !== "win32";
  // Claude's settings kept in a dotfiles folder and linked: the link is the person's, and stays one.
  const settingsAt = linked ? join(checkout, "claude-settings.json") : join(home, ".claude/settings.json");
  writeFileSync(settingsAt, JSON.stringify({ model: "opus", statusLine: { type: "command", command: "/x/routr statusline" } }));
  if (linked) (await import("node:fs")).symlinkSync(settingsAt, join(home, ".claude/settings.json"));
  // A developer's own link into their checkout, where routr's link was: not routr's, so it stays.
  if (linked) { rmSync(join(home, ".claude/skills/routr"), { recursive: true, force: true }); (await import("node:fs")).symlinkSync(checkout, join(home, ".claude/skills/routr"), "dir"); }
  expect(uninstallPlan({ home }).keep.length).toBe(2);
  expect(uninstallPlan({ home, purge: true }).keep.length).toBe(0);
  const env = cliEnv(home);
  expect(Bun.spawnSync([process.execPath, SCRIPT, "uninstall"], { env, stdin: Buffer.from("") }).exitCode).toBe(1); // no terminal and no --yes: refuses
  expect(Bun.spawnSync([process.execPath, SCRIPT, "uninstall", "--dry-run"], { env }).exitCode).toBe(0);
  expect(existsSync(join(home, ".cache/routr"))).toBe(true);
  expect(Bun.spawnSync([process.execPath, SCRIPT, "uninstall", "--yes"], { env }).exitCode).toBe(0);
  expect(existsSync(join(home, ".agents/skills/routr"))).toBe(false);
  expect(existsSync(join(home, ".kiro/skills/routr"))).toBe(false);
  expect(existsSync(join(home, ".cache/routr"))).toBe(false);
  expect(existsSync(join(home, ".local/state/routr"))).toBe(false); // made for the uninstall lock, and removed with it
  expect(existsSync(join(home, ".config/routr/config.json"))).toBe(true);
  expect(existsSync(join(home, ".kiro/skills/routr-orchestrate")) || existsSync(join(home, ".agents/skills/routr-orchestrate"))).toBe(false);
  if (linked) expect(readFileSync(join(home, ".claude/skills/routr/SKILL.md"), "utf8")).toBe("mine"); // the developer's link and its target stay
  expect(JSON.parse(readFileSync(join(home, ".claude/settings.json"), "utf8"))).toEqual({ model: "opus" });
  if (linked) { expect(lstatSync(join(home, ".claude/settings.json")).isSymbolicLink()).toBe(true); expect(JSON.parse(readFileSync(settingsAt, "utf8"))).toEqual({ model: "opus" }); }
  expect(Bun.spawnSync([process.execPath, SCRIPT, "uninstall", "--yes", "--purge"], { env }).exitCode).toBe(0);
  expect(existsSync(join(home, ".config/routr"))).toBe(false);
  // Someone else's statusline is not ours to remove.
  writeFileSync(join(home, ".claude/settings.json"), JSON.stringify({ statusLine: { command: "~/mine.sh" } }));
  expect(uninstallPlan({ home }).statusline).toBe(false);
});

test("routr uninstall stops while a headless worker is here, and --purge while a worktree a headless launch made is: it never deletes them unchecked", async () => {
  const { uninstallPlan, leftovers } = await import("../../src/setup/uninstall.ts");
  const home = scratch("un-headless"), env = cliEnv(home);
  for (const d of [".config/routr", ".cache/routr", ".local/state/routr/s", ".local/state/routr/workers/rev1"]) mkdirSync(join(home, d), { recursive: true });
  writeFileSync(join(home, ".local/state/routr/workers/rev1/worker.json"), JSON.stringify({ format: 1, name: "rev1", kind: "claude", model: "m", cwd: home }));
  writeFileSync(join(home, ".local/state/routr/workers/rev1.lock"), "");
  const tree = join(home, ".local/share/routr/worktrees/repo-1a2b3c4d/fix-a");
  mkdirSync(tree, { recursive: true }); writeFileSync(join(tree, "work.txt"), "uncommitted");
  writeFileSync(join(home, ".local/share/routr/ledger.jsonl"), "");
  const run = (...a) => Bun.spawnSync([process.execPath, SCRIPT, ...a], { env });
  const json = (...a) => JSON.parse(run("uninstall", ...a, "--json").stdout.toString());
  // A worker's run folder stops every mode, the dry run included, and nothing is removed.
  expect(uninstallPlan({ home }).blocked).toContain("routr cleanup --worker <name>");
  for (const a of [["--yes"], ["--yes", "--purge"], ["--dry-run"]]) {
    const out = json(...a);
    expect(out.ok).toBe(false); expect(out.error).toContain("rev1");
  }
  expect(existsSync(join(home, ".cache/routr"))).toBe(true);
  // The command it names finishes the worker (once its lock is free: the fixture's has no pid, so it reads as held).
  rmSync(join(home, ".local/state/routr/workers/rev1.lock"));
  expect(run("cleanup", "--worker", "rev1").exitCode).toBe(0);
  expect(existsSync(join(home, ".local/state/routr/workers/rev1"))).toBe(false);
  // A run folder launch never finished writing is named by its path, to look at: cleanup --worker would refuse it.
  mkdirSync(join(home, ".local/state/routr/workers/half"));
  expect(json("--yes").error).toContain(join(home, ".local/state/routr/workers/half"));
  rmSync(join(home, ".local/state/routr/workers/half"), { recursive: true });
  // A folder it cannot read is not taken for an empty one.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    chmodSync(join(home, ".local/state/routr/workers"), 0o000);
    expect(leftovers(home).unreadable).toEqual([join(home, ".local/state/routr/workers")]);
    expect(json("--yes").error).toContain("could not read");
    chmodSync(join(home, ".local/state/routr/workers"), 0o700);
  }
  // With the worker finished, --purge still stops on the worktree, and names it with the cleanup that checks it.
  const purged = json("--yes", "--purge");
  expect(purged.ok).toBe(false); expect(purged.error).toContain(tree); expect(purged.error).toContain("routr cleanup --cwd <path> --path <path>");
  expect(readFileSync(join(tree, "work.txt"), "utf8")).toBe("uncommitted");
  // Another layout (a worktree straight under worktrees/) is reported too, never trusted; empty folders are not.
  const flat = join(home, ".local/share/routr/worktrees/fix-b");
  mkdirSync(flat); writeFileSync(join(flat, ".git"), "gitdir: elsewhere");
  mkdirSync(join(home, ".local/share/routr/worktrees/repo-9/gone/empty"), { recursive: true });
  expect(leftovers(home).worktrees).toEqual([flat, tree]);
  rmSync(flat, { recursive: true });
  // A plain uninstall keeps ~/.local/share/routr, the worktree in it, and says so; routr's own state goes.
  expect(uninstallPlan({ home }).keep.find((x) => x.path === join(home, ".local/share/routr")).what).toContain("worktrees");
  expect(run("uninstall", "--yes", "--json").exitCode).toBe(0);
  expect(readFileSync(join(tree, "work.txt"), "utf8")).toBe("uncommitted");
  expect(existsSync(join(home, ".local/state/routr"))).toBe(false);
  expect(existsSync(join(home, ".cache/routr"))).toBe(false);
  // Once the worktree is finished too, --purge removes the rest.
  rmSync(tree, { recursive: true });
  expect(run("uninstall", "--yes", "--purge").exitCode).toBe(0);
  expect(existsSync(join(home, ".local/share/routr"))).toBe(false);
}, 30000);

test("a headless launch that reserves its run folder while uninstall holds its lock backs out, so neither misses the other", async () => {
  const { OWNER, ownedBy, reserve } = await import("../../src/workers/worker-start.ts");
  const { runDir } = await import("../../src/workers/worker-record.ts");
  const { UNINSTALL_LOCK } = await import("../../src/platform/state-files.ts");
  const { removeState } = await import("../../src/setup/uninstall.ts");
  const home = scratch("un-lock"), saved = [process.env.HOME, process.env.USERPROFILE];
  process.env.HOME = process.env.USERPROFILE = home;
  const theirs = (n) => { mkdirSync(runDir(n)); writeFileSync(join(runDir(n), OWNER), "theirs"); writeFileSync(join(runDir(n), "worker.json"), "theirs"); };
  try {
    mkdirSync(join(home, ".local/state/routr"), { recursive: true });
    writeFileSync(UNINSTALL_LOCK(), String(process.pid)); // held by a live process
    expect(() => reserve("w1")).toThrow("being uninstalled"); // backs out, removing nothing: uninstall's sweep does
    rmSync(runDir("w1"), { recursive: true });
    writeFileSync(UNINSTALL_LOCK(), "999999999"); // its uninstall is gone: stale, and launches go on
    const r = reserve("w1");
    expect(r.dir).toBe(runDir("w1")); expect(ownedBy(r.dir, r.token)).toBe(true);
    rmSync(runDir("w1"), { recursive: true });
    // While uninstall clears its state folder, the lock is the last thing in it: a launch at that moment backs out, and
    // the reservation it leaves keeps uninstall's folder, which says so; the lock is released only then.
    writeFileSync(UNINSTALL_LOCK(), String(process.pid));
    mkdirSync(join(home, ".local/state/routr/s"), { recursive: true });
    let backedOut = false;
    const cleared = removeState(home, UNINSTALL_LOCK(), { between: () => { try { reserve("w2"); } catch (e) { backedOut = /being uninstalled/.test(e.message); } } });
    expect(backedOut).toBe(true);
    expect(cleared.failed).toEqual([]); expect(cleared.notOurs.map((x) => x.path)).toEqual([join(home, ".local/state/routr")]);
    expect(existsSync(UNINSTALL_LOCK())).toBe(false);
    rmSync(join(home, ".local/state/routr"), { recursive: true });
    // Uninstall removed this reservation's folder and another launch of that name made its own: before this one took
    // ownership, after it while uninstall still held its lock (its backout touches nothing), or after it and the lock.
    mkdirSync(join(home, ".local/state/routr"), { recursive: true });
    writeFileSync(UNINSTALL_LOCK(), "999999999");
    expect(() => reserve("w3", { beforeOwn: () => { rmSync(runDir("w3"), { recursive: true }); theirs("w3"); } })).toThrow(/EEXIST|exists/);
    expect(readFileSync(join(runDir("w3"), "worker.json"), "utf8")).toBe("theirs");
    writeFileSync(UNINSTALL_LOCK(), String(process.pid));
    expect(() => reserve("w4", { beforeBackout: () => { rmSync(runDir("w4"), { recursive: true }); theirs("w4"); } })).toThrow("being uninstalled");
    expect(readFileSync(join(runDir("w4"), "worker.json"), "utf8")).toBe("theirs");
    expect(ownedBy(runDir("w4"), "theirs")).toBe(true);
    writeFileSync(UNINSTALL_LOCK(), String(process.pid));
    const late = () => { rmSync(runDir("w6"), { recursive: true }); theirs("w6"); rmSync(UNINSTALL_LOCK()); };
    expect(() => reserve("w6", { beforeBackout: late })).toThrow("being uninstalled");
    expect(ownedBy(runDir("w6"), "theirs")).toBe(true);
    // Found no lock, it checks its token once more: a folder replaced before that is refused as taken.
    const done = () => { rmSync(runDir("w7"), { recursive: true }); theirs("w7"); };
    expect(() => reserve("w7", { beforeOwn: () => {}, afterOwn: done })).toThrow("a worker named w7 exists");
    expect(readFileSync(join(runDir("w7"), "worker.json"), "utf8")).toBe("theirs");
    // A folder removed before this reservation could own it is said plainly.
    writeFileSync(UNINSTALL_LOCK(), "999999999");
    expect(() => reserve("w5", { beforeOwn: () => rmSync(runDir("w5"), { recursive: true }) })).toThrow("removed while launch was making it");
    // An uninstall lock left by one that is gone is not taken over: uninstall says which file to remove.
    for (const n of ["w3", "w4", "w6", "w7"]) rmSync(runDir(n), { recursive: true });
    const left = Bun.spawnSync([process.execPath, SCRIPT, "uninstall", "--yes", "--json"], { env: cliEnv(home) });
    expect(JSON.parse(left.stdout.toString()).error).toContain("remove that file");
    rmSync(UNINSTALL_LOCK());
    // A linked state folder is unlinked, never walked: what it points at stays.
    if (process.platform !== "win32") {
      const elsewhere = join(home, "elsewhere"); mkdirSync(elsewhere); writeFileSync(join(elsewhere, "important.txt"), "keep");
      rmSync(join(home, ".local/state/routr"), { recursive: true });
      (await import("node:fs")).symlinkSync(elsewhere, join(home, ".local/state/routr"), "dir");
      const linked = removeState(home, join(home, ".local/state/routr", "uninstalling"));
      expect(linked.failed).toEqual([]);
      expect(readFileSync(join(elsewhere, "important.txt"), "utf8")).toBe("keep");
      expect(existsSync(join(home, ".local/state/routr"))).toBe(false);
    }
  } finally { [process.env.HOME, process.env.USERPROFILE] = saved; }
});

// ---- Setup regression cases (2026-09-21) ----

test("only routr's own statusline counts as ours", async () => {
  const { isOurStatusline } = await import("../../src/views/statusline.ts");
  for (const c of ["/home/u/.local/bin/routr statusline", '"C:\\Users\\u\\.local\\bin\\routr.exe" statusline', "routr statusline", "~/.claude/claude-statusline-usage.sh"]) expect(isOurStatusline(c)).toBe(true);
  for (const c of ["myroutr statusline", "~/mine.sh", "routr-statusline-fork", "", undefined]) expect(isOurStatusline(c)).toBe(false);
});

test("every setting can be changed by flag, so an agent can do it for the user: effort, on and off, and a look first", async () => {
  const base = { telemetry: false, subscriptions: { codex: { hardest_work: "strong", reserve: 0.2, default_model: "gpt-5.5", default_effort: "medium" }, agy: { hardest_work: "standard", reserve: 0.1 } } };
  const efforts = async (n, model) => (n === "codex" ? (model === "gpt-5.5" ? ["low", "medium", "high", "xhigh"] : ["low", "medium", "high", "xhigh", "max"]) : null);
  const run = (args, config = base) => runSetup({ config, args: ["--yes", ...args], found: ["codex", "agy"], efforts });
  // --show: the settings as routr reads them; nothing asked of any harness, nothing written.
  const shown = await run(["--show"]);
  expect(shown.r).toMatchObject({ ok: true, exists: true, subscriptions: { codex: { enabled: true, default_effort: "medium", reserve: 0.2 } } });
  // Effort, checked against the levels the harness takes for the model it will run.
  expect((await run(["--effort", "codex=high"])).saved.subscriptions.codex.default_effort).toBe("high");
  expect((await run(["--effort", "codex=max"])).r).toMatchObject({ ok: false, error: "--effort codex=max: Codex takes low, medium, high, xhigh for gpt-5.5" });
  expect((await run(["--model", "codex=gpt-5.6-terra", "--effort", "codex=max"])).saved.subscriptions.codex).toMatchObject({ default_model: "gpt-5.6-terra", default_effort: "max" });
  expect((await run(["--effort", "agy=low"])).r.error).toContain("agy encodes effort in --model");
  // Off keeps every setting; on brings it back as it was.
  const off = await run(["--disable", "agy"]);
  expect(off.saved.subscriptions.agy).toEqual({ hardest_work: "standard", reserve: 0.1, enabled: false });
  expect((await run(["--enable", "agy"], off.saved)).saved.subscriptions.agy).toEqual({ hardest_work: "standard", reserve: 0.1, enabled: true });
  expect((await run(["--disable", "kiro"])).r.error).toBe("--disable kiro: kiro is not set up in routr, so there is nothing to turn off");
  expect((await run(["--enable", "nope"])).r.error).toContain("--enable takes a subscription name");
});

test("setup, guided: asks nothing about Claude's statusline and never writes Claude Code's settings", async () => {
  const settings = join(process.env.HOME, ".claude/settings.json");
  rmSync(settings, { force: true });
  // Claude only: choose, model (leave), hardest, reserve, use; then telemetry, Save. No statusline question.
  const x = await runSetup({ found: ["claude"], answers: ["", "", "", "", "", "n", ""] });
  expect(x.r.ok).toBe(true); expect(x.left).toBe(0);
  expect(x.asked.some((a) => /statusline/i.test(a))).toBe(false);
  expect(existsSync(settings)).toBe(false);
  expect([...x.r.did, ...x.r.skipped].join(" ")).not.toMatch(/statusline/i);
});

test("setup, run again: Esc at the menu with changes not saved offers the same way out, so nothing is lost by accident", async () => {
  const config = { telemetry: false, subscriptions: { agy: { hardest_work: "strong", reserve: 0.3 } } };
  const x = await runSetup({ config, found: ["agy"], answers: ["", "", "2", "1", "b", "b", "b", ""] }); // agy → hardest → basic, Esc up to the menu and once more, Save and exit
  expect(q(x.asked, "Save your changes?")).toBe(1);
  expect(x.saved.subscriptions.agy.hardest_work).toBe("basic");
});

test("an agent changing a setting through the real CLI: --show prints the settings, a flag changes one, --show sees it", () => {
  const home = scratch("agent"), env = cliEnv(home, { PATH: home }); // no harness to find: only flags on an existing config
  const file = join(home, ".config/routr/config.json");
  mkdirSync(dirname(file), { recursive: true });
  const by_level = { standard: { model: "configured-choice", effort: "high" } };
  writeFileSync(file, JSON.stringify({ telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "cursor-grok-4.6-high", by_level } } }));
  const show = () => { const r = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--show"], { env }); expect(r.exitCode).toBe(0); return JSON.parse(r.stdout.toString()); };
  expect(show().subscriptions.grok).toEqual({ enabled: true, hardest_work: "standard", reserve: 0.1, default_model: "cursor-grok-4.6-high", default_effort: null, by_level, billing: null, use: null, share: null });
  expect(Bun.spawnSync([process.execPath, SCRIPT, "setup", "--show", "--standard", "grok=off"], { env }).exitCode).toBe(1);
  const set = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--hardest", "grok=strong", "--reserve", "grok=20%"], { env });
  expect(set.exitCode).toBe(0);
  expect(set.stdout.toString()).toContain('grok.hardest_work "standard" → "strong"');
  expect(show().subscriptions.grok).toMatchObject({ hardest_work: "strong", reserve: 0.2 });
  expect(Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--disable", "grok"], { env }).exitCode).toBe(0);
  expect(show().subscriptions.grok.enabled).toBe(false);
});

test("setup, run again: a subscription's settings are a list you come back to after each change, never 'All of these'", async () => {
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "m" } } };
  // Grok Build → Hardest work → strong → (back on Grok Build's list) Reserve → 20% → Back → Back → Save and exit.
  const x = await runSetup({ config, found: ["grok"], answers: ["", "", "3", "3", "4", "3", "7", "2", "7"] });
  const lists = x.asked.filter((a) => a.startsWith("Grok Build: which setting?"));
  expect(lists).toHaveLength(3); // before the first change, after it, and after the second
  expect(lists[1]).toContain("Hardest work (strong)"); // the new value, shown on the list you come back to
  expect(lists.join("\n")).not.toContain("All of these");
  expect(lists[0]).toContain("6. Models by work level (none)");
  expect(lists[0]).toContain("7. Back");
  expect(x.saved.subscriptions.grok).toMatchObject({ hardest_work: "strong", reserve: 0.2 });
});

test("setup, run again: a harness that lists no effort levels is asked for one in words, and an empty answer keeps none", async () => {
  const config = { telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "m" } } };
  // Grok Build → Everyday effort (2nd) → two words (asked again) → xhigh → Back → Back → Save and exit.
  const x = await runSetup({ config, found: ["grok"], answers: ["", "", "2", "x high", "XHigh", "7", "2", "7"] });
  expect(x.asked.filter((a) => a.startsWith("Grok Build: everyday effort"))).toHaveLength(2);
  expect(x.saved.subscriptions.grok).toEqual({ hardest_work: "standard", reserve: 0.1, default_model: "m", default_effort: "xhigh" });
  expect(x.r.did.join(" ")).toContain("grok.default_effort");
  // Enter on the question with none set: none is set.
  const kept = await runSetup({ config, found: ["grok"], answers: ["", "", "2", "", "7", "2", "7"] });
  expect(kept.asked.filter((a) => a.startsWith("Grok Build: everyday effort"))).toHaveLength(1);
  expect((kept.saved ?? config).subscriptions.grok).toEqual(config.subscriptions.grok);
  expect(kept.r.did.join(" ")).not.toContain("default_effort");
});

test("each finding stays fixed", async () => {
  // --disable on a first run: the harness found now is added, turned off ("set up, but keep agy off").
  const first = await runSetup({ args: ["--yes", "--disable", "agy"] });
  expect(first.saved.subscriptions.agy.enabled).toBe(false);
  expect(first.saved.subscriptions.grok.enabled ?? true).toBe(true);
  // --show only reads: with a change beside it, nothing is done and it says so.
  expect((await runSetup({ args: ["--show", "--disable", "agy"] })).r).toMatchObject({ ok: false, error: expect.stringContaining("--show only reads") });
  // A new model that does not take the effort set: reset to one it takes, and said.
  const efforts = async (n, m) => (m === "m2" ? ["low", "medium"] : ["low", "medium", "high", "xhigh"]);
  const cfg = { telemetry: false, subscriptions: { codex: { hardest_work: "strong", reserve: 0.2, default_model: "m1", default_effort: "xhigh" } } };
  const moved = await runSetup({ config: cfg, found: ["codex"], efforts, args: ["--yes", "--model", "codex=m2"] });
  expect(moved.saved.subscriptions.codex).toMatchObject({ default_model: "m2", default_effort: "medium" });
  expect(moved.r.did.join(" ")).toContain("m2 does not take xhigh");
  // --force rewrites from the suggestions but keeps what the person chose: off stays off, and automatic updates.
  const forced = await runSetup({ config: { auto_update: false, telemetry: true, subscriptions: { agy: { enabled: false, hardest_work: "basic", reserve: 0 } } }, found: ["agy"], args: ["--yes", "--force"] });
  expect(forced.saved).toMatchObject({ auto_update: false, telemetry: true, subscriptions: { agy: { enabled: false } } });
  // Leaving the screen with nothing changed still installs a skill that is missing (it is not a setting).
  const kept = await runSetup({ config: { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } }, found: ["agy"], skill: [], answers: ["7"] });
  expect(kept.installs).toEqual([1]);
  expect(kept.r.skipped).toContain("nothing changed");
  // An existing subscription with no effort set is not given one behind the person's back.
  const plain = await runSetup({ config: { telemetry: false, subscriptions: { codex: { hardest_work: "strong", reserve: 0.2 } } }, found: ["codex"], answers: ["7"] });
  expect(plain.asked[0]).toContain("Exit"); // nothing pending: no "Save and exit (1 change)"
  expect(plain.saved.subscriptions.codex.default_effort).toBeUndefined();
});

test("setup, guided: a metered seat can be normal use with unknown budget", async () => {
  const x = await runSetup({ found: ["codex"], usage: { codex: "metered" }, answers: ["", "", "", "", "2", "n", ""] });
  expect(x.asked.some((a) => a.startsWith("Codex: how may routr use this account?"))).toBe(true);
  expect(x.saved.subscriptions.codex.use).toBe("normal");
  expect(x.r.skipped.join(" ")).not.toContain("Ask the user"); // a person's wording, not an agent's
});

test("account-use flags handle unknown billing and legacy settings without changing other preferences", async () => {
  const { parseUse } = await import("../../src/setup/setup.ts");
  expect(parseUse(["--use", "claude=normal", "--use", "codex=fallback", "--use", "agy=first"])).toEqual({ claude: "normal", codex: "fallback", agy: "first" });
  for (const value of ["claude=normal=extra", "claude=free", "nope=normal", "claude"]) expect(() => parseUse(["--use", value])).toThrow("--use takes");
  const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0.2, billing: "metered" }, codex: { hardest_work: "strong", reserve: 0.1, use: "fallback" } } };
  const x = await runSetup({ config, found: ["claude", "codex"], usage: { claude: "unknown", codex: "metered" }, args: ["--yes", "--use", "claude=normal"] });
  expect(x.asked).toEqual([]);
  expect(x.saved.subscriptions.claude).toEqual({ ...config.subscriptions.claude, use: "normal" });
  expect(x.saved.subscriptions.codex).toEqual(config.subscriptions.codex);
  const show = await runSetup({ config, args: ["--show", "--use", "claude=normal"] });
  expect(show.r.ok).toBe(false); expect(show.saved).toEqual(config);
  const signedOut = await runSetup({ config, found: ["codex"], signedOut: ["claude"], args: ["--yes", "--use", "claude=normal"] });
  expect(signedOut.saved.subscriptions.claude.use).toBe("normal");
  const forced = await runSetup({ config: x.saved, found: ["claude", "codex"], usage: { claude: "unknown", codex: "metered" }, args: ["--yes", "--force"] });
  expect(forced.saved.subscriptions.claude).toMatchObject({ billing: "metered", use: "normal" });
  expect(forced.saved.subscriptions.codex.use).toBe("fallback");

});

test("--share sets a launch weight, off removes it, --force keeps it, and --show refuses it", async () => {
  const { parseLaunchShare } = await import("../../src/setup/setup.ts");
  expect(parseLaunchShare(["--share", "claude=3", "--share", "codex=off"])).toEqual({ claude: 3, codex: "off" });
  for (const value of ["claude=0", "claude=100", "claude=2.5", "claude=-1", "claude=three", "claude", "nope=3"]) expect(() => parseLaunchShare(["--share", value])).toThrow("--share takes <subscription>=<1-99>|off");
  const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0, use: "normal" }, codex: { hardest_work: "strong", reserve: 0, use: "normal", share: 2 } } };
  const set = await runSetup({ config, found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, args: ["--yes", "--share", "claude=3", "--share", "codex=off"] });
  expect(set.r.ok).toBe(true);
  expect(set.saved.subscriptions.claude).toEqual({ ...config.subscriptions.claude, share: 3 });
  expect(set.saved.subscriptions.codex).not.toHaveProperty("share");
  expect(set.r.did.join("; ")).toContain("changed claude.share set to 3, codex.share 2 → null");
  // off on an account with no share changes nothing.
  const quiet = await runSetup({ config: set.saved, found: ["claude", "codex"], args: ["--yes", "--share", "codex=off"] });
  expect(quiet.saved).toEqual(set.saved);
  const forced = await runSetup({ config: set.saved, found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, args: ["--yes", "--force"] });
  expect(forced.saved.subscriptions.claude.share).toBe(3);
  const show = await runSetup({ config, args: ["--show", "--share", "claude=3"] });
  expect(show.r.ok).toBe(false); expect(show.saved).toEqual(config);
  const unknown = await runSetup({ config, found: ["claude", "codex"], args: ["--yes", "--share", "kiro=3"] });
  expect(unknown.r.ok).toBe(false); expect(unknown.r.error).toContain("--share kiro=…");
});

test("guided setup offers normal use for unknown billing and fallback for an included account", async () => {
  const unknown = await runSetup({ found: ["claude"], usage: { claude: "unknown" }, answers: ["", "", "", "", "2", "n", ""] });
  expect(unknown.saved.subscriptions.claude.use).toBe("normal");
  const included = await runSetup({ found: ["grok"], answers: ["", "", "", "", "", "3", "n", ""] });
  expect(included.saved.subscriptions.grok.use).toBe("fallback");
});

test("guided account-use selection pins the inferred default on existing accounts", async () => {
  const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0.2 } } };
  for (const [usage, answer, use] of [["unknown", "1", "first"], ["unknown", "2", "normal"], ["metered", "3", "fallback"]]) {
    // Change one -> Claude -> Account use (fifth field) -> explicit selection -> back twice -> Save.
    const x = await runSetup({ config, found: ["claude"], usage: { claude: usage }, answers: ["", "", "5", answer, "b", "b", "7"] });
    expect(x.saved.subscriptions.claude.use).toBe(use);
    expect(x.saved.subscriptions.claude.use ?? "normal").toBe(use);
    expect(x.r.did.join(" ")).toContain("claude.use set to");
  }
  const untouched = await runSetup({ config, found: ["claude"], answers: ["7"] });
  expect(untouched.saved).toEqual(config);
});

test("guided setup asks for a launch share only for a metered account that takes turns with another of the same use", async () => {
  const config = { telemetry: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0, use: "normal" }, codex: { hardest_work: "strong", reserve: 0, use: "normal" } } };
  // Change one -> Claude -> Launch share (sixth field) -> 3 (the fourth option, after "no share", 1 and 2) -> back twice -> Save.
  const x = await runSetup({ config, found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, answers: ["", "", "6", "4", "b", "b", "7"] });
  expect(x.asked.some((a) => a.startsWith("Claude Code: launch share"))).toBe(true);
  expect(x.saved.subscriptions.claude.share).toBe(3);
  expect(x.r.did.join(" ")).toContain("claude.share set to 3");
  const limitedPair = await runSetup({ config, found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, answers: ["", "", "6", "4", "b", "b", "7"] });
  expect(limitedPair.saved.subscriptions.claude.share).toBe(3);
  // "no share" removes it again.
  const off = await runSetup({ config: x.saved, found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, answers: ["", "", "6", "1", "b", "b", "7"] });
  expect(off.saved.subscriptions.claude).not.toHaveProperty("share");
  // First run: both metered accounts start normal and confirm it in the walk; the share is asked after it.
  const first = await runSetup({ found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, answers: ["", "", "", "", "2", "", "", "", "2", "4", "", "n", ""] });
  expect(first.asked.filter((a) => a.includes(": launch share")).length).toBe(2);
  expect(first.saved.subscriptions.claude).toMatchObject({ use: "normal", share: 3 });
  expect(first.saved.subscriptions.codex).not.toHaveProperty("share");
  // Walk through everything (the fifth entry), turning Claude to fallback: no share question is left queued for it, or for Codex alone.
  const walked = await runSetup({ config, found: ["claude", "codex"], usage: { claude: "metered", codex: "metered" }, answers: ["5", "", "", "", "", "3", "", "", "", "", "n", ""] });
  expect(walked.saved.subscriptions.claude.use).toBe("fallback");
  expect(walked.asked.join("\n")).not.toContain(": launch share");
  // billing says metered, but windows arrived: the ranking reads included, so the share would do nothing and is not offered.
  const windows = await runSetup({ config: { ...config, subscriptions: { ...config.subscriptions, claude: { ...config.subscriptions.claude, billing: "metered" } } }, found: ["claude", "codex"], usage: { claude: "included", codex: "metered" }, answers: ["", "", "b", "b", "7"] });
  expect(windows.asked.join("\n")).not.toContain("Launch share");
  // Asked wherever the ranking gives it turns: beside a subscription of another harness, and among fallback accounts. Not
  // when no other account has its use.
  const both = (use) => Object.fromEntries(["claude", "codex"].map((n) => [n, { ...config.subscriptions[n], use }])), apart = { ...config.subscriptions, codex: { ...config.subscriptions.codex, use: "fallback" } };
  for (const [usage, subs, offered] of [[{ claude: "metered", codex: "included" }, config.subscriptions, true], [{ claude: "metered", codex: "metered" }, both("fallback"), true], [{ claude: "metered", codex: "metered" }, apart, false], [{ claude: "metered", codex: "included" }, apart, false]]) {
    const y = await runSetup({ config: { ...config, subscriptions: subs }, found: ["claude", "codex"], usage, answers: ["", "", "b", "b", "7"] });
    expect([usage, y.asked.join("\n").includes("Launch share")]).toEqual([usage, offered]);
  }
  // An account that is signed out takes no work, so none takes turns with it.
  const out = await runSetup({ config, found: ["claude"], signedOut: ["codex"], usage: { claude: "metered" }, answers: ["", "", "b", "b", "7"] });
  expect(out.asked.some((a) => a.includes("Account use"))).toBe(true); expect(out.asked.join("\n")).not.toContain("Launch share");
});

test("setup --yes never writes Claude Code's settings, and --no-statusline is still accepted and does nothing", async () => {
  const settings = join(process.env.HOME, ".claude/settings.json");
  rmSync(settings, { force: true });
  for (const args of [["--yes"], ["--yes", "--no-statusline"]]) {
    const x = await runSetup({ found: ["claude"], args });
    expect(x.r.ok).toBe(true); expect(x.saved.subscriptions.claude).toBeDefined();
    expect(existsSync(settings)).toBe(false);
  }
  // A settings file the user has is left exactly as it was, statusline or none.
  const mine = JSON.stringify({ model: "opus" });
  mkdirSync(dirname(settings), { recursive: true }); writeFileSync(settings, mine);
  await runSetup({ found: ["claude"], args: ["--yes", "--force"] });
  expect(readFileSync(settings, "utf8")).toBe(mine); expect(existsSync(`${settings}.bak-before-routr`)).toBe(false);
});

test("from the verification pass: a model change on the screen shows the effort reset before saving, and --show refuses --force", async () => {
  const efforts = async (n, m) => (m === "m2" ? ["low", "medium"] : ["low", "medium", "high", "xhigh"]);
  const config = { telemetry: false, subscriptions: { codex: { hardest_work: "strong", reserve: 0.2, default_model: "m1", default_effort: "xhigh" } } };
  // Codex → Everyday model → m2 (listed 3rd after "leave it" and m1), Back, Back, Save and exit (7th).
  const said = [];
  const x = await runSetup({ config, found: ["codex"], models: { codex: ["m1", "m2"] }, efforts, answers: ["", "", "", "3", "b", "b", "7"], print: (t) => said.push(t) });
  expect(x.saved.subscriptions.codex).toMatchObject({ default_model: "m2", default_effort: "medium" });
  expect(x.asked.find((a) => a.startsWith("What would you like to do?") && a.includes("Save and exit"))).toContain("Save and exit (2 changes)");
  expect((await runSetup({ args: ["--show", "--force"] })).r.error).toContain("--show only reads");
});

test("doctor's text says each harness's state in words: signed in, signed out, turned off, off PATH, missing", async () => {
  const { render } = await import("../../src/setup/doctor.ts");
  const many = Array.from({ length: 30 }, (_, i) => `m${i}`);
  const r = {
    runtime: "routr 0.0.0-dev (from source)", from_source: true, herdr: { path: "/bin/herdr", inside_session: true, skill: true }, skill: [{ where: "~/.agents/skills/routr", version: "0.0.0-dev" }],
    harnesses: {
      claude: { command: "claude", installed: true, signed_in: true, usage: "live: 60% left (claude /usage, 0s old)", usage_source: "claude /usage", models: ["haiku", "sonnet"] },
      codex: { command: "codex", installed: true, signed_in: false, sign_in: "not signed in: run `codex login`" },
      grok: { command: "grok", installed: true, signed_in: true, usage: "live: 90% left", models: many },
      agy: { command: "agy", installed: false, off_path: "/Users/x/.local/bin/agy" },
      kiro: { command: "kiro-cli", installed: true, signed_in: true, usage: "live: 100% left" },
    },
    decision: [{ works: true, model: "jev", ms: 300 }], config: { path: "/c.json", exists: true, subscriptions: ["claude", "codex", "grok", "kiro"], off: ["kiro"], problems: [], notes: [] },
    auto_update: { on: false, why_off: "running from source" }, telemetry: { on: false, why_off: "not turned on" }, next_steps: [],
  };
  const text = render(r);
  expect(text).toContain("claude  `claude` found · usage live: 60% left (claude /usage, 0s old)"); // where the reading came from
  expect(text).not.toMatch(/statusline/i);
  expect(text).toContain("codex   `codex` found, but not signed in: run `codex login`. routr leaves it out until then");
  expect(text).toContain("… (30 in all; run `grok models` for the rest)");
  expect(text).toContain("agy     `agy` is installed at /Users/x/.local/bin/agy but not on PATH");
  expect(text).toContain("kiro    `kiro-cli` found · turned off in your settings (routr setup --enable kiro)");
  r.harnesses.kiro = { command: "kiro-cli", installed: true, signed_in: false, sign_in: "not signed in: run `kiro-cli login`" };
  expect(render(r)).toContain("kiro    `kiro-cli` found · turned off in your settings (not signed in: run `kiro-cli login`, then routr setup --enable kiro)");
  // The update channel is shown with automatic updates, on or off: `routr update` by hand follows it too.
  expect(text).toContain("automatic updates off: running from source · stable channel");
  r.auto_update = { on: true, channel: "beta", checked_hours_ago: 3, last: null };
  expect(render(r)).toContain("automatic updates on · beta channel (beta and rc releases too; `routr setup --channel stable` leaves it) · last checked 3 h ago");
});

test("the update channel is a setting: --channel writes it, says what happens next, and the menu changes it too", async () => {
  const { channelNote, parseChannel } = await import("../../src/setup/setup.ts");
  const config = { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } };
  const beta = await runSetup({ config, found: ["agy"], args: ["--yes", "--channel", "beta"], isStandalone: () => true });
  expect(beta.saved).toEqual({ ...config, update_channel: "beta" });
  expect(beta.r.did).toContain('changed update_channel set to "beta"');
  expect(beta.r.did).toContain("update channel: beta. `routr update` installs the newest beta, rc or stable release now; otherwise the daily update does it");
  // No daily update runs under ROUTR_NO_UPDATE, from a source checkout, or with auto_update false: the note says which,
  // with the same words doctor uses (updatesOff), never "the daily update does it".
  const note = async (over) => (await runSetup({ config: over.config ?? config, found: ["agy"], args: ["--yes", "--channel", "beta"], ...over })).r.did.find((d) => d.startsWith("update channel"));
  const offNote = (why) => `update channel: beta. \`routr update\` installs the newest beta, rc or stable release now (automatic updates are off: ${why})`;
  expect(await note({ isStandalone: () => true, env: { ROUTR_NO_UPDATE: "1" } })).toBe(offNote("ROUTR_NO_UPDATE is set"));
  expect(await note({})).toBe(offNote("running from source")); // the tests run from source
  expect(await note({ isStandalone: () => true, config: { ...config, auto_update: false } })).toBe(offNote("auto_update is false in your config"));
  // Asking for the channel already in effect writes nothing; back to stable is a change, said as one.
  expect((await runSetup({ config, found: ["agy"], args: ["--yes", "--channel", "stable"] })).saved).toEqual(config);
  const back = await runSetup({ config: beta.saved, found: ["agy"], args: ["--yes", "--channel", "stable"] });
  expect(back.saved.update_channel).toBe("stable");
  expect(back.r.did).toContain('changed update_channel "beta" → "stable"');
  // Leaving beta on a pre-release binary: no update runs, and the words say what does not happen by itself.
  expect(channelNote("beta", "0.5.1", true, "auto_update is false in your config")).toBe("update channel: beta. `routr update` installs the newest beta, rc or stable release now (automatic updates are off: auto_update is false in your config)");
  expect(channelNote("stable", "1.2.0-beta.1", true, "ROUTR_NO_UPDATE is set")).toBe("update channel: stable. You stay on 1.2.0-beta.1 until a stable release is newer; `routr update --force` installs the newest stable now (automatic updates are off: ROUTR_NO_UPDATE is set)");
  expect(channelNote("stable", "0.6.0-beta.2", true)).toBe("update channel: stable. You stay on 0.6.0-beta.2 until a stable release is newer; `routr update --force` installs the newest stable now");
  // --force rebuilds the file and keeps the channel; --show refuses a change beside it; a bad value changes nothing.
  expect((await runSetup({ config: beta.saved, found: ["agy"], args: ["--yes", "--force"] })).saved.update_channel).toBe("beta");
  expect((await runSetup({ config, args: ["--show", "--channel", "beta"] })).r.error).toContain("--show only reads");
  const bad = await runSetup({ config, found: ["agy"], args: ["--yes", "--channel", "nightly"] });
  expect(bad.r).toEqual({ ok: false, error: "--channel takes stable or beta" });
  expect(bad.saved).toEqual(config);
  expect(parseChannel(["--yes"])).toBeUndefined();
  // At a terminal: the menu's Update channel (3rd) → Beta (2nd), then Save and exit (7th), shown in the review first.
  const said = [];
  const menu = await runSetup({ config, found: ["agy"], answers: ["3", "2", "7"], print: (t) => said.push(t) });
  expect(menu.left).toBe(0);
  expect(menu.asked[0]).toContain("Update channel (stable: stable releases, or beta builds too)");
  expect(said.join("\n")).toContain("Updates      stable channel");
  expect(said.join("\n")).toMatch(/update channel: stable \S+ beta/); // The review of what is saved
  expect(menu.saved).toEqual({ ...config, update_channel: "beta" });
  expect(menu.r.did).toContain('changed update_channel set to "beta"');
});

test("doctor reports both skills with their versions, setup repairs a missing one, and uninstall removes both everywhere", async () => {
  const { nextSteps, render, skillsMissing } = await import("../../src/setup/doctor.ts");
  const r = { runtime: "routr 0.0.0-dev (from source)", from_source: true, herdr: { path: "/bin/herdr", inside_session: true, skill: true },
    skill: [{ name: "routr", where: "~/.agents/skills/routr", version: "0.0.0-dev" }, { name: "routr", where: "~/.kiro/skills/routr", version: "0.0.0-dev" }],
    harnesses: {}, decision: [{ works: true, model: "jev", ms: 300 }], config: { path: "/c.json", exists: true, subscriptions: [], off: [], problems: [], notes: [] },
    auto_update: { on: false, why_off: "running from source" }, telemetry: { on: false, why_off: "not turned on" }, next_steps: [] };
  expect(skillsMissing(r)).toEqual(["routr-orchestrate"]);
  expect(render(r)).toContain("routr skill ~/.agents/skills/routr, ~/.kiro/skills/routr are 0.0.0-dev");
  expect(render(r)).toContain("routr-orchestrate skill not installed for your agents: run `routr skill install`");
  expect(nextSteps(r)).toContain("Install the routr skills that match this routr: routr skill install");
  // A person who leaves setup unchanged still gets the missing skill installed (it is not a setting).
  const kept = await runSetup({ config: { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } }, found: ["agy"], skill: r.skill, answers: ["7"] });
  expect(kept.installs).toEqual([1]);
  expect(kept.r.did).toContain("installed the routr skills 0.0.0 for your agents"); // the base version
  // The real thing, in a scratch home: both skills in every folder, read by doctor, then removed by uninstall.
  const { installSkill } = await import("../../src/setup/skill-install.ts");
  const { SKILL_FOLDERS, SKILLS } = await import("../../src/harnesses/harnesses.ts");
  const home = scratch("skills-un"); for (const d of [".claude", ".kiro", ".gemini/config"]) mkdirSync(join(home, d), { recursive: true });
  installSkill({ home });
  const env = cliEnv(home, { PATH: home });
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  expect(doc.skill.map((k) => `${k.name} ${k.where} ${k.version}`)).toEqual(SKILLS.flatMap((s) => SKILL_FOLDERS.map((f) => `${s} ~/${f}/${s} 0.0.0-dev`)));
  expect(doc.next_steps.join(" ")).not.toContain("skill install");
  // Every file routr ships is checked, not SKILL.md alone: a copy without its openai.yaml is incomplete, and said.
  // A folder in place of a file is no file. And a harness set up here without routr's link (its link failed) is a repair.
  rmSync(join(home, ".agents/skills/routr-orchestrate/agents/openai.yaml")); mkdirSync(join(home, ".agents/skills/routr-orchestrate/agents/openai.yaml"));
  rmSync(join(home, ".kiro/skills/routr"), { recursive: true, force: true });
  const partial = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  expect(partial.skill.find((k) => k.where === "~/.agents/skills/routr-orchestrate").missing).toEqual(["agents/openai.yaml"]);
  expect(partial.skill_unlinked).toEqual([{ name: "routr", where: join("~", ".kiro/skills/routr"), for: "Kiro" }]);
  expect(partial.next_steps).toContain("Install the routr skills that match this routr: routr skill install");
  const text = Bun.spawnSync([process.execPath, SCRIPT, "doctor"], { env }).stdout.toString();
  expect(text).toContain("routr-orchestrate skill ~/.agents/skills/routr-orchestrate is incomplete (no agents/openai.yaml): run `routr skill install`");
  expect(text).toContain(`routr skill not linked for Kiro (${join("~", ".kiro/skills/routr")}): run \`routr skill install\``);
  // The repair it names works: install replaces routr's incomplete copy and links Kiro again.
  expect(Bun.spawnSync([process.execPath, SCRIPT, "skill", "install"], { env }).exitCode).toBe(0);
  expect(JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString()).next_steps.join(" ")).not.toContain("skill install");
  // Uninstall removes only the files routr's manifest lists: a file the user added to routr's folder stays, and is said.
  mkdirSync(join(home, ".agents/skills/routr/notes")); writeFileSync(join(home, ".agents/skills/routr/notes/mine.md"), "the user's");
  const un = Bun.spawnSync([process.execPath, SCRIPT, "uninstall", "--yes"], { env });
  expect(un.exitCode).toBe(0);
  expect(un.stdout.toString()).toContain(`kept    ${join(home, ".agents/skills/routr/notes/mine.md")} (yours, in routr's skill folder)`);
  expect(readFileSync(join(home, ".agents/skills/routr/notes/mine.md"), "utf8")).toBe("the user's");
  expect((await import("node:fs")).readdirSync(join(home, ".agents/skills/routr"))).toEqual(["notes"]); // routr's files and folders gone
  for (const s of SKILLS) for (const f of SKILL_FOLDERS) if (!(s === "routr" && f === ".agents/skills")) expect(existsSync(join(home, f, s))).toBe(false);
});

test("the shared copy of each skill is required on its own: a harness copy does not stand in for a deleted ~/.agents/skills one", async () => {
  const { skillsMissing } = await import("../../src/setup/doctor.ts");
  const { installSkill } = await import("../../src/setup/skill-install.ts");
  const { cpSync, symlinkSync } = await import("node:fs");
  const home = scratch("shared-gone"), env = cliEnv(home, { PATH: home }); mkdirSync(join(home, ".claude"));
  installSkill({ home });
  // Claude's is a copy (as on Windows), so it survives when the shared copy, the one Codex and Grok Build read, is deleted.
  const claude = join(home, ".claude/skills/routr-orchestrate"), shared = join(home, ".agents/skills/routr-orchestrate");
  rmSync(claude, { recursive: true, force: true }); cpSync(shared, claude, { recursive: true }); rmSync(shared, { recursive: true }); // a link here, already a copy on Windows
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  expect(doc.skill.filter((k) => k.name === "routr-orchestrate").map((k) => [k.where, k.ours])).toEqual([["~/.claude/skills/routr-orchestrate", true]]);
  expect(skillsMissing(doc)).toEqual(["routr-orchestrate"]);
  expect(doc.next_steps).toContain("Install the routr skills that match this routr: routr skill install");
  expect(Bun.spawnSync([process.execPath, SCRIPT, "doctor"], { env }).stdout.toString())
    .toContain("routr-orchestrate skill missing from ~/.agents/skills/routr-orchestrate, the copy Codex and Grok Build read: run `routr skill install`");
  // setup's repair sees it too, and runs the install.
  const config = { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } };
  expect((await runSetup({ config, found: ["agy"], skill: doc.skill, args: ["--yes"] })).installs).toEqual([1]);
  expect(Bun.spawnSync([process.execPath, SCRIPT, "skill", "install"], { env }).exitCode).toBe(0);
  expect(JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString()).next_steps.join(" ")).not.toContain("skill install");
  if (process.platform === "win32") return;
  // ~/.agents/skills linked into a checkout with a pre-manifest routr skill: that one is not missing (installing cannot
  // adopt it; doctor says why), while routr-orchestrate, absent there, is (installing creates it).
  const dev = scratch("shared-linked"), checkout = join(dev, "checkout"); mkdirSync(join(dev, ".agents"));
  cpSync(join(import.meta.dir, "../../skills"), checkout, { recursive: true }); rmSync(join(checkout, "routr-orchestrate"), { recursive: true });
  writeFileSync(join(checkout, "routr/references/orchestrator.md"), "# routr orchestrator\n"); // the guide file a folder from before manifests holds: what the legacy rule knows it by
  symlinkSync(checkout, join(dev, ".agents/skills"), "dir");
  const d = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env: cliEnv(dev, { PATH: dev }) }).stdout.toString());
  expect(skillsMissing(d)).toEqual(["routr-orchestrate"]);
  expect(d.next_steps).toContain("Install the routr skills that match this routr: routr skill install");
  expect(d.next_steps).toContain("routr installs no routr skill at ~/.agents/skills/routr: not routr's: left as it is: it has no routr manifest and ~/.agents/skills is a link, so routr never adopts it (a checkout's copy, say). Rename or remove it, then run routr skill install");
});

test("from a source checkout, setup never replaces a release's installed skills: it says what to run instead", async () => {
  const config = { telemetry: false, subscriptions: { agy: { hardest_work: "standard", reserve: 0.1 } } };
  const release = [{ name: "routr", where: "~/.agents/skills/routr", version: "0.5.0", ours: true, missing: [] }];
  const x = await runSetup({ config, found: ["agy"], skill: release, args: ["--yes"] }); // routr-orchestrate is missing
  expect(x.installs).toEqual([]);
  expect(x.r.skipped.join(" ")).toContain("this routr runs from a source checkout and the installed skills come from a release: run the installed routr's `routr skill install`");
  // Skills a source build wrote itself (0.0.0-dev), or none at all, it may (re)write.
  expect((await runSetup({ config, found: ["agy"], skill: [{ ...release[0], version: "0.0.0-dev" }], args: ["--yes"] })).installs).toEqual([1]);
  expect((await runSetup({ config, found: ["agy"], skill: [], args: ["--yes"] })).installs).toEqual([1]);
});

test("a skill is filled beside its place and renamed in: a failure leaves the old one whole", async () => {
  const { staged } = await import("../../src/setup/skill-install.ts");
  const { readdirSync } = await import("node:fs");
  const dir = scratch("staged"), dest = join(dir, "routr");
  staged(dest, (tmp) => { mkdirSync(tmp); writeFileSync(join(tmp, "SKILL.md"), "one"); });
  expect(() => staged(dest, (tmp) => { mkdirSync(tmp); writeFileSync(join(tmp, "SKILL.md"), "two"); throw new Error("disk full"); })).toThrow("disk full");
  expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toBe("one");
  expect(readdirSync(dir)).toEqual(["routr"]); // no half-written folder left beside it
  staged(dest, (tmp) => { mkdirSync(tmp); writeFileSync(join(tmp, "SKILL.md"), "two"); });
  expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toBe("two");
  expect(readdirSync(dir)).toEqual(["routr"]);
});

test("a model id that ends in an effort is its effort: setup keeps no everyday effort beside it, by flag or on the guided screen", async () => {
  const grok = (more) => ({ telemetry: false, subscriptions: { grok: { hardest_work: "standard", reserve: 0.1, default_model: "grok-4.7", ...more } } });
  const run = (args, config) => runSetup({ config, args: ["--yes", ...args], found: ["grok"] });
  // A new setup with such a model: no starting effort beside it.
  const first = await run(["--model", "grok=grok-4.7-high"]);
  expect(first.saved.subscriptions.grok.default_model).toBe("grok-4.7-high");
  expect(first.saved.subscriptions.grok).not.toHaveProperty("default_effort");
  // Changing to one: the effort that was set goes, and setup says so.
  const moved = await run(["--model", "grok=grok-4.7-high"], grok({ default_effort: "medium" }));
  expect(moved.saved.subscriptions.grok).toEqual({ hardest_work: "standard", reserve: 0.1, default_model: "grok-4.7-high" });
  expect(moved.r.did.join(" ")).toContain("grok.default_effort");
  // An effort beside one is refused, given with the model or onto the one saved, and nothing is written.
  for (const [args, config] of [[["--model", "grok=grok-4.7-high", "--effort", "grok=low"], grok({})], [["--effort", "grok=low"], grok({ default_model: "grok-4.7-high" })]]) {
    const refused = await run(args, config);
    expect(refused.r).toMatchObject({ ok: false, error: "--effort grok=…: grok-4.7-high already ends in an effort (high); leave --effort off, or choose the id without the ending" });
    expect(refused.saved ?? config).toEqual(config);
  }
  // A plain id takes a level, unchecked: Grok Build lists none.
  expect((await run(["--effort", "grok=low"], grok({}))).saved.subscriptions.grok.default_effort).toBe("low");
  // Guided: with such a model the effort is not asked, and none is saved.
  const x = await runSetup({ config: grok({ default_model: "grok-4.7-high" }), found: ["grok"], answers: ["", "", "2", "7", "2", "7"] });
  expect(x.asked.filter((a) => a.startsWith("Grok Build: everyday effort"))).toEqual([]);
  expect(x.asked.join("\n")).toContain("Everyday effort (high, from the model id)");
  expect((x.saved ?? grok({ default_model: "grok-4.7-high" })).subscriptions.grok).not.toHaveProperty("default_effort");
});

// A harness whose command is not on the machine has one sentence, which doctor's report holds and setup repeats.
// Grok Build's adds what to do when the Cursor CLI it replaces is there instead: the vendor's switch is a command a
// person runs, so a machine can have `cursor-agent` and no `grok` (docs/harnesses.md).
test("a missing harness is said in one sentence, and Grok Build's says what to do when only the Cursor CLI is here", async () => {
  const { notFound, replacedHere } = await import("../../src/setup/doctor.ts");
  const { HARNESSES, reportWhy } = await import("../../src/harnesses/harnesses.ts");
  // The lookup joins a folder and a name with this platform's separator, so the files are named the same way.
  const at = (...files) => ({ platform: "linux", env: { PATH: "/x/bin" }, dirHome: "/h", exists: (p) => files.map((f) => join(f)).includes(p) });
  const SWITCH = "`grok` was not found on this machine. `cursor-agent` is here: routr does not run the Cursor CLI, which Grok Build is replacing. `cursor-agent update --channel grok` switches it, or install Grok Build";
  expect(notFound(HARNESSES.grok, at())).toBe("`grok` was not found on this machine");
  expect(notFound(HARNESSES.grok, at("/x/bin/cursor-agent"))).toBe(SWITCH);
  expect(notFound(HARNESSES.grok, at("/h/.local/bin/cursor-agent"))).toBe(SWITCH);                 // installed, not on this PATH
  expect(replacedHere(HARNESSES.grok, at("/x/bin/cursor-agent"))).toBe("cursor-agent");
  // Grok Build is installed and only off PATH: nothing to switch.
  expect(replacedHere(HARNESSES.grok, at("/x/bin/cursor-agent", "/h/.local/bin/grok"))).toBeNull();
  // No other harness names a tool it replaces, so the same folder says nothing more of it.
  for (const n of Object.keys(HARNESSES).filter((x) => x !== "grok")) expect(notFound(HARNESSES[n], at("/x/bin/cursor-agent"))).toBe(`\`${HARNESSES[n].executable}\` was not found on this machine`);
  // A command reads the report's sentence, and says the plain one of a report that holds none.
  expect(reportWhy({ harnesses: { grok: { installed: false, sign_in: SWITCH } } }, "grok")).toBe(SWITCH);
  expect(reportWhy({ harnesses: { grok: { installed: false } } }, "grok")).toBe("`grok` was not found on this machine");

  // Through the commands, in a home whose PATH holds a stand-in for the Cursor CLI and no harness.
  const home = scratch("legacy-cursor"), bin = join(home, "bin"), win = process.platform === "win32";
  mkdirSync(join(home, ".config/routr"), { recursive: true }); mkdirSync(bin, { recursive: true });
  writeFileSync(join(home, ".config/routr/config.json"), JSON.stringify({ subscriptions: { cursor: { hardest_work: "standard", reserve: 0.1 } } }));
  if (win) writeFileSync(join(bin, "cursor-agent.cmd"), "@echo off\r\n");
  else { writeFileSync(join(bin, "cursor-agent"), "#!/bin/sh\n"); chmodSync(join(bin, "cursor-agent"), 0o755); }
  const env = cliEnv(home, { PATH: bin });
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  // A machine with Grok Build in one of the usual install folders says that instead: nothing to check here then.
  if (!doc.harnesses.grok.off_path) {
    expect(doc.harnesses.grok).toMatchObject({ installed: false, sign_in: SWITCH, before: "cursor-agent" });
    expect(doc.next_steps).toContain(`Grok Build is set up in routr but gets no work: ${SWITCH}`);
    const refused = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--model", "grok=grok-4.7"], { env });
    expect([refused.exitCode, refused.stdout.toString() + refused.stderr.toString()]).toEqual([1, expect.stringContaining(`--model grok=…: ${SWITCH}`)]);
  }
  expect(doc.harnesses.claude.before).toBeUndefined();
  if (!doc.harnesses.claude.off_path) expect(doc.harnesses.claude.sign_in).toBe("`claude` was not found on this machine");

  // A harness in the settings and turned on, which routr cannot start, is a step: not found, or installed off PATH.
  // One turned off, or not in the settings, is not.
  const { nextSteps, render } = await import("../../src/setup/doctor.ts");
  const { ROUTR_VERSION } = await import("../../src/platform/version.ts");
  const OFF_PATH = "`agy` is installed at /h/.local/bin/agy but not on PATH: add its folder to PATH so routr and herdr can start it";
  const report = (config, harnesses) => ({ runtime: "routr", from_source: true, herdr: { path: "/bin/herdr", inside_session: true, skill: true }, decision: [{ works: true, model: "jev", ms: 1 }],
    skill: ["routr", "routr-orchestrate"].map((name) => ({ name, where: `~/.agents/skills/${name}`, version: ROUTR_VERSION.split("-")[0] })),
    auto_update: { on: false, why_off: "running from source" }, telemetry: { on: false, why_off: "not turned on" }, next_steps: [],
    config: { path: "/c.json", exists: true, problems: [], notes: [], ...config },
    harnesses: { claude: { command: "claude", installed: true, signed_in: true, usage: "live: 60% left" }, ...harnesses } });
  const gone = { grok: { command: "grok", installed: false, off_path: null, sign_in: SWITCH, before: "cursor-agent" }, agy: { command: "agy", installed: false, off_path: "/h/.local/bin/agy", sign_in: OFF_PATH } };
  const set = report({ subscriptions: ["claude", "grok", "agy"] }, gone);
  expect(nextSteps(set)).toEqual([`Grok Build is set up in routr but gets no work: ${SWITCH}`, `Antigravity is set up in routr but gets no work: ${OFF_PATH}`]);
  expect(nextSteps(report({ subscriptions: ["claude", "grok", "agy"], off: ["grok", "agy"] }, gone))).toEqual([]);
  expect(nextSteps(report({ subscriptions: ["claude"] }, gone))).toEqual([]);
  // The harness's line says the same, marked as something to do when it is in the settings and as optional when not.
  expect(render(set)).toContain(`!! grok    ${SWITCH}`);
  expect(render(report({ subscriptions: ["claude"] }, gone))).toContain(`-- grok    ${SWITCH}`);
  expect(render(report({ subscriptions: ["claude"] }, { codex: { command: "codex", installed: false, off_path: null, sign_in: "`codex` was not found on this machine" } }))).toContain("-- codex   `codex` not found");

  // An extra account of a harness installed off PATH says what its harness says, in the report and as its step.
  const home2 = scratch("off-path-account"), work = join(home2, "claude-work");
  mkdirSync(join(home2, ".config/routr"), { recursive: true }); mkdirSync(join(home2, ".local/bin"), { recursive: true }); mkdirSync(work, { recursive: true });
  writeFileSync(join(home2, ".local/bin", win ? "claude.cmd" : "claude"), win ? "@echo off\r\n" : "#!/bin/sh\n"); if (!win) chmodSync(join(home2, ".local/bin/claude"), 0o755);
  writeFileSync(join(home2, ".config/routr/config.json"), JSON.stringify({ subscriptions: { claude: { hardest_work: "strong", reserve: 0.1, accounts: { work } } } }));
  const doc2 = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env: cliEnv(home2, { PATH: join(home2, "empty") }) }).stdout.toString());
  expect(doc2.harnesses.claude.sign_in).toContain("but not on PATH: add its folder to PATH");
  expect(doc2.accounts["claude-work"]).toEqual({ harness: "claude", signed_in: false, sign_in: doc2.harnesses.claude.sign_in });
  expect(doc2.next_steps).toEqual(expect.arrayContaining([`Claude Code is set up in routr but gets no work: ${doc2.harnesses.claude.sign_in}`, `claude-work is set up in routr but gets no work: ${doc2.harnesses.claude.sign_in}`]));

  // The guided screen, on a machine with no harness to offer, lists Grok Build with the sentence before it stops.
  const { setup } = await import("../../src/setup/setup.ts");
  const said = [], path = join(scratch("legacy-cursor-guided"), "config.json");
  const inspect = async () => ({ harnesses: { claude: { command: "claude", installed: false, sign_in: "`claude` was not found on this machine" }, grok: gone.grok },
    config: { path, exists: false, subscriptions: [], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] });
  await setup(["--config", path, "--json"], { inspect, interactive: true, env: {}, install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: (t) => said.push(t),
    efforts: async () => [], question: async (q) => { throw new Error(`unexpected question: ${q.trim()}`); } });
  const shown = said.join("\n").replace(/\n[│|]\s+/g, " ");
  expect(shown).toContain(`Grok Build: ${SWITCH}`);
  expect(shown).not.toContain("Claude Code: `claude` was not found");
  expect(shown).toContain("No harness is installed and signed in yet");
}, 30000);

test("guided setup compares a touched account with the current harness and keeps untouched overrides out of the write", async () => {
  const { draftChanges } = await import("../../src/setup/draft-changes.ts");
  const draft = { account: true, added: false, takesEffort: true, before: { reserve: 0.25, share: 2 }, now: { enabled: true, reserve: 0.25, use: "normal", share: null },
    touched: new Set(["use", "share"]), unheldWas: () => undefined };
  expect(draftChanges(draft, "->")).toEqual({ lines: ["launch share 2 -> none"], writes: { shares: "off" } });
});
