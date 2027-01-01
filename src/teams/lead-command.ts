// The command line supplies the same operations as the tools. Only a read
// returns correspondence. Never echo rejected arguments, paths or file text.
import { parseArgs } from "node:util";
import { answer, refusal } from "../cli/output.ts";
import { answerNext, doNext, readMessageNext } from "../cli/next.ts";
import { messageKey } from "./mail.ts";
import { bare, body, descriptionRule, idMistake, MailInputError, Refused } from "./mail-input.ts";
import { attempt, notSent, operation, questions, storeFailure, unreadStore } from "./operations.ts";
import { findOrMake, identifier } from "./participants.ts";
import { location, remember, type Clients } from "./wake.ts";
import { leadShell, workerShell } from "./shell.ts";
import { projectIfAny, retryBusy } from "./store.ts";

type Command = "team" | "inbox" | "message";
function request(cmd: Command, args: string[], now: number) {
  // Help prints flags first. Accept that spelling and the flag after the verb's arguments.
  const first = args[0];
  if (args[1] === "peers" && (first === "--allow" || first === "--revoke") ||
    args[1] === "read" && first === "--peer") args = [...args.slice(1), first];
  const [verb, id, right, flag] = args;
  // A verb and its one id: the id check answers for none, a bad one, or more than one.
  const byId = (from: "received" | "sent") => idMistake(args.length === 2 ? id : undefined, `routr ${cmd} ${verb}`, from) ??
    operation(verb, { message_id: id });
  if (cmd === "team") {
    if (!args.length) return operation("roster", {});
    if (verb === "describe") {
      const call = args.length === 2 ? operation(verb, { description: id }) : undefined;
      return call ?? descriptionRule;
    }
    if (verb === "peers" && args.length === 4 && (flag === "--allow" || flag === "--revoke"))
      return operation(verb, { left: id, right, allow: flag === "--allow" }) ?? "give two worker addresses from routr team";
    return;
  }
  if (cmd === "inbox") {
    if (!args.length) return operation("inbox", {});
    if (args.length === 1 && verb === "--open") return operation("requests", {});
    if (args.length === 1 && verb === "--peer") return operation("peer_history", {});
    // A note's own id or none: "--peer" is never read as an id.
    if (verb === "read" && (id === "--peer" || right === "--peer") && args.length <= 3)
      return idMistake(right === "--peer" ? id : undefined, "routr inbox read <id> --peer", "peer") ?? operation("peer_history", { message_id: id });
    if (verb === "read" || verb === "ack") return byId("received");
    return;
  }
  if (verb === "status" || verb === "cancel") return byId("sent");
  if (bare(args, "--reply")) return idMistake(undefined, "--reply", "question");
  const { values: v, tokens } = parseArgs({ args, tokens: true, options: {
    to: { type: "string" }, reply: { type: "string" }, "task-file": { type: "string" },
    project: { type: "boolean" }, team: { type: "boolean" }, request: { type: "boolean" },
  } });
  if (tokens.length !== Object.keys(v).length) return "give each message option once";
  const badReply = v.reply === undefined ? undefined : idMistake(v.reply, "--reply", "question");
  if (badReply) return badReply;
  if (!v["task-file"]) return "give --task-file <file> to send or reply";
  if ([v.to, v.reply, v.project, v.team].filter(value => value !== undefined).length !== 1)
    return "give exactly one of --to, --reply, --project or --team";
  if (v.to !== undefined && !identifier(v.to)) return "--to takes a participant address from routr team";
  if (v.reply && v.request) return "omit --request with --reply";
  const text = body(v["task-file"], "--task-file");
  if (v.reply) return operation("reply", { reply_to: v.reply, text });
  const to = v.to ?? (v.team ? "team" : "project"), request = !!v.request;
  return operation("message", { to, request, text, key: messageKey(now) });
}

export async function leadCommand(cmd: Command, args: string[], { env = process.env, cwd = process.cwd(), clock = Date.now, ...clients }: Clients & { env?: NodeJS.ProcessEnv; cwd?: string; clock?: () => number } = {}) {
  if (cmd !== "team" && workerShell(env))
    return (await import("./worker-mail.ts")).mailCommand(cmd, args, { env, clock, ...clients });
  const origin = leadShell(env);
  if (typeof origin === "string") return refusal(cmd, origin);
  const usage = () => refusal(cmd, "check the arguments" + (cmd === "message" ? " and message file" : "") + " with routr help " + cmd);
  let call;
  try { call = request(cmd, args, clock()); }
  catch (error) { return error instanceof MailInputError ? refusal(cmd, error.message) : usage(); }
  if (typeof call === "string") return refusal(cmd, call);
  if (!call || call.name === "wait") return usage();
  try {
    const project = projectIfAny(cwd, clock);
    if (!project) return refusal(cmd, "no Git project here. Run this in your project's checkout");
    const place = await location(env, origin, clients);
    // Whether the message just read is a question still waiting for this lead's answer.
    let open = false;
    const saved = await retryBusy(() => project.edit((s, now) => {
      const me = findOrMake(s, origin, now);
      if (me) remember(s.members, me, place);
      if (!me) return;
      const done = attempt(project, s, me, now, call);
      if (call.name === "read") open = questions(s, me).some(m => m.message_id === call.key);
      return done;
    }), "mail");
    if (saved instanceof Refused) return refusal(cmd, saved.message);
    const result = typeof saved === "function" ? await saved(clients, env) : saved;
    if (!result) return refusal(cmd, "could not find this lead. Check routr team");
    const data = Array.isArray(result) ? { messages: result } :
      "members" in result ? { participant: result.participant, members: result.members } : result;
    const action = { roster: "listed your team", describe: "updated your description", inbox: "listed unread mail",
      requests: "listed open questions", read: "read the message", ack: "acknowledged the message",
      peer_history: "looked up worker notes", peers: "updated the worker pair", message: "sent the message",
      status: "checked delivery", cancel: "withdrew unanswered deliveries", reply: "answered the question" }[call.name];
    // A lead with no description is a blank line in every other lead's roster: the roster says so once it is read.
    const blank = call.name === "roster" && "members" in result && result.members?.find(m => m.participant === result.participant)?.description === "";
    const next = Array.isArray(result) && (call.name === "inbox" || call.name === "requests") ? result.map(readMessageNext) :
      open && "key" in call && call.key ? [answerNext(call.key)] :
      blank ? [doNext("Other leads in this project see no description for you. Say in one line what this session is working on.",
        'routr team describe "<what you are working on>"')] : [];
    const headline = call.name === "read" && "note" in data ? "read the message; the session that asked has ended" : action;
    return answer({ ok: true, headline: "routr: " + headline, next, ...data });
  } catch (error) {
    return refusal(cmd, notSent(error) ?? storeFailure(error) ?? unreadStore);
  }
}
