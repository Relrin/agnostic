import { contextDeleteUserLearnings, describeError } from "@agnostic/api";
import { PermissionGate, formatRelative, useCan } from "@agnostic/core";
import { CodeEditor } from "@agnostic/editor";
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@agnostic/ui";
import { useMutation } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { LEARNING_TYPES, humanize, typeLabel, useLearningActions, type Learning } from "./learnings-api";

type View = "readable" | "raw";
const ALL = "all";

function text(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

function parseObject(label: string, value: string): Record<string, unknown> {
  const parsed = JSON.parse(value) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error(`${label} must be a JSON object.`);
  return parsed as Record<string, unknown>;
}

function lines(value: unknown): string[] {
  if (Array.isArray(value))
    return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
  if (value !== null && typeof value === "object") return [JSON.stringify(value)];
  return [String(value)];
}

/** Record detail: facts, Readable / Raw JSON, save (replaces content and metadata), delete, per-user deletion. */
export function LearningDetail({
  instance,
  record,
  idScheme,
  onDeleted,
}: {
  instance: string;
  record: Learning;
  idScheme: string | undefined;
  onDeleted: () => void;
}) {
  const actions = useLearningActions(instance);
  const canWrite = useCan("learnings:write", instance).allowed === true;
  const [view, setView] = useState<View>("readable");
  const [content, setContent] = useState(text(record.content));
  const [metadata, setMetadata] = useState(text(record.metadata));
  const [error, setError] = useState<string | undefined>(undefined);
  const dirty = content !== text(record.content) || metadata !== text(record.metadata);

  const facts: { label: string; value: ReactNode; mono?: boolean }[] = [
    { label: "User", value: record.user_id ?? "Shared", mono: record.user_id !== null },
    {
      label: record.team_id && !record.agent_id ? "Team" : "Agent",
      value: record.agent_id ?? record.team_id ?? "—",
      mono: true,
    },
    ...(record.learning_type === "session_context"
      ? [{ label: "Session", value: record.session_id ?? "—", mono: true }]
      : []),
    ...(record.namespace ? [{ label: "Namespace", value: record.namespace, mono: true }] : []),
    ...(record.learning_type === "entity_memory"
      ? [{ label: "Entity", value: `${record.entity_type ?? "—"} / ${record.entity_id ?? "—"}`, mono: true }]
      : []),
    { label: "Updated", value: formatRelative(record.updated_at) },
  ];

  const save = () => {
    try {
      const body = {
        id: record.learning_id,
        content: parseObject("content", content),
        metadata: parseObject("metadata", metadata),
      };
      setError(undefined);
      actions.save.mutate(body, {
        onSuccess: () => toast.success("Learning saved"),
        onError: (problem) => toast.error(describeError(problem).reason),
      });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Not valid JSON.");
    }
  };

  const metadataEntries = Object.entries(record.metadata ?? {});

  return (
    <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-4">
      <section
        aria-label="Learning"
        className="flex flex-col gap-4 rounded-panel border border-border-subtle bg-surface p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <h2 className="font-mono text-[16px] font-medium break-all">{record.learning_id}</h2>
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone="outline">{typeLabel(record.learning_type)}</Badge>
              {idScheme && <span className="text-[12px] text-fg-muted">{idScheme}</span>}
            </span>
          </div>
          <SegmentedControl
            label="View"
            value={view}
            onValueChange={setView}
            options={[
              { value: "readable", label: "Readable" },
              { value: "raw", label: "Raw JSON" },
            ]}
          />
        </div>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
          {facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[12px] text-fg-muted">{fact.label}</dt>
              <dd className={fact.mono ? "truncate font-mono text-[13px]" : "truncate text-[13px]"}>
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>

        {view === "readable" ? (
          <>
            <section aria-labelledby="learning-content" className="flex flex-col gap-2">
              <h3 id="learning-content" className="text-[14px] font-medium">
                Content
              </h3>
              <dl className="flex flex-col divide-y divide-border-subtle border-y border-border-subtle">
                {Object.entries(record.content ?? {}).map(([key, value]) => (
                  <div key={key} className="grid grid-cols-[minmax(120px,180px)_1fr] gap-3 py-2 text-[13px]">
                    <dt className="text-fg-muted">{humanize(key)}</dt>
                    <dd className="flex flex-col gap-0.5">
                      {lines(value).map((line, index) => (
                        <span key={index}>{line}</span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            <section aria-labelledby="learning-metadata" className="flex flex-col gap-2">
              <h3 id="learning-metadata" className="text-[14px] font-medium">
                Metadata
              </h3>
              {metadataEntries.length === 0 ? (
                <p className="text-[13px] text-fg-muted">None</p>
              ) : (
                <dl className="flex flex-col divide-y divide-border-subtle border-y border-border-subtle">
                  {metadataEntries.map(([key, value]) => (
                    <div
                      key={key}
                      className="grid grid-cols-[minmax(120px,180px)_1fr] gap-3 py-2 text-[13px]"
                    >
                      <dt className="text-fg-muted">{humanize(key)}</dt>
                      <dd className="font-mono text-[12px]">
                        {typeof value === "string" ? value : JSON.stringify(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
          </>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-[12px] text-fg-secondary">Content</span>
              <CodeEditor
                ariaLabel="Content (JSON)"
                language="json"
                value={content}
                readOnly={!canWrite}
                onChange={setContent}
                className="max-h-[360px] min-h-40"
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[12px] text-fg-secondary">Metadata</span>
              <CodeEditor
                ariaLabel="Metadata (JSON)"
                language="json"
                value={metadata}
                readOnly={!canWrite}
                onChange={setMetadata}
                className="max-h-[200px] min-h-20"
              />
            </div>
            {error && (
              <p role="alert" className="text-[13px] text-danger">
                {error}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          <PermissionGate scope="learnings:delete" instance={instance}>
            <DeleteRecord record={record} actions={actions} onDeleted={onDeleted} />
          </PermissionGate>
          {canWrite && (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-[12px] text-fg-muted">
                {view === "raw" ? "Saving replaces content and metadata." : "Edit in Raw JSON."}
              </span>
              <Button
                variant="outline"
                size="32"
                disabled={!dirty}
                onClick={() => {
                  setContent(text(record.content));
                  setMetadata(text(record.metadata));
                  setError(undefined);
                }}
              >
                Discard changes
              </Button>
              <Button variant="primary" size="32" disabled={!dirty || actions.save.isPending} onClick={save}>
                {actions.save.isPending ? "Saving…" : "Save learning"}
              </Button>
            </div>
          )}
        </div>
      </section>

      {record.user_id && (
        <PermissionGate scope="learnings:delete" instance={instance}>
          <DeleteUserLearnings instance={instance} user={record.user_id} onDeleted={actions.refresh} />
        </PermissionGate>
      )}
    </div>
  );
}

function DeleteRecord({
  record,
  actions,
  onDeleted,
}: {
  record: Learning;
  actions: ReturnType<typeof useLearningActions>;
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
        Delete learning
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {record.learning_id}?</DialogTitle>
          <DialogDescription>Agents stop loading this learning. This can&apos;t be undone.</DialogDescription>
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
                { id: record.learning_id },
                {
                  onSuccess: () => {
                    setOpen(false);
                    toast.success("Learning deleted");
                    onDeleted();
                  },
                  onError: (problem) => toast.error(describeError(problem).reason),
                },
              );
            }}
          >
            Delete learning
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Delete learnings for {user}": every type or one, enabled once the user id is typed. */
function DeleteUserLearnings({
  instance,
  user,
  onDeleted,
}: {
  instance: string;
  user: string;
  onDeleted: () => Promise<void>;
}) {
  const [type, setType] = useState(ALL);
  const [confirm, setConfirm] = useState("");
  const remove = useMutation({
    mutationFn: async () =>
      (
        await contextDeleteUserLearnings({
          path: { instance },
          body: { user_id: user, learning_type: type === ALL ? null : type, confirm },
          throwOnError: true,
        })
      ).data,
    onSuccess: async (result) => {
      setConfirm("");
      await onDeleted();
      toast.success(
        `Deleted ${result.deleted === null ? "the" : String(result.deleted)} learnings of ${user}${type === ALL ? "" : ` (${typeLabel(type)})`}`,
      );
    },
    onError: (problem) => toast.error(describeError(problem).reason),
  });
  const matches = confirm.trim() === user;

  return (
    <section
      aria-label={`Delete learnings for ${user}`}
      className="flex flex-col gap-3 rounded-card border border-danger/35 bg-danger/4 p-4"
    >
      <h3 className="text-[14px] font-medium">
        Delete learnings for <code className="font-mono">{user}</code>
      </h3>
      <p className="text-[13px] text-fg-secondary">
        Use for data-deletion requests. Removes every learning this user owns, or one type only. Memories and
        sessions are separate. Needs <code className="font-mono">learnings:delete</code>.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={type} onValueChange={setType}>
          <SelectTrigger aria-label="Which types" className="h-8 w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All types</SelectItem>
            {LEARNING_TYPES.map((item) => (
              <SelectItem key={item} value={item}>
                {typeLabel(item)} only
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label="Confirmation"
          mono
          className="h-8 w-56"
          placeholder={`Type ${user} to confirm`}
          value={confirm}
          onChange={(event) => {
            setConfirm(event.target.value);
          }}
        />
        <Button
          variant="destructive-outline"
          size="32"
          disabled={!matches || remove.isPending}
          onClick={() => {
            remove.mutate();
          }}
        >
          {remove.isPending ? "Deleting…" : "Delete learnings"}
        </Button>
      </div>
    </section>
  );
}
