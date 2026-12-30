"""One workflow step at a time against a fake AgentOS: a step runs on its own through what it executes (its input is a
test message or the nearest earlier frozen output), function steps and containers can't, and frozen outputs are kept
with the draft (audited, preserved by canvas layout saves, refused on a published version)."""

from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import quote

import pytest

from tests.api.test_studio import events
from tests.api.test_studio_workflows import STAGING, WORKFLOW, prototype_config, staging_instance
from tests.support.fake_agentos import FakeAgentOS
from tests.support.stack import Stack, running_stack


@pytest.fixture
async def stack(sqlite_database: str, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Stack]:
    monkeypatch.setenv("AGNOSTIC_APPROVALS__POLL_SECONDS", "0")
    monkeypatch.setenv("AGNOSTIC_OBSERVE__WARM_CRON", "")
    monkeypatch.setenv("AGNOSTIC_SEARCH__REINDEX_CRON", "")
    async with running_stack(sqlite_database) as running:
        yield running


def step(name: str) -> str:
    return f"{WORKFLOW}/steps/{quote(name, safe='')}"


async def ticket_router_draft(stack: Stack) -> tuple[Any, FakeAgentOS]:
    owner, staging = await staging_instance(stack)
    billing = await owner.post(f"{STAGING}/studio/components", json={"kind": "agent", "name": "billing-agent"})
    assert billing.status_code == 201, billing.text
    staging.components["billing-agent"]["current_version"] = 1
    created = await owner.post(
        f"{STAGING}/studio/components", json={"kind": "workflow", "name": "ticket-router", "mode": "blank"}
    )
    assert created.status_code == 201, created.text
    revision = created.json()["draft"]["revision"]
    saved = await owner.patch(f"{WORKFLOW}/configs/1", json={"config": prototype_config(), "revision": revision})
    assert saved.status_code == 200, saved.text
    return owner, staging


async def streamed(owner: Any, url: str, body: dict[str, Any]) -> tuple[int, str]:
    async with owner.stream("POST", url, json=body) as response:
        return response.status_code, b"".join([chunk async for chunk in response.aiter_bytes()]).decode()


async def test_a_step_runs_on_its_own_through_its_agent(stack: Stack) -> None:
    owner, staging = await ticket_router_draft(stack)

    status, body = await streamed(
        owner, f"{step('Classify ticket')}/test-runs", {"version": 1, "message": "I was charged twice"}
    )
    assert status == 200, body
    assert "event: RunCompleted" in body
    run = staging.run_requests[-1]
    assert run["agent_id"] == "support-triage"
    assert run["form"]["message"] == "I was charged twice"
    elevated = await events(owner, "gateway.elevated")
    assert elevated[0]["scope_checked"] == "components:write"

    # Without a message the step starts from the nearest earlier frozen output, else it asks for one.
    status, body = await streamed(owner, f"{step('Draft reply')}/test-runs", {"version": 1})
    assert status == 422, body
    frozen = await owner.put(
        f"{step('Classify ticket')}/frozen", json={"version": 1, "output": "BILLING", "run_id": "run_1"}
    )
    assert frozen.status_code == 200, frozen.text
    status, body = await streamed(owner, f"{step('Draft reply')}/test-runs", {"version": 1})
    assert status == 200, body
    assert staging.run_requests[-1]["form"]["message"] == "BILLING"


async def test_functions_and_containers_dont_run_alone(stack: Stack) -> None:
    owner, _ = await ticket_router_draft(stack)

    status, body = await streamed(owner, f"{step('Send reply')}/test-runs", {"version": 1, "message": "hi"})
    assert status == 501, body
    assert "runs a function" in body
    status, body = await streamed(owner, f"{step('Route by category')}/test-runs", {"version": 1, "message": "hi"})
    assert status == 501, body
    status, body = await streamed(owner, f"{step('Nowhere')}/test-runs", {"version": 1, "message": "hi"})
    assert status == 404, body


async def test_frozen_outputs_are_kept_with_the_draft(stack: Stack) -> None:
    owner, staging = await ticket_router_draft(stack)

    assert (await owner.get(f"{WORKFLOW}/frozen-steps", params={"version": 1})).json() == {"version": 1, "steps": []}
    put = await owner.put(f"{step('Classify ticket')}/frozen", json={"version": 1, "output": "BILLING"})
    assert put.status_code == 200, put.text
    [frozen] = put.json()["steps"]
    assert (frozen["step"], frozen["output"], frozen["run_id"]) == ("Classify ticket", "BILLING", None)
    assert frozen["frozen_by"]
    assert frozen["frozen_at"] is not None
    [audited] = await events(owner, "components.steps.frozen")
    assert audited["summary"].endswith("froze the output of Classify ticket in ticket-router v1")

    # A layout save keeps the frozen outputs, and the layout read shows them with the rest.
    layout = {"positions": {"steps[1]": {"x": 40, "y": 0}}, "notes": []}
    assert (await owner.put(f"{WORKFLOW}/canvas-layout", json={"version": 1, "layout": layout})).status_code == 200
    listed = (await owner.get(f"{WORKFLOW}/frozen-steps", params={"version": 1})).json()
    assert [item["step"] for item in listed["steps"]] == ["Classify ticket"]

    missing = await owner.put(f"{step('Nowhere')}/frozen", json={"version": 1, "output": "x"})
    assert missing.status_code == 404

    deleted = await owner.delete(f"{step('Classify ticket')}/frozen", params={"version": 1})
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["steps"] == []
    assert len(await events(owner, "components.steps.unfrozen")) == 1
    again = await owner.delete(f"{step('Classify ticket')}/frozen", params={"version": 1})
    assert again.status_code == 200
    assert len(await events(owner, "components.steps.unfrozen")) == 1

    # A published version keeps no frozen outputs.
    staging.configs["ticket-router"][1]["stage"] = "published"
    refused = await owner.put(f"{step('Classify ticket')}/frozen", json={"version": 1, "output": "BILLING"})
    assert refused.status_code == 409, refused.text
