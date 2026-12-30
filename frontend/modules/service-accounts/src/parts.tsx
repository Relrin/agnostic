// Small pieces shared by the table, the detail aside and the create panel: instance names, the step-up notice
// and the show-once view of freshly issued tokens.
import type { InstanceRefOut, IssuedTokenOut } from "@agnostic/api";
import { useInstances } from "@agnostic/core";
import { Button, Callout, CodeBlock, cn, toast } from "@agnostic/ui";
import { CircleCheck } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { envOf, formatDate, KIND_LABELS, type EnvTag } from "./service-accounts-api";

const ENV_TEXT: Record<EnvTag, string> = {
  production: "text-warning",
  staging: "text-info",
  development: "text-fg-secondary",
};

/** `prod-agentos` in mono, tinted by the instance's environment (named in the title). */
export function InstanceChip({ instance, env }: { instance: InstanceRefOut; env: EnvTag | undefined }) {
  return (
    <code
      title={env ? `${instance.display_name} · ${env}` : instance.display_name}
      className={cn("font-mono text-[12px] whitespace-nowrap", env ? ENV_TEXT[env] : "text-fg-secondary")}
    >
      {instance.slug}
    </code>
  );
}

export function InstanceChips({ instances }: { instances: readonly InstanceRefOut[] }) {
  const known = useInstances();
  if (instances.length === 0) return <span className="text-fg-muted">—</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {instances.map((instance) => (
        <InstanceChip key={instance.id} instance={instance} env={envOf(known.data, instance)} />
      ))}
    </span>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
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

/** A 403 `reauth_required` left over when the "Confirm it's you" dialog was dismissed (or isn't mounted). */
export function ReauthNotice() {
  const next = typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
  return (
    <Callout
      tone="warning"
      title="Confirm it's you"
      action={
        <a href={`/login?next=${encodeURIComponent(next)}`} className="text-[13px]">
          Sign in again
        </a>
      }
    >
      Changes to service accounts with privileged scopes need a recent sign-in. Confirm it&apos;s you when
      asked, or sign in again, then retry.
    </Callout>
  );
}

function tokenTitle(token: IssuedTokenOut): string {
  return token.kind === "native" && token.instance
    ? `${KIND_LABELS.native} · ${token.instance.slug}`
    : KIND_LABELS[token.kind];
}

/** One freshly issued token: the value with a Copy button, its prefix and expiry, and a curl sample. */
function TokenReveal({ token, titled }: { token: IssuedTokenOut; titled: boolean }) {
  const [copied, setCopied] = useState(false);
  const title = tokenTitle(token);
  const copy = () => {
    void navigator.clipboard.writeText(token.token).then(
      () => {
        setCopied(true);
        toast.success("Token copied");
      },
      () => toast.error("Couldn't copy to the clipboard"),
    );
  };
  return (
    <li className="flex flex-col gap-2">
      {titled && <span className="text-[12px] text-fg-secondary">{title}</span>}
      <div className="flex items-center gap-2 rounded-control border border-border-input bg-inset py-2 pr-2 pl-3">
        <code className="min-w-0 flex-1 font-mono text-[13px] break-all">{token.token}</code>
        <Button variant="primary" size="32" onClick={copy}>
          {copied ? "Copied" : "Copy token"}
          {titled && <span className="sr-only">, {title}</span>}
        </Button>
      </div>
      <p className="text-[12px] text-fg-muted">
        Prefix <code className="font-mono">{token.prefix}…</code>
        {token.expires_at ? ` · expires ${formatDate(token.expires_at)}` : " · no expiry"}
      </p>
      <CodeBlock title="Use it as a bearer token" code={token.curl} />
    </li>
  );
}

/** The issued tokens, each shown once. */
export function TokenReveals({ tokens }: { tokens: readonly IssuedTokenOut[] }) {
  return (
    <ul aria-label={tokens.length === 1 ? "New token" : "New tokens"} className="flex flex-col gap-6">
      {tokens.map((token) => (
        <TokenReveal key={token.id} token={token} titled={tokens.length > 1} />
      ))}
    </ul>
  );
}

/** Tokens returned once by issue or rotate, inside the token dialog. */
export function ShowOnce({
  heading,
  tokens,
  note,
  renderTitle = (text) => <h2 className="text-[16px] font-medium">{text}</h2>,
  onDone,
}: {
  /** "sa:zendesk-bridge token rotated". */
  heading: string;
  tokens: readonly IssuedTokenOut[];
  note?: ReactNode;
  /** The heading element (a dialog passes its title). */
  renderTitle?: (text: string) => ReactNode;
  onDone: () => void;
}) {
  return (
    <div role="region" aria-label="New tokens" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-accent">
          <CircleCheck aria-hidden className="size-4" />
          {heading}
        </p>
        {renderTitle(tokens.length === 1 ? "Copy the token now" : "Copy the tokens now")}
      </div>
      <Callout tone="warning" title="They won't be shown again">
        {tokens.length === 1 ? "It's" : "Each is"} shown once. Afterwards only the prefix is visible; the
        token is stored as a hash.
      </Callout>
      {note}
      <TokenReveals tokens={tokens} />
      <div className="flex justify-end">
        <Button variant="outline" size="32" onClick={onDone}>
          I&apos;ve stored it
        </Button>
      </div>
    </div>
  );
}
