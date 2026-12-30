// The approvals inbox: runs paused on a tool marked @approval, by status, with filters kept in the URL and the
// selected approval in an aside.
import {
  approvalsApprovalCountsOptions,
  approvalsListApprovalsOptions,
  describeError,
  notificationsMyPreferencesOptions,
  notificationsMyPreferencesQueryKey,
  notificationsUpdateMyPreferencesMutation,
  type ApprovalOut,
  type PersonalChannelName,
  type StatusName,
} from "@agnostic/api";
import {
  STALE_TIME,
  formatCount,
  formatRelative,
  toDate,
  useDebouncedCallback,
  withQueryFn,
} from "@agnostic/core";
import {
  ApiHint,
  Button,
  Checkbox,
  Countdown,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  LoadingRows,
  PageActions,
  PageIntro,
  Pager,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  cn,
  entityKindLabel,
  formatCountdown,
  toast,
  type Column,
} from "@agnostic/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { RefreshCw, Search } from "lucide-react";
import { useState } from "react";

import { ApprovalDetail } from "./approval-detail";
import {
  APPROVAL_TYPES,
  PAGE_SIZE,
  SOURCE_KINDS,
  STATUSES,
  STATUS_LABELS,
  formatAge,
  listQuery,
  readSearch,
  refreshApprovals,
  sourceName,
  toSearch,
  userLabel,
  type ApprovalSearch,
  type ApprovalType,
} from "./approvals-api";
import { FilterMenu, type FilterOption } from "./filter-menu";
import { RoutingSheet } from "./routing-sheet";

const EVENT = "approval.created";

/** "Notify me in Slack": the person's channels for new approvals, with or without Slack. */
function SlackToggle() {
  const client = useQueryClient();
  const preferences = useQuery({ ...withQueryFn(notificationsMyPreferencesOptions()), retry: false });
  const update = useMutation({
    ...notificationsUpdateMyPreferencesMutation(),
    onSuccess: (data) => {
      client.setQueryData(notificationsMyPreferencesQueryKey(), data);
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  if (!preferences.isSuccess) return null;
  const data = preferences.data;
  const channels: PersonalChannelName[] = data.events.find((item) => item.event.name === EVENT)?.channels ?? [
    "in_app",
  ];
  const checked = channels.includes("slack");
  const toggle = (
    <div className="flex h-8 items-center rounded-button border border-border-subtle px-3">
      <Checkbox
        label={<span className="text-fg-secondary">Notify me in Slack</span>}
        checked={checked}
        disabled={update.isPending || (!data.slack_available && !checked)}
        onCheckedChange={(next) => {
          const others = channels.filter((channel) => channel !== "slack");
          const base: PersonalChannelName[] = others.length ? others : ["in_app"];
          update.mutate({ body: { events: { [EVENT]: next === true ? [...base, "slack"] : base } } });
        }}
      />
    </div>
  );
  if (data.slack_available || checked) return toggle;
  return (
    <Tooltip content="Slack isn't connected for direct messages; an org admin adds it in Settings › Notifications.">
      <span className="inline-flex rounded-button">{toggle}</span>
    </Tooltip>
  );
}

function lastColumn(status: StatusName): Column<ApprovalOut> {
  switch (status) {
    case "pending":
      return {
        id: "expires",
        header: "Expires",
        cell: (row) => {
          const date = toDate(row.expires_at);
          return date ? <Countdown target={date} /> : <span className="text-fg-muted">—</span>;
        },
      };
    case "approved":
    case "rejected":
      return {
        id: "resolved",
        header: "Resolved",
        cell: (row) => (
          <span className="flex flex-wrap gap-x-2">
            <span className={status === "rejected" ? "text-danger" : "text-fg"}>
              {row.resolved_by_name ?? row.resolved_by ?? "—"}
            </span>
            <span className="text-fg-muted">{formatRelative(row.resolved_at)}</span>
          </span>
        ),
      };
    case "expired":
      return {
        id: "expired",
        header: "Expired",
        cell: (row) => {
          const date = toDate(row.expires_at);
          return <span className="text-fg-secondary">{date ? formatCountdown(date) : "Expired"}</span>;
        },
      };
    case "cancelled":
      return {
        id: "cancelled",
        header: "Cancelled",
        cell: (row) => <span className="text-fg-secondary">{formatRelative(row.resolved_at)}</span>,
      };
  }
}

function unique(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort();
}

/** `/i/:instance/approvals?status=&tool=&type=&source=&user=&schedule=&q=&page=&approval=&intent=`. */
export function ApprovalsPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const client = useQueryClient();
  const instance = params.instance ?? "";
  const state = readSearch(search);
  const go = (next: Partial<ApprovalSearch>) => {
    void navigate({
      to: `/i/${encodeURIComponent(instance)}/approvals`,
      search: toSearch({ ...state, ...next }),
    });
  };
  /** A filter change starts over on page 1, with the new list's first row selected. */
  const filter = (next: Partial<ApprovalSearch>) => {
    go({ ...next, page: 1, approval: undefined, intent: undefined });
  };

  const [query, setQuery] = useState(state.q ?? "");
  const searchLater = useDebouncedCallback((value: string) => {
    filter({ q: value.trim() || undefined });
  }, 300);

  const counts = useQuery({
    ...withQueryFn(approvalsApprovalCountsOptions({ path: { instance } })),
    enabled: Boolean(instance),
    staleTime: STALE_TIME.list,
  });
  const list = useQuery({
    ...withQueryFn(approvalsListApprovalsOptions({ path: { instance }, query: listQuery(state) })),
    enabled: Boolean(instance),
    staleTime: STALE_TIME.list,
    placeholderData: (previous) => previous,
  });
  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // The first approval stays open beside the list until another is picked, so the aside is never empty. While a
  // new tab or filter loads, the previous list is still shown and nothing is selected from it.
  const activeId = state.approval ?? (list.isPlaceholderData ? undefined : rows[0]?.id);

  const sources: FilterOption[] = [
    ...SOURCE_KINDS.map((kind) => ({ value: kind, label: `Any ${entityKindLabel(kind).toLowerCase()}` })),
    ...unique(
      rows.map((row) => (row.source_kind && row.source_id ? `${row.source_kind}:${row.source_id}` : null)),
    ).map((value) => ({ value, label: value.replace(":", " · ") })),
  ];
  const users = unique(rows.map((row) => row.user_id)).map((value) => ({ value, label: value }));
  const schedules = unique(rows.map((row) => row.schedule_id)).map((value) => ({ value, label: value }));
  const hasFilters = Boolean(
    state.tool ?? state.type ?? state.source ?? state.user ?? state.schedule ?? state.q,
  );

  const columns: Column<ApprovalOut>[] = [
    {
      id: "tool",
      header: "Tool",
      cell: (row) => (
        <span className="flex min-w-0 items-baseline gap-2">
          <button
            type="button"
            aria-pressed={row.id === activeId}
            className="cursor-pointer truncate text-left font-mono text-[13px] text-fg hover:underline"
            onClick={(event) => {
              event.stopPropagation();
              go({ approval: row.id, intent: undefined });
            }}
          >
            {row.tool_name ?? row.id}
          </button>
          {row.type === "audit" && <span className="shrink-0 text-[12px] text-fg-muted">Audit</span>}
        </span>
      ),
    },
    {
      id: "source",
      header: "Source",
      cell: (row) => (
        <span className="block max-w-[220px] truncate font-mono text-fg-secondary">{sourceName(row)}</span>
      ),
    },
    {
      id: "user",
      header: "User",
      cell: (row) => (
        <span className="block max-w-[180px] truncate font-mono text-fg-secondary">{userLabel(row)}</span>
      ),
    },
    {
      id: "age",
      header: "Age",
      align: "right",
      cell: (row) => <span className="text-fg-secondary">{formatAge(row.created_at)}</span>,
    },
    lastColumn(state.status),
  ];

  const footerText =
    state.status === "pending"
      ? `${formatCount(total)} waiting${list.data?.oldest_pending_at ? ` · oldest ${formatAge(list.data.oldest_pending_at)}` : ""}`
      : `Showing ${formatCount(rows.length)} of ${formatCount(total)}`;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <PageActions>
        <SlackToggle />
        <RoutingSheet instance={instance} />
        <Button
          variant="icon"
          size="32"
          aria-label="Refresh"
          className="border border-border-subtle"
          onClick={() => {
            void refreshApprovals(client);
          }}
        >
          <RefreshCw aria-hidden className={cn(list.isFetching && "animate-spin")} />
        </Button>
      </PageActions>
      <section
        aria-label="Approval list"
        className="flex min-w-0 flex-col gap-4 p-6 lg:flex-[3_1_560px] lg:overflow-y-auto"
      >
        <PageIntro title="Approvals">
          Runs pause here when they call a tool marked <code className="font-mono">@approval</code>. Approving
          or rejecting needs <code className="font-mono">approvals:write</code>.
        </PageIntro>

        <Tabs
          value={state.status}
          onValueChange={(value) => {
            // Leaving `approval` out selects the new tab's first row once it loads.
            go({ status: value as StatusName, page: 1, approval: undefined, intent: undefined });
          }}
        >
          <TabsList panels={false} aria-label="Approval status">
            {STATUSES.map((status) => {
              const count = counts.data?.[status];
              return (
                <TabsTrigger
                  key={status}
                  value={status}
                  countTone={status === "pending" && count ? "warning" : "muted"}
                  {...(typeof count === "number" ? { count } : {})}
                >
                  {STATUS_LABELS[status]}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-[260px] min-w-[200px] flex-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-muted"
            />
            <Input
              type="search"
              aria-label="Search approvals"
              placeholder="Search tool, run or user"
              className="h-8 pl-8"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                searchLater(event.target.value);
              }}
            />
          </div>
          {state.tool && (
            <FilterMenu
              label="Tool"
              current={state.tool}
              options={[]}
              onSelect={(tool) => {
                filter({ tool });
              }}
            />
          )}
          <FilterMenu
            label="Type"
            current={state.type}
            options={APPROVAL_TYPES.map((type) => ({ value: type, label: type }))}
            onSelect={(type) => {
              filter({ type: type as ApprovalType | undefined });
            }}
          />
          <FilterMenu
            label="Source"
            current={state.source}
            options={sources}
            onSelect={(source) => {
              filter({ source });
            }}
          />
          <FilterMenu
            label="User"
            current={state.user}
            options={users}
            freeText={{ label: "User ID", placeholder: "Any user ID" }}
            onSelect={(user) => {
              filter({ user });
            }}
          />
          <FilterMenu
            label="Schedule"
            current={state.schedule}
            options={schedules}
            freeText={{ label: "Schedule ID", placeholder: "Any schedule ID" }}
            onSelect={(schedule) => {
              filter({ schedule });
            }}
          />
          {hasFilters && (
            <Button
              variant="ghost"
              size="30"
              onClick={() => {
                setQuery("");
                filter({
                  tool: undefined,
                  type: undefined,
                  source: undefined,
                  user: undefined,
                  schedule: undefined,
                  q: undefined,
                });
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {list.isError ? (
          <ErrorState {...describeError(list.error)} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <LoadingRows label="Loading approvals" />
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              hasFilters
                ? `No ${state.status} approvals match`
                : state.status === "pending"
                  ? "Nothing is waiting for a decision"
                  : `No ${state.status} approvals`
            }
          >
            {state.status === "pending"
              ? "Runs that call a tool marked @approval pause here until someone approves or rejects them."
              : "Resolved, rejected and expired requests stay here for the record."}
          </EmptyState>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <div className="min-w-[620px]">
              <DataTable
                label="Approvals"
                columns={columns}
                rows={rows}
                rowKey={(row) => row.id}
                selectedKey={activeId ?? ""}
                onRowClick={(row) => {
                  go({ approval: row.id, intent: undefined });
                }}
                footer={
                  <>
                    <span className="mr-auto flex flex-wrap gap-x-2">
                      <span>{footerText}</span>
                      {list.data.truncated && (
                        <span className="text-warning">Only the newest approvals were searched.</span>
                      )}
                    </span>
                    {pages > 1 && (
                      <Pager
                        summary={`Page ${String(state.page)} of ${String(pages)}`}
                        onPrevious={
                          state.page > 1
                            ? () => {
                                go({ page: state.page - 1, approval: undefined, intent: undefined });
                              }
                            : undefined
                        }
                        onNext={
                          state.page < pages
                            ? () => {
                                go({ page: state.page + 1, approval: undefined, intent: undefined });
                              }
                            : undefined
                        }
                      />
                    )}
                    <ApiHint
                      call={`GET /instances/${instance}/approvals?status=${state.status}`}
                      scope="approvals:read"
                    >
                      <code className="font-mono text-[12px]">GET /approvals?status={state.status}</code>
                    </ApiHint>
                  </>
                }
              />
            </div>
          </div>
        )}
      </section>
      {activeId && (
        <ApprovalDetail key={activeId} instance={instance} approvalId={activeId} intent={state.intent} />
      )}
    </div>
  );
}
