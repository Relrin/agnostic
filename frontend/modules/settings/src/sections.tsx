// Instance settings sections (/i/:instance/settings/:section).
import {
  describeError,
  gatewayFetch,
  instancesDeleteInstanceMutation,
  instancesGetConfigQueryKey,
  instancesGetInstanceQueryKey,
  instancesGetKeysOptions,
  instancesGetKeysQueryKey,
  instancesListInstancesQueryKey,
  instancesRotateKeysMutation,
  instancesTestInstanceMutation,
  instancesUpdateInstanceMutation,
  instancesVerifyTokenMutation,
  type CapabilityOut,
  type ConfigOut,
  type InstanceOut,
} from "@agnostic/api";
import { PermissionGate, formatDateTime, useCan, withQueryFn } from "@agnostic/core";
import {
  Badge,
  Button,
  buttonVariants,
  Callout,
  cn,
  CodeBlock,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  InfoTip,
  Input,
  LoadingRows,
  NativeSelect,
  StatusPill,
  StepList,
  Switch,
  Textarea,
  type Environment,
} from "@agnostic/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import { ClientCertificateCard, NetworkCard } from "./network-section";

function Card({ title, children, action }: { title: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-card border border-border-subtle bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-[14px] font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A plain section (no card) under the page h1: a 14px heading, an optional (i) and actions. */
function Section({
  title,
  info,
  action,
  children,
}: {
  title: string;
  info?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={id} className="text-[14px] font-medium">
          {title}
        </h2>
        {info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}
        {action && <div className="ml-auto flex flex-wrap gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(140px,max-content)_1fr] gap-x-6 gap-y-2 text-[13px]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-fg-muted">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function useInvalidateInstance(instance: InstanceOut) {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({
      queryKey: instancesGetInstanceQueryKey({ path: { instance: instance.slug } }),
    });
    await queryClient.invalidateQueries({ queryKey: instancesListInstancesQueryKey() });
  };
}

const ENVIRONMENTS: { value: Environment; label: string }[] = [
  { value: "production", label: "Production" },
  { value: "staging", label: "Staging" },
  { value: "development", label: "Development" },
];

function sentence(word: string): string {
  const text = word.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function ConnectionSection({
  instance,
  capabilities,
}: {
  instance: InstanceOut;
  capabilities: readonly CapabilityOut[];
}) {
  const invalidate = useInvalidateInstance(instance);
  const test = useMutation({ ...instancesTestInstanceMutation(), onSuccess: invalidate });
  const update = useMutation({ ...instancesUpdateInstanceMutation(), onSuccess: invalidate });
  const [name, setName] = useState(instance.display_name);
  const [endpoint, setEndpoint] = useState(instance.endpoint_url);
  const [env, setEnv] = useState<Environment>(instance.env_tag);
  const dirty =
    name !== instance.display_name || endpoint !== instance.endpoint_url || env !== instance.env_tag;
  const testButton = (
    <Button
      variant="outline"
      disabled={test.isPending}
      onClick={() => {
        test.mutate({ path: { instance: instance.id } });
      }}
    >
      {test.isPending ? "Testing…" : "Test connection"}
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PermissionGate scope="os:write">
        <form
          aria-label="Connection details"
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            update.mutate({
              path: { instance: instance.id },
              body: { display_name: name, endpoint_url: endpoint, env_tag: env, version: instance.version },
            });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name">
              {({ id }) => (
                <Input
                  id={id}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              )}
            </Field>
            <Field label="Environment tag">
              {({ id }) => (
                <NativeSelect
                  id={id}
                  value={env}
                  onChange={(event) => {
                    setEnv(event.target.value as Environment);
                  }}
                >
                  {ENVIRONMENTS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </div>
          <Field label="Endpoint URL">
            {({ id }) => (
              <Input
                id={id}
                mono
                type="url"
                value={endpoint}
                onChange={(event) => {
                  setEndpoint(event.target.value);
                }}
              />
            )}
          </Field>
          {update.error && <Callout tone="danger">{describeError(update.error).reason}</Callout>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={!dirty || update.isPending}>
              Save connection
            </Button>
            {testButton}
          </div>
        </form>
      </PermissionGate>

      <Card title="Status">
        <Facts
          rows={[
            ["Status", <StatusPill key="s" status={instance.status} />],
            [
              "Endpoint",
              <span key="e" className="font-mono text-[12.5px]">
                {instance.endpoint_url}
              </span>,
            ],
            [
              "AgentOS ID",
              <span key="o" className="font-mono text-[12.5px]">
                {instance.os_id ?? "—"}
              </span>,
            ],
            ["Version", instance.agno_version ? `agno ${instance.agno_version}` : "—"],
            ["Latency", instance.latency_ms === null ? "—" : `${String(instance.latency_ms)} ms`],
            ["Last seen", instance.last_seen_at ? formatDateTime(instance.last_seen_at) : "Never"],
            [
              "TLS",
              (instance.tls_verify
                ? instance.has_ca_bundle
                  ? "Verified (custom CA)"
                  : "Verified"
                : "Not verified") + (instance.has_client_certificate ? ", client certificate" : ""),
            ],
            [
              "Browsers",
              instance.network_mode === "direct" ? `Direct (${instance.browser_url})` : "Through the gateway",
            ],
          ]}
        />
        {instance.version_drift && (
          <Callout tone="warning" title={`${instance.version_drift} detected`}>
            Re-validate Studio contracts and the gateway&apos;s route policies against the new version.
          </Callout>
        )}
        {test.data && <StepList steps={test.data.steps} />}
        {test.error && <Callout tone="danger">{describeError(test.error).reason}</Callout>}
      </Card>

      <NetworkCard instance={instance} />
      <ClientCertificateCard instance={instance} />

      <Card title="Capabilities">
        {capabilities.length === 0 ? (
          <p className="text-[13px] text-fg-secondary">
            Run Test connection to detect what this runtime supports.
          </p>
        ) : (
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {capabilities.map((capability) => (
              <li key={capability.name} className="flex items-center justify-between gap-3 text-[13px]">
                <span title={capability.detail || undefined}>{capability.label}</span>
                {capability.status === "available" ? (
                  <span className="text-fg-muted">Available</span>
                ) : (
                  <Badge tone={capability.status === "disabled" ? "muted" : "outline"}>
                    {sentence(capability.status)}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const MODES: { id: Exclude<InstanceOut["auth_mode"], "unknown">; label: string; body: string }[] = [
  {
    id: "jwt",
    label: "JWT",
    body: "Verifies signed tokens and enforces scopes per endpoint. Every call carries a short-lived token with the person's scopes.",
  },
  {
    id: "security_key",
    label: "Security key",
    body: "One shared key: no per-user permissions. Only Instance admins can use this runtime.",
  },
  {
    id: "none",
    label: "None (local development only)",
    body: "Open access with no credentials. Only Owners and Administrators can use it.",
  },
];

/** The runtime's authentication mode as a radio group that only shows: the mode is set in the AgentOS app code. */
function ModeDisplay({ mode }: { mode: InstanceOut["auth_mode"] }) {
  const current = MODES.find((item) => item.id === mode);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span id="auth-mode-label" className="text-[14px] font-medium">
          Authentication mode
        </span>
        <InfoTip label="About the authentication mode">
          Read from the runtime&apos;s /info. Change it in the AgentOS app code and redeploy.
        </InfoTip>
      </div>
      <ul aria-labelledby="auth-mode-label" className="flex flex-wrap gap-x-6 gap-y-2">
        {MODES.map((item) => {
          const selected = item.id === mode;
          return (
            <li
              key={item.id}
              aria-current={selected ? "true" : undefined}
              title={item.body}
              className={cn("flex items-center gap-2 text-[14px]", !selected && "text-fg-secondary")}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-4 place-items-center rounded-full border",
                  selected ? "border-accent" : "border-border-strong",
                )}
              >
                {selected && <span className="size-2 rounded-full bg-accent" />}
              </span>
              {item.label}
              {selected && <span className="sr-only">(current mode)</span>}
            </li>
          );
        })}
      </ul>
      <p className="text-[13px] text-fg-secondary">
        {current ? current.body : "Unknown until Test connection reads the mode from /info."}
      </p>
    </div>
  );
}

function Flag({
  on,
  label,
  code,
  note,
}: {
  on: boolean | null;
  label: string;
  code: string;
  note?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className={cn(
          "relative mt-0.5 h-5 w-8 shrink-0 rounded-full",
          on ? "bg-accent" : "bg-border-strong",
          on === null && "opacity-50",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-4 rounded-full",
            on ? "left-3.5 bg-accent-fg" : "left-0.5 bg-fg-secondary",
          )}
        />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px]">
          {label}
          <code className="font-mono text-[12px] text-fg-muted">{code}</code>
          <span className="sr-only">{on === null ? "unknown" : on ? "on" : "off"}</span>
        </span>
        {note && <span className="text-[12px] text-fg-muted">{note}</span>}
      </div>
    </div>
  );
}

/** What the runtime enforces, as set in its code: read-only here. */
function Enforcement({ instance, config }: { instance: InstanceOut; config: ConfigOut | undefined }) {
  const enforced =
    config?.authorization_enabled ?? (instance.auth_mode === "unknown" ? null : instance.auth_mode === "jwt");
  const excluded = config?.excluded_route_paths ?? null;
  return (
    <Section
      title="Enforcement"
      info="Set in the AgentOS app code and read-only here. Change them in code and redeploy."
    >
      <div className="flex flex-col gap-4">
        <Flag
          on={enforced}
          label="Enforce scopes"
          code={`authorization=${enforced ? "True" : "False"}`}
          note="Missing credentials return 401 and missing scopes 403. Agent, agent team and workflow lists are filtered to what the caller can see."
        />
        <Flag
          on={instance.user_isolation}
          label="User isolation"
          code={`user_isolation=${instance.user_isolation ? "True" : "False"}`}
          note={
            instance.user_isolation
              ? "Sessions, memories and learnings are scoped to the caller's user ID. Instance admins still see every user's data."
              : "Anyone with sessions:read sees every session."
          }
        />
        <div className="flex flex-col gap-2">
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px]">
            Routes without auth
            <code className="font-mono text-[12px] text-fg-muted">excluded_route_paths</code>
          </span>
          {excluded === null ? (
            <span className="text-[13px] text-fg-muted">
              This runtime doesn&apos;t report them in /config.
            </span>
          ) : excluded.length === 0 ? (
            <span className="text-[13px] text-fg-muted">None</span>
          ) : (
            <ul aria-label="Routes without auth" className="flex flex-wrap gap-3">
              {excluded.map((path) => (
                <li key={path}>
                  <code className="font-mono text-[12px]">{path}</code>
                </li>
              ))}
            </ul>
          )}
          <span className="text-[12px] text-fg-muted">
            Slack, Telegram and WhatsApp webhooks are also excluded; they verify their own signatures.
          </span>
        </div>
      </div>
    </Section>
  );
}

export function AuthorizationSection({
  instance,
  config,
}: {
  instance: InstanceOut;
  /** The /config snapshot when it could be read; enforcement falls back to what /info said. */
  config?: ConfigOut | undefined;
}) {
  const queryClient = useQueryClient();
  const keys = useQuery(withQueryFn(instancesGetKeysOptions({ path: { instance: instance.id } })));
  const rotate = useMutation({
    ...instancesRotateKeysMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(instancesGetKeysQueryKey({ path: { instance: instance.id } }), data);
    },
  });
  const verify = useMutation(instancesVerifyTokenMutation());
  const invalidate = useInvalidateInstance(instance);
  const elevation = useMutation({ ...instancesUpdateInstanceMutation(), onSuccess: invalidate });
  const [token, setToken] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [activating, setActivating] = useState(false);
  const tokenField = useRef<HTMLTextAreaElement>(null);
  const staged = keys.data?.keys.some((key) => key.status === "next") ?? false;
  const active = keys.data?.keys.find((key) => key.status === "active");

  return (
    <div className="flex flex-col gap-8">
      <ModeDisplay mode={instance.auth_mode} />

      <Section
        title="JWT verification"
        action={
          <PermissionGate scope="os:keys:rotate">
            {staged ? (
              <>
                <Button
                  size="32"
                  variant="outline"
                  onClick={() => {
                    rotate.mutate({ path: { instance: instance.id }, body: { action: "cancel" } });
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="32"
                  variant="primary"
                  onClick={() => {
                    setActivating(true);
                  }}
                >
                  Activate next key
                </Button>
              </>
            ) : (
              <Button
                size="32"
                variant="outline"
                onClick={() => {
                  rotate.mutate({ path: { instance: instance.id }, body: { action: "stage" } });
                }}
              >
                Rotate key pair
              </Button>
            )}
          </PermissionGate>
        }
      >
        {keys.isPending ? (
          <LoadingRows rows={2} label="Loading keys" />
        ) : keys.isError ? (
          <Callout tone="danger">{describeError(keys.error).reason}</Callout>
        ) : (
          <>
            <Facts
              rows={[
                ["Algorithm", active?.alg ?? "—"],
                [
                  "Verification key",
                  active ? (
                    <span key="k" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <code className="font-mono text-[12px] [overflow-wrap:anywhere]">{active.kid}</code>
                      <span className="text-fg-muted">
                        Generated in the control plane on {formatDateTime(active.created_at)}
                      </span>
                    </span>
                  ) : (
                    "No active key"
                  ),
                ],
                ["Token source", "Authorization header (Bearer)"],
                [
                  "Issuer",
                  <span key="i" className="font-mono text-[12.5px]">
                    {keys.data.issuer}
                  </span>,
                ],
                [
                  "Audience",
                  <span key="a" className="font-mono text-[12.5px]">
                    {keys.data.audience}
                  </span>,
                ],
                [
                  "JWKS",
                  <a key="j" className="font-mono text-[12.5px]" href={keys.data.jwks_path}>
                    {keys.data.jwks_path}
                  </a>,
                ],
              ]}
            />
            {keys.data.keys
              .filter((key) => key.status !== "active")
              .map((key) => (
                <div key={key.kid} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <Badge tone="warning">{sentence(key.status)} key</Badge>
                  <code className="font-mono text-[12px] text-fg-secondary">{key.kid}</code>
                  <a
                    className="ml-auto text-[13px]"
                    download={`${instance.slug}-${key.status}.pem`}
                    href={pemHref(key.public_pem)}
                  >
                    Download next public key
                  </a>
                </div>
              ))}
            <p className="text-[12.5px] text-fg-secondary">{keys.data.rotation_note}</p>
            <div className="flex flex-wrap gap-2">
              {active && (
                <a
                  className={buttonVariants({ variant: "outline", size: "32" })}
                  download={`${instance.slug}-active.pem`}
                  href={pemHref(active.public_pem)}
                >
                  Download public key
                </a>
              )}
              <Button
                size="32"
                variant="outline"
                aria-expanded={verifying}
                aria-controls="verify-token"
                onClick={() => {
                  const next = !verifying;
                  setVerifying(next);
                  // The form appears below the button; move there so keyboard users land in the field.
                  if (next) requestAnimationFrame(() => tokenField.current?.focus());
                }}
              >
                Verify a token
              </Button>
            </div>
            {keys.data.env_snippet && <CodeBlock title="Runtime environment" code={keys.data.env_snippet} />}
            {keys.data.python_snippet && <CodeBlock title="app.py" code={keys.data.python_snippet} />}
          </>
        )}
        {rotate.error && <Callout tone="danger">{describeError(rotate.error).reason}</Callout>}
        {verifying && (
          <div id="verify-token" className="flex flex-col gap-3 rounded-card border border-border-subtle p-4">
            <Field
              label="JWT"
              hint="Paste a token to check its signature, audience and expiry against this instance's keys."
            >
              {({ id, describedBy }) => (
                <Textarea
                  ref={tokenField}
                  id={id}
                  aria-describedby={describedBy}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                  }}
                />
              )}
            </Field>
            <div>
              <Button
                size="32"
                disabled={token.length < 10 || verify.isPending}
                onClick={() => {
                  verify.mutate({ path: { instance: instance.id }, body: { token: token.trim() } });
                }}
              >
                Verify
              </Button>
            </div>
            {verify.data && (
              <Callout
                tone={verify.data.valid ? "insight" : "danger"}
                title={verify.data.valid ? "Valid" : "Not valid"}
              >
                {verify.data.error ??
                  `Signed with ${verify.data.key_status ?? "an unknown"} key ${verify.data.kid ?? ""}`}
                {verify.data.claims && (
                  <CodeBlock title="Claims" code={JSON.stringify(verify.data.claims, null, 2)} />
                )}
              </Callout>
            )}
          </div>
        )}
        <Dialog open={activating} onOpenChange={setActivating}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Activate the next key?</DialogTitle>
              <DialogDescription>
                Tokens are signed with the next key from now on. The runtime must already trust it: save the
                JWKS document as its <code className="font-mono">JWT_JWKS_FILE</code> and restart it first, or
                it refuses every request until you do.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="ghost"
                onClick={() => {
                  setActivating(false);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={rotate.isPending}
                onClick={() => {
                  setActivating(false);
                  rotate.mutate({ path: { instance: instance.id }, body: { action: "activate" } });
                }}
              >
                Activate next key
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Section>

      <Enforcement instance={instance} config={config} />

      <Section title="Delegated elevation">
        <PermissionGate
          scope="os:write"
          fallback={
            <p className="text-[13px] text-fg-secondary">
              {instance.elevation_enabled
                ? "On: people with approvals:write can decide approvals of other people's runs."
                : "Off: only Instance admins can decide approvals of other people's runs."}
            </p>
          }
        >
          <Switch
            size="md"
            checked={instance.elevation_enabled}
            disabled={elevation.isPending}
            onCheckedChange={(checked) => {
              elevation.mutate({
                path: { instance: instance.id },
                body: { elevation_enabled: checked, version: instance.version },
              });
            }}
            label="Let typed actions act as Instance admin for one request"
            description={
              <>
                Inline approval decisions resolve and continue other people&apos;s runs with a single-use,
                60-second <code className="font-mono">agent_os:admin</code> token whose subject is the person
                deciding. The control plane checks <code className="font-mono">approvals:write</code> first
                and audits every use as <code className="font-mono">gateway.elevated</code>. Off: only
                Instance admins can decide approvals of other people&apos;s runs.
              </>
            }
          />
        </PermissionGate>
        {elevation.error && <Callout tone="danger">{describeError(elevation.error).reason}</Callout>}
      </Section>
    </div>
  );
}

function pemHref(pem: string): string {
  return `data:application/x-pem-file;charset=utf-8,${encodeURIComponent(pem)}`;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const DOMAIN_LABEL: Record<string, string> = {
  session: "Sessions",
  memory: "Memory",
  knowledge: "Knowledge",
  learning: "Learnings",
  evals: "Evals",
  metrics: "Metrics",
  traces: "Traces",
  company: "Company",
  filesystem: "Files",
};

export function DatabasesSection({ instance, config }: { instance: InstanceOut; config: ConfigOut }) {
  const queryClient = useQueryClient();
  const migrate = useMutation({
    mutationFn: async (target: string) => {
      const response = await gatewayFetch(instance.slug, `databases/${encodeURIComponent(target)}/migrate`, {
        method: "POST",
      });
      return (await response.json()) as unknown;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: instancesGetConfigQueryKey({ path: { instance: instance.slug } }),
      });
    },
  });
  const databases = config.database_details;
  if (databases.length === 0)
    return <EmptyState title="No databases">This runtime reports no databases.</EmptyState>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-fg-secondary">
          AgentOS doesn&apos;t report schema versions, so Migrate is offered for every database. Migrating an
          up-to-date database changes nothing.
        </p>
        <PermissionGate scope="config:write" instance={instance.slug}>
          <Button
            size="32"
            variant="primary"
            disabled={migrate.isPending}
            onClick={() => {
              migrate.mutate("all");
            }}
          >
            Migrate all
          </Button>
        </PermissionGate>
      </div>
      <ul className="flex flex-col divide-y divide-border-subtle rounded-card border border-border-subtle bg-surface">
        {databases.map((db) => (
          <li key={db.id} className="flex flex-col gap-2 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <code className="font-mono text-[14px] font-medium">{db.id}</code>
              {db.os_database && <span className="text-[13px] text-fg-secondary">OS database</span>}
              {db.domains.length > 0 && (
                <span className="text-[13px] text-fg-secondary">
                  {db.domains.map((domain) => DOMAIN_LABEL[domain] ?? sentence(domain)).join(", ")}
                </span>
              )}
              <PermissionGate scope="config:write" instance={instance.slug}>
                <Button
                  className="ml-auto"
                  size="32"
                  variant="outline"
                  aria-label={`Migrate ${db.id}`}
                  disabled={migrate.isPending}
                  onClick={() => {
                    migrate.mutate(db.id);
                  }}
                >
                  Migrate
                </Button>
              </PermissionGate>
            </div>
            {db.tables.length > 0 && (
              <ul aria-label={`Tables in ${db.id}`} className="flex flex-wrap gap-x-3 gap-y-1">
                {db.tables.map((table) => (
                  <li key={table}>
                    <code className="font-mono text-[12px] text-fg-muted">{table}</code>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {migrate.isSuccess && <Callout tone="insight">Migration finished.</Callout>}
      {migrate.error && <Callout tone="danger">{describeError(migrate.error).reason}</Callout>}
    </div>
  );
}

/** Every interface AgentOS can serve, so an unconfigured one is visible as such rather than missing. */
const KNOWN_INTERFACES = [
  { type: "slack", name: "Slack", prefix: "/slack", note: "Webhook signatures verified" },
  { type: "telegram", name: "Telegram", prefix: "/telegram", note: "Webhook secret verified" },
  { type: "whatsapp", name: "WhatsApp", prefix: "/whatsapp", note: "Webhook signatures verified" },
  {
    type: "a2a",
    name: "A2A",
    prefix: "/a2a",
    note: "Agent cards for agents, agent teams and workflows, using their read and run scopes",
  },
  {
    type: "agui",
    name: "AG-UI",
    prefix: "/agui",
    note: "Needs agents:run or teams:run for the whole resource type",
  },
  { type: "mcp", name: "MCP", prefix: "/mcp", note: "Model Context Protocol server for this OS" },
] as const;

function nonEmpty(value: string | undefined): string | undefined {
  return value === "" ? undefined : value;
}

function interfaceType(value: string): string {
  return value.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
}

export function InterfacesSection({
  config,
  mcpEnabled,
}: {
  config: ConfigOut;
  /** From the capability probe: MCP isn't listed in /config's interfaces. */
  mcpEnabled: boolean;
}) {
  const configured = new Map<string, string>();
  config.interfaces.forEach((entry, index) => {
    const record = asRecord(entry) ?? {};
    const type = typeof record.type === "string" ? record.type : `interface-${String(index + 1)}`;
    configured.set(interfaceType(type), typeof record.route === "string" ? record.route : "");
  });
  const known = new Set<string>(KNOWN_INTERFACES.map((item) => item.type));
  const rows = [
    ...KNOWN_INTERFACES.map((item) => {
      const on = item.type === "mcp" ? mcpEnabled || configured.has("mcp") : configured.has(item.type);
      return {
        key: item.type,
        name: item.name,
        prefix: nonEmpty(configured.get(item.type)) ?? item.prefix,
        note: on ? item.note : "Not configured",
        on,
      };
    }),
    ...[...configured]
      .filter(([type]) => !known.has(type))
      .map(([type, route]) => ({
        key: type,
        name: type,
        prefix: route,
        note: "Served by this runtime",
        on: true,
      })),
  ];
  return (
    <ul
      aria-label="Interfaces"
      className="flex flex-col divide-y divide-border-subtle rounded-card border border-border-subtle bg-surface"
    >
      {rows.map((row) => (
        <li key={row.key} className="flex flex-wrap items-baseline gap-3 px-4 py-3 text-[13px]">
          <span className={cn("w-[100px] shrink-0 text-[14px] font-medium", !row.on && "text-fg-muted")}>
            {row.name}
          </span>
          <code className="w-[80px] shrink-0 font-mono text-[12px] text-fg-muted">{row.prefix}</code>
          <span className={cn("min-w-0 flex-[1_1_260px]", row.on ? "text-fg-secondary" : "text-fg-muted")}>
            {row.note}
          </span>
        </li>
      ))}
    </ul>
  );
}

function configValue(value: unknown): { text: string; mono: boolean } {
  if (value === true) return { text: "True", mono: false };
  if (value === false) return { text: "False", mono: false };
  if (value === null || value === undefined) return { text: "None", mono: false };
  // Raw, as written in the app code (86400, not 86,400).
  if (typeof value === "number") return { text: String(value), mono: false };
  if (typeof value === "string") return { text: value, mono: false };
  return { text: JSON.stringify(value), mono: true };
}

function dbIds(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value
    .map((entry) => asRecord(entry)?.db_id)
    .filter((id): id is string => typeof id === "string");
  return ids.length ? ids.join(", ") : undefined;
}

export type ConfigRow = {
  key: string;
  label?: string | undefined;
  value: unknown;
  mono?: boolean | undefined;
  note?: string | undefined;
};

/** A /config section as a key/value table, with a note column when any key has one. */
export function ConfigTable({ label, rows }: { label: string; rows: readonly ConfigRow[] }) {
  const notes = rows.some((row) => row.note);
  return (
    <table
      aria-label={label}
      className="w-full border-separate border-spacing-0 overflow-hidden rounded-card border border-border-subtle bg-surface text-[13px]"
    >
      <tbody>
        {rows.map((row, index) => {
          const value = configValue(row.value);
          return (
            <tr key={row.key}>
              <th
                scope="row"
                className={cn(
                  "w-[30%] min-w-[180px] px-4 py-3 text-left align-baseline font-normal text-fg-secondary",
                  row.label ? "text-[13px]" : "font-mono text-[12px]",
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                {row.label ?? row.key}
              </th>
              <td
                className={cn(
                  "px-4 py-3 align-baseline tabular-nums",
                  (row.mono === true || value.mono) && "font-mono text-[12px] [overflow-wrap:anywhere]",
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                {value.text}
              </td>
              {notes && (
                <td
                  className={cn(
                    "px-4 py-3 align-baseline text-[12px] text-fg-muted",
                    index > 0 && "border-t border-border-subtle",
                  )}
                >
                  {row.note}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const TRACING_KEYS: Record<string, { label?: string; note?: string }> = {
  display_name: { label: "Display name" },
};

export function TracingSection({ value }: { value: unknown }) {
  const section = asRecord(value);
  if (!section)
    return (
      <EmptyState title="Tracing is off">
        Pass tracing=True to AgentOS. Traces can contain prompts and tool arguments; viewing them needs
        traces:read.
      </EmptyState>
    );
  const rows: ConfigRow[] = [{ key: "tracing", value: true }];
  for (const [key, item] of Object.entries(section)) {
    if (key === "dbs") {
      rows.push({
        key,
        label: "Trace database",
        value: dbIds(item) ?? "None",
        mono: dbIds(item) !== undefined,
      });
    } else {
      rows.push({ key, value: item, ...TRACING_KEYS[key] });
    }
  }
  return (
    <>
      <ConfigTable label="Tracing configuration" rows={rows} />
      <p className="flex gap-2 text-[13px]">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <span>
          Span attributes can hold prompts, tool arguments and model output. Reading them needs{" "}
          <code className="font-mono text-[12px]">traces:read</code>. Keep the trace database under the same
          retention rules as session data.
        </span>
      </p>
    </>
  );
}

const QUEUE_NOTES: Record<string, string> = {
  durable: "Accepted runs are saved before the API responds and survive crashes and deploys",
  queue_per_session: "Runs in the same session execute one at a time, in the order they were sent",
  store: "Where jobs are kept",
  max_concurrency: "Runs at once per replica",
  max_queue_depth: "New runs get 429 beyond this",
  max_attempts: "How often a crashed run is tried",
  retry_delay_seconds: "Base delay between attempts",
  timeout_seconds: "Per run",
  lock_grace_seconds: "Heartbeat timeout before a job counts as abandoned",
  stop_timeout_seconds: "Wait for running jobs on shutdown",
  retention_seconds: "How long finished jobs are kept",
  redis: "Cross-replica coordination",
};

export function QueueSection({ value }: { value: unknown }) {
  const section = asRecord(value);
  if (!section)
    return (
      <EmptyState title="No queue section">
        Runs execute in-process. QueueConfig(durable=True) adds a durable queue.
      </EmptyState>
    );
  const rows = Object.entries(section).map(([key, item]) => ({ key, value: item, note: QUEUE_NOTES[key] }));
  return (
    <>
      <ConfigTable label="Queue configuration" rows={rows} />
      <p className="text-[13px] text-fg-secondary">
        Every replica sharing the job table must use the same lock, stop, retention, attempt and timeout
        settings.
      </p>
    </>
  );
}

function DangerRow({
  title,
  text,
  action,
  confirmLabel,
  pending,
  onConfirm,
  children,
  canConfirm = true,
}: {
  title: string;
  text: ReactNode;
  action: string;
  confirmLabel: string;
  pending: boolean;
  onConfirm: () => void;
  /** Extra confirmation inputs shown while asking (type-to-confirm). */
  children?: ReactNode;
  canConfirm?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const stop = () => {
    setAsking(false);
    // The trigger comes back in place of the confirm buttons; keep focus where the person was.
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex flex-[1_1_320px] flex-col gap-0.5">
          <span className="font-medium">{title}</span>
          <span className="text-[13px] text-fg-secondary">{text}</span>
        </span>
        {!asking && (
          <Button
            ref={trigger}
            size="32"
            variant="destructive-outline"
            onClick={() => {
              setAsking(true);
              // Move into the confirmation: the first field when there is one, otherwise Cancel.
              requestAnimationFrame(() =>
                group.current?.querySelector<HTMLElement>("input, button")?.focus(),
              );
            }}
          >
            {action}
          </Button>
        )}
      </div>
      {asking && (
        <div
          ref={group}
          role="group"
          aria-label={`Confirm ${title.toLowerCase()}`}
          className="flex flex-wrap items-end justify-end gap-2"
        >
          {children && <div className="mr-auto min-w-[240px] flex-1">{children}</div>}
          <Button size="32" variant="outline" onClick={stop}>
            Cancel
          </Button>
          <Button
            size="32"
            className="bg-danger font-medium text-accent-fg hover:brightness-105 disabled:bg-surface-hover"
            disabled={!canConfirm || pending}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export function DangerZone({ instance, onDeleted }: { instance: InstanceOut; onDeleted: () => void }) {
  const invalidate = useInvalidateInstance(instance);
  const update = useMutation({ ...instancesUpdateInstanceMutation(), onSuccess: invalidate });
  const remove = useMutation({ ...instancesDeleteInstanceMutation(), onSuccess: onDeleted });
  const canWrite = useCan("os:write");
  const canDelete = useCan("os:delete");
  const [confirm, setConfirm] = useState("");
  const disabled = instance.status === "disabled";
  if (canWrite.allowed === false && canDelete.allowed === false) {
    return <Callout tone="availability">Only Owners and Administrators can change this instance.</Callout>;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col divide-y divide-border-subtle rounded-card border border-danger/35">
        {canWrite.allowed && (
          <DangerRow
            key={disabled ? "enable" : "disable"}
            title={disabled ? "Enable the instance" : "Disable the instance"}
            text={
              disabled
                ? "The gateway accepts calls to it again."
                : "The gateway stops calling it and health checks pause. The runtime keeps running."
            }
            action={disabled ? "Enable" : "Disable"}
            confirmLabel={disabled ? `Enable ${instance.display_name}` : `Disable ${instance.display_name}`}
            pending={update.isPending}
            onConfirm={() => {
              update.mutate({
                path: { instance: instance.id },
                body: { status: disabled ? "enabled" : "disabled" },
              });
            }}
          />
        )}
        {canDelete.allowed && (
          <DangerRow
            title="Delete instance record"
            text={
              <>
                Removes {instance.display_name} from Agnostic with its keys and snapshots. The runtime keeps
                running and still trusts the old public key until you remove it there. This can&apos;t be
                undone.
              </>
            }
            action="Delete record"
            confirmLabel="Delete record"
            pending={remove.isPending}
            canConfirm={confirm === instance.slug}
            onConfirm={() => {
              remove.mutate({ path: { instance: instance.id }, query: { confirm } });
            }}
          >
            <Field label={`Type ${instance.slug} to confirm`}>
              {({ id }) => (
                <Input
                  id={id}
                  mono
                  autoComplete="off"
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value);
                  }}
                />
              )}
            </Field>
          </DangerRow>
        )}
      </div>
      {update.error && <Callout tone="danger">{describeError(update.error).reason}</Callout>}
      {remove.error && <Callout tone="danger">{describeError(remove.error).reason}</Callout>}
    </div>
  );
}
