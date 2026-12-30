import { cn } from "../lib/cn";

export type EntityKindName = "agent" | "team" | "workflow" | "model" | "tool" | "step" | "function";

const KIND = {
  agent: { label: "Agent", className: "text-entity-agent" },
  team: { label: "Agent team", className: "text-entity-team" },
  workflow: { label: "Workflow", className: "text-entity-workflow" },
  model: { label: "Model", className: "text-entity-model" },
  tool: { label: "Tool", className: "text-entity-tool" },
  step: { label: "Step", className: "text-fg-secondary" },
  function: { label: "Function", className: "text-entity-fn" },
} as const satisfies Record<EntityKindName, { label: string; className: string }>;

/** Normalises the kind words AgentOS and the control plane use ("agent_team", "teams", "fn"). */
export function toEntityKind(kind: string): EntityKindName | undefined {
  const key = kind.toLowerCase().replace(/s$/, "");
  if (key === "agent_team" || key === "agent team") return "team";
  if (key === "fn") return "function";
  return key in KIND ? (key as EntityKindName) : undefined;
}

/** The kind word in its entity colour: "Agent", "Agent team", "Workflow", "Tool"… */
export function KindLabel({ kind, className }: { kind: string; className?: string }) {
  const name = toEntityKind(kind);
  if (!name) return <span className={cn("text-[12px] text-fg-muted", className)}>{kind}</span>;
  return (
    <span className={cn("text-[12px] font-medium", KIND[name].className, className)}>{KIND[name].label}</span>
  );
}

export function entityKindLabel(kind: string): string {
  const name = toEntityKind(kind);
  return name ? KIND[name].label : kind;
}
