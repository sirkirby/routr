// Stand-in for just the Claude commands used during the native installer walk.
// With ROUTR_FIXTURE_REAL_CLAUDE naming an installed Claude Code (a JSON list: the command and its first
// arguments), the two commands registration uses run that real CLI in the walk's temporary home: its version and
// `mcp`. The sign-in question is still answered here, since no one is signed in on a test machine, and anything
// else is refused as before: on macOS Claude Code keeps its sign-in in the login keychain, whatever HOME says, so
// a usage read passed on would be asked of the account of whoever runs the walk.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (!process.env.ROUTR_FIXTURE_HOME || process.env.HOME !== process.env.ROUTR_FIXTURE_HOME) process.exit(1);
const [command, action, ...args] = process.argv.slice(2);
const real = process.env.ROUTR_FIXTURE_REAL_CLAUDE;
if (real && (command === "--version" || command === "mcp")) {
  const child = Bun.spawnSync([...JSON.parse(real), ...process.argv.slice(2)], { stdin: "ignore", stdout: "inherit", stderr: "inherit" });
  process.exit(child.exitCode ?? 1);
}
if (command === "--version") {
  console.log("2.1.139 (Claude Code)");
} else if (command === "auth" && action === "status") {
  console.log(JSON.stringify({ loggedIn: true }));
} else if (command === "mcp" && ["add", "remove"].includes(action)) {
  const file = join(process.env.HOME, ".claude.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  if (action === "add") {
    const [binary, ...rest] = args.slice(args.indexOf("--") + 1);
    data.mcpServers.routr = { type: "stdio", command: binary, args: rest, env: {} };
  } else delete data.mcpServers.routr;
  writeFileSync(file, JSON.stringify(data));
} else process.exit(1);
