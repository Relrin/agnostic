// One step at a time: frozen outputs (kept with the draft on the server) and running a single step on its own. A
// step runs alone through what it executes (its agent, team or nested workflow); its input is the test message the
// person typed last, or the nearest earlier frozen output. The node views, the Steps view and the inspector read all
// of it from one context so the canvas doesn't have to thread it through its layout.
import {
  apiUrl,
  describeError,
  studioFreezeStep,
  studioGetFrozenStepsOptions,
  studioGetFrozenStepsQueryKey,
  studioUnfreezeStep,
  type FrozenStepOut,
  type FrozenStepsOut,
} from "@agnostic/api";
import {
  releaseRun,
  startRun,
  useRunStream,
  withQueryFn,
  type RunStream,
  type RunTarget,
} from "@agnostic/core";
import type { Config } from "@agnostic/studio";
import { toast } from "@agnostic/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

import { runLogs, type StepResult } from "./run-test";
import { executorOf, nodeAt, nodeName, nodeType, type Executor } from "./tree";

const FAMILIES: Partial<Record<Executor["kind"], RunTarget["family"]>> = {
  agent: "agents",
  team: "teams",
  workflow: "workflows",
};

/** Why a step can't run on its own, or `undefined` when it can. */
export function cantRunAlone(node: unknown): string | undefined {
  if (nodeType(node) !== "Step") return "Run the workflow to run the steps inside it.";
  const executor = executorOf(node);
  if (!executor) return "Pick what it runs first.";
  if (!FAMILIES[executor.kind]) return "A function step runs only inside the workflow.";
  return undefined;
}

/** "2 min ago", "just now": when a frozen output was taken. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "earlier";
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return `${String(Math.round(hours / 24))} d ago`;
}

export type StepTools = {
  /** Frozen steps by name. */
  frozen: ReadonlyMap<string, FrozenStepOut>;
  canFreeze: boolean;
  freeze: (step: string, output: string, runId?: string) => void;
  unfreeze: (step: string) => void;
  canRun: boolean;
  /** Run the step at `path` on its own. */
  runAlone: (path: string) => void;
  /** The single-step run, while there is one. */
  single: { step: string; result: StepResult; runId?: string | undefined } | undefined;
};

const EMPTY: StepTools = {
  frozen: new Map(),
  canFreeze: false,
  freeze: () => undefined,
  unfreeze: () => undefined,
  canRun: false,
  runAlone: () => undefined,
  single: undefined,
};

const StepToolsContext = createContext<StepTools>(EMPTY);

export const StepToolsProvider = StepToolsContext.Provider;

export function useStepTools(): StepTools {
  return useContext(StepToolsContext);
}

function resultOf(stream: ReturnType<typeof useRunStream>): StepResult {
  const status = stream?.status;
  return {
    status:
      status === "completed"
        ? "done"
        : status === "error"
          ? "failed"
          : status === "paused"
            ? "paused"
            : status === "cancelled"
              ? "skipped"
              : "running",
    content: stream?.content ?? "",
    ms:
      stream?.startedAt !== undefined && stream.endedAt !== undefined
        ? stream.endedAt - stream.startedAt
        : undefined,
    error: stream?.error?.message,
    tools: (stream?.tools ?? []).map((tool) => tool.name),
    logs: stream ? runLogs({ ...stream, error: stream.error?.message }) : [],
  };
}

export function useStepToolsState({
  instance,
  componentId,
  config,
  version,
  canWrite,
  lastMessage,
  beforeRun,
}: {
  instance: string;
  componentId: string;
  config: Config | undefined;
  version: number | undefined;
  canWrite: boolean;
  /** The test message typed last, used as a step's input when no earlier step is frozen. */
  lastMessage: string | undefined;
  beforeRun: () => Promise<boolean>;
}): StepTools {
  const client = useQueryClient();
  const options = { path: { instance, component_id: componentId }, query: { version: version ?? 1 } };
  const query = useQuery({
    ...withQueryFn(studioGetFrozenStepsOptions(options)),
    enabled: version !== undefined,
    staleTime: 60_000,
    retry: false,
  });
  const frozen = useMemo(
    () => new Map((query.data?.steps ?? []).map((item) => [item.step, item])),
    [query.data],
  );
  const store = (data: FrozenStepsOut) => {
    client.setQueryData(studioGetFrozenStepsQueryKey(options), data);
  };
  const freeze = useMutation({
    mutationFn: async (input: { step: string; output: string; runId?: string | undefined }) =>
      (
        await studioFreezeStep({
          path: { instance, component_id: componentId, step: input.step },
          body: { version: version ?? 1, output: input.output, run_id: input.runId ?? null },
          throwOnError: true,
        })
      ).data,
    onSuccess: (data, input) => {
      store(data);
      toast.success(`Froze ${input.step}: it reuses this output.`);
    },
    onError: (error) => {
      toast.error(describeError(error).reason);
    },
  });
  const unfreeze = useMutation({
    mutationFn: async (step: string) =>
      (
        await studioUnfreezeStep({
          path: { instance, component_id: componentId, step },
          query: { version: version ?? 1 },
          throwOnError: true,
        })
      ).data,
    onSuccess: (data, step) => {
      store(data);
      toast.success(`Unfroze ${step}: it runs again.`);
    },
    onError: (error) => {
      toast.error(describeError(error).reason);
    },
  });

  const [single, setSingle] = useState<{ step: string; stream: RunStream } | undefined>(undefined);
  const key = useRef<string | undefined>(undefined);
  const state = useRunStream(single?.stream);
  useEffect(
    () => () => {
      if (key.current) releaseRun(key.current);
    },
    [],
  );
  const runAlone = (path: string) => {
    const node = nodeAt(config, path);
    const step = nodeName(node);
    const executor = executorOf(node);
    const family = executor ? FAMILIES[executor.kind] : undefined;
    if (!node || !step || !executor || !family || version === undefined) {
      toast.error(cantRunAlone(node) ?? "This step can't run on its own.");
      return;
    }
    void beforeRun().then((saved) => {
      if (!saved) return;
      if (key.current) releaseRun(key.current);
      const endpoint = apiUrl(
        `/api/v1/instances/${encodeURIComponent(instance)}/studio/components/${encodeURIComponent(componentId)}/steps/${encodeURIComponent(step)}/test-runs`,
      );
      // An empty message asks the server for the nearest earlier frozen output.
      const started = startRun(
        { instance, family, componentId: executor.id },
        { message: lastMessage ?? "", version },
        { endpoint: { submit: endpoint }, resumable: false },
      );
      key.current = started.key;
      setSingle({ step, stream: started });
    });
  };

  return {
    frozen,
    canFreeze: canWrite && version !== undefined,
    freeze: (step, output, runId) => {
      freeze.mutate({ step, output, runId });
    },
    unfreeze: (step) => {
      unfreeze.mutate(step);
    },
    canRun: canWrite && version !== undefined,
    runAlone,
    single: single ? { step: single.step, result: resultOf(state), runId: state?.runId } : undefined,
  };
}

/** The test run's results with the single-step run and the frozen steps on top. */
export function mergeResults(
  results: ReadonlyMap<string, StepResult>,
  tools: Pick<StepTools, "single" | "frozen">,
): Map<string, StepResult> {
  const merged = new Map(results);
  for (const [step, item] of tools.frozen) {
    const ran = merged.get(step);
    merged.set(
      step,
      ran ? { ...ran, frozen: true } : { status: "idle", content: item.output, tools: [], frozen: true },
    );
  }
  if (tools.single) {
    merged.set(tools.single.step, { ...tools.single.result, frozen: tools.frozen.has(tools.single.step) });
  }
  return merged;
}
