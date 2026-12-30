"""One workflow step at a time: run a step on its own, and freeze a step's output.

AgentOS runs whole workflows only, so a step runs on its own by running what it executes (its agent, team or nested
workflow) with the step's input: a test message, or the output of the nearest earlier step that's frozen. A function
step has no endpoint of its own and a container's meaning is the steps inside it, so neither runs alone.

Frozen outputs belong to a draft: they're kept with the draft's canvas layout (under ``frozen``), so they go when the
draft goes and never reach a published version.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from typing import Any, cast

from agnostic_audit.facade import AuditEntry, AuditLog, actor_of
from agnostic_gateway.facade import ElevatedStream
from agnostic_instances.facade import Instance
from agnostic_kernel.auth import Principal
from agnostic_kernel.db import utcnow
from agnostic_kernel.errors import AppError, ConflictError, NotFoundError, ValidationFailedError
from agnostic_studio.application.access import READ_SCOPE, WRITE_SCOPE, StudioAccess
from agnostic_studio.application.components import Reader
from agnostic_studio.application.ports import StudioStore
from agnostic_studio.domain.model import CanvasLayout

MAX_MESSAGE = 20_000
MAX_OUTPUT = 100_000
FROZEN_KEY = "frozen"
LANES = ("steps", "else_steps", "choices")
EXECUTORS = (("agent_id", "agents"), ("team_id", "teams"), ("workflow_id", "workflows"))


class StepCantRunAloneError(AppError):
    status = HTTPStatus.NOT_IMPLEMENTED
    code = "step_cant_run_alone"
    title = "This step can't run on its own"


@dataclass(frozen=True, slots=True)
class StepRunRequest:
    version: int
    message: str | None = None
    session_id: str | None = None


@dataclass(frozen=True, slots=True)
class FrozenStep:
    step: str
    output: str
    run_id: str | None
    frozen_at: datetime | None
    frozen_by: str | None


def walk_steps(config: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Every node of the workflow, depth first in reading order (the order the builder shows)."""
    found: list[dict[str, Any]] = []

    def walk(nodes: object) -> None:
        for node in cast("list[Any]", nodes) if isinstance(nodes, list) else []:
            if not isinstance(node, dict):
                continue
            item = cast("dict[str, Any]", node)
            found.append(item)
            for lane in LANES:
                walk(item.get(lane))

    walk((config or {}).get("steps"))
    return found


def frozen_steps(layout: CanvasLayout | None) -> list[FrozenStep]:
    raw = (layout.layout if layout else {}).get(FROZEN_KEY)
    entries = cast("dict[str, Any]", raw) if isinstance(raw, dict) else {}
    found: list[FrozenStep] = []
    for step, value in entries.items():
        if not isinstance(value, dict):
            continue
        item = cast("dict[str, Any]", value)
        at = item.get("frozen_at")
        found.append(
            FrozenStep(
                step=step,
                output=str(item.get("output") or ""),
                run_id=cast("str | None", item.get("run_id")),
                frozen_at=datetime.fromisoformat(at) if isinstance(at, str) else None,
                frozen_by=cast("str | None", item.get("frozen_by")),
            )
        )
    return found


def _upstream_output(config: dict[str, Any] | None, step: str, frozen: list[FrozenStep]) -> str | None:
    """The output of the nearest step before ``step`` (in reading order) that's frozen."""
    outputs = {item.step: item.output for item in frozen}
    before: list[str] = []
    for node in walk_steps(config):
        name = str(node.get("name") or "")
        if name == step:
            break
        before.append(name)
    return next((outputs[name] for name in reversed(before) if name in outputs), None)


class WorkflowSteps:
    def __init__(self, access: StudioAccess, store: StudioStore, audit: AuditLog) -> None:
        self._access = access
        self._store = store
        self._audit = audit
        self._reader = Reader(access, store)

    # ---------------------------------------------------------------- running one step

    async def run(
        self, principal: Principal, ref: str, component_id: str, step: str, request: StepRunRequest
    ) -> ElevatedStream:
        instance = await self._access.instance(principal, ref, READ_SCOPE)
        component = await self._reader.component(principal, instance, component_id)
        if component.kind != "workflow":
            raise ValidationFailedError(f"{component.name} isn't a workflow.")
        await self._access.require(principal, f"workflows:{component_id}:run", instance)
        version = await self._reader.version(principal, instance, component_id, request.version)
        node = _find(version.config, step)
        family, executor = _executor(node, step)
        # The run goes out with an admin token, so the person must be allowed to run what the step runs, too.
        await self._access.require(principal, f"{family}:{executor}:run", instance)
        message = (request.message or "").strip()
        if not message:
            layout = await self._store.canvas_layout(instance.id, component_id, request.version)
            message = _upstream_output(version.config, step, frozen_steps(layout)) or ""
        if not message or len(message) > MAX_MESSAGE:
            raise ValidationFailedError(
                "Write a test message (up to 20,000 characters), or freeze an earlier step to use its output."
            )
        form = {"message": message, "stream": "true"}
        if request.session_id:
            form["session_id"] = request.session_id
        return await self._access.gateway.elevated_stream(
            principal,
            instance,
            "POST",
            f"/{family}/{executor}/runs",
            justification=WRITE_SCOPE,
            action_label="test workflow steps",
            form=form,
        )

    # ---------------------------------------------------------------- frozen outputs

    async def frozen(self, principal: Principal, ref: str, component_id: str, version: int) -> list[FrozenStep]:
        instance = await self._access.instance(principal, ref, READ_SCOPE)
        return frozen_steps(await self._store.canvas_layout(instance.id, component_id, version))

    async def freeze(
        self,
        principal: Principal,
        ref: str,
        component_id: str,
        step: str,
        *,
        version: int,
        output: str,
        run_id: str | None,
    ) -> list[FrozenStep]:
        if len(output) > MAX_OUTPUT:
            raise ValidationFailedError(f"A frozen output can be up to {MAX_OUTPUT:,} characters.")
        instance, name, layout = await self._editable(principal, ref, component_id, version, step)
        entries = dict(cast("dict[str, Any]", layout.get(FROZEN_KEY) or {}))
        entries[step] = {
            "output": output,
            "run_id": run_id,
            "frozen_at": utcnow().isoformat(),
            "frozen_by": principal.display_name,
        }
        saved = await self._save(principal, instance, component_id, version, {**layout, FROZEN_KEY: entries})
        await self._audited(principal, instance, component_id, name, "components.steps.frozen", step, version)
        return frozen_steps(saved)

    async def unfreeze(
        self, principal: Principal, ref: str, component_id: str, step: str, *, version: int
    ) -> list[FrozenStep]:
        instance, name, layout = await self._editable(principal, ref, component_id, version, step, must_exist=False)
        entries = dict(cast("dict[str, Any]", layout.get(FROZEN_KEY) or {}))
        if entries.pop(step, None) is None:
            return frozen_steps(await self._store.canvas_layout(instance.id, component_id, version))
        saved = await self._save(principal, instance, component_id, version, {**layout, FROZEN_KEY: entries})
        await self._audited(principal, instance, component_id, name, "components.steps.unfrozen", step, version)
        return frozen_steps(saved)

    async def _editable(
        self,
        principal: Principal,
        ref: str,
        component_id: str,
        version: int,
        step: str,
        *,
        must_exist: bool = True,
    ) -> tuple[Instance, str, dict[str, Any]]:
        instance = await self._access.instance(principal, ref, WRITE_SCOPE)
        component = await self._reader.component(principal, instance, component_id)
        stored = await self._reader.version(principal, instance, component_id, version)
        if stored.stage != "draft":
            raise ConflictError(f"v{version} is published: only a draft keeps frozen outputs.")
        if must_exist:
            _find(stored.config, step)
        layout = await self._store.canvas_layout(instance.id, component_id, version)
        return instance, component.name, dict(layout.layout) if layout else {}

    async def _save(
        self, principal: Principal, instance: Instance, component_id: str, version: int, layout: dict[str, Any]
    ) -> CanvasLayout:
        saved = CanvasLayout(instance.id, component_id, version, layout, principal.id, utcnow())
        await self._store.save_canvas_layout(saved)
        return saved

    async def _audited(
        self,
        principal: Principal,
        instance: Instance,
        component_id: str,
        name: str,
        action: str,
        step: str,
        version: int,
    ) -> None:
        _ = await self._audit.record(
            AuditEntry(
                action=action,
                actor=actor_of(principal),
                resource_kind="workflow",
                resource_id=component_id,
                resource_display=name,
                instance_id=instance.id,
                fields={"component": component_id, "version": f"v{version}", "step": step},
            )
        )
        await self._store.commit()


def _find(config: dict[str, Any] | None, step: str) -> dict[str, Any]:
    node = next((item for item in walk_steps(config) if item.get("name") == step), None)
    if node is None:
        raise NotFoundError(f"This workflow has no step named {step!r}.")
    return node


def _executor(node: dict[str, Any], step: str) -> tuple[str, str]:
    kind = node.get("type") or "Step"
    if kind != "Step":
        raise StepCantRunAloneError(f"{step} is a {kind}: run the workflow to run the steps inside it.")
    for field, family in EXECUTORS:
        value = node.get(field)
        if isinstance(value, str) and value:
            return family, value
    if node.get("executor_ref"):
        raise StepCantRunAloneError(f"{step} runs a function, which runs only inside the workflow. Run the test.")
    raise ValidationFailedError(f"Pick what {step} runs first.")
