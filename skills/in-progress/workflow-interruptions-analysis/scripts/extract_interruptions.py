#!/usr/bin/env python3
"""Extract interruption events from local Claude Code session logs.

An interruption is a point where a session stops and waits for the human, or
where the human must step in while the agent works. The script reads the
top-level session files under ~/.claude/projects/<project>/<session>.jsonl
(subagent files cannot ask the human, so it skips them) and writes:

  events.jsonl    one JSON object per interruption event
  sessions.jsonl  one JSON object per session (counts, skills, waits)
  summary.json    totals and KPIs for the window
  summary.md      the same KPIs as Markdown tables

Event types:
  ask_user_question   the agent called AskUserQuestion
  exit_plan_mode      the agent asked the human to approve a plan
  follow_up           a human prompt after the first one in a session; it
                      carries the agent text that came before it
  mid_run_message     the human typed while the agent was still working
  user_interrupt      the human pressed Esc
  user_rejected_tool  the human rejected a permission prompt
  auto_mode_denial    the auto-mode classifier blocked a tool call
  rule_denial         a permissions deny rule blocked a tool call
  hook_block          a PreToolUse hook blocked a tool call

A record that two files share (a worktree copy of a session, or a fork that
copies its parent's history) counts once: the script reads the larger file
first and skips record uuids that it has already seen.

The script uses heuristics only (no model calls). The skill's label step
classifies the events with an LLM.
"""
import argparse
import glob
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

DEFAULT_ROOT = os.path.expanduser("~/.claude/projects")
DEFAULT_EXCLUDE = r"-T-trig-|trigger-proj|business-idias|scratch-workspaces"
HUMAN_ENTRYPOINTS = {"cli", "claude-desktop"}
LOCAL_COMMANDS = {
    "/clear", "/model", "/mcp", "/compact", "/config", "/cost", "/status",
    "/login", "/logout", "/resume", "/permissions", "/context", "/effort",
    "/fast", "/doctor", "/hooks", "/memory", "/help", "/rename", "/exit",
    "/plugin", "/agents", "/usage", "/rewind", "/export", "/add-dir",
}
EDIT_TOOLS = {"Edit", "Write", "NotebookEdit", "MultiEdit"}
# Approximate: a command that does project work, as opposed to research or
# scratch files. A scratchpad write or a mkdir is not work.
WORK_BASH_RE = re.compile(
    r"\bgit\s+(commit|push|merge|rebase|cherry-pick|reset|revert|tag|checkout\s+-b|"
    r"switch\s+-c|worktree\s+add)\b|\bgh\s+pr\s+(create|merge|edit|comment|close|ready)\b|"
    r"\b(pnpm|npm|yarn|make|docker|terraform|kubectl|cargo)\s+\w|"
    r"\bgcloud\s+(run\s+deploy|builds\s+submit|deploy)\b|\bssh\s|simulate_deployed"
)
SCRATCH_PATH_RE = re.compile(r"^(/private)?/tmp/|/scratchpad/")
WORK_MCP_RE = re.compile(
    r"__(create|update|save|delete|set|start|cancel|archive|activate|request|"
    r"register|confirm|repair|merge|send)", re.I)
WAIT_CAP_S = 4 * 3600

QUESTION_RE = re.compile(
    r"(?i)\b(should i|shall i|do you want|want me to|would you like|let me know|"
    r"please confirm|confirm\?|which (one|option|do you|should)|ok to|okay to|"
    r"go ahead\?|approve|your call|say (go|yes)|reply (go|yes)|or should|"
    r"tell me (which|if|whether)|waiting for your|need your)\b"
)
NUDGE_RE = re.compile(
    r"(?i)^\s*(continue|go on|keep going|proceed|carry on|resume|next|go|"
    r"finish( it)?|run it|do it|don'?t stop|why did you stop|what'?s next|"
    r"status\??|any update|are you (done|stuck)|продовжуй|далі)\b"
)
ACK_RE = re.compile(
    r"(?i)^\s*(y|yes|yep|yeah|yup|ok|okay|k|go ahead|sure|approved?|lgtm|fine|"
    r"agreed?|agree|confirm(ed)?|right|correct|sounds good|perfect|great|good|"
    r"\d|[a-d]|option \w+|recommended|так|да|го|давай|ок|добре)\b[\s.!,]*"
    r"(please|pls|thanks)?[\s.!]*$"
)
REMINDER_RE = re.compile(r"<system-reminder>.*?</system-reminder>", re.S)
TAG_NOISE_RE = re.compile(r"<(ide_selection|ide_opened_file)>.*?</\1>", re.S)
REJECT_TEXT = "The user doesn't want to proceed with this tool use"
AUTO_DENIAL_START = "Permission for this action was denied by the Claude Code auto mode classifier"
AUTO_REASON_RE = re.compile(r"auto mode classifier\. Reason: (?:\[([^\]]+)\]|([^.]+)\.)")
RULE_DENIAL_RE = re.compile(r"\s*Permission to use (\S+) .*?has been denied", re.S)
HOOK_RE = re.compile(r"\s*PreToolUse:\S+ hook")
HOOK_NAME_RE = re.compile(r"hook error: \[([^\]]+)\]")
TOOL_USE_MARKER = "[Request interrupted by user for tool use]"


def parse_ts(s):
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def clean(text):
    text = REMINDER_RE.sub("", text or "")
    text = TAG_NOISE_RE.sub("", text)
    return text.strip()


def as_text(value):
    if isinstance(value, list):
        return ", ".join(as_text(v) for v in value)
    return value if isinstance(value, str) else str(value or "")


def clip(text, n):
    text = as_text(text).strip()
    return text if len(text) <= n else text[: n - 1] + "…"


def tail(text, n):
    text = as_text(text).strip()
    return text if len(text) <= n else "…" + text[-(n - 1):]


def result_text(item):
    c = item.get("content")
    if isinstance(c, list):
        return "\n".join(x.get("text", "") for x in c if isinstance(x, dict))
    return str(c or "")


def input_summary(name, inp):
    if not isinstance(inp, dict):
        return clip(str(inp), 300)
    for key in ("command", "file_path", "url", "skill", "prompt", "query", "pattern"):
        if key in inp:
            return clip(f"{key}={inp[key]}", 300)
    return clip(json.dumps(inp, ensure_ascii=False), 300)


def is_work(name, inp):
    """True for a tool call that changes state (approximate)."""
    if name in EDIT_TOOLS:
        path = (inp or {}).get("file_path") or (inp or {}).get("notebook_path") or ""
        return not SCRATCH_PATH_RE.search(path)
    if name == "Bash" and isinstance(inp, dict):
        return bool(WORK_BASH_RE.search(inp.get("command") or ""))
    return bool(name and name.startswith("mcp__") and WORK_MCP_RE.search(name))


def human_prompt(r):
    """Return (kind, text) for a human prompt record, else None.

    kind is one of: typed, slash, bash, scheduled, interrupt.
    """
    if r.get("type") != "user" or r.get("isMeta") or r.get("isSidechain"):
        return None
    if r.get("isCompactSummary") or r.get("isVisibleInTranscriptOnly"):
        return None
    content = (r.get("message") or {}).get("content")
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        if any(isinstance(i, dict) and i.get("type") == "tool_result" for i in content):
            return None
        text = "\n".join(
            i.get("text", "") for i in content if isinstance(i, dict) and i.get("type") == "text"
        )
    else:
        return None
    text = clean(text)
    if not text:
        return None
    origin = r.get("origin") if isinstance(r.get("origin"), dict) else {}
    # A scheduled task fires as a task notification; check it before the origin filter.
    if text.startswith("<scheduled-task") or origin.get("subkind") == "scheduled-trigger":
        return ("scheduled", text)
    if origin.get("kind") not in (None, "human"):
        return None
    if text.startswith("[Request interrupted by user"):
        return ("interrupt", text)
    if text.startswith(("<task-notification", "<local-command-std", "Caveat:",
                        "<ci-monitor-event", "<bash-stdout>", "<bash-stderr>")):
        return None
    if text.startswith("<bash-input>"):
        return ("bash", re.sub(r"</?bash-input>", "", text).strip())
    if "<command-name>" in text[:200]:
        m = re.search(r"<command-name>([^<]+)</command-name>", text)
        cmd = m.group(1).strip().split()[0] if m and m.group(1).strip() else ""
        if cmd in LOCAL_COMMANDS:
            return None
        args = re.search(r"<command-args>(.*?)</command-args>", text, re.S)
        return ("slash", f"{cmd} {args.group(1).strip() if args else ''}".strip())
    return ("typed", text)


def reply_hint(text):
    stripped = (text or "").strip()
    first = stripped.splitlines()[0] if stripped else ""
    if len(stripped) <= 120 and NUDGE_RE.match(first):
        return "continue_nudge"
    if len(stripped) <= 80 and ACK_RE.match(first):
        return "short_ack"
    return None


def asked_question(text):
    t = (text or "").strip()
    if not t:
        return False
    if QUESTION_RE.search(t[-600:]):
        return True
    return "?" in t[-250:]


def parse_auq_answers(text, tur):
    if isinstance(tur, dict) and isinstance(tur.get("answers"), dict):
        return tur["answers"]
    answers = {}
    for q, a in re.findall(r'"(.+?)"="(.*?)"(?:, |\. You can)', text or "", re.S):
        answers[q] = a
    return answers


def session_files(root, include, exclude, since):
    inc = re.compile(include) if include else None
    exc = re.compile(exclude) if exclude else None
    found = []
    for path in glob.glob(os.path.join(root, "*", "*.jsonl")):
        project = os.path.basename(os.path.dirname(path))
        if inc and not inc.search(project):
            continue
        if exc and exc.search(project):
            continue
        mtime = datetime.fromtimestamp(os.path.getmtime(path), tz=timezone.utc)
        if since and mtime < since:
            continue
        found.append((os.path.getsize(path), project, path))
    # The larger copy first, so that shared records belong to the full session.
    for _, project, path in sorted(found, reverse=True):
        yield project, path


def short_project(project):
    p = project.replace("-Users-vitalii-kotivskyi", "~").replace("-workspace-", "/")
    p = re.sub(r"--claude-worktrees-.*$", " (worktree)", p)
    p = re.sub(r"--worktree-.*$", " (worktree)", p)
    return p


def analyze_session(project, path, since, until, seen_uuids, include_scheduled=False):
    events = []
    sess = {
        "session_id": os.path.splitext(os.path.basename(path))[0],
        "project": short_project(project),
        "path": path,
        "title": None,
        "entrypoints": set(),
        "cwd": None,
        "branch": None,
        "start": None,
        "end": None,
        "human_prompts": 0,
        "skills": Counter(),
        "tool_calls": 0,
        "work_calls": 0,
    }
    state = {"dup": False, "rec_ts": None}
    pending = {}
    turn = -1
    last_asst_text = ""
    last_asst_ts = None
    prev_turn_calls = 0
    pending_interrupt = None
    just_rejected = False
    seen_queue = set()

    def in_window(t):
        if t is None:
            return True
        return not ((since and t < since) or (until and t >= until))

    def emit(kind, ts, **fields):
        if state["dup"] or not in_window(parse_ts(ts)):
            return None
        t = parse_ts(ts)
        ev = {
            "type": kind,
            "ts": ts,
            "session_id": sess["session_id"],
            "project": sess["project"],
            "turn": turn,
            "tool_calls_before": sess["tool_calls"],
            "work_calls_before": sess["work_calls"],
            "mid_run": sess["work_calls"] > 0,
        }
        if sess["start"] and t:
            ev["min_since_start"] = round((t - sess["start"]).total_seconds() / 60, 1)
        ev.update(fields)
        events.append(ev)
        return ev

    try:
        fh = open(path, errors="ignore")
    except OSError:
        return None, []
    with fh:
        for line in fh:
            try:
                r = json.loads(line)
            except ValueError:
                continue
            uuid = r.get("uuid")
            state["dup"] = bool(uuid and uuid in seen_uuids)
            if uuid:
                seen_uuids.add(uuid)
            rtype = r.get("type")
            ts = r.get("timestamp")
            t = parse_ts(ts)
            if t:
                sess["start"] = sess["start"] or t
                sess["end"] = t
            if rtype == "custom-title":
                sess["title"] = r.get("customTitle") or r.get("title") or sess["title"]
                continue
            if rtype == "queue-operation":
                # A queued message that the agent absorbs mid-turn is a human
                # message sent while the agent works. A dequeued message
                # becomes a normal prompt and is counted as a follow_up.
                content = clean(r.get("content") or "")
                if (r.get("operation") == "remove" and r.get("reason") == "absorbed_mid_turn"
                        and content and not content.startswith("<") and content not in seen_queue):
                    seen_queue.add(content)
                    emit("mid_run_message", ts, text=clip(content, 600),
                         agent_text_before=tail(last_asst_text, 500))
                continue
            if r.get("isSidechain"):
                continue
            if rtype == "user":
                if r.get("entrypoint"):
                    sess["entrypoints"].add(r["entrypoint"])
                sess["cwd"] = sess["cwd"] or r.get("cwd")
                sess["branch"] = r.get("gitBranch") or sess["branch"]
                hp = human_prompt(r)
                if hp:
                    kind, text = hp
                    if kind == "interrupt":
                        # A rejected tool or a dismissed question writes this
                        # marker too; the rejection is already an event.
                        if not (just_rejected and text.startswith(TOOL_USE_MARKER)):
                            pending_interrupt = emit(
                                "user_interrupt", ts, marker=clip(text, 120),
                                agent_text_before=tail(last_asst_text, 600))
                        just_rejected = False
                        continue
                    turn += 1
                    if not state["dup"] and in_window(t):
                        sess["human_prompts"] += 1
                    if turn == 0:
                        sess["first_prompt"] = clip(text, 400)
                        sess["first_prompt_kind"] = kind
                    else:
                        wait = (t - last_asst_ts).total_seconds() if (t and last_asst_ts) else None
                        emit(
                            "follow_up", ts, prompt_kind=kind,
                            queued=(r.get("promptSource") == "queued"),
                            reply=clip(text, 700), reply_hint=reply_hint(text),
                            agent_asked=asked_question(last_asst_text),
                            agent_text_before=tail(last_asst_text, 900),
                            wait_s=round(wait) if wait is not None else None,
                            prev_turn_tool_calls=prev_turn_calls,
                            after_interrupt=pending_interrupt is not None)
                        if pending_interrupt is not None:
                            pending_interrupt["human_said_next"] = clip(text, 500)
                    pending_interrupt = None
                    just_rejected = False
                    prev_turn_calls = 0
                    last_asst_text = ""
                    continue
                content = (r.get("message") or {}).get("content")
                if not isinstance(content, list):
                    continue
                for item in content:
                    if not isinstance(item, dict) or item.get("type") != "tool_result":
                        continue
                    tu = pending.pop(item.get("tool_use_id"), None)
                    if not tu:
                        continue
                    name, inp, t0, ctx = tu
                    text = result_text(item)
                    head = text.lstrip()
                    tur = r.get("toolUseResult")
                    wait = (t - t0).total_seconds() if (t and t0) else None
                    rejected = head.startswith(REJECT_TEXT)
                    if name == "AskUserQuestion":
                        qs = (inp or {}).get("questions") or []
                        answers = parse_auq_answers(text, tur)
                        offered_q = picked_q = 0
                        for q in qs:
                            if not any("recommended" in (o.get("label") or "").lower()
                                       for o in (q.get("options") or [])):
                                continue
                            if rejected:
                                continue
                            offered_q += 1
                            ans = answers.get(q.get("question"))
                            if ans is None and len(qs) == 1 and len(answers) == 1:
                                ans = next(iter(answers.values()))
                            if "recommended" in as_text(ans).lower():
                                picked_q += 1
                        emit(
                            "ask_user_question", ts,
                            questions=[{
                                "header": q.get("header"),
                                "question": clip(q.get("question"), 400),
                                "options": [clip(o.get("label"), 80) for o in (q.get("options") or [])],
                                "multiSelect": q.get("multiSelect", False),
                            } for q in qs],
                            answers={clip(k, 200): clip(v, 300) for k, v in answers.items()},
                            dismissed=rejected,
                            offered_recommended=offered_q > 0,
                            picked_recommended=picked_q > 0,
                            rec_offered_q=offered_q,
                            rec_picked_q=picked_q,
                            wait_s=round(wait) if wait is not None else None,
                            agent_text_before=tail(ctx, 700))
                    elif name == "ExitPlanMode":
                        approved = "User has approved your plan" in text
                        emit("exit_plan_mode", ts, approved=approved,
                             feedback=None if approved else clip(text, 500),
                             plan=clip((inp or {}).get("plan", ""), 400),
                             wait_s=round(wait) if wait is not None else None)
                    elif rejected:
                        emit("user_rejected_tool", ts, tool=name,
                             input=input_summary(name, inp), result=clip(text, 400),
                             wait_s=round(wait) if wait is not None else None,
                             agent_text_before=tail(ctx, 400))
                    elif head.startswith(AUTO_DENIAL_START):
                        m = AUTO_REASON_RE.search(text)
                        emit("auto_mode_denial", ts, tool=name,
                             reason=(m.group(1) or m.group(2)).strip() if m else None,
                             input=input_summary(name, inp),
                             agent_text_before=tail(ctx, 400))
                    elif item.get("is_error") and RULE_DENIAL_RE.match(text):
                        emit("rule_denial", ts, tool=name, input=input_summary(name, inp),
                             result=clip(text, 300))
                    elif item.get("is_error") and HOOK_RE.match(text):
                        m = HOOK_NAME_RE.search(text)
                        hook = m.group(1) if m else clip(text.split("hook error:", 1)[-1], 60)
                        emit("hook_block", ts, tool=name, input=input_summary(name, inp),
                             hook=hook, result=clip(text, 400))
                    if rejected:
                        just_rejected = True
                continue
            if rtype == "assistant":
                just_rejected = False
                msg = r.get("message") or {}
                for item in msg.get("content") or []:
                    if not isinstance(item, dict):
                        continue
                    if item.get("type") == "text" and item.get("text", "").strip():
                        last_asst_text = item["text"]
                        last_asst_ts = t or last_asst_ts
                    elif item.get("type") == "tool_use":
                        name = item.get("name")
                        inp = item.get("input")
                        sess["tool_calls"] += 1
                        prev_turn_calls += 1
                        if is_work(name, inp):
                            sess["work_calls"] += 1
                        if name == "Skill" and isinstance(inp, dict) and inp.get("skill"):
                            sess["skills"][inp["skill"]] += 1
                        pending[item.get("id")] = (name, inp, t, last_asst_text)
                        last_asst_ts = t or last_asst_ts
    if not sess["entrypoints"] & HUMAN_ENTRYPOINTS:
        return None, []
    if sess.get("first_prompt_kind") == "scheduled" and not include_scheduled:
        # A scheduled task (for example this weekly review) has no human at
        # the start; it would inflate the count of sessions without a stop.
        return None, []
    if until and sess["start"] and sess["start"] >= until:
        return None, []
    if since and sess["end"] and sess["end"] < since:
        return None, []
    if sess["human_prompts"] == 0 and not events:
        # No human activity in the window (or a copy of a session read already).
        return None, []
    return sess, events


def pct(values, q):
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, int(len(values) * q))]


def summarize(sessions, events, since, until):
    by_type = Counter(e["type"] for e in events)
    auq = [e for e in events if e["type"] == "ask_user_question"]
    auq_mid = [e for e in auq if e["mid_run"]]
    fu = [e for e in events if e["type"] == "follow_up"]
    fu_asked = [e for e in fu if e["agent_asked"]]
    acks = [e for e in fu if e["reply_hint"] == "short_ack"]
    nudges = [e for e in fu if e["reply_hint"] == "continue_nudge" and not e["agent_asked"]]
    plans = [e for e in events if e["type"] == "exit_plan_mode"]
    stops = auq + plans + fu_asked
    waits = [min(e["wait_s"], WAIT_CAP_S) for e in stops if e.get("wait_s") is not None]
    raw_waits = [e["wait_s"] for e in stops if e.get("wait_s") is not None]
    per_session = Counter(e["session_id"] for e in stops)
    n_sess = len(sessions)
    zero = sum(1 for s in sessions if per_session[s["session_id"]] == 0 and s["human_prompts"] > 0)
    rec_offered = sum(e.get("rec_offered_q", 0) for e in auq)
    rec_picked = sum(e.get("rec_picked_q", 0) for e in auq)
    by_project = defaultdict(Counter)
    for e in events:
        by_project[e["project"]][e["type"]] += 1
    for s in sessions:
        by_project[s["project"]]["sessions"] += 1
    denial_reasons = Counter(e.get("reason") for e in events if e["type"] == "auto_mode_denial")
    skill_stops = Counter()
    for s in sessions:
        n = per_session[s["session_id"]]
        for sk in s["skills"]:
            skill_stops[sk] += n
    return {
        "window": {"since": since.isoformat() if since else None,
                   "until": until.isoformat() if until else None},
        "sessions": n_sess,
        "human_prompts": sum(s["human_prompts"] for s in sessions),
        "events_by_type": dict(by_type),
        "kpi": {
            "agent_stops": len(stops),
            "agent_stops_per_session": round(len(stops) / n_sess, 2) if n_sess else None,
            "sessions_without_agent_stop": zero,
            "ask_user_question": len(auq),
            "ask_user_question_mid_run": len(auq_mid),
            "recommended_offered": rec_offered,
            "recommended_picked": rec_picked,
            "recommended_pick_rate": round(rec_picked / rec_offered, 2) if rec_offered else None,
            "plan_approvals": len(plans),
            "follow_ups": len(fu),
            "follow_ups_after_agent_question": len(fu_asked),
            "bash_input_follow_ups": sum(1 for e in fu if e.get("prompt_kind") == "bash"),
            "short_ack_replies": len(acks),
            "continue_nudges_without_question": len(nudges),
            "mid_run_messages": by_type.get("mid_run_message", 0),
            "user_interrupts": by_type.get("user_interrupt", 0),
            "permission_rejections": by_type.get("user_rejected_tool", 0),
            "auto_mode_denials": by_type.get("auto_mode_denial", 0),
            "rule_denials": by_type.get("rule_denial", 0),
            "hook_blocks": by_type.get("hook_block", 0),
            "stop_wait_p50_s": pct(raw_waits, 0.5),
            "stop_wait_p90_s": pct(raw_waits, 0.9),
            "stop_wait_sum_h_capped": round(sum(waits) / 3600, 1),
        },
        "auto_mode_denial_reasons": dict(denial_reasons.most_common()),
        "by_project": {k: dict(v) for k, v in sorted(by_project.items(), key=lambda x: -x[1]["sessions"])},
        "stops_by_skill_in_session": dict(skill_stops.most_common(25)),
        "top_sessions": [
            {"session_id": sid, "stops": n,
             "title": next((s["title"] for s in sessions if s["session_id"] == sid), None),
             "project": next((s["project"] for s in sessions if s["session_id"] == sid), None)}
            for sid, n in per_session.most_common(15)
        ],
    }


def summary_md(summary):
    k = summary["kpi"]
    w = summary["window"]
    lines = [
        f"# Interruption KPIs {w['since'][:10] if w['since'] else 'all'} → {w['until'][:10] if w['until'] else 'now'}",
        "",
        f"Sessions: {summary['sessions']} · human prompts: {summary['human_prompts']}",
        "",
        "| KPI | Value |",
        "|---|---|",
    ]
    for key, val in k.items():
        lines.append(f"| {key} | {val} |")
    lines += ["", "## Auto-mode denial reasons", "", "| Reason | Count |", "|---|---|"]
    for key, val in summary["auto_mode_denial_reasons"].items():
        lines.append(f"| {key} | {val} |")
    lines += ["", "## By project", "", "| Project | Sessions | AUQ | Follow-ups | Plans | Denials |", "|---|---|---|---|---|---|"]
    for p, c in summary["by_project"].items():
        lines.append(f"| {p} | {c.get('sessions', 0)} | {c.get('ask_user_question', 0)} | "
                     f"{c.get('follow_up', 0)} | {c.get('exit_plan_mode', 0)} | {c.get('auto_mode_denial', 0)} |")
    lines += ["", "## Agent stops by skill used in the session", "", "| Skill | Stops |", "|---|---|"]
    for sk, n in summary["stops_by_skill_in_session"].items():
        lines.append(f"| {sk} | {n} |")
    lines += ["", "## Sessions with the most agent stops", "", "| Session | Project | Title | Stops |", "|---|---|---|---|"]
    for s in summary["top_sessions"]:
        lines.append(f"| {s['session_id'][:8]} | {s['project']} | {s['title'] or ''} | {s['stops']} |")
    return "\n".join(lines) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=DEFAULT_ROOT, help="Claude projects folder")
    ap.add_argument("--since", help="UTC date YYYY-MM-DD (default: 7 days ago)")
    ap.add_argument("--until", help="UTC date YYYY-MM-DD, exclusive (default: none)")
    ap.add_argument("--days", type=int, default=7, help="window length when --since is not set")
    ap.add_argument("--include", help="regex on the project folder name")
    ap.add_argument("--exclude", default=DEFAULT_EXCLUDE, help="regex on the project folder name")
    ap.add_argument("--skip-session", action="append", default=[],
                    help="session id to skip (repeatable); $CLAUDE_CODE_SESSION_ID is always skipped")
    ap.add_argument("--include-scheduled", action="store_true",
                    help="keep sessions that a scheduled task started (default: skip them)")
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()

    if args.since:
        since = datetime.fromisoformat(args.since).replace(tzinfo=timezone.utc)
    else:
        since = datetime.now(timezone.utc) - timedelta(days=args.days)
    until = datetime.fromisoformat(args.until).replace(tzinfo=timezone.utc) if args.until else None

    os.makedirs(args.out_dir, exist_ok=True)
    # The session that runs this script must not count itself.
    skip = set(args.skip_session)
    if os.environ.get("CLAUDE_CODE_SESSION_ID"):
        skip.add(os.environ["CLAUDE_CODE_SESSION_ID"])
    sessions, events, seen_uuids, seen_ids = [], [], set(), set()
    for project, path in session_files(args.root, args.include, args.exclude, since):
        sid = os.path.splitext(os.path.basename(path))[0]
        if sid in skip:
            continue
        sess, evs = analyze_session(project, path, since, until, seen_uuids, args.include_scheduled)
        events.extend(evs)
        if sess and sid not in seen_ids:
            seen_ids.add(sid)
            sessions.append(sess)

    events.sort(key=lambda e: e.get("ts") or "")
    with open(os.path.join(args.out_dir, "events.jsonl"), "w") as fh:
        for i, e in enumerate(events):
            e["id"] = f"E{i:04d}"
            fh.write(json.dumps(e, ensure_ascii=False) + "\n")
    with open(os.path.join(args.out_dir, "sessions.jsonl"), "w") as fh:
        for s in sorted(sessions, key=lambda s: s["start"] or datetime.min.replace(tzinfo=timezone.utc)):
            out = dict(s)
            out["entrypoints"] = sorted(s["entrypoints"])
            out["skills"] = dict(s["skills"].most_common())
            out["start"] = s["start"].isoformat() if s["start"] else None
            out["end"] = s["end"].isoformat() if s["end"] else None
            fh.write(json.dumps(out, ensure_ascii=False) + "\n")
    summary = summarize(sessions, events, since, until)
    with open(os.path.join(args.out_dir, "summary.json"), "w") as fh:
        json.dump(summary, fh, indent=2, ensure_ascii=False)
    with open(os.path.join(args.out_dir, "summary.md"), "w") as fh:
        fh.write(summary_md(summary))
    print(json.dumps({"sessions": len(sessions), "events": len(events),
                      "events_by_type": summary["events_by_type"],
                      "out_dir": args.out_dir}, indent=2))


if __name__ == "__main__":
    sys.exit(main())
