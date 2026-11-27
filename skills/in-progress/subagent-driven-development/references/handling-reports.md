# Handling a Report That Is Not DONE

Part of subagent-driven-development (adapted from the superpowers original).

**DONE_WITH_CONCERNS:** The implementer did the work but has doubts. Read the concerns before you verify.
Address a concern about correctness or scope before you commit.
Write an observation (for example, "this file is getting large") as `Task <N>: concern (deferred): <one line>`, then go on.

**NEEDS_CONTEXT:** The implementer needs information that it did not get. Give the missing context and dispatch again.
A name with no content is the usual cause, for example an acceptance item "F1" with no command.
The implementer may not read the OpenSpec artifacts of the change, so copy the content into the message.

**BLOCKED:** The implementer cannot do the task. Find the cause:

1. A context problem: give more context and dispatch again on the same model.
2. The task needs more reasoning: dispatch again on a more capable model (native seat: Opus).
   Write the ruling first: `Ruling: task <N> re-dispatched on <model> — <why> — <cost if wrong>`.
3. The task is too large: split it into smaller pieces.
4. The plan is wrong: rule on the correction, write it in the ledger, and dispatch again with the ruling.

An empty working tree under BLOCKED is correct. An implementer that refuses to encode a wrong plan does its job.

**Never** ignore an escalation, and never make the same model try again with no change.
When the implementer says that it is stuck, something must change.

A re-dispatch sends ONLY the new information. The seat files give the command:
[seat-native.md](seat-native.md) and [seat-manual.md](seat-manual.md).
Take a new transcript boundary before each re-dispatch.
