"""``POST /agnostic/v1/files/write`` and ``POST /agnostic/v1/files/folders``: people add files to an agent filesystem.

AgentOS's filesystem routes only read. Agents write through their file tools; these routes let a person upload a
file or start a folder in the same store, addressed the way the read routes address it (by namespace, resolved
through the agents the caller may read).

- **Access**: ``filesystem:write`` (:data:`~agnostic_bridge.SCOPE_MAPPINGS`). The partition follows the read routes:
  a caller writes their own partition; an admin may name a user's (``user_id``), otherwise the shared one.
- **Limits**: the store's own caps apply (``max_file_bytes`` per file, ``max_namespace_bytes`` per namespace), and
  agno's path grammar rejects ``..``, backslashes, control characters and absolute paths.
- **Folders**: the stores keep files, not directories; a folder is a ``.keep`` file inside it, so it lists as soon
  as it is made and disappears once emptied.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from agno.fs._paths import normalize_path
from agno.fs.errors import InvalidPathError, QuotaExceededError
from agno.os.routers.filesystem.router import _partition_views, _resolve_filesystem
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

if TYPE_CHECKING:
    from agno.fs import FileSystem
    from agno.fs.types import FileMeta
    from agno.os import AgentOS

WRITE_PATH = "/files/write"
FOLDERS_PATH = "/files/folders"
FOLDER_MARKER = ".keep"


class FileWriteRequest(BaseModel):
    namespace: str = Field(min_length=1, description="Resolved namespace of the filesystem (as /config lists it)")
    path: str = Field(min_length=1, max_length=1024, description="Relative file path inside the filesystem")
    content: str = Field(description="The file's text (filesystems store UTF-8 text)")
    user_id: str | None = Field(None, description="User partition to write; only an admin may name another user")
    overwrite: bool = Field(False, description="Replace a file that already exists instead of refusing")


class FolderRequest(BaseModel):
    namespace: str = Field(min_length=1, description="Resolved namespace of the filesystem")
    path: str = Field(min_length=1, max_length=1024, description="Relative folder path inside the filesystem")
    user_id: str | None = Field(None, description="User partition to write; only an admin may name another user")


class WrittenFile(BaseModel):
    namespace: str
    path: str
    size_bytes: int
    version: int | None = None
    updated_at: int | None = Field(None, description="Epoch seconds")
    user_id: str | None = None


async def _target(agent_os: AgentOS, request: Request, namespace: str, user_id: str | None) -> FileSystem:
    filesystem, _ = await _resolve_filesystem(agent_os, request, None, namespace)
    # One write lands in one partition, chosen as the content route picks the partition it reads.
    return _partition_views(filesystem, request, user_id)[0]


async def _write(
    filesystem: FileSystem, path: str, content: str, *, overwrite: bool, conflict: str | None = None
) -> FileMeta:
    try:
        return await filesystem.awrite(path, content, overwrite=overwrite)
    except InvalidPathError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except FileExistsError as error:
        raise HTTPException(status_code=409, detail=conflict or f"{normalize_path(path)} already exists") from error
    except QuotaExceededError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error


def _written(filesystem: FileSystem, meta: FileMeta) -> WrittenFile:
    return WrittenFile(
        namespace=filesystem.namespace,
        path=meta.path,
        size_bytes=meta.size_bytes,
        version=meta.version,
        updated_at=meta.updated_at,
        user_id=meta.user_id,
    )


def add_file_write_routes(router: APIRouter, agent_os: AgentOS) -> None:
    @router.post(
        WRITE_PATH,
        operation_id="agnostic_bridge_write_file",
        summary="Write a file to an agent filesystem",
        description=(
            "Create a text file (or replace it with overwrite=true) in the filesystem a namespace names. The store's "
            "per-file and per-namespace caps apply. Needs filesystem:write."
        ),
        response_model=WrittenFile,
        status_code=201,
        responses={
            400: {"description": "The path breaks the filesystem's path rules"},
            404: {"description": "No agent the caller may read holds this namespace"},
            409: {"description": "The file exists and overwrite is false"},
            413: {"description": "The file or the namespace would go over its size cap"},
        },
    )
    async def write_file(request: Request, body: FileWriteRequest) -> WrittenFile:
        filesystem = await _target(agent_os, request, body.namespace, body.user_id)
        meta = await _write(filesystem, body.path, body.content, overwrite=body.overwrite)
        return _written(filesystem, meta)

    @router.post(
        FOLDERS_PATH,
        operation_id="agnostic_bridge_create_folder",
        summary="Create a folder in an agent filesystem",
        description=f"Writes an empty {FOLDER_MARKER} file inside the folder so it lists. Needs filesystem:write.",
        response_model=WrittenFile,
        status_code=201,
        responses={
            400: {"description": "The path breaks the filesystem's path rules"},
            404: {"description": "No agent the caller may read holds this namespace"},
            409: {"description": "The folder exists already"},
        },
    )
    async def create_folder(request: Request, body: FolderRequest) -> WrittenFile:
        filesystem = await _target(agent_os, request, body.namespace, body.user_id)
        try:
            folder = normalize_path(body.path)
        except InvalidPathError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        meta = await _write(
            filesystem, f"{folder}/{FOLDER_MARKER}", "", overwrite=False, conflict=f"{folder} already exists"
        )
        return _written(filesystem, meta)
