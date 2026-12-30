// Pairs an optimization's result with the memories it came from, so the preview can show each merge as
// "these memories → this one". AgentOS returns only the new list, so the pairing is by shared words.

export type MergeGroup = { before: string[]; after: string };

export type MergePlan = {
  /** Memories that several (or one reworded) old memories become. */
  groups: MergeGroup[];
  /** Old memories that come through word for word. */
  kept: string[];
  /** Old memories no new memory covers. */
  dropped: string[];
};

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "the",
  "to",
  "was",
  "were",
  "with",
]);

/** Below this share of a memory's words, it isn't counted as part of a new memory. */
const MIN_OVERLAP = 0.5;

export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word && !STOP_WORDS.has(word)),
  );
}

/** Shared words over the shorter text's words, 0 to 1: a short memory folded into a long one still scores high. */
export function overlap(left: string, right: string): number {
  const a = words(left);
  const b = words(right);
  const smaller = Math.min(a.size, b.size);
  if (smaller === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / smaller;
}

export function planMerges(before: readonly string[], after: readonly string[]): MergePlan {
  const untouched = new Set(after.filter((text) => before.includes(text)));
  const kept = before.filter((text) => untouched.has(text));
  const targets = after.filter((text) => !untouched.has(text));
  const members = new Map<string, string[]>(targets.map((text) => [text, []]));
  const dropped: string[] = [];
  for (const text of before) {
    if (untouched.has(text)) continue;
    // One new memory (the summarize strategy) stands for everything that wasn't kept.
    if (targets.length === 1 && targets[0] !== undefined) {
      members.get(targets[0])?.push(text);
      continue;
    }
    let best: string | undefined;
    let bestScore = 0;
    for (const target of targets) {
      const score = overlap(text, target);
      if (score > bestScore) {
        best = target;
        bestScore = score;
      }
    }
    if (best !== undefined && bestScore >= MIN_OVERLAP) members.get(best)?.push(text);
    else dropped.push(text);
  }
  const groups = targets.map((text) => ({ before: members.get(text) ?? [], after: text }));
  return { groups, kept, dropped };
}

/** "Merges 4 memories into 2, keeps 1 as it is and drops 3." */
export function mergeSummary(plan: MergePlan): string {
  const merged = plan.groups.reduce((total, group) => total + group.before.length, 0);
  const parts = [
    `Merges ${String(merged)} ${merged === 1 ? "memory" : "memories"} into ${String(plan.groups.length)}`,
  ];
  if (plan.kept.length > 0)
    parts.push(`keeps ${String(plan.kept.length)} as ${plan.kept.length === 1 ? "it is" : "they are"}`);
  if (plan.dropped.length > 0) parts.push(`drops ${String(plan.dropped.length)}`);
  const sentence =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
  return `${sentence ?? ""}. Nothing changes until you apply.`;
}
