// Right rail "Session": ids, started, runs, tokens (the input/output split on hover), summary, files, session state,
// rename, delete.
import { describeError } from "@agnostic/api";
import {
  PermissionGate,
  SessionArtifacts,
  formatCount,
  formatWhen,
  useSessionActions,
  type SessionDetail,
  type StoredRun,
} from "@agnostic/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  JsonView,
  KeyValueList,
  SheetTitle,
  Tooltip,
  cn,
  statusLabel,
} from "@agnostic/ui";
import { X } from "lucide-react";
import { useState } from "react";

function metric(metrics: unknown, key: string): number | undefined {
  if (typeof metrics !== "object" || metrics === null) return undefined;
  const value = (metrics as Record<string, unknown>)[key];
  return typeof value === "number" ? value : undefined;
}

function summaryText(session: SessionDetail): string | undefined {
  const raw = (session as { session_summary?: unknown }).session_summary;
  if (!raw) return undefined;
  if (typeof raw === "string") return raw;
  if (typeof raw === "object" && "summary" in raw) {
    const summary = raw.summary;
    return typeof summary === "string" ? summary : undefined;
  }
  return undefined;
}

export function SessionRail({
  instance,
  session,
  runs,
  onClose,
  onDeleted,
  presentation = "rail",
}: {
  instance: string;
  session: SessionDetail;
  runs: readonly StoredRun[];
  onClose: () => void;
  onDeleted: () => void;
  /** "rail": a column beside the conversation. "sheet": the body of a Sheet, which brings its own title and close. */
  presentation?: "rail" | "sheet";
}) {
  const actions = useSessionActions(instance);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState(session.session_name);
  const last = runs.at(-1);
  const metrics = (session as { metrics?: unknown }).metrics;
  const input = metric(metrics, "input_tokens");
  const output = metric(metrics, "output_tokens");
  const total =
    metric(metrics, "total_tokens") ??
    (input !== undefined || output !== undefined ? (input ?? 0) + (output ?? 0) : undefined);
  const summary = summaryText(session);

  const split =
    input !== undefined || output !== undefined
      ? `${formatCount(input ?? 0)} input, ${formatCount(output ?? 0)} output`
      : undefined;

  return (
    <aside
      aria-label="Session"
      className={cn(
        "flex flex-col gap-6 overflow-y-auto",
        presentation === "rail"
          ? "w-80 shrink-0 border-l border-border-subtle bg-inset px-4 pt-4 pb-5"
          : "min-h-0 flex-1",
      )}
    >
      {presentation === "rail" ? (
        <header className="flex items-center justify-between">
          <h2 className="text-[16px] font-medium">Session</h2>
          <Button variant="icon" size="28" aria-label="Close session details" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </header>
      ) : (
        <SheetTitle className="text-[16px] font-medium">Session</SheetTitle>
      )}
      <KeyValueList
        className="text-[13px]"
        items={[
          { key: "session_id", label: "Session ID", value: session.session_id, mono: true },
          { key: "user_id", label: "User ID", value: session.user_id ?? "—", mono: true },
          { key: "started", label: "Started", value: formatWhen(session.created_at) },
          {
            key: "runs",
            label: "Runs",
            value: (
              <span className="tabular-nums">
                {String(runs.length)}
                {last?.status && <span className="text-fg-muted"> · {statusLabel(last.status)}</span>}
              </span>
            ),
          },
          {
            key: "tokens",
            label: "Tokens",
            value: split ? (
              <Tooltip content={split}>
                {/* A button so keyboard users can reach the split too; screen readers hear it in the name. */}
                <button
                  type="button"
                  className="cursor-help tabular-nums underline decoration-[rgb(236_237_239/0.32)] decoration-dotted underline-offset-3"
                >
                  {formatCount(total)}
                  <span className="sr-only"> ({split})</span>
                </button>
              </Tooltip>
            ) : (
              <span className="tabular-nums">{formatCount(total)}</span>
            ),
          },
        ]}
      />
      <section className="flex flex-col gap-2">
        <h3 className="text-[14px] font-medium">Summary</h3>
        <p className="text-[13px] text-fg">
          {summary ?? <span className="text-fg-muted">No summary yet.</span>}
        </p>
      </section>
      <section className="flex flex-col gap-2" aria-label="Files">
        <h3 className="text-[14px] font-medium">Files</h3>
        <SessionArtifacts instance={instance} sessionId={session.session_id} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-[14px] font-medium">Session state</h3>
        <JsonView value={session.session_state ?? {}} label="Session state" />
      </section>
      <footer className="mt-auto flex flex-wrap gap-2">
        <PermissionGate scope="sessions:write" instance={instance}>
          <Button
            size="32"
            variant="outline"
            onClick={() => {
              setName(session.session_name);
              setRenaming(true);
            }}
          >
            Rename session
          </Button>
        </PermissionGate>
        <PermissionGate scope="sessions:delete" instance={instance}>
          <Button
            size="32"
            variant="outline"
            className="text-danger hover:bg-danger/10"
            onClick={() => {
              setDeleting(true);
            }}
          >
            Delete session
          </Button>
        </PermissionGate>
      </footer>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename session</DialogTitle>
            <DialogDescription>The name shows in the session list and in Sessions.</DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              actions.rename.mutate(
                { sessionId: session.session_id, name: name.trim() },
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
            />
            {actions.rename.isError && (
              <p className="text-[12px] text-danger">{describeError(actions.rename.error).reason}</p>
            )}
            <DialogFooter>
              <Button
                type="submit"
                variant="primary"
                size="32"
                disabled={!name.trim() || actions.rename.isPending}
              >
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this session?</DialogTitle>
            <DialogDescription>
              Its {String(runs.length)} {runs.length === 1 ? "run" : "runs"} are deleted on the instance. This
              can't be undone.
            </DialogDescription>
          </DialogHeader>
          {actions.remove.isError && (
            <p className="text-[12px] text-danger">{describeError(actions.remove.error).reason}</p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              size="32"
              onClick={() => {
                setDeleting(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive-outline"
              size="32"
              disabled={actions.remove.isPending}
              onClick={() => {
                actions.remove.mutate(
                  { sessionId: session.session_id },
                  {
                    onSuccess: () => {
                      setDeleting(false);
                      onDeleted();
                    },
                  },
                );
              }}
            >
              Delete session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
