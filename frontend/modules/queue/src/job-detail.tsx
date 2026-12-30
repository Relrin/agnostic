// The job aside: the job's status, the attempts narrative, the failure reason, checkpoints to resume from, and the
// recovery actions (resume, requeue with a forced retry on conflict, cancel) in a footer that stays in view.
import { describeError, type QueueJobDetailOut } from "@agnostic/api";
import { formatRelative } from "@agnostic/core";
import {
  ApiHint,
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
  ErrorState,
  KindLabel,
  LoadingRows,
  RadioCards,
  StatusPill,
  Timeline,
  statusLabel,
  toast,
  type TimelineItem,
} from "@agnostic/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useRef, useState } from "react";

import { FINISHED, isConflict, kindOf, useJobActions, useQueueJob, utcTime } from "./queue-api";

/**
 * A job status in the queue's words: "queued" reads as "Pending", like its tab. `quiet` renders statuses that need
 * no attention (pending, completed, cancelled) as plain text, so failures and pauses stand out in the table.
 */
export function JobStatusText({ status, quiet = false }: { status: string; quiet?: boolean }) {
  const key = status.toLowerCase();
  if (key === "queued")
    return quiet ? (
      <span className="text-[13px] text-fg-muted">Pending</span>
    ) : (
      <StatusPill status="pending" tone="muted" />
    );
  return <StatusPill status={key} quietWhenOk={quiet} />;
}

function Heading({ id, children, hint }: { id: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 id={id} className="text-[14px] font-medium">
        {children}
      </h3>
      {hint}
    </div>
  );
}

export function JobDetail({ instance, jobId }: { instance: string; jobId: string }) {
  const detail = useQueueJob(instance, jobId);
  if (detail.isPending)
    return (
      <DetailAside label={`Job ${jobId}`}>
        <LoadingRows rows={6} label="Loading job" />
      </DetailAside>
    );
  if (detail.isError)
    return (
      <DetailAside label={`Job ${jobId}`}>
        <ErrorState {...describeError(detail.error)} onRetry={() => void detail.refetch()} />
      </DetailAside>
    );
  return <JobView instance={instance} job={detail.data} />;
}

function JobView({ instance, job }: { instance: string; job: QueueJobDetailOut }) {
  const actions = useJobActions(instance, job.id);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [conflict, setConflict] = useState<string | undefined>(undefined);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const kind = kindOf(job.component_type);
  const path = { instance, job_id: job.id };
  const status = job.status.toLowerCase();
  const inFlight = status === "queued" || status === "running";
  const latest = job.checkpoints.find((checkpoint) => checkpoint.is_latest) ?? job.checkpoints.at(-1);
  const selected = job.checkpoints.find((checkpoint) => String(checkpoint.number) === picked) ?? latest;
  const canResume = (kind === "agent" || kind === "team") && job.checkpoints.length > 0;
  const busy = actions.resume.isPending || actions.requeue.isPending || actions.cancel.isPending;
  const encoded = encodeURIComponent(instance);
  const runContent = job.run_content && job.run_content !== job.error ? job.run_content : undefined;

  const attempts: TimelineItem[] = job.attempts.map((attempt, index) => ({
    key: String(index),
    text: attempt.text,
    meta: [utcTime(attempt.at), attempt.detail].filter(Boolean).join(" · ") || undefined,
    state: attempt.state,
  }));

  const fail = (error: unknown) => {
    toast.error(describeError(error).reason);
  };

  const resume = () => {
    if (!selected) return;
    actions.resume.mutate(
      { path, body: { message_index: selected.message_index } },
      {
        onSuccess: () => toast.success(`Resumed ${job.id} from checkpoint ${String(selected.number)}`),
        onError: fail,
      },
    );
  };

  const requeue = (force: boolean) => {
    actions.requeue.mutate(
      { path, body: force ? { force: true } : {} },
      {
        onSuccess: (next) => {
          setConflict(undefined);
          toast.success(
            `Requeued ${job.id}: attempt ${String(next.attempt + 1)} of ${String(next.max_attempts)} with the same run_id`,
          );
        },
        onError: (error) => {
          if (!force && isConflict(error)) setConflict(describeError(error).reason);
          else fail(error);
        },
      },
    );
  };

  const cancel = () => {
    actions.cancel.mutate(
      { path },
      {
        onSuccess: () => {
          setConfirmCancel(false);
          toast.success(`Cancelled ${job.id}`);
        },
        onError: fail,
      },
    );
  };

  const header = (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <JobStatusText status={status} />
        {job.run_status && (
          <span className="text-[13px] text-fg-secondary">
            Run {statusLabel(job.run_status).toLowerCase()}
          </span>
        )}
      </div>
      <h2 className="font-mono text-[16px] font-medium break-all">{job.run_id}</h2>
      <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] text-fg-secondary">
        <span className="flex items-baseline gap-2">
          {job.component_id && <code className="font-mono text-fg">{job.component_id}</code>}
          <KindLabel kind={kind ?? job.component_type ?? "run"} />
        </span>
        {job.user_id && (
          <span>
            User <code className="font-mono text-fg">{job.user_id}</code>
          </span>
        )}
        {job.created_at && <span>Accepted {formatRelative(job.created_at)}</span>}
      </span>
      <span className="flex flex-wrap gap-4 text-[13px]">
        {job.session_id && (
          <Link to={`/i/${encoded}/sessions/${encodeURIComponent(job.session_id)}`}>Open session</Link>
        )}
        <Link to={`/i/${encoded}/traces?run_id=${encodeURIComponent(job.run_id)}`}>View trace</Link>
      </span>
    </>
  );

  const footer = (
    <div className="flex w-full gap-2">
      {canResume && selected && (
        <Button variant="primary" size="36" className="flex-[2]" disabled={busy || inFlight} onClick={resume}>
          Resume from checkpoint {selected.number}
        </Button>
      )}
      <Button
        variant="outline"
        size="36"
        className="flex-1"
        title="Starts over with the same run_id and adds one attempt"
        disabled={busy || inFlight}
        onClick={() => {
          requeue(false);
        }}
      >
        Requeue
      </Button>
      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <Button
          ref={cancelRef}
          variant="destructive-outline"
          size="36"
          className="flex-1"
          disabled={busy || FINISHED.includes(status)}
          onClick={() => {
            setConfirmCancel(true);
          }}
        >
          Cancel
        </Button>
        <DialogContent
          className="max-w-md"
          // The dialog opens from a plain button, not a DialogTrigger, so focus is handed back explicitly.
          onCloseAutoFocus={(event) => {
            if (cancelRef.current && !cancelRef.current.disabled) {
              event.preventDefault();
              cancelRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Cancel {job.run_id}?</DialogTitle>
            <DialogDescription>
              The run stops and the job is marked cancelled; it isn&apos;t retried. The action is audited.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" size="32">
                Keep it
              </Button>
            </DialogClose>
            <Button variant="destructive-outline" size="32" disabled={busy} onClick={cancel}>
              Cancel job
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );

  return (
    <DetailAside
      label={status === "failed" ? `Failed job ${job.id}` : `Job ${job.id}`}
      header={header}
      footer={footer}
    >
      <div className="flex flex-col gap-6">
        <section aria-labelledby={`${job.id}-attempts`} className="flex flex-col gap-3">
          <Heading id={`${job.id}-attempts`}>Attempts</Heading>
          <Timeline label="Attempts" items={attempts} />
        </section>

        {job.error && (
          <section aria-labelledby={`${job.id}-error`} className="flex flex-col gap-2">
            <Heading id={`${job.id}-error`}>Failure reason</Heading>
            <pre className="rounded-control bg-surface p-3 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap text-[var(--danger-pre)]">
              {job.error}
            </pre>
          </section>
        )}

        {runContent && (
          <section aria-labelledby={`${job.id}-content`} className="flex flex-col gap-2">
            <Heading id={`${job.id}-content`}>Run content</Heading>
            <pre className="rounded-control bg-surface p-3 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap text-fg-secondary">
              {runContent}
            </pre>
          </section>
        )}

        {(kind === "agent" || kind === "team" || job.checkpoints_unavailable) && (
          <section aria-labelledby={`${job.id}-checkpoints`} className="flex flex-col gap-2">
            <Heading
              id={`${job.id}-checkpoints`}
              hint={
                kind !== "workflow" && (
                  <ApiHint call={`GET …/runs/${job.run_id}/checkpoints`} scope="queue:operate">
                    <code className="font-mono text-[12px] text-fg-muted">
                      GET …/runs/{job.run_id}/checkpoints
                    </code>
                  </ApiHint>
                )
              }
            >
              Checkpoints
            </Heading>
            {job.checkpoints_unavailable ? (
              <Callout tone="info">{job.checkpoints_unavailable}</Callout>
            ) : job.checkpoints.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No checkpoints were saved for this run.</p>
            ) : (
              <>
                <RadioCards
                  legend={<span className="sr-only">Checkpoint to resume from</span>}
                  value={String(selected?.number ?? "")}
                  onValueChange={setPicked}
                  options={job.checkpoints.map((checkpoint) => ({
                    value: String(checkpoint.number),
                    label: `#${String(checkpoint.number)} ${checkpoint.title}`,
                    description: checkpoint.preview ?? undefined,
                  }))}
                />
                <p className="text-[12px] text-fg-muted">
                  Resuming reuses saved tool results, so earlier tool calls don&apos;t run again. Requeue
                  starts over and calls them again.
                </p>
              </>
            )}
          </section>
        )}

        {conflict && (
          <Callout
            tone="warning"
            title="It failed moments ago"
            action={
              <Button
                size="30"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  requeue(true);
                }}
              >
                Requeue anyway
              </Button>
            }
          >
            {conflict} Its worker may still hold it until lock_grace_seconds pass; requeueing now can run it
            twice.
          </Callout>
        )}
      </div>
    </DetailAside>
  );
}
