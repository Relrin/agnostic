"""Paths people type or upload into an agent filesystem: joined relative to the root, never climbing out."""

import pytest

from agnostic_context.domain.files import UnsafePathError, safe_path


def test_joins_a_folder_and_a_name() -> None:
    assert safe_path("reports/daily-brief", "notes.md") == "reports/daily-brief/notes.md"
    assert safe_path("", "notes.md") == "notes.md"
    assert safe_path("/reports//daily/", "notes.md") == "reports/daily/notes.md"


@pytest.mark.parametrize(
    "parts",
    [("..", "a.md"), ("reports", "../a.md"), ("reports/./x", "a.md"), ("a\\b", "c.md"), ("a", "b\x00.md"), ("", "")],
)
def test_refuses_what_could_escape_or_the_stores_reject(parts: tuple[str, str]) -> None:
    with pytest.raises(UnsafePathError):
        safe_path(*parts)


def test_refuses_overlong_segments() -> None:
    with pytest.raises(UnsafePathError):
        safe_path("x" * 256)
