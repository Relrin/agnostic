"""POST /agnostic/v1/knowledge/crawl: the website reader gets the requested depth and page cap, the row is
processed in the background like AgentOS's own URL ingest, and knowledge:write is required."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

import pytest
from agno.db.sqlite import SqliteDb
from agno.knowledge.knowledge import Knowledge
from fastapi.testclient import TestClient

from agnostic_bridge import SCOPE_MAPPINGS, _knowledge, install
from tests.conftest import make_os

CRAWL = "/agnostic/v1/knowledge/crawl"


@pytest.fixture
def processed(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    async def fake_process(knowledge: Knowledge, content: Any, reader_id: Any, chunker: Any, *_: Any) -> None:
        calls.append({"content": content, "chunker": chunker})

    monkeypatch.setattr(_knowledge, "process_content", fake_process)
    return calls


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    knowledge = Knowledge(name="help_center", contents_db=SqliteDb(db_file=str(tmp_path / "kb.db")))
    return TestClient(install(make_os(knowledge=[knowledge])))


def _has_bs4() -> bool:
    return importlib.util.find_spec("bs4") is not None


needs_bs4 = pytest.mark.skipif(not _has_bs4(), reason="the website reader needs beautifulsoup4")


@needs_bs4
def test_follows_links_to_the_requested_depth(client: TestClient, processed: list[dict[str, Any]]) -> None:
    response = client.post(
        CRAWL,
        json={"url": "https://help.example.com/billing/", "levels": 2, "max_pages": 20, "chunker": "MarkdownChunker"},
    )

    assert response.status_code == 202, response.text
    assert response.json()["status"] == "processing"
    [call] = processed
    reader = call["content"].reader
    assert (reader.max_depth, reader.max_links) == (3, 20)
    assert call["content"].url == "https://help.example.com/billing/"
    assert call["content"].id == response.json()["id"]
    assert call["chunker"] == "MarkdownChunker"


@needs_bs4
def test_zero_levels_reads_one_page(client: TestClient, processed: list[dict[str, Any]]) -> None:
    assert client.post(CRAWL, json={"url": "https://help.example.com/", "levels": 0}).status_code == 202
    assert processed[0]["content"].reader.max_depth == 1


@pytest.mark.parametrize("body", [{"url": "ftp://example.com/a"}, {"url": "https://example.com", "levels": 9}])
def test_rejects_other_schemes_and_deep_crawls(client: TestClient, processed: list[dict[str, Any]], body: dict) -> None:
    assert client.post(CRAWL, json=body).status_code == 422
    assert processed == []


@pytest.mark.skipif(_has_bs4(), reason="beautifulsoup4 is installed")
def test_without_beautifulsoup_the_route_says_so(client: TestClient, processed: list[dict[str, Any]]) -> None:
    response = client.post(CRAWL, json={"url": "https://help.example.com/"})
    assert response.status_code == 501
    assert "beautifulsoup4" in response.json()["detail"]
    assert processed == []


def test_needs_knowledge_write() -> None:
    assert SCOPE_MAPPINGS[f"POST {CRAWL}"] == ["knowledge:write"]
