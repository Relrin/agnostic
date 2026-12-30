// The service-account aside: scopes and where they come from, the instances it applies on, how its runs are
// attributed, and its tokens (native per instance, gateway) with rotate, revoke and issue; plus deleting the account.
import {
  describeError,
  serviceAccountsDeleteAccountMutation,
  serviceAccountsGetAccountOptions,
  serviceAccountsGetAccountQueryKey,
  serviceAccountsIssueTokenMutation,
  serviceAccountsListAccountsQueryKey,
  serviceAccountsRevokeTokenMutation,
  type GatewayTokenOut,
  type NativeTokenOut,
  type ServiceAccountDetailOut,
  type ServiceAccountOut,
  type TokenIssuedOut,
} from "@agnostic/api";
import {
  formatRelative,
  formatWhen,
  isReauthRequired,
  useCan,
  useInstances,
  useReauth,
  withQueryFn,
  withReauth,
} from "@agnostic/core";
import {
  Badge,
  Button,
  Callout,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DetailAside,
  ErrorState,
  LoadingRows,
  RadioCards,
  StatusPill,
  cn,
  toast,
} from "@agnostic/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { InstanceChip, InstanceChips, ReauthNotice, Section, ShowOnce } from "./parts";
import { envOf, expiryState, formatDate, refreshAccounts, type TokenKind } from "./service-accounts-api";

const ASIDE = "lg:max-w-[460px]";

type AnyToken = NativeTokenOut | GatewayTokenOut;

function isGateway(token: AnyToken): token is GatewayTokenOut {
  return token.kind === "gateway";
}

/** A gateway token replaced by a rotation, still valid until `grace_until`. */
function inGrace(token: AnyToken): boolean {
  return isGateway(token) && token.status === "active" && token.grace_until !== null;
}

function MutationError({ error }: { error: unknown }) {
  if (!error) return null;
  if (isReauthRequired(error)) return <ReauthNotice />;
  return (
    <Callout tone="danger" title="That didn't work">
      {describeError(error).reason}
    </Callout>
  );
}

/** "Created 12 Aug 2026 · last used 2 s ago from 10.0.4.12" (or when and why it stopped). */
function tokenMeta(token: AnyToken): string {
  const parts: string[] = [];
  if (token.status === "revoked") {
    const rotated = isGateway(token) && token.revoke_reason === "rotated";
    parts.push(`Revoked ${formatDate(token.revoked_at)}${rotated ? " when rotated" : ""}`);
  } else if (token.status === "expired") {
    parts.push(`Expired ${formatDate(token.revoked_at ?? (isGateway(token) ? null : token.expires_at))}`);
  } else {
    parts.push(`Created ${formatDate(token.created_at)}`);
  }
  if (token.last_used_at) {
    const ip = isGateway(token) && token.last_used_ip ? ` from ${token.last_used_ip}` : "";
    parts.push(`last used ${formatRelative(token.last_used_at)}${ip}`);
  } else if (token.status === "active") {
    parts.push("never used");
  }
  if (!isGateway(token) && token.status === "active" && token.expires_at)
    parts.push(`expires ${formatDate(token.expires_at)}`);
  return parts.join(" · ");
}

function RevokeButton({
  account,
  token,
  label,
}: {
  account: ServiceAccountDetailOut;
  token: AnyToken;
  label: string;
}) {
  const client = useQueryClient();
  const reauth = useReauth();
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // Swapping the button for its confirmation would drop focus on the page; keep it on the control that replaced it.
  const returnFocus = useRef(false);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (returnFocus.current) triggerRef.current?.focus();
  }, [confirming]);
  const revoke = useMutation({
    ...withReauth(reauth, serviceAccountsRevokeTokenMutation()),
    onSuccess: async (data) => {
      client.setQueryData(serviceAccountsGetAccountQueryKey({ path: { account: account.name } }), data);
      toast.success(`${token.prefix}… revoked`);
      await refreshAccounts(client);
    },
  });
  if (!confirming)
    return (
      <Button
        ref={triggerRef}
        variant="destructive-outline"
        size="32"
        aria-label={`Revoke ${token.prefix}`}
        onClick={() => {
          setConfirming(true);
        }}
      >
        {label}
      </Button>
    );
  return (
    <div className="flex basis-full flex-col gap-2">
      <span className="flex items-center gap-1">
        <Button
          ref={confirmRef}
          variant="destructive-text"
          size="32"
          disabled={revoke.isPending}
          onClick={() => {
            revoke.mutate({ path: { account: account.name, token: token.id } });
          }}
        >
          Revoke {token.prefix}…
        </Button>
        <Button
          variant="ghost"
          size="32"
          onClick={() => {
            returnFocus.current = true;
            setConfirming(false);
          }}
        >
          Keep
        </Button>
      </span>
      <MutationError error={revoke.error} />
    </div>
  );
}

function TokenCard({
  account,
  token,
  canManage,
  onRotate,
}: {
  account: ServiceAccountDetailOut;
  token: AnyToken;
  canManage: boolean;
  onRotate: (token: AnyToken) => void;
}) {
  const instances = useInstances();
  const grace = inGrace(token);
  const active = token.status === "active";
  return (
    <li
      aria-label={`Token ${token.prefix}`}
      className="flex flex-wrap items-center gap-3 border-b border-border-subtle py-3 last:border-0"
    >
      <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-2">
          <code className={cn("font-mono text-[13px]", !active && "text-fg-muted")}>{token.prefix}…</code>
          {!isGateway(token) && token.instance && (
            <InstanceChip instance={token.instance} env={envOf(instances.data, token.instance)} />
          )}
          {grace ? (
            <Badge tone="warning">Rotating out</Badge>
          ) : (
            <StatusPill status={token.status} quietWhenOk className="text-[12px]" />
          )}
        </span>
        <span className="text-[12px] text-fg-muted">{tokenMeta(token)}</span>
        {grace && isGateway(token) && (
          <span className="text-[12px] text-warning">
            Replaced by a rotation; keeps working until {formatWhen(token.grace_until)}.
          </span>
        )}
      </div>
      {canManage && active && (
        <div className="flex flex-wrap gap-2">
          {!grace && (
            <Button
              variant="outline"
              size="32"
              aria-label={`Rotate ${token.prefix}`}
              title={
                isGateway(token)
                  ? "Issues a new token and keeps the old one valid for 24 h so callers can switch."
                  : undefined
              }
              onClick={() => {
                onRotate(token);
              }}
            >
              Rotate
            </Button>
          )}
          <RevokeButton account={account} token={token} label={grace ? "Revoke now" : "Revoke"} />
        </div>
      )}
    </li>
  );
}

type TokenChoice = { value: string; kind: TokenKind; instance: string | null; label: string; hint: string };

/** What "Issue token" can add: a native token on each instance without one, a gateway token if there is none. */
function missingTokens(account: ServiceAccountDetailOut): TokenChoice[] {
  const choices: TokenChoice[] = account.instances
    .filter(
      (instance) =>
        !account.native_tokens.some(
          (token) => token.status === "active" && token.instance?.id === instance.id,
        ),
    )
    .map((instance) => ({
      value: `native:${instance.id}`,
      kind: "native",
      instance: instance.slug,
      label: `Native · ${instance.slug}`,
      hint: "An agno_pat_ token created on the instance.",
    }));
  if (!account.gateway_tokens.some((token) => token.status === "active"))
    choices.push({
      value: "gateway",
      kind: "gateway",
      instance: null,
      label: "Gateway",
      hint: "An agn_pat_ token for the Agnostic gateway.",
    });
  return choices;
}

type TokenAction = { mode: "rotate"; token: AnyToken } | { mode: "issue" };

/** Rotate (with what happens to callers spelled out) or issue a token; then the token, once. */
function TokenDialog({
  account,
  action,
  onClose,
}: {
  account: ServiceAccountDetailOut;
  action: TokenAction;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const choices = action.mode === "issue" ? missingTokens(account) : [];
  const [choice, setChoice] = useState(choices[0]?.value ?? "");
  const [result, setResult] = useState<TokenIssuedOut | undefined>();
  const reauth = useReauth();
  const issue = useMutation({
    ...withReauth(reauth, serviceAccountsIssueTokenMutation()),
    onSuccess: async (data) => {
      setResult(data);
      client.setQueryData(
        serviceAccountsGetAccountQueryKey({ path: { account: account.name } }),
        data.account,
      );
      await refreshAccounts(client);
    },
  });

  const submit = () => {
    if (action.mode === "rotate") {
      const token = action.token;
      issue.mutate({
        path: { account: account.name },
        body: isGateway(token)
          ? { kind: "gateway" }
          : { kind: "native", instance: token.instance?.slug ?? token.instance?.id ?? null },
      });
      return;
    }
    const picked = choices.find((item) => item.value === choice);
    if (!picked) return;
    issue.mutate({
      path: { account: account.name },
      body: picked.kind === "gateway" ? { kind: "gateway" } : { kind: "native", instance: picked.instance },
    });
  };

  const rotating = action.mode === "rotate" ? action.token : undefined;
  const title = rotating ? `Rotate ${rotating.prefix}…?` : "Issue a token";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-w-xl"
        onInteractOutside={(event) => {
          // A shown token stays until the person says they stored it.
          if (result) event.preventDefault();
        }}
      >
        {result ? (
          <ShowOnce
            heading={
              result.replaced_id ? `${account.principal} token rotated` : `${account.principal} token issued`
            }
            tokens={[result.token]}
            renderTitle={(text) => <DialogTitle className="text-[16px]">{text}</DialogTitle>}
            note={
              result.grace_until ? (
                <p className="text-[12.5px] text-fg-secondary">
                  The old token keeps working until {formatWhen(result.grace_until)}.
                </p>
              ) : undefined
            }
            onDone={onClose}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                {rotating
                  ? isGateway(rotating)
                    ? "A new gateway token is issued now and the old one keeps working for 24 h, so callers can switch."
                    : `A native token can't be rotated in place: ${rotating.instance?.slug ?? "the instance"} revokes it and creates a new one, so callers see a brief gap.`
                  : `A new token for ${account.principal}, shown once.`}
              </DialogDescription>
            </DialogHeader>
            {rotating ? (
              <p className="text-[12.5px] text-fg-muted">{account.rotation_note}</p>
            ) : choices.length ? (
              <RadioCards
                legend="Token"
                value={choice}
                onValueChange={setChoice}
                options={choices.map((item) => ({
                  value: item.value,
                  label: item.label,
                  description: item.hint,
                }))}
              />
            ) : (
              <p className="text-[13px] text-fg-secondary">
                Every instance has a native token and there is a gateway token. Rotate one instead.
              </p>
            )}
            <MutationError error={issue.error} />
            <DialogFooter>
              <Button variant="ghost" size="32" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="32"
                disabled={issue.isPending || (!rotating && !choices.length)}
                onClick={submit}
              >
                {rotating ? "Rotate token" : "Issue token"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  account,
  onClose,
  onDeleted,
}: {
  account: ServiceAccountDetailOut;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const client = useQueryClient();
  const reauth = useReauth();
  const remove = useMutation({
    ...withReauth(reauth, serviceAccountsDeleteAccountMutation()),
    onSuccess: async () => {
      toast.success(`${account.principal} deleted`);
      // Drop it from the list first, so the page's default selection doesn't land on the deleted account.
      client.setQueryData<ServiceAccountOut[]>(serviceAccountsListAccountsQueryKey(), (list) =>
        list?.filter((item) => item.name !== account.name),
      );
      onDeleted();
      await refreshAccounts(client);
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {account.principal}?</DialogTitle>
          <DialogDescription>
            Its native tokens are revoked on{" "}
            {account.instances.map((item) => item.slug).join(", ") || "every instance"} and its gateway tokens
            stop working at once. Runs it already made stay attributed to {account.principal} in traces and
            the audit log.
          </DialogDescription>
        </DialogHeader>
        <MutationError error={remove.error} />
        <DialogFooter>
          <Button variant="ghost" size="32" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive-outline"
            size="32"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate({ path: { account: account.name } });
            }}
          >
            Delete account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Where one scope comes from, when the account mixes a role with extras: "Viewer role" or "Extra". */
function sourceLabel(source: string): string {
  return source.startsWith("role:") ? `${source.slice(5)} role` : "Extra";
}

function ScopeList({ detail }: { detail: ServiceAccountDetailOut }) {
  if (detail.scope_items.length === 0) return <p className="text-[13px] text-fg-muted">No scopes.</p>;
  const mixed =
    new Set(detail.scope_items.map((item) => item.source)).size > 1 || detail.scope_source === "role";
  return (
    <ul aria-label="Scopes" className="flex flex-col font-mono text-[12px] leading-5">
      {detail.scope_items.map((item) => (
        <li key={item.scope} className="flex items-baseline justify-between gap-3">
          <code
            title={item.privileged ? "Privileged scope" : undefined}
            className={cn("min-w-0 break-all", item.privileged && "text-danger")}
          >
            {item.scope}
          </code>
          {mixed && (
            <span className="shrink-0 font-sans text-[12px] text-fg-muted">{sourceLabel(item.source)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function TokenGroup({
  title,
  tokens,
  empty,
  ...props
}: {
  title: string;
  tokens: readonly AnyToken[];
  empty: string;
  account: ServiceAccountDetailOut;
  canManage: boolean;
  onRotate: (token: AnyToken) => void;
}) {
  // Active first (rotating-out after current), then revoked and expired, newest first within each.
  const order = (token: AnyToken) => (token.status === "active" ? (inGrace(token) ? 1 : 0) : 2);
  const sorted = [...tokens].sort((a, b) => order(a) - order(b) || b.created_at.localeCompare(a.created_at));
  return (
    <div className="flex flex-col">
      <span className="eyebrow">{title}</span>
      {sorted.length === 0 ? (
        <p className="py-2 text-[13px] text-fg-muted">{empty}</p>
      ) : (
        <ul aria-label={title} className="flex flex-col">
          {sorted.map((token) => (
            <TokenCard key={token.id} token={token} {...props} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One aside for the whole lifetime (loading, error, loaded), so its landmark doesn't remount under the reader. */
function DetailBody({
  account,
  detail,
  loading,
  focusOnLoad,
  onFocused,
  onDeleted,
}: {
  account: string;
  detail: ServiceAccountDetailOut | undefined;
  /** Shown until the detail has loaded: a skeleton or the error. */
  loading: ReactNode;
  focusOnLoad: boolean;
  onFocused: () => void;
  onDeleted: () => void;
}) {
  const canManage = useCan("service_accounts:manage").allowed === true;
  const [action, setAction] = useState<TokenAction | undefined>();
  const [deleting, setDeleting] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const loaded = detail !== undefined;
  useEffect(() => {
    if (!focusOnLoad || !loaded) return;
    headingRef.current?.focus();
    onFocused();
  }, [focusOnLoad, loaded, onFocused]);
  if (!detail)
    return (
      <DetailAside label={`${account} details`} className={ASIDE}>
        {loading}
      </DetailAside>
    );
  const expiry = expiryState(detail);
  const canIssue = canManage && !detail.expired && missingTokens(detail).length > 0;
  const onRotate = (token: AnyToken) => {
    setAction({ mode: "rotate", token });
  };

  return (
    <DetailAside
      label={`${account} details`}
      className={ASIDE}
      header={
        <>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="truncate font-mono text-[16px] font-medium focus:outline-none"
          >
            {detail.name}
          </h2>
          {detail.description && <p className="text-[13px] text-fg-secondary">{detail.description}</p>}
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-fg-muted">
            {detail.privileged && <Badge tone="danger">Privileged</Badge>}
            <code className="font-mono">{detail.principal}</code>
            <span aria-hidden>·</span>
            <span>
              Created {formatDate(detail.created_at)} by {detail.created_by.name}
            </span>
            <span aria-hidden>·</span>
            <span
              className={cn(
                expiry.tone === "danger" && "text-danger",
                expiry.tone === "warning" && "text-warning",
              )}
            >
              {expiry.tone === "danger" || expiry.text === "No expiry"
                ? expiry.text
                : `Expires ${expiry.text}`}
            </span>
          </p>
        </>
      }
      footer={
        canManage ? (
          <>
            <Button
              variant="destructive-text"
              size="32"
              className="-ml-2"
              onClick={() => {
                setDeleting(true);
              }}
            >
              Delete account
            </Button>
            <code className="font-mono text-[11.5px] text-fg-muted">delete → service_accounts:manage</code>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-6">
        {detail.expired && (
          <Callout tone="danger" title="This account has expired">
            Its tokens no longer work. Create a new service account to keep calling these instances.
          </Callout>
        )}

        <Section
          title="Scopes"
          action={<span className="text-[12px] text-fg-muted">{detail.source_label}</span>}
        >
          <ScopeList detail={detail} />
          <p className="flex flex-wrap items-baseline gap-2 text-[13px] text-fg-secondary">
            Applies on <InstanceChips instances={detail.instances} />
          </p>
          <p className="text-[13px] text-fg-secondary">{detail.isolation_note}</p>
        </Section>

        <Section
          title="Tokens"
          action={
            canIssue ? (
              <Button
                variant="ghost"
                size="28"
                onClick={() => {
                  setAction({ mode: "issue" });
                }}
              >
                <Plus aria-hidden />
                Issue token
              </Button>
            ) : undefined
          }
        >
          <TokenGroup
            title="Native · per instance"
            tokens={detail.native_tokens}
            empty="No native tokens."
            account={detail}
            canManage={canManage}
            onRotate={onRotate}
          />
          <TokenGroup
            title="Gateway"
            tokens={detail.gateway_tokens}
            empty="No gateway token."
            account={detail}
            canManage={canManage}
            onRotate={onRotate}
          />
          <p className="text-[12px] text-fg-muted">{detail.rotation_note}</p>
        </Section>
      </div>

      {action && (
        <TokenDialog
          key={action.mode === "rotate" ? action.token.id : "issue"}
          account={detail}
          action={action}
          onClose={() => {
            setAction(undefined);
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          account={detail}
          onClose={() => {
            setDeleting(false);
          }}
          onDeleted={onDeleted}
        />
      )}
    </DetailAside>
  );
}

/** `GET /service-accounts/{account}`, then the detail, docked beside the table. */
export function AccountDetail({
  account,
  focusOnLoad = false,
  onFocused,
  onDeleted,
}: {
  account: string;
  /** Move focus to the account's heading once it has loaded (after creating or deleting one). */
  focusOnLoad?: boolean;
  onFocused: () => void;
  onDeleted: () => void;
}) {
  const detail = useQuery(withQueryFn(serviceAccountsGetAccountOptions({ path: { account } })));
  return (
    <DetailBody
      account={account}
      detail={detail.data}
      loading={
        detail.isError ? (
          <ErrorState {...describeError(detail.error)} onRetry={() => void detail.refetch()} />
        ) : (
          <div aria-busy>
            <LoadingRows rows={6} label="Loading service account" />
          </div>
        )
      }
      focusOnLoad={focusOnLoad}
      onFocused={onFocused}
      onDeleted={onDeleted}
    />
  );
}
