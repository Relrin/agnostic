"""Writes from the context pages against a fake AgentOS with agnostic-bridge: uploading files and creating folders in
an agent filesystem (scope, path checks, size and text limits, audit) and crawling a URL into a knowledge base."""

from collections.abc import AsyncIterator, Awaitable

import httpx
import pytest

from tests.api.test_context import audit_actions
from tests.api.test_instances_gateway import connect, invite_operator
from tests.support.fake_agentos import FakeAgentOS
from tests.support.stack import Stack, running_stack

BASE = "/api/v1/instances/prod-agentos"


@pytest.fixture
async def stack(sqlite_database: str, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Stack]:
    monkeypatch.setenv("AGNOSTIC_APPROVALS__POLL_SECONDS", "0")
    monkeypatch.setenv("AGNOSTIC_OBSERVE__WARM_CRON", "")
    monkeypatch.setenv("AGNOSTIC_SEARCH__REINDEX_CRON", "")
    monkeypatch.setenv("AGNOSTIC_CONTEXT__MAX_UPLOAD_BYTES", "1000")
    async with running_stack(sqlite_database) as running:
        yield running


async def _with_bridge(stack: Stack) -> tuple[httpx.AsyncClient, FakeAgentOS, dict[str, str]]:
    owner = await stack.owner()
    fake = stack.runtime("prod.agentos.test")
    fake.bridge = True
    fake.bridge_file_writes = True
    fake.bridge_crawl = True
    instance = await connect(owner, fake)
    return owner, fake, instance


def _upload(client: httpx.AsyncClient, files: list[tuple[str, bytes]], **form: str) -> Awaitable[httpx.Response]:
    return client.post(
        f"{BASE}/files/uploads",
        data={"namespace": "workspace", **form},
        files=[("files", (name, data, "text/markdown")) for name, data in files],
    )


async def test_uploads_files_into_a_folder_and_audits_them(stack: Stack) -> None:
    owner, fake, _ = await _with_bridge(stack)

    support = (await owner.get(f"{BASE}/files/write-support")).json()
    assert support == {"writable": True, "reason": None, "max_upload_bytes": 1000, "max_upload_files": 20}

    response = await _upload(owner, [("notes.md", b"# Notes"), ("todo.txt", b"- ship")], directory="reports/daily")
    assert response.status_code == 201, response.text
    assert [(item["path"], item["error"]) for item in response.json()["files"]] == [
        ("reports/daily/notes.md", None),
        ("reports/daily/todo.txt", None),
    ]
    assert fake.written_files[("workspace", "reports/daily/notes.md")] == "# Notes"

    again = (await _upload(owner, [("notes.md", b"changed")], directory="reports/daily")).json()
    assert again["files"][0]["error"] == "reports/daily/notes.md already exists."
    replaced = await _upload(owner, [("notes.md", b"changed")], directory="reports/daily", overwrite="true")
    assert replaced.json()["files"][0]["error"] is None
    assert fake.written_files[("workspace", "reports/daily/notes.md")] == "changed"

    [latest, first] = await audit_actions(owner, "context.files.uploaded")
    assert "uploaded 2 files to workspace" in first["summary"]
    assert "reports/daily/notes.md, reports/daily/todo.txt" in first["summary"]
    assert "changed" not in str(latest)


async def test_creates_a_folder_once(stack: Stack) -> None:
    owner, fake, _ = await _with_bridge(stack)

    created = await owner.post(f"{BASE}/files/folders", json={"namespace": "workspace", "path": "exports/invoices"})
    conflict = await owner.post(f"{BASE}/files/folders", json={"namespace": "workspace", "path": "exports/invoices"})

    assert created.status_code == 201, created.text
    assert created.json()["path"] == "exports/invoices/.keep"
    assert ("workspace", "exports/invoices/.keep") in fake.written_files
    assert conflict.status_code == 409
    [event] = await audit_actions(owner, "context.files.folder_created")
    assert "created the folder exports/invoices in workspace" in event["summary"]


@pytest.mark.parametrize(
    ("directory", "name"),
    [("../outside", "a.md"), ("reports", "../../etc/passwd"), ("reports/./x", "a.md"), ("a\\b", "c.md")],
)
async def test_refuses_paths_that_climb_out(stack: Stack, directory: str, name: str) -> None:
    owner, fake, _ = await _with_bridge(stack)

    response = await _upload(owner, [(name, b"x")], directory=directory)

    assert response.status_code == 422, response.text
    assert fake.written_files == {}


async def test_refuses_folder_traversal(stack: Stack) -> None:
    owner, fake, _ = await _with_bridge(stack)
    response = await owner.post(f"{BASE}/files/folders", json={"namespace": "workspace", "path": "a/../../b"})
    assert response.status_code == 422
    assert fake.written_files == {}


async def test_refuses_large_and_binary_files(stack: Stack) -> None:
    owner, fake, _ = await _with_bridge(stack)

    too_large = await _upload(owner, [("big.txt", b"x" * 1001)])
    binary = await _upload(owner, [("image.png", b"\x89PNG\r\n\x1a\n\xff\xfe")])

    assert too_large.status_code == 413
    assert binary.status_code == 415
    assert fake.written_files == {}


async def test_writes_need_filesystem_write(stack: Stack) -> None:
    owner, fake, instance = await _with_bridge(stack)
    marcus = await invite_operator(stack, owner, instance["id"])

    support = (await marcus.get(f"{BASE}/files/write-support")).json()
    denied = await _upload(marcus, [("a.md", b"x")])
    folder = await marcus.post(f"{BASE}/files/folders", json={"namespace": "workspace", "path": "x"})

    assert support["writable"] is False
    assert "filesystem:write" in support["reason"]
    assert (denied.status_code, folder.status_code) == (403, 403)
    assert fake.written_files == {}


async def test_without_the_bridge_uploads_are_unavailable(stack: Stack) -> None:
    owner = await stack.owner()
    fake = stack.runtime("prod.agentos.test")
    await connect(owner, fake)

    support = (await owner.get(f"{BASE}/files/write-support")).json()
    response = await _upload(owner, [("a.md", b"x")])

    assert support["writable"] is False
    assert "agnostic-bridge" in support["reason"]
    assert response.status_code == 501


async def test_crawls_a_url_to_the_chosen_depth(stack: Stack) -> None:
    owner, fake, instance = await _with_bridge(stack)

    bases = (await owner.get(f"{BASE}/knowledge/bases")).json()
    started = await owner.post(
        f"{BASE}/knowledge/crawl",
        params={"knowledge_id": "kb_help"},
        json={"url": "https://help.example.com/billing/", "levels": 2, "metadata": {"source": "web"}},
    )
    bad = await owner.post(f"{BASE}/knowledge/crawl", json={"url": "file:///etc/passwd", "levels": 1})
    marcus = await invite_operator(stack, owner, instance["id"])
    denied = await marcus.post(f"{BASE}/knowledge/crawl", json={"url": "https://help.example.com/", "levels": 1})

    assert bases["crawl"] is True
    assert started.status_code == 202, started.text
    assert started.json()["status"] == "processing"
    [crawl] = fake.crawls
    assert (crawl["levels"], crawl["max_pages"], crawl["knowledge_id"]) == (2, 50, "kb_help")
    assert crawl["metadata"] == {"source": "web"}
    assert bad.status_code == 422
    assert denied.status_code == 403
