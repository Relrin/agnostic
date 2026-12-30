import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "../lib/cn";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[4px] px-2 py-px text-[12px] leading-[18px] font-medium whitespace-nowrap",
  {
    variants: {
      tone: {
        success: "bg-accent/12 text-accent",
        warning: "bg-warning/13 text-warning",
        danger: "bg-danger/12 text-danger",
        info: "bg-[var(--info-tint)] text-info",
        muted: "bg-surface-hover text-fg-secondary",
        outline: "border border-border-strong bg-transparent text-fg-secondary",
      },
    },
    defaultVariants: { tone: "muted" },
  },
);

export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeVariants({ tone }), className)} {...props} />;
}

const STATUS_TONES = {
  COMPLETED: "success",
  APPROVED: "success",
  OK: "success",
  ALLOWED: "success",
  ACTIVE: "success",
  REGISTERED: "success",
  RUNNING: "info",
  STAGING: "info",
  PENDING: "warning",
  PAUSED: "warning",
  DRAFT: "warning",
  PRODUCTION: "warning",
  DISCOVERED: "warning",
  FAILED: "danger",
  ERROR: "danger",
  DENIED: "danger",
  REJECTED: "danger",
  TIMEOUT: "danger",
  EXPIRED: "muted",
  CANCELLED: "muted",
  QUEUED: "muted",
} as const satisfies Record<string, NonNullable<BadgeProps["tone"]>>;

/** Statuses that need no attention: with `quietWhenOk` they read as muted text instead of a chip. */
const OK_STATUSES = new Set([
  "COMPLETED",
  "APPROVED",
  "OK",
  "ALLOWED",
  "ACTIVE",
  "REGISTERED",
  "CANCELLED",
  "PENDING",
]);

/** "IN_PROGRESS" → "In progress". */
export function statusLabel(status: string): string {
  const words = status.replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type StatusPillProps = Omit<BadgeProps, "tone" | "children"> & {
  /** Status word as AgentOS or the control plane reports it, e.g. "COMPLETED", "paused". */
  status: string;
  tone?: BadgeProps["tone"];
  /** Completed, OK, Allowed and other no-attention states render as plain muted text. */
  quietWhenOk?: boolean;
};

/** A status word in sentence case on a tinted chip; the tone follows the status unless given. */
export function StatusPill({ status, tone, quietWhenOk = false, className, ...props }: StatusPillProps) {
  const key = status.toUpperCase();
  if (quietWhenOk && OK_STATUSES.has(key)) {
    return (
      <span data-slot="status-text" className={cn("text-[13px] text-fg-muted", className)} {...props}>
        {statusLabel(status)}
      </span>
    );
  }
  const resolved = tone ?? (key in STATUS_TONES ? STATUS_TONES[key as keyof typeof STATUS_TONES] : "muted");
  return (
    <Badge tone={resolved} className={className} {...props}>
      {statusLabel(status)}
    </Badge>
  );
}
