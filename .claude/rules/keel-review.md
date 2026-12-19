# Code review applies Keel (CRITICAL)

Every code review judges the change against Keel as well as for bugs: the `code-review` skill and each reviewer it
starts, a project's pre-commit review, and any subagent asked to review a diff. A change that works and breaks Keel
is not ready.

Before reading the diff, a reviewer reads `~/.config/agents/keel.md`, and the sections "Working in code like this"
and "Before handing code back" of `~/.config/agents/keel-full.md`. A reviewer that starts with an empty context is
given both paths in its brief.

## What is reported

- **A Keel violation in code the change adds or rewrites is a finding**, ranked with broken project rules, never
  dropped as a nit. It names the rule, the line, and the change the design calls for: the type to tighten, the noun
  the edge case should be, the layer the check belongs in.
- **The questions of "Before handing code back" are asked of every diff.** The ones that find the most: a runtime
  check, optional or fallback a tighter type upstream would remove; an old path left beside the new one; a line
  nothing reaches; a flag or optional parameter added so callers need not change; code extracted for its shape; a
  later layer re-checking what an earlier one settled; a name that is not a plain word of the problem.
- **Code the change did not touch is not reviewed against Keel**, and a file with an established style keeps it. A
  project's own rules and gates outrank Keel.

## What a reviewer never asks for

A fix that Keel refuses is a wrong fix. A reviewer does not ask for a defensive check below a boundary, an optional
to get past a case, a flag on an existing function, a unit test per function, a compatibility shim, a longer name
for explicitness, or a smaller diff that works around the design. When a bug's cause is a loose type, the finding
asks for the type to be tightened.

A criticism of deliberate repetition, a missing check or a small purpose-built type is a claim until it is measured:
the finding says whether the code was run or only read.

Related: [[subagent-models]], [[delegate-iteration]].
