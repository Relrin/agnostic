"""POST /agnostic/v1/files/write and /files/folders: writes land in the namespace's store, caps and path rules hold,
and filesystem:write is required."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest
from agno.agent import Agent
from agno.fs import FileSystem
from agno.fs.local import LocalFileSystem
from agno.os.authz import Authorization
from fastapi.testclient import TestClient

from agnostic_bridge import SCOPE_MAPPINGS, install
from tests.coding_support import ScriptedModel
from tests.conftest import OS_ID, make_os

WRITE = "/agnostic/v1/files/write"
FOLDERS = "/agnostic/v1/files/folders"


@pytest.fixture
def store(tmp_path: Path) -> FileSystem:
    return FileSystem(backend=LocalFileSystem(tmp_path / "fs"), namespace="workspace", max_file_bytes=64)


def _client(store: FileSystem, **kwargs: object) -> TestClient:
    writer = Agent(id="report-writer", name="report-writer", model=ScriptedModel(), filesystem=store)
    return TestClient(install(make_os(agents=[writer], **kwargs)))


def test_writes_a_file_into_the_namespace(store: FileSystem) -> None:
    client = _client(store)

    response = client.post(WRITE, json={"namespace": "workspace", "path": "reports/notes.md", "content": "# Notes"})

    assert response.status_code == 201, response.text
    assert (response.json()["path"], response.json()["size_bytes"]) == ("reports/notes.md", 7)
    assert store.read("reports/notes.md") == "# Notes"


def test_refuses_to_replace_unless_asked(store: FileSystem) -> None:
    client = _client(store)
    body = {"namespace": "workspace", "path": "a.md", "content": "one"}
    assert client.post(WRITE, json=body).status_code == 201

    assert client.post(WRITE, json={**body, "content": "two"}).status_code == 409
    assert client.post(WRITE, json={**body, "content": "two", "overwrite": True}).status_code == 201
    assert store.read("a.md") == "two"


@pytest.mark.parametrize("path", ["../escape.md", "reports/../../x.md", "a\\b.md", "reports/", "bad\x00name"])
def test_rejects_paths_outside_the_grammar(store: FileSystem, path: str) -> None:
    response = _client(store).post(WRITE, json={"namespace": "workspace", "path": path, "content": "x"})
    assert response.status_code == 400, response.text


def test_keeps_the_per_file_cap(store: FileSystem) -> None:
    response = _client(store).post(WRITE, json={"namespace": "workspace", "path": "big.txt", "content": "x" * 65})
    assert response.status_code == 413


def test_an_unknown_namespace_is_not_found(store: FileSystem) -> None:
    response = _client(store).post(WRITE, json={"namespace": "elsewhere", "path": "a.md", "content": "x"})
    assert response.status_code == 404


def test_a_folder_is_a_marker_file_and_lists(store: FileSystem) -> None:
    client = _client(store)

    created = client.post(FOLDERS, json={"namespace": "workspace", "path": "exports/invoices"})
    again = client.post(FOLDERS, json={"namespace": "workspace", "path": "exports/invoices"})
    listing = client.get("/filesystem/entries", params={"namespace": "workspace", "directory": "exports"})

    assert created.status_code == 201, created.text
    assert created.json()["path"] == "exports/invoices/.keep"
    assert again.status_code == 409
    assert "exports/invoices already exists" in again.json()["detail"]
    assert [entry["path"] for entry in listing.json()["entries"]] == ["exports/invoices"]


def test_needs_filesystem_write(store: FileSystem, key_pair: tuple[str, str], mint: Callable[..., str]) -> None:
    assert SCOPE_MAPPINGS[f"POST {WRITE}"] == ["filesystem:write"]
    assert SCOPE_MAPPINGS[f"POST {FOLDERS}"] == ["filesystem:write"]
    authorization = Authorization(
        verification_keys=[key_pair[1]], algorithm="RS256", verify_audience=True, audience=OS_ID
    )
    client = _client(store, authorization=authorization)
    body = {"namespace": "workspace", "path": "a.md", "content": "x"}

    def as_(scopes: list[str]) -> dict[str, str]:
        return {"Authorization": f"Bearer {mint(scopes)}"}

    denied = client.post(WRITE, json=body, headers=as_(["filesystem:read", "agents:read"]))
    allowed = client.post(WRITE, json=body, headers=as_(["filesystem:write", "agents:read"]))

    assert denied.status_code == 403
    assert allowed.status_code == 201, allowed.text
