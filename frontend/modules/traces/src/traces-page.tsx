import {
  describeError,
  gatewayJson,
  jsonBody,
  observeSpanStatsOptions,
  observeTraceComparisonOptions,
  type AgentOS,
  type ComparisonRowOut,
  type TraceComparisonOut,
} from "@agnostic/api";
import { findInstance, formatCount, formatWhen, useCan, useComponents, useInstances } from "@agnostic/core";
import {
  Button,
  Callout,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Input,
  KindLabel,
  LoadingRows,
  Pager,
  SegmentedControl,
  SpanAttributes,
  SpanTree,
  SpanWaterfall,
  StatusPill,
  ThinBar,
  cn,
  toast,
  type Column,
  type GhostBar,
  MenuFilter,
  TextFilter,
} from "@agnostic/ui";
import { GeneratedText, useAssistant } from "@agnostic/assistant";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { CalendarDays, ChevronDown, GitCompareArrows, Link2, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { buildTraceFilter, type TraceFilters, type TraceRange } from "./build-filter";
import {
  flattenTrace,
  formatSeconds,
  modelRollup,
  traceDurationMs,
  traceTokens,
  type FlatSpan,
} from "./spans";

const PAGE_SIZE = 20;
const SLOW_MS = 30_000;
const RANGE_LABEL: Record<TraceRange, string> = {
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};
const STATS_WINDOW: Record<TraceRange, "24h" | "7d" | "30d"> = {
  "1h": "24h",
  "24h": "24h",
  "7d": "7d",
  "30d": "30d",
};
const WINDOW_LABEL = { "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days" } as const;

type SearchItem = AgentOS.TraceSummary & { tree?: AgentOS.TraceNode[] | null };
type SearchPage = { data: SearchItem[]; meta?: { total_count?: number | null } | null };
type Search = TraceFilters & { page: number; compare: boolean };

function readSearch(raw: Record<string, unknown>): Search {
  const text = (key: string) => (typeof raw[key] === "string" && raw[key] ? raw[key] : undefined);
  const status = text("status");
  const range = text("range");
  return {
    q: text("q"),
    status: status === "OK" || status === "ERROR" ? status : undefined,
    component: text("component"),
    user: text("user"),
    session: text("session"),
    runId: text("run_id"),
    range: range === "1h" || range === "7d" || range === "30d" ? range : "24h",
    page: typeof raw.page === "number" && raw.page > 1 ? raw.page : 1,
    compare: raw.compare === true || raw.compare === "true",
  };
}

function kindOf(trace: AgentOS.TraceSummary): "agent" | "team" | "workflow" | undefined {
  if (trace.workflow_id) return "workflow";
  if (trace.team_id) return "team";
  if (trace.agent_id) return "agent";
  return undefined;
}

function dayLabel(value: string | null | undefined): string {
  return formatWhen(value).split(" ")[0] ?? "";
}

/** OK needs no attention, so only the other states get a chip. */
function TraceStatus({ status }: { status: string }) {
  return status.toUpperCase() === "OK" ? null : <StatusPill status={status} />;
}

function traceColumns(): Column<SearchItem>[] {
  return [
    {
      id: "trace",
      header: "Trace",
      cell: (trace) => {
        const kind = kindOf(trace);
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-mono text-[13px]">{trace.name}</span>
              <TraceStatus status={trace.status} />
            </span>
            <span className="flex min-w-0 items-center gap-3 text-[12px] text-fg-muted">
              {kind && <KindLabel kind={kind} className="font-normal" />}
              <code className="truncate font-mono">{trace.user_id ?? "anonymous"}</code>
              <span className="shrink-0">{formatWhen(trace.start_time)}</span>
            </span>
          </div>
        );
      },
    },
    {
      id: "duration",
      header: "Duration",
      align: "right",
      cell: (trace) => {
        const duration = traceDurationMs(trace);
        return (
          <span className={cn("whitespace-nowrap", duration > SLOW_MS && "text-warning")}>
            {formatSeconds(duration)}
          </span>
        );
      },
    },
    {
      id: "spans",
      header: "Spans",
      align: "right",
      cell: (trace) => (
        <span className="text-fg-secondary">
          {trace.total_spans}
          {trace.error_count > 0 && (
            <span className="text-danger" title={`${String(trace.error_count)} failed`}>
              {" "}
              · {trace.error_count}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "tokens",
      header: "Tokens",
      align: "right",
      cell: (trace) => {
        const tokens = traceTokens(trace);
        return <span className="text-fg-secondary">{tokens ? formatCount(tokens) : "—"}</span>;
      },
    },
  ];
}

function SlowestSpans({ instance, range }: { instance: string; range: TraceRange }) {
  const options = observeSpanStatsOptions({ path: { instance }, query: { window: STATS_WINDOW[range] } });
  const stats = useQuery({ ...options, queryFn: instance ? (options.queryFn ?? skipToken) : skipToken });
  const slowest = stats.data?.stats[0]?.avg_duration_ms ?? 0;
  return (
    <section aria-labelledby="slowest-spans" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="slowest-spans" className="text-[14px] font-medium">
          Slowest span types
        </h2>
        <span className="text-[12px] text-fg-muted">
          Average duration, {WINDOW_LABEL[STATS_WINDOW[range]]}
        </span>
      </div>
      {stats.isPending ? (
        <LoadingRows rows={4} label="Loading span statistics" />
      ) : stats.isError ? (
        <p className="text-[13px] text-fg-muted">{describeError(stats.error).reason}</p>
      ) : stats.data.stats.length === 0 ? (
        <p className="text-[13px] text-fg-muted">No spans in this window yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {stats.data.stats.slice(0, 5).map((item) => (
            <li key={item.name} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="truncate font-mono text-[12px]">{item.name}</span>
                <span className="shrink-0 text-[12px] text-fg-secondary tabular-nums">
                  {formatSeconds(item.avg_duration_ms)} ×{formatCount(item.count)}
                </span>
              </div>
              <ThinBar share={slowest ? item.avg_duration_ms / slowest : 0} />
            </li>
          ))}
        </ul>
      )}
      {stats.data?.sampled && (
        <p className="text-[12px] text-fg-muted">From the newest {stats.data.traces_scanned} traces.</p>
      )}
    </section>
  );
}

function groupText(group: ComparisonRowOut["current"]): string {
  if (!group) return "Not run";
  return `${formatSeconds(group.mean_ms)}${group.count > 1 ? ` ×${String(group.count)}` : ""}`;
}

/** Leaf spans and the top-most spans that didn't run: what the comparison table shows. */
export function comparisonRows(rows: readonly ComparisonRowOut[]): ComparisonRowOut[] {
  const parents = new Set(
    rows.filter((row) => row.depth > 0).map((row) => row.path.slice(0, -1).join("\u0000")),
  );
  const notRun = new Set(rows.filter((row) => row.state === "not_run").map((row) => row.path.join("\u0000")));
  const seen = new Set<string>();
  return rows.filter((row) => {
    const parentNotRun = notRun.has(row.path.slice(0, -1).join("\u0000"));
    const leaf = !parents.has(row.path.join("\u0000"));
    const keep = row.state === "not_run" ? !parentNotRun : leaf;
    if (!keep || seen.has(row.name)) return false;
    seen.add(row.name);
    return true;
  });
}

/** "Why?" follow-ups go to Ask your OS with this trace as the context. */
function AskWhy({ instance, traceId }: { instance: string; traceId: string }) {
  const { available } = useAssistant();
  if (!available) return null;
  return (
    <Link
      to="/i/$instance/ask"
      params={{ instance }}
      search={{
        context: `trace:${traceId}`,
        q: "Why did this run behave differently from the last successful one?",
      }}
      data-link
    >
      Ask why
    </Link>
  );
}

function ComparisonBody({
  instance,
  traceId,
  comparison,
  loading,
  error,
  traceStart,
}: {
  instance: string;
  traceId: string;
  comparison: TraceComparisonOut | undefined;
  loading: boolean;
  error: unknown;
  traceStart: string;
}) {
  if (loading) return <LoadingRows rows={3} label="Comparing with the last successful run" />;
  if (error) return <p className="text-[13px] text-fg-muted">{describeError(error).reason}</p>;
  if (!comparison) return null;
  const baseline = comparison.baseline;
  if (!baseline) return <p className="text-[13px] text-fg-muted">{comparison.reason}</p>;
  const rows = comparisonRows(comparison.rows ?? []);
  return (
    <>
      <span className="-mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
        <span>{formatWhen(baseline.start_time)}</span>
        <code className="font-mono">{baseline.trace_id}</code>
        <span>{formatSeconds(baseline.duration_ms)}</span>
        {comparison.same_version === true && baseline.version !== null && (
          <span>Same version v{String(baseline.version)}</span>
        )}
      </span>
      <table className="w-full text-[13px]" aria-label="Span timings compared with the last successful run">
        <thead>
          <tr className="text-[12px] text-fg-muted">
            <th scope="col" className="py-1 text-left font-medium">
              Span
            </th>
            <th scope="col" className="py-1 pl-2 text-right font-medium">
              {dayLabel(baseline.start_time)}
            </th>
            <th scope="col" className="py-1 pl-2 text-right font-medium">
              {dayLabel(traceStart)}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.path.join("/")} className="border-t border-border-subtle">
              <td className="py-1 font-mono text-[12px] break-all">{row.name}</td>
              <td className="py-1 pl-2 text-right whitespace-nowrap tabular-nums">
                {groupText(row.baseline)}
              </td>
              <td
                className={cn(
                  "py-1 pl-2 text-right whitespace-nowrap tabular-nums",
                  (row.state === "error" || row.state === "slower") && "text-danger",
                  row.state === "faster" && "text-success",
                  row.state === "not_run" && "text-fg-muted",
                )}
              >
                {groupText(row.current)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {comparison.diagnosis && (
        <GeneratedText
          instance={instance}
          request={{ kind: "trace.diagnosis", subject: { trace_id: traceId } }}
          label="Generated diagnosis"
        >
          <p className="text-[13px] text-fg">{comparison.diagnosis}</p>
        </GeneratedText>
      )}
    </>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[12px] text-fg-muted">{label}</dt>
      <dd className="text-[16px] font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function TraceDetail({
  instance,
  traceId,
  compare,
  onCompare,
}: {
  instance: string;
  traceId: string;
  compare: boolean;
  onCompare: (on: boolean) => void;
}) {
  const detail = useQuery({
    queryKey: [instance, "agentos", "trace", traceId],
    queryFn: () => gatewayJson<AgentOS.TraceDetail>(instance, `traces/${encodeURIComponent(traceId)}`),
  });
  const options = observeTraceComparisonOptions({ path: { instance, trace_id: traceId } });
  const comparison = useQuery({ ...options, queryFn: compare ? (options.queryFn ?? skipToken) : skipToken });
  const [view, setView] = useState<"waterfall" | "tree">("waterfall");
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const spans = useMemo(() => (detail.data ? flattenTrace(detail.data) : []), [detail.data]);
  const ghosts = useMemo(() => {
    if (!compare || !comparison.data) return undefined;
    const map: Record<string, GhostBar> = {};
    for (const ghost of comparison.data.ghosts ?? [])
      map[ghost.span_id] = { startMs: ghost.start_ms, durationMs: ghost.duration_ms };
    return map;
  }, [compare, comparison.data]);

  if (detail.isPending) return <LoadingRows rows={6} label="Loading trace" />;
  if (detail.isError)
    return (
      <ErrorState
        {...describeError(detail.error)}
        onRetry={() => {
          void detail.refetch();
        }}
      />
    );
  const trace = detail.data;
  const current: FlatSpan | undefined =
    spans.find((span) => span.id === selected) ??
    spans.find((span) => span.failed && (span.kind === "tool" || span.kind === "model")) ??
    spans.find((span) => span.failed && span.depth > 0) ??
    spans[0];
  const totalMs = traceDurationMs(trace);
  const failed = spans.filter(
    (span) => span.failed && (span.kind === "tool" || span.kind === "model"),
  ).length;
  const tokens = traceTokens(trace);
  const rollup = modelRollup(spans);
  const index = current ? spans.indexOf(current) + 1 : 0;
  const scoped = `/i/${encodeURIComponent(instance)}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="flex flex-wrap items-center gap-2 font-mono text-[16px] font-medium break-all">
            {trace.name} <TraceStatus status={trace.status} />
          </h1>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
            <code className="font-mono" title="Trace ID">
              {trace.trace_id}
            </code>
            {trace.run_id && (
              <code className="font-mono" title="Run ID">
                {trace.run_id}
              </code>
            )}
            {trace.session_id && (
              <Link
                to={`${scoped}/sessions/${encodeURIComponent(trace.session_id)}`}
                title="Open session"
                aria-label={`Open session ${trace.session_id}`}
                className="font-mono"
              >
                {trace.session_id}
              </Link>
            )}
            <code className="font-mono">{trace.user_id ?? "anonymous"}</code>
            <span>{formatWhen(trace.start_time)}</span>
          </span>
        </div>
        <Button
          variant="icon"
          size="32"
          className="border border-border-subtle"
          aria-label="Copy trace link"
          onClick={() => {
            void navigator.clipboard
              .writeText(window.location.href)
              .then(() => toast.success("Trace link copied"));
          }}
        >
          <Link2 aria-hidden />
        </Button>
      </div>

      <dl aria-label="Trace totals" className="flex flex-wrap gap-x-10 gap-y-2">
        <Stat label="Duration">{formatSeconds(totalMs)}</Stat>
        <Stat label="Spans">{formatCount(trace.total_spans)}</Stat>
        <Stat label="Failed calls">
          <span className={failed ? "text-danger" : undefined}>{failed}</span>
        </Stat>
        <Stat label="Tokens">{tokens ? formatCount(tokens) : "—"}</Stat>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Trace view"
            value={view}
            onValueChange={setView}
            options={[
              { value: "tree", label: "Tree" },
              { value: "waterfall", label: "Waterfall" },
            ]}
          />
          <Button
            variant="outline"
            size="36"
            aria-pressed={compare}
            className={cn("border-border-subtle px-3", compare && "bg-track hover:bg-track")}
            onClick={() => {
              onCompare(!compare);
            }}
          >
            <GitCompareArrows aria-hidden />
            Compare with last successful run
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-fg-secondary">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="size-3 bg-neutral-mark" /> OK
          </span>
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="size-3 bg-danger" /> Error
          </span>
          {compare && comparison.data?.baseline && (
            <span className="inline-flex items-center gap-2">
              <span aria-hidden className="size-3 border-[1.5px] border-dashed border-fg-secondary" />
              {formatWhen(comparison.data.baseline.start_time)} (
              {formatSeconds(comparison.data.baseline.duration_ms)})
            </span>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-card border border-border-subtle bg-surface">
        {view === "waterfall" ? (
          <SpanWaterfall
            spans={spans}
            totalMs={totalMs}
            selectedId={current?.id}
            onSelect={setSelected}
            ghosts={ghosts}
          />
        ) : (
          <SpanTree spans={spans} selectedId={current?.id} onSelect={setSelected} />
        )}
      </div>

      <div className="flex flex-wrap items-start gap-3">
        {current && (
          <section
            aria-labelledby="span-title"
            className="flex min-w-0 flex-[3_1_340px] flex-col rounded-card border border-border-subtle bg-surface"
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-border-subtle px-4 py-3">
              <h2 id="span-title" className="font-mono text-[14px] font-medium break-all">
                {current.name}
              </h2>
              {current.kind !== "other" && <KindLabel kind={current.kind} className="font-normal" />}
              <span className="ml-auto text-[12px] text-fg-muted">
                <span className={current.failed ? "text-danger" : undefined}>
                  {current.failed ? "Error" : "OK"}
                </span>{" "}
                · {formatSeconds(current.durationMs)} · starts at +{formatSeconds(current.startMs)} · span{" "}
                {index} of {spans.length}
              </span>
            </div>
            <SpanAttributes attributes={current.attributes} />
            {rollup.length > 0 && (
              <p className="border-t border-border-subtle px-4 py-2 font-mono text-[12px] text-fg-muted">
                Model calls in this trace:{" "}
                {rollup
                  .map(
                    (model) =>
                      `llm.model_name ${model.model} · llm.token_count.prompt ${formatCount(model.prompt)} · llm.token_count.completion ${formatCount(model.completion)}`,
                  )
                  .join("; ")}
              </p>
            )}
            {current.kind === "tool" && (
              <div className="border-t border-border-subtle px-4 py-2.5 text-[13px]">
                <Link to={`${scoped}/studio/registry?q=${encodeURIComponent(current.name)}`} data-link>
                  Open {current.name} in Registry
                </Link>
              </div>
            )}
          </section>
        )}
        <section
          aria-labelledby="comparison-title"
          className={cn(
            "flex min-w-0 flex-[2_1_240px] flex-col gap-3 rounded-card border bg-surface px-4 pt-3 pb-4",
            compare ? "border-border-strong" : "border-border-subtle",
          )}
        >
          <h2 id="comparison-title" className="text-[14px] font-medium">
            Last successful run
          </h2>
          {compare ? (
            <ComparisonBody
              instance={instance}
              traceId={traceId}
              comparison={comparison.data}
              loading={comparison.isPending}
              error={comparison.error}
              traceStart={trace.start_time}
            />
          ) : (
            <p className="text-[13px] text-fg-muted">
              Turn on Compare to line up every span with the last successful run of this component.
            </p>
          )}
          <span className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
            {trace.user_id === "sa:scheduler" && (
              <Link to={`${scoped}/scheduler`} data-link>
                Open schedule
              </Link>
            )}
            {compare && comparison.data?.baseline && <AskWhy instance={instance} traceId={traceId} />}
          </span>
        </section>
      </div>
    </div>
  );
}

/** The time window: one button that opens the choice of ranges. */
function RangeMenu({ value, onChange }: { value: TraceRange; onChange: (range: TraceRange) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="32"
          className="border-[rgb(236_237_239/0.12)] font-normal"
          aria-label={`Time range: ${RANGE_LABEL[value]}`}
        >
          <CalendarDays aria-hidden />
          {RANGE_LABEL[value]}
          <ChevronDown className="text-fg-muted" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            onChange(next as TraceRange);
          }}
        >
          {(Object.keys(RANGE_LABEL) as TraceRange[]).map((range) => (
            <DropdownMenuRadioItem key={range} value={range}>
              {RANGE_LABEL[range]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** `/i/:instance/traces[/:traceId]`: search traces, read a waterfall, and compare with the last good run. */
export function TracesPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const raw = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instanceRef = params.instance ?? "";
  const traceId = params.traceId;
  const search = readSearch(raw);
  const instances = useInstances();
  const instance = findInstance(instances.data, instanceRef);
  const canRead = useCan("traces:read", instanceRef);
  const [text, setText] = useState(search.q ?? "");

  const agents = useComponents(instanceRef, "agents");
  const teams = useComponents(instanceRef, "teams");
  const workflows = useComponents(instanceRef, "workflows");
  const components = [
    ...(agents.data ?? []).map((item) => ({
      value: `agent:${item.id}`,
      label: item.id,
      kind: "agent" as const,
    })),
    ...(teams.data ?? []).map((item) => ({
      value: `team:${item.id}`,
      label: item.id,
      kind: "team" as const,
    })),
    ...(workflows.data ?? []).map((item) => ({
      value: `workflow:${item.id}`,
      label: item.id,
      kind: "workflow" as const,
    })),
  ];

  const go = (next: Partial<Search>, trace: string | undefined = traceId) => {
    const merged = { ...search, ...next };
    void navigate({
      to: `/i/${encodeURIComponent(instanceRef)}/traces${trace ? `/${encodeURIComponent(trace)}` : ""}`,
      search: {
        ...(merged.q ? { q: merged.q } : {}),
        ...(merged.status ? { status: merged.status } : {}),
        ...(merged.component ? { component: merged.component } : {}),
        ...(merged.user ? { user: merged.user } : {}),
        ...(merged.session ? { session: merged.session } : {}),
        ...(merged.runId ? { run_id: merged.runId } : {}),
        ...(merged.range !== "24h" ? { range: merged.range } : {}),
        ...(merged.page > 1 ? { page: merged.page } : {}),
        ...(merged.compare ? { compare: true } : {}),
      },
    });
  };

  const schema = useQuery({
    queryKey: [instanceRef, "agentos", "traces-filter-schema"],
    queryFn: instanceRef
      ? () => gatewayJson<AgentOS.FilterSchemaResponse>(instanceRef, "traces/filter-schema")
      : skipToken,
    staleTime: 3_600_000,
    retry: false,
  });
  const filter = buildTraceFilter(search, schema.data);
  const list = useQuery({
    queryKey: [instanceRef, "agentos", "traces-search", filter, search.page],
    queryFn:
      instanceRef && !schema.isPending
        ? () =>
            gatewayJson<SearchPage>(instanceRef, "traces/search", {
              method: "POST",
              ...jsonBody({ filter, group_by: "run", page: search.page, limit: PAGE_SIZE }),
            })
        : skipToken,
    placeholderData: keepPreviousData,
  });

  // Links from Chat and Sessions carry a run id: open that run's trace.
  const firstForRun = search.runId && !traceId ? list.data?.data[0]?.trace_id : undefined;
  useEffect(() => {
    if (firstForRun) go({}, firstForRun);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstForRun]);

  const rows = list.data?.data ?? [];
  const total = list.data?.meta?.total_count ?? rows.length;
  const active = [search.status, search.component, search.user, search.session, search.runId, search.q].some(
    Boolean,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-6 py-3">
        <form
          role="search"
          className="w-full max-w-[320px] min-w-[220px] flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            go({ q: text.trim() || undefined, page: 1 });
          }}
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-muted"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search span attributes"
              placeholder="Search names, inputs, outputs…"
              className="h-8 pl-8"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </div>
        </form>
        <MenuFilter
          label="Status"
          value={search.status}
          options={[
            { value: "ERROR", label: "Error", text: "Error" },
            { value: "OK", label: "OK", text: "OK" },
          ]}
          onChange={(value) => {
            go({ status: value as "OK" | "ERROR" | undefined, page: 1 });
          }}
        />
        <MenuFilter
          label="Component"
          value={search.component}
          options={components.map((item) => ({
            value: item.value,
            text: item.label,
            label: (
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[12.5px]">{item.label}</span>
                <KindLabel kind={item.kind} className="font-normal" />
              </span>
            ),
          }))}
          onChange={(value) => {
            go({ component: value, page: 1 });
          }}
        />
        <TextFilter
          label="User"
          value={search.user}
          placeholder="user_id"
          onChange={(value) => {
            go({ user: value, page: 1 });
          }}
        />
        <TextFilter
          label="Session"
          value={search.session}
          placeholder="session_id"
          onChange={(value) => {
            go({ session: value, page: 1 });
          }}
        />
        <RangeMenu
          value={search.range}
          onChange={(range) => {
            go({ range, page: 1 });
          }}
        />
        {active && (
          <Button
            variant="ghost"
            size="28"
            onClick={() => {
              setText("");
              void navigate({ to: `/i/${encodeURIComponent(instanceRef)}/traces`, search: {} });
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {canRead.allowed === false ? (
        <div className="p-6">
          <Callout tone="info" title="Traces need traces:read">
            {canRead.reason} Traces can contain prompts and tool arguments, so they are granted separately.
          </Callout>
        </div>
      ) : (
        <div className="flex flex-1 flex-wrap items-stretch">
          <section
            aria-label="Trace list"
            className="flex min-w-0 flex-[2_1_420px] flex-col gap-6 border-border-subtle p-6 lg:border-r"
          >
            {list.isPending ? (
              <LoadingRows rows={6} label="Loading traces" />
            ) : list.isError ? (
              <ErrorState
                {...describeError(list.error)}
                onRetry={() => {
                  void list.refetch();
                }}
              />
            ) : (
              <DataTable
                label="Traces"
                columns={traceColumns()}
                rows={rows}
                rowKey={(trace) => trace.trace_id}
                selectedKey={traceId}
                onRowClick={(trace) => {
                  go({}, trace.trace_id);
                }}
                empty={
                  <EmptyState
                    title={`No traces ${active ? "match these filters" : `in the ${RANGE_LABEL[search.range].toLowerCase()}`}`}
                  />
                }
                footer={
                  rows.length > 0 ? (
                    <Pager
                      summary={`${formatCount((search.page - 1) * PAGE_SIZE + rows.length)} of ${formatCount(total)}`}
                      onPrevious={
                        search.page > 1
                          ? () => {
                              go({ page: search.page - 1 });
                            }
                          : undefined
                      }
                      onNext={
                        search.page * PAGE_SIZE < total
                          ? () => {
                              go({ page: search.page + 1 });
                            }
                          : undefined
                      }
                    />
                  ) : undefined
                }
              />
            )}
            <SlowestSpans instance={instanceRef} range={search.range} />
          </section>
          <section aria-label="Trace detail" className="flex min-w-0 flex-[3_1_600px] flex-col p-6">
            {traceId ? (
              <TraceDetail
                key={traceId}
                instance={instanceRef}
                traceId={traceId}
                compare={search.compare}
                onCompare={(on) => {
                  go({ compare: on });
                }}
              />
            ) : (
              <EmptyState title="Pick a trace">
                Traces of {instance?.display_name ?? instanceRef}: every run with its model calls, tool calls
                and steps.
              </EmptyState>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
