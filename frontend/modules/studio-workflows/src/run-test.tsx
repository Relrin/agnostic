// The Playground: the draft runs with a test message through Studio's elevated test-run endpoint. Its step events
// light the canvas up as they arrive (running, done with its time, waiting for a person, failed) and each step's
// output can be inspected on its node or in the inspector; a paused step's question is answered right here.
import { apiUrl } from "@agnostic/api";
import {
  RunView,
  releaseRun,
  startRun,
  useRunStream,
  type RunStream,
  type RunTarget,
  type StepNode,
} from "@agnostic/core";
import type { Config } from "@agnostic/studio";
import { Button, Textarea, cn, type WorkflowNodeStatus } from "@agnostic/ui";
import { Link } from "@tanstack/react-router";
import { ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { flatten, nodeName } from "./tree";

/** The Playground's message box, focused by Run test when there's no message to run again. */
export const PLAYGROUND_INPUT = "workflow-playground-message";

/** How a step went in the test run: what the canvas badges and the output views show. */
export type StepResult = {
  status: WorkflowNodeStatus;
  content: string;
  ms?: number | undefined;
  /** When it started (epoch ms), so a running step can show how long it has been going. */
  startedAt?: number | undefined;
  error?: string | undefined;
  tools: string[];
  /** The step reuses a frozen output instead of running. */
  frozen?: boolean | undefined;
  /** Timestamped lines of what the step did ("17:42:08.114 run started"). */
  logs?: { at: number; text: string }[] | undefined;
};

function statusOf(status: string): WorkflowNodeStatus {
  if (status === "running" || status === "pending") return "running";
  if (status === "paused") return "paused";
  if (status === "error" || status === "failed") return "failed";
  if (status === "skipped" || status === "cancelled") return "skipped";
  return "done";
}

export function seconds(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${String(Math.round(ms))} ms`;
}

/** "17:42:08.114": a log line's time, in the person's time zone. */
export function clock(at: number): string {
  const date = new Date(at);
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/** What a step (or a run) did, as timestamped lines: started, each tool call, how it ended. */
export function runLogs(item: {
  startedAt?: number | undefined;
  endedAt?: number | undefined;
  status: string;
  error?: string | undefined;
  tools: readonly { name: string; startedAt?: number | undefined; durationMs?: number | undefined }[];
}): { at: number; text: string }[] {
  const lines: { at: number; text: string }[] = [];
  if (item.startedAt !== undefined) lines.push({ at: item.startedAt, text: "run started" });
  for (const tool of item.tools) {
    if (tool.startedAt === undefined) continue;
    const took = tool.durationMs !== undefined ? ` (${seconds(tool.durationMs)})` : "";
    lines.push({ at: tool.startedAt, text: `tool ${tool.name}${took}` });
  }
  if (item.endedAt !== undefined) {
    const took = item.startedAt !== undefined ? ` (${seconds(item.endedAt - item.startedAt)})` : "";
    const failed = item.status === "error" || item.status === "failed";
    lines.push({
      at: item.endedAt,
      text: failed ? `run failed${took}: ${item.error ?? "error"}` : `run completed${took}`,
    });
  }
  return lines.sort((a, b) => a.at - b.at);
}

/** Step name → how it went, from the run's step tree. */
export function stepResults(steps: readonly StepNode[] | undefined): Map<string, StepResult> {
  const found = new Map<string, StepResult>();
  const walk = (items: readonly StepNode[]) => {
    for (const item of items) {
      const ms =
        item.startedAt !== undefined && item.endedAt !== undefined
          ? item.endedAt - item.startedAt
          : undefined;
      found.set(item.name, {
        status: statusOf(item.status),
        content: item.content,
        ms,
        startedAt: item.startedAt,
        error: item.error,
        tools: item.tools.map((tool) => tool.name),
        logs: runLogs(item),
      });
      walk(item.children);
    }
  };
  walk(steps ?? []);
  return found;
}

export function useTestRun(instance: string, componentId: string) {
  const [stream, setStream] = useState<RunStream | undefined>(undefined);
  const [lastMessage, setLastMessage] = useState<string | undefined>(undefined);
  const key = useRef<string | undefined>(undefined);
  const state = useRunStream(stream);
  useEffect(
    () => () => {
      if (key.current) releaseRun(key.current);
    },
    [],
  );
  const target: RunTarget = { instance, family: "workflows", componentId };
  return {
    stream,
    state,
    target,
    lastMessage,
    start: (message: string, version: number) => {
      if (key.current) releaseRun(key.current);
      setLastMessage(message);
      const endpoint = apiUrl(
        `/api/v1/instances/${encodeURIComponent(instance)}/studio/components/${encodeURIComponent(componentId)}/test-runs`,
      );
      const started = startRun(
        target,
        { message, version },
        { endpoint: { submit: endpoint }, resumable: false },
      );
      key.current = started.key;
      setStream(started);
    },
    clear: () => {
      if (key.current) releaseRun(key.current);
      key.current = undefined;
      setStream(undefined);
    },
  };
}

const STEP_DOT: Record<StepResult["status"], string> = {
  idle: "var(--border-strong)",
  running: "var(--accent)",
  done: "var(--fg-muted)",
  paused: "var(--warning)",
  failed: "var(--danger)",
  skipped: "var(--border-strong)",
};

function stepMeta(result: StepResult, now: number): string {
  if (result.frozen && result.status !== "running") return "Frozen";
  switch (result.status) {
    case "running":
      return result.startedAt !== undefined
        ? `Running ${seconds(Math.max(0, now - result.startedAt))}`
        : "Running";
    case "paused":
      return "Waiting";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
    case "idle":
      return "Waiting";
    case "done":
      return result.ms !== undefined ? seconds(result.ms) : "Done";
  }
}

/** The run's steps in reading order: a dot, the name, and how it went (Frozen, Running 2.3 s, Waiting). */
export function RunSteps({
  config,
  results,
}: {
  config: Config | undefined;
  results: ReadonlyMap<string, StepResult>;
}) {
  const steps = flatten(config)
    .map((item) => ({ name: nodeName(item.node), type: item.type }))
    .filter((item) => item.name && results.has(item.name));
  const running = steps.some((item) => results.get(item.name)?.status === "running");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => {
      window.clearInterval(timer);
    };
  }, [running]);
  if (steps.length === 0) return null;
  return (
    <ol aria-label="Steps in this run" className="m-0 flex list-none flex-col gap-1.5 p-0">
      {steps.map((item) => {
        const result = results.get(item.name);
        if (!result) return null;
        const frozen = result.frozen && result.status !== "running";
        const meta = stepMeta(result, now);
        return (
          <li key={item.name} className="flex items-center gap-2.5 text-[13px]">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: frozen ? "var(--entity-workflow)" : STEP_DOT[result.status] }}
            />
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            <span
              className={cn(
                "shrink-0 font-mono text-[12px]",
                result.status === "running"
                  ? "text-accent"
                  : frozen
                    ? "text-entity-workflow"
                    : "text-fg-muted",
              )}
            >
              {meta}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function PlaygroundPanel({
  run,
  instance,
  instanceName,
  componentName,
  version,
  config,
  results,
  beforeRun,
  onClose,
}: {
  run: ReturnType<typeof useTestRun>;
  instance: string;
  instanceName: string;
  componentName: string;
  version: number | undefined;
  config: Config | undefined;
  /** The test run's step results, frozen steps included. */
  results: ReadonlyMap<string, StepResult>;
  beforeRun: () => Promise<boolean>;
  onClose: () => void;
}) {
  const [message, setMessage] = useState("");
  const send = async () => {
    const text = message.trim();
    if (!text || version === undefined) return;
    if (!(await beforeRun())) return;
    run.start(text, version);
    setMessage("");
  };
  const runId = run.state?.runId;
  return (
    <aside
      aria-label="Playground"
      className="flex min-h-0 w-[min(380px,42vw)] shrink-0 flex-col border-l border-border bg-rail"
    >
      <div className="flex items-center gap-2 border-b border-border-subtle py-2.5 pr-2.5 pl-4">
        <h2 className="text-[14px] font-medium">Playground</h2>
        <span className="flex-1" />
        <span className="text-[12px] text-fg-muted">{`Draft v${String(version ?? "")} · test run`}</span>
        <Button variant="icon" size="28" aria-label="Close the playground" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
        {run.lastMessage && (
          <p className="m-0 self-end rounded-tile bg-surface px-3 py-2 text-[13px] whitespace-pre-wrap">
            {run.lastMessage}
          </p>
        )}
        <RunSteps config={config} results={results} />
        {runId && (
          <Link
            to={`/i/${encodeURIComponent(instance)}/traces?run_id=${encodeURIComponent(runId)}`}
            className="self-start text-[12.5px]"
          >
            Open trace
          </Link>
        )}
        {run.state ? (
          <RunView
            state={run.state}
            stream={run.stream}
            target={run.target}
            instanceName={instanceName}
            componentName={componentName}
            versionLabel={version !== undefined ? `draft v${String(version)}` : undefined}
          />
        ) : (
          <p className="text-[12.5px] text-fg-muted">
            Send a message to run the draft. Each step lights up as it runs, and its output shows on the step.
          </p>
        )}
      </div>
      <form
        aria-label="Message the workflow"
        className="m-3 flex items-end gap-2 rounded-radio border border-border-strong bg-surface py-1.5 pr-1.5 pl-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Textarea
          id={PLAYGROUND_INPUT}
          aria-label="Test message"
          rows={1}
          placeholder="Send a test message…"
          className="min-h-8 flex-1 resize-none border-0 bg-transparent px-0 py-1.5 font-sans text-[13px] shadow-none focus-visible:ring-0"
          value={message}
          onChange={(event) => {
            setMessage(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <Button
          type="submit"
          variant="primary"
          size="32"
          aria-label="Run"
          disabled={!message.trim() || version === undefined}
        >
          <ArrowUp aria-hidden />
        </Button>
      </form>
    </aside>
  );
}
