// Codes are assigned at the warning's origin, never inferred from outside text. Keep the public string unchanged.
export const WARNING_CODES = Object.freeze({
  config_missing: "No config; defaults used", config_unreadable: "Config unreadable; defaults used",
  config_share: "Invalid share; default used", config_channel: "Invalid update channel", config_otel: "Invalid export setting",
  config_prefer: "Invalid preferred level", config_hardest: "Missing or invalid hardest work", config_reserve: "Missing or invalid reserve",
  config_choice: "Invalid subscription choice", config_renamed: "Subscription key under a former name", config_enabled: "Invalid enabled setting", config_repeat: "Invalid cause repeat window", decision_dropped: "Invalid or duplicate decision entry dropped",
  headroom_ignored: "Invalid headroom input ignored", lead_session_ignored: "Invalid lead session ignored", brief_flag: "Flag-like brief input",
  report_short: "Report is very short", advice_unchecked: "Advice not checked against a task", usage_stale: "Usage reader has stopped working", account_idle: "Account is set up but gets no work",
  kiro_session_left: "Kiro kept an empty usage session", subscription_unconfigured: "Subscription is not configured",
  model_required: "Plan needs a model", kiro_effort_default: "Kiro remembers effort", effort_unchecked: "Effort level not checked", effort_not_passed: "Existing pane keeps its effort",
  subagent_effort_version: "Vendor dates subagent effort to Claude Code 2.1.316",
  subagent_fallback_not_passed: "Existing pane or agent keeps its subagent fallback",
  carrier_withheld: "Carrier exceeds forwarding limits", launch_parent_replaced: "Inherited parent replaced by launch span",
  baggage_replaced: "Inherited baggage replaced by routr's members", baggage_unnamed: "Baggage too full for routr's members; left as inherited",
  carriers_not_passed: "Launch passed no carriers to an existing or adopted pane", routr_home_not_passed: "Existing pane keeps its own ROUTR_HOME", sandbox: "Sandbox may limit harness access",
  branch_unowned: "Branch ownership cannot be proved", worktree_left: "Launch worktree was left", branch_changed: "Launch branch has changed",
  copy_missing: "Requested copy source is missing", messages_dropped: "Stopped worker had queued messages",
  lead_terminal_suspect: "Lead session points to a shell terminal", worker_placement: "Worker parent or space unconfirmed",
  terminal_left: "A finished worker terminal could not be removed",
  process_unseen: "Saved process id cannot prove the harness state", cleanup_unseen: "Cleanup sees git state only", launch_not_found: "Launch has no row in the selected ledger", headroom_unused: "Given headroom was not used", cleanup_terminals_only: "Cleanup sees git state and core terminals",
  other_worktrees: "Repository has other worktrees", branch_unmerged: "Unmerged branch was kept", detached_unseen: "Detached commands cannot be seen",
  work_kept: "Worker changes remain in the working folder",
  run_unjudged: "This run has no verdict yet",
  fixes_unknown: "routr could not count every fix sent",
  account_why_unused: "Account reason given for the advised account",
  fallback_early: "Fallback account used while another is offered",
  attempts_unknown: "routr could not count this run's rounds",
  rename_failed: "Adopted agent could not be renamed",
  pane_left: "Launch pane was left alive", prompt_uncertain: "Prompt may have been submitted",
});
export type WarningCode = keyof typeof WARNING_CODES;
const origins = new Map<string, WarningCode>();
export function warning(code: WarningCode, text: string) {
  if (!Object.hasOwn(WARNING_CODES, code) || typeof text !== "string") throw new Error("unregistered warning");
  origins.set(text, code);
  return text;
}
export const warningCode = (text: string) => origins.get(text);
