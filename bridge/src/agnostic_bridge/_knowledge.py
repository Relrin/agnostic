"""``POST /agnostic/v1/knowledge/crawl``: add a web page and the pages it links to on the same site.

AgentOS's ``POST /knowledge/content`` reads one URL with the knowledge base's default website reader, whose depth and
page cap are fixed in code. This route does the same ingest with a ``WebsiteReader`` built for the request, so a
person can say how many levels of links to follow. Everything else matches the AgentOS route: the content row,
its id (from the content hash), the owner under user isolation and the background processing, so the row shows up
in ``GET /knowledge/content`` and its status polls like any other.

- **Access**: ``knowledge:write`` (:data:`~agnostic_bridge.SCOPE_MAPPINGS`).
- **Reach**: the reader only follows links on the start page's domain, and stops after ``max_pages`` pages.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from agno.knowledge.content import Content
from agno.os.middleware.user_scope import get_scoped_user_id
from agno.os.routers.knowledge.knowledge import process_content
from agno.os.utils import get_knowledge_instance
from agno.remote.base import RemoteKnowledge
from agno.utils.string import generate_id
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request
from pydantic import BaseModel, Field, HttpUrl

if TYPE_CHECKING:
    from agno.os import AgentOS

CRAWL_PATH = "/knowledge/crawl"
MAX_LEVELS = 5
MAX_PAGES = 200


class CrawlRequest(BaseModel):
    url: HttpUrl = Field(description="The page to start from (http or https)")
    levels: int = Field(1, ge=0, le=MAX_LEVELS, description="Levels of same-site links to follow; 0 reads one page")
    max_pages: int = Field(50, ge=1, le=MAX_PAGES, description="Stop after this many pages")
    name: str | None = Field(None, max_length=500, description="Content name; the URL when empty")
    description: str | None = Field(None, max_length=5000)
    metadata: dict[str, Any] | None = Field(None, description="Metadata stored with the content row")
    chunker: str | None = Field(None, description="Chunking strategy, as /knowledge/config lists them")


class CrawlAccepted(BaseModel):
    id: str
    name: str
    status: str = "processing"
    levels: int
    max_pages: int


def add_knowledge_routes(router: APIRouter, agent_os: AgentOS) -> None:
    @router.post(
        CRAWL_PATH,
        operation_id="agnostic_bridge_crawl_url",
        summary="Add a web page and the same-site pages it links to",
        description=(
            "Reads the page, follows links on the same site up to `levels` deep (at most `max_pages` pages) and adds "
            "them to the knowledge base as one content row, processed in the background. Needs knowledge:write."
        ),
        response_model=CrawlAccepted,
        status_code=202,
        responses={
            404: {"description": "No such knowledge base"},
            501: {"description": "The knowledge base is remote, or beautifulsoup4 is not installed"},
        },
    )
    async def crawl_url(
        request: Request,
        body: CrawlRequest,
        background_tasks: BackgroundTasks,
        knowledge_id: str | None = Query(None, description="Knowledge base ID to add to"),
        db_id: str | None = Query(None, description="Database ID of the knowledge base"),
    ) -> CrawlAccepted:
        knowledge = get_knowledge_instance(agent_os.knowledge_instances or [], db_id, knowledge_id)
        if isinstance(knowledge, RemoteKnowledge):
            raise HTTPException(status_code=501, detail="Crawling a remote knowledge base is not supported")
        try:
            # Imported per request: the website reader needs beautifulsoup4, an optional agno dependency.
            from agno.knowledge.reader.website_reader import WebsiteReader
        except ImportError as error:
            raise HTTPException(
                status_code=501, detail="Crawling needs beautifulsoup4 on this AgentOS (pip install beautifulsoup4)"
            ) from error
        url = str(body.url)
        # The start page is depth 1 to WebsiteReader, so following N levels of links reads up to depth N + 1.
        reader = WebsiteReader(max_depth=body.levels + 1, max_links=body.max_pages)
        content = Content(
            name=body.name or url,
            description=body.description,
            url=url,
            metadata=body.metadata,
            reader=reader,
            # Pinned now: the background task runs after the response, with no request to read the owner from.
            user_id=get_scoped_user_id(request),
        )
        content.content_hash = knowledge._build_content_hash(content)
        content.id = generate_id(content.content_hash)
        background_tasks.add_task(process_content, knowledge, content, None, body.chunker, None, None)
        return CrawlAccepted(id=content.id, name=content.name or url, levels=body.levels, max_pages=body.max_pages)
