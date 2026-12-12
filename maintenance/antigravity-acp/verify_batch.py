"""LD #16: exercise the installed provider boundary, without a Google account."""
import json
from copy import deepcopy
from dataclasses import replace

from antigravity_acp_mcp.matcher import classify, handoff_plans, view_after
from antigravity_acp_mcp.parked_mcp import ParkedCall
from ._support import SYS, asst, events, make_conv

PARENT = {"name": "tool_call", "arguments": {"calls": [
    {"name": "lookup", "arguments": {"k": "a"}},
    {"name": "lookup", "arguments": {"k": "b"}},
    {"name": "lookup", "arguments": {"k": "c"}},
]}}
TOOLS = [{"type": "function", "function": {"name": "tool_call", "description": "synthetic",
          "parameters": {"type": "object", "properties": {"calls": {"type": "array"}}}}}]
BASE = [SYS, {"role": "user", "content": "synthetic batch"}]


def expand(calls):
    # Exercise LD's actual normalization and ID logic, not a second copy in the test.
    from agent.tool_call_batches import expand_local_tool_batches
    from agent.transports.types import ToolCall

    out = expand_local_tool_batches([ToolCall(
        id=c.id, name=c.name, arguments=json.dumps(c.arguments, ensure_ascii=False)
    ) for c in calls])
    msg = asst(calls)
    msg["tool_calls"] = [{"id": c.id, "type": "function", "function": {
        "name": c.function.name, "arguments": c.function.arguments,
    }} for c in out]
    tail = [{"role": "tool", "tool_call_id": c.id, "content": json.dumps({"index": i})}
            for i, c in enumerate(out)]
    return [*BASE, msg, *reversed(tail)]


def test_real_split_one_prompt(tmp_path):
    conv, log = make_conv(tmp_path, [[{"call": PARENT}, {"text": "done"}]])
    try:
        first = conv.run(BASE, TOOLS, "m")
        rows = expand(first["tool_calls"])
        assert len(rows) == len(BASE) + 4
        decision = classify(rows, conv.view)
        assert decision.kind == "resume_held"
        rows[-2]["content"] = '{"error":"denied"}'
        assert conv.run(rows, TOOLS, "m")["text"] == "done"
        seen = events(log)
        assert len([e for e in seen if e["ev"] == "prompt"]) == 1
        assert [json.loads(e["text"]) for e in seen if e["ev"] == "answer"] == [
            {"results": [{"index": 0}, {"error": "denied"}, {"index": 2}]}
        ]
    finally:
        conv.close()


def test_incomplete_or_different_turn_never_resumes(tmp_path):
    conv, _ = make_conv(tmp_path, [[{"call": PARENT}, {"text": "done"}]])
    try:
        rows = expand(conv.run(BASE, TOOLS, "m")["tool_calls"])
        view = conv.view
        assert classify(rows, view).kind == "resume_held"
        cases = [rows[:-1], rows + [rows[-1]], rows + [BASE[-1]], rows[1:]]
        for bad in ("parent", "extra", "child", "args", "name", "repeat", "order", "context", "content"):
            change = deepcopy(rows)
            calls = change[2]["tool_calls"]
            if bad == "parent":
                change = change[:3] + [change[-1]]
                del calls[1:]
            elif bad == "extra":
                calls.append({**calls[-1], "id": "another"})
                change.append({**rows[-1], "tool_call_id": "another"})
            elif bad == "child":
                calls[1]["id"] = change[-2]["tool_call_id"] = "another"
            elif bad == "args":
                calls[0]["function"]["arguments"] = calls[1]["function"]["arguments"]
            elif bad == "name":
                calls[1]["function"]["name"] = "other"
            elif bad == "repeat":
                calls[2]["id"] = calls[1]["id"]
            elif bad == "order":
                calls[1], calls[2] = calls[2], calls[1]
            elif bad == "context":
                change[1]["content"] = "different"
            else:
                del change[-1]["content"]
            cases.append(change)
        for item in cases:
            assert classify(item, view).kind != "resume_held"
        conv.close()
        assert classify(rows, conv.view).kind != "resume_held"
    finally:
        conv.close()


def planned(calls):
    base = view_after(BASE, handed_out=tuple(c.id for c in calls), live=True)
    return replace(base, batch_plans=handoff_plans(calls))


def test_mixed_batch_rejects_changed_sibling_and_preserves_inline_images():
    calls = [ParkedCall(**PARENT), ParkedCall("fetch", {"k": 2}), ParkedCall(**PARENT)]
    rows = expand(calls)
    view = planned(calls)
    pic = {"type": "image", "mimeType": "image/png", "data": "YQ=="}
    rows[-1]["content"] = [pic]
    decision = classify(rows, view)
    assert decision.kind == "resume_held"
    assert decision.tool_results[calls[0].id][1] == pic
    assert json.loads(decision.tool_results[calls[1].id]) == {"index": 3}
    assert json.loads(decision.tool_results[calls[2].id]) == {"results": [{"index": i} for i in range(4, 7)]}
    rows[2]["tool_calls"][3]["function"]["arguments"] = '{"k": 3}'
    assert classify(rows, view).kind == "replay"


def test_unsplit_and_invalid_batches_keep_the_parent_result():
    for entries in (
        [{"name": "lookup"}],
        [{"name": "connectors__a__fetch"}, {"name": "connectors__a__find"}],
        [{"name": "lookup"}, {"name": "tool_call"}],
        [{"name": "lookup"}, {"name": "lookup", "arguments": "null"}],
        [{"name": "lookup"}] * 11,
    ):
        parent = ParkedCall("tool_call", {"calls": entries})
        rows = expand([parent])
        assert len(rows[2]["tool_calls"]) == 1
        decision = classify(rows, planned([parent]))
        assert decision.kind == "resume_held"
        assert decision.tool_results[parent.id] == rows[-1]["content"]


def test_ld_expansion_sizes_string_arguments_and_duplicate_results():
    for n in range(2, 11):
        items = [{"name": "lookup", "arguments": json.dumps({"k": i, "v": "\u540d"})} for i in range(n)]
        batch = ParkedCall("tool_call", {"calls": json.dumps(items)})
        view = planned([batch])
        rows = expand([batch])
        decision = classify(rows, view)
        assert decision.kind == "resume_held"
        assert json.loads(decision.tool_results[batch.id]) == {"results": [{"index": i} for i in range(n)]}
        rows[-1] = rows[-2]
        assert classify(rows, view).kind == "replay"
