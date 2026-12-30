import {
  describeError,
  instancesGetConfigOptions,
  instancesGetHealthOptions,
  instancesGetInstanceOptions,
  instancesListInstancesQueryKey,
  problemCode,
} from "@agnostic/api";
import { formatDateTime, withQueryFn } from "@agnostic/core";
import { Callout, cn, ErrorState, LoadingRows, PageIntro } from "@agnostic/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";

import { ApprovalsSection, NotificationsSection } from "./control-sections";
import {
  AuthorizationSection,
  ConnectionSection,
  DangerZone,
  DatabasesSection,
  InterfacesSection,
  QueueSection,
  TracingSection,
} from "./sections";

/** Sections in nav order; `group` 1 sits under a divider (control-plane settings, not the runtime's). */
export const SECTIONS = [
  { id: "connection", label: "Connection", group: 0 },
  { id: "authorization", label: "Authorization", group: 0 },
  { id: "databases", label: "Databases", group: 0 },
  { id: "interfaces", label: "Interfaces", group: 0 },
  { id: "tracing", label: "Tracing", group: 0 },
  { id: "queue", label: "Queue", group: 0 },
  { id: "danger", label: "Danger zone", group: 0 },
  { id: "approvals", label: "Approvals", group: 1 },
  { id: "notifications", label: "Notifications", group: 1 },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

const CONFIG_SECTIONS: readonly SectionId[] = [
  "authorization",
  "databases",
  "interfaces",
  "tracing",
  "queue",
];

const INFO: Partial<Record<SectionId, ReactNode>> = {
  connection: "Where the control plane reaches this AgentOS, and what it found the last time it checked.",
  authorization:
    "How this runtime checks who is calling. Settings defined in the AgentOS app code are read-only here.",
  interfaces:
    "Where agents are reachable besides this control plane. Defined in the AgentOS app code and read-only here.",
  tracing: "OpenTelemetry spans stored in your database, following OpenInference conventions.",
  queue: "Durable background execution, configured in the AgentOS app code and read-only here.",
};

function isSection(value: string | undefined): value is SectionId {
  return SECTIONS.some((section) => section.id === value);
}

function SettingsNav({ instance, current }: { instance: string; current: SectionId }) {
  return (
    <nav
      aria-label="Settings sections"
      className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-border-subtle px-3 py-2 lg:w-[220px] lg:flex-col lg:overflow-visible lg:border-r lg:border-b-0 lg:py-6"
    >
      {SECTIONS.map((item, index) => {
        const active = item.id === current;
        const divider = index > 0 && SECTIONS[index - 1]?.group !== item.group;
        return (
          <Fragment key={item.id}>
            {divider && (
              <span
                role="separator"
                className="mx-1 w-px shrink-0 self-stretch bg-border-subtle lg:mx-3 lg:my-2 lg:h-px lg:w-auto"
              />
            )}
            <Link
              to={`/i/${encodeURIComponent(instance)}/settings/${item.id}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex h-8 shrink-0 items-center rounded-button px-3 text-[14px] whitespace-nowrap no-underline",
                active ? "bg-track text-fg" : "hover:bg-[rgb(236_237_239/0.04)]",
                !active && (item.id === "danger" ? "text-danger" : "text-fg-secondary hover:text-fg"),
                active && item.id === "danger" && "text-danger",
              )}
            >
              {item.label}
            </Link>
          </Fragment>
        );
      })}
    </nav>
  );
}

/** `/i/:instance/settings/:section`: the instance's connection, trust and the runtime's real `/config`. */
export function SettingsPage() {
  // The app's router isn't registered for type inference in modules, so params are read loosely.
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const ref = params.instance ?? "";
  const section: SectionId = isSection(params.section) ? params.section : "connection";
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const instance = useQuery(withQueryFn(instancesGetInstanceOptions({ path: { instance: ref } })));
  const health = useQuery(withQueryFn(instancesGetHealthOptions({ path: { instance: ref } })));
  const config = useQuery({
    ...withQueryFn(instancesGetConfigOptions({ path: { instance: ref } })),
    enabled: CONFIG_SECTIONS.includes(section),
    retry: false,
  });

  if (instance.isPending) {
    return (
      <div className="w-full px-8 pt-6">
        <LoadingRows rows={6} label="Loading settings" />
      </div>
    );
  }
  if (instance.isError) {
    return (
      <div className="w-full px-8 pt-6">
        <ErrorState reason={describeError(instance.error).reason} onRetry={() => void instance.refetch()} />
      </div>
    );
  }

  const label = SECTIONS.find((item) => item.id === section)?.label ?? "Settings";
  const snapshot = config.data?.fetched_at;

  const configBody = () => {
    if (config.isPending) return <LoadingRows rows={4} label="Loading /config" />;
    if (config.isError) {
      const tone = problemCode(config.error) === "scope_missing" ? "availability" : "danger";
      return <Callout tone={tone}>{describeError(config.error).reason}</Callout>;
    }
    if (!config.data.fetched_at) {
      return (
        <Callout tone="availability">
          No /config snapshot yet. Run Test connection in the Connection section.
        </Callout>
      );
    }
    switch (section) {
      case "databases":
        return <DatabasesSection instance={instance.data} config={config.data} />;
      case "interfaces":
        return (
          <InterfacesSection
            config={config.data}
            mcpEnabled={
              health.data?.capabilities.some((item) => item.name === "mcp" && item.status === "available") ??
              false
            }
          />
        );
      case "tracing":
        return <TracingSection value={config.data.sections.traces} />;
      default:
        return <QueueSection value={config.data.sections.queue} />;
    }
  };

  const body = () => {
    switch (section) {
      case "connection":
        return <ConnectionSection instance={instance.data} capabilities={health.data?.capabilities ?? []} />;
      case "authorization":
        return <AuthorizationSection instance={instance.data} config={config.data} />;
      case "approvals":
        return <ApprovalsSection instance={instance.data} />;
      case "notifications":
        return <NotificationsSection />;
      case "danger":
        return (
          <DangerZone
            instance={instance.data}
            onDeleted={() => {
              void queryClient.invalidateQueries({ queryKey: instancesListInstancesQueryKey() });
              void navigate({ to: "/instances" });
            }}
          />
        );
      default:
        return configBody();
    }
  };

  return (
    <div className="flex min-h-full w-full flex-col lg:flex-row">
      <SettingsNav instance={ref} current={section} />
      <div className="min-w-0 flex-1 px-6 pt-6 pb-10">
        <div className="flex max-w-[820px] flex-col gap-6">
          <PageIntro
            title={label}
            info={INFO[section]}
            infoLabel={`About ${label.toLowerCase()}`}
            meta={
              CONFIG_SECTIONS.includes(section) && section !== "authorization" && snapshot
                ? `From /config, fetched ${formatDateTime(snapshot)}`
                : undefined
            }
            actions={
              section === "queue" ? (
                <Link to={`/i/${encodeURIComponent(ref)}/queue`} className="text-[13px]">
                  Open Queue
                </Link>
              ) : undefined
            }
          />
          {body()}
        </div>
      </div>
    </div>
  );
}
