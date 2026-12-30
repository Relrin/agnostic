// The Sessions detail aside: actions with API/scope hints, and the Chat, Runs, Files, Summary, State and Metrics
// tabs.
import { describeError } from "@agnostic/api";
import {
  PermissionGate,
  SessionArtifacts,
  formatCount,
  formatDuration,
  formatTime,
  formatWhen,
  fromStoredRun,
  runTokens,
  useCan,
  useSession,
  useSessionActions,
  useSessionRuns,
  type RunState,
  type SessionDetail,
} from "@agnostic/core";
import {
  ApiHint,
  Button,
  Callout,
  DetailAside,
  EmptyState,
  ErrorState,
  Input,
  JsonEditor,
  JsonView,
  LoadingRows,
  MarkdownView,
  StatusPill,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  UserBubble,
  cn,
} from "@agnostic/ui";
import { Link } from "@tanstack/react-router";
import { ChevronRight, CircleAlert, Clock, GitFork, X } from "lucide-react";
import { useState, type ReactNode } from "react";

export type Tab = "chat" | "runs" | "files" | "summary" | "state" | "metrics";
export const TABS: readonly { id: Tab; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "runs", label: "Runs" },
  { id: "files", label: "Files" },
  { id: "summary", label: "Summary" },
  { id: "state", label: "State" },
  { id: "metrics", label: "Metrics" },
];

type Owner = { family: "agents" | "teams" | "workflows"; id: string };

export function ownerOf(session: {
  agent_id?: string | null;
  team_id?: string | null;
  workflow_id?: string | null;
}): Owner | undefined {
  if (session.workflow_id) return { family: "workflows", id: session.workflow_id };
  if (session.team_id) return { family: "teams", id: session.team_id };
  if (session.agent_id) return { family: "agents", id: session.agent_id };
  return undefined;
}

/** A sentence about what happened in a run (Runs tab). */
export function runNote(run: RunState): string {
  const paused = run.tools.find((tool) => tool.status === "paused");
  switch (run.status) {
    case "paused":
      return paused
        ? `Paused on ${paused.name} for approval. Continues when someone resolves it.`
        : "Paused, waiting for input on a workflow step.";
    case "error":
      return `Failed${run.error?.type ? ` with ${run.error.type}` : ""}: ${run.error?.message ?? "no details."}`;
    case "cancelled":
      return "Stopped before it finished.";
    case "running":
    case "pending":
      return "Still running.";
    default: {
      const tools = run.tools.length;
      return tools
        ? `Completed after ${String(tools)} tool ${tools === 1 ? "call" : "calls"}.`
        : "Completed without tool calls.";
    }
  }
}

function duration(run: RunState): number | undefined {
  const value = run.metrics?.duration;
  if (typeof value === "number") return value * 1000;
  return run.startedAt !== undefined && run.endedAt !== undefined ? run.endedAt - run.startedAt : undefined;
}

/** Completed runs need no attention, so only the other states get a chip. */
function RunStatus({ status }: { status: RunState["status"] }) {
  return status === "completed" ? null : <StatusPill status={status} />;
}

/** "Run 2 · 10:44 · Error", centred between two runs of the conversation. */
function RunSeparator({ index, run }: { index: number; run: RunState }) {
  return (
    <div className="flex items-center justify-center gap-3 text-[12px] text-fg-muted">
      <span>Run {index + 1}</span>
      <span>{formatTime(run.startedAt)}</span>
      <RunStatus status={run.status} />
    </div>
  );
}

function Notice({ tone, children }: { tone: "danger" | "warning"; children: ReactNode }) {
  const Icon = tone === "danger" ? CircleAlert : Clock;
  return (
    <div
      className={cn(
        "flex flex-wrap items-start gap-2 rounded-button border p-3 text-[13px]",
        tone === "danger" ? "border-danger/35 bg-danger/5" : "border-warning/35 bg-warning/5",
      )}
    >
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", tone === "danger" ? "text-danger" : "text-warning")}
        aria-hidden
      />
      {children}
    </div>
  );
}

function ChatTab({ instance, runs }: { instance: string; runs: readonly RunState[] }) {
  if (runs.length === 0) return <EmptyState title="No runs in this session yet" />;
  return (
    <div className="flex flex-col gap-3">
      {runs.map((run, index) => {
        const paused = run.tools.filter((tool) => tool.status === "paused");
        return (
          <div key={run.runId ?? index} className="flex flex-col gap-3">
            <RunSeparator index={index} run={run} />
            {run.input && <UserBubble>{run.input}</UserBubble>}
            {run.tools.length > 0 && (
              <ul className="flex flex-col gap-1" aria-label={`Tool calls in run ${String(index + 1)}`}>
                {run.tools.map((tool) => (
                  <li key={tool.id} className="flex gap-2 text-[12px] text-fg-muted">
                    <code
                      className={cn(
                        "font-mono",
                        tool.status === "error" ? "text-danger" : "text-fg-secondary",
                      )}
                    >
                      {tool.name}
                    </code>
                    {tool.durationMs !== undefined && <span>{(tool.durationMs / 1000).toFixed(1)} s</span>}
                    {tool.status === "paused" && <span className="text-warning">Waiting for approval</span>}
                    {tool.status === "error" && <span className="text-danger">Failed</span>}
                  </li>
                ))}
              </ul>
            )}
            {run.content && <MarkdownView>{run.content}</MarkdownView>}
            {run.status === "error" && (
              <Notice tone="danger">
                <span className="min-w-0 flex-1">
                  Run failed
                  {run.error?.type && (
                    <>
                      {" "}
                      with <code className="font-mono text-[12px]">{run.error.type}</code>
                    </>
                  )}
                  : {run.error?.message ?? "no details."}
                </span>
              </Notice>
            )}
            {paused.map((tool) => (
              <Notice key={tool.id} tone="warning">
                <span className="min-w-0 flex-[1_1_220px]">
                  <code className="font-mono text-[12px]">
                    {tool.name}(
                    {Object.entries(tool.args)
                      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
                      .join(", ")}
                    )
                  </code>{" "}
                  is waiting on approval.
                </span>
                <Link
                  to={`/i/${encodeURIComponent(instance)}/approvals?tool=${encodeURIComponent(tool.name)}`}
                  data-link
                  className="text-[13px]"
                >
                  Open in Approvals
                </Link>
              </Notice>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function RunsTab({ instance, runs }: { instance: string; runs: readonly RunState[] }) {
  if (runs.length === 0) return <EmptyState title="No runs in this session yet" />;
  return (
    <ol className="flex flex-col" aria-label="Runs">
      {runs.map((run, index) => {
        const tokens = runTokens(run.metrics);
        const took = duration(run);
        const label = `Run ${String(index + 1)}`;
        return (
          <li
            key={run.runId ?? index}
            className="relative -mx-2 flex items-center gap-3 border-t border-border-subtle px-2 py-3 first:border-t-0 hover:bg-[rgb(236_237_239/0.04)]"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-center gap-2">
                {run.runId ? (
                  <Link
                    to={`/i/${encodeURIComponent(instance)}/traces?run_id=${encodeURIComponent(run.runId)}`}
                    title="View trace"
                    // The link covers the whole row, so the row is one click target.
                    className="text-[13px] font-medium text-fg no-underline after:absolute after:inset-0"
                  >
                    {label}
                  </Link>
                ) : (
                  <span className="text-[13px] font-medium">{label}</span>
                )}
                <RunStatus status={run.status} />
              </span>
              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
                {run.runId && <code className="font-mono">{run.runId}</code>}
                <span>{formatWhen(run.startedAt)}</span>
                {took !== undefined && (
                  <span>
                    {formatDuration(took)}
                    {run.status === "running" ? " so far" : ""}
                  </span>
                )}
                {tokens !== undefined && <span>{formatCount(tokens)} tokens</span>}
              </span>
              <span className="text-[13px] text-fg-secondary">{runNote(run)}</span>
            </div>
            {run.runId && <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

function summaryOf(session: SessionDetail): { text?: string | undefined; topics: string[] } {
  const raw = (session as { session_summary?: unknown }).session_summary;
  if (typeof raw === "string") return { text: raw, topics: [] };
  if (typeof raw === "object" && raw !== null) {
    const value = raw as { summary?: unknown; topics?: unknown };
    return {
      text: typeof value.summary === "string" ? value.summary : undefined,
      topics: Array.isArray(value.topics) ? value.topics.map(String) : [],
    };
  }
  return { topics: [] };
}

function MetricsTab({ session, runs }: { session: SessionDetail; runs: readonly RunState[] }) {
  const metrics = ((session as { metrics?: unknown }).metrics ?? {}) as Record<string, unknown>;
  const number = (key: string) => (typeof metrics[key] === "number" ? metrics[key] : undefined);
  const runTime = runs.reduce((total, run) => total + (duration(run) ?? 0), 0);
  const toolCalls = runs.reduce((total, run) => total + run.tools.length, 0);
  const model =
    runs.map((run) => run.model).find(Boolean) ??
    (typeof metrics.model === "string" ? metrics.model : undefined);
  const items: { label: string; value: string; mono?: boolean }[] = [
    { label: "Input tokens", value: formatCount(number("input_tokens")) },
    { label: "Output tokens", value: formatCount(number("output_tokens")) },
    { label: "Total tokens", value: formatCount(number("total_tokens") ?? runTokens(metrics)) },
    { label: "Run time", value: runTime ? formatDuration(runTime) : "—" },
    { label: "Tool calls", value: formatCount(toolCalls) },
    { label: "Model", value: model ?? "—", mono: model !== undefined },
  ];
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-[13px]">
      {items.map((item) => (
        <div key={item.label} className="contents">
          <dt className="text-fg-muted">{item.label}</dt>
          <dd className={cn("text-right tabular-nums", item.mono && "font-mono text-[12.5px]")}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SessionDetailPanel({
  instance,
  sessionId,
  tab,
  onTab,
  onClose,
  onForked,
  onDeleted,
}: {
  instance: string;
  sessionId: string;
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** Absent when the panel shows the default session, which there's nothing to close back to. */
  onClose?: (() => void) | undefined;
  onForked: (sessionId: string, owner: Owner) => void;
  onDeleted: () => void;
}) {
  const session = useSession(instance, sessionId);
  const owner = session.data ? ownerOf(session.data) : undefined;
  const runs = useSessionRuns(
    instance,
    sessionId,
    owner ? { agents: "agent", teams: "team", workflows: "workflow" }[owner.family] : undefined,
  );
  const actions = useSessionActions(instance);
  const canEditState = useCan("sessions:write", instance).allowed === true;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const states = (runs.data ?? [])
    .filter((run) => !("parent_run_id" in run && run.parent_run_id))
    .map((run) => fromStoredRun(run, sessionId));

  // One aside element across loading, error and loaded states, so focus and screen-reader position survive.
  if (session.isPending || session.isError) {
    return (
      <Tabs value={tab} className="contents">
        <DetailAside label="Session detail">
          {session.isPending ? (
            <LoadingRows rows={6} label="Loading session" />
          ) : (
            <ErrorState {...describeError(session.error)} onRetry={() => void session.refetch()} />
          )}
        </DetailAside>
      </Tabs>
    );
  }
  const data = session.data;
  const summary = summaryOf(data);
  const encoded = encodeURIComponent(sessionId);

  return (
    // The tab list sits in the panel header and the panels in its scrolling body, so one Tabs root spans both;
    // `contents` keeps it out of the page layout.
    <Tabs
      value={tab}
      onValueChange={(value) => {
        onTab(value as Tab);
      }}
      className="contents"
    >
      <DetailAside
        label="Session detail"
        header={
          <>
            <div className="flex items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="text-[16px] font-medium break-words">
                  {data.session_name || data.session_id}
                </h2>
                <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
                  <code className="font-mono">{data.session_id}</code>
                  {owner && <code className="font-mono">{owner.id}</code>}
                  {data.user_id && <code className="font-mono">{data.user_id}</code>}
                  <span>Started {formatWhen(data.created_at)}</span>
                </span>
              </div>
              {onClose && (
                <Button variant="icon" size="32" aria-label="Close session" onClick={onClose}>
                  <X aria-hidden />
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {owner && owner.family !== "workflows" && (
                <PermissionGate scope={`${owner.family}:run`} instance={instance}>
                  <ApiHint
                    call={`POST /${owner.family}/${owner.id}/sessions/${sessionId}/fork`}
                    scope={`${owner.family}:run`}
                  >
                    <Button
                      size="32"
                      variant="primary"
                      disabled={actions.fork.isPending}
                      onClick={() => {
                        actions.fork.mutate(
                          { sessionId, family: owner.family as "agents" | "teams", componentId: owner.id },
                          {
                            onSuccess: (forked) => {
                              if (forked.session_id) onForked(forked.session_id, owner);
                            },
                          },
                        );
                      }}
                    >
                      <GitFork aria-hidden />
                      Fork session
                    </Button>
                  </ApiHint>
                </PermissionGate>
              )}
              <PermissionGate scope="sessions:write" instance={instance}>
                <ApiHint call={`POST /sessions/${encoded}/rename`} scope="sessions:write">
                  <Button
                    size="32"
                    variant="outline"
                    onClick={() => {
                      setName(data.session_name);
                      setRenaming(true);
                    }}
                  >
                    Rename
                  </Button>
                </ApiHint>
              </PermissionGate>
              <PermissionGate scope="sessions:delete" instance={instance}>
                <ApiHint call={`DELETE /sessions/${encoded}`} scope="sessions:delete">
                  <Button
                    size="32"
                    variant="destructive-outline"
                    disabled={actions.remove.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete ${data.session_name || data.session_id} and its runs? This can't be undone.`,
                        )
                      ) {
                        actions.remove.mutate({ sessionId }, { onSuccess: onDeleted });
                      }
                    }}
                  >
                    Delete
                  </Button>
                </ApiHint>
              </PermissionGate>
            </div>
            {renaming && (
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  actions.rename.mutate(
                    { sessionId, name: name.trim() },
                    {
                      onSuccess: () => {
                        setRenaming(false);
                      },
                    },
                  );
                }}
              >
                <Input
                  aria-label="Session name"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                  className="h-8 flex-1"
                />
                <Button
                  type="submit"
                  size="32"
                  variant="primary"
                  disabled={!name.trim() || actions.rename.isPending}
                >
                  Save
                </Button>
                <Button
                  size="32"
                  variant="ghost"
                  onClick={() => {
                    setRenaming(false);
                  }}
                >
                  Cancel
                </Button>
              </form>
            )}
            {(actions.fork.isError || actions.rename.isError || actions.remove.isError) && (
              <Callout tone="danger">
                {describeError(actions.fork.error ?? actions.rename.error ?? actions.remove.error).reason}
              </Callout>
            )}
            {/* The header's own bottom border is the tab rule, so the list drops its own. */}
            <TabsList className="-mb-4 overflow-x-auto border-b-0">
              {TABS.map((item) => (
                <TabsTrigger key={item.id} value={item.id} className="shrink-0">
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </>
        }
      >
        <TabsContent value="chat">
          {runs.isPending ? (
            <LoadingRows rows={4} label="Loading runs" />
          ) : (
            <ChatTab instance={instance} runs={states} />
          )}
        </TabsContent>
        <TabsContent value="runs">
          {runs.isPending ? (
            <LoadingRows rows={4} label="Loading runs" />
          ) : (
            <RunsTab instance={instance} runs={states} />
          )}
        </TabsContent>
        <TabsContent value="files">
          <SessionArtifacts instance={instance} sessionId={sessionId} />
        </TabsContent>
        <TabsContent value="summary" className="flex flex-col gap-3">
          {summary.text ? (
            <>
              <p className="text-[14px] text-fg">{summary.text}</p>
              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
                {summary.topics.length > 0 && <span>Topics: {summary.topics.join(", ")}</span>}
                <span>Written by the session summary manager after run {String(states.length)}</span>
              </span>
            </>
          ) : (
            <EmptyState title="No summary yet">
              Summaries appear when the component enables the session summary manager.
            </EmptyState>
          )}
        </TabsContent>
        <TabsContent value="state">
          {canEditState ? (
            <JsonEditor
              label="session_state · editable with sessions:write"
              value={data.session_state ?? {}}
              saving={actions.updateState.isPending}
              onSave={(state) => {
                actions.updateState.mutate({ sessionId, state });
              }}
              footer={
                actions.updateState.isError ? (
                  <span className="text-[12px] text-danger">
                    {describeError(actions.updateState.error).reason}
                  </span>
                ) : actions.updateState.isSuccess ? (
                  <span className="text-[12px] text-fg-muted">Saved.</span>
                ) : undefined
              }
            />
          ) : (
            <div className="flex flex-col gap-2">
              <span className="flex flex-wrap gap-x-3 text-[12px] text-fg-muted">
                <code className="font-mono text-fg-secondary">session_state</code>
                <span>Editable with sessions:write</span>
              </span>
              <JsonView value={data.session_state ?? {}} label="session_state" />
            </div>
          )}
        </TabsContent>
        <TabsContent value="metrics">
          <MetricsTab session={data} runs={states} />
        </TabsContent>
      </DetailAside>
    </Tabs>
  );
}
