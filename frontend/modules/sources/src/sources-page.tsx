// Code sources: the repositories (and local folders) Studio syncs with on this instance. Left, the connected sources
// with their path mappings and sync policy, and the org's connections to git hosts; right, the selected source's
// changes: conflicts with both sides, incoming (repo → Studio drafts), outgoing (Studio → repo) with the commit
// composer, and pull requests.
import {
  describeError,
  sourcesChangeDiff,
  sourcesDeleteSource,
  sourcesFetchSource,
  sourcesIncludeChange,
  sourcesPullChanges,
  sourcesRefreshOutgoing,
  sourcesResolveConflict,
  sourcesUpdateSource,
  type ChangeOut,
  type ConflictOut,
  type PathMappingIo,
  type CodeSourceOut,
  type SyncPolicyIo,
} from "@agnostic/api";
import { formatRelative, useCan } from "@agnostic/core";
import { CodeView } from "@agnostic/editor";
import { CommitComposer, MergeDialog, conflictValue, sha7 } from "@agnostic/studio";
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  Input,
  LoadingRows,
  PageActions,
  PageIntro,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Switch,
  cn,
  toast,
} from "@agnostic/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight, Folder, GitBranch, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ConnectWizard, ScanReportDialog } from "./connect-wizard";
import { ConnectionsCard } from "./connections";
import {
  PUBLISH_MODES,
  PULL_MODES,
  TARGET_LABEL,
  chips,
  useChanges,
  useRefresh,
  useSources,
} from "./sources-api";

// Problems are chips; the rest of a source's state is plain text, so the list stays quiet when all is well.
const CHIP_TEXT = {
  info: "text-fg-secondary",
  warning: "text-fg-secondary",
  success: "text-fg-secondary",
  muted: "text-fg-muted",
} as const;

const LINK = "text-fg underline decoration-[rgb(236_237_239/0.32)] underline-offset-3 hover:text-white";

/** A titled block on the page: an h2 at 14px with an optional action on the right. */
function PlainSection({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("flex flex-col gap-3", className)}>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 className="text-[14px] font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function SourceRow({
  source,
  selected,
  onSelect,
}: {
  source: CodeSourceOut;
  selected: boolean;
  onSelect: () => void;
}) {
  const pulled =
    source.head_sha && source.last_fetched_at
      ? `Pulled ${formatRelative(source.last_fetched_at)} at ${sha7(source.head_sha)}.`
      : "";
  return (
    <li className="border-t border-border-subtle first:border-t-0">
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        title={[source.auth, pulled].filter(Boolean).join(". ")}
        className={cn(
          "flex w-full cursor-pointer items-center gap-3 p-4 text-left",
          selected ? "bg-track" : "hover:bg-[rgb(236_237_239/0.04)]",
        )}
      >
        {source.provider === "local" ? (
          <Folder aria-hidden className="size-4 shrink-0 text-fg-muted" />
        ) : (
          <GitBranch aria-hidden className="size-4 shrink-0 text-fg-muted" />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[14px] font-medium">{source.provider_label}</span>
          <span className="flex flex-wrap gap-x-3 font-mono text-[12px] text-fg-secondary">
            <span className="truncate">{source.repo}</span>
            {source.provider !== "local" && <span className="text-fg-muted">{source.branch}</span>}
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
            {chips(source).map((chip) =>
              chip.tone === "danger" ? (
                <Badge key={chip.label} tone="danger">
                  {chip.label}
                </Badge>
              ) : (
                <span key={chip.label} className={CHIP_TEXT[chip.tone]}>
                  {chip.label}
                </span>
              ),
            )}
          </span>
          {source.status_detail && <span className="text-[12px] text-warning">{source.status_detail}</span>}
          <span className="sr-only">{[source.auth, pulled].filter(Boolean).join(". ")}</span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
      </button>
    </li>
  );
}

function DisconnectSource({
  instance,
  source,
  onDone,
}: {
  instance: string;
  source: CodeSourceOut;
  onDone: () => void;
}) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: async () =>
      sourcesDeleteSource({ path: { instance, source_id: source.id }, throwOnError: true }),
    onSuccess: () => {
      toast.success(`Disconnected ${source.repo}; its components stay in Studio.`);
      setOpen(false);
      refresh();
      onDone();
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const label = source.provider === "local" ? source.repo : `${source.repo} · ${source.branch}`;
  return (
    <>
      <Button
        variant="destructive-outline"
        size="28"
        className="self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        Disconnect source
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Disconnect ${label}?`}</DialogTitle>
            <DialogDescription>
              Its components stay in Studio, unbound. Pending changes and conflicts are dropped, and the
              webhook and the mirror are removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive-outline"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function PathMappingSection({
  instance,
  source,
  canEdit,
}: {
  instance: string;
  source: CodeSourceOut;
  canEdit: boolean;
}) {
  const refresh = useRefresh();
  const [editing, setEditing] = useState<PathMappingIo[] | undefined>(undefined);
  const save = useMutation({
    mutationFn: async (mappings: PathMappingIo[]) =>
      (
        await sourcesUpdateSource({
          path: { instance, source_id: source.id },
          body: { mappings, version: source.version },
          throwOnError: true,
        })
      ).data,
    onSuccess: () => {
      toast.success("Saved the path mappings; Studio reads the repository again.");
      setEditing(undefined);
      refresh();
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const rows =
    editing ?? source.mappings.map(({ glob, target_kind, writable }) => ({ glob, target_kind, writable }));
  return (
    <PlainSection
      title="Path mapping"
      action={
        canEdit && !editing ? (
          <Button
            variant="ghost"
            size="28"
            onClick={() => {
              setEditing(rows);
            }}
          >
            Edit mapping
          </Button>
        ) : undefined
      }
    >
      <ul aria-label="Path mappings" className="flex flex-col">
        {rows.map((mapping, index) => {
          const shown = source.mappings[index];
          const muted = mapping.target_kind === "registry" || mapping.target_kind === "ignored";
          if (!editing) {
            return (
              <li
                key={`${mapping.glob}-${String(index)}`}
                className="grid grid-cols-2 items-baseline gap-3 py-2 text-[13px]"
              >
                <code
                  className={cn(
                    "font-mono text-[12px]",
                    mapping.target_kind === "ignored" && "text-fg-muted",
                  )}
                >
                  {mapping.glob}
                </code>
                <span className={cn(muted ? "text-fg-muted" : "text-fg")}>
                  {TARGET_LABEL[mapping.target_kind]}
                  {mapping.target_kind === "registry"
                    ? " (read-only)"
                    : mapping.target_kind !== "ignored" && shown?.count !== null && shown?.count !== undefined
                      ? ` · ${String(shown.count)}`
                      : ""}
                </span>
              </li>
            );
          }
          return (
            <li key={String(index)} className="flex items-center gap-2">
              <Input
                mono
                aria-label={`Pattern ${String(index + 1)}`}
                value={mapping.glob}
                onChange={(event) => {
                  setEditing(
                    rows.map((row, at) => (at === index ? { ...row, glob: event.target.value } : row)),
                  );
                }}
              />
              <Select
                value={mapping.target_kind}
                onValueChange={(value) => {
                  setEditing(
                    rows.map((row, at) =>
                      at === index ? { ...row, target_kind: value as PathMappingIo["target_kind"] } : row,
                    ),
                  );
                }}
              >
                <SelectTrigger aria-label={`Maps to ${String(index + 1)}`} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(TARGET_LABEL).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="28"
                aria-label={`Remove ${mapping.glob}`}
                onClick={() => {
                  setEditing(rows.filter((_, at) => at !== index));
                }}
              >
                Remove
              </Button>
            </li>
          );
        })}
      </ul>
      {editing && (
        <div className="flex gap-2">
          <Button
            variant="dashed-add"
            size="28"
            onClick={() => {
              setEditing([...rows, { glob: "", target_kind: "agents", writable: true }]);
            }}
          >
            <Plus aria-hidden />
            Add a pattern
          </Button>
          <span className="flex-1" />
          <Button
            variant="ghost"
            size="28"
            onClick={() => {
              setEditing(undefined);
            }}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="28"
            disabled={save.isPending || rows.some((row) => !row.glob.trim())}
            onClick={() => {
              save.mutate(rows);
            }}
          >
            Save mappings
          </Button>
        </div>
      )}
    </PlainSection>
  );
}

function RadioGroup<T extends string>({
  legend,
  name,
  value,
  options,
  disabled,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-2 text-[12px] text-fg-secondary">{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className="flex cursor-pointer items-center gap-2 text-[13px]">
          <input
            type="radio"
            name={name}
            className="accent-accent"
            checked={option.value === value}
            disabled={disabled}
            onChange={() => {
              onChange(option.value);
            }}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}

function SyncPolicySection({
  instance,
  source,
  canEdit,
}: {
  instance: string;
  source: CodeSourceOut;
  canEdit: boolean;
}) {
  const refresh = useRefresh();
  const save = useMutation({
    mutationFn: async (policy: SyncPolicyIo) =>
      (
        await sourcesUpdateSource({
          path: { instance, source_id: source.id },
          body: { policy, version: source.version },
          throwOnError: true,
        })
      ).data,
    onSuccess: () => {
      toast.success("Saved the sync policy.");
      refresh();
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const policy = source.policy;
  const change = (next: Partial<SyncPolicyIo>) => {
    save.mutate({ ...policy, ...next });
  };
  const disabled = !canEdit || save.isPending;
  const local = source.provider === "local";
  return (
    <PlainSection title="Sync policy">
      <RadioGroup
        legend="Pull from repo"
        name={`pull-${source.id}`}
        value={policy.pull_mode ?? "on_demand"}
        options={PULL_MODES.map((mode) =>
          mode.value === "on_push_as_drafts"
            ? { ...mode, label: `On every push to ${source.branch}, as drafts` }
            : mode,
        )}
        disabled={disabled}
        onChange={(value) => {
          change({ pull_mode: value });
        }}
      />
      {!local && (
        <RadioGroup
          legend="When Studio publishes"
          name={`publish-${source.id}`}
          value={policy.publish_mode ?? "open_pr"}
          options={PUBLISH_MODES.map((mode) =>
            mode.value === "commit_direct" ? { ...mode, label: `Commit directly to ${source.branch}` } : mode,
          )}
          disabled={disabled}
          onChange={(value) => {
            change({ publish_mode: value });
          }}
        />
      )}
      {!local && policy.publish_mode === "open_pr" && (
        <Switch
          label="Block publish until the pull request merges"
          checked={policy.block_publish_until_merged ?? false}
          disabled={disabled}
          onCheckedChange={(checked) => {
            change({ block_publish_until_merged: checked });
          }}
        />
      )}
      {!local && (
        <p className="text-[12px] text-fg-muted">
          Branches <code className="font-mono">{policy.branch_template ?? ""}</code>, commits{" "}
          <code className="font-mono">{`“${policy.commit_template ?? ""}”`}</code>
        </p>
      )}
    </PlainSection>
  );
}

function Stats({ change }: { change: ChangeOut }) {
  return (
    <span className="inline-flex gap-2 text-[12px] tabular-nums">
      <span className="text-success">{`+${String(change.additions)}`}</span>
      <span className="text-danger">{`−${String(change.deletions)}`}</span>
    </span>
  );
}

function DiffSheet({
  instance,
  sourceId,
  change,
  onClose,
}: {
  instance: string;
  sourceId: string;
  change: ChangeOut;
  onClose: () => void;
}) {
  const diff = useQuery({
    queryKey: ["sourcesChangeDiff", instance, sourceId, change.id],
    queryFn: async () =>
      (
        await sourcesChangeDiff({
          path: { instance, source_id: sourceId, change_id: change.id },
          throwOnError: true,
        })
      ).data,
  });
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="w-[min(760px,100vw)]">
        <div className="flex flex-col gap-1">
          <SheetTitle className="font-mono">{change.path}</SheetTitle>
          <SheetDescription>{change.message ?? change.summary ?? ""}</SheetDescription>
        </div>
        {diff.isPending ? (
          <LoadingRows rows={6} label="Loading the diff" />
        ) : diff.isError ? (
          <ErrorState {...describeError(diff.error)} />
        ) : (
          <CodeView
            value={diff.data.unified || "No changes."}
            language="python"
            ariaLabel={`Diff of ${change.path}`}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function IncomingSection({
  instance,
  source,
  changes,
  canWrite,
}: {
  instance: string;
  source: CodeSourceOut;
  changes: ChangeOut[];
  canWrite: boolean;
}) {
  const refresh = useRefresh();
  const [diff, setDiff] = useState<ChangeOut | undefined>(undefined);
  const include = useInclude(instance, source.id);
  const pullable = changes.filter(
    (change) =>
      change.included &&
      (change.outcome.action === "new_draft" ||
        change.outcome.action === "new_component" ||
        change.outcome.action === "removed"),
  );
  const unbinding = pullable.filter((change) => change.outcome.action === "removed").length;
  const drafting = pullable.length - unbinding;
  const pullLabel = [
    drafting || !unbinding ? `Pull ${String(drafting)} as draft${drafting === 1 ? "" : "s"}` : "",
    unbinding
      ? `${drafting ? "s" : "S"}top syncing ${String(unbinding)} removed file${unbinding === 1 ? "" : "s"}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  const pull = useMutation({
    mutationFn: async () =>
      (
        await sourcesPullChanges({
          path: { instance, source_id: source.id },
          body: { change_ids: pullable.map((change) => change.id) },
          throwOnError: true,
        })
      ).data,
    onSuccess: (results) => {
      const done = results.filter((result) => typeof result.version === "number");
      const unbound = results.length - done.length - results.filter((result) => result.error).length;
      if (done.length)
        toast.success(`Pulled ${String(done.length)} as draft${done.length === 1 ? "" : "s"}.`);
      if (unbound > 0)
        toast.success(`Stopped syncing ${String(unbound)} removed file${unbound === 1 ? "" : "s"}.`);
      for (const result of results) if (result.error) toast.error(`${result.path}: ${result.error}`);
      refresh();
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  return (
    <section aria-label="Incoming" className="flex flex-col border-b border-border-subtle">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h3 className="text-[14px] font-medium">Incoming</h3>
        {canWrite && (
          <Button
            variant="primary"
            size="32"
            disabled={pullable.length === 0 || pull.isPending}
            onClick={() => {
              pull.mutate();
            }}
          >
            {pullLabel}
          </Button>
        )}
      </header>
      {changes.length === 0 ? (
        <p className="px-4 pb-4 text-[13px] text-fg-muted">
          Nothing new in the repository since the last pull.
        </p>
      ) : (
        <ul className="flex flex-col pb-2">
          {changes.map((change) => (
            <li key={change.id} className="flex items-start gap-3 px-4 py-3 hover:bg-[rgb(236_237_239/0.04)]">
              <Checkbox
                aria-label={`Include ${change.path}`}
                checked={change.included}
                disabled={!canWrite || include.isPending}
                onCheckedChange={(checked) => {
                  include.mutate({ change, included: checked === true });
                }}
                className="mt-0.5"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1 text-[12px]">
                <span className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    title="View diff"
                    className="cursor-pointer font-mono text-[13px] text-fg hover:underline"
                    onClick={() => {
                      setDiff(change);
                    }}
                  >
                    {change.path}
                    <span className="sr-only">: view diff</span>
                  </button>
                  <Stats change={change} />
                </span>
                <span className="flex flex-wrap gap-x-3">
                  {change.message && <span className="text-fg-secondary">{change.message}</span>}
                  <span className="text-fg-muted">
                    <code className="font-mono">{sha7(change.commit_sha)}</code>
                    {change.author_name ? ` · ${change.author_name}` : ""}
                    {change.committed_at ? `, ${formatRelative(change.committed_at)}` : ""}
                  </span>
                </span>
                <span className={change.outcome.action === "conflict" ? "text-danger" : "text-fg-muted"}>
                  {change.outcome_sentence}
                </span>
                {change.diagnostics
                  .filter((item) => item.severity === "error")
                  .slice(0, 2)
                  .map((item) => (
                    <span key={String(item.message)} className="text-warning">
                      {String(item.message)}
                    </span>
                  ))}
              </div>
              <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
            </li>
          ))}
        </ul>
      )}
      {diff && (
        <DiffSheet
          instance={instance}
          sourceId={source.id}
          change={diff}
          onClose={() => {
            setDiff(undefined);
          }}
        />
      )}
    </section>
  );
}

/** Include or leave out one change, incoming or outgoing. */
function useInclude(instance: string, sourceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ change, included }: { change: ChangeOut; included: boolean }) =>
      sourcesIncludeChange({
        path: { instance, source_id: sourceId, change_id: change.id },
        body: { included },
        throwOnError: true,
      }),
    onSuccess: refresh,
    onError: (error) => toast.error(describeError(error).reason),
  });
}

function OutgoingSection({
  instance,
  source,
  changes,
  canWrite,
}: {
  instance: string;
  source: CodeSourceOut;
  changes: ChangeOut[];
  canWrite: boolean;
}) {
  const refresh = useRefresh();
  const include = useInclude(instance, source.id);
  const scoped = `/i/${encodeURIComponent(instance)}`;
  const look = useMutation({
    mutationFn: async () =>
      (await sourcesRefreshOutgoing({ path: { instance, source_id: source.id }, throwOnError: true })).data,
    onSuccess: refresh,
    onError: (error) => toast.error(describeError(error).reason),
  });
  const writable = source.policy.publish_mode !== "no_write_back" || source.provider === "local";
  const committable = changes.filter(
    (change) => change.status === "pending" && change.outcome.action !== "blocked",
  );
  return (
    <section aria-label="Outgoing" className="flex flex-col">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h3 className="text-[14px] font-medium">Outgoing</h3>
        {canWrite && writable && (
          <Button
            variant="ghost"
            size="28"
            disabled={look.isPending}
            onClick={() => {
              look.mutate();
            }}
          >
            <RefreshCw aria-hidden />
            Look for changes
          </Button>
        )}
      </header>
      {changes.length === 0 ? (
        <p className="px-4 pb-4 text-[13px] text-fg-muted">
          {writable ? "The repository says what Studio has." : "This source doesn't write back."}
        </p>
      ) : (
        <>
          <ul className="flex flex-col">
            {changes.map((change) => {
              const canInclude =
                canWrite && writable && change.status === "pending" && change.outcome.action !== "blocked";
              return (
                <li
                  key={change.id}
                  className="flex items-start gap-3 px-4 py-3 hover:bg-[rgb(236_237_239/0.04)]"
                >
                  {canWrite && writable && (
                    <Checkbox
                      aria-label={`Include ${change.path}`}
                      checked={change.included && canInclude}
                      disabled={!canInclude || include.isPending}
                      onCheckedChange={(checked) => {
                        include.mutate({ change, included: checked === true });
                      }}
                      className="mt-0.5"
                    />
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-1 text-[12px]">
                    <span className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`${scoped}/studio/${change.component_kind ?? "agent"}s/${change.component_id ?? ""}`}
                        className="font-mono text-[13px] text-fg hover:underline"
                      >
                        {change.path}
                      </Link>
                      <Stats change={change} />
                      {change.status === "committing" && <Badge tone="muted">Committing…</Badge>}
                    </span>
                    <span className="flex flex-wrap gap-x-3">
                      {change.summary && <span className="text-fg-secondary">{change.summary}</span>}
                      <span className="text-fg-muted">
                        {`Draft v${String(change.draft_version ?? "")}${change.author_name ? ` by ${change.author_name}` : ""}`}
                      </span>
                    </span>
                    {change.outcome.action === "blocked" && (
                      <span className="text-warning">
                        Changed in the repository too: pull the incoming change first.
                      </span>
                    )}
                    {change.status === "pending" && typeof change.outcome.commit_error === "string" && (
                      <span className="text-danger">{`The last commit didn't go through: ${change.outcome.commit_error}`}</span>
                    )}
                  </div>
                  <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
                </li>
              );
            })}
          </ul>
          {canWrite && (
            // Lined up with the file paths above, past the checkbox column.
            <div className="px-4 pt-2 pb-4 sm:pl-[43px]">
              <CommitComposer
                instance={instance}
                sourceId={source.id}
                changes={committable}
                onCommitted={refresh}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}

function sideLabel(label: "Repo" | "Studio", reference: string | null | undefined): string {
  if (!reference) return "";
  // The repository side is a commit; the Studio side names its draft ("draft v6").
  return label === "Repo" ? `Commit ${reference}` : reference.charAt(0).toUpperCase() + reference.slice(1);
}

function ConflictItem({
  instance,
  sourceId,
  conflict,
  canWrite,
  onMerge,
}: {
  instance: string;
  sourceId: string;
  conflict: ConflictOut;
  canWrite: boolean;
  onMerge: () => void;
}) {
  const refresh = useRefresh();
  const resolve = useMutation({
    mutationFn: async (resolution: "keep_studio" | "keep_repo") =>
      sourcesResolveConflict({
        path: { instance, source_id: sourceId, conflict_id: conflict.id },
        body: { resolution },
        throwOnError: true,
      }),
    onSuccess: () => {
      toast.success(`Resolved ${conflict.field_path}.`);
      refresh();
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  return (
    <article aria-label={`Conflict on ${conflict.field_path}`} className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-3">
        <code className="font-mono text-[13px]">{conflict.path}</code>
        <code className="font-mono text-[12px] text-fg-secondary">{conflict.field_path}</code>
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-2">
        {(
          [
            ["Repo", conflict.repo],
            ["Studio", conflict.studio],
          ] as const
        ).map(([label, side]) => (
          <div key={label} className="flex flex-col gap-1 rounded-button bg-inset p-3">
            <span className="flex flex-wrap gap-2 text-[12px] text-fg-muted">
              <span className="font-medium text-fg">{label}</span>
              <span>
                {sideLabel(label, side.reference)}
                {` by ${side.author ?? "someone unknown"}`}
              </span>
            </span>
            <code className="font-mono text-[12px] text-[var(--syntax-string)]">
              {conflictValue(side.value, side.present)}
            </code>
          </div>
        ))}
      </div>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="32" onClick={onMerge}>
            Merge in editor
          </Button>
          <Button
            variant="outline"
            size="32"
            disabled={resolve.isPending}
            onClick={() => {
              resolve.mutate("keep_studio");
            }}
          >
            Keep Studio version
          </Button>
          <Button
            variant="outline"
            size="32"
            disabled={resolve.isPending}
            onClick={() => {
              resolve.mutate("keep_repo");
            }}
          >
            Keep repo version
          </Button>
        </div>
      )}
    </article>
  );
}

const PULL_TONE = { merged: "success", open: "info" } as const;

function ChangesPanel({
  instance,
  source,
  canWrite,
  canConfigure,
}: {
  instance: string;
  source: CodeSourceOut;
  canWrite: boolean;
  canConfigure: boolean;
}) {
  const changes = useChanges(instance, source.id);
  const refresh = useRefresh();
  const [reviewing, setReviewing] = useState(false);
  const [merging, setMerging] = useState<ConflictOut | undefined>(undefined);
  const fetchNow = useMutation({
    mutationFn: async () =>
      sourcesFetchSource({ path: { instance, source_id: source.id }, throwOnError: true }),
    onSuccess: () => {
      toast.success("Fetching; incoming changes show up here in a moment.");
      window.setTimeout(refresh, 1500);
    },
    onError: (error) => toast.error(describeError(error).reason),
  });
  const data = changes.data;
  const compared = data
    ? `Studio compared with ${data.remote.ref}${data.remote.head_sha ? ` at ${sha7(data.remote.head_sha)}` : ""}`
    : undefined;
  return (
    <section
      aria-labelledby="source-changes"
      className="flex min-w-0 flex-[2_1_520px] flex-col rounded-card border border-border-subtle bg-surface"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <h2 id="source-changes" className="text-[14px] font-medium">
          Changes
        </h2>
        <div className="flex items-center gap-3">
          {data && (
            <span className="text-[12px] text-fg-muted" title={compared}>
              {data.remote.fetched_at
                ? `Fetched ${formatRelative(data.remote.fetched_at)}`
                : "Not fetched yet"}
              <span className="sr-only">{`. ${compared ?? ""}`}</span>
            </span>
          )}
          {canWrite && (
            <Button
              variant="outline"
              size="32"
              disabled={fetchNow.isPending}
              onClick={() => {
                fetchNow.mutate();
              }}
            >
              <RefreshCw aria-hidden />
              Fetch
            </Button>
          )}
        </div>
      </header>
      {changes.isPending ? (
        <div className="p-4">
          <LoadingRows rows={4} label="Loading the changes" />
        </div>
      ) : changes.isError || !data ? (
        <div className="p-4">
          <ErrorState {...describeError(changes.error)} onRetry={() => void changes.refetch()} />
        </div>
      ) : (
        <div className="flex flex-col">
          {source.status === "ready" && (
            <div className="border-b border-border-subtle p-4">
              <Callout
                tone="info"
                title="Not syncing yet"
                action={
                  canConfigure ? (
                    <Button
                      variant="outline"
                      size="28"
                      onClick={() => {
                        setReviewing(true);
                      }}
                    >
                      Review the scan
                    </Button>
                  ) : undefined
                }
              >
                Finish connecting the source: review the scan, bind its files and start syncing.
              </Callout>
            </div>
          )}
          {(source.status === "scanning" || source.status === "setup") && (
            <div className="border-b border-border-subtle p-4">
              <Callout tone="info" title="Not syncing yet">
                Studio is reading the source; its scan report shows up here when it is done.
              </Callout>
            </div>
          )}
          {data.conflicts.length > 0 && (
            <section aria-label="Conflicts" className="flex flex-col gap-3 border-b border-border-subtle p-4">
              <h3 className="flex items-center gap-2 text-[14px] font-medium">
                <TriangleAlert aria-hidden className="size-4 text-danger" />
                {data.conflicts.length === 1 ? "Conflict" : `${String(data.conflicts.length)} conflicts`}
              </h3>
              {data.conflicts.map((conflict) => (
                <ConflictItem
                  key={conflict.id}
                  instance={instance}
                  sourceId={source.id}
                  conflict={conflict}
                  canWrite={canWrite}
                  onMerge={() => {
                    setMerging(conflict);
                  }}
                />
              ))}
            </section>
          )}
          <IncomingSection instance={instance} source={source} changes={data.incoming} canWrite={canWrite} />
          <OutgoingSection instance={instance} source={source} changes={data.outgoing} canWrite={canWrite} />
          {data.pull_requests.length > 0 && (
            <section
              aria-label="Pull requests"
              className="flex flex-col gap-2 border-t border-border-subtle p-4"
            >
              <h3 className="text-[14px] font-medium">Pull requests</h3>
              {data.pull_requests.map((pull) => (
                <a
                  key={pull.id}
                  href={pull.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex flex-wrap items-center gap-2 text-[13px]"
                >
                  <span
                    className={cn("font-mono text-[12px]", LINK)}
                  >{`#${String(pull.number)} ${pull.branch}`}</span>
                  {pull.status === "merged" || pull.status === "open" ? (
                    <Badge tone={PULL_TONE[pull.status]}>
                      {pull.status === "merged" ? "Merged" : "Open"}
                    </Badge>
                  ) : (
                    <span className="text-[12px] text-fg-muted">
                      {pull.status.charAt(0).toUpperCase() + pull.status.slice(1)}
                    </span>
                  )}
                  {pull.status === "open" && pull.review_requirement && (
                    <span className="text-[12px] text-fg-muted">{pull.review_requirement}</span>
                  )}
                </a>
              ))}
            </section>
          )}
        </div>
      )}
      {reviewing && (
        <ScanReportDialog
          instance={instance}
          sourceId={source.id}
          root={source.repo}
          onClose={() => {
            setReviewing(false);
          }}
        />
      )}
      {merging && (
        <MergeDialog
          instance={instance}
          sourceId={source.id}
          conflicts={[merging]}
          onOpenChange={(open) => {
            if (!open) setMerging(undefined);
          }}
          onResolved={refresh}
        />
      )}
    </section>
  );
}

/** `/i/:instance/studio/sources?source=`: code sources, their changes, conflicts and pull requests. */
export function SourcesPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const instance = params.instance ?? "";
  const sources = useSources(instance);
  const canConfigure = useCan("studio:sources:write", instance).allowed === true;
  const canDelete = useCan("studio:sources:delete", instance).allowed === true;
  const canWrite = useCan("components:write", instance).allowed === true;
  const [connecting, setConnecting] = useState(search.connect !== undefined);
  // Back from installing the GitHub App (`?connect=1&connection=scn_…`): the wizard picks up at the repository.
  const resumeConnection = typeof search.connection === "string" ? search.connection : undefined;
  const list = sources.data ?? [];
  const wanted = typeof search.source === "string" ? search.source : undefined;
  const selected = list.find((item) => item.id === wanted) ?? list[0];
  const select = (id: string) => {
    void navigate({ to: ".", search: { source: id }, replace: true });
  };
  const connect = () => {
    setConnecting(true);
  };

  let body;
  if (sources.isPending) {
    body = <LoadingRows rows={6} label="Loading the sources" />;
  } else if (sources.isError) {
    body = <ErrorState {...describeError(sources.error)} onRetry={() => void sources.refetch()} />;
  } else if (!selected) {
    body = (
      <EmptyState
        title="No code sources yet"
        action={
          canConfigure ? (
            <Button variant="primary" onClick={connect}>
              <Plus aria-hidden />
              Connect source
            </Button>
          ) : undefined
        }
      >
        Connect a GitHub, GitLab, Gitea or Forgejo repository (or a local folder on a development instance) to
        edit the same agents, agent teams and workflows in Studio and in code.
      </EmptyState>
    );
    if (canConfigure) {
      body = (
        <div className="flex flex-col gap-4">
          {body}
          <div className="max-w-[460px]">
            <ConnectionsCard canEdit={canConfigure} canDelete={canDelete} />
          </div>
        </div>
      );
    }
  } else {
    body = (
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex max-w-[460px] min-w-0 flex-[1_1_360px] flex-col gap-6">
          <ul
            aria-label="Connected sources"
            className="flex flex-col overflow-hidden rounded-card border border-border-subtle"
          >
            {list.map((source) => (
              <SourceRow
                key={source.id}
                source={source}
                selected={source.id === selected.id}
                onSelect={() => {
                  select(source.id);
                }}
              />
            ))}
          </ul>
          <PathMappingSection instance={instance} source={selected} canEdit={canConfigure} />
          <SyncPolicySection instance={instance} source={selected} canEdit={canConfigure} />
          {canDelete && (
            <DisconnectSource
              instance={instance}
              source={selected}
              onDone={() => {
                void navigate({ to: ".", search: {}, replace: true });
              }}
            />
          )}
          {canConfigure && <ConnectionsCard canEdit={canConfigure} canDelete={canDelete} />}
        </div>
        <ChangesPanel instance={instance} source={selected} canWrite={canWrite} canConfigure={canConfigure} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="flex w-full max-w-[1320px] flex-col gap-6 p-6">
        <PageIntro title="Code sources">
          Studio and your repositories edit the same agents, agent teams and workflows. Nothing moves until
          someone pulls or commits, and pulled changes always arrive as drafts.
        </PageIntro>
        {canConfigure && selected && (
          <PageActions>
            <Button variant="outline" size="32" onClick={connect}>
              <Plus aria-hidden />
              Connect source
            </Button>
          </PageActions>
        )}
        {body}
      </div>
      {connecting && (
        <ConnectWizard
          instance={instance}
          resumeConnection={resumeConnection}
          onClose={(created) => {
            setConnecting(false);
            if (created) select(created);
            else if (search.connect !== undefined) void navigate({ to: ".", search: {}, replace: true });
          }}
        />
      )}
    </div>
  );
}
