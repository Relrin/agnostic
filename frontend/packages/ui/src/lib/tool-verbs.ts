// The verb an approval button uses for a tool: "Approve refund" / "Reject refund" for refund_customer.

const VERBS: readonly [RegExp, string][] = [
  [/refund/, "refund"],
  [/(^|_)(send|post)_?(email|mail|message|reply)?/, "send"],
  [/(^|_)(delete|remove|drop)(_|$)/, "deletion"],
  [/(^|_)(deploy|release|publish)(_|$)/, "deploy"],
  [/(^|_)(pay|charge|transfer)(_|$)/, "payment"],
  [/(^|_)(write|update|edit|create)(_|$)/, "change"],
];

/** The noun for a tool's approval buttons, or undefined when no specific verb fits ("Approve" alone). */
export function approvalNoun(toolName: string): string | undefined {
  const name = toolName.toLowerCase();
  for (const [pattern, noun] of VERBS) if (pattern.test(name)) return noun;
  return undefined;
}

/** "Approve refund" / "Approve". */
export function approveLabel(toolName: string): string {
  const noun = approvalNoun(toolName);
  return noun ? `Approve ${noun}` : "Approve";
}

/** "Reject refund" / "Reject". */
export function rejectLabel(toolName: string): string {
  const noun = approvalNoun(toolName);
  return noun ? `Reject ${noun}` : "Reject";
}
