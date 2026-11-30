# routr orchestrator: write the task (step 2, before you ask routr about it)

Read this when you write a worker's task, before you ask routr about it, each time. The loop is in the skill's `SKILL.md`;
launching is `launch.md`.

Workers run without a human, so their permissions must cover the scope of the task, and the task must stay inside
that scope. They also run on the user's machine, in front of the user: do not brief an experiment that pops system
dialogs (running a quarantined binary, touching the keychain, asking for a system permission) without telling the
user first. One such brief put a run of "Move to Trash" dialogs on the user's screen. When the work's correct behaviour is to write outside its folder (a script that writes to the home
directory, say), tell the worker to verify under a temporary `HOME` inside its worktree.

**Write the task.** Every launch prompt has four parts. `routr launch --task-file` supplies the first and the
fourth; you write the second and third.

1. The opening, word for word. Every harness can read a file, so this works even where the harness has no skill
   mechanism (Antigravity) or does not list the skill. A softer line ("use the routr skill") was measured: the worker
   skipped it and ran every subagent on its own model.

       You are a routr worker. Your first action, before any other tool call, is to read the routr worker guide at
       ~/.agents/skills/routr/references/worker.md. It is mandatory for this task: it says how to size each subagent
       before you spawn it and the exact report format the orchestrator parses.

2. The task: what to do and where; what the result must satisfy (the behaviour that must stay unchanged, the limits
   each part must keep, what it must not touch); what done looks like; and what is out of scope. For a fix, state the
   rule it must keep everywhere and where else that rule applies, not only the symptom you saw. A brief that names the
   change and asks for tests, but says none of what the result must satisfy, can pass both brief facts: on one of
   three tasks measured, such a brief read `standalone` yes and `states_check` unclear, and every worker given it made
   the same mistakes, whichever model ran it (`docs/evidence.md`).
   Name the existing code the work must call rather than copy (a storage adapter, a rule function, a schema), and
   check it against the other briefs still running: two that change the same code at once each write it their own
   way, and only meet at merge. Run them in sequence, or give that code to one of them. Check every claim the
   brief makes about the code (a limit, what may be removed) against the code before launch; a grep is cheaper
   than a review round. Finding that code is research: when it is more than a lookup, hand it out (to a
   read-only worker, or to a subagent of your own, sized first, when the piece is one you keep). Whether this lowers rework is not measured; `--cause-detail` tags in your ledger can show it.
   - **Say what the worker may touch as a rule, not as a list of files.** For example: any file that defines or
     calls what the task changes, and their tests; stop for a migration or for wording a person will read. On the
     project this rule comes from, briefs with a file list stopped four builders in one afternoon (2026-10-26,
     observed).
   - **A fix brief says how its cause is known:** observed (someone reproduced it: name the reproduction and quote
     its result), measured (read from a running system: quote what was read), or inferred (from reading code, and
     nobody has watched it happen). Say which, and quote the evidence: the label says how the cause is known, not
     that it is right. For an inferred cause, tell the worker to reproduce it before fixing it, and to stop and
     report `blocked` with what it tried and what that returned when it cannot, or when the symptom reproduces and
     your cause is ruled out. Then compare its setup with your evidence before you decide whose is wrong, and send
     evidence it does not have, not a second theory.
   - **A fix brief quotes the finding it closes,** with the evidence that raised it, and asks the report to say
     whether that finding is closed. A brief can be built exactly as written and leave its finding open. Before you
     send it, read the finding again: if a worker does exactly what this says, is the reported symptom gone?

   These three are one maintainer's practice on one project (`docs/evidence.md`, "Workers and leads"); routr has
   not measured them.
3. How to verify it (the command to run), so the worker can check its own work.

Parts 2 and 3 are the work, and they go in `--task-file`: it is what you ask routr about. Your rules for how the
worker operates go in `--rules-file`, and launch adds them after the task: for a worker that writes, that it commits
on its own branch and never pushes; for a reviewer, that it changes nothing, which commands it may run, and how to
set out its findings.
4. The closing line. Without it a worker on a small task ended with a sentence instead of the report.

       Finish with the report block from the worker guide, starting with the line `VERDICT: done | partial | blocked`.
