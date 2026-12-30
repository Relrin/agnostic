import {
  describeError,
  observeOverview,
  observeOverviewOptions,
  type ActivityOut,
  type AttentionOut,
  type KpiOut,
  type OverviewOut,
  type PrimitiveOut,
} from "@agnostic/api";
import {
  formatCalendarDay,
  formatCount,
  formatDuration,
  formatPercent,
  formatRelative,
  useInstances,
  findInstance,
} from "@agnostic/core";
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  KindLabel,
  KpiTile,
  LoadingRows,
  PageActions,
  PageIntro,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ShareList,
  Skeleton,
  StackedBarChart,
  cn,
  type Column,
  type KpiDelta,
} from "@agnostic/ui";
import { AnswerView, AskBox, suggestionsFor, useAnswer, useAssistant } from "@agnostic/assistant";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronRight, Clock, Plus, RefreshCw, ShieldAlert, TrendingDown, TrendingUp } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { GetStarted } from "./get-started";

type Range = "24h" | "7d" | "30d";

const RANGE_LABEL: Record<Range, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};
const RANGE_SPAN: Record<Range, string> = { "24h": "24 hours", "7d": "7 days", "30d": "30 days" };
const PREVIOUS: Record<Range, string> = {
  "24h": " vs previous 24 hours",
  "7d": " vs previous 7 days",
  "30d": " vs previous 30 days",
};
const TABLE_TITLE = "Agents, agent teams and workflows";

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** Delta label and sentiment: for runs and sessions up is good, for errors and latency up is bad. */
export function kpiDelta(
  kpi: KpiOut | null | undefined,
  kind: "count" | "rate" | "latency",
  context: string,
): KpiDelta | undefined {
  if (kpi?.delta === null || kpi?.delta === undefined || kpi.previous === null) return undefined;
  const direction = kpi.delta > 0 ? "up" : kpi.delta < 0 ? "down" : "flat";
  const magnitude = Math.abs(kpi.delta);
  const label =
    kind === "rate"
      ? `${(magnitude * 100).toFixed(1)} pt`
      : kind === "latency"
        ? formatDuration(magnitude)
        : kpi.delta_pct === null
          ? formatCount(magnitude)
          : `${String(Math.abs(Math.round(kpi.delta_pct)))}%`;
  const goodWhenUp = kind === "count";
  const sentiment = direction === "flat" ? "neutral" : (direction === "up") === goodWhenUp ? "good" : "bad";
  return { label, direction, sentiment, context };
}

function scoped(instance: string, target: string): string {
  return `/i/${encodeURIComponent(instance)}/${target}`;
}

/** Backtick-quoted names in server copy ("`refund_customer` on billing-agent") render as code. */
function withCode(text: string): ReactNode[] {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="font-mono text-[12px] text-fg">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

const LINK = "text-[13px]";

/** A titled surface: the heading row, then the body (padded unless it brings its own edges, like a table). */
function Panel({
  title,
  action,
  padded = true,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  padded?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-card border border-border-subtle bg-surface",
        className,
      )}
    >
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 id={id} className="text-[14px] font-medium">
          {title}
        </h2>
        {action}
      </header>
      <div className={cn("flex min-h-0 flex-1 flex-col", padded && "gap-3 px-4 pb-4")}>{children}</div>
    </section>
  );
}

const ATTENTION_ICON = {
  approval_backlog: ShieldAlert,
  eval_regression: TrendingDown,
  schedule_failing: Clock,
  error_spike: TrendingUp,
} as const;

function AttentionRow({ item, instance }: { item: AttentionOut; instance: string }) {
  const Icon = ATTENTION_ICON[item.kind];
  return (
    <li
      className={cn(
        "relative flex items-center gap-3 px-4 py-4",
        item.action && "hover:bg-[rgb(236_237_239/0.04)]",
      )}
    >
      <Icon
        className={cn("size-4 shrink-0", item.severity === "danger" ? "text-danger" : "text-warning")}
        strokeWidth={1.5}
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {item.action ? (
          // The link stretches over the whole row, so the row is one click target with one accessible name.
          <Link
            to={scoped(instance, item.action.target)}
            className="font-medium text-fg no-underline after:absolute after:inset-0 after:content-['']"
          >
            {withCode(item.title)}
          </Link>
        ) : (
          <span className="font-medium">{withCode(item.title)}</span>
        )}
        <span className="text-[13px] break-words text-fg-secondary">{withCode(item.detail)}</span>
      </div>
      {item.action && <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />}
    </li>
  );
}

function AttentionSection({
  items,
  instance,
  loading,
}: {
  items: readonly AttentionOut[];
  instance: string;
  loading: boolean;
}) {
  return (
    <section aria-labelledby="attention-heading" className="flex flex-col gap-3">
      <h2 id="attention-heading" className="text-[14px] font-medium">
        Needs attention
      </h2>
      {loading ? (
        <div className="flex flex-col gap-px overflow-hidden rounded-card border border-border-subtle">
          <Skeleton className="h-16 rounded-none" />
          <Skeleton className="h-16 rounded-none" />
        </div>
      ) : items.length === 0 ? (
        <p className="text-[13px] text-fg-secondary">
          Nothing needs you right now: no pending approvals, failing schedules or error spikes.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border-subtle overflow-hidden rounded-card border border-border-subtle bg-surface">
          {items.map((item) => (
            <AttentionRow key={item.key} item={item} instance={instance} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Kpis({ overview, range }: { overview: OverviewOut | undefined; range: Range }) {
  const kpis = overview?.kpis;
  const loading = overview === undefined;
  const context = PREVIOUS[range];
  const failed = kpis?.failed_runs?.value;
  return (
    <section
      aria-label={`Key metrics, ${RANGE_LABEL[range].toLowerCase()}`}
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      <KpiTile
        label="Runs"
        loading={loading}
        value={formatCount(kpis?.runs?.value)}
        delta={kpiDelta(kpis?.runs, "count", context)}
      />
      <KpiTile
        label="Sessions"
        loading={loading}
        value={formatCount(kpis?.sessions?.value)}
        delta={kpiDelta(kpis?.sessions, "count", context)}
      />
      <KpiTile
        label="Error rate"
        loading={loading}
        value={formatPercent(kpis?.error_rate?.value)}
        delta={kpiDelta(kpis?.error_rate, "rate", "")}
        detail={failed !== undefined && failed !== null ? ` · ${formatCount(failed)} failed runs` : undefined}
        estimate={overview?.sampled ?? false}
      />
      <KpiTile
        label="p95 run latency"
        loading={loading}
        value={formatDuration(kpis?.p95_latency_ms?.value)}
        delta={kpiDelta(kpis?.p95_latency_ms, "latency", "")}
        estimate={overview?.sampled ?? false}
      />
    </section>
  );
}

function shortDay(iso: string): string {
  return formatCalendarDay(iso);
}

function Unavailable({ reason }: { reason: string | undefined }) {
  return <p className="text-[13px] text-fg-muted">{reason ?? "Not available on this instance."}</p>;
}

/** Stored components open in their Studio editor; code-defined ones can't be edited there, so they open in Chat. */
function primitiveHref(instance: string, row: PrimitiveOut): string {
  const id = encodeURIComponent(row.id);
  return row.live_version === null && row.draft_version === null
    ? scoped(instance, `chat/${row.type}s/${id}`)
    : scoped(instance, `studio/${row.type}s/${id}`);
}

function primitiveColumns(instance: string, range: Range): Column<PrimitiveOut>[] {
  return [
    {
      id: "name",
      header: "Name",
      cell: (row) => (
        <Link
          to={primitiveHref(instance, row)}
          // The row opens the same place; stopping here keeps one navigation and the link's own new-tab gestures.
          onClick={(event) => {
            event.stopPropagation();
          }}
          className="font-mono text-[13px] text-fg no-underline hover:underline"
        >
          {row.id}
        </Link>
      ),
    },
    { id: "type", header: "Type", cell: (row) => <KindLabel kind={row.type} className="text-[13px]" /> },
    {
      id: "version",
      header: "Version",
      cell: (row) =>
        row.live_version === null && row.draft_version === null ? (
          <span className="text-fg-muted">Code</span>
        ) : (
          <span className="inline-flex gap-2 whitespace-nowrap">
            {row.live_version !== null && <span>v{row.live_version}</span>}
            {row.draft_version !== null && <span className="text-fg-muted">Draft v{row.draft_version}</span>}
          </span>
        ),
    },
    {
      id: "runs",
      header: `Runs (${RANGE_SPAN[range]})`,
      align: "right",
      cell: (row) => formatCount(row.runs),
    },
    {
      id: "errors",
      header: "Error rate",
      align: "right",
      cell: (row) => (
        <span
          className={row.error_rate !== null && row.error_rate >= 0.05 ? "text-danger" : undefined}
          title={`${formatCount(row.errors)} failed ${row.errors === 1 ? "run" : "runs"}`}
        >
          {formatPercent(row.error_rate)}
        </span>
      ),
    },
  ];
}

/** "Maya Chen approved refund_customer on billing-agent": the actor in bold and the resource as code. */
function ActivitySentence({ item }: { item: ActivityOut }) {
  const actor = item.actor.display;
  const rest = actor && item.summary.startsWith(actor) ? item.summary.slice(actor.length) : item.summary;
  const resource = item.resource_display;
  const at = resource ? rest.indexOf(resource) : -1;
  return (
    <span>
      {rest !== item.summary && <span className="font-medium">{actor}</span>}
      {at < 0 || !resource ? (
        <span className="text-fg-secondary">{rest}</span>
      ) : (
        <>
          <span className="text-fg-secondary">{rest.slice(0, at)}</span>
          <code className="font-mono text-[12px] text-fg">{resource}</code>
          <span className="text-fg-secondary">{rest.slice(at + resource.length)}</span>
        </>
      )}
    </span>
  );
}

function Activity({ items }: { items: readonly ActivityOut[] }) {
  if (items.length === 0)
    return <p className="text-[13px] text-fg-muted">No activity on this instance yet.</p>;
  return (
    <ul aria-label="Recent activity" className="flex flex-col">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex flex-col gap-0.5 border-t border-border-subtle py-3 text-[13px] last:pb-1"
        >
          <ActivitySentence item={item} />
          <span className="text-[12px] text-fg-muted">{formatRelative(item.occurred_at)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Components named by failing attention items ("daily-brief failed twice" → "daily-brief"). */
function failingComponents(attention: readonly AttentionOut[]): string[] {
  return attention
    .filter((item) => item.kind === "schedule_failing" || item.kind === "error_spike")
    .map((item) => item.title.split(" ")[0] ?? "")
    .filter((name) => name.length > 0);
}

/** Ask your OS on Home: the question, then its answer streaming in below with a link to the conversation. */
function AskSection({
  instance,
  attention,
  notice,
}: {
  instance: string;
  attention: readonly AttentionOut[];
  notice: string | null | undefined;
}) {
  const { available } = useAssistant();
  const [asked, setAsked] = useState<{ messageId: string; conversationId: string | null }>();
  const answer = useAnswer(instance, asked?.messageId);
  if (!available) return null;
  return (
    <div id="ask" className="flex flex-col gap-3">
      <AskBox
        instance={instance}
        context="page:home"
        notice={notice}
        info
        className="max-w-none rounded-card bg-surface"
        suggestions={suggestionsFor("home", failingComponents(attention))}
        onAsked={(accepted) => {
          setAsked({ messageId: accepted.message_id, conversationId: accepted.conversation_id });
        }}
      />
      {asked && (
        <div className="flex flex-col gap-2">
          <AnswerView state={answer.state} onStop={() => void answer.stop()} />
          {asked.conversationId && (
            <Link
              to="/i/$instance/ask"
              params={{ instance }}
              search={{ conversation: asked.conversationId }}
              data-link
              className={cn(LINK, "self-start")}
            >
              Open conversation
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

/** `/i/:instance/home`: what needs attention, how the instance is doing, and what changed. */
export function HomePage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const instanceRef = params.instance ?? "";
  const instances = useInstances();
  const instance = findInstance(instances.data, instanceRef);
  const [range, setRange] = useState<Range>("7d");
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const options = observeOverviewOptions({ path: { instance: instanceRef }, query: { range } });
  const overview = useQuery({
    ...options,
    queryFn: instanceRef ? (options.queryFn ?? skipToken) : skipToken,
    staleTime: 60_000,
  });
  // Refresh skips the 60-second server cache and puts the fresh overview where the page reads it.
  const refresh = useMutation({
    mutationFn: async () =>
      (
        await observeOverview({
          path: { instance: instanceRef },
          query: { range, refresh: true },
          throwOnError: true,
        })
      ).data,
    onSuccess: (fresh) => {
      queryClient.setQueryData(options.queryKey, fresh);
    },
  });
  const assistant = useAssistant();
  const data = overview.data;
  const counts = data?.counts;
  const unavailable = data?.unavailable ?? {};
  const busy = overview.isFetching || refresh.isPending;
  const total = counts ? (counts.agents ?? 0) + (counts.teams ?? 0) + (counts.workflows ?? 0) : undefined;

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-6 pt-6 pb-10">
      <PageActions>
        <Button
          variant="outline"
          size="32"
          className="w-8 px-0"
          aria-label="Refresh"
          disabled={busy}
          onClick={() => {
            refresh.mutate();
          }}
        >
          <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden />
        </Button>
        <Button asChild variant="primary" size="32">
          <Link to={scoped(instanceRef, "studio/agents")}>
            <Plus aria-hidden />
            New agent
          </Link>
        </Button>
      </PageActions>

      <PageIntro
        title="Overview"
        meta={
          counts
            ? `${plural(counts.agents ?? 0, "agent", "agents")} · ${plural(counts.teams ?? 0, "agent team", "agent teams")} · ${plural(counts.workflows ?? 0, "workflow", "workflows")} on ${instance?.display_name ?? instanceRef}`
            : (instance?.display_name ?? instanceRef)
        }
        actions={
          <Select
            value={range}
            onValueChange={(value) => {
              setRange(value as Range);
            }}
          >
            <SelectTrigger aria-label="Time range" className="h-8 w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(RANGE_LABEL) as Range[]).map((value) => (
                <SelectItem key={value} value={value}>
                  {RANGE_LABEL[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <GetStarted instance={instanceRef} />

      {overview.isError ? (
        <ErrorState
          {...describeError(overview.error)}
          onRetry={() => {
            void overview.refetch();
          }}
        />
      ) : (
        <>
          <AttentionSection
            items={data?.attention ?? []}
            instance={instanceRef}
            loading={overview.isPending}
          />

          <div className="flex flex-wrap gap-6">
            <Panel
              title={TABLE_TITLE}
              padded={false}
              className="flex-[2_1_560px]"
              action={
                data?.primitives ? (
                  <Link to={scoped(instanceRef, "studio/agents")} data-link className={LINK}>
                    Show all {formatCount(Math.max(total ?? 0, data.primitives.length))}
                  </Link>
                ) : undefined
              }
            >
              {overview.isPending ? (
                <div className="px-4 pb-4">
                  <LoadingRows rows={5} label="Loading agents, agent teams and workflows" />
                </div>
              ) : data?.primitives ? (
                <div className="border-t border-border-subtle">
                  <DataTable
                    label={`${TABLE_TITLE} by runs in the ${RANGE_LABEL[range].toLowerCase()}`}
                    bordered={false}
                    columns={primitiveColumns(instanceRef, range)}
                    rows={data.primitives.slice(0, 8)}
                    rowKey={(row) => `${row.type}:${row.id}`}
                    onRowClick={(row) => {
                      void navigate({ to: primitiveHref(instanceRef, row) });
                    }}
                    empty={
                      <EmptyState title="No agents, agent teams or workflows on this instance yet">
                        Register one in the runtime&apos;s code, or build one in Studio.
                      </EmptyState>
                    }
                  />
                </div>
              ) : (
                <div className="px-4 pb-4">
                  <Unavailable reason={unavailable.primitives} />
                </div>
              )}
            </Panel>
            <Panel
              title="Recent activity"
              className="flex-[1_1_300px]"
              action={
                <Link to="/access/audit" data-link className={LINK}>
                  Audit log
                </Link>
              }
            >
              {overview.isPending ? (
                <LoadingRows rows={4} label="Loading activity" />
              ) : data?.activity ? (
                <Activity items={data.activity} />
              ) : (
                <Unavailable reason={unavailable.activity} />
              )}
            </Panel>
          </div>

          <Kpis overview={data} range={range} />
          {data?.sampled && (
            <p className="-mt-3 text-[12px] text-fg-muted">
              Error rate and latency come from the newest traces only (dashed tiles): this instance has more
              runs than one overview scans.
            </p>
          )}

          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <Panel title="Runs per day">
              {overview.isPending ? (
                <Skeleton className="h-48" />
              ) : data?.runs_per_day ? (
                <StackedBarChart
                  label={`Runs per day, ${shortDay(data.runs_per_day[0]?.date ?? "")} to ${shortDay(data.runs_per_day.at(-1)?.date ?? "")}`}
                  categoryKey="date"
                  formatCategory={shortDay}
                  data={data.runs_per_day.map((day) => ({
                    date: day.date,
                    completed: day.completed,
                    failed: day.failed,
                  }))}
                  series={[
                    { key: "completed", label: "Completed", color: "var(--accent)" },
                    { key: "failed", label: "Failed", color: "var(--danger)" },
                  ]}
                />
              ) : (
                <Unavailable reason={unavailable.kpis ?? unavailable.metrics} />
              )}
            </Panel>
            <Panel
              title="Model usage by runs"
              action={
                <Link to={scoped(instanceRef, "metrics")} data-link className={LINK}>
                  Open Metrics
                </Link>
              }
            >
              {overview.isPending ? (
                <LoadingRows rows={3} label="Loading model usage" />
              ) : data?.model_usage && data.model_usage.length > 0 ? (
                <ShareList
                  items={data.model_usage.map((model) => ({
                    key: model.model_id,
                    label: model.model_id,
                    value: `${formatCount(model.runs)} · ${formatPercent(model.share, 0)}`,
                    share: model.share,
                  }))}
                />
              ) : (
                <Unavailable
                  reason={
                    unavailable.model_usage ?? unavailable.metrics ?? "No model calls in this range yet."
                  }
                />
              )}
            </Panel>
          </div>

          <AskSection
            instance={instanceRef}
            attention={data?.attention ?? []}
            notice={assistant.status?.data_notice}
          />
        </>
      )}
    </div>
  );
}
