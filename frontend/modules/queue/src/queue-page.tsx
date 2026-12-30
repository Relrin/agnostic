// The durable queue: health, workers, jobs by state, and the job aside for failed-job recovery.
import { describeError, problemCode, type QueueJobOut } from "@agnostic/api";
import { formatCount } from "@agnostic/core";
import {
  Button,
  Callout,
  Checkbox,
  DataTable,
  EmptyState,
  ErrorState,
  InfoTip,
  KindLabel,
  LoadingRows,
  PageActions,
  PageIntro,
  Pager,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
  type Column,
} from "@agnostic/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Columns3, RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ConfigStrip, StatCards, Workers } from "./health";
import { JobDetail, JobStatusText } from "./job-detail";
import {
  JOB_STATUSES,
  PAGE_SIZE,
  TAB_LABEL,
  configNumber,
  configText,
  formatAge,
  formatSeconds,
  invalidateQueue,
  kindOf,
  secondsSince,
  useQueueJobs,
  useQueueOverview,
  useQueueSummary,
  type JobStatus,
  type StatusTab,
} from "./queue-api";

type Filters = { status: StatusTab; job: string | undefined; page: number };

function readFilters(search: Record<string, unknown>): Filters {
  const text = (key: string) => (typeof search[key] === "string" && search[key] ? search[key] : undefined);
  const status = text("status");
  const page = typeof search.page === "number" ? search.page : Number(text("page") ?? 1);
  return {
    status: JOB_STATUSES.includes(status as JobStatus) ? (status as JobStatus) : "all",
    job: text("job"),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

const TAB_TONE: Partial<Record<StatusTab, "warning" | "danger">> = { paused: "warning", failed: "danger" };

/** `/i/:instance/queue?status=&job=&page=`: durable-queue health, workers, jobs by state, failed-job recovery. */
export function QueuePage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const instance = params.instance ?? "";
  const filters = readFilters(search);
  const go = (next: Partial<Filters>) => {
    const merged = { ...filters, ...next };
    void navigate({
      to: `/i/${encodeURIComponent(instance)}/queue`,
      search: {
        ...(merged.status !== "all" ? { status: merged.status } : {}),
        ...(merged.job ? { job: merged.job } : {}),
        ...(merged.page > 1 ? { page: merged.page } : {}),
      },
    });
  };

  const summary = useQueueSummary(instance);
  const allowed = summary.data !== undefined && summary.data.access !== null;
  const overview = useQueueOverview(instance, allowed);
  const jobs = useQueueJobs(instance, filters.status, filters.page, allowed);
  const refused = [overview.error, jobs.error].find((error) => problemCode(error) === "queue_requires_admin");
  const countsOnly = summary.data?.access === null || refused !== undefined;
  const explanation =
    summary.data?.explanation ?? (refused === undefined ? undefined : describeError(refused).reason);
  const counts = overview.data?.summary.counts ?? summary.data?.counts;
  const oldestQueued =
    overview.data?.summary.oldest_queued_age_seconds ?? summary.data?.oldest_queued_age_seconds;
  const config = overview.data?.config;
  const rows = jobs.data?.data ?? [];
  // The first job stays open beside the list until another is picked, so the aside is never empty.
  const activeJob = filters.job ?? (jobs.isPlaceholderData ? undefined : rows[0]?.id);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <PageActions side="start">
        <QueueStoreStatus config={config} />
      </PageActions>
      <PageActions>
        <Button
          variant="icon"
          size="32"
          aria-label="Refresh"
          className="border border-border-subtle"
          onClick={() => {
            void invalidateQueue(queryClient);
          }}
        >
          <RefreshCw aria-hidden />
        </Button>
      </PageActions>
      <div className="flex min-w-0 flex-col gap-6 p-6 lg:flex-[3_1_560px] lg:overflow-y-auto">
        <PageIntro title="Queue" infoLabel="About the queue">
          Background runs accepted with <code className="font-mono">durable=True</code>. Jobs survive
          restarts, and workers claim them under a heartbeat lease.
        </PageIntro>

        {summary.isError ? (
          <ErrorState {...describeError(summary.error)} onRetry={() => void summary.refetch()} />
        ) : summary.isPending ? (
          <LoadingRows rows={4} label="Loading the queue" />
        ) : (
          <>
            <StatCards
              instance={instance}
              counts={counts}
              oldestQueued={oldestQueued}
              overview={countsOnly ? undefined : overview.data}
            />
            {countsOnly ? (
              <CountsOnly counts={counts} explanation={explanation} />
            ) : (
              <>
                {overview.isError ? (
                  <ErrorState {...describeError(overview.error)} onRetry={() => void overview.refetch()} />
                ) : overview.data ? (
                  <Workers instance={instance} overview={overview.data} queued={counts?.queued} />
                ) : (
                  <LoadingRows rows={2} label="Loading workers" />
                )}
                <JobsSection
                  instance={instance}
                  filters={filters}
                  activeJob={activeJob}
                  counts={counts}
                  oldestQueued={oldestQueued}
                  retention={configNumber(config, "retention_seconds")}
                  jobs={jobs}
                  go={go}
                />
                {config && <ConfigStrip config={config} />}
              </>
            )}
          </>
        )}
      </div>
      {activeJob && allowed && !countsOnly && (
        <JobDetail key={activeJob} instance={instance} jobId={activeJob} />
      )}
    </div>
  );
}

/** "Durable" (or the warning that it isn't) in the top bar; where jobs are stored sits behind its (i) button. */
function QueueStoreStatus({ config }: { config: Record<string, unknown> | undefined }) {
  if (!config || typeof config.durable !== "boolean") return null;
  const db = configText(config, "db");
  const table = configText(config, "table");
  const where = [db, table && `(table ${table})`].filter(Boolean).join(" ");
  if (!config.durable)
    return <span className="text-[13px] text-warning">Not durable: jobs are lost on restart</span>;
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-fg-secondary">
      Durable
      <InfoTip label="Where jobs are stored">
        Jobs are stored in {where || "the queue database"} and survive restarts.
      </InfoTip>
    </span>
  );
}

function CountsOnly({
  counts,
  explanation,
}: {
  counts: Record<string, number> | undefined;
  explanation: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-fg-secondary tabular-nums">
        {JOB_STATUSES.map((status) => `${TAB_LABEL[status]} ${formatCount(counts?.[status] ?? 0)}`).join(
          " · ",
        )}
      </p>
      <Callout tone="info" title="You see counts only">
        {explanation ??
          "The queue is admin-only in AgentOS. Operators reach it through the control plane with queue:operate."}
      </Callout>
    </div>
  );
}

function tabNote(
  status: StatusTab,
  oldestQueued: number | null | undefined,
  retention: number | undefined,
): ReactNode {
  switch (status) {
    case "all":
      return "Newest first";
    case "queued":
      return typeof oldestQueued === "number" ? `Oldest waiting ${formatAge(oldestQueued)}` : undefined;
    case "paused":
      return "Paused for human input; not retried as failures";
    case "failed":
      return "Requeue grants one more attempt with the same run_id";
    case "completed":
      return retention ? `Deleted after ${formatSeconds(retention)}` : undefined;
    default:
      return undefined;
  }
}

/** Columns most people don't need while triaging; they're one click away in the column menu. */
const OPTIONAL_COLUMNS = [
  { id: "deployment", label: "Deployment" },
  { id: "key", label: "Idempotency-Key" },
] as const;
type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number]["id"];

function ColumnToggle({
  shown,
  onChange,
}: {
  shown: readonly OptionalColumn[];
  onChange: (next: OptionalColumn[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="28" className="border-border-subtle">
          <Columns3 aria-hidden />
          Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-56 flex-col gap-2 p-3">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[12px] font-medium text-fg-muted">Extra columns</legend>
          {OPTIONAL_COLUMNS.map((column) => (
            <Checkbox
              key={column.id}
              label={column.label}
              checked={shown.includes(column.id)}
              onCheckedChange={(checked) => {
                onChange(checked === true ? [...shown, column.id] : shown.filter((id) => id !== column.id));
              }}
            />
          ))}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}

function JobsSection({
  instance,
  filters,
  activeJob,
  counts,
  oldestQueued,
  retention,
  jobs,
  go,
}: {
  instance: string;
  filters: Filters;
  activeJob: string | undefined;
  counts: Record<string, number> | undefined;
  oldestQueued: number | null | undefined;
  retention: number | undefined;
  jobs: ReturnType<typeof useQueueJobs>;
  go: (next: Partial<Filters>) => void;
}) {
  const [shown, setShown] = useState<OptionalColumn[]>([]);
  const rows = jobs.data?.data ?? [];
  const total = jobs.data?.total ?? null;
  const hasNext = total === null ? rows.length === PAGE_SIZE : filters.page * PAGE_SIZE < total;
  const encoded = encodeURIComponent(instance);
  const note = tabNote(filters.status, oldestQueued, retention);

  const columns: Column<QueueJobOut>[] = [
    {
      id: "run_id",
      header: "Run ID",
      cell: (row) => (
        <Link
          to={`/i/${encoded}/queue`}
          search={{
            ...(filters.status !== "all" ? { status: filters.status } : {}),
            ...(filters.page > 1 ? { page: filters.page } : {}),
            job: row.id,
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          className="font-mono text-[12px] text-fg no-underline hover:underline"
        >
          {row.run_id}
        </Link>
      ),
    },
    {
      id: "component",
      header: "Component",
      cell: (row) => (
        <span className="flex min-w-0 items-baseline gap-2">
          <code className="truncate font-mono text-[12px]">{row.component_id ?? "—"}</code>
          <KindLabel kind={kindOf(row.component_type) ?? row.component_type ?? "run"} className="shrink-0" />
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <span className="flex flex-col items-start gap-0.5">
          <JobStatusText status={row.status} quiet />
          {row.detail && <span className="text-[12px] text-fg-muted">{row.detail}</span>}
        </span>
      ),
    },
    {
      id: "attempt",
      header: "Attempt",
      align: "right",
      cell: (row) => (
        <span className="whitespace-nowrap text-fg-secondary">
          {row.attempt} of {row.max_attempts}
        </span>
      ),
    },
    ...(shown.includes("deployment")
      ? [
          {
            id: "deployment",
            header: "Deployment",
            cell: (row: QueueJobOut) => (
              <code className="font-mono text-[12px] text-fg-secondary">{row.deployment ?? "—"}</code>
            ),
          },
        ]
      : []),
    {
      id: "age",
      header: "Age",
      align: "right",
      cell: (row) => {
        const seconds = secondsSince(row.created_at);
        return (
          <span className="whitespace-nowrap text-fg-secondary">
            {seconds === undefined ? "—" : formatAge(seconds)}
          </span>
        );
      },
    },
    ...(shown.includes("key")
      ? [
          {
            id: "key",
            header: "Idempotency-Key",
            cell: (row: QueueJobOut) => (
              <span
                title={row.idempotency_key ?? undefined}
                className="block max-w-[180px] truncate font-mono text-[12px] text-fg-secondary"
              >
                {row.idempotency_key ?? "—"}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <section aria-labelledby="queue-jobs" className="flex flex-col gap-3">
      <h2 id="queue-jobs" className="sr-only">
        Jobs
      </h2>
      <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle">
        <Tabs
          className="min-w-0 flex-1"
          value={filters.status}
          onValueChange={(value) => {
            // Leaving `job` out selects the new tab's first job once it loads.
            go({ status: value as StatusTab, job: undefined, page: 1 });
          }}
        >
          <TabsList panels={false} aria-label="Job status" className="flex-wrap border-b-0">
            {(["all", ...JOB_STATUSES] as const).map((status) => {
              const count = status === "all" ? undefined : counts?.[status];
              return (
                <TabsTrigger
                  key={status}
                  value={status}
                  {...(typeof count === "number" ? { count } : {})}
                  {...(TAB_TONE[status] && count ? { countTone: TAB_TONE[status] } : {})}
                >
                  {TAB_LABEL[status]}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>
        <ColumnToggle shown={shown} onChange={setShown} />
      </div>
      {jobs.isError ? (
        <ErrorState {...describeError(jobs.error)} onRetry={() => void jobs.refetch()} />
      ) : jobs.isPending ? (
        <LoadingRows rows={5} label="Loading jobs" />
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <div className={cn(shown.length ? "min-w-[820px]" : "min-w-[640px]")}>
            <DataTable
              label="Jobs"
              columns={columns}
              rows={rows}
              rowKey={(row) => row.id}
              selectedKey={activeJob ?? ""}
              onRowClick={(row) => {
                go({ job: row.id });
              }}
              empty={
                <EmptyState
                  title={
                    filters.status === "all"
                      ? "No jobs in the queue"
                      : `No ${TAB_LABEL[filters.status].toLowerCase()} jobs`
                  }
                />
              }
              footer={
                <>
                  <span className="mr-auto flex flex-wrap items-center gap-x-3">
                    {note && <span>{note}</span>}
                    {filters.status === "paused" && (
                      <Link to={`/i/${encoded}/approvals`}>Review approvals</Link>
                    )}
                  </span>
                  <Pager
                    summary={`Showing ${formatCount(rows.length)} of ${formatCount(total ?? rows.length)}`}
                    onPrevious={
                      filters.page > 1
                        ? () => {
                            go({ page: filters.page - 1, job: undefined });
                          }
                        : undefined
                    }
                    onNext={
                      hasNext
                        ? () => {
                            go({ page: filters.page + 1, job: undefined });
                          }
                        : undefined
                    }
                  />
                </>
              }
            />
          </div>
        </div>
      )}
    </section>
  );
}
