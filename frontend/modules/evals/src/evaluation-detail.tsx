import {
  describeError,
  evalsCompareBatchesOptions,
  evalsGetBatchOptions,
  evalsListGatesOptions,
  evalsPutGate,
  type BatchOut,
  type CaseChangeOut,
  type GateOut,
  type ItemOut,
  type SummaryOut,
} from "@agnostic/api";
import { GeneratedText } from "@agnostic/assistant";
import { formatWhen, useCan, useDebouncedCallback } from "@agnostic/core";
import {
  Callout,
  ErrorState,
  InfoTip,
  Input,
  LoadingRows,
  SegmentedControl,
  ShowAllLink,
  Switch,
  cn,
  toast,
} from "@agnostic/ui";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { LOW_SCORE, TYPE_LABEL, casesNote, scoreText } from "./labels";

type Mode = "this" | "baseline" | "compare";

/** Cases shown before "Show all": enough to read the pattern without pushing the publish gate off screen. */
const CASE_PREVIEW = 10;

const STAT_HEADERS = ["Version", "Runs", "Average", "Min", "Max", "Std dev"] as const;

function StatsTable({
  rows,
  regressed,
}: {
  rows: readonly { label: string; summary: SummaryOut | null | undefined }[];
  regressed?: string | undefined;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[440px] text-[13px] tabular-nums" aria-label="Score statistics">
        <thead>
          <tr className="border-b border-border-subtle text-[12px] text-fg-muted">
            {STAT_HEADERS.map((title) => (
              <th
                key={title}
                scope="col"
                className={cn(
                  "py-2 font-medium",
                  title === "Version" ? "w-28 pr-2 text-left" : "px-2 text-right last:pr-0",
                )}
              >
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, summary }) => (
            <tr key={label} className="border-b border-border-subtle">
              <th scope="row" className="py-3 pr-2 text-left font-medium">
                {label}
              </th>
              <td className="px-2 py-3 text-right text-fg-secondary">{summary?.completed ?? 0}</td>
              <td
                className={cn(
                  "px-2 py-3 text-right text-[16px] font-medium",
                  regressed === label && "text-danger",
                )}
              >
                {summary?.avg?.toFixed(2) ?? "—"}
              </td>
              <td className="px-2 py-3 text-right">{scoreText(summary?.min)}</td>
              <td className="px-2 py-3 text-right">{scoreText(summary?.max)}</td>
              <td className="py-3 pl-2 text-right">{summary?.std_dev?.toFixed(2) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function low(item: ItemOut | null | undefined): boolean {
  return item?.score !== null && item?.score !== undefined && item.score < LOW_SCORE;
}

type CaseRow = {
  position: number;
  input: string;
  expected: string | null;
  before?: ItemOut | null;
  after: ItemOut | null;
  change?: CaseChangeOut["change"];
};

function CaseTable({
  rows,
  actualLabel,
  compare,
  total,
}: {
  rows: readonly CaseRow[];
  actualLabel: string;
  compare: boolean;
  total: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, CASE_PREVIEW);
  return (
    <div className="overflow-hidden rounded-card border border-border-subtle bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]" aria-label="Cases">
          <thead>
            <tr className="border-b border-border-subtle text-[12px] text-fg-muted">
              <th scope="col" className="w-9 py-2 pl-4 text-left font-medium">
                #
              </th>
              <th scope="col" className="px-2 py-2 text-left font-medium">
                Input
              </th>
              <th scope="col" className="px-2 py-2 text-left font-medium">
                Expected
              </th>
              <th scope="col" className="px-2 py-2 text-left font-medium">
                Actual ({actualLabel})
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Score
              </th>
              <th scope="col" className="py-2 pr-4 pl-2 text-left font-medium">
                Judge&apos;s reason
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const item = row.after;
              const bad = low(item) || item?.passed === false || item?.status === "error";
              const changed = compare && row.before && row.before.score !== item?.score;
              return (
                <tr key={row.position} className="border-b border-border-subtle align-top last:border-0">
                  <td className="py-3 pl-4 text-fg-muted tabular-nums">{row.position}</td>
                  <td className="px-2 py-3">{row.input}</td>
                  <td className="px-2 py-3 text-fg-secondary">{row.expected ?? "—"}</td>
                  <td className="px-2 py-3">{item?.actual ?? item?.error ?? "—"}</td>
                  <td
                    className={cn(
                      "px-2 py-3 text-right font-medium whitespace-nowrap tabular-nums",
                      bad && "text-danger",
                      !bad && compare && row.change === "fix" && "text-success",
                    )}
                  >
                    {changed
                      ? `${scoreText(row.before?.score)} → ${scoreText(item?.score)}`
                      : item?.status === "error"
                        ? "Error"
                        : item && item.passed !== null && item.score === null
                          ? item.passed
                            ? "Pass"
                            : "Fail"
                          : scoreText(item?.score)}
                  </td>
                  <td className="py-3 pr-4 pl-2 text-fg-secondary">{item?.reason ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > CASE_PREVIEW && (
        <div className="border-t border-border-subtle px-4 py-3">
          {expanded ? (
            <ShowAllLink
              onClick={() => {
                setExpanded(false);
              }}
            >
              Show fewer
            </ShowAllLink>
          ) : (
            <ShowAllLink
              onClick={() => {
                setExpanded(true);
              }}
            >
              Show all {Math.max(rows.length, total)} cases
            </ShowAllLink>
          )}
        </div>
      )}
    </div>
  );
}

const GATE_TITLE = "Require this eval to pass before publishing";

function PublishGate({ instance, batch }: { instance: string; batch: BatchOut }) {
  const queryClient = useQueryClient();
  const can = useCan("evals:gates:write", instance);
  const options = evalsListGatesOptions({ path: { instance }, query: { component_id: batch.component_id } });
  const gates = useQuery({ ...options, queryFn: options.queryFn ?? skipToken });
  const gate: GateOut | undefined = gates.data?.find(
    (item) => item.dataset_id === batch.dataset_id && item.eval_type === batch.eval_type,
  );
  const [typed, setMinimum] = useState<string | undefined>(undefined);
  const minimum = typed ?? String(gate?.min_average ?? 8.5);
  const save = useMutation({
    mutationFn: async (next: { enabled: boolean; min: number }) =>
      (
        await evalsPutGate({
          path: { instance },
          body: {
            component_kind: batch.component_kind,
            component_id: batch.component_id,
            dataset_id: batch.dataset_id,
            min_average: next.min,
            enabled: next.enabled,
          },
          throwOnError: true,
        })
      ).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: options.queryKey });
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const saveMinimum = useDebouncedCallback((value: number) => {
    save.mutate({ enabled: gate?.enabled ?? false, min: value });
  }, 600);
  const enabled = gate?.enabled ?? false;
  return (
    <section
      aria-labelledby="gate-title"
      className="flex flex-col gap-3 rounded-card border border-border-subtle bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 id="gate-title" className="text-[14px] font-medium">
            {GATE_TITLE}
          </h3>
          <InfoTip label="About publish gating">
            Studio blocks <strong>Publish</strong> for {batch.component_id} while its average on{" "}
            {batch.dataset_name} is below the minimum.
          </InfoTip>
        </div>
        <Switch
          size="md"
          hideLabel
          label={GATE_TITLE}
          checked={enabled}
          disabled={can.allowed !== true || save.isPending}
          onCheckedChange={(checked) => {
            save.mutate({ enabled: checked, min: Number(minimum) || 0 });
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="gate-minimum" className="text-[13px] text-fg-secondary">
          Minimum average
        </label>
        <Input
          id="gate-minimum"
          type="number"
          min={0}
          max={10}
          step={0.1}
          className="h-8 w-[70px] bg-inset tabular-nums"
          value={minimum}
          disabled={can.allowed !== true}
          onChange={(event) => {
            setMinimum(event.target.value);
            const value = Number(event.target.value);
            if (Number.isFinite(value) && value >= 0 && value <= 10) saveMinimum(value);
          }}
        />
        <span
          className={cn(
            "inline-flex items-center gap-2 text-[13px]",
            gate?.state === "would_block" || gate?.state === "no_result" ? "text-warning" : "text-fg-muted",
            gate?.state === "passes" && "text-success",
          )}
          aria-live="polite"
        >
          <span aria-hidden className="size-2 rounded-full bg-current" />
          {gate?.consequence ?? "Off: Publish ignores this eval."}
        </span>
      </div>
      <p className="text-[12px] text-fg-muted">
        Owners and Administrators can override with a reason; overrides go to the audit log.
        {can.allowed === false && " Changing the gate needs evals:gates:write."}
      </p>
    </section>
  );
}

/** One evaluation: statistics, cases (alone or against another version), the insight and the publish gate. */
export function EvaluationDetail({ instance, batchId }: { instance: string; batchId: string }) {
  const options = evalsGetBatchOptions({ path: { instance, batch_id: batchId } });
  const detail = useQuery({
    ...options,
    queryFn: options.queryFn ?? skipToken,
    refetchInterval: (query) => {
      const status = query.state.data?.batch.status;
      return status === "queued" || status === "running" ? 1_500 : false;
    },
  });
  const baseline = detail.data?.baseline;
  const [mode, setMode] = useState<Mode>("compare");
  const compareOptions = evalsCompareBatchesOptions({
    path: { instance, batch_id: batchId },
    query: { with: baseline?.id ?? "" },
  });
  const comparison = useQuery({
    ...compareOptions,
    queryFn:
      baseline && detail.data?.batch.status === "completed"
        ? (compareOptions.queryFn ?? skipToken)
        : skipToken,
  });

  if (detail.isPending) return <LoadingRows rows={6} label="Loading evaluation" />;
  if (detail.isError)
    return (
      <ErrorState
        {...describeError(detail.error)}
        onRetry={() => {
          void detail.refetch();
        }}
      />
    );
  const { batch, items } = detail.data;
  const running = batch.status === "queued" || batch.status === "running";
  const effective: Mode = baseline ? mode : "this";
  const compared = comparison.data;
  const scoreRows =
    effective === "compare" && compared
      ? compared.rows.map((row) => ({ ...row, after: row.after ?? null }))
      : effective === "baseline" && compared
        ? compared.rows.map((row) => ({ ...row, after: row.before ?? null }))
        : items.map((item) => ({
            position: item.position,
            input: item.input,
            expected: item.expected,
            after: item,
          }));
  const label = effective === "baseline" && baseline ? baseline.version_label : batch.version_label;
  const regressed =
    compared && (compared.after.summary?.avg ?? 0) < (compared.before.summary?.avg ?? 0)
      ? compared.after.version_label
      : undefined;
  const statsRows =
    effective === "compare" && compared
      ? [
          { label: compared.before.version_label, summary: compared.before.summary },
          { label: compared.after.version_label, summary: compared.after.summary },
        ]
      : effective === "baseline" && baseline
        ? [{ label: baseline.version_label, summary: baseline.summary }]
        : [{ label: batch.version_label, summary: batch.summary }];
  const note =
    effective === "compare" && compared
      ? casesNote(
          scoreRows.length,
          batch.case_count,
          { before: compared.before.version_label, after: compared.after.version_label },
          { before: compared.counts.below_before, after: compared.counts.below_after },
        )
      : casesNote(
          scoreRows.length,
          batch.case_count,
          { after: label },
          { after: scoreRows.filter((row) => low(row.after)).length },
        );
  const scoped = `/i/${encodeURIComponent(instance)}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-[16px] font-medium">{batch.name}</h2>
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-fg-muted">
            <span>{TYPE_LABEL[batch.eval_type]}</span>
            <span>
              Dataset {batch.dataset_name} ({batch.case_count} cases)
            </span>
            <span>
              Judge <code className="font-mono">{batch.judge?.model_id ?? "instance default"}</code>
            </span>
            <span>
              Run by {batch.started_by_name} {formatWhen(batch.started_at)}
            </span>
          </span>
        </div>
        {baseline && (
          <SegmentedControl
            label="Version"
            value={mode}
            onValueChange={setMode}
            options={[
              { value: "this", label: batch.version_label },
              { value: "baseline", label: baseline.version_label },
              { value: "compare", label: "Compare" },
            ]}
          />
        )}
      </div>

      {running && (
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <span className="text-[13px] text-fg-secondary">
            {batch.status === "queued" ? "Queued" : "Running"}:{" "}
            {Math.round(batch.progress * batch.case_count)} of {batch.case_count} cases
          </span>
          <div
            className="h-1.5 bg-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(batch.progress * 100)}
            aria-label="Evaluation progress"
          >
            <div
              className="h-full bg-accent"
              style={{ width: `${String(Math.round(batch.progress * 100))}%` }}
            />
          </div>
        </div>
      )}
      {batch.error && <Callout tone="danger">{batch.error}</Callout>}

      <div className="flex flex-col gap-3">
        <StatsTable rows={statsRows} regressed={regressed} />
        {compared && effective === "compare" && (
          <>
            <GeneratedText
              instance={instance}
              request={{
                kind: "eval.insight",
                subject: { evaluation_id: compared.after.id, compare_to_id: compared.before.id },
              }}
              label="Generated insight"
            >
              <p className="text-[14px] text-fg">{compared.insight}</p>
            </GeneratedText>
            <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
              {batch.version !== null && (
                <Link
                  to={`${scoped}/studio/${batch.component_kind}s/${encodeURIComponent(batch.component_id)}`}
                  data-link
                >
                  Open {batch.version_label} in Studio
                </Link>
              )}
              <Link
                to={`${scoped}/traces?component=${batch.component_kind}:${encodeURIComponent(batch.component_id)}&status=ERROR`}
                data-link
              >
                Traces of failing cases
              </Link>
            </span>
          </>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[14px] font-medium">Cases</h3>
          <span className="text-[13px] text-fg-secondary">{note}</span>
        </div>
        <CaseTable
          key={effective}
          rows={scoreRows}
          actualLabel={label}
          compare={effective === "compare"}
          total={batch.case_count}
        />
      </div>

      {batch.eval_type !== "performance" && <PublishGate instance={instance} batch={batch} />}
    </div>
  );
}
