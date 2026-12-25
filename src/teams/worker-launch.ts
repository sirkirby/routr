// The MCP client supplies ordinary launch inputs only. The live lead
// connection supplies its own identity, project and enrollment callback.
import { isAbsolute } from "node:path";
import { WORKER_NAME } from "../workers/worker-record.ts";
import { exact } from "./participants.ts";

const required = ["name", "model", "effort", "worktree", "base", "task_file", "advice"] as const;
const optional = ["rules_file", "subagent_model", "subagent_effort"] as const;
export const launchSchema = {
  required,
  properties: Object.fromEntries([...required, ...optional].map(k => [k, { type: "string", minLength: 1 }])),
};

export function workerLaunch(input: Record<string, unknown>) {
  const keys = [...required, ...optional.filter(k => Object.hasOwn(input, k))];
  if (!exact(input, keys)) return;
  const args = ["--harness", "claude"];
  for (const key of keys) {
    const value = input[key];
    if (typeof value !== "string" || !value.trim() || /^-|[\x00-\x1f\x7f]/.test(value) ||
      key === "name" && !WORKER_NAME.test(value) ||
      (key === "task_file" || key === "rules_file" || key === "advice") && !isAbsolute(value)) return;
    args.push("--" + key.replaceAll("_", "-"), value);
  }
  // Only the permit digest is persisted. This ordered argument vector
  // also makes object member order irrelevant to a permission check.
  return { server: "routr", name: "launch_worker", args, text: JSON.stringify(args) } as const;
}
