import {
  describeError,
  studioRefreshRegistry,
  studioRegistryEntryOptions,
  studioRegistryOptions,
  studioRegistryQueryKey,
  type RegistryEntryOut,
} from "@agnostic/api";
import { findInstance, useInstances, withQueryFn } from "@agnostic/core";
import {
  Badge,
  Button,
  DataTable,
  DetailAside,
  EmptyState,
  ErrorState,
  Input,
  KindLabel,
  LoadingRows,
  PageActions,
  PageIntro,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
  toEntityKind,
  toast,
  type Column,
} from "@agnostic/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronRight, FileCode2, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";

const LEVEL_TONE = { org: "success", team: "info", custom: "outline" } as const;

/** Where a tool comes from in the tool catalog (Organization, Team · Data, Custom), when it does. */
function CatalogBadge({ entry }: { entry: RegistryEntryOut }) {
  if (!entry.catalog) return null;
  return (
    <Badge tone={LEVEL_TONE[entry.catalog.level]} title={`Tool catalog · ${entry.catalog.display_name}`}>
      {entry.catalog.level_label}
    </Badge>
  );
}

const TYPES: readonly { type: string; label: string; one: string }[] = [
  { type: "tool", label: "Tools", one: "Tool" },
  { type: "model", label: "Models", one: "Model" },
  { type: "db", label: "Databases", one: "Database" },
  { type: "vector_db", label: "Vector DBs", one: "Vector DB" },
  { type: "schema", label: "Schemas", one: "Schema" },
  { type: "function", label: "Functions", one: "Function" },
  { type: "knowledge", label: "Knowledge", one: "Knowledge" },
  { type: "memory_manager", label: "Memory managers", one: "Memory manager" },
  { type: "session_summary_manager", label: "Summary managers", one: "Summary manager" },
  { type: "learning", label: "Learning", one: "Learning" },
  { type: "agent", label: "Agents", one: "Agent" },
  { type: "team", label: "Agent teams", one: "Agent team" },
  { type: "workflow", label: "Workflows", one: "Workflow" },
];

/** Type words without an entity colour of their own get one from the registry tokens. */
const TYPE_TEXT: Record<string, string> = {
  db: "text-[var(--syntax-key)]",
  vector_db: "text-[var(--syntax-key)]",
  schema: "text-[var(--reg-schema)]",
  knowledge: "text-[var(--reg-knowledge)]",
};

function TypeLabel({ type }: { type: string }) {
  if (toEntityKind(type)) return <KindLabel kind={type} className="text-[13px] font-normal" />;
  const label = TYPES.find((item) => item.type === type)?.one ?? type.replace(/_/g, " ");
  return <span className={cn("text-[13px]", TYPE_TEXT[type] ?? "text-fg-secondary")}>{label}</span>;
}

/** The dotted path an entry is defined at: its class path, or the leading path of its meta line for tools. */
function classPath(entry: RegistryEntryOut): string {
  const lead = entry.meta.split(" · ")[0] ?? "";
  if (/^[\w.]+\.[\w]+$/.test(lead)) return lead;
  return entry.details.find((item) => item.key === "class_path")?.value ?? entry.meta;
}

/** A chip only when the entry needs attention: it pauses for approval, or Studio can't build with it. */
function StatusChip({ entry }: { entry: RegistryEntryOut }) {
  if (entry.status === "discovered") {
    return (
      <Badge tone="warning" title="Not available in Studio">
        Discovered
      </Badge>
    );
  }
  if (entry.requires_approval) {
    return (
      <Badge tone="warning" title="Runs pause until someone with approvals:write resolves them">
        Needs approval
      </Badge>
    );
  }
  return null;
}

function EntryDetail({ instance, type, name }: { instance: string; type: string; name: string }) {
  const detail = useQuery(
    withQueryFn(studioRegistryEntryOptions({ path: { instance, entry_type: type, name } })),
  );
  if (detail.isPending) return <LoadingRows rows={5} label="Loading the entry" />;
  if (detail.isError) return <ErrorState {...describeError(detail.error)} />;
  const { entry, used_by: usedBy } = detail.data;
  const scoped = `/i/${encodeURIComponent(instance)}`;
  const unavailable = entry.availability.kind === "unavailable";
  const details = entry.details.filter((item) => item.key !== "class_path" && item.value !== entry.name);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-[16px] font-medium break-all">{entry.name}</h2>
          <CatalogBadge entry={entry} />
        </div>
        {entry.blurb && <p className="text-[13px] text-fg-secondary">{entry.blurb}</p>}
      </div>
      {(entry.requires_approval || unavailable) && (
        <div
          role="note"
          className="flex gap-2 rounded-button border border-warning/40 bg-warning/5 p-3 text-[13px]"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="flex flex-col gap-2">
            {entry.requires_approval && (
              <p>
                <span className="font-medium">Needs approval</span>
                {entry.approval_type ? ` (@approval, ${entry.approval_type})` : ""}. Runs pause in Approvals
                until someone holding approvals:write resolves them.
              </p>
            )}
            {unavailable && (
              <p>
                <span className="font-medium">{entry.availability.title}</span> {entry.availability.text}
              </p>
            )}
          </div>
        </div>
      )}
      {(details.length > 0 || entry.source) && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 font-mono text-[12px]">
          <dt className="text-fg-muted">class_path</dt>
          <dd className="break-all">{classPath(entry)}</dd>
          {details.map((item) => (
            <div key={item.key} className="contents">
              <dt className="text-fg-muted">{item.key}</dt>
              <dd className="break-all">{item.value}</dd>
            </div>
          ))}
          {entry.source && (
            <>
              <dt className="text-fg-muted">defined_in</dt>
              <dd className="break-all">
                {`${entry.source.file ?? entry.source.module ?? ""}${entry.source.line ? `:${String(entry.source.line)}` : ""}`}
              </dd>
            </>
          )}
        </dl>
      )}
      {entry.code && (
        <section aria-labelledby="entry-code" className="flex flex-col gap-2">
          <h3 id="entry-code" className="text-[14px] font-medium">
            {codeHeading(entry.code_label)}
          </h3>
          <pre className="max-h-64 overflow-auto rounded-button border border-border-subtle bg-inset p-3 font-mono text-[12px]">
            {entry.code}
          </pre>
        </section>
      )}
      <section aria-labelledby="used-by" className="flex flex-col gap-1">
        <h3 id="used-by" className="mb-1 text-[14px] font-medium">
          Used by
          <span className="sr-only">{` ${String(usedBy.length)}`}</span>
        </h3>
        {usedBy.length === 0 ? (
          <p className="text-[13px] text-fg-muted">Not used by any agent, agent team or workflow yet.</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {usedBy.map((item) => (
              <li key={item.component_id}>
                <Link
                  to={`${scoped}/studio/${item.component_kind}s/${encodeURIComponent(item.component_id)}`}
                  className="flex items-center gap-3 rounded-button p-2 text-[13px] hover:bg-[rgb(236_237_239/0.04)]"
                >
                  <span className="font-mono text-[12px]">{item.component_name}</span>
                  <KindLabel kind={item.component_kind} className="flex-1 font-normal" />
                  <span className="text-[12px] text-fg-muted">{item.versions_text || "Defined in code"}</span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!unavailable && (
        <p className="text-[12px] text-fg-muted">
          <span className="text-fg-secondary">{entry.availability.title}</span> {entry.availability.text}
        </p>
      )}
    </div>
  );
}

/** "parameters" → "Parameters", "json_schema" → "JSON schema". */
function codeHeading(label: string | null | undefined): string {
  if (!label) return "Definition";
  const words = label.replace(/_/g, " ").replace(/\bjson\b/i, "JSON");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `/i/:instance/studio/registry/:type?/:name?`: everything Studio can compose with, read-only. */
export function RegistryPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const instance = params.instance ?? "";
  const instances = useInstances();
  const found = findInstance(instances.data, instance);
  const [filter, setFilter] = useState("");
  const options = studioRegistryOptions({ path: { instance } });
  const catalog = useQuery(withQueryFn(options));
  const type = params.type ?? "tool";
  const scoped = `/i/${encodeURIComponent(instance)}/studio/registry`;
  const refresh = useMutation({
    mutationFn: async () => (await studioRefreshRegistry({ path: { instance }, throwOnError: true })).data,
    onSuccess: (data) => {
      queryClient.setQueryData(studioRegistryQueryKey({ path: { instance } }), data);
      void queryClient.invalidateQueries({ queryKey: [{ _id: "studioRegistryEntry" }] });
      toast.success("The registry and its used-by index are up to date.");
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const entries = catalog.data?.entries ?? [];
  const needle = filter.trim().toLowerCase();
  const shown = entries.filter(
    (entry: RegistryEntryOut) =>
      (type === "all" || entry.type === type) && (!needle || entry.name.toLowerCase().includes(needle)),
  );
  const counts = catalog.data?.counts ?? {};
  // The aside always shows an entry: the one in the URL, else the first one listed.
  const picked =
    params.name && params.type ? { type: params.type, name: params.name } : shown[0] && { ...shown[0] };
  const key = (entry: { type: string; name: string }) => `${entry.type}:${entry.name}`;
  const select = (next: RegistryEntryOut) => {
    void navigate({ to: `${scoped}/${next.type}/${encodeURIComponent(next.name)}` });
  };
  const columns: Column<RegistryEntryOut>[] = [
    {
      id: "name",
      header: "Name",
      cell: (entry) => (
        <button
          type="button"
          className="max-w-full cursor-pointer truncate text-left font-mono text-[13px] hover:underline"
          aria-current={picked && key(picked) === key(entry) ? "true" : undefined}
          onClick={(event) => {
            // The row selects on click as well; one navigation is enough.
            event.stopPropagation();
            select(entry);
          }}
        >
          {entry.name}
        </button>
      ),
    },
    {
      id: "type",
      header: "Type",
      className: "whitespace-nowrap",
      cell: (entry) => <TypeLabel type={entry.type} />,
    },
    {
      id: "class",
      header: "Class path",
      className: "max-w-[320px]",
      cell: (entry) => (
        <span className="block truncate font-mono text-[12px] text-fg-secondary" title={entry.meta}>
          {classPath(entry)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      className: "whitespace-nowrap",
      cell: (entry) => <StatusChip entry={entry} />,
    },
    {
      id: "used",
      header: "Used by",
      align: "right",
      cell: (entry) => <span className="text-fg-secondary">{entry.used_by_count}</span>,
    },
  ];
  return (
    <div className="flex flex-1 flex-wrap items-stretch">
      <PageActions>
        <Button
          variant="outline"
          size="32"
          aria-label="Refresh registry"
          title="Re-read the registry and its used-by index"
          className="w-8 px-0"
          disabled={refresh.isPending}
          onClick={() => {
            refresh.mutate();
          }}
        >
          <RefreshCw aria-hidden className={cn(refresh.isPending && "animate-spin")} />
        </Button>
        {/* registry.py lives in the code source; its page shows the file's mapping and changes. */}
        <Button asChild variant="primary" size="32">
          <Link to={`/i/${encodeURIComponent(instance)}/studio/sources`}>
            <FileCode2 aria-hidden />
            Open registry.py
          </Link>
        </Button>
      </PageActions>
      <div className="flex min-w-0 flex-[3_1_560px] flex-col gap-4 p-6">
        <PageIntro title="Registry">
          {`Everything Studio can compose with on ${found?.display_name ?? instance}. Entries are defined in registry.py, so they're read-only here; each one shows where it's used.`}
        </PageIntro>
        <Tabs
          value={type}
          onValueChange={(next) => {
            void navigate({ to: next === "tool" ? scoped : `${scoped}/${next}` });
          }}
        >
          <TabsList variant="pill" panels={false} aria-label="Entry types" className="overflow-x-auto">
            <TabsTrigger value="all" count={catalog.data?.total ?? 0} className="whitespace-nowrap">
              All
            </TabsTrigger>
            {TYPES.filter((item) => (counts[item.type] ?? 0) > 0 || item.type === "tool").map((item) => (
              <TabsTrigger
                key={item.type}
                value={item.type}
                count={counts[item.type] ?? 0}
                className="whitespace-nowrap"
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            aria-label="Filter by name"
            placeholder="Filter by name"
            className="h-8 w-full max-w-[320px]"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
            }}
          />
          <span className="text-[13px] text-fg-muted">{`${String(shown.length)} of ${String(catalog.data?.total ?? 0)} entries`}</span>
        </div>
        {catalog.data && !catalog.data.bridge && (
          <p className="text-[12px] text-fg-muted">
            Without agnostic-bridge, tools discovered on components defined in code show as registered.
          </p>
        )}
        <div className="max-h-[700px] overflow-auto rounded-card">
          <DataTable
            label="Registry entries"
            columns={columns}
            rows={shown}
            rowKey={key}
            selectedKey={picked ? key(picked) : undefined}
            onRowClick={select}
            empty={catalog.isSuccess ? <EmptyState title="No entries match" /> : undefined}
          />
          {catalog.isPending && (
            <div className="p-3">
              <LoadingRows rows={6} label="Loading the registry" />
            </div>
          )}
          {catalog.isError && (
            <div className="p-3">
              <ErrorState
                {...describeError(catalog.error)}
                onRetry={() => {
                  void catalog.refetch();
                }}
              />
            </div>
          )}
        </div>
      </div>
      <DetailAside label="Entry details" className="lg:max-w-[400px] lg:flex-[1_1_320px]">
        {picked ? (
          <EntryDetail instance={instance} type={picked.type} name={picked.name} />
        ) : (
          <EmptyState title="Nothing to show">
            Entries show up here once the registry lists something of this type.
          </EmptyState>
        )}
      </DetailAside>
    </div>
  );
}
