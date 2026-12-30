"""``GET /instances/{id}/config``: the enforcement and per-database details Settings shows next to the raw sections."""

from collections.abc import AsyncIterator
from types import SimpleNamespace
from typing import cast

import pytest

from agnostic_instances.api.schemas import ConfigOut
from agnostic_instances.application.use_cases import ConfigView
from agnostic_instances.domain.instances import AuthMode, Instance
from tests.api.test_instances_gateway import PROD, connect
from tests.support.stack import Stack, running_stack


@pytest.fixture
async def stack(sqlite_database: str) -> AsyncIterator[Stack]:
    async with running_stack(sqlite_database) as running:
        yield running


async def test_config_reports_enforcement_and_databases(stack: Stack) -> None:
    owner = await stack.owner()
    fake = stack.runtime("prod.agentos.test")
    fake.config_extra = {
        "session": {"dbs": [{"db_id": "prod-db", "domain_config": {"display_name": "Sessions"}, "tables": ["s"]}]},
        "memory": {"dbs": [{"db_id": "prod-db", "tables": ["m", "s"]}]},
        "traces": {"enabled": True, "dbs": [{"db_id": "traces-db", "tables": ["spans"]}]},
    }
    instance = await connect(owner, fake, PROD)
    tested = await owner.post(f"/api/v1/instances/{instance['id']}/test")
    assert tested.json()["ok"] is True, tested.json()["steps"]

    config = (await owner.get(f"/api/v1/instances/{instance['id']}/config")).json()
    assert config["authorization_enabled"] is True
    # The runtime keeps its exempt paths to itself: unknown, not an empty list.
    assert config["excluded_route_paths"] is None
    assert config["database_details"] == [
        {"id": "prod-db", "os_database": True, "domains": ["memory", "session"], "tables": ["m", "s"]},
        {"id": "traces-db", "os_database": False, "domains": ["traces"], "tables": ["spans"]},
    ]
    assert config["sections"]["traces"]["enabled"] is True


def test_config_without_jwt_and_with_reported_exempt_paths() -> None:
    # A runtime without JWT verification can't be reached through the fake's guard, so build the view directly.
    instance = cast("Instance", SimpleNamespace(id="ins_dev", auth_mode=AuthMode.NONE))
    config = {"os_database": "dev-db", "databases": ["dev-db"], "authorization": {"excluded_route_paths": ["/health"]}}
    out = ConfigOut.from_view(ConfigView(instance=instance, config=config, fetched_at=None))
    assert out.authorization_enabled is False
    assert out.excluded_route_paths == ["/health"]
    assert [db.model_dump() for db in out.database_details] == [
        {"id": "dev-db", "os_database": True, "domains": [], "tables": []}
    ]

    unknown = cast("Instance", SimpleNamespace(id="ins_new", auth_mode=AuthMode.UNKNOWN))
    assert ConfigOut.from_view(ConfigView(instance=unknown, config=None, fetched_at=None)).authorization_enabled is None
