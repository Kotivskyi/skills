export const meta = {
  name: 'interruptions-label-and-rank',
  description: 'Label each interruption event per session batch, then rank and check the fixes',
  whenToUse: 'Step 3 of the workflow-interruptions-analysis skill',
  phases: [
    { title: 'Label', detail: 'one agent per session batch labels every event' },
    { title: 'Rank', detail: 'merge the patterns into a ranked top 10' },
    { title: 'Check', detail: 'check each fix against the current files and the safety gates' },
  ],
}

// args: { repo, skill_dir, batches: [{text, sessions, events, lines}], previous_report: path|null, baseline_report: path }
const A = args
const TAXONOMY = `${A.skill_dir}/references/taxonomy.md`
const BASELINE = A.baseline_report || `${A.repo}/docs/research/2026-10-12-workflow-interruptions.md`

const LABEL_SCHEMA = {
  type: 'object',
  properties: {
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          category: { type: 'string', enum: ['missing_upfront_input', 'mandated_gate', 'check_in_habit', 'premature_stop', 'permission_block', 'plan_approval', 'course_correction', 'external_blocker', 'harness_failure', 'status_ping', 'qa_feedback', 'new_task', 'other'] },
          avoidable: { type: 'string', enum: ['remove', 'front_load', 'keep', 'n/a'] },
          lever: { type: 'string', enum: ['agents_md', 'skill', 'memory', 'permissions', 'hook', 'harness', 'user_prompt', 'none'] },
          lever_target: { type: 'string' },
          wait_s: { type: 'number' },
          root_cause: { type: 'string' },
        },
        required: ['id', 'category', 'avoidable', 'lever', 'lever_target', 'wait_s', 'root_cause'],
      },
    },
    patterns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          event_ids: { type: 'array', items: { type: 'string' } },
          category: { type: 'string' },
          lever: { type: 'string' },
          lever_target: { type: 'string' },
          proposed_fix: { type: 'string' },
        },
        required: ['title', 'description', 'event_ids', 'category', 'lever', 'lever_target', 'proposed_fix'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['events', 'patterns', 'notes'],
}

const RANK_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rank: { type: 'number' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['NEW', 'RECURRING', 'REGRESSED'] },
          baseline_item: { type: 'string' },
          events: { type: 'number' },
          idle_h: { type: 'number' },
          event_ids: { type: 'array', items: { type: 'string' } },
          root_cause: { type: 'string' },
          lever: { type: 'string' },
          target_file: { type: 'string' },
          change: { type: 'string' },
        },
        required: ['rank', 'title', 'status', 'baseline_item', 'events', 'idle_h', 'event_ids', 'root_cause', 'lever', 'target_file', 'change'],
      },
    },
    fixed_baseline_items: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' },
  },
  required: ['items', 'fixed_baseline_items', 'notes'],
}

const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rank: { type: 'number' },
          verdict: { type: 'string', enum: ['keep', 'revise', 'drop'] },
          reason: { type: 'string' },
          already_in_files: { type: 'string' },
          revised_change: { type: 'string' },
        },
        required: ['rank', 'verdict', 'reason', 'already_in_files', 'revised_change'],
      },
    },
  },
  required: ['checks'],
}

function labelPrompt(b, i) {
  return `You label interruption events from the user's own Claude Code session logs.

Goal: the user wants every question at the START of a task and a review at the QA stage, with as few stops as possible between them.

Batch ${i + 1}: ${b.text} (${b.sessions} sessions, ${b.events} events, ${b.lines} lines).
Read it with Bash in chunks of 80 lines (sed -n '1,80p' <file>, then '81,160p', and so on to the end). A Bash output over 30 KB is cut to a short preview, so keep each chunk small. Do NOT use the Read tool on it: a hook blocks Read on files over 350 lines.
Read the labels in ${TAXONOMY} first, and use them exactly.
The written gates that make a stop mandated_gate are listed in the "Written gates" section of ${BASELINE}.

Rules:
- Label EVERY event id in the batch exactly once. Copy wait_s from the event header; use -1 when it is absent.
- follow_up: judge from agent_before and the human text (approval only -> check_in_habit, mandated_gate, or premature_stop; new request -> new_task; review of a result -> qa_feedback; correction -> course_correction; "where are we?" -> status_ping; "continue" after an API error -> harness_failure).
- ask_user_question: a picked "(Recommended)" option leans to check_in_habit unless a written gate requires it. A question that depends only on the request is missing_upfront_input with avoidable=front_load.
- root_cause: one sentence, 25 words or less. lever_target: concrete (for example "skill:managing-linear ticket identification"); empty when lever is none.
Patterns: 3 to 8 recurring patterns (3 or more events each) with title, description, event_ids, category, lever, lever_target, and an exact proposed_fix.
Do not change any file. Return the structured output.`
}

phase('Label')
const labeled = await parallel(A.batches.map((b, i) => () =>
  agent(labelPrompt(b, i), { label: `label:batch-${String(i + 1).padStart(2, '0')}`, phase: 'Label', schema: LABEL_SCHEMA })))

// Compare the returned ids with the batch ids, not only the counts. Keep the
// first label of each expected id; drop duplicates and ids not in the batch.
const missing = []
const dropped = []
const cleaned = labeled.map((c, i) => {
  if (!c) return null
  const b = A.batches[i]
  const expected = b.ids ? new Set(b.ids) : null
  const seen = new Set()
  const events = []
  for (const e of c.events) {
    if ((expected && !expected.has(e.id)) || seen.has(e.id)) {
      dropped.push(e.id)
      continue
    }
    seen.add(e.id)
    events.push(e)
  }
  if (events.length < c.events.length) log(`batch ${i + 1}: dropped ${c.events.length - events.length} duplicate or unknown labels`)
  const lost = expected ? [...expected].filter(id => !seen.has(id)) : []
  if (lost.length) {
    log(`batch ${i + 1}: ${lost.length} of ${b.events} events have no label`)
    missing.push(...lost)
  }
  return { ...c, events }
})
const ok = cleaned.map((c, i) => ({ batch: i + 1, c })).filter(x => x.c)
const all = ok.flatMap(x => x.c.events)
const cap = w => (w > 0 ? Math.min(w, 14400) : 0)
const hours = s => Math.round(s / 360) / 10
// Add seconds, then round once, so that short waits are not lost.
const tally = key => {
  const m = {}
  for (const e of all) {
    m[e[key]] = m[e[key]] || { n: 0, wait_s: 0 }
    m[e[key]].n += 1
    m[e[key]].wait_s += cap(e.wait_s)
  }
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { n: v.n, wait_h: hours(v.wait_s) }]))
}
const targets = {}
for (const e of all) {
  if (e.lever === 'none' || e.avoidable === 'n/a' || e.avoidable === 'keep') continue
  const k = `${e.lever} | ${(e.lever_target || '').toLowerCase().trim()}`
  targets[k] = targets[k] || { n: 0, wait_s: 0, ids: [], causes: [] }
  targets[k].n += 1
  targets[k].wait_s += cap(e.wait_s)
  if (targets[k].ids.length < 10) targets[k].ids.push(e.id)
  if (targets[k].causes.length < 3) targets[k].causes.push(e.root_cause)
}
const topTargets = Object.entries(targets)
  .map(([k, v]) => ({ target: k, n: v.n, wait_h: hours(v.wait_s), ids: v.ids, causes: v.causes }))
  .sort((a, b) => (b.n + b.wait_h) - (a.n + a.wait_h)).slice(0, 50)
const patterns = ok.flatMap(x => x.c.patterns.map(p => ({ batch: x.batch, ...p })))
const stats = { labeled: all.length, unlabeled: missing.length, dropped_labels: dropped.length, by_category: tally('category'), by_avoidable: tally('avoidable'), by_lever: tally('lever') }

phase('Rank')
const ranked = await agent(`Rank the fixes for this week's interruptions in the user's Claude Code sessions.

Goal: questions at the START, review at QA, as few stops as possible between them.

Label statistics (idle hours capped at 4 h per event):
${JSON.stringify(stats)}

Top lever targets (avoidable events only):
${JSON.stringify(topTargets)}

Patterns from the label agents:
${JSON.stringify(patterns)}

Read the "Top 10" of the baseline study ${BASELINE}${A.previous_report ? ` and the previous weekly report ${A.previous_report}` : ''} with Bash (sed -n), not the Read tool.

Merge the patterns into one ranked list of 10 fixes, ranked by events + idle hours. For each item: status NEW (not in the baseline or previous Top 10), RECURRING (it is there and still happens), or REGRESSED (marked fixed before, back now); baseline_item (the matching baseline item title, or ""); events; idle_h; up to 10 event_ids; root_cause; lever; target_file (the exact file to change); change (the exact text, step, or settings entry, ready to paste).
fixed_baseline_items: the baseline Top 10 items with no events this week.
Do not change any file. Return the structured output.`, { label: 'rank', phase: 'Rank', schema: RANK_SCHEMA })

phase('Check')
const checked = ranked ? await agent(`Check each proposed fix below. Try to refute it.

${JSON.stringify(ranked.items)}

For each item:
1. Evidence: grep 3 of its event ids in the batch files (${A.batches.map(b => b.text).join(', ')}) with Bash and confirm that they show the problem.
2. Already in files: read the target_file (Bash sed -n or grep; files are in ${A.repo}, ~/.claude, or the memory folder ~/.claude/projects/<project folder>/memory). If the rule or setting already exists, say where; then the fix must change it, not add a second copy.
3. Safety: a fix must not remove a safety gate (deployed runs, staging merges, outward-facing posts, irreversible actions). Moving the yes to the start of the session is fine.
verdict keep, revise (give revised_change), or drop (say why).
Do not change any file. Return the structured output.`, { label: 'check', phase: 'Check', schema: CHECK_SCHEMA }) : null

return { stats, missing_ids: missing, dropped_ids: dropped, top_targets: topTargets, patterns, ranked, checked }
