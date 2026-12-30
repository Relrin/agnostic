"""Add a web page and the same-site pages it links to, to a knowledge base.

AgentOS's ``POST /knowledge/content`` reads one URL with a website reader whose depth is fixed in code; the crawl
goes to agnostic-bridge's ``POST /agnostic/v1/knowledge/crawl`` instead, which builds the reader with the depth the
person picked. It runs as the signed-in person (``knowledge:write``), and the gateway audits the call.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, cast
from urllib.parse import urlparse

from agnostic_context.application.calls import BridgeRequiredError, ContextCalls, checked, detail
from agnostic_kernel.auth import Principal
from agnostic_kernel.errors import ValidationFailedError

WRITE_SCOPE = "knowledge:write"
BRIDGE_CRAWL = "POST /agnostic/v1/knowledge/crawl"


@dataclass(frozen=True, slots=True)
class CrawlRequest:
    url: str
    levels: int
    name: str | None = None
    description: str | None = None
    metadata: Mapping[str, Any] | None = None
    chunker: str | None = None


@dataclass(frozen=True, slots=True)
class CrawlStarted:
    id: str
    name: str
    status: str
    levels: int
    max_pages: int


class CrawlUrl:
    def __init__(self, calls: ContextCalls, max_pages: int) -> None:
        self._calls = calls
        self._max_pages = max_pages

    @property
    def max_pages(self) -> int:
        return self._max_pages

    async def available(self, instance_ref: str) -> bool:
        """Whether the instance's bridge can follow links (cached with the bridge's capabilities)."""
        return await self._calls.bridge_serves(await self._calls.instance(instance_ref), BRIDGE_CRAWL)

    async def __call__(
        self, principal: Principal, instance_ref: str, knowledge_id: str | None, request: CrawlRequest
    ) -> CrawlStarted:
        parsed = urlparse(request.url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValidationFailedError("Enter an http or https address.")
        instance = await self._calls.instance(instance_ref)
        await self._calls.require(principal, WRITE_SCOPE, instance)
        if not await self._calls.bridge_serves(instance, BRIDGE_CRAWL):
            raise BridgeRequiredError(
                f"Following links needs agnostic-bridge on {instance.display_name}; add the page on its own instead."
            )
        response = await self._calls.call(
            principal,
            instance,
            "POST",
            "/agnostic/v1/knowledge/crawl",
            params={"knowledge_id": knowledge_id},
            body={
                "url": request.url,
                "levels": request.levels,
                "max_pages": self._max_pages,
                "name": request.name or None,
                "description": request.description or None,
                "metadata": dict(request.metadata) if request.metadata else None,
                "chunker": request.chunker or None,
            },
        )
        if response.status == HTTPStatus.NOT_IMPLEMENTED:
            raise BridgeRequiredError(f"{instance.display_name}: {detail(response)}")
        body = cast("dict[str, Any]", checked(instance, response))
        return CrawlStarted(
            id=str(body.get("id") or ""),
            name=str(body.get("name") or request.url),
            status=str(body.get("status") or "processing"),
            levels=int(body.get("levels") or request.levels),
            max_pages=int(body.get("max_pages") or self._max_pages),
        )
