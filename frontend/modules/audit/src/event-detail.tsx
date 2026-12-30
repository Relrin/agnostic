// The event aside, docked beside the list: a "Denied" chip, the action, a one-sentence summary and deep links up
// top; then why a denial happened (with, for admins or the person denied, a way to temporary access), the
// request's fields, and what changed.
import {
  accessExplain,
  auditGetEventOptions,
  describeError,
  type AuditEventOut,
  type ExplanationOut,
  type InstanceOut,
} from "@agnostic/api";
import { GeneratedText } from "@agnostic/assistant";
import { useCan, useInstances, useMe, withQueryFn } from "@agnostic/core";
import {
  ArgsDiff,
  Avatar,
  Badge,
  Button,
  DetailAside,
  ErrorState,
  JsonView,
  KeyValueList,
  LoadingRows,
  ScopeDiff,
  cn,
} from "@agnostic/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { AccessDialog, type AccessMode } from "./access-dialog";
import {
  SOURCE_LABELS,
  avatarKind,
  diffView,
  eventLinks,
  isMachine,
  responseText,
  scopesToGrant,
} from "./audit-api";

/** Granting temporary access needs the same scope as editing bindings. */
const GRANT_SCOPE = "org:roles:write";

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-2", className)}>
      <h3 id={id} className="text-[14px] font-medium">
        {title}
      </h3>
      {children}
    </section>
  );
}

function DiffSection({ event }: { event: AuditEventOut }) {
  const instances = useInstances();
  const view = diffView(event.diff);
  if (!view) return null;
  // Explanations run against an instance; org-wide events use the first one the person can reach.
  const instance = event.instance_id ?? instances.data?.[0]?.id;
  return (
    <Section title={view.title ?? "Changes"}>
      <div className="rounded-control border border-border-subtle bg-inset px-3 py-2">
        {view.kind === "lines" ? (
          <ScopeDiff lines={view.lines} label={view.title ?? "Changes"} />
        ) : view.kind === "args" ? (
          <ArgsDiff before={view.before} after={view.after} />
        ) : (
          <JsonView value={view.value} label={view.title ?? "Changes"} />
        )}
      </div>
      {view.kind !== "json" && view.note && <p className="text-[12px] text-fg-muted">{view.note}</p>}
      {instance && (
        <GeneratedText
          instance={instance}
          action="Summarize this change"
          label="Generated summary"
          request={{ kind: "audit.diff", subject: { event_id: event.id } }}
        />
      )}
    </Section>
  );
}

/** The explain engine's answer for the scope that was missing, as the actor. */
function useExplanation(event: AuditEventOut, enabled: boolean) {
  const scope = scopesToGrant(event)[0];
  const kind = event.actor.kind;
  const canExplain = enabled && Boolean(scope) && (kind === "user" || kind === "service_account");
  return useQuery<ExplanationOut>({
    queryKey: ["audit", "explain", event.id],
    queryFn: async () =>
      (
        await accessExplain({
          body: {
            user_id: event.actor.id,
            principal_kind: kind === "service_account" ? "service_account" : "user",
            display_name: event.actor.display,
            scope: scope ?? null,
            instance: event.instance_id,
            action: event.action,
          },
          throwOnError: true,
        })
      ).data,
    enabled: canExplain,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

function WhyDenied({ event, instanceName }: { event: AuditEventOut; instanceName: string | undefined }) {
  const me = useMe();
  const canGrant = useCan(GRANT_SCOPE).allowed === true;
  const explanation = useExplanation(event, true);
  const [mode, setMode] = useState<AccessMode | undefined>(undefined);
  const missing = scopesToGrant(event);
  const own = me.data?.id === event.actor.id;
  const offer: AccessMode | undefined = event.can_request_access
    ? canGrant
      ? "grant"
      : own
        ? "request"
        : undefined
    : undefined;
  const alternatives = explanation.data?.alternatives ?? [];
  const reason =
    event.denial_reason ??
    explanation.data?.explanation ??
    (explanation.isPending && explanation.fetchStatus !== "idle"
      ? undefined
      : `${event.resource_display ?? "This request"} needed ${missing.join(", ") || "a scope the caller doesn't hold"}${
          instanceName ? ` on ${instanceName}` : ""
        }.`);

  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 text-[13px]">
      <h3 id={headingId} className="text-[14px] font-medium">
        Why it was denied
      </h3>
      {reason ? (
        <p className="text-fg">
          {reason.split("`").map((part, index) =>
            index % 2 === 1 ? (
              <code key={index} className="font-mono text-[12px]">
                {part}
              </code>
            ) : (
              part
            ),
          )}
        </p>
      ) : (
        <LoadingRows rows={1} label="Explaining the denial" />
      )}
      {alternatives.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-[12px] text-fg-muted">It would be allowed with</span>
          <ul aria-label="Would be allowed with" className="flex flex-col gap-0.5">
            {alternatives.map((alternative) => (
              <li key={`${alternative.kind}:${alternative.label}`} className="text-fg-secondary">
                {alternative.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      {offer && (
        <div className="pt-1">
          <Button
            variant="subtle"
            size="32"
            onClick={() => {
              setMode(offer);
            }}
          >
            {offer === "grant" ? "Grant temporary access…" : "Request access"}
          </Button>
        </div>
      )}
      {mode && (
        <AccessDialog
          mode={mode}
          event={event}
          instanceName={instanceName}
          open
          onOpenChange={(open) => {
            if (!open) setMode(undefined);
          }}
        />
      )}
    </section>
  );
}

function ActorValue({ event }: { event: AuditEventOut }) {
  const machine = isMachine(event.actor.kind);
  return (
    <span className="flex items-start gap-2">
      <Avatar
        id={event.actor.id}
        name={event.actor.display}
        kind={avatarKind(event.actor.kind)}
        size={20}
        className="mt-px"
      />
      <span className="min-w-0">
        <span className={cn("block", machine && "font-mono text-[12px]")}>{event.actor.display}</span>
        {event.actor.id !== event.actor.display && (
          <span className="block font-mono text-[12px] text-fg-muted">{event.actor.id}</span>
        )}
      </span>
    </span>
  );
}

/** Chip, action, summary and links: what the event was, before any of its detail. */
function EventHeader({ event, instance }: { event: AuditEventOut; instance: InstanceOut | undefined }) {
  const links = eventLinks(event, instance?.slug);
  return (
    <>
      {event.decision === "denied" && (
        <Badge tone="danger" className="self-start">
          Denied
        </Badge>
      )}
      <h2 className="font-mono text-[16px] font-medium break-all">{event.action}</h2>
      <p className="text-[13px] text-fg-secondary">{event.summary}</p>
      {links.length > 0 && (
        <nav aria-label="Related" className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
          {links.map((link) => (
            <Link key={link.key} to={link.to} search={link.search} className="inline-flex items-center gap-1">
              {link.label}
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}

function EventBody({ event, instance }: { event: AuditEventOut; instance: InstanceOut | undefined }) {
  const instanceName = instance?.slug ?? event.instance_id ?? undefined;
  const fields = [
    { key: "time", label: "Time (UTC)", value: event.occurred_at, mono: true },
    { key: "request", label: "Request ID", value: event.request_id ?? "—", mono: true },
    { key: "actor", label: "Actor", value: <ActorValue event={event} /> },
    { key: "via", label: "Via", value: event.via },
    { key: "ip", label: "IP", value: event.ip ?? "—", mono: true },
    { key: "client", label: "Client", value: event.client ?? "—" },
    {
      key: "source",
      label: "Source",
      value: (
        <>
          {SOURCE_LABELS[event.source]}
          {event.source_event_id && (
            <span className="block font-mono text-[12px] text-fg-muted">{event.source_event_id}</span>
          )}
        </>
      ),
    },
    {
      key: "resource",
      label: "Resource",
      value: event.resource_display ?? event.resource_id ?? "—",
      mono: true,
    },
    { key: "where", label: "Instance", value: instanceName ?? "org", mono: true },
    ...(event.scope_checked
      ? [{ key: "scope", label: "Scope checked", value: event.scope_checked, mono: true }]
      : []),
    ...(event.response_status !== null
      ? [{ key: "response", label: "Response", value: responseText(event.response_status) }]
      : []),
    ...(event.hash ? [{ key: "hash", label: "Hash", value: event.hash, mono: true }] : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      {event.decision === "denied" && <WhyDenied event={event} instanceName={instanceName} />}
      <KeyValueList
        className="grid-cols-[110px_minmax(0,1fr)] gap-x-3 text-[13px]"
        items={fields.map((field) => ({ ...field, value: field.value ?? "—" }))}
      />
      <DiffSection event={event} />
    </div>
  );
}

/** The aside for the selected event: from the loaded page when it's there, `GET /audit/events/{id}` otherwise. */
export function EventDetail({
  eventId,
  loaded,
  listSettled,
  instances,
}: {
  eventId: string;
  loaded: AuditEventOut | undefined;
  /** The list has answered: an event that isn't on the loaded pages is fetched on its own. */
  listSettled: boolean;
  instances: readonly InstanceOut[] | undefined;
}) {
  const fetched = useQuery({
    ...withQueryFn(auditGetEventOptions({ path: { event_id: eventId } })),
    enabled: !loaded && listSettled,
  });
  const event = loaded ?? fetched.data;
  const instance = event?.instance_id ? instances?.find((item) => item.id === event.instance_id) : undefined;
  // One aside for loading and loaded, so it keeps its place (and anything holding on to it) as the event arrives.
  return (
    <DetailAside
      label="Event details"
      header={event ? <EventHeader event={event} instance={instance} /> : undefined}
    >
      {event ? (
        <EventBody event={event} instance={instance} />
      ) : (
        <div aria-busy={fetched.isPending}>
          {fetched.isError && listSettled ? (
            <ErrorState {...describeError(fetched.error)} onRetry={() => void fetched.refetch()} />
          ) : (
            <LoadingRows rows={6} label="Loading event" />
          )}
        </div>
      )}
    </DetailAside>
  );
}
