# Weekly report template

Write the weekly report to `~/.claude/interruptions-analysis/reports/<date>.md`.
Use ASD-STE100 Simplified Technical English: short sentences, active voice,
one word for one idea.

```markdown
# Interruptions review <since> → <until>

## KPIs

| KPI | This week | Last week | Baseline per week |
|---|---|---|---|
| Sessions | | | 65 |
| Agent stops | | | 338 |
| Agent stops per session | | | 5.2 |
| Sessions without an agent stop | | | 10 |
| AskUserQuestion (mid-run) | | | 180 |
| Recommended pick rate | | | 0.70 |
| Idle hours (4 h cap) | | | 183 |
| Permission blocks (auto-mode + deny + rejected) | | | 42 |

The baseline is the 2026-10-05 → 2026-10-12 study (7 days).

## Top 10 this week

One row for each fix, ranked by events + idle hours.

| # | Fix | Lever and file | Events | Idle h | Status |
|---|---|---|---|---|---|

Status is one of: NEW (not in the previous report), RECURRING (in the
previous report and not fixed), or REGRESSED (fixed before, back now). Put
an item that is gone this week in the next section, not in this table.

## Each item

For each of the top 10: the evidence (event ids, one quote of 15 words or
less), the root cause, and the exact change (rule text, skill step, or
settings entry).

## Baseline items that are fixed

List the baseline and the previous Top 10 items with no events this week.

## Limits

What the run could not see: missing logs, a failed step, a batch that an
agent did not label in full.
```

## trend.csv

Create the file with this header when it does not exist, then append one
line for each run:

```text
date,since,until,sessions,agent_stops,stops_per_session,sessions_without_stop,auq,auq_mid_run,recommended_pick_rate,idle_h_capped,auto_mode_denials,rule_denials,user_rejections,user_interrupts,mid_run_messages
```

Take the values from `summary.json` (`kpi` block) of the run.
