// The command line supplies the same operations as the tools. Only a read
// returns correspondence. Never echo rejected arguments, paths or file text.
import { parseArgs } from "node:util";
import { answer, refusal } from "../cli/output.ts";
import { body, retryKey } from "./mail-input.ts";
import { eligible, operation, perform } from "./operations.ts";
import { findOrMake, identifier } from "./participants.ts";
import { leadShell } from "./shell.ts";
import { projectIfAny, retryBusy, TeamError } from "./store.ts";

type Command = "team" | "inbox" | "message";
function request(cmd: Command, args: string[], now: number) {
  // Help prints flags first. Accept that spelling and the flag after the verb's arguments.
  const first = args[0];
  if (args[1] === "peers" && (first === "--allow" || first === "--revoke") ||
    args[1] === "read" && first === "--peer") args = [...args.slice(1), first];
  const [verb, id, right, flag] = args;
  if (cmd === "team") {
    if (!args.length) return operation("roster", {});
    if (verb === "describe" && args.length === 2) return operation(verb, { description: id });
    if (verb === "peers" && args.length === 4 && (flag === "--allow" || flag === "--revoke"))
      return operation(verb, { left: id, right, allow: flag === "--allow" });
    return;
  }
  if (cmd === "inbox") {
    if (!args.length) return operation("inbox", {});
    if (args.length === 1 && verb === "--open") return operation("requests", {});
    if (args.length === 1 && verb === "--peer") return operation("peer_history", {});
    if (args.length === 3 && verb === "read" && right === "--peer") return operation("peer_history", { message_id: id });
    if (args.length === 2 && (verb === "read" || verb === "ack")) return operation(verb, { message_id: id });
    return;
  }
  if (args.length === 2 && (verb === "status" || verb === "cancel")) return operation(verb, { message_id: id });
  const { values: v, tokens } = parseArgs({ args, tokens: true, options: {
    to: { type: "string" }, reply: { type: "string" }, "task-file": { type: "string" },
    project: { type: "boolean" }, team: { type: "boolean" }, request: { type: "boolean" },
  } });
  if (tokens.length !== Object.keys(v).length || !v["task-file"] ||
    [v.to, v.reply, v.project, v.team].filter(value => value !== undefined).length !== 1 ||
    v.to !== undefined && !identifier(v.to) || v.reply !== undefined && (!identifier(v.reply) || v.request)) return;
  const text = body(v["task-file"], "--task-file");
  if (v.reply) return operation("reply", { reply_to: v.reply, text });
  const to = v.to ?? (v.team ? "team" : "project"), request = !!v.request;
  return operation("message", { to, request, text, key: retryKey(now, to, String(request), text) });
}

export async function leadCommand(cmd: Command, args: string[], { env = process.env, cwd = process.cwd(), clock = Date.now } = {}) {
  const origin = leadShell(env);
  if (typeof origin === "string") return refusal(cmd, origin);
  const usage = () => refusal(cmd, "check the arguments" + (cmd === "message" ? " and message file" : "") + " with routr help " + cmd);
  let call;
  try { call = request(cmd, args, clock()); } catch { return usage(); }
  if (!call || call.name === "wait") return usage();
  try {
    const project = projectIfAny(cwd, clock, "project");
    if (!project) return refusal(cmd, "no Git project here. Run this in your project's checkout");
    const result = await retryBusy(() => project.edit((s, now) => {
      if (s.excluded) return "excluded";
      const me = findOrMake(s, origin, now);
      if (me && eligible(s, me, call)) return perform(project, s, me, now, call);
    }), "mail");
    if (result === "excluded") return refusal(cmd, "this project is excluded. Ask the person before using routr team include");
    if (!result) return refusal(cmd, "check the address or message id. Read a question with routr inbox read <id> before replying");
    const data = Array.isArray(result) ? { messages: result } :
      "members" in result ? { participant: result.participant, members: result.members } : result;
    const action = { roster: "listed your team", describe: "updated your description", inbox: "listed unread mail",
      requests: "listed open questions", read: "read the message", ack: "acknowledged the message",
      peer_history: "looked up worker notes", peers: "updated the worker pair", message: "sent the message",
      status: "checked delivery", cancel: "withdrew unanswered deliveries", reply: "answered the question" }[call.name];
    return answer({ ok: true, headline: "routr: " + action, ...data });
  } catch (error) {
    return refusal(cmd, error instanceof TeamError && error.message === "busy" ? "team busy. Try again" :
      "could not complete this operation. Check the project, addresses and mail with routr team and routr inbox");
  }
}
