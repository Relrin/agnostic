"""The kernel's JSON codec: compact bytes, native datetimes, UUIDs, enums and dataclasses, strict parsing."""

import enum
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time

import pytest

from agnostic_kernel import jsoncodec


class Color(enum.Enum):
    RED = "red"


class Level(enum.IntEnum):
    HIGH = 3


@dataclass
class Point:
    x: int
    when: datetime


def test_dumps_is_compact_utf8_bytes() -> None:
    assert jsoncodec.dumps({"a": [1, 2.5, None, True], "é": "ü/\n"}) == '{"a":[1,2.5,null,true],"é":"ü/\\n"}'.encode()


def test_dumps_sort_keys_and_indent() -> None:
    assert jsoncodec.dumps({"b": 1, "a": {"d": [], "c": {}}}, sort_keys=True) == b'{"a":{"c":{},"d":[]},"b":1}'
    assert jsoncodec.dumps({"b": [1], "a": 2}, indent=2, sort_keys=True) == b'{\n  "a": 2,\n  "b": [\n    1\n  ]\n}'


def test_dumps_native_types() -> None:
    when = datetime(2026, 1, 2, 3, 4, 5, 6000, tzinfo=UTC)
    ident = uuid.UUID("12345678-1234-5678-1234-567812345678")
    value = {
        "dt": when,
        "naive": datetime.fromisoformat("2026-01-02T03:04:05"),
        "d": date(2026, 1, 2),
        "t": time(3, 4),
        "id": ident,
        "color": Color.RED,
        "level": Level.HIGH,
        "point": Point(1, when),
        "tuple": (1, 2),
    }
    assert jsoncodec.loads(jsoncodec.dumps(value)) == {
        "dt": "2026-01-02T03:04:05.006000+00:00",
        "naive": "2026-01-02T03:04:05",
        "d": "2026-01-02",
        "t": "03:04:00",
        "id": "12345678-1234-5678-1234-567812345678",
        "color": "red",
        "level": 3,
        "point": {"x": 1, "when": "2026-01-02T03:04:05.006000+00:00"},
        "tuple": [1, 2],
    }


def test_dumps_default_handles_other_types() -> None:
    assert jsoncodec.dumps({"s": {1}}, default=sorted) == b'{"s":[1]}'
    assert jsoncodec.dumps([ValueError("boom")], default=str) == b'["boom"]'


def test_dumps_non_finite_floats_become_null() -> None:
    point = Point(1, datetime(2026, 1, 1, tzinfo=UTC))
    assert jsoncodec.dumps({"a": float("nan"), "b": [float("inf"), 1.5], "p": point}) == (
        b'{"a":null,"b":[null,1.5],"p":{"x":1,"when":"2026-01-01T00:00:00+00:00"}}'
    )


@pytest.mark.parametrize("value", [{1, 2}, b"raw", {"s": "\ud800"}])
def test_dumps_rejects_unserializable_values(value: object) -> None:
    with pytest.raises(jsoncodec.JSONEncodeError):
        _ = jsoncodec.dumps(value)


def test_dumps_rejects_circular_references() -> None:
    loop: list[object] = []
    loop.append(loop)
    with pytest.raises(jsoncodec.JSONEncodeError):
        _ = jsoncodec.dumps(loop)


def test_encode_error_is_a_type_error() -> None:
    assert issubclass(jsoncodec.JSONEncodeError, TypeError)


@pytest.mark.parametrize(
    "data",
    [
        '{"a":[1,"é"]}',
        '{"a":[1,"é"]}'.encode(),
        bytearray('{"a":[1,"é"]}'.encode()),
        memoryview(b'{"a":[1,"\xc3\xa9"]}'),
    ],
)
def test_loads_accepts_text_and_buffers(data: str | bytes | bytearray | memoryview) -> None:
    assert jsoncodec.loads(data) == {"a": [1, "é"]}


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"{",
        b'{"a":1}x',
        b"NaN",
        b'{"a":Infinity}',
        b"[-Infinity]",
        b'"\xff"',
        b"1" * 5000,
        b"[" * (jsoncodec.MAX_DEPTH + 1) + b"]" * (jsoncodec.MAX_DEPTH + 1),
        b'{"a":' * 100_000,
    ],
)
def test_loads_reports_every_malformed_input_as_decode_error(data: bytes) -> None:
    with pytest.raises(jsoncodec.JSONDecodeError):
        _ = jsoncodec.loads(data)


def test_loads_allows_nesting_up_to_the_limit_and_brackets_in_strings() -> None:
    depth = jsoncodec.MAX_DEPTH
    assert jsoncodec.loads("[" * depth + "]" * depth) is not None
    assert jsoncodec.loads(f'["{"[" * 5000}"]') == ["[" * 5000]
    assert jsoncodec.loads('["\\"[[[["]') == ['"[[[[']


def test_decode_error_is_a_value_error() -> None:
    assert issubclass(jsoncodec.JSONDecodeError, ValueError)
