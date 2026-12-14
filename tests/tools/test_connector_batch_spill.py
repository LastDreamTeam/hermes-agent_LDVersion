"""Keep a connector batch pageable without replaying the entire response on each request."""

import json
from pathlib import Path

import pytest

from tools import results
from tools.builtin.files.tool import read_file_tool
from tools.connectors.gateway.merge import assemble_results


def _batch(name="connectors__gmail__fetch", marker="END_OF_ARCHIVE"):
    entries = [
        {"index": 0, "name": name, "response": {"body": "x" * 63_000, "id": "保留原文"}},
        {"index": 1, "name": "connectors__gmail__fetch", "error": {"code": "TEMPORARY", "message": marker}},
    ]
    return json.dumps(assemble_results(len(entries), entries), ensure_ascii=False)


def test_large_connector_batch_spills_with_error_status_and_pageable_original(tmp_path, monkeypatch):
    monkeypatch.setenv("TERMINAL_CWD", str(tmp_path))
    monkeypatch.chdir(tmp_path)
    original = _batch()
    out = results.maybe_persist_tool_result(original, "tool_call", "batch-1")
    path = results.extract_persisted_path(out)
    assert path and len(out) < 3_000
    assert "1 failed" in out and "TEMPORARY" in out
    assert Path(path).read_bytes() == original.encode("utf-8")
    # A compact, single-line JSON result would otherwise lose everything after the per-line cap.
    first = json.loads(read_file_tool(path, limit=1, task_id="batch_archive"))
    page = json.loads(read_file_tool(path, offset=first["total_lines"] - 1, limit=2, task_id="batch_archive"))
    assert "END_OF_ARCHIVE" in page["content"]
    # Reused model IDs must never silently replace earlier receipts.
    other = results.maybe_persist_tool_result(_batch(marker="NEW"), "tool_call", "batch-1")
    assert results.extract_persisted_path(other) != path
    assert Path(path).read_bytes() == original.encode("utf-8")


def test_batch_limit_honors_profile_and_explicit_budgets():
    original = _batch()
    for config in (results.BudgetConfig(mcp_result_size=80_000),
                   results.BudgetConfig(tool_overrides={"tool_call": 80_000})):
        assert results.maybe_persist_tool_result(original, "tool_call", "batch-2", config=config) == original
    assert results.maybe_persist_tool_result(original, "tool_call", "batch-2", threshold=80_000) == original


@pytest.mark.parametrize(("name", "body"), [
    ("tool_call", _batch("terminal")),
    ("tool_call", "x" * 63_000),
    ("terminal", _batch()),
    ("tool_call", '{"error":"bad request"}'),
    ("tool_call", _batch(marker="problem" * 1_000)),
], ids=["mixed", "malformed", "other-tool", "small", "large-error"])
def test_non_connector_results_keep_normal_budgets(name, body):
    assert results.maybe_persist_tool_result(body, name, "batch-3") == body


def test_new_batch_limit_keeps_full_result_if_archive_fails(monkeypatch):
    original = _batch()
    monkeypatch.setattr(results, "_write_to_spillover", lambda *a, **kw: None)
    assert results.maybe_persist_tool_result(original, "tool_call", "batch-4") == original


def test_single_success_result_uses_the_budget_only_above_the_limit():
    entry = {"index": 0, "name": "connectors__gmail__fetch", "account": "a", "response": {"body": "a" * 64_000}}
    content = json.dumps(assemble_results(1, [entry]))
    config = results.BudgetConfig(mcp_result_size=len(content))
    assert results.maybe_persist_tool_result(content, "tool_call", "batch-5", config=config) == content
    out = results.maybe_persist_tool_result(content, "tool_call", "batch-5")
    path = results.extract_persisted_path(out)
    assert path and Path(path).read_bytes() == content.encode("utf-8")
