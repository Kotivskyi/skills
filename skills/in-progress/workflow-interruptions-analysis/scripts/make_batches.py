#!/usr/bin/env python3
"""Group the events of extract_interruptions.py into session batches for LLM review.

Each batch is a JSON file with whole sessions: a session header (title, project,
first prompt, skills used) and its events in time order. A session never splits
across batches, so a reviewer sees the full arc of each conversation.

hook_block events are left out by default: they redirect tool use and do not
stop the session. Pass --keep-hooks to keep them.
"""
import argparse
import json
import os

DROP_FIELDS = {"session_id", "project"}
HEAD_FIELDS = ("turn", "min_since_start", "tool_calls_before", "work_calls_before", "wait_s")


def one_line(text):
    return " ".join(str(text or "").split())


def render_event(e):
    head = " ".join(f"{k}={e[k]}" for k in HEAD_FIELDS if e.get(k) is not None)
    out = [f"--- {e['id']} [{e['type']}] {e.get('ts', '')[:16]} {head}"]
    t = e["type"]
    if e.get("agent_text_before"):
        out.append(f"  agent_before: {one_line(e['agent_text_before'])}")
    if t == "ask_user_question":
        for q in e.get("questions") or []:
            out.append(f"  Q[{q.get('header')}]: {one_line(q.get('question'))} | options: "
                       + " / ".join(q.get("options") or []))
        for q, a in (e.get("answers") or {}).items():
            out.append(f"  A: {one_line(a)}")
        out.append(f"  recommended_offered={e.get('rec_offered_q', 0)} "
                   f"recommended_picked={e.get('rec_picked_q', 0)} dismissed={e.get('dismissed')} "
                   f"mid_run={e.get('mid_run')}")
    elif t == "follow_up":
        out.append(f"  agent_asked={e.get('agent_asked')} hint={e.get('reply_hint')} "
                   f"queued={e.get('queued')} after_interrupt={e.get('after_interrupt')} "
                   f"prev_turn_tool_calls={e.get('prev_turn_tool_calls')} kind={e.get('prompt_kind')}")
        out.append(f"  human: {one_line(e.get('reply'))}")
    elif t == "exit_plan_mode":
        out.append(f"  approved={e.get('approved')} plan: {one_line(e.get('plan'))}")
        if e.get("feedback"):
            out.append(f"  feedback: {one_line(e['feedback'])}")
    elif t == "mid_run_message":
        out.append(f"  human: {one_line(e.get('text'))}")
    elif t == "user_interrupt":
        out.append(f"  human_said_next: {one_line(e.get('human_said_next'))}")
    else:
        for k in ("tool", "reason", "hook", "input", "result"):
            if e.get(k):
                out.append(f"  {k}: {one_line(e[k])}")
    return "\n".join(out)


def render_session(i, n, b):
    skills = ", ".join(f"{k}x{v}" for k, v in (b.get("skills") or {}).items())
    out = [
        f"=== SESSION {i}/{n} id={b['session_id']} project={b.get('project')} "
        f"branch={b.get('branch')} {str(b.get('start'))[:16]} -> {str(b.get('end'))[:16]}",
        f"title: {b.get('title')}",
        f"transcript: {b.get('transcript')}",
        f"first_prompt: {one_line(b.get('first_prompt'))}",
        f"skills: {skills}",
    ]
    out += [render_event(e) for e in b["events"]]
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--run-dir", required=True, help="the --out-dir of extract_interruptions.py")
    ap.add_argument("--max-bytes", type=int, default=180_000, help="target size of one batch")
    ap.add_argument("--keep-hooks", action="store_true")
    args = ap.parse_args()

    sessions = {}
    for line in open(os.path.join(args.run_dir, "sessions.jsonl")):
        s = json.loads(line)
        sessions[s["session_id"]] = s
    by_session = {}
    for line in open(os.path.join(args.run_dir, "events.jsonl")):
        e = json.loads(line)
        if e["type"] == "hook_block" and not args.keep_hooks:
            continue
        by_session.setdefault(e["session_id"], []).append(e)

    blocks = []
    for sid, evs in by_session.items():
        s = sessions.get(sid, {})
        block = {
            "session_id": sid,
            "transcript": s.get("path"),
            "project": s.get("project"),
            "title": s.get("title"),
            "branch": s.get("branch"),
            "start": s.get("start"),
            "end": s.get("end"),
            "first_prompt": s.get("first_prompt"),
            "skills": dict(list((s.get("skills") or {}).items())[:12]),
            "events": [{k: v for k, v in e.items() if k not in DROP_FIELDS} for e in evs],
        }
        blocks.append((s.get("start") or "", block, len(json.dumps(block, ensure_ascii=False))))
    blocks.sort(key=lambda b: b[0])

    out_dir = os.path.join(args.run_dir, "batches")
    os.makedirs(out_dir, exist_ok=True)
    for name in os.listdir(out_dir):
        os.remove(os.path.join(out_dir, name))
    batches, cur, size = [], [], 0
    for _, block, n in blocks:
        if cur and size + n > args.max_bytes:
            batches.append(cur)
            cur, size = [], 0
        cur.append(block)
        size += n
    if cur:
        batches.append(cur)
    index = []
    for i, batch in enumerate(batches, 1):
        path = os.path.join(out_dir, f"batch-{i:02d}.json")
        with open(path, "w") as fh:
            json.dump({"sessions": batch}, fh, ensure_ascii=False)
        with open(path[:-5] + ".txt", "w") as fh:
            fh.write("\n\n".join(render_session(j, len(batch), b) for j, b in enumerate(batch, 1)) + "\n")
        index.append({"batch": path, "text": path[:-5] + ".txt", "sessions": len(batch),
                      "ids": [e["id"] for b in batch for e in b["events"]],
                      "events": sum(len(b["events"]) for b in batch),
                      "bytes": os.path.getsize(path[:-5] + ".txt"),
                      "lines": sum(1 for _ in open(path[:-5] + ".txt"))})
    with open(os.path.join(out_dir, "index.json"), "w") as fh:
        json.dump(index, fh, indent=2)
    print(json.dumps(index, indent=1))


if __name__ == "__main__":
    main()
