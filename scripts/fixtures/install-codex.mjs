// Stand-in for Codex in the native installer walk, in front of the installed Codex named by
// ROUTR_FIXTURE_REAL_CODEX (a JSON list: the command and its first arguments). It answers the one question a test
// machine cannot, whether someone is signed in, and passes on only what registration uses: the version and the app
// server as registration starts it. Anything else, a usage read too, is refused, so the walk asks no account for
// anything.
if (!process.env.ROUTR_FIXTURE_HOME || process.env.HOME !== process.env.ROUTR_FIXTURE_HOME) process.exit(1);
const args = process.argv.slice(2);
if (args[0] === "login" && args[1] === "status") {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}
if (args[0] !== "--version" && !(args[0] === "app-server" && args[1] === "--stdio")) process.exit(1);
const child = Bun.spawnSync([...JSON.parse(process.env.ROUTR_FIXTURE_REAL_CODEX), ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
process.exit(child.exitCode ?? 1);
