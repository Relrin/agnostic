"""Background jobs of the search module."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import procrastinate
from dishka import AsyncContainer

from agnostic_kernel.jobs import job_container
from agnostic_search.application.use_cases import reindex

REINDEX_TASK = "search.reindex"
INSTANCE_ENTITY = "instance"
"""The instances module's search provider: instances and the agents, teams and workflows of their ``/config``."""


async def reindex_all(context: procrastinate.JobContext, timestamp: int) -> None:  # noqa: ARG001
    async with job_container(context) as container:
        _ = await reindex(container)


async def on_instance_changed(container: AsyncContainer, payload: Mapping[str, Any]) -> None:  # noqa: ARG001
    """A connected, edited, re-tested or removed instance shows up in the palette now, not at the next schedule."""
    _ = await reindex(container, entities={INSTANCE_ENTITY})
