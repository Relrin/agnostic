"""People adding files and folders to an agent filesystem.

AgentOS's filesystem routes only read, so writes go to agnostic-bridge's ``/agnostic/v1/files/*`` routes on the
instance, as the signed-in person (their ``filesystem:write``, their partition). Paths are checked here before they
leave, uploads are capped in size and count, and every write is audited with its path and size (never its content).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, cast

from agnostic_audit.facade import AuditEntry, AuditLog, actor_of
from agnostic_context.application.calls import BridgeRequiredError, ContextCalls, checked, detail
from agnostic_context.domain.files import UnsafePathError, safe_path
from agnostic_instances.facade import Instance
from agnostic_kernel.auth import Principal
from agnostic_kernel.errors import AppError, ConflictError, ValidationFailedError

WRITE_SCOPE = "filesystem:write"
BRIDGE_WRITE = "POST /agnostic/v1/files/write"
BRIDGE_FOLDERS = "POST /agnostic/v1/files/folders"


class UploadTooLargeError(AppError):
    status = HTTPStatus.REQUEST_ENTITY_TOO_LARGE
    code = "payload_too_large"
    title = "The file is too large"


class NotTextError(AppError):
    status = HTTPStatus.UNSUPPORTED_MEDIA_TYPE
    code = "unsupported_media_type"
    title = "Only text files can be uploaded"


@dataclass(frozen=True, slots=True)
class Upload:
    name: str
    data: bytes
    truncated: bool
    """More bytes arrived than the limit allows (only the first limit + 1 were read)."""


@dataclass(frozen=True, slots=True)
class WrittenFile:
    path: str
    size_bytes: int
    version: int | None
    updated_at: int | None
    user_id: str | None


@dataclass(frozen=True, slots=True)
class UploadResult:
    name: str
    path: str | None
    written: WrittenFile | None
    error: str | None


@dataclass(frozen=True, slots=True)
class WriteSupport:
    writable: bool
    reason: str | None
    max_upload_bytes: int
    max_upload_files: int


def _written(body: object) -> WrittenFile:
    data = cast("dict[str, Any]", body) if isinstance(body, dict) else {}
    return WrittenFile(
        path=str(data.get("path") or ""),
        size_bytes=int(data.get("size_bytes") or 0),
        version=cast("int | None", data.get("version")),
        updated_at=cast("int | None", data.get("updated_at")),
        user_id=cast("str | None", data.get("user_id")),
    )


def _path(*parts: str) -> str:
    try:
        return safe_path(*parts)
    except UnsafePathError as error:
        raise ValidationFailedError(str(error)) from error


class WriteFiles:
    def __init__(self, calls: ContextCalls, audit: AuditLog, max_bytes: int, max_files: int) -> None:
        self._calls = calls
        self._audit = audit
        self._max_bytes = max_bytes
        self._max_files = max_files

    @property
    def max_bytes(self) -> int:
        return self._max_bytes

    async def support(self, principal: Principal, instance_ref: str) -> WriteSupport:
        """Whether the person may upload here: the bridge serves writes and they hold ``filesystem:write``."""
        instance = await self._calls.instance(instance_ref)
        reason: str | None = None
        if not await self._calls.bridge_serves(instance, BRIDGE_WRITE):
            reason = f"{instance.display_name} needs agnostic-bridge with file writes to take uploads."
        elif not await self._calls.allowed(principal, WRITE_SCOPE, instance):
            reason = f"Uploading needs {WRITE_SCOPE} on {instance.display_name}."
        return WriteSupport(
            writable=reason is None,
            reason=reason,
            max_upload_bytes=self._max_bytes,
            max_upload_files=self._max_files,
        )

    async def _ready(self, principal: Principal, instance_ref: str, endpoint: str) -> Instance:
        instance = await self._calls.instance(instance_ref)
        await self._calls.require(principal, WRITE_SCOPE, instance)
        if not await self._calls.bridge_serves(instance, endpoint):
            raise BridgeRequiredError(
                f"{instance.display_name} needs agnostic-bridge with file writes; AgentOS file routes only read."
            )
        return instance

    async def create_folder(
        self, principal: Principal, instance_ref: str, namespace: str, path: str, *, user_id: str | None = None
    ) -> WrittenFile:
        folder = _path(path)
        instance = await self._ready(principal, instance_ref, BRIDGE_FOLDERS)
        response = await self._calls.call(
            principal,
            instance,
            "POST",
            "/agnostic/v1/files/folders",
            body={"namespace": namespace, "path": folder, "user_id": user_id},
        )
        if response.status == HTTPStatus.CONFLICT:
            raise ConflictError(f"{folder} already exists.")
        if response.status == HTTPStatus.BAD_REQUEST:
            raise ValidationFailedError(detail(response))
        written = _written(checked(instance, response))
        await self._record(
            principal,
            instance,
            "context.files.folder_created",
            folder,
            {"path": folder, "namespace": namespace, "where": instance.display_name},
        )
        return written

    async def upload(
        self,
        principal: Principal,
        instance_ref: str,
        namespace: str,
        directory: str,
        uploads: Sequence[Upload],
        *,
        overwrite: bool = False,
        user_id: str | None = None,
    ) -> list[UploadResult]:
        """Write each file in turn; one the instance refuses (it exists) doesn't stop the others.

        Every file is checked first (count, name, size, text), so a bad one means nothing is written.
        """
        prepared = self._prepare(directory, uploads)
        instance = await self._ready(principal, instance_ref, BRIDGE_WRITE)

        results: list[UploadResult] = []
        for upload, (path, text) in zip(uploads, prepared, strict=True):
            response = await self._calls.call(
                principal,
                instance,
                "POST",
                "/agnostic/v1/files/write",
                body={
                    "namespace": namespace,
                    "path": path,
                    "content": text,
                    "user_id": user_id,
                    "overwrite": overwrite,
                },
            )
            if response.ok:
                results.append(UploadResult(upload.name, path, _written(response.body), None))
                continue
            if response.status in {HTTPStatus.FORBIDDEN, HTTPStatus.NOT_FOUND}:
                checked(instance, response)  # the whole upload is refused, not just this file
            message = f"{path} already exists." if response.status == HTTPStatus.CONFLICT else detail(response)
            results.append(UploadResult(upload.name, path, None, message))

        written = [result for result in results if result.written is not None]
        if written:
            total = sum(result.written.size_bytes for result in written if result.written is not None)
            await self._record(
                principal,
                instance,
                "context.files.uploaded",
                directory or "/",
                {
                    "count": str(len(written)),
                    "files": ", ".join(result.path or result.name for result in written),
                    "namespace": namespace,
                    "where": instance.display_name,
                    "bytes": f"{total:,}",
                },
            )
        return results

    def _prepare(self, directory: str, uploads: Sequence[Upload]) -> list[tuple[str, str]]:
        if not uploads:
            raise ValidationFailedError("Choose at least one file.")
        if len(uploads) > self._max_files:
            raise ValidationFailedError(f"Upload at most {self._max_files} files at once.")
        prepared: list[tuple[str, str]] = []
        for upload in uploads:
            path = _path(directory, upload.name)
            if upload.truncated or len(upload.data) > self._max_bytes:
                raise UploadTooLargeError(f"{upload.name} is larger than {self._max_bytes:,} bytes.")
            try:
                text = upload.data.decode("utf-8")
            except UnicodeDecodeError as error:
                raise NotTextError(
                    f"{upload.name} isn't UTF-8 text; agent filesystems store text files only."
                ) from error
            prepared.append((path, text))
        return prepared

    async def _record(
        self, principal: Principal, instance: Instance, action: str, resource: str, fields: dict[str, str]
    ) -> None:
        _ = await self._audit.record_now(
            AuditEntry(
                action=action,
                actor=actor_of(principal),
                resource_kind="file",
                resource_id=resource,
                resource_display=resource,
                instance_id=instance.id,
                scope_checked=WRITE_SCOPE,
                decision="allowed",
                response_status=201,
                fields=fields,
            )
        )
