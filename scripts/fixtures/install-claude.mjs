// Stand-in for just the Claude commands used during the native installer walk.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (!process.env.ROUTR_FIXTURE_HOME || process.env.HOME !== process.env.ROUTR_FIXTURE_HOME) process.exit(1);
const [command, action, ...args] = process.argv.slice(2);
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
