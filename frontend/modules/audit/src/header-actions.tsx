// The audit log's top-bar pieces: the SIEM streaming status ("● Streaming to SIEM", with the sink and the last
// delivery as its detail) and the overflow menu with the hash-chain integrity check.
import {
  auditStreamStatusOptions,
  auditVerifyChainMutation,
  describeError,
  type StreamStatusOut,
  type VerifyOut,
} from "@agnostic/api";
import { formatCount, withQueryFn } from "@agnostic/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  cn,
  toast,
} from "@agnostic/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Ellipsis, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { shortAgo } from "./audit-api";

export const SIEM_SETTINGS = "/org/settings/siem";

const SINK_KIND: Record<StreamStatusOut["sinks"][number]["kind"], string> = {
  https_webhook: "HTTPS webhook",
  syslog: "Syslog",
  otlp_logs: "OTLP logs",
};

/** Re-renders every `ms` so "2 s ago" keeps moving. */
function useNow(ms: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, ms);
    return () => {
      clearInterval(timer);
    };
  }, [ms]);
  return now;
}

/** The short status for the top bar, the sink and last delivery as its detail, and the dot color. */
export function streamText(
  status: StreamStatusOut,
  now: Date = new Date(),
): { text: string; detail: string; tone: string } {
  const enabled = status.sinks.filter((sink) => sink.enabled);
  const failing = enabled.filter((sink) => sink.status === "failing");
  const first = enabled[0] ?? status.sinks[0];
  const kind =
    enabled.length > 1 ? `${String(enabled.length)} sinks` : first ? SINK_KIND[first.kind] : "SIEM";
  const last = shortAgo(status.last_event_at, now);
  if (status.streaming && failing.length === 0)
    return {
      text: "Streaming to SIEM",
      detail: [kind, last ? `last event sent ${last}` : undefined].filter(Boolean).join(", "),
      tone: "bg-accent",
    };
  if (failing.length)
    return {
      text: "SIEM delivery failing",
      detail: failing[0] ? SINK_KIND[failing[0].kind] : kind,
      tone: "bg-danger",
    };
  return { text: "SIEM streaming paused", detail: kind, tone: "bg-fg-muted" };
}

/**
 * "● Streaming to SIEM" for the top bar; the sink and last delivery are in the title and the screen-reader text,
 * so the bar stays short. Hidden when no sink is configured, or the status can't be read.
 */
export function SiemStatus() {
  const status = useQuery({
    ...withQueryFn(auditStreamStatusOptions()),
    retry: false,
    refetchInterval: 15_000,
  });
  const now = useNow(5_000);
  if (!status.data || status.data.sinks.length === 0) return null;
  const { text, detail, tone } = streamText(status.data, now);
  return (
    <span
      role="status"
      title={detail}
      className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap text-fg-secondary"
    >
      <span aria-hidden className={cn("size-2 rounded-full", tone)} />
      <span>{text}</span>
      <span className="sr-only">: {detail}</span>
    </span>
  );
}

function verifyMessage(result: VerifyOut): string {
  return result.ok
    ? `Hash chain intact · ${formatCount(result.checked)} events checked`
    : `Hash chain broken at ${result.first_broken_event_id ?? "an unknown event"} (${formatCount(result.checked)} checked)`;
}

/** "⋯": verify the tamper-evidence chain over the current date range (only shown when events carry hashes). */
export function OverflowMenu({
  since,
  until,
  onOpenEvent,
}: {
  since: string | undefined;
  until: string | undefined;
  onOpenEvent: (id: string) => void;
}) {
  const verify = useMutation({
    ...auditVerifyChainMutation(),
    onSuccess: (result) => {
      if (result.ok) {
        toast.success(verifyMessage(result));
        return;
      }
      const broken = result.first_broken_event_id;
      toast.error(verifyMessage(result), {
        ...(broken
          ? {
              action: {
                label: "Open",
                onClick: () => {
                  onOpenEvent(broken);
                },
              },
            }
          : {}),
      });
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="icon" size="32" aria-label="More actions" className="border border-border-subtle">
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={verify.isPending}
          onSelect={() => {
            verify.mutate({ body: { since: since ?? null, until: until ?? null } });
          }}
        >
          <ShieldCheck aria-hidden />
          Verify integrity
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
