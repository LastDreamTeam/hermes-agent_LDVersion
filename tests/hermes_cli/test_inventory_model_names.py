"""``model_names``: a user-defined endpoint's configured per-model labels on the picker payload.

Desktop renames a row only from this field, so it must carry exactly the labels the row's own
``providers.<slug>.models.<id>.display_name`` declares and nothing that could rename another row.
"""

from __future__ import annotations

from hermes_cli.inventory import _apply_model_display_names


def _row(slug: str = "example-provider", models=("auto/claude-opus-5-5", "group/glm-5.4"), user_defined=True) -> dict:
    return {"slug": slug, "models": list(models), "is_user_defined": user_defined}


def test_configured_labels_reach_the_row():
    rows = [_row()]
    providers = {"example-provider": {"models": {
        "auto/claude-opus-5-5": {"display_name": "Claude Opus 5.5", "context_length": 1000000},
        "group/glm-5.4": {"display_name": "GLM-5.4"},
    }}}

    _apply_model_display_names(rows, providers)

    assert rows[0]["model_names"] == {"auto/claude-opus-5-5": "Claude Opus 5.5", "group/glm-5.4": "GLM-5.4"}


def test_rows_without_labels_carry_no_field():
    rows = [_row()]

    _apply_model_display_names(rows, {"example-provider": {"models": {"group/glm-5.4": {"context_length": 500000}}}})

    assert "model_names" not in rows[0]


def test_only_the_rows_own_provider_entry_is_read():
    """Another endpoint's label for the same id never renames this row; built-in rows are untouched."""
    rows = [_row(slug="example-provider"), _row(slug="openrouter", user_defined=False)]
    providers = {
        "other-lan": {"models": {"group/glm-5.4": {"display_name": "Wrong"}}},
        "openrouter": {"models": {"group/glm-5.4": {"display_name": "Also wrong"}}},
    }

    _apply_model_display_names(rows, providers)

    assert all("model_names" not in row for row in rows)


def test_labels_for_unlisted_models_are_ignored():
    rows = [_row(models=("group/glm-5.4",))]
    providers = {"example-provider": {"models": {
        "group/glm-5.4": {"display_name": "GLM-5.4"},
        "group/retired": {"display_name": "Retired"},
    }}}

    _apply_model_display_names(rows, providers)

    assert rows[0]["model_names"] == {"group/glm-5.4": "GLM-5.4"}


def test_malformed_labels_fall_back_to_the_derived_name():
    rows = [_row(models=("a", "b", "c", "d", "e"))]
    providers = {"example-provider": {"models": {
        "a": {"display_name": "  Spaced \n  Name  "},
        "b": {"display_name": "x" * 81},
        "c": {"display_name": 42},
        "d": {"display_name": "d"},
        "e": {"display_name": "bad\x00name"},
    }}}

    _apply_model_display_names(rows, providers)

    assert rows[0]["model_names"] == {"a": "Spaced Name"}


def test_a_label_two_ids_share_is_dropped_from_both():
    """Distinct ids must not collapse into one indistinguishable picker row."""
    rows = [_row(models=("group/hy4-flash-free", "group/hy4-flash-free-2", "group/glm-5.4"))]
    providers = {"example-provider": {"models": {
        "group/hy4-flash-free": {"display_name": "hy4-flash-free"},
        "group/hy4-flash-free-2": {"display_name": "hy4-flash-free"},
        "group/glm-5.4": {"display_name": "GLM-5.4"},
    }}}

    _apply_model_display_names(rows, providers)

    assert rows[0]["model_names"] == {"group/glm-5.4": "GLM-5.4"}


def test_list_shaped_models_and_bad_inputs_are_ignored():
    rows = [_row()]

    _apply_model_display_names(rows, {"example-provider": {"models": ["auto/claude-opus-5-5"]}})
    _apply_model_display_names(rows, None)

    assert "model_names" not in rows[0]
