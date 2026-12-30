import { ChevronsUpDown, Globe } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../lib/cn";
import { groupDigits } from "../lib/format";
import { Badge } from "../primitives/badge";
import { InfoTip } from "../primitives/info-tip";

export type Environment = "production" | "staging" | "development";

const ENV_TONE = { production: "warning", staging: "info", development: "muted" } as const;

const ENV_LABEL = { production: "Production", staging: "Staging", development: "Development" } as const;

export function EnvBadge({ env }: { env: Environment }) {
  return <Badge tone={ENV_TONE[env]}>{ENV_LABEL[env]}</Badge>;
}

/** Instance switcher button (36px, radius 9) */
export function InstanceSwitcher({
  name,
  env,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  name: string;
  env: Environment;
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex h-9 cursor-pointer items-center gap-2 rounded-button border border-border-subtle bg-surface pr-3 pl-2 text-[14px] hover:border-border-strong",
        className,
      )}
    >
      <Globe className="size-4 text-fg-muted" aria-hidden />
      {/* Visible text stays part of the accessible name (WCAG 2.5.3 label in name). */}
      <span className="sr-only">Switch AgentOS instance:</span>
      <span className="font-medium">{name}</span>
      {/* Only production is flagged: it's the one environment where a slip costs something. */}
      {env === "production" && <EnvBadge env={env} />}
      <ChevronsUpDown className="size-4 text-fg-muted" aria-hidden />
    </button>
  );
}

export type Health = {
  state: "healthy" | "degraded" | "down" | "unknown";
  latencyMs?: number;
  version?: string;
};

/** `● Healthy · 38 ms · agno 3.1.12` */
export function HealthIndicator({ health, compact = false }: { health: Health; compact?: boolean }) {
  const label = { healthy: "Healthy", degraded: "Degraded", down: "Unreachable", unknown: "Unknown" }[
    health.state
  ];
  const details: string[] = [];
  if (health.latencyMs !== undefined) details.push(`${health.latencyMs} ms`);
  if (health.version) details.push(`agno ${health.version}`);
  // Compact: just the state; latency and version move into the title.
  const text = compact ? label : [label, ...details].join(" · ");
  return (
    <span
      className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap text-fg-secondary"
      role="status"
      {...(compact && details.length > 0 ? { title: details.join(" · ") } : {})}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          health.state === "healthy" && "bg-accent",
          health.state === "degraded" && "bg-warning",
          health.state === "down" && "bg-danger",
          health.state === "unknown" && "bg-neutral-mark",
        )}
      />
      {text}
    </span>
  );
}

/** Top header bar: min-height 56, padding 8/24, border-bottom; left cluster wraps on narrow screens. */
export function PageHeader({
  start,
  end,
  className,
}: {
  start: ReactNode;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border-subtle px-6 py-2 lg:flex-nowrap",
        className,
      )}
    >
      {/* From lg up the bar stays one row: the actions keep their size and the breadcrumb side gives way. */}
      <div className="flex min-w-0 flex-wrap items-center gap-3 lg:flex-1 lg:flex-nowrap">{start}</div>
      {end && <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">{end}</div>}
    </header>
  );
}

/**
 * Page title: an h1 (24px, weight 500) with the explainer behind an (i) button, and optional actions on the right.
 * Prefer `PageActions` for the page's primary buttons, so they sit in the top bar.
 */
export function PageIntro({
  title,
  children,
  info,
  infoLabel,
  actions,
  meta,
}: {
  title: ReactNode;
  /** The explainer. Shown behind the (i) button next to the title. */
  children?: ReactNode;
  /** Same as `children`; wins when both are given. */
  info?: ReactNode;
  /** Accessible name of the (i) button; defaults to "About <title>" when the title is text. */
  infoLabel?: string;
  actions?: ReactNode;
  /** A line under the title that stays visible (counts, "Used by …"). */
  meta?: ReactNode;
}) {
  const explainer = info ?? children;
  const label = infoLabel ?? (typeof title === "string" ? `About ${title.toLowerCase()}` : "About this page");
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex max-w-3xl min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="min-w-0 text-[24px] leading-8 font-medium tracking-[-0.01em] break-words">
            {title}
          </h1>
          {explainer && <InfoTip label={label}>{explainer}</InfoTip>}
        </div>
        {meta && <div className="text-[13px] text-fg-secondary">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** "Show all 16" table footer link. */
export function ShowAllLink({
  count,
  onClick,
  children,
}: {
  count?: number;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover:text-white cursor-pointer text-[13px] text-fg underline decoration-[rgb(236_237_239/0.32)] underline-offset-3"
    >
      {children ?? (count === undefined ? "Show all" : `Show all ${groupDigits(count)}`)}
    </button>
  );
}
