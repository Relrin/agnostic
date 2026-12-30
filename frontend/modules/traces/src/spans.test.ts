import { describe, expect, it } from "vitest";

import { formatSeconds } from "./spans";

describe("formatSeconds", () => {
  it("reads every timing in seconds", () => {
    expect(formatSeconds(30_000)).toBe("30.0 s");
    expect(formatSeconds(64_000)).toBe("64.0 s");
    expect(formatSeconds(900)).toBe("0.9 s");
    expect(formatSeconds(1_234_500)).toBe("1234.5 s");
  });

  it("keeps short spans apart and blanks missing ones", () => {
    expect(formatSeconds(42)).toBe("0.04 s");
    expect(formatSeconds(0)).toBe("0.0 s");
    expect(formatSeconds(undefined)).toBe("—");
  });
});
