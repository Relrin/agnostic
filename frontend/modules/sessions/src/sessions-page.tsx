import { describeError, AgentOSHttpError, gatewayJson, type AgentOS } from "@agnostic/api";
import {
  findInstance,
  formatCount,
  formatRelative,
  useCan,
  useComponents,
  useInstances,
  useMe,
  useSessions,
  ORG_ROLE_LABELS,
  type SessionsQuery,
} from "@agnostic/core";
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  KindLabel,
  LoadingRows,
  PageActions,
  PageIntro,
  Pager,
  SegmentedControl,
  StatusPill,
  type Column,
  MenuFilter,
  TextFilter,
} from "@agnostic/ui";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Lock, RefreshCw, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { SessionDetailPanel, TABS, type Tab } from "./session-detail";

type TypeFilter = "all" | "agent" | "team" | "workflow";
type Sort = "updated" | "updated_asc";
type Row = AgentOS.SessionSchema;

const TYPES: readonly { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "agent", label: "Agent" },
  { value: "team", label: "Agent team" },
  { value: "workflow", label: "Workflow" },
];
const SORTS: Record<Sort, { by: string; order: "asc" | "desc" }> = {
  updated: { by: "updated_at", order: "desc" },
  updated_asc: { by: "updated_at", order: "asc" },
};
const PAGE_SIZE = 20;
/** AgentOS session ids are UUIDs; a pasted one is looked up directly. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^ses_[\w-]+$/i;

type Filters = {
  type: TypeFilter;
  component?: string | undefined;
  user?: string | undefined;
  q?: string | undefined;
  sort: Sort;
  tab: Tab;
  page: number;
};

function readFilters(search: Record<string, unknown>): Filters {
  const text = (key: string) => (typeof search[key] === "string" && search[key] ? search[key] : undefined);
  const type = text("type");
  const sort = text("sort");
  const tab = text("tab");
  const page = typeof search.page === "number" ? search.page : Number(text("page") ?? 1);
  return {
    type: TYPES.some((item) => item.value === type) ? (type as TypeFilter) : "all",
    component: text("component"),
    user: text("user"),
    q: text("q"),
    sort: sort && sort in SORTS ? (sort as Sort) : "updated",
    tab: TABS.some((item) => item.id === tab) ? (tab as Tab) : "chat",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

function componentOf(row: Row): string {
  return row.workflow_id ?? row.team_id ?? row.agent_id ?? "—";
}

function kindOf(row: Row): "agent" | "team" | "workflow" | undefined {
  if (row.workflow_id) return "workflow";
  if (row.team_id) return "team";
  if (row.agent_id) return "agent";
  const type = row.session_type;
  return type === "agent" || type === "team" || type === "workflow" ? type : undefined;
}

function flag(row: Row): string | undefined {
  const state = row.session_state as { status?: unknown } | null | undefined;
  return typeof state?.status === "string" ? state.status : undefined;
}

/**
 * The session list carries no run count, so each visible row asks for its run previews (the light listing, without
 * run content). The answer is cached, so the detail panel and later visits reuse it.
 */
function RunCount({ instance, row }: { instance: string; row: Row }) {
  const type = kindOf(row);
  const previews = useQuery({
    queryKey: [instance, "agentos", "run-previews", row.session_id],
    queryFn: async () => {
      const body = await gatewayJson<
        AgentOS.SessionRunPreviewSchema[] | { data?: AgentOS.SessionRunPreviewSchema[] }
      >(
        instance,
        `sessions/${encodeURIComponent(row.session_id)}/run-previews${type ? `?type=${type}` : ""}`,
      );
      return Array.isArray(body) ? body : (body.data ?? []);
    },
    staleTime: 30_000,
    retry: false,
  });
  if (!previews.data) return <span className="text-fg-muted">—</span>;
  // Member runs of a team carry a parent run; the session's own runs are the top-level ones.
  return <>{formatCount(previews.data.filter((run) => !run.parent_run_id).length)}</>;
}

function SortHeader({ sort, onToggle }: { sort: Sort; onToggle: () => void }) {
  const descending = sort === "updated";
  const Arrow = descending ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      title={descending ? "Sort oldest first" : "Sort newest first"}
      onClick={onToggle}
      className="inline-flex cursor-pointer items-center gap-1 font-medium text-fg-muted hover:text-fg"
    >
      Updated
      <Arrow className="size-3.5" aria-hidden />
      <span className="sr-only">{descending ? ", newest first" : ", oldest first"}</span>
    </button>
  );
}

function columns(instance: string, sort: Sort, onSort: () => void): Column<Row>[] {
  return [
    {
      id: "session",
      header: "Session",
      cell: (row) => {
        const status = flag(row);
        return (
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.session_name || row.session_id}</span>
            <span className="flex items-center gap-3 text-[12px] text-fg-muted">
              <code className="truncate font-mono">{row.session_id}</code>
              {(status === "paused" || status === "error") && <StatusPill status={status} />}
            </span>
          </div>
        );
      },
    },
    {
      id: "component",
      header: "Component",
      cell: (row) => {
        const kind = kindOf(row);
        return (
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-mono text-[12px]">{componentOf(row)}</span>
            {kind && <KindLabel kind={kind} className="font-normal" />}
          </div>
        );
      },
    },
    {
      id: "user",
      header: "User",
      cell: (row) => (
        <span className="block max-w-48 truncate font-mono text-[12px] text-fg-secondary">
          {row.user_id ?? "—"}
        </span>
      ),
    },
    {
      id: "runs",
      header: "Runs",
      align: "right",
      cell: (row) => <RunCount instance={instance} row={row} />,
    },
    {
      id: "tokens",
      header: "Tokens",
      align: "right",
      cell: (row) => (
        <span className="text-fg-secondary">
          {formatCount(typeof row.total_tokens === "number" ? row.total_tokens : undefined)}
        </span>
      ),
    },
    {
      id: "updated",
      header: <SortHeader sort={sort} onToggle={onSort} />,
      sort: sort === "updated" ? "descending" : "ascending",
      cell: (row) => (
        <span className="whitespace-nowrap text-fg-secondary">
          {formatRelative(row.updated_at ?? row.created_at)}
        </span>
      ),
    },
  ];
}

/** `/i/:instance/sessions/:sessionId?` with `?type=&component=&user=&q=&sort=&tab=&page=`. */
export function SessionsPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instanceRef = params.instance ?? "";
  const sessionId = params.sessionId;
  const filters = readFilters(search);
  const [query, setQuery] = useState(filters.q ?? "");
  const deferredQuery = useDeferredValue(query.trim());
  const instances = useInstances();
  const instance = findInstance(instances.data, instanceRef);
  const me = useMe();
  const isAdmin = useCan("agent_os:admin", instanceRef).allowed === true;

  const agents = useComponents(instanceRef, "agents");
  const teams = useComponents(instanceRef, "teams");
  const workflows = useComponents(instanceRef, "workflows");
  const componentOptions = [
    ...(filters.type === "all" || filters.type === "agent" ? (agents.data ?? []) : []),
    ...(filters.type === "all" || filters.type === "team" ? (teams.data ?? []) : []),
    ...(filters.type === "all" || filters.type === "workflow" ? (workflows.data ?? []) : []),
  ];

  const go = (next: Partial<Filters>, session: string | undefined = sessionId) => {
    const merged = { ...filters, ...next };
    void navigate({
      to: `/i/${encodeURIComponent(instanceRef)}/sessions${session ? `/${encodeURIComponent(session)}` : ""}`,
      search: {
        ...(merged.type !== "all" ? { type: merged.type } : {}),
        ...(merged.component ? { component: merged.component } : {}),
        ...(merged.user ? { user: merged.user } : {}),
        ...(merged.q ? { q: merged.q } : {}),
        ...(merged.sort !== "updated" ? { sort: merged.sort } : {}),
        ...(merged.tab !== "chat" ? { tab: merged.tab } : {}),
        ...(merged.page > 1 ? { page: merged.page } : {}),
      },
    });
  };

  const looksLikeId = SESSION_ID.test(deferredQuery);
  const sessionsQuery: SessionsQuery = {
    type: filters.type === "all" ? undefined : filters.type,
    componentId: filters.component,
    userId: filters.user,
    name: looksLikeId ? undefined : deferredQuery || undefined,
    page: filters.page,
    limit: PAGE_SIZE,
    sortBy: SORTS[filters.sort].by,
    sortOrder: SORTS[filters.sort].order,
  };
  const sessions = useSessions(instanceRef, sessionsQuery, !looksLikeId);
  const byId = useQuery({
    queryKey: [instanceRef, "agentos", "session-lookup", deferredQuery],
    queryFn: looksLikeId
      ? async (): Promise<Row[]> => {
          try {
            return [await gatewayJson<Row>(instanceRef, `sessions/${encodeURIComponent(deferredQuery)}`)];
          } catch (error) {
            if (error instanceof AgentOSHttpError && error.status === 404) return [];
            throw error;
          }
        }
      : skipToken,
    retry: false,
  });

  const rows: readonly Row[] = looksLikeId ? (byId.data ?? []) : (sessions.data?.data ?? []);
  const meta = sessions.data?.meta;
  const total = looksLikeId ? rows.length : (meta?.total_count ?? rows.length);
  const totalPages = meta?.total_pages ?? 1;
  const loading = looksLikeId ? byId.isPending : sessions.isPending;
  const error = looksLikeId ? byId.error : sessions.error;
  const roleLabel = me.data?.org_role ? ORG_ROLE_LABELS[me.data.org_role] : "an Instance admin";
  // The first session stays open beside the list until another is picked, so the detail is never empty.
  const activeId = sessionId ?? rows[0]?.session_id;

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <PageActions>
        <Button
          variant="icon"
          size="32"
          className="border border-border-subtle"
          aria-label="Refresh sessions"
          title="Reload sessions"
          disabled={sessions.isFetching}
          onClick={() => {
            void sessions.refetch();
          }}
        >
          <RefreshCw aria-hidden />
        </Button>
      </PageActions>
      <section
        aria-label="Session list"
        className="flex min-w-0 flex-col gap-4 overflow-y-auto p-6 lg:flex-[3_1_560px]"
      >
        <PageIntro
          title="Sessions"
          meta={meta ? `${formatCount(meta.total_count)} sessions` : undefined}
          info={
            <>
              A session groups the runs that share one <code className="font-mono">session_id</code>.
            </>
          }
        />

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Session type"
            value={filters.type}
            onValueChange={(value) => {
              go({ type: value, component: undefined, page: 1 });
            }}
            options={TYPES}
          />
          <div className="relative w-full max-w-[280px] min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-muted"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search sessions"
              placeholder="Search by name or session ID"
              className="h-8 pl-8"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              onBlur={() => {
                if ((filters.q ?? "") !== query.trim()) go({ q: query.trim() || undefined, page: 1 });
              }}
            />
          </div>
          <MenuFilter
            label="Component"
            value={filters.component}
            options={componentOptions.map((item) => ({
              value: item.id,
              label: <span className="font-mono text-[12.5px]">{item.id}</span>,
              text: item.id,
            }))}
            onChange={(value) => {
              go({ component: value, page: 1 });
            }}
          />
          <TextFilter
            label="User"
            value={filters.user}
            placeholder="user_id"
            onChange={(value) => {
              go({ user: value, page: 1 });
            }}
          />
        </div>

        {error ? (
          <ErrorState
            {...describeError(error)}
            onRetry={() => void (looksLikeId ? byId.refetch() : sessions.refetch())}
          />
        ) : loading ? (
          <LoadingRows label="Loading sessions" />
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              deferredQuery || filters.component || filters.user
                ? "No sessions match these filters"
                : "No sessions yet"
            }
            action={
              <Button asChild variant="primary" size="32">
                <Link to={`/i/${encodeURIComponent(instanceRef)}/chat`}>Open Chat</Link>
              </Button>
            }
          >
            Sessions appear when someone chats with an agent.
          </EmptyState>
        ) : (
          <DataTable
            label="Sessions"
            columns={columns(instanceRef, filters.sort, () => {
              go({ sort: filters.sort === "updated" ? "updated_asc" : "updated", page: 1 });
            })}
            rows={rows}
            rowKey={(row) => row.session_id}
            selectedKey={activeId}
            onRowClick={(row) => {
              go({}, row.session_id);
            }}
            footer={
              <Pager
                summary={`${String(rows.length)} of ${formatCount(total)}`}
                onPrevious={
                  filters.page > 1
                    ? () => {
                        go({ page: filters.page - 1 });
                      }
                    : undefined
                }
                onNext={
                  filters.page < totalPages
                    ? () => {
                        go({ page: filters.page + 1 });
                      }
                    : undefined
                }
              />
            }
          />
        )}

        {instance?.user_isolation && (
          <p className="flex gap-2 text-[13px] text-fg-secondary">
            <Lock className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />
            <span>
              User isolation is on for {instance.display_name}. Members without admin access see only their
              own sessions;{" "}
              {isAdmin ? `as ${roleLabel} you see all users.` : "you see only your own sessions."}
            </span>
          </p>
        )}
      </section>

      {activeId && (
        <SessionDetailPanel
          instance={instanceRef}
          sessionId={activeId}
          tab={filters.tab}
          onTab={(tab) => {
            go({ tab }, activeId);
          }}
          onClose={
            sessionId
              ? () => {
                  go({ tab: "chat" }, undefined);
                }
              : undefined
          }
          onForked={(forked) => {
            go({ tab: "chat" }, forked);
          }}
          onDeleted={() => {
            go({ tab: "chat" }, undefined);
          }}
        />
      )}
    </div>
  );
}
