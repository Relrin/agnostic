// The approval aside: who asked and why, the tool arguments (editable before approving, with the diff the audit log
// records), the decision, and the timeline, which already carries routing, views and the resolution.
import {
  approvalsDecideMutation,
  approvalsGetApprovalOptions,
  describeError,
  type ApprovalDetailOut,
  type DecideOut,
} from "@agnostic/api";
import { formatWhen, toDate, useMe, withQueryFn } from "@agnostic/core";
import {
  ArgsDiff,
  Badge,
  Button,
  Callout,
  Countdown,
  DetailAside,
  ErrorState,
  InfoTip,
  Input,
  JsonView,
  KindLabel,
  LoadingRows,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusPill,
  Textarea,
  Timeline,
  approveLabel,
  cn,
  formatCountdown,
  rejectLabel,
  toast,
  type TimelineItem,
} from "@agnostic/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bot, Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import {
  argText,
  formatAge,
  outcomeText,
  parseArg,
  refreshApprovals,
  sourceName,
  userLabel,
} from "./approvals-api";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 id={id} className="text-[14px] font-medium">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function StatusBadge({ detail }: { detail: ApprovalDetailOut }) {
  if (detail.status === "pending")
    return <Badge tone="warning">{detail.type === "audit" ? "Pending" : "Run paused"}</Badge>;
  return <StatusPill status={detail.status} />;
}

/** "agent" → "Agent"; kinds without an entity colour ("schedule") still read as a capitalised word. */
function sourceKindWord(kind: string | null): string {
  if (!kind) return "Source";
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** The edit form: one row per argument (110px mono label | input); numbers stay numbers. */
function ArgsForm({
  args,
  texts,
  invalid,
  onChange,
}: {
  args: Record<string, unknown>;
  texts: Record<string, string>;
  invalid: readonly string[];
  onChange: (key: string, text: string) => void;
}) {
  const prefix = useId();
  return (
    <div className="grid grid-cols-[110px_1fr] items-center gap-x-3 gap-y-2">
      {Object.entries(args).map(([key, original]) => {
        const id = `${prefix}-${key}`;
        const text = texts[key] ?? argText(original);
        const changed = text !== argText(original);
        const bad = invalid.includes(key);
        return (
          <div key={key} className="contents">
            <label htmlFor={id} className="truncate font-mono text-[12px] text-fg-muted">
              {key}
            </label>
            {typeof original === "boolean" ? (
              <Select
                value={text}
                onValueChange={(value) => {
                  onChange(key, value);
                }}
              >
                <SelectTrigger
                  id={id}
                  className={cn("h-8 font-mono text-[12.5px]", changed && "border-accent")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">true</SelectItem>
                  <SelectItem value="false">false</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <Input
                id={id}
                mono
                type={typeof original === "number" ? "number" : "text"}
                step={typeof original === "number" ? "any" : undefined}
                aria-invalid={bad || undefined}
                className={cn("h-8", changed && !bad && "border-accent")}
                value={text}
                onChange={(event) => {
                  onChange(key, event.target.value);
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function resolutionTitle(detail: ApprovalDetailOut): string {
  const who = detail.resolved_by_name ?? detail.resolved_by ?? "someone";
  switch (detail.status) {
    case "approved":
      return detail.type === "audit" ? `Confirmed by ${who} · audit record` : `Approved by ${who}`;
    case "rejected":
      return `Rejected by ${who}`;
    case "expired":
      return "Expired without a decision";
    case "cancelled":
      return "Cancelled";
    default:
      return "";
  }
}

function Resolution({ detail }: { detail: ApprovalDetailOut }) {
  const changed = detail.args_changed;
  const when = detail.resolved_at ? formatWhen(detail.resolved_at) : undefined;
  let body: ReactNode;
  if (detail.status === "expired") {
    body = detail.expiry_enforced ? (
      <>
        The run was cancelled at <code className="font-mono">expires_at</code>. Consider routing{" "}
        {sourceName(detail)} approvals to a second group.
      </>
    ) : (
      "Expired · the run stays paused until someone continues it from the instance."
    );
  } else if (detail.status === "cancelled") {
    body = "The run was cancelled before anyone decided.";
  } else {
    body = (
      <>
        {detail.note && <span className="block text-fg">“{detail.note}”</span>}
        {detail.type === "audit"
          ? "Audit approvals never block; this record was written after the confirmation step."
          : changed.length
            ? `Edited ${changed.join(", ")} before approving.`
            : "No argument changes."}
        {detail.run_status && detail.status === "approved" && detail.type !== "audit"
          ? ` Run status: ${detail.run_status}.`
          : ""}
      </>
    );
  }
  return (
    <div role="group" aria-label="Resolution" className="flex flex-col gap-1 text-[13px] text-fg-secondary">
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={cn("text-[14px] font-medium", detail.status === "rejected" ? "text-danger" : "text-fg")}
        >
          {resolutionTitle(detail)}
        </span>
        {when && <span className="text-[12px] text-fg-muted">{when}</span>}
      </div>
      <p>{body}</p>
      {changed.length > 0 && detail.status === "approved" && (
        <ArgsDiff before={detail.tool_args} after={{ ...detail.tool_args, ...detail.resolution_data }} />
      )}
    </div>
  );
}

function ResolveForm({
  instance,
  detail,
  edited,
  argsInvalid,
  intent,
  onDecided,
}: {
  instance: string;
  detail: ApprovalDetailOut;
  /** The edited arguments, when they differ from the original. */
  edited: Record<string, unknown> | undefined;
  argsInvalid: boolean;
  intent: "approve" | "reject" | undefined;
  onDecided: (result: DecideOut) => void;
}) {
  const client = useQueryClient();
  const me = useMe();
  const [note, setNote] = useState("");
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const approveRef = useRef<HTMLButtonElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const decide = useMutation({
    ...approvalsDecideMutation(),
    onSuccess: async (data) => {
      onDecided(data);
      await refreshApprovals(client);
    },
    onError: (error) => toast.error(describeError(error).reason),
  });

  // A Slack deep link lands here with the decision preselected: bring it into view, never submit it.
  useEffect(() => {
    if (!intent) return;
    sectionRef.current?.scrollIntoView({ block: "center" });
    (intent === "reject" ? noteRef.current : approveRef.current)?.focus();
  }, [intent]);

  const trimmed = note.trim();
  const tool = detail.tool_name ?? "";
  const send = (decision: "approve" | "reject") => {
    decide.mutate({
      path: { instance, approval_id: detail.id },
      body: {
        decision,
        ...(trimmed ? { note: trimmed } : {}),
        ...(decision === "approve" && edited ? { edited_args: edited } : {}),
      },
    });
  };

  return (
    <div ref={sectionRef} className="flex flex-col gap-2">
      <div className="flex flex-col gap-2">
        <label htmlFor={`${detail.id}-note`} className="text-[14px] font-medium">
          Note (required to reject)
        </label>
        <Textarea
          id={`${detail.id}-note`}
          ref={noteRef}
          rows={2}
          className="min-h-16 font-sans text-[13px]"
          placeholder="Visible to the requester and in the audit log"
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </div>
      <div className="mt-1 flex gap-2">
        <Button
          variant="destructive-outline"
          size="36"
          className={cn("h-10 flex-1", intent === "reject" && "ring-2 ring-danger/50")}
          disabled={!trimmed || decide.isPending}
          onClick={() => {
            send("reject");
          }}
        >
          {rejectLabel(tool)}
        </Button>
        <Button
          ref={approveRef}
          variant="primary"
          size="36"
          className={cn(
            "h-10 flex-[2]",
            intent === "approve" && "ring-2 ring-accent/50 ring-offset-2 ring-offset-rail",
          )}
          disabled={decide.isPending || argsInvalid}
          onClick={() => {
            send("approve");
          }}
        >
          {approveLabel(tool)}
        </Button>
      </div>
      <p className="flex items-center gap-2 text-[12px] text-fg-muted">
        You approve or reject as {me.data?.display_name ?? "yourself"}.
        <InfoTip label="Who can approve" side="top">
          User-isolated callers and scoped service accounts can&apos;t approve or reject; the API answers 404
          even with <code className="font-mono">approvals:write</code>.
        </InfoTip>
      </p>
    </div>
  );
}

function timelineItems(detail: ApprovalDetailOut): TimelineItem[] {
  return detail.timeline.map((entry, index) => {
    const at = entry.at ? formatWhen(entry.at) : undefined;
    const meta = [at, entry.detail].filter(Boolean).join(" · ");
    return { key: String(index), text: entry.text, state: entry.state, ...(meta ? { meta } : {}) };
  });
}

/** Status, expiry, tool and who asked: the aside's fixed header. */
function DetailHeader({ instance, detail }: { instance: string; detail: ApprovalDetailOut }) {
  const pending = detail.status === "pending";
  const expires = toDate(detail.expires_at);
  const encoded = encodeURIComponent(instance);
  const kind = detail.source_kind ?? detail.component_kind;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge detail={detail} />
        {pending && expires && (
          <span className="text-[13px] text-fg-secondary">
            Expires <Countdown target={expires} />
          </span>
        )}
        {detail.status === "expired" && expires && (
          <span className="text-[13px] text-fg-secondary">Expired {formatCountdown(expires)}</span>
        )}
      </div>
      <h2 className="font-mono text-[16px] font-medium break-all">{detail.tool_name ?? detail.id}</h2>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
        <dt>
          <KindLabel kind={sourceKindWord(kind)} className="text-[13px] font-normal" />
        </dt>
        <dd className="truncate font-mono">{sourceName(detail)}</dd>
        <dt className="text-fg-muted">Requested by</dt>
        <dd className="truncate font-mono">{userLabel(detail)}</dd>
        {detail.via && (
          <>
            <dt className="text-fg-muted">Via</dt>
            <dd className="truncate font-mono">{detail.via}</dd>
          </>
        )}
        <dt className="text-fg-muted">Requested</dt>
        <dd className="tabular-nums">{formatAge(detail.created_at)} ago</dd>
        <dt className="text-fg-muted">Type</dt>
        <dd>{detail.type === "audit" ? "Audit · doesn't block the run" : "Blocking"}</dd>
      </dl>
      {(detail.session_id ?? detail.run_id) && (
        <span className="flex flex-wrap gap-4 text-[13px]">
          {detail.session_id && (
            <Link to={`/i/${encoded}/sessions/${encodeURIComponent(detail.session_id)}`}>Open session</Link>
          )}
          {detail.run_id && (
            <Link to={`/i/${encoded}/traces`} search={{ run_id: detail.run_id }}>
              Open trace
            </Link>
          )}
        </span>
      )}
    </>
  );
}

function DetailBody({
  instance,
  detail,
  intent,
}: {
  instance: string;
  detail: ApprovalDetailOut;
  intent: "approve" | "reject" | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [outcome, setOutcome] = useState<DecideOut | undefined>();
  const [texts, setTexts] = useState<Record<string, string>>({});
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  const args = detail.tool_args;
  const parsed = Object.entries(args).map(([key, original]) => {
    const text = texts[key];
    return [key, text === undefined ? { value: original } : parseArg(original, text)] as const;
  });
  const invalid = parsed.filter(([, result]) => result === undefined).map(([key]) => key);
  const edited = Object.fromEntries(parsed.map(([key, result]) => [key, result ? result.value : args[key]]));
  const changed = Object.keys(args).some((key) => JSON.stringify(args[key]) !== JSON.stringify(edited[key]));
  const pending = detail.status === "pending";
  const canEdit = pending && detail.can_resolve && Object.keys(args).length > 0;
  const context = detail.context;

  // The decision buttons unmount once the decision lands; the outcome takes focus so keyboard and screen reader
  // users stay in the aside instead of dropping back to the top of the page.
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  return (
    <div className="flex flex-col gap-6">
      {!pending && <Resolution detail={detail} />}

      {(context.user_message ?? context.agent_message) && (
        <Section title="Context">
          {context.user_message && (
            <div className="rounded-control bg-bubble-user px-3 py-2 text-[13px] whitespace-pre-wrap">
              {context.user_message}
            </div>
          )}
          {context.agent_message && (
            <div className="flex gap-2 px-3 py-2 text-[13px] whitespace-pre-wrap">
              <Bot className="mt-0.5 size-4 shrink-0 text-entity-agent" role="img" aria-label="Agent" />
              <span>{context.agent_message}</span>
            </div>
          )}
        </Section>
      )}

      <Section
        title="Tool arguments"
        action={
          canEdit ? (
            <Button
              variant="outline"
              size="28"
              aria-pressed={editing}
              title="Edited values replace the original arguments and are recorded in the audit log"
              className={cn(editing && "bg-surface-hover")}
              onClick={() => {
                setEditing(!editing);
              }}
            >
              <Pencil aria-hidden />
              {editing ? "Done editing" : "Edit arguments"}
            </Button>
          ) : undefined
        }
      >
        {editing ? (
          <>
            <ArgsForm
              args={args}
              texts={texts}
              invalid={invalid}
              onChange={(key, text) => {
                setTexts((current) => ({ ...current, [key]: text }));
              }}
            />
            {invalid.length > 0 && (
              <p role="alert" className="text-[12px] text-danger">
                {invalid.join(", ")} {invalid.length === 1 ? "doesn't" : "don't"} parse as the original type.
              </p>
            )}
            <ArgsDiff before={args} after={edited} />
            <p className="text-[12px] text-fg-muted">
              Changed values go out as <code className="font-mono">resolution_data</code> and show in the
              audit log as a before/after diff.
            </p>
          </>
        ) : changed ? (
          <>
            <JsonView value={edited} label="Tool arguments" />
            <ArgsDiff before={args} after={edited} />
          </>
        ) : Object.keys(args).length > 0 ? (
          <JsonView value={args} label="Tool arguments" />
        ) : (
          <p className="text-[13px] text-fg-muted">The tool was called without arguments.</p>
        )}
      </Section>

      {outcome && (
        <p
          ref={outcomeRef}
          role="status"
          tabIndex={-1}
          className="rounded-tile border border-accent/30 px-3.5 py-3 text-[13px] outline-none"
        >
          {outcomeText(outcome)}
        </p>
      )}
      {pending &&
        !outcome &&
        (detail.can_resolve ? (
          <section aria-label="Decision">
            <ResolveForm
              instance={instance}
              detail={detail}
              edited={changed ? edited : undefined}
              argsInvalid={invalid.length > 0}
              intent={intent}
              onDecided={setOutcome}
            />
          </section>
        ) : (
          <Callout tone="info" title="You can't approve or reject this one">
            {detail.cannot_resolve_reason ?? "Approving or rejecting needs approvals:write on this instance."}
          </Callout>
        ))}

      {detail.timeline.length > 0 && (
        <Section title="Timeline">
          <Timeline label="Approval timeline" items={timelineItems(detail)} />
        </Section>
      )}
    </div>
  );
}

/** `GET /approvals/{id}` (which records that you viewed it), then the detail in the docked aside. */
export function ApprovalDetail({
  instance,
  approvalId,
  intent,
}: {
  instance: string;
  approvalId: string;
  intent: "approve" | "reject" | undefined;
}) {
  const detail = useQuery(
    withQueryFn(approvalsGetApprovalOptions({ path: { instance, approval_id: approvalId } })),
  );
  if (detail.isPending)
    return (
      <DetailAside label="Approval details">
        <LoadingRows rows={6} label="Loading approval" />
      </DetailAside>
    );
  if (detail.isError)
    return (
      <DetailAside label="Approval details">
        <ErrorState {...describeError(detail.error)} onRetry={() => void detail.refetch()} />
      </DetailAside>
    );
  return (
    <DetailAside label="Approval details" header={<DetailHeader instance={instance} detail={detail.data} />}>
      <DetailBody instance={instance} detail={detail.data} intent={intent} />
    </DetailAside>
  );
}
