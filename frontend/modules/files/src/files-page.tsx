import { contextFileProvenanceOptions, describeError } from "@agnostic/api";
import {
  findInstance,
  formatBytes,
  formatCount,
  formatRelative,
  formatWhen,
  useInstances,
} from "@agnostic/core";
import {
  Badge,
  Button,
  Callout,
  DataTable,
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
  JsonView,
  KeyValueList,
  LoadingRows,
  MarkdownView,
  NativeSelect,
  PageActions,
  PageIntro,
  SegmentedControl,
  Skeleton,
  cn,
  toast,
  type Column,
} from "@agnostic/ui";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight, Download, FolderPlus, Search, Upload } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";

import {
  accessSentence,
  baseName,
  extension,
  joinPath,
  parseCsv,
  useContent,
  useEntries,
  useFileWrites,
  useNamespaces,
  useSearchFiles,
  useWriteSupport,
  visible,
  type Entry,
  type Namespace,
} from "./files-api";

type Filters = {
  ns?: string | undefined;
  dir: string;
  file?: string | undefined;
  owner?: string | undefined;
};

function readFilters(search: Record<string, unknown>): Filters {
  const text = (key: string) => (typeof search[key] === "string" && search[key] ? search[key] : undefined);
  return { ns: text("ns"), dir: text("dir") ?? "", file: text("file"), owner: text("owner") };
}

/** `/i/:instance/files?ns=&dir=&file=&owner=`. */
export function FilesPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instance = params.instance ?? "";
  const filters = readFilters(search);
  const go = (next: Partial<Filters>) => {
    const merged = { ...filters, ...next };
    void navigate({
      to: `/i/${encodeURIComponent(instance)}/files`,
      search: Object.fromEntries(Object.entries(merged).filter(([, value]) => value)),
    });
  };

  const namespaces = useNamespaces(instance);
  const list = namespaces.data ?? [];
  const namespace = list.find((item) => item.namespace === filters.ns) ?? list[0];

  if (namespaces.error)
    return (
      <div className="px-8 pt-6">
        <ErrorState {...describeError(namespaces.error)} onRetry={() => void namespaces.refetch()} />
      </div>
    );
  if (namespaces.isPending)
    return (
      <div className="px-8 pt-6">
        <LoadingRows label="Loading file systems" />
      </div>
    );
  if (!namespace)
    return (
      <div className="px-8 pt-6">
        <EmptyState title="No agent file system on this instance">
          Give an agent a <code className="font-mono">FileSystem</code> (or the workspace tools) and its
          namespace shows up here.
        </EmptyState>
      </div>
    );
  return (
    <Workspace
      key={namespace.namespace}
      instance={instance}
      namespace={namespace}
      namespaces={list}
      filters={filters}
      go={go}
    />
  );
}

function Workspace({
  instance,
  namespace,
  namespaces,
  filters,
  go,
}: {
  instance: string;
  namespace: Namespace;
  namespaces: Namespace[];
  filters: Filters;
  go: (next: Partial<Filters>) => void;
}) {
  const instances = useInstances();
  const info = findInstance(instances.data, instance);
  const ns = namespace.namespace;
  const root = useEntries(instance, ns, "");
  const listing = useEntries(instance, ns, filters.dir);
  const [text, setText] = useState("");
  const deferred = useDeferredValue(text.trim());
  const found = useSearchFiles(instance, ns, filters.dir, deferred);
  const usage = root.data?.usage;

  const entries: Entry[] = (
    deferred
      ? (found.data?.entries ?? []).map((item) => ({
          path: item.path,
          type: "file" as const,
          size_bytes: item.size_bytes,
          user_id: item.user_id ?? null,
        }))
      : (listing.data?.entries ?? [])
  ).filter(visible);
  const files = entries.filter((entry) => entry.type === "file");
  const folders = entries.filter((entry) => entry.type === "directory");
  // The first file opens by default, so the preview beside the list is never empty.
  const selected =
    files.find((entry) => entry.path === filters.file && (entry.user_id ?? undefined) === filters.owner) ??
    (filters.file ? { path: filters.file, type: "file" as const, user_id: filters.owner ?? null } : files[0]);
  const { writers, readers } = accessSentence(namespace);
  const parts = filters.dir.split("/").filter(Boolean);
  const folderName = parts.at(-1) ?? ns;

  const columns: Column<Entry>[] = [
    {
      id: "name",
      header: "Name",
      cell: (entry) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[13px] text-fg">
            {baseName(entry.path)}
            {entry.type === "directory" ? "/" : ""}
          </span>
          {entry.type === "file" && <PartialChip instance={instance} namespace={ns} path={entry.path} />}
        </span>
      ),
    },
    {
      id: "modified",
      header: "Modified",
      className: "whitespace-nowrap",
      cell: (entry) => <span className="text-fg-muted">{formatWhen(entry.updated_at)}</span>,
    },
    {
      id: "size",
      header: "Size",
      align: "right",
      className: "whitespace-nowrap",
      cell: (entry) =>
        entry.size_bytes === null || entry.size_bytes === undefined ? "—" : formatBytes(entry.size_bytes),
    },
    ...(namespace.user_isolation
      ? [
          {
            id: "owner",
            header: "Owner",
            cell: (entry: Entry) => (
              <span className="font-mono text-[12px] text-fg-muted">{entry.user_id ?? "shared"}</span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageActions side="start">
        {namespaces.length > 1 && (
          <NativeSelect
            aria-label="File system"
            className="w-48 font-mono"
            value={ns}
            onChange={(event) => {
              go({ ns: event.target.value, dir: "", file: undefined, owner: undefined });
            }}
          >
            {namespaces.map((item) => (
              <option key={item.namespace} value={item.namespace}>
                {item.namespace}
              </option>
            ))}
          </NativeSelect>
        )}
        {usage && (
          <span
            className="text-[13px] whitespace-nowrap text-fg-muted"
            title={`${formatCount(usage.file_count)} files`}
          >
            {formatBytes(usage.total_bytes)} of {formatBytes(usage.bytes_limit)} used
          </span>
        )}
      </PageActions>
      <WriteActions instance={instance} namespace={ns} directory={filters.dir} />

      <div className="flex min-h-0 flex-1 flex-wrap">
        <nav
          aria-label="Folders"
          className="flex min-w-0 flex-[1_1_210px] flex-col gap-0.5 overflow-y-auto border-r border-border-subtle px-3 py-6 lg:max-w-[250px]"
        >
          <TreeNode
            instance={instance}
            namespace={ns}
            path=""
            label={ns}
            depth={0}
            current={filters.dir}
            onOpen={(dir) => {
              go({ dir, file: undefined, owner: undefined });
            }}
          />
        </nav>

        <section className="flex min-w-0 flex-[2_1_420px] flex-col gap-4 overflow-y-auto p-6">
          <PageIntro
            title={<span className="font-mono">{folderName}</span>}
            infoLabel="Who can use this folder"
            info={
              <>
                {writers.length > 0
                  ? `${writers.join(", ")} write${writers.length === 1 ? "s" : ""} here`
                  : "No agent writes here"}
                {readers.length > 0 ? `; ${readers.join(", ")} can only read` : ""}.{" "}
                {namespace.user_isolation ? "Each user's files are kept apart. " : ""}
                Anyone with <code className="font-mono">filesystem:read</code> on{" "}
                {info?.display_name ?? instance} can browse and download;{" "}
                <code className="font-mono">filesystem:write</code> also lets you upload files and create
                folders.
              </>
            }
            meta={
              parts.length > 0 ? (
                <nav
                  aria-label="Folder path"
                  className="flex flex-wrap items-center gap-1 font-mono text-[12px]"
                >
                  {["", ...parts].slice(0, -1).map((part, index) => {
                    const target = parts.slice(0, index).join("/");
                    return (
                      <span key={target || "root"} className="flex items-center gap-1">
                        <button
                          type="button"
                          className="cursor-pointer text-fg-secondary hover:text-fg"
                          onClick={() => {
                            go({ dir: target, file: undefined, owner: undefined });
                          }}
                        >
                          {part || ns}
                        </button>
                        <span className="text-fg-faint">/</span>
                      </span>
                    );
                  })}
                  <span aria-current="page" className="text-fg-muted">
                    {folderName}
                  </span>
                </nav>
              ) : (
                <span className="text-fg-muted">
                  {namespace.backend_type}
                  {namespace.table_name ? ` · ${namespace.table_name}` : ""}
                </span>
              )
            }
          />

          <div className="relative w-full max-w-[320px]">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 size-4 text-fg-muted"
              aria-hidden
            />
            <Input
              aria-label="Search file contents"
              type="search"
              placeholder="Search file contents"
              className="h-8 pl-8"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </div>

          {(deferred ? found.error : listing.error) ? (
            <ErrorState {...describeError(deferred ? found.error : listing.error)} />
          ) : (deferred ? found.isPending : listing.isPending) ? (
            <LoadingRows rows={6} label="Loading files" />
          ) : (
            <div className="overflow-x-auto">
              <div className="min-w-[480px]">
                <DataTable
                  label="Files"
                  bordered={false}
                  columns={columns}
                  rows={deferred ? files : [...folders, ...files]}
                  rowKey={(entry) => `${entry.type}:${entry.path}:${entry.user_id ?? ""}`}
                  selectedKey={selected ? `file:${selected.path}:${selected.user_id ?? ""}` : undefined}
                  onRowClick={(entry) => {
                    if (entry.type === "directory")
                      go({ dir: entry.path, file: undefined, owner: undefined });
                    else go({ file: entry.path, owner: entry.user_id ?? undefined });
                  }}
                  empty={
                    <EmptyState title={deferred ? "No file contains that text" : "This folder is empty"} />
                  }
                />
              </div>
              <p className="pt-2 text-[12px] text-fg-muted">
                {formatCount(files.length)} {files.length === 1 ? "file" : "files"}
                {folders.length > 0 && !deferred ? ` · ${formatCount(folders.length)} folders` : ""}
              </p>
            </div>
          )}
        </section>

        {selected && (
          <Preview
            key={`${selected.path}:${selected.user_id ?? ""}`}
            instance={instance}
            namespace={ns}
            entry={selected}
          />
        )}
      </div>
    </div>
  );
}

/** "Partial" on a file row once its provenance (loaded by the preview) says the writing run failed. */
function PartialChip({ instance, namespace, path }: { instance: string; namespace: string; path: string }) {
  const options = contextFileProvenanceOptions({ path: { instance }, query: { path, namespace } });
  // Reads the cache only: one provenance request per row would scan traces for every file in the folder.
  const provenance = useQuery({
    queryKey: options.queryKey,
    queryFn: options.queryFn ?? skipToken,
    enabled: false,
  });
  if (!provenance.data?.partial) return null;
  return (
    <Badge tone="warning" title="The run that wrote this file ended in an error, so it may stop part-way">
      Partial
    </Badge>
  );
}

/** "New folder" and "Upload files" in the top bar, when the instance and your role allow writing. */
function WriteActions({
  instance,
  namespace,
  directory,
}: {
  instance: string;
  namespace: string;
  directory: string;
}) {
  const support = useWriteSupport(instance);
  const { upload, createFolder } = useFileWrites(instance);
  const input = useRef<HTMLInputElement>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  if (!support.data) return null;
  const { writable, reason, max_upload_bytes: maxBytes, max_upload_files: maxFiles } = support.data;
  const where = directory || namespace;

  const send = (picked: File[]) => {
    if (picked.length === 0) return;
    if (picked.length > maxFiles) {
      toast.error(`Upload at most ${String(maxFiles)} files at a time.`);
      return;
    }
    const tooLarge = picked.filter((file) => file.size > maxBytes);
    if (tooLarge.length > 0) {
      toast.error(
        `${tooLarge.map((file) => file.name).join(", ")} is over the ${formatBytes(maxBytes)} limit.`,
      );
      return;
    }
    upload.mutate(
      { path: { instance }, body: { namespace, directory, files: picked } },
      {
        onSuccess: (result) => {
          const written = result.files.filter((file) => file.written);
          const failed = result.files.filter((file) => file.error);
          if (written.length > 0)
            toast.success(
              `Uploaded ${String(written.length)} ${written.length === 1 ? "file" : "files"} to ${where}`,
            );
          for (const file of failed) toast.error(`${file.name}: ${file.error ?? "not uploaded"}`);
        },
        onError: (error) => toast.error(`Couldn't upload: ${describeError(error).reason}`),
      },
    );
  };

  const create = () => {
    const path = joinPath(directory, name);
    createFolder.mutate(
      { path: { instance }, body: { namespace, path } },
      {
        onSuccess: () => {
          toast.success(`Created ${path}`);
          setNaming(false);
          setName("");
        },
        onError: (error) => toast.error(describeError(error).reason),
      },
    );
  };

  return (
    <PageActions>
      <Button
        variant="outline"
        size="32"
        disabled={!writable}
        title={writable ? undefined : (reason ?? undefined)}
        onClick={() => {
          setNaming(true);
        }}
      >
        <FolderPlus aria-hidden />
        New folder
      </Button>
      <Button
        variant="primary"
        size="32"
        disabled={!writable || upload.isPending}
        title={writable ? `Text files up to ${formatBytes(maxBytes)}` : (reason ?? undefined)}
        onClick={() => input.current?.click()}
      >
        <Upload aria-hidden />
        {upload.isPending ? "Uploading…" : "Upload files"}
      </Button>
      {!writable && reason && <span className="sr-only">{reason}</span>}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Files to upload"
        onChange={(event) => {
          send(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent>
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) create();
            }}
          >
            <DialogHeader>
              <DialogTitle>New folder</DialogTitle>
              <DialogDescription>
                Created in <code className="font-mono">{where}</code>. Agents with access to {namespace} can
                write to it.
              </DialogDescription>
            </DialogHeader>
            <label htmlFor="new-folder-name" className="text-[12px] text-fg-secondary">
              Folder name
            </label>
            <Input
              id="new-folder-name"
              mono
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline" size="32">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="submit"
                variant="primary"
                size="32"
                disabled={!name.trim() || createFolder.isPending}
              >
                {createFolder.isPending ? "Creating…" : "Create folder"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageActions>
  );
}

function TreeNode({
  instance,
  namespace,
  path,
  label,
  depth,
  current,
  onOpen,
}: {
  instance: string;
  namespace: string;
  path: string;
  label: string;
  depth: number;
  current: string;
  onOpen: (dir: string) => void;
}) {
  const [open, setOpen] = useState(depth === 0 || current === path || current.startsWith(`${path}/`));
  const entries = useEntries(instance, namespace, path, open);
  const children = (entries.data?.entries ?? []).filter((entry) => entry.type === "directory");
  const fileCount = (entries.data?.entries ?? []).filter(
    (entry) => entry.type === "file" && visible(entry),
  ).length;
  const active = current === path;
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-current={active ? "true" : undefined}
        onClick={() => {
          setOpen(active ? !open : true);
          onOpen(path);
        }}
        style={{ paddingLeft: 4 + depth * 14 }}
        className={cn(
          "flex h-8 cursor-pointer items-center gap-1.5 rounded-control pr-2 text-left font-mono text-[13px] text-fg-secondary hover:bg-surface-hover hover:text-fg",
          active && "bg-track text-fg",
        )}
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-fg-muted transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {open && entries.data && fileCount > 0 && (
          <span className="text-[12px] text-fg-muted tabular-nums">{fileCount}</span>
        )}
      </button>
      {open &&
        children.map((child) => (
          <TreeNode
            key={child.path}
            instance={instance}
            namespace={namespace}
            path={child.path}
            label={baseName(child.path)}
            depth={depth + 1}
            current={current}
            onOpen={onOpen}
          />
        ))}
    </div>
  );
}

function Preview({ instance, namespace, entry }: { instance: string; namespace: string; entry: Entry }) {
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const content = useContent(instance, namespace, entry);
  const provenanceOptions = contextFileProvenanceOptions({
    path: { instance },
    query: { path: entry.path, namespace },
  });
  const provenance = useQuery({
    ...provenanceOptions,
    queryFn: provenanceOptions.queryFn ?? skipToken,
    retry: false,
  });
  const name = baseName(entry.path);
  const kind = extension(entry.path);
  const body = content.data?.content ?? "";
  const written = provenance.data?.written;

  const download = () => {
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <DetailAside
      label="File preview"
      header={
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 truncate font-mono text-[14px] font-medium">{name}</h2>
          <div className="flex items-center gap-2">
            <SegmentedControl
              label="Preview mode"
              size="mini"
              value={mode}
              onValueChange={setMode}
              options={[
                { value: "preview", label: "Preview" },
                { value: "source", label: "Source" },
              ]}
            />
            <Button
              variant="icon"
              size="30"
              aria-label={`Download ${name}`}
              disabled={!content.data}
              onClick={download}
            >
              <Download aria-hidden />
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {provenance.data?.partial && written && (
          <Callout tone="warning" title="Partial file">
            Run <code className="font-mono">{written.run_id}</code> ended in ERROR, so this file may stop
            part-way.
          </Callout>
        )}
        {content.error ? (
          <ErrorState {...describeError(content.error)} />
        ) : content.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : mode === "source" ? (
          <pre className="max-h-[480px] overflow-auto rounded-tile border border-border bg-surface px-3 py-2.5 font-mono text-[12px] leading-relaxed whitespace-pre-wrap">
            {body}
          </pre>
        ) : kind === "md" || kind === "markdown" ? (
          <MarkdownView>{body}</MarkdownView>
        ) : kind === "csv" ? (
          <CsvPreview text={body} />
        ) : kind === "json" ? (
          <JsonView value={safeJson(body)} label={name} />
        ) : (
          <pre className="max-h-[480px] overflow-auto rounded-tile border border-border bg-surface px-3 py-2.5 font-mono text-[12px] whitespace-pre-wrap">
            {body}
          </pre>
        )}
        {content.data?.truncated && (
          <p className="text-[12px] text-fg-muted">
            Showing the first {formatCount(content.data.limit)} characters of{" "}
            {formatBytes(content.data.size_bytes)}.
          </p>
        )}

        <section
          aria-labelledby="file-provenance"
          className="flex flex-col gap-3 border-t border-border-subtle pt-4"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h3 id="file-provenance" className="text-[14px] font-medium">
              Where this came from
            </h3>
            {provenance.data?.available && !provenance.data.exact && (
              <span className="text-[12px] text-fg-muted" title="Install agnostic-bridge for every trace">
                Best effort · newest {provenance.data.scanned_traces} traces
              </span>
            )}
          </div>
          {provenance.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : provenance.error ? (
            <p className="text-[13px] text-fg-muted">{describeError(provenance.error).reason}</p>
          ) : !provenance.data.available ? (
            <p className="text-[13px] text-fg-muted">{provenance.data.reason}</p>
          ) : !written ? (
            <p className="text-[13px] text-fg-muted">
              No traced run wrote this file{provenance.data.exact ? "" : " among the newest traces"}.
            </p>
          ) : (
            <>
              <KeyValueList
                items={[
                  {
                    key: "by",
                    label: written.component_kind === "workflow" ? "Workflow" : "Agent",
                    value: written.component_id ?? "—",
                    mono: true,
                  },
                  {
                    key: "run",
                    label: "Run",
                    mono: true,
                    value: `${written.run_id ?? "—"} · ${written.run_status === "ERROR" ? "ERROR" : "COMPLETED"}`,
                  },
                  { key: "step", label: "Step", value: written.step ?? "—" },
                  { key: "tool", label: "Tool", value: written.tool, mono: true },
                  { key: "at", label: "Written", value: formatWhen(written.at) },
                  {
                    key: "read",
                    label: "Read by",
                    value:
                      provenance.data.read_by.length === 0
                        ? "Nobody yet"
                        : provenance.data.read_by
                            .map(
                              (reader) =>
                                `${reader.component_id}${reader.step ? `, step ${reader.step}` : ""}, ${reader.count === 1 ? "once" : `${String(reader.count)} times`}`,
                            )
                            .join("; "),
                  },
                ]}
              />
              <div className="flex flex-wrap gap-2">
                {written.session_id && (
                  <Button asChild variant="outline" size="28">
                    <Link
                      to={`/i/${encodeURIComponent(instance)}/sessions/${encodeURIComponent(written.session_id)}`}
                    >
                      Open session
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline" size="28">
                  <Link
                    to={`/i/${encodeURIComponent(instance)}/traces/${encodeURIComponent(written.trace_id)}`}
                  >
                    Open trace
                  </Link>
                </Button>
                <Button
                  variant="outline"
                  size="28"
                  onClick={() => {
                    void navigator.clipboard.writeText(entry.path).then(() => toast.success("Path copied"));
                  }}
                >
                  Copy path
                </Button>
              </div>
            </>
          )}
          <p className="text-[12px] text-fg-muted">
            Updated {formatRelative(entry.updated_at ?? content.data?.updated_at)}
          </p>
        </section>
      </div>
    </DetailAside>
  );
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function CsvPreview({ text }: { text: string }) {
  const [header, ...rows] = parseCsv(text);
  if (!header) return <p className="text-[12.5px] text-fg-muted">Empty file.</p>;
  return (
    <div className="max-h-[480px] overflow-auto rounded-tile border border-border">
      <table className="w-full border-collapse font-mono text-[11.5px]" aria-label="CSV preview">
        <thead>
          <tr className="bg-surface text-left text-fg-muted">
            {header.map((cell, index) => (
              <th key={index} scope="col" className="border-b border-border-subtle px-2 py-1.5 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-divider-row last:border-0">
              {row.map((cell, column) => (
                <td key={column} className="px-2 py-1.5 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
