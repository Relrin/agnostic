import { describe, expect, it } from "vitest";

import { mergeSummary, overlap, planMerges } from "./merge-groups";

describe("planMerges", () => {
  it("puts each old memory under the new one that shares most of its words", () => {
    const plan = planMerges(
      [
        "Was double-charged on order #4471; refund requested on 31 Oct.",
        "Was charged twice for order #4471.",
        "Uses the mobile app on Android.",
        "Uses the Android app.",
        "Prefers email over phone.",
        "Lives in Lisbon.",
      ],
      [
        "Double-charged on order #4471; refund requested on 31 Oct and waiting for approval.",
        "Uses the Android mobile app.",
        "Prefers email over phone.",
      ],
    );
    expect(plan.groups).toEqual([
      {
        before: [
          "Was double-charged on order #4471; refund requested on 31 Oct.",
          "Was charged twice for order #4471.",
        ],
        after: "Double-charged on order #4471; refund requested on 31 Oct and waiting for approval.",
      },
      {
        before: ["Uses the mobile app on Android.", "Uses the Android app."],
        after: "Uses the Android mobile app.",
      },
    ]);
    expect(plan.kept).toEqual(["Prefers email over phone."]);
    expect(plan.dropped).toEqual(["Lives in Lisbon."]);
    expect(mergeSummary(plan)).toBe(
      "Merges 4 memories into 2, keeps 1 as it is and drops 1. Nothing changes until you apply.",
    );
  });

  it("folds everything into a single summary", () => {
    const plan = planMerges(["A cat.", "A dog."], ["Has pets."]);
    expect(plan.groups).toEqual([{ before: ["A cat.", "A dog."], after: "Has pets." }]);
    expect(mergeSummary(plan)).toBe("Merges 2 memories into 1. Nothing changes until you apply.");
  });

  it("scores overlap against the shorter text, ignoring stop words", () => {
    expect(overlap("Uses the Android app.", "Uses the Android mobile app.")).toBe(1);
    expect(overlap("Lives in Lisbon.", "Uses the Android app.")).toBe(0);
  });
});
