// Access written as text rather than chips: a role name followed by the instance it applies on. The instance is
// tinted by environment, so production stands out in a long list without a badge on every grant.
import type { InstanceOut } from "@agnostic/api";
import { EnvBadge, cn } from "@agnostic/ui";
import type { ReactNode } from "react";

const ENV_TEXT = {
  production: "text-warning",
  staging: "text-info",
  development: "text-fg-secondary",
} as const;

/** `prod-agentos` in the environment's tone, or "all instances" for a binding without one. */
export function InstanceName({ instance }: { instance: InstanceOut | undefined }) {
  if (!instance) return <span className="text-[12px] text-fg-muted">all instances</span>;
  return <span className={cn("font-mono text-[12px]", ENV_TEXT[instance.env_tag])}>{instance.slug}</span>;
}

/** An instance heading inside an aside: the slug, flagged only when it's production (where a slip costs most). */
export function InstanceHeading({ instance, muted = false }: { instance: InstanceOut; muted?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <code className={cn("font-mono text-[13px]", muted && "text-fg-secondary")}>{instance.slug}</code>
      {instance.env_tag === "production" && <EnvBadge env="production" />}
    </span>
  );
}

/** "Operator prod-agentos", "agents:billing-agent:run prod-agentos ends 30 Nov". */
export function GrantText({
  name,
  scoped,
  instance,
  expires,
  title,
}: {
  name: string;
  /** A grant of explicit scopes rather than a role: shown as code. */
  scoped: boolean;
  instance: InstanceOut | undefined;
  expires?: string | null | undefined;
  title?: string | undefined;
}) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap" title={title}>
      <span className={cn(scoped && "font-mono text-[12px]")}>{name}</span>
      <InstanceName instance={instance} />
      {expires && <span className="text-[12px] text-warning">{expires}</span>}
    </span>
  );
}

/** Grants side by side, wrapping onto new lines. */
export function GrantList({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-x-3 gap-y-0.5">{children}</div>;
}
