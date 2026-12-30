// The detail aside of a schedule: actions with the scopes they need, a note (failing, paused by a person, or
// disabled by AgentOS), "When it runs", the request it sends, and its run history.
import { describeError } from "@agnostic/api";
import { formatDuration, formatInZone, formatRelative } from "@agnostic/core";
import {
  Badge,
  Button,
  DetailAside,
  ErrorState,
  JsonView,
  LoadingRows,
  cn,
  statusLabel,
  toast,
} from "@agnostic/ui";
import { Link } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

import { DeleteDialog, ScopeHint } from "./schedule-actions";
import { usePreview, useScheduleActions, useScheduleRuns, type Schedule } from "./schedules-api";
import { CronReadout, RunPreview } from "./when-it-runs";

type Tone = "error" | "info" | "muted";

/** Run states that need someone to look; every other state reads as plain text. */
const ERROR_STATES = new Set(["ERROR", "FAILED", "TIMEOUT"]);

function isErrorState(state: string): boolean {
  return ERROR_STATES.has(state.toUpperCase());
}

/** A run state: a red chip for failures, plain text otherwise, so the failures stand out. */
export function RunState({ state, suffix }: { state: string; suffix?: string | undefined }) {
  if (isErrorState(state))
    return (
      <Badge tone="danger">
        {statusLabel(state)}
        {suffix}
      </Badge>
    );
  return (
    <span className="text-fg-secondary">
      {statusLabel(state)}
      {suffix}
    </span>
  );
}

function Note({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <p
      data-tone={tone}
      className={cn(
        "rounded-control border p-3 text-[13px] text-fg",
        tone === "error" && "border-danger/35",
        tone === "info" && "border-warning/35",
        tone === "muted" && "border-border-strong",
      )}
    >
      {children}
    </p>
  );
}

function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  const id = `schedule-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <header className="flex items-baseline justify-between gap-2">
        <h3 id={id} className="text-[14px] font-medium">
          {title}
        </h3>
        {meta}
      </header>
      {children}
    </section>
  );
}

function Fact({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className={cn("m-0 min-w-0 tabular-nums", mono && "font-mono break-all")}>{children}</dd>
    </>
  );
}

const seconds = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : `${String(value)} s`;

export function ScheduleDetail({
  instance,
  schedule,
  canWrite,
  canDelete,
  onEdit,
  onToggle,
  onDeleted,
  focusOnMount = false,
}: {
  instance: string;
  schedule: Schedule;
  canWrite: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onToggle: (enabled: boolean) => void;
  onDeleted: () => void;
  /** Moves focus to the heading, e.g. after the schedule that had focus was deleted. */
  focusOnMount?: boolean;
}) {
  const actions = useScheduleActions(instance);
  const cron = schedule.cron_expr ?? "";
  const preview = usePreview(instance, cron, schedule.timezone);
  const runs = useScheduleRuns(instance, schedule.id);
  const [deleting, setDeleting] = useState(false);
  const id = encodeURIComponent(schedule.id);
  const failing = schedule.consecutive_failures;
  const lastError = schedule.last_runs.find((run) => run.error)?.error;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-1">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-mono text-[16px] font-medium break-all focus-visible:outline-none"
        >
          {schedule.name}
        </h2>
        {schedule.description && <p className="text-[13px] text-fg-secondary">{schedule.description}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ScopeHint allowed={canWrite} scope="schedules:write" call={`POST /schedules/${id}/trigger`}>
          <Button
            variant="outline"
            size="32"
            disabled={!canWrite || actions.trigger.isPending}
            onClick={() => {
              actions.trigger.mutate(schedule, {
                onSuccess: () => toast.success(`Triggered ${schedule.name}`),
                onError: (problem) => toast.error(describeError(problem).reason),
              });
            }}
          >
            <Play aria-hidden className="fill-current" />
            Trigger now
          </Button>
        </ScopeHint>
        <ScopeHint allowed={canWrite} scope="schedules:write" call={`PATCH /schedules/${id}`}>
          <Button variant="outline" size="32" disabled={!canWrite} onClick={onEdit}>
            Edit
          </Button>
        </ScopeHint>
        <ScopeHint
          allowed={canWrite}
          scope="schedules:write"
          call={`POST /schedules/${id}/${schedule.enabled ? "disable" : "enable"}`}
        >
          <Button
            variant="outline"
            size="32"
            disabled={!canWrite}
            onClick={() => {
              onToggle(!schedule.enabled);
            }}
          >
            {schedule.enabled ? "Disable" : "Enable"}
          </Button>
        </ScopeHint>
        <ScopeHint allowed={canDelete} scope="schedules:delete" call={`DELETE /schedules/${id}`}>
          <Button
            variant="destructive-outline"
            size="32"
            disabled={!canDelete}
            onClick={() => {
              setDeleting(true);
            }}
          >
            Delete
          </Button>
        </ScopeHint>
      </div>
    </div>
  );

  return (
    <DetailAside label="Schedule details" header={header}>
      <div className="flex flex-col gap-6">
        {failing > 0 && (
          <Note tone="error">
            {failing === 1 ? "The last attempt failed" : `The last ${String(failing)} attempts failed`}
            {lastError ? `: ${lastError.replace(/\.$/, "")}.` : "."}{" "}
            {schedule.enabled && "Nobody has disabled it: the scheduler keeps it enabled until someone does."}
          </Note>
        )}
        {schedule.disabled_note && (
          <Note tone="muted">
            Paused by {schedule.disabled_note.by_name}: {schedule.disabled_note.reason}{" "}
            <span className="text-fg-muted">· {formatRelative(schedule.disabled_note.at)}</span>
          </Note>
        )}
        {schedule.disabled_reason && <Note tone="info">{schedule.disabled_reason}</Note>}

        <Section title="When it runs">
          {cron ? <CronReadout cron={cron} /> : null}
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
            <Fact label="Timezone" mono>
              {schedule.timezone}
            </Fact>
          </dl>
          <RunPreview preview={preview} cron={cron} plain />
        </Section>

        <Section title="Request">
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
            <Fact label="Endpoint" mono>
              <span className="text-fg-secondary">{schedule.method}</span> {schedule.endpoint}
            </Fact>
            <Fact label="Timeout">{seconds(schedule.timeout_seconds)}</Fact>
            <Fact label="Retries">{String(schedule.max_retries)}</Fact>
            <Fact label="Retry delay">{seconds(schedule.retry_delay_seconds)}</Fact>
          </dl>
          <JsonView label="Request body" value={schedule.payload ?? {}} className="border-0" />
        </Section>

        <Section
          title="Run history"
          meta={<code className="font-mono text-[12px] text-fg-muted">GET /schedules/{"{id}"}/runs</code>}
        >
          {runs.isError ? (
            <ErrorState {...describeError(runs.error)} onRetry={() => void runs.refetch()} />
          ) : runs.isPending ? (
            <LoadingRows rows={3} label="Loading runs" />
          ) : runs.data.data.length === 0 ? (
            <p className="text-[13px] text-fg-muted">
              No runs yet{schedule.created_at ? ` · created ${formatRelative(schedule.created_at)}` : ""}
            </p>
          ) : (
            <ul aria-label="Runs" className="flex flex-col text-[13px]">
              {runs.data.data.map((run) => (
                <li
                  key={run.id}
                  className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] items-center gap-3 border-b border-border-subtle py-2 last:border-0"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="tabular-nums">{formatInZone(run.triggered_at, schedule.timezone)}</span>
                    {run.attempt_label !== "first attempt" && (
                      <span className="truncate text-[12px] text-fg-muted">{run.attempt_label}</span>
                    )}
                  </span>
                  <span className="flex flex-wrap items-center gap-1">
                    {run.states.map((state, index) => (
                      <Fragment key={`${state}-${String(index)}`}>
                        {index > 0 && (
                          <span aria-hidden className="text-fg-muted">
                            →
                          </span>
                        )}
                        <RunState state={state} />
                      </Fragment>
                    ))}
                  </span>
                  <span className="flex min-w-16 flex-col items-end text-fg-secondary">
                    <span className="tabular-nums">
                      {run.duration_seconds === null ? "—" : formatDuration(run.duration_seconds * 1000)}
                    </span>
                    {run.run_id && (
                      <Link
                        to={`/i/${encodeURIComponent(instance)}/traces`}
                        search={{ run_id: run.run_id }}
                        className="text-[12px]"
                      >
                        Trace
                      </Link>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <DeleteDialog
        schedule={schedule}
        open={deleting}
        pending={actions.remove.isPending}
        onOpenChange={setDeleting}
        onConfirm={() => {
          actions.remove.mutate(schedule, {
            onSuccess: () => {
              setDeleting(false);
              toast.success(`Deleted ${schedule.name}`);
              onDeleted();
            },
            onError: (problem) => toast.error(describeError(problem).reason),
          });
        }}
      />
    </DetailAside>
  );
}
