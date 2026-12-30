import { describeError, evalsListEvaluationsOptions, type EvaluationOut } from "@agnostic/api";
import { findInstance, formatWhen, useInstances } from "@agnostic/core";
import {
  Button,
  Callout,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingRows,
  PageActions,
  PageIntro,
  SegmentedControl,
  cn,
  type Column,
  MenuFilter,
} from "@agnostic/ui";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { EvaluationDetail } from "./evaluation-detail";
import { EVAL_TYPES, TYPE_LABEL, type EvalType } from "./labels";
import { NewEvaluation } from "./new-evaluation";

function evaluationColumns(): Column<EvaluationOut>[] {
  return [
    {
      id: "eval",
      header: "Eval",
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium">{row.name}</span>
          <span className="truncate text-[12px] text-fg-muted">
            {[row.component_id, row.version_label].filter(Boolean).join(" ")}
            {` · ${TYPE_LABEL[row.eval_type]}`}
            {row.model && ` · ${row.judge ? "judge " : ""}${row.model}`}
            {row.source === "agentos" && " · run outside Agnostic"}
          </span>
        </div>
      ),
    },
    {
      id: "result",
      header: "Result",
      cell: (row) => {
        const running = row.status === "queued" || row.status === "running";
        return (
          <span className={cn("whitespace-nowrap tabular-nums", row.bad && "text-danger")}>
            {running ? `${String(Math.round(row.progress * 100))}%` : row.result}
          </span>
        );
      },
    },
    {
      id: "date",
      header: "Date",
      cell: (row) => (
        <span className="whitespace-nowrap text-fg-secondary">
          {formatWhen(row.created_at).split(" ")[0]}
        </span>
      ),
    },
  ];
}

/** `/i/:instance/evals`: evaluation runs, new batches over a dataset, version comparison and the publish gate. */
export function EvalsPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const raw = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instanceRef = params.instance ?? "";
  const selectedId = typeof raw.evaluation === "string" ? raw.evaluation : undefined;
  const instances = useInstances();
  const instance = findInstance(instances.data, instanceRef);
  const [evalType, setEvalType] = useState<EvalType | "all">("all");
  const [component, setComponent] = useState<string | undefined>(undefined);
  const [model, setModel] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);

  const options = evalsListEvaluationsOptions({
    path: { instance: instanceRef },
    query: {
      ...(evalType !== "all" ? { eval_type: evalType } : {}),
      ...(component ? { component_id: component } : {}),
      ...(model ? { model } : {}),
    },
  });
  const list = useQuery({
    ...options,
    queryFn: instanceRef ? (options.queryFn ?? skipToken) : skipToken,
    refetchInterval: (query) =>
      query.state.data?.data.some((row) => row.status === "queued" || row.status === "running")
        ? 2_000
        : false,
  });
  const rows = list.data?.data ?? [];
  const components = [...new Set(rows.flatMap((row) => (row.component_id ? [row.component_id] : [])))].sort();
  const models = [...new Set(rows.flatMap((row) => (row.model ? [row.model] : [])))].sort();
  const selected = rows.find((row) => row.id === selectedId);
  const select = (id: string | undefined) => {
    void navigate({
      to: `/i/${encodeURIComponent(instanceRef)}/evals`,
      search: id ? { evaluation: id } : {},
    });
  };

  return (
    <div className="flex flex-1 flex-wrap items-stretch">
      <PageActions>
        <Button
          variant="outline"
          size="32"
          onClick={() => {
            setCreating(true);
            requestAnimationFrame(() => {
              const panel = document.getElementById("new-eval");
              // jsdom has no scrollIntoView.
              if (panel && typeof panel.scrollIntoView === "function")
                panel.scrollIntoView({ behavior: "smooth" });
            });
          }}
        >
          <Plus aria-hidden />
          New evaluation
        </Button>
      </PageActions>
      <section
        aria-label="Evaluation list"
        className="flex min-w-0 flex-[2_1_420px] flex-col gap-4 border-border-subtle p-6 lg:border-r"
      >
        <PageIntro
          title="Evaluations"
          info={
            <>
              Eval runs stored by {instance?.display_name ?? instanceRef} (
              <code className="font-mono">GET /eval-runs</code>) and dataset evaluations started here.
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Eval type"
            value={evalType}
            onValueChange={setEvalType}
            options={[
              { value: "all", label: "All" },
              ...EVAL_TYPES.map((type) => ({ value: type, label: TYPE_LABEL[type] })),
            ]}
          />
          <MenuFilter
            label="Component"
            value={component}
            options={components.map((item) => ({
              value: item,
              text: item,
              label: <span className="font-mono text-[12.5px]">{item}</span>,
            }))}
            onChange={setComponent}
          />
          <MenuFilter
            label="Model"
            value={model}
            options={models.map((item) => ({
              value: item,
              text: item,
              label: <span className="font-mono text-[12.5px]">{item}</span>,
            }))}
            onChange={setModel}
          />
        </div>
        {list.isPending ? (
          <LoadingRows rows={5} label="Loading evaluations" />
        ) : list.isError ? (
          <ErrorState
            {...describeError(list.error)}
            onRetry={() => {
              void list.refetch();
            }}
          />
        ) : (
          <DataTable
            label="Eval runs"
            columns={evaluationColumns()}
            rows={rows}
            rowKey={(row) => `${row.source}:${row.id}`}
            selectedKey={selected ? `${selected.source}:${selected.id}` : undefined}
            onRowClick={(row) => {
              select(row.id);
            }}
            empty={
              <EmptyState title="No evaluations yet">
                Run one to score a version against a dataset, case by case.
              </EmptyState>
            }
          />
        )}
        {list.data?.standalone_unavailable && (
          <p className="text-[12px] text-fg-muted">
            Eval runs made outside Agnostic aren&apos;t listed: {list.data.standalone_unavailable}
          </p>
        )}
        {creating && (
          <NewEvaluation
            instance={instanceRef}
            onCancel={() => {
              setCreating(false);
            }}
            onStarted={(batch) => {
              setCreating(false);
              select(batch.id);
            }}
          />
        )}
      </section>
      <section aria-label="Evaluation detail" className="flex min-w-0 flex-[3_1_600px] flex-col p-6">
        {selected?.source === "agentos" ? (
          <Callout tone="info" title={selected.name}>
            {TYPE_LABEL[selected.eval_type]} · {selected.result}. This eval run was made outside Agnostic (an
            agno script, another control plane), so it has no dataset to compare case by case.
          </Callout>
        ) : selectedId ? (
          <EvaluationDetail key={selectedId} instance={instanceRef} batchId={selectedId} />
        ) : (
          <EmptyState title="Pick an evaluation">
            Compare versions case by case, and gate Studio&apos;s Publish on a minimum score.
          </EmptyState>
        )}
      </section>
    </div>
  );
}
