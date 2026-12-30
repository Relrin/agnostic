import {
  apiUrl,
  describeError,
  gatewayJson,
  observeMetricsSummaryOptions,
  observePutPriceTable,
  type AgentOS,
  type ComponentOut,
  type MetricsSummaryOut,
} from "@agnostic/api";
import {
  findInstance,
  formatCalendarDay,
  formatCount,
  formatMillions,
  formatPercent,
  formatRelative,
  formatUsd,
  summaryCost,
  useCan,
  useDebouncedCallback,
  useInstances,
  type Price,
} from "@agnostic/core";
import {
  ApiHint,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  InfoTip,
  Input,
  KindLabel,
  LoadingRows,
  PageActions,
  PageIntro,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Skeleton,
  StackedBarChart,
  cn,
  toast,
  type Column,
} from "@agnostic/ui";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { CalendarDays, RefreshCw } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";

type Preset = "24h" | "7d" | "30d";
type Range = { from: string; to: string };

// The --chart-* colours stay apart for colour-blind readers, unlike the entity colours.
const CHART = { agent: "var(--chart-1)", team: "var(--chart-2)", workflow: "var(--chart-3)" } as const;
const DAYS: Record<Preset, number> = { "24h": 1, "7d": 7, "30d": 30 };

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function presetRange(preset: Preset, today: Date = new Date()): Range {
  const from = new Date(today.getTime() - (DAYS[preset] - 1) * 86_400_000);
  return { from: isoDay(from), to: isoDay(today) };
}

function shortDay(iso: string): string {
  return formatCalendarDay(iso);
}

function weekday(iso: string): string {
  return formatCalendarDay(iso, { weekday: true });
}

/** "25 Oct – 31 Oct, 2026". */
export function rangeLabel(range: Range): string {
  const year = range.to.slice(0, 4);
  return range.from === range.to
    ? `${shortDay(range.to)}, ${year}`
    : `${shortDay(range.from)} – ${shortDay(range.to)}, ${year}`;
}

/** "Peak Thu 2.99 M · low Sun 2.00 M". */
export function peakLow(days: readonly { date: string; total: number }[]): string | undefined {
  if (days.length < 2) return undefined;
  const peak = days.reduce((best, day) => (day.total > best.total ? day : best));
  const low = days.reduce((best, day) => (day.total < best.total ? day : best));
  return `Peak ${weekday(peak.date)} ${formatMillions(peak.total, 2)} · low ${weekday(low.date)} ${formatMillions(low.total, 2)}`;
}

function toPrices(summary: MetricsSummaryOut | undefined): Price[] {
  const prices: Price[] = (summary?.prices ?? []).map((row) => ({
    model_id: row.model_id,
    provider: row.provider ?? null,
    input_per_1m: row.input_per_1m,
    output_per_1m: row.output_per_1m,
    cache_read_per_1m: row.cache_read_per_1m ?? null,
    reasoning_per_1m: row.reasoning_per_1m ?? null,
  }));
  const known = new Set(prices.map((price) => price.model_id.toLowerCase()));
  for (const model of summary?.model_usage ?? []) {
    if (known.has(model.model_id.toLowerCase())) continue;
    known.add(model.model_id.toLowerCase());
    prices.push({
      model_id: model.model_id,
      provider: model.provider ?? null,
      input_per_1m: 0,
      output_per_1m: 0,
    });
  }
  return prices;
}

function RefreshAggregates({
  instance,
  lastAggregated,
  range,
  onDone,
}: {
  instance: string;
  lastAggregated: string | null | undefined;
  range: Range;
  onDone: () => void;
}) {
  const can = useCan("metrics:write", instance);
  // Set when a refresh is accepted; cleared once the status reports a run that finished after it.
  const [since, setSince] = useState<number | undefined>(undefined);
  const polling = since !== undefined;
  useQuery({
    queryKey: [instance, "agentos", "metrics-refresh-status", since],
    queryFn:
      since !== undefined
        ? async () => {
            const body = await gatewayJson<AgentOS.MetricsRefreshStatusResponse>(
              instance,
              "metrics/refresh/status",
            );
            const finishedAt = body.finished_at ? Date.parse(body.finished_at) : undefined;
            if (body.status !== "running" && finishedAt !== undefined && finishedAt >= since - 5_000) {
              setSince(undefined);
              if (body.status === "failed") toast.error(`Refresh failed: ${body.error ?? "no detail"}`);
              else onDone();
            }
            return body;
          }
        : skipToken,
    refetchInterval: polling ? 2_000 : false,
  });
  const start = useMutation({
    mutationFn: () => gatewayJson(instance, "metrics/refresh?background=true", { method: "POST" }),
    onSuccess: () => {
      setSince(Date.now());
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const busy = start.isPending || polling;
  return (
    <>
      <span className={cn("text-[13px]", busy ? "text-warning" : "text-fg-muted")} aria-live="polite">
        {busy
          ? `Recomputing ${shortDay(range.from)}–${shortDay(range.to)}`
          : lastAggregated
            ? `Aggregated ${formatRelative(lastAggregated)}`
            : "Not aggregated yet"}
      </span>
      <ApiHint call="POST /metrics/refresh" scope="metrics:write">
        <Button
          variant="outline"
          size="32"
          disabled={busy || can.allowed !== true}
          onClick={() => {
            start.mutate();
          }}
        >
          <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden />
          Refresh aggregates
        </Button>
      </ApiHint>
    </>
  );
}

/** The presets cover most questions; the button opens exact dates for the rest. */
function DateRange({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  const id = useId();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="36" className="border-border-subtle px-3 font-normal">
          <CalendarDays aria-hidden />
          <span className="sr-only">Date range:</span>
          {rangeLabel(range)}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="flex w-auto flex-col gap-3 p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-from`} className="text-[12px] text-fg-secondary">
              From
            </label>
            <Input
              id={`${id}-from`}
              type="date"
              className="h-8 w-40"
              value={range.from}
              max={range.to}
              onChange={(event) => {
                if (event.target.value) onChange({ ...range, from: event.target.value });
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-to`} className="text-[12px] text-fg-secondary">
              To
            </label>
            <Input
              id={`${id}-to`}
              type="date"
              className="h-8 w-40"
              value={range.to}
              min={range.from}
              onChange={(event) => {
                if (event.target.value) onChange({ ...range, to: event.target.value });
              }}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Total({
  label,
  info,
  detail,
  loading,
  secondary = false,
  children,
}: {
  label: string;
  info?: ReactNode;
  detail?: ReactNode;
  loading: boolean;
  /** Supporting numbers read smaller than the three headline totals. */
  secondary?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex items-center gap-2 text-[13px] text-fg-secondary">
        {label}
        {info && <InfoTip label={`How ${label.toLowerCase()} is calculated`}>{info}</InfoTip>}
      </dt>
      <dd
        className={cn(
          "font-medium tabular-nums",
          secondary ? "text-[20px] leading-7 text-fg-secondary" : "text-[28px] leading-9",
        )}
      >
        {loading ? <Skeleton className={cn("w-24", secondary ? "h-7" : "h-9")} /> : children}
      </dd>
      {detail && !loading && <dd className="text-[12px] text-fg-muted">{detail}</dd>}
    </div>
  );
}

function componentColumns(costs: Record<string, number>): Column<ComponentOut>[] {
  return [
    {
      id: "component",
      header: "Component",
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <code className="truncate font-mono text-[13px]">{row.id}</code>
          <KindLabel kind={row.type} className="font-normal" />
        </span>
      ),
    },
    {
      id: "model",
      header: "Primary model",
      cell: (row) =>
        row.models[0] ? (
          <span className="font-mono text-[12px] text-fg-secondary">
            {row.models[0].model_id}
            {row.extra_models > 0 && <span className="text-fg-muted"> +{row.extra_models}</span>}
          </span>
        ) : (
          <span className="text-fg-muted">—</span>
        ),
    },
    { id: "runs", header: "Runs", align: "right", cell: (row) => formatCount(row.runs) },
    {
      id: "sessions",
      header: "Sessions",
      align: "right",
      cell: (row) => <span className="text-fg-secondary">{formatCount(row.sessions)}</span>,
    },
    {
      id: "in",
      header: "Input tokens",
      align: "right",
      cell: (row) => <span className="text-fg-secondary">{formatMillions(row.tokens.input)}</span>,
    },
    {
      id: "out",
      header: "Output tokens",
      align: "right",
      cell: (row) => <span className="text-fg-secondary">{formatMillions(row.tokens.output)}</span>,
    },
    {
      id: "cost",
      header: "Est. cost",
      align: "right",
      cell: (row) => {
        const approximate = row.approximate || row.extra_models > 0;
        return (
          <span title={approximate ? `Approximate: ${row.id} uses several models` : undefined}>
            {`${approximate ? "≈ " : ""}${formatUsd(costs[row.id])}`}
          </span>
        );
      },
    },
  ];
}

/** Each model's runs beside its prices: what it costs and how much it's used, in one place. */
function ModelsTable({
  prices,
  usage,
  editable,
  onChange,
}: {
  prices: readonly Price[];
  usage: MetricsSummaryOut["model_usage"];
  editable: boolean;
  onChange: (index: number, field: "input_per_1m" | "output_per_1m", value: number) => void;
}) {
  const runs = (model: string) => usage.find((row) => row.model_id.toLowerCase() === model.toLowerCase());
  return (
    <table className="w-full text-[13px]" aria-labelledby="models-title">
      <thead>
        <tr className="border-b border-border-subtle text-[12px] text-fg-muted">
          <th scope="col" className="py-2 text-left font-medium">
            Model
          </th>
          <th scope="col" className="w-14 py-2 pl-2 text-right font-medium">
            Runs
          </th>
          <th scope="col" className="w-20 py-2 pl-2 text-right font-medium">
            Input
          </th>
          <th scope="col" className="w-20 py-2 pl-2 text-right font-medium">
            Output
          </th>
        </tr>
      </thead>
      <tbody>
        {prices.map((price, index) => {
          const used = runs(price.model_id);
          return (
            <tr key={`${price.model_id}:${price.provider ?? ""}`} className="border-b border-border-subtle">
              <th scope="row" className="max-w-0 py-2 text-left font-normal">
                <code
                  className="block truncate font-mono text-[12px]"
                  title={price.provider ? `${price.model_id} · ${price.provider}` : price.model_id}
                >
                  {price.model_id}
                </code>
              </th>
              <td
                className="py-2 pl-2 text-right text-fg-secondary tabular-nums"
                title={used ? `${formatPercent(used.share, 0)} of runs` : undefined}
              >
                {used ? formatCount(used.runs) : "—"}
              </td>
              {(["input_per_1m", "output_per_1m"] as const).map((field) => (
                <td key={field} className="py-2 pl-2">
                  <Input
                    type="number"
                    min={0}
                    step={0.05}
                    aria-label={`${price.model_id} ${field === "input_per_1m" ? "input" : "output"} price`}
                    className="h-8 w-full bg-inset px-2 text-right tabular-nums"
                    value={price[field]}
                    disabled={!editable}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value >= 0) onChange(index, field, value);
                    }}
                  />
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** `/i/:instance/metrics`: daily aggregates, cost from the customer's own price table, model usage. */
export function MetricsPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const instanceRef = params.instance ?? "";
  const instances = useInstances();
  const instance = findInstance(instances.data, instanceRef);
  const queryClient = useQueryClient();
  const [preset, setPreset] = useState<Preset | "custom">("7d");
  const [range, setRange] = useState<Range>(() => presetRange("7d"));
  const canPrice = useCan("metrics:write", instanceRef).allowed === true;

  const options = observeMetricsSummaryOptions({ path: { instance: instanceRef }, query: range });
  const summary = useQuery({ ...options, queryFn: instanceRef ? (options.queryFn ?? skipToken) : skipToken });
  const data = summary.data;

  // Edits apply to the summary they were made on; a refetched summary brings the saved table back.
  const [edited, setEdited] = useState<{ source: MetricsSummaryOut; prices: Price[] } | undefined>(undefined);
  const prices = useMemo(
    () => (edited && edited.source === data ? edited.prices : toPrices(data)),
    [edited, data],
  );
  const costs = useMemo(() => (data ? summaryCost(data, prices) : undefined), [data, prices]);

  const save = useMutation({
    mutationFn: async (rows: Price[]) =>
      (
        await observePutPriceTable({
          path: { instance: instanceRef },
          body: { prices: rows.filter((row) => row.input_per_1m > 0 || row.output_per_1m > 0) },
          throwOnError: true,
        })
      ).data,
    onError: (error) => toast.error(`Couldn't save the price table: ${describeError(error).reason}`),
  });
  const persist = useDebouncedCallback((rows: Price[]) => {
    save.mutate(rows);
  }, 600);

  const totals = data?.totals;
  const days = data?.days ?? [];
  const tokenDays = days.map((day) => ({ date: day.date, total: day.tokens.total }));
  const loading = summary.isPending;
  const span = `${shortDay(range.from)} to ${shortDay(range.to)}`;

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 p-6">
      <PageActions>
        <RefreshAggregates
          instance={instanceRef}
          lastAggregated={data?.last_aggregated_at}
          range={range}
          onDone={() => {
            void queryClient.invalidateQueries({ queryKey: options.queryKey });
          }}
        />
      </PageActions>
      <PageIntro
        title="Metrics"
        info={
          <>
            Daily aggregates from <code className="font-mono">GET /metrics</code> for{" "}
            {instance?.display_name ?? instanceRef}.
          </>
        }
        actions={
          <>
            <SegmentedControl<Preset | "custom">
              label="Date range"
              value={preset}
              onValueChange={(value) => {
                if (value === "custom") return;
                setPreset(value);
                setRange(presetRange(value));
              }}
              options={[
                { value: "24h", label: "24 h" },
                { value: "7d", label: "7 days" },
                { value: "30d", label: "30 days" },
              ]}
            />
            <DateRange
              range={range}
              onChange={(next) => {
                setPreset("custom");
                setRange(next);
              }}
            />
          </>
        }
      />

      {summary.isError ? (
        <ErrorState
          {...describeError(summary.error)}
          onRetry={() => {
            void summary.refetch();
          }}
        />
      ) : (
        <>
          <section aria-label="Totals" className="flex flex-col gap-2">
            <dl className="flex flex-wrap gap-x-12 gap-y-3">
              <Total
                label="Runs"
                loading={loading}
                detail={
                  totals &&
                  `${formatCount(totals.runs.agent)} agent · ${formatCount(totals.runs.team)} agent team · ${formatCount(totals.runs.workflow)} workflow`
                }
              >
                {formatCount(totals?.runs.total)}
              </Total>
              <Total
                label="Tokens"
                loading={loading}
                detail={
                  totals &&
                  `${formatMillions(totals.tokens.input)} input (${formatMillions(totals.tokens.cache_read)} cache read) · ${formatMillions(totals.tokens.output)} output · ${formatMillions(totals.tokens.reasoning)} reasoning`
                }
              >
                {formatMillions(totals?.tokens.total)}
              </Total>
              <Total
                label="Estimated cost"
                loading={loading}
                info={
                  <>
                    Estimated from token counts at the prices you enter under Models, per model where sessions
                    record it, otherwise at the component&apos;s primary model. It isn&apos;t a bill.
                    {costs?.approximate &&
                      " Some components use several models, so the figure is approximate."}
                  </>
                }
              >
                {`${costs?.approximate ? "≈ " : ""}${formatUsd(costs?.total)}`}
              </Total>
              <Total
                label="Sessions"
                secondary
                loading={loading}
                detail={
                  totals?.runs_per_session !== null && totals?.runs_per_session !== undefined
                    ? `${totals.runs_per_session.toFixed(1)} runs per session`
                    : undefined
                }
              >
                {formatCount(totals?.sessions)}
              </Total>
              <Total
                label="Active users"
                secondary
                loading={loading}
                detail={
                  <>
                    Distinct <code className="font-mono">user_id</code> values
                  </>
                }
              >
                {formatCount(totals?.active_users)}
              </Total>
            </dl>
            {data?.sampled && (
              <p className="text-[12px] text-fg-muted">
                Per-component numbers come from the newest sessions and traces only: this range has more than
                one summary reads.
              </p>
            )}
          </section>

          <div className="flex flex-wrap gap-x-12 gap-y-6">
            <div className="flex min-w-0 flex-[2_1_520px] flex-col">
              {loading ? (
                <Skeleton className="h-[280px]" />
              ) : (
                <StackedBarChart
                  title="Runs per day"
                  label={`Runs per day by component type, ${span}`}
                  categoryKey="date"
                  categoryLabel="Day"
                  height={280}
                  formatCategory={weekday}
                  formatValue={(value) => formatCount(value)}
                  data={days.map((day) => ({
                    date: day.date,
                    agent: day.runs.agent,
                    team: day.runs.team,
                    workflow: day.runs.workflow,
                  }))}
                  series={[
                    { key: "agent", label: "Agent", color: CHART.agent },
                    { key: "team", label: "Agent team", color: CHART.team },
                    { key: "workflow", label: "Workflow", color: CHART.workflow },
                  ]}
                />
              )}
            </div>
            <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-2 self-start">
              {loading ? (
                <Skeleton className="h-[160px]" />
              ) : (
                <>
                  <StackedBarChart
                    title="Tokens per day"
                    label={`Tokens per day, ${span}`}
                    categoryKey="date"
                    categoryLabel="Day"
                    height={160}
                    formatCategory={weekday}
                    formatValue={(value) => formatMillions(value, 2)}
                    formatTick={(value) => formatMillions(value, value % 1_000_000 === 0 ? 0 : 1)}
                    data={tokenDays.map((day) => ({ date: day.date, tokens: day.total }))}
                    series={[{ key: "tokens", label: "Tokens", color: "var(--neutral-mark)" }]}
                  />
                  {peakLow(tokenDays) && <p className="text-[12px] text-fg-muted">{peakLow(tokenDays)}</p>}
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-start gap-x-12 gap-y-6">
            <section
              aria-labelledby="components-title"
              className="flex min-w-0 flex-[2_1_560px] flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 id="components-title" className="text-[14px] font-medium">
                  By component
                </h2>
                <a
                  href={apiUrl(
                    `/api/v1/instances/${encodeURIComponent(instanceRef)}/metrics/export.csv?from=${range.from}&to=${range.to}`,
                  )}
                  className="text-[13px] underline"
                  download
                >
                  Export CSV
                </a>
              </div>
              {loading ? (
                <LoadingRows rows={5} label="Loading components" />
              ) : data?.unavailable.components ? (
                <p className="text-[13px] text-fg-muted">{data.unavailable.components}</p>
              ) : (
                <DataTable
                  label="By component"
                  bordered={false}
                  columns={componentColumns(costs?.byComponent ?? {})}
                  rows={data?.components ?? []}
                  rowKey={(row) => `${row.type}:${row.id}`}
                  empty={<EmptyState title="No sessions in this range" />}
                />
              )}
              <p className="text-[12px] text-fg-muted">
                Costs are estimated from token counts and your prices, per model where sessions record it,
                otherwise at the primary model&apos;s rate. Rows marked ≈ mix several models, so their figure
                is approximate.
                {costs && costs.unpriced.length > 0 && ` No price yet for ${costs.unpriced.join(", ")}.`}
              </p>
            </section>
            <section aria-labelledby="models-title" className="flex min-w-0 flex-[1_1_300px] flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 id="models-title" className="text-[14px] font-medium">
                  Models
                </h2>
                <span className="text-[12px] text-fg-muted" aria-live="polite">
                  {save.isPending ? "Saving…" : "Prices in USD per 1 M tokens"}
                </span>
              </div>
              {loading ? (
                <LoadingRows rows={3} label="Loading models" />
              ) : prices.length > 0 ? (
                <ModelsTable
                  prices={prices}
                  usage={data?.model_usage ?? []}
                  editable={canPrice}
                  onChange={(index, field, value) => {
                    const next = prices.map((row, i) => (i === index ? { ...row, [field]: value } : row));
                    if (data) setEdited({ source: data, prices: next });
                    persist(next);
                  }}
                />
              ) : (
                <p className="text-[13px] text-fg-muted">Models appear here once they have runs.</p>
              )}
              <p className="text-[12px] text-fg-muted">
                Enter your contracted rates; estimates update as you type.
                {!canPrice && " Changing them needs metrics:write."}
              </p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
