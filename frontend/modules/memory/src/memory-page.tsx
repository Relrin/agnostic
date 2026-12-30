import {
  contextMemoryDuplicatesOptions,
  contextMemorySourceOptions,
  contextOptimizeMemories,
  describeError,
  type OptimizeOut,
} from "@agnostic/api";
import { GeneratedText } from "@agnostic/assistant";
import {
  PermissionGate,
  findInstance,
  formatCount,
  formatRelative,
  useCan,
  useInstances,
} from "@agnostic/core";
import {
  ApiHint,
  Badge,
  Button,
  Callout,
  DetailAside,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  Input,
  KeyValueList,
  LoadingRows,
  NativeSelect,
  PageActions,
  PageIntro,
  Skeleton,
  Textarea,
  cn,
  toast,
} from "@agnostic/ui";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight, Plus, Search, Sparkles, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";

import {
  authors,
  memoryDatabases,
  topicCounts,
  useConfig,
  useMemories,
  useMemoryActions,
  useTopics,
  useUserStats,
  type Memory,
  type MemoryDraft,
} from "./memory-api";
import { mergeSummary, planMerges } from "./merge-groups";

type Filters = {
  user?: string | undefined;
  memory?: string | undefined;
  topic?: string | undefined;
  db?: string | undefined;
};
const NEW = "new";
const TOP_TOPICS = 5;

function readFilters(search: Record<string, unknown>): Filters {
  const text = (key: string) => (typeof search[key] === "string" && search[key] ? search[key] : undefined);
  return { user: text("user"), memory: text("memory"), topic: text("topic"), db: text("db") };
}

/** `/i/:instance/memory?user=&memory=&topic=&db=`. */
export function MemoryPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instanceRef = params.instance ?? "";
  const filters = readFilters(search);
  const go = (next: Partial<Filters>) => {
    const merged = { ...filters, ...next };
    void navigate({
      to: `/i/${encodeURIComponent(instanceRef)}/memory`,
      search: Object.fromEntries(Object.entries(merged).filter(([, value]) => value)),
    });
  };

  const config = useConfig(instanceRef);
  const databases = memoryDatabases(config.data);
  const db = filters.db ?? (databases.length > 1 ? databases[0] : undefined);
  const users = useUserStats(instanceRef, db);
  const [userQuery, setUserQuery] = useState("");
  const userRows = (users.data?.data ?? []).filter((row) =>
    row.user_id.toLowerCase().includes(userQuery.trim().toLowerCase()),
  );
  const user = filters.user ?? users.data?.data[0]?.user_id;
  const selectedDb = db ?? databases[0] ?? "";

  return (
    <div className="flex h-full min-h-0 flex-wrap">
      <PageActions>
        <label htmlFor="memory-database" className="text-[13px] text-fg-muted">
          Database
        </label>
        {/* Always shown, so it's clear which memory database the page reads even when there is only one. */}
        <NativeSelect
          id="memory-database"
          className="w-48 font-mono"
          value={selectedDb}
          disabled={databases.length < 2}
          onChange={(event) => {
            go({ db: event.target.value, memory: undefined, topic: undefined });
          }}
        >
          {databases.length === 0 ? (
            <option value="">Default</option>
          ) : (
            databases.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))
          )}
        </NativeSelect>
        <PermissionGate scope="memories:write" instance={instanceRef}>
          <Button
            variant="outline"
            size="32"
            disabled={!user}
            onClick={() => {
              go({ memory: NEW });
            }}
          >
            <Plus aria-hidden />
            Add memory
          </Button>
        </PermissionGate>
      </PageActions>
      <nav
        aria-label="Users with memories"
        className="flex max-h-full min-w-0 flex-[1_1_220px] flex-col gap-2 overflow-y-auto border-r border-border-subtle px-3 py-6 lg:max-w-[260px]"
      >
        <div className="flex items-baseline justify-between gap-2 px-2">
          <h2 className="text-[14px] font-medium">Users</h2>
          <span className="text-[12px] text-fg-muted">
            {users.data ? `${formatCount(users.data.meta.total_count)} with memories` : ""}
          </span>
        </div>
        <label className="sr-only" htmlFor="memory-user-search">
          Find a user
        </label>
        <Input
          id="memory-user-search"
          type="search"
          placeholder="Find a user"
          className="h-8"
          value={userQuery}
          onChange={(event) => {
            setUserQuery(event.target.value);
          }}
        />
        {users.isPending ? (
          <LoadingRows rows={6} label="Loading users" />
        ) : users.error ? (
          <ErrorState {...describeError(users.error)} onRetry={() => void users.refetch()} />
        ) : userRows.length === 0 ? (
          <p className="px-2 text-[13px] text-fg-muted">
            {userQuery ? "No user matches." : "No memories yet."}
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {userRows.map((row) => {
              const active = row.user_id === user;
              return (
                <li key={row.user_id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    title={`${formatCount(row.total_memories)} memories · updated ${formatRelative(row.last_memory_updated_at)}`}
                    onClick={() => {
                      go({ user: row.user_id, memory: undefined, topic: undefined });
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-control p-2 text-left hover:bg-surface-hover",
                      active && "bg-track",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-fg">
                      {row.user_id}
                    </span>
                    <span className="text-[12px] text-fg-muted tabular-nums">
                      {formatCount(row.total_memories)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      {user ? (
        <UserMemories
          key={`${user}:${db ?? ""}`}
          instance={instanceRef}
          user={user}
          db={db}
          filters={filters}
          total={users.data?.data.find((row) => row.user_id === user)?.total_memories}
          go={go}
        />
      ) : (
        <section className="flex min-w-0 flex-[3_1_440px] flex-col px-6 pt-5">
          {!users.isPending && (
            <EmptyState title="No memories yet">
              Agents with memory enabled write what they learn about each user here.
            </EmptyState>
          )}
        </section>
      )}
    </div>
  );
}

function UserMemories({
  instance,
  user,
  db,
  filters,
  total,
  go,
}: {
  instance: string;
  user: string;
  db: string | undefined;
  filters: Filters;
  total: number | undefined;
  go: (next: Partial<Filters>) => void;
}) {
  const [text, setText] = useState("");
  const deferred = useDeferredValue(text.trim());
  const memories = useMemories(instance, { user, search: deferred, topic: filters.topic, db });
  const all = useMemories(instance, { user, search: "", topic: undefined, db });
  const topics = useTopics(instance, user, db);
  const duplicatesOptions = contextMemoryDuplicatesOptions({
    path: { instance },
    query: { user_id: user, db_id: db ?? null },
  });
  const duplicates = useQuery({ ...duplicatesOptions, queryFn: duplicatesOptions.queryFn ?? skipToken });
  const flagged = new Map((duplicates.data?.duplicates ?? []).map((item) => [item.memory_id, item]));
  const [preview, setPreview] = useState<OptimizeOut | undefined>(undefined);
  const actions = useMemoryActions(instance, db);

  const loaded = useMemo(() => all.data?.data ?? [], [all.data]);
  const pills = useMemo(() => {
    const counts = topicCounts(loaded);
    const known = new Set(counts.map((item) => item.topic));
    for (const topic of Array.isArray(topics.data) ? topics.data : [])
      if (!known.has(topic)) counts.push({ topic, count: 0 });
    return counts.slice(0, TOP_TOPICS);
  }, [loaded, topics.data]);

  const optimize = useMutation({
    mutationFn: async (apply: boolean) =>
      (
        await contextOptimizeMemories({
          path: { instance },
          body: { user_id: user, apply, db_id: db ?? null },
          throwOnError: true,
        })
      ).data,
    onSuccess: async (result) => {
      if (result.applied) {
        setPreview(undefined);
        await actions.refresh();
        toast.success(
          `Optimized: ${String(result.memories_before)} → ${String(result.memories_after)} memories`,
        );
      } else {
        setPreview(result);
      }
    },
    onError: (error) => toast.error(`Optimization failed: ${describeError(error).reason}`),
  });

  const rows = memories.data?.data ?? [];
  // The first memory is open by default, so the editor beside the list is never empty.
  const selected =
    filters.memory === NEW
      ? undefined
      : (rows.find((row) => row.memory_id === filters.memory) ?? (filters.memory ? undefined : rows[0]));
  const editing = filters.memory === NEW || selected !== undefined;
  const writtenBy = authors(loaded);
  const count = total ?? all.data?.meta.total_count ?? loaded.length;

  return (
    <>
      <section
        aria-labelledby="memory-user-heading"
        className="flex min-w-0 flex-[3_1_440px] flex-col gap-4 overflow-y-auto p-6"
      >
        <PageIntro
          title={
            <span id="memory-user-heading" className="font-mono">
              {user}
            </span>
          }
          meta={`${formatCount(count)} memories${writtenBy ? ` · written by ${writtenBy}` : ""}`}
          actions={
            <PermissionGate scope="memories:write" instance={instance}>
              <ApiHint call="POST /optimize-memories" scope="memories:write">
                <Button
                  variant="outline"
                  size="32"
                  disabled={optimize.isPending || loaded.length < 2}
                  onClick={() => {
                    optimize.mutate(false);
                  }}
                >
                  <Sparkles className="text-accent" aria-hidden />
                  {optimize.isPending && !preview ? "Optimizing…" : "Optimize memories"}
                </Button>
              </ApiHint>
            </PermissionGate>
          }
        />

        {preview && (
          <OptimizationPreview
            instance={instance}
            user={user}
            preview={preview}
            before={loaded}
            applying={optimize.isPending}
            onApply={() => {
              optimize.mutate(true);
            }}
            onDismiss={() => {
              setPreview(undefined);
            }}
          />
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-[260px] flex-[1_1_200px]">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 size-4 text-fg-muted"
              aria-hidden
            />
            <label className="sr-only" htmlFor="memory-search">
              Search memories
            </label>
            <Input
              id="memory-search"
              type="search"
              placeholder="Search memories"
              className="h-8 pl-8"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </div>
          <div role="group" aria-label="Filter by topic" className="flex flex-wrap items-center gap-2">
            <TopicPill
              label="All"
              count={loaded.length}
              active={!filters.topic}
              onClick={() => {
                go({ topic: undefined });
              }}
            />
            {pills.map((pill) => (
              <TopicPill
                key={pill.topic}
                label={pill.topic}
                count={pill.count}
                active={filters.topic === pill.topic}
                onClick={() => {
                  go({ topic: filters.topic === pill.topic ? undefined : pill.topic });
                }}
              />
            ))}
          </div>
        </div>

        {memories.error ? (
          <ErrorState {...describeError(memories.error)} onRetry={() => void memories.refetch()} />
        ) : memories.isPending ? (
          <LoadingRows rows={5} label="Loading memories" />
        ) : rows.length === 0 ? (
          <EmptyState title={deferred || filters.topic ? "No memories match" : "No memories for this user"} />
        ) : (
          <div className="flex flex-col gap-2">
            <ul aria-label="Memories" className="flex flex-col border-t border-border-subtle">
              {rows.map((memory) => (
                <li key={memory.memory_id} className="border-b border-border-subtle">
                  <MemoryRow
                    memory={memory}
                    duplicateOf={flagged.get(memory.memory_id)?.duplicate_of}
                    selected={memory.memory_id === selected?.memory_id}
                    onSelect={() => {
                      go({ memory: memory.memory_id });
                    }}
                  />
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-fg-muted">
              Showing {formatCount(rows.length)} of {formatCount(count)}
              {duplicates.data?.partial
                ? ` · duplicates checked on the newest ${formatCount(duplicates.data.scanned)}`
                : ""}
            </p>
          </div>
        )}
      </section>

      {editing && (
        <MemoryEditor
          key={selected?.memory_id ?? NEW}
          instance={instance}
          user={user}
          db={db}
          memory={selected}
          actions={actions}
          onClose={() => {
            go({ memory: undefined });
          }}
          onCreated={(id) => {
            go({ memory: id });
          }}
        />
      )}
    </>
  );
}

function TopicPill({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-control border px-3 text-[12px]",
        active
          ? "border-border-strong bg-track text-accent"
          : "border-border-subtle text-fg-secondary hover:text-fg",
      )}
    >
      {label}
      <span className="text-fg-muted tabular-nums">{count}</span>
    </button>
  );
}

function MemoryRow({
  memory,
  duplicateOf,
  selected,
  onSelect,
}: {
  memory: Memory;
  duplicateOf: string | undefined;
  selected: boolean;
  onSelect: () => void;
}) {
  const topics = memory.topics ?? [];
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 p-3 text-left hover:bg-surface-hover",
        selected && "bg-track",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[14px] text-fg">{memory.memory}</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-muted">
          {duplicateOf && (
            <Badge tone="warning" title={`Says the same as ${duplicateOf}`}>
              Likely duplicate
            </Badge>
          )}
          {topics.length > 0 && <span>{topics.join(", ")}</span>}
          <span>{formatRelative(memory.updated_at)}</span>
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
    </button>
  );
}

function OptimizationPreview({
  instance,
  user,
  preview,
  before,
  applying,
  onApply,
  onDismiss,
}: {
  instance: string;
  user: string;
  preview: OptimizeOut;
  before: readonly Memory[];
  applying: boolean;
  onApply: () => void;
  onDismiss: () => void;
}) {
  const plan = planMerges(
    before.map((memory) => memory.memory),
    preview.memories.map((memory) => memory.memory),
  );
  return (
    <section
      aria-label="Optimization preview"
      className="flex flex-col gap-4 rounded-panel border border-border-strong bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-[14px] font-medium">
            Preview: {preview.memories_before} → {preview.memories_after} memories
          </h2>
          <GeneratedText
            instance={instance}
            action="Explain this change"
            label="Generated explanation"
            request={{
              kind: "memory.optimization",
              subject: { user_id: user },
              material: {
                before: before.map((memory) => memory.memory),
                after: preview.memories.map((memory) => memory.memory),
                memories_before: preview.memories_before,
                memories_after: preview.memories_after,
                tokens_saved: preview.tokens_saved,
                reduction_percentage: preview.reduction_percentage,
              },
            }}
          >
            <p className="text-[13px] text-fg-secondary">
              {mergeSummary(plan)}{" "}
              <span className="text-fg-muted">
                Saves {formatCount(preview.tokens_saved)} tokens ({preview.reduction_percentage.toFixed(0)}%).
                Applying runs the optimization again, so the wording can differ slightly.
              </span>
            </p>
          </GeneratedText>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="32" onClick={onDismiss}>
            Dismiss
          </Button>
          <Button variant="subtle" size="32" disabled={applying} onClick={onApply}>
            {applying ? "Applying…" : "Apply merges"}
          </Button>
        </div>
      </div>
      <div role="table" aria-label="Merges" className="flex flex-col gap-2">
        <div role="row" className="grid grid-cols-2 gap-6 text-[12px] font-medium text-fg-muted">
          <span role="columnheader">Before</span>
          <span role="columnheader">After</span>
        </div>
        {plan.groups.map((group) => (
          <div
            key={group.after}
            role="row"
            className="grid grid-cols-2 gap-6 border-t border-border-subtle pt-2 text-[13px]"
          >
            <span role="cell" className="flex flex-col gap-1">
              {group.before.length === 0 ? (
                <span className="text-fg-muted">New</span>
              ) : (
                group.before.map((text) => (
                  <span key={text} className="text-fg-secondary line-through decoration-fg-muted">
                    <span className="sr-only">Removed: </span>
                    {text}
                  </span>
                ))
              )}
            </span>
            <span role="cell" className="text-fg">
              <span className="sr-only">Becomes: </span>
              {group.after}
            </span>
          </div>
        ))}
        {plan.dropped.length > 0 && (
          <div role="row" className="grid grid-cols-2 gap-6 border-t border-border-subtle pt-2 text-[13px]">
            <span role="cell" className="flex flex-col gap-1">
              {plan.dropped.map((text) => (
                <span key={text} className="text-fg-secondary line-through decoration-fg-muted">
                  <span className="sr-only">Removed: </span>
                  {text}
                </span>
              ))}
            </span>
            <span role="cell" className="text-fg-muted">
              Not kept
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

function MemoryEditor({
  instance,
  user,
  db,
  memory,
  actions,
  onClose,
  onCreated,
}: {
  instance: string;
  user: string;
  db: string | undefined;
  memory: Memory | undefined;
  actions: ReturnType<typeof useMemoryActions>;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const instances = useInstances();
  const info = findInstance(instances.data, instance);
  const canWrite = useCan("memories:write", instance).allowed === true;
  const stored: MemoryDraft = { memory: memory?.memory ?? "", topics: memory?.topics ?? [] };
  const [draft, setDraft] = useState<MemoryDraft>(stored);
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const sourceOptions = contextMemorySourceOptions({
    path: { instance, memory_id: memory?.memory_id ?? "" },
    query: { db_id: db ?? null },
  });
  const source = useQuery({
    ...sourceOptions,
    queryFn: memory ? (sourceOptions.queryFn ?? skipToken) : skipToken,
  });
  const dirty = draft.memory !== stored.memory || draft.topics.join("\n") !== stored.topics.join("\n");
  const saving = actions.create.isPending || actions.update.isPending;

  const addTopic = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && !draft.topics.includes(trimmed))
      setDraft({ ...draft, topics: [...draft.topics, trimmed] });
    setTopic(undefined);
  };

  const save = () => {
    const body = { ...draft, memory: draft.memory.trim() };
    if (memory) {
      actions.update.mutate(
        { id: memory.memory_id, user, draft: body },
        {
          onSuccess: () => toast.success("Memory saved"),
          onError: (error) => toast.error(describeError(error).reason),
        },
      );
    } else {
      actions.create.mutate(
        { user, draft: body },
        {
          onSuccess: (created) => {
            toast.success("Memory added");
            onCreated(created.memory_id);
          },
          onError: (error) => toast.error(describeError(error).reason),
        },
      );
    }
  };

  return (
    <DetailAside
      label={memory ? "Edit memory" : "New memory"}
      className="lg:max-w-[400px] lg:flex-[1_1_360px]"
      header={
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-medium">{memory ? "Edit memory" : "New memory"}</h2>
          <code className="truncate font-mono text-[12px] text-fg-muted">{memory?.memory_id ?? user}</code>
        </div>
      }
      footer={
        <>
          {memory ? (
            <PermissionGate scope="memories:delete" instance={instance}>
              <DeleteMemory memory={memory} actions={actions} onDeleted={onClose} />
            </PermissionGate>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            {/* An existing memory stays open; Cancel only drops the unsaved edits. */}
            <Button
              variant="outline"
              size="32"
              disabled={memory !== undefined && !dirty}
              onClick={() => {
                if (memory) {
                  setDraft(stored);
                  setTopic(undefined);
                } else onClose();
              }}
            >
              Cancel
            </Button>
            {canWrite && (
              <Button
                variant="primary"
                size="32"
                disabled={!dirty || !draft.memory.trim() || saving}
                onClick={save}
              >
                {saving ? "Saving…" : "Save memory"}
              </Button>
            )}
          </div>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="memory-text" className="text-[12px] text-fg-secondary">
            Text
          </label>
          <Textarea
            id="memory-text"
            rows={3}
            className="min-h-20 font-sans text-[13px]"
            readOnly={!canWrite}
            value={draft.memory}
            onChange={(event) => {
              setDraft({ ...draft, memory: event.target.value });
            }}
          />
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-fg-secondary">Topics</span>
            {canWrite && topic === undefined && (
              <Button
                variant="ghost"
                size="28"
                onClick={() => {
                  setTopic("");
                }}
              >
                Add topic
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {draft.topics.map((item) => (
              <span
                key={item}
                className="inline-flex h-7 items-center gap-1 rounded-control border border-border-strong pr-1 pl-2 text-[12px]"
              >
                {item}
                {canWrite && (
                  <button
                    type="button"
                    aria-label={`Remove topic ${item}`}
                    className="grid size-5 cursor-pointer place-items-center rounded-[4px] text-fg-muted hover:bg-surface-hover hover:text-fg"
                    onClick={() => {
                      setDraft({ ...draft, topics: draft.topics.filter((value) => value !== item) });
                    }}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                )}
              </span>
            ))}
            {topic !== undefined && (
              <Input
                aria-label="New topic"
                className="h-7 w-32 text-[12px]"
                value={topic}
                // The person just pressed "Add topic", so typing should land here.
                ref={(node) => {
                  node?.focus();
                }}
                onChange={(event) => {
                  setTopic(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setTopic(undefined);
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addTopic(topic);
                }}
                onBlur={() => {
                  addTopic(topic);
                }}
              />
            )}
            {draft.topics.length === 0 && topic === undefined && (
              <span className="text-[12px] text-fg-muted">No topics</span>
            )}
          </div>
        </div>

        {memory && (
          <div className="flex flex-col gap-2">
            <span className="text-[12px] text-fg-secondary">Generated from this input</span>
            {source.isPending ? (
              <Skeleton className="h-12 w-full" />
            ) : source.data?.input ? (
              <>
                <blockquote className="rounded-control bg-surface px-3 py-2 text-[13px] text-fg">
                  {source.data.input}
                </blockquote>
                <span className="text-[12px] text-fg-muted">
                  Best effort: the run of {source.data.agent_id ?? source.data.team_id} for {user} just before
                  this memory was written.
                </span>
              </>
            ) : (
              <p className="text-[13px] text-fg-muted">
                {source.data?.reason ?? (source.error ? describeError(source.error).reason : "Unknown")}
              </p>
            )}
          </div>
        )}

        {memory && (
          <KeyValueList
            items={[
              {
                key: "by",
                label: "Created by",
                value: memory.agent_id ?? memory.team_id ?? "Added directly",
                mono: true,
              },
              {
                key: "session",
                label: "Session",
                mono: true,
                value: source.data?.session_id ? (
                  <Link
                    to={`/i/${encodeURIComponent(instance)}/sessions/${encodeURIComponent(source.data.session_id)}`}
                  >
                    {source.data.session_id}
                  </Link>
                ) : (
                  "—"
                ),
              },
              { key: "updated", label: "Updated", value: formatRelative(memory.updated_at) },
            ]}
          />
        )}

        <p className="text-[13px] text-fg-secondary">
          {info?.user_isolation
            ? `Only runs for ${user} load this memory into context.`
            : "User isolation is off, so any run that passes this user ID loads it into context."}{" "}
          Anyone with <code className="font-mono text-[12px]">memories:read</code> on{" "}
          {info?.display_name ?? instance} can view it here.
        </p>
        {(actions.update.isError || actions.create.isError) && (
          <Callout tone="danger">
            {describeError(actions.update.error ?? actions.create.error).reason}
          </Callout>
        )}
      </div>
    </DetailAside>
  );
}

function DeleteMemory({
  memory,
  actions,
  onDeleted,
}: {
  memory: Memory;
  actions: ReturnType<typeof useMemoryActions>;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="destructive-text"
        size="32"
        onClick={() => {
          setOpen(true);
        }}
      >
        Delete memory
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this memory?</DialogTitle>
          <DialogDescription>
            Agents stop loading “{memory.memory}” into context. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" size="32">
              Cancel
            </Button>
          </DialogClose>
          <Button
            variant="destructive-outline"
            size="32"
            disabled={actions.remove.isPending}
            onClick={() => {
              actions.remove.mutate(
                { id: memory.memory_id },
                {
                  onSuccess: () => {
                    setOpen(false);
                    toast.success("Memory deleted");
                    onDeleted();
                  },
                  onError: (error) => toast.error(describeError(error).reason),
                },
              );
            }}
          >
            Delete memory
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
