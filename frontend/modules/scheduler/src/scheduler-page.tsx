import { describeError } from "@agnostic/api";
import { formatCount, formatInZone, useCan } from "@agnostic/core";
import {
  Button,
  DataTable,
  EmptyState,
  EntitySquare,
  ErrorState,
  LoadingRows,
  PageActions,
  PageIntro,
  Switch,
  Tooltip,
  cn,
  toast,
  type Column,
} from "@agnostic/ui";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Plus, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { DisableDialog } from "./schedule-actions";
import { RunState, ScheduleDetail } from "./schedule-detail";
import { ScheduleFormDialog } from "./schedule-form";
import {
  targetLabel,
  times,
  useScheduleActions,
  useSchedulerStatus,
  useSchedules,
  type Schedule,
} from "./schedules-api";

type Form = { mode: "new" } | { mode: "edit"; schedule: Schedule };

function StatusLine({ running, interval }: { running: boolean | null | undefined; interval: number | null }) {
  if (running === undefined) return null;
  const text =
    running === null ? "Scheduler status unknown" : running ? "Scheduler running" : "Scheduler stopped";
  return (
    <span
      role="status"
      title={running && interval ? `Checks for due schedules every ${String(interval)} s` : undefined}
      className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap text-fg-secondary"
    >
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          running === null ? "bg-fg-muted" : running ? "bg-accent" : "bg-danger",
        )}
      />
      {text}
    </span>
  );
}

function LastRun({ schedule }: { schedule: Schedule }) {
  const last = schedule.last_runs[0];
  if (!last) return <span className="text-fg-muted">No runs yet</span>;
  const failures = schedule.consecutive_failures;
  return <RunState state={last.status} suffix={failures > 1 ? ` ×${String(failures)}` : undefined} />;
}

function FailureBanner({ instance, schedule }: { instance: string; schedule: Schedule }) {
  const last = schedule.last_runs[0];
  const today = last?.triggered_at
    ? formatInZone(last.triggered_at, schedule.timezone).startsWith("Today")
    : false;
  const error = schedule.last_runs.find((run) => run.error)?.error;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-card border border-danger/35 px-4 py-3 text-[13px]"
    >
      <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden />
      <p className="min-w-0 flex-[1_1_300px]">
        <strong className="font-medium">
          {schedule.name} failed {times(schedule.consecutive_failures)}
          {today ? " today" : " in a row"}.
        </strong>{" "}
        <span className="text-fg-secondary">
          {error ? `${error.replace(/\.$/, "")}. ` : ""}
          {schedule.enabled
            ? "The schedule stays enabled until someone disables it."
            : "The schedule is disabled."}
        </span>
      </p>
      {last?.run_id && (
        <Link
          to={`/i/${encodeURIComponent(instance)}/traces`}
          search={{ run_id: last.run_id }}
          className="shrink-0"
        >
          Open trace
        </Link>
      )}
    </div>
  );
}

/** `/i/:instance/scheduler?schedule=`: cron schedules that start background runs, each in its own timezone. */
export function SchedulerPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instance = params.instance ?? "";
  const selectedId = typeof search.schedule === "string" ? search.schedule : undefined;
  const go = (next: { schedule?: string | undefined }, focus = false) => {
    setFocusDetail(focus);
    void navigate({
      to: `/i/${encodeURIComponent(instance)}/scheduler`,
      search: next.schedule ? { schedule: next.schedule } : {},
    });
  };

  const schedules = useSchedules(instance);
  const status = useSchedulerStatus(instance);
  const actions = useScheduleActions(instance);
  const writeScope = useCan("schedules:write", instance).allowed === true;
  const deleteScope = useCan("schedules:delete", instance).allowed === true;
  const canWrite = status.data ? status.data.can_write : writeScope;
  const canDelete = status.data ? status.data.can_delete : deleteScope;
  const canCustom = status.data?.can_custom_endpoint === true;
  const [disabling, setDisabling] = useState<Schedule | undefined>(undefined);
  const [form, setForm] = useState<Form | undefined>(undefined);
  // After a delete the panel moves to the next schedule; focus follows it instead of falling back to the page.
  const [focusDetail, setFocusDetail] = useState(false);

  const rows = schedules.data?.data ?? [];
  const total = schedules.data?.total ?? rows.length;
  const selected = rows.find((row) => row.id === selectedId) ?? rows[0];
  const failing = rows.filter((row) => row.consecutive_failures > 0);

  const setEnabled = (schedule: Schedule, enabled: boolean, reason?: string) => {
    actions.setEnabled.mutate(
      { schedule, enabled, reason },
      {
        onSuccess: () => {
          toast(enabled ? `Enabled ${schedule.name}` : `Disabled ${schedule.name}`, {
            action: {
              label: "Undo",
              onClick: () => {
                actions.setEnabled.mutate({
                  schedule,
                  enabled: !enabled,
                  reason: enabled ? schedule.disabled_note?.reason : undefined,
                });
              },
            },
          });
        },
      },
    );
  };
  const toggle = (schedule: Schedule, enabled: boolean) => {
    if (enabled) setEnabled(schedule, true);
    else setDisabling(schedule);
  };

  const columns: Column<Schedule>[] = [
    {
      id: "schedule",
      header: "Schedule",
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <button
            type="button"
            className="max-w-full cursor-pointer self-start truncate text-left font-mono text-[13px] hover:underline"
            onClick={(event) => {
              event.stopPropagation();
              go({ schedule: row.id });
            }}
          >
            {row.name}
          </button>
          <span className="flex items-center gap-1.5 text-[12px] text-fg-muted">
            {row.target_kind !== "custom" && <EntitySquare kind={row.target_kind} />}
            {targetLabel(row)}
          </span>
        </div>
      ),
    },
    {
      id: "when",
      header: "When",
      cell: (row) => (
        <div className="flex flex-col gap-0.5">
          <span>{row.human ?? row.cron_expr ?? "Only when triggered"}</span>
          {row.cron_expr ? (
            <span className="font-mono text-[12px] text-fg-muted">
              {row.cron_expr} · {row.timezone}
            </span>
          ) : (
            <span className="text-[12px] text-fg-muted">{row.timezone}</span>
          )}
        </div>
      ),
    },
    {
      id: "next",
      header: "Next run",
      cell: (row) =>
        row.enabled ? (
          <span className="whitespace-nowrap tabular-nums">
            {formatInZone(row.next_run_at, row.timezone)}
          </span>
        ) : (
          <span className="text-fg-muted">Disabled</span>
        ),
    },
    {
      id: "last",
      header: "Last run",
      className: "whitespace-nowrap",
      cell: (row) => <LastRun schedule={row} />,
    },
    {
      id: "enabled",
      header: "Enabled",
      cell: (row) => (
        // The switch toggles the schedule; it doesn't select the row.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <span
          className="inline-flex"
          title={canWrite ? undefined : "Needs schedules:write"}
          onClick={(event) => {
            event.stopPropagation();
          }}
        >
          <Switch
            size="sm"
            label={`Enable ${row.name}`}
            hideLabel
            checked={row.enabled}
            disabled={!canWrite}
            onCheckedChange={(next) => {
              toggle(row, next);
            }}
          />
        </span>
      ),
    },
  ];

  const newButton = (
    <Button
      variant="primary"
      size="32"
      disabled={!canWrite}
      onClick={() => {
        setForm({ mode: "new" });
      }}
    >
      <Plus aria-hidden />
      New schedule
    </Button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <PageActions side="start">
        <StatusLine
          running={status.data ? status.data.running : undefined}
          interval={status.data?.poll_interval_seconds ?? null}
        />
      </PageActions>
      <PageActions>
        {canWrite ? (
          newButton
        ) : (
          <Tooltip content="Needs schedules:write">
            <span title="Needs schedules:write" className="inline-flex">
              {newButton}
            </span>
          </Tooltip>
        )}
      </PageActions>

      <section
        aria-label="Schedule list"
        className="flex min-w-0 flex-col gap-4 overflow-y-auto p-6 lg:flex-[3_1_560px]"
      >
        <PageIntro title="Scheduler" infoLabel="About the scheduler">
          Cron schedules that start background runs on this instance. Times are in each schedule&apos;s own
          timezone.
        </PageIntro>

        {failing.map((schedule) => (
          <FailureBanner key={schedule.id} instance={instance} schedule={schedule} />
        ))}

        {schedules.isError ? (
          <ErrorState {...describeError(schedules.error)} onRetry={() => void schedules.refetch()} />
        ) : schedules.isPending ? (
          <LoadingRows label="Loading schedules" />
        ) : rows.length === 0 ? (
          <EmptyState title="No schedules yet">
            A schedule starts a background run of an agent, team or workflow on a cron, in its own timezone.
          </EmptyState>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <div className="min-w-[680px]">
              <DataTable
                label="Schedules"
                columns={columns}
                rows={rows}
                rowKey={(row) => row.id}
                selectedKey={selected?.id}
                onRowClick={(row) => {
                  go({ schedule: row.id });
                }}
                footer={
                  <span className="mr-auto font-mono text-[12px]">
                    GET /schedules · {formatCount(total)} schedule{total === 1 ? "" : "s"} · enable and
                    disable need schedules:write
                  </span>
                }
              />
            </div>
          </div>
        )}
      </section>

      {selected && (
        <ScheduleDetail
          key={selected.id}
          instance={instance}
          schedule={selected}
          canWrite={canWrite}
          canDelete={canDelete}
          focusOnMount={focusDetail}
          onEdit={() => {
            setForm({ mode: "edit", schedule: selected });
          }}
          onToggle={(enabled) => {
            toggle(selected, enabled);
          }}
          onDeleted={() => {
            go({ schedule: undefined }, true);
          }}
        />
      )}

      <DisableDialog
        schedule={disabling}
        onCancel={() => {
          setDisabling(undefined);
        }}
        onConfirm={(schedule, reason) => {
          setDisabling(undefined);
          setEnabled(schedule, false, reason);
        }}
      />
      {form && (
        <ScheduleFormDialog
          instance={instance}
          schedule={form.mode === "edit" ? form.schedule : undefined}
          canCustom={canCustom}
          onClose={() => {
            setForm(undefined);
          }}
          onSaved={(saved) => {
            setForm(undefined);
            go({ schedule: saved.id });
          }}
        />
      )}
    </div>
  );
}
