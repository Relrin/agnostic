"""JSON encoding and decoding on the standard library, with the behaviour the backend relies on.

``dumps`` returns compact UTF-8 bytes and serializes datetimes, dates, times, UUIDs, enums and dataclasses natively;
other types go through ``default``. Non-finite floats encode as ``null``.

``loads`` accepts ``str``, ``bytes``, ``bytearray`` and ``memoryview``, rejects ``NaN``/``Infinity`` and documents
nested deeper than ``MAX_DEPTH``, and reports every malformed input (invalid UTF-8, oversized integers, runaway
nesting) as ``JSONDecodeError``, so a single ``except JSONDecodeError`` covers untrusted input.
"""

from __future__ import annotations

import dataclasses
import enum
import json
import math
import uuid
from collections.abc import Callable, Iterable
from datetime import date, datetime, time
from typing import Any, cast

__all__ = ["MAX_DEPTH", "JSONDecodeError", "JSONEncodeError", "dumps", "loads"]

MAX_DEPTH = 1024
"""Deepest array/object nesting ``loads`` accepts."""

JSONDecodeError = json.JSONDecodeError


class JSONEncodeError(TypeError):
    """The value can't be serialized: an unsupported type, a circular reference or an unencodable string."""


type Default = Callable[[Any], object]


def _native(value: object, default: Default | None) -> object:
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, enum.Enum):
        return value.value
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {field.name: getattr(value, field.name) for field in dataclasses.fields(value)}
    if default is not None:
        return default(value)
    raise TypeError(f"Type is not JSON serializable: {type(value).__name__}")


def _finite(value: object, default: Default | None) -> object:
    """Replace non-finite floats with ``None``, converting non-JSON types first so nested ones are reached."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, str | int | bool) or value is None:
        return value
    if isinstance(value, dict):
        return {key: _finite(item, default) for key, item in cast("dict[object, object]", value).items()}
    if isinstance(value, list | tuple):
        return [_finite(item, default) for item in cast("Iterable[object]", value)]
    return _finite(_native(value, default), default)


def dumps(
    value: object,
    *,
    default: Default | None = None,
    sort_keys: bool = False,
    indent: int | None = None,
) -> bytes:
    """Serialize ``value`` to UTF-8 JSON bytes: compact unless ``indent`` is given."""
    separators = (",", ": ") if indent is not None else (",", ":")

    def encode(obj: object) -> bytes:
        return json.dumps(
            obj,
            default=lambda item: _native(item, default),  # pyright: ignore[reportUnknownLambdaType]
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=sort_keys,
            indent=indent,
            separators=separators,
        ).encode()

    try:
        try:
            return encode(value)
        except ValueError as exc:
            if "Out of range float values" not in str(exc):
                raise
            return encode(_finite(value, default))
    except JSONEncodeError:
        raise
    except (TypeError, ValueError, RecursionError) as exc:
        raise JSONEncodeError(str(exc)) from exc


def _reject_constant(name: str) -> object:
    raise ValueError(f"{name} is not valid JSON")


def _check_depth(text: str) -> None:
    """Refuse documents nested deeper than ``MAX_DEPTH`` before parsing them recursively."""
    depth = 0
    in_string = False
    escaped = False
    for index, char in enumerate(text):
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char in "[{":
            depth += 1
            if depth > MAX_DEPTH:
                raise JSONDecodeError(f"Nesting deeper than {MAX_DEPTH} levels", text, index)
        elif char in "]}":
            depth -= 1


def loads(data: str | bytes | bytearray | memoryview) -> Any:  # noqa: ANN401
    """Parse a JSON document."""
    text = ""
    try:
        if isinstance(data, memoryview):
            data = data.tobytes()
        text = data if isinstance(data, str) else bytes(data).decode("utf-8")
        if text.count("[") + text.count("{") > MAX_DEPTH:
            _check_depth(text)
        return json.loads(text, parse_constant=_reject_constant)
    except JSONDecodeError:
        raise
    except (ValueError, RecursionError) as exc:
        raise JSONDecodeError(str(exc), text, 0) from exc
