import {
  contextKnowledgeBasesOptions,
  contextKnowledgeContentOptions,
  describeError,
  type KnowledgeBaseOut,
} from "@agnostic/api";
import { formatBytes, formatCount, formatRelative } from "@agnostic/core";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  InfoTip,
  Input,
  LoadingRows,
  NativeSelect,
  PageActions,
  PageIntro,
  Pager,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type Column,
} from "@agnostic/ui";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { AddContent } from "./add-content";
import { ContentDetail } from "./content-detail";
import { useKnowledgeSettings, useProcessingStatus, useRetrieval, type ContentRow } from "./knowledge-api";

type Filters = {
  kb?: string | undefined;
  status?: string | undefined;
  type?: string | undefined;
  q?: string | undefined;
  page: number;
  content?: string | undefined;
};
const PAGE_SIZE = 20;
/** Completed is the normal state, so it stays plain text; anything that needs a look gets a chip. */
const STATUS_TONE: Record<string, { tone?: "success" | "warning" | "danger"; label: string }> = {
  completed: { label: "Completed" },
  processing: { tone: "success", label: "Processing" },
  partial: { tone: "warning", label: "Partial" },
  failed: { tone: "danger", label: "Failed" },
};

function StatusLabel({ status }: { status: string | null | undefined }) {
  const tone = STATUS_TONE[status ?? "completed"] ?? { label: status ?? "Completed" };
  return tone.tone ? (
    <Badge tone={tone.tone}>{tone.label}</Badge>
  ) : (
    <span className="text-fg">{tone.label}</span>
  );
}

/** Cosine similarity from the vector store, or the reranker's score when the store gives none. */
export function chunkScore(item: {
  reranking_score?: number | null;
  meta_data?: Record<string, unknown> | null;
}): number | undefined {
  const similarity = item.meta_data?.similarity_score;
  if (typeof similarity === "number" && Number.isFinite(similarity)) return similarity;
  return item.reranking_score ?? undefined;
}

function readFilters(search: Record<string, unknown>): Filters {
  const text = (key: string) => (typeof search[key] === "string" && search[key] ? search[key] : undefined);
  const page = typeof search.page === "number" ? search.page : Number(text("page") ?? 1);
  return {
    kb: text("kb"),
    status: text("status"),
    type: text("type"),
    q: text("q"),
    content: text("content"),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

function size(row: ContentRow): string {
  const bytes = Number(row.size);
  return row.size && Number.isFinite(bytes) ? formatBytes(bytes) : (row.size ?? "—");
}

function metadataChips(metadata: Record<string, unknown> | null | undefined) {
  return Object.entries(metadata ?? {})
    .filter(([key]) => !key.startsWith("_"))
    .slice(0, 3)
    .map(([key, value]) => (
      <span
        key={key}
        className="rounded-badge border border-border px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap text-fg-secondary"
      >
        {key}: {typeof value === "string" ? value : JSON.stringify(value)}
      </span>
    ));
}

function columns(): Column<ContentRow>[] {
  return [
    {
      id: "name",
      header: "Name",
      cell: (row) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-mono text-[13px] text-fg">{row.name ?? row.id}</span>
          {row.description && <span className="truncate text-[12px] text-fg-muted">{row.description}</span>}
        </div>
      ),
    },
    { id: "type", header: "Type", cell: (row) => row.kind ?? row.type ?? "—" },
    { id: "size", header: "Size", align: "right", className: "whitespace-nowrap", cell: size },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <div className="flex flex-col items-start gap-0.5">
          <StatusLabel status={row.status} />
          {row.status_message && <span className="text-[12px] text-fg-muted">{row.status_message}</span>}
        </div>
      ),
    },
    {
      id: "metadata",
      header: "Metadata",
      cell: (row) => <div className="flex flex-wrap gap-1">{metadataChips(row.metadata)}</div>,
    },
    {
      id: "updated",
      header: "Updated",
      className: "whitespace-nowrap",
      cell: (row) => (
        <span className="text-fg-muted">{formatRelative(row.updated_at ?? row.created_at)}</span>
      ),
    },
  ];
}

/** `/i/:instance/knowledge?kb=&status=&type=&q=&page=&content=`. */
export function KnowledgePage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instance = params.instance ?? "";
  const filters = readFilters(search);
  const go = (next: Partial<Filters>) => {
    const merged = { ...filters, ...next };
    void navigate({
      to: `/i/${encodeURIComponent(instance)}/knowledge`,
      search: Object.fromEntries(
        Object.entries(merged).filter(([key, value]) => value && !(key === "page" && value === 1)),
      ),
    });
  };

  const basesOptions = contextKnowledgeBasesOptions({ path: { instance } });
  const bases = useQuery({
    ...basesOptions,
    queryFn: instance ? (basesOptions.queryFn ?? skipToken) : skipToken,
  });
  const list = bases.data?.bases ?? [];
  const base = list.find((item) => item.id === filters.kb) ?? list[0];

  if (bases.error) {
    return (
      <div className="px-8 pt-6">
        <ErrorState {...describeError(bases.error)} onRetry={() => void bases.refetch()} />
      </div>
    );
  }
  if (bases.isPending) {
    return (
      <div className="px-8 pt-6">
        <LoadingRows label="Loading knowledge bases" />
      </div>
    );
  }
  if (!base) {
    return (
      <div className="px-8 pt-6">
        <EmptyState title="No knowledge bases on this instance">
          Give an agent <code className="font-mono">knowledge=Knowledge(…)</code> and AgentOS lists it here.
        </EmptyState>
      </div>
    );
  }
  return (
    <KnowledgeBaseView
      key={base.id}
      instance={instance}
      base={base}
      bases={list}
      canCrawl={bases.data.crawl ?? false}
      filters={filters}
      go={go}
    />
  );
}

function KnowledgeBaseView({
  instance,
  base,
  bases,
  canCrawl,
  filters,
  go,
}: {
  instance: string;
  base: KnowledgeBaseOut;
  bases: KnowledgeBaseOut[];
  canCrawl: boolean;
  filters: Filters;
  go: (next: Partial<Filters>) => void;
}) {
  const [text, setText] = useState(filters.q ?? "");
  const deferred = useDeferredValue(text.trim());
  const contentOptions = contextKnowledgeContentOptions({
    path: { instance },
    query: {
      knowledge_id: base.id,
      status: filters.status ?? null,
      type: filters.type ?? null,
      search: deferred || null,
      page: filters.page,
      limit: PAGE_SIZE,
    },
  });
  const content = useQuery({
    ...contentOptions,
    queryFn: contentOptions.queryFn ?? skipToken,
    placeholderData: (previous) => previous,
  });
  const settings = useKnowledgeSettings(instance, base.id);
  const rows = (content.data?.data ?? []) as ContentRow[];
  const live = useProcessingStatus(instance, base.id, rows);
  const shown = rows.map((row) => {
    const status = live.get(row.id);
    return status
      ? { ...row, status: status.status, status_message: status.status_message ?? row.status_message ?? null }
      : row;
  });
  const counts = content.data?.counts;
  const totalPages = content.data ? Math.max(1, Math.ceil(content.data.matching / PAGE_SIZE)) : 1;
  const selected = shown.find((row) => row.id === filters.content);
  const searchTypes = [...new Set(base.vector_dbs.flatMap((db) => db.search_types))];

  return (
    <div className="flex h-full min-h-0 flex-wrap">
      <section className="flex min-w-0 flex-[3_1_560px] flex-col gap-5 overflow-y-auto p-6">
        <PageActions>
          <label htmlFor="knowledge-base" className="text-[13px] text-fg-muted">
            Knowledge base
          </label>
          {/* Always shown, so the base being read is named even when the instance has only one. */}
          <NativeSelect
            id="knowledge-base"
            className="w-52 font-mono"
            value={base.id}
            disabled={bases.length < 2}
            onChange={(event) => {
              go({
                kb: event.target.value,
                page: 1,
                content: undefined,
                status: undefined,
                type: undefined,
                q: undefined,
              });
            }}
          >
            {bases.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({formatCount(item.entries)})
              </option>
            ))}
          </NativeSelect>
        </PageActions>

        <PageIntro
          title={<span className="font-mono">{base.name}</span>}
          infoLabel={`About ${base.name}`}
          info={
            <span className="flex flex-col gap-1">
              {base.description && <span>{base.description}</span>}
              <span>
                {formatCount(base.entries)} content entries
                {base.vector_dbs.length > 0 &&
                  ` · ${base.vector_dbs.map((db) => db.name ?? db.id).join(", ")}`}
              </span>
              <span className="font-mono text-[12px]">
                {base.db_id}.{base.table}
              </span>
            </span>
          }
          meta={
            <span className="flex flex-wrap items-baseline gap-x-1">
              <span>Used by</span>
              {base.used_by === null ? (
                <span className="text-fg-muted">agents you can&apos;t see (needs agents:read)</span>
              ) : base.used_by.length === 0 ? (
                <span className="text-fg-muted">no agent yet</span>
              ) : (
                base.used_by.map((reader, index, all) => (
                  <span key={`${reader.kind}:${reader.id}`}>
                    <Link
                      to={`/i/${encodeURIComponent(instance)}/sessions`}
                      search={{ component: reader.id }}
                      title={`Sessions of ${reader.name}`}
                      className="font-mono text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                    >
                      {reader.id}
                    </Link>
                    {index < all.length - 1 ? "," : ""}
                  </span>
                ))
              )}
            </span>
          }
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-[320px]">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 size-4 text-fg-muted"
              aria-hidden
            />
            <Input
              aria-label="Search content by name or metadata"
              placeholder="Search content by name or metadata"
              className="h-8 pl-8"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
              onBlur={() => {
                if ((filters.q ?? "") !== text.trim()) go({ q: text.trim() || undefined, page: 1 });
              }}
            />
          </div>
          <Select
            value={filters.status ?? "any"}
            onValueChange={(value) => {
              go({ status: value === "any" ? undefined : value, page: 1 });
            }}
          >
            <SelectTrigger aria-label="Status" className="h-8 w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Status: Any</SelectItem>
              {Object.entries(STATUS_TONE).map(([value, tone]) => (
                <SelectItem key={value} value={value}>
                  Status: {tone.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filters.type ?? "any"}
            onValueChange={(value) => {
              go({ type: value === "any" ? undefined : value, page: 1 });
            }}
          >
            <SelectTrigger aria-label="Type" className="h-8 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Type: Any</SelectItem>
              {Object.keys(counts?.by_kind ?? {}).map((kind) => (
                <SelectItem key={kind} value={kind}>
                  Type: {kind}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="ml-auto flex gap-3 text-[12.5px]">
            {(counts?.by_status.failed ?? 0) > 0 && (
              <button
                type="button"
                className="cursor-pointer text-danger hover:underline"
                onClick={() => {
                  go({ status: "failed", page: 1 });
                }}
              >
                {formatCount(counts?.by_status.failed)} failed
              </button>
            )}
            {(counts?.by_status.processing ?? 0) > 0 && (
              <button
                type="button"
                className="cursor-pointer text-accent hover:underline"
                onClick={() => {
                  go({ status: "processing", page: 1 });
                }}
              >
                {formatCount(counts?.by_status.processing)} processing
              </button>
            )}
          </span>
        </div>

        {content.error ? (
          <ErrorState {...describeError(content.error)} onRetry={() => void content.refetch()} />
        ) : content.isPending ? (
          <LoadingRows label="Loading content" />
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <DataTable
                label="Content"
                columns={columns()}
                rows={shown}
                rowKey={(row) => row.id}
                selectedKey={filters.content}
                onRowClick={(row) => {
                  go({ content: row.id });
                }}
                empty={
                  <EmptyState
                    title={
                      filters.status || filters.type || deferred ? "No content matches" : "No content yet"
                    }
                  >
                    Add files, pages, text or a remote source on the right.
                  </EmptyState>
                }
                footer={
                  <Pager
                    summary={`${formatCount(shown.length)} of ${formatCount(content.data.matching)} entries${
                      content.data.partial ? ` (newest ${formatCount(content.data.scanned)} searched)` : ""
                    }`}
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
            </div>
          </div>
        )}

        <TestRetrieval instance={instance} kb={base.id} searchTypes={searchTypes} />
      </section>

      <AddContent instance={instance} base={base} settings={settings.data} canCrawl={canCrawl} />

      {selected && (
        <ContentDetail
          instance={instance}
          kb={base.id}
          row={selected}
          onClose={() => {
            go({ content: undefined });
          }}
        />
      )}
    </div>
  );
}

function TestRetrieval({
  instance,
  kb,
  searchTypes,
}: {
  instance: string;
  kb: string;
  searchTypes: string[];
}) {
  const retrieval = useRetrieval(instance, kb);
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [filterDraft, setFilterDraft] = useState("");
  const [topK, setTopK] = useState("5");
  const [searchType, setSearchType] = useState(
    searchTypes.includes("hybrid") ? "hybrid" : (searchTypes[0] ?? "vector"),
  );
  const result = retrieval.data;
  const reranked = result?.results.some(
    (item) => item.reranking_score !== null && item.reranking_score !== undefined,
  );

  return (
    <section aria-labelledby="test-retrieval" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 id="test-retrieval" className="text-[16px] font-medium">
          Test retrieval
        </h2>
        <InfoTip label="About test retrieval">
          Runs the same search agents use (<code className="font-mono">POST /knowledge/search</code>). Each
          chunk shows its similarity to the query, 0 to 1; the reranker&apos;s score is shown when the vector
          store gives none.
        </InfoTip>
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) retrieval.mutate({ text: text.trim(), filters, topK: Number(topK), searchType });
        }}
      >
        <Input
          aria-label="Query"
          placeholder="What would a user ask?"
          className="h-8 min-w-60 flex-1"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        {Object.entries(filters).map(([key, value]) => (
          <span
            key={key}
            className="inline-flex h-7 items-center gap-1 rounded-control border border-border px-2 font-mono text-[11.5px]"
          >
            {key} = {value}
            <button
              type="button"
              aria-label="Remove filter"
              className="cursor-pointer text-fg-muted hover:text-fg"
              onClick={() => {
                setFilters(Object.fromEntries(Object.entries(filters).filter(([name]) => name !== key)));
              }}
            >
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <Input
          aria-label="Add a metadata filter (key=value)"
          placeholder="key=value"
          mono
          className="h-8 w-32"
          value={filterDraft}
          onChange={(event) => {
            setFilterDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const [key, ...rest] = filterDraft.split("=");
            if (key?.trim() && rest.length > 0) {
              setFilters({ ...filters, [key.trim()]: rest.join("=").trim() });
              setFilterDraft("");
            }
          }}
        />
        <Select value={topK} onValueChange={setTopK}>
          <SelectTrigger aria-label="Top" className="h-8 w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {["3", "5", "10"].map((value) => (
              <SelectItem key={value} value={value}>
                Top {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {searchTypes.length > 1 && (
          <Select value={searchType} onValueChange={setSearchType}>
            <SelectTrigger aria-label="Search type" className="h-8 w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {searchTypes.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button type="submit" variant="secondary" size="32" disabled={!text.trim() || retrieval.isPending}>
          {retrieval.isPending ? "Searching…" : "Search"}
        </Button>
      </form>
      {retrieval.error && <ErrorState title="The search failed" {...describeError(retrieval.error)} />}
      {result && (
        <>
          {result.results.length === 0 ? (
            <p className="text-[12.5px] text-fg-muted">
              No chunks match. Try fewer filters or a broader question.
            </p>
          ) : (
            <ol aria-label="Top chunks" className="flex flex-col divide-y divide-border-subtle">
              {result.results.map((item, index) => {
                const score = chunkScore(item);
                return (
                  <li key={item.id ?? index} className="flex gap-4 py-3">
                    <div className="flex w-12 shrink-0 flex-col gap-1">
                      <span
                        className="font-mono text-[13px] font-medium"
                        title={
                          score === undefined ? "The search returned no score" : "Similarity to the query"
                        }
                      >
                        {score === undefined ? "—" : score.toFixed(2)}
                      </span>
                      {score !== undefined && (
                        <span className="h-1 w-10 rounded-full bg-surface-hover">
                          <span
                            className="block h-1 rounded-full bg-accent"
                            style={{ width: `${String(Math.max(0, Math.min(1, score)) * 100)}%` }}
                          />
                        </span>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="text-[13px] text-fg">{item.content}</p>
                      <span className="font-mono text-[11.5px] text-fg-muted">
                        #{index + 1} · {item.name ?? item.content_origin ?? item.content_id ?? "—"}
                        {typeof item.meta_data?.chunk === "number"
                          ? ` · chunk ${String(item.meta_data.chunk)}`
                          : ""}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <p className="text-[12px] text-fg-muted">
            {result.results.length} results in {Math.round(result.latencyMs)} ms · {result.searchType} search
            · reranking {reranked ? "on" : "off"}
          </p>
        </>
      )}
    </section>
  );
}
