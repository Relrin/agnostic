// Service accounts: machine principals (CI, chat bridges, bots) with native AgentOS tokens per instance and gateway
// tokens. The table lists them; the selected one (`?account=<name>`, else the first) is docked beside it, and the
// create form and its show-once tokens take that place while they're open.
import {
  describeError,
  serviceAccountsListAccountsOptions,
  type CreatedOut,
  type ServiceAccountOut,
} from "@agnostic/api";
import { PermissionGate, STALE_TIME, formatCount, formatRelative, withQueryFn } from "@agnostic/core";
import {
  ApiHint,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingRows,
  PageActions,
  PageIntro,
  cn,
  type Column,
} from "@agnostic/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { AccountDetail } from "./account-detail";
import { CreateAccountPanel, CreatedPanel } from "./create-account";
import { InstanceChips } from "./parts";
import { expiryState, readAccount } from "./service-accounts-api";

const PATH = "/access/service-accounts";

function ExpiryCell({ row }: { row: ServiceAccountOut }) {
  const state = expiryState(row);
  return (
    <span
      className={cn(
        "whitespace-nowrap",
        state.tone === "danger" && "text-danger",
        state.tone === "warning" && "text-warning",
        state.tone === "normal" && "text-fg-secondary",
      )}
    >
      {state.text}
    </span>
  );
}

type Panel = { mode: "detail" } | { mode: "create" } | { mode: "created"; created: CreatedOut };

/** `/access/service-accounts?account=<name>`; without one, the first account is shown. */
export function ServiceAccountsPage() {
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const requested = readAccount(search);
  const [panel, setPanel] = useState<Panel>({ mode: "detail" });
  // Which details take focus when they show: the account just created, or whichever replaces a deleted one. The
  // URL updates a tick later, so the target is named rather than "the next details to render".
  const [focusTarget, setFocusTarget] = useState<{ name: string } | { except: string } | undefined>();
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const open = (account: string | undefined) => {
    void navigate({ to: PATH, search: account ? { account } : {} });
  };
  const clearFocusTarget = useCallback(() => {
    setFocusTarget(undefined);
  }, []);

  const list = useQuery({
    ...withQueryFn(serviceAccountsListAccountsOptions()),
    staleTime: STALE_TIME.list,
  });
  const rows = list.data ?? [];
  const selected = requested ?? rows[0]?.name;
  const focusSelected =
    focusTarget !== undefined &&
    selected !== undefined &&
    ("name" in focusTarget ? selected === focusTarget.name : selected !== focusTarget.except);

  const columns: Column<ServiceAccountOut>[] = [
    {
      id: "account",
      header: "Account",
      cell: (row) => (
        <button
          type="button"
          className="cursor-pointer text-left font-mono text-[13px] text-fg hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            setPanel({ mode: "detail" });
            open(row.name);
          }}
        >
          {row.name}
        </button>
      ),
    },
    {
      id: "scopes",
      header: "Scopes",
      align: "right",
      cell: (row) => (
        <span className="whitespace-nowrap text-fg-secondary tabular-nums">
          {row.privileged && <span className="mr-1.5 text-[12px] text-danger">Privileged</span>}
          {formatCount(row.scope_count)}
        </span>
      ),
    },
    { id: "instances", header: "Instances", cell: (row) => <InstanceChips instances={row.instances} /> },
    {
      id: "last_used",
      header: "Last used",
      cell: (row) => (
        <span className="whitespace-nowrap text-fg-secondary">
          {row.last_used_at ? formatRelative(row.last_used_at) : "Never"}
        </span>
      ),
    },
    { id: "expires", header: "Expires", cell: (row) => <ExpiryCell row={row} /> },
  ];

  const cancelCreate = () => {
    setPanel({ mode: "detail" });
    // The form is gone; send focus back to the button that opened it.
    requestAnimationFrame(() => newButtonRef.current?.focus());
  };

  let aside: ReactNode = null;
  if (panel.mode === "create") {
    aside = (
      <CreateAccountPanel
        onCreated={(created) => {
          setPanel({ mode: "created", created });
        }}
        onCancel={cancelCreate}
      />
    );
  } else if (panel.mode === "created") {
    aside = (
      <CreatedPanel
        created={panel.created}
        onDone={() => {
          setPanel({ mode: "detail" });
          setFocusTarget({ name: panel.created.account.name });
          open(panel.created.account.name);
        }}
      />
    );
  } else if (selected) {
    aside = (
      <AccountDetail
        key={selected}
        account={selected}
        focusOnLoad={focusSelected}
        onFocused={clearFocusTarget}
        onDeleted={() => {
          setFocusTarget({ except: selected });
          open(undefined);
        }}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <PermissionGate scope="service_accounts:manage">
        <PageActions>
          <Button
            ref={newButtonRef}
            variant={panel.mode === "detail" ? "primary" : "outline"}
            size="32"
            onClick={() => {
              setPanel({ mode: "create" });
            }}
          >
            <Plus aria-hidden />
            New service account
          </Button>
        </PageActions>
      </PermissionGate>
      <div className="flex min-w-0 flex-col gap-4 p-6 lg:flex-[3_1_560px] lg:overflow-y-auto">
        <PageIntro title="Service accounts">
          Machine callers such as CI, chat bridges and bots use opaque{" "}
          <code className="font-mono">agno_pat_</code> tokens. Their runs are attributed to{" "}
          <code className="font-mono">sa:&lt;name&gt;</code>, and their scopes live in each instance&apos;s
          database.
        </PageIntro>

        {list.isError ? (
          <ErrorState {...describeError(list.error)} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <LoadingRows label="Loading service accounts" />
        ) : rows.length === 0 ? (
          <EmptyState title="No service accounts yet">
            Create one for each machine caller, so its runs are attributed to it and its scopes stay narrow.
          </EmptyState>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <div className="min-w-[640px]">
              <DataTable
                label="Service accounts"
                columns={columns}
                rows={rows}
                rowKey={(row) => row.name}
                selectedKey={panel.mode === "detail" ? (selected ?? "") : ""}
                onRowClick={(row) => {
                  setPanel({ mode: "detail" });
                  open(row.name);
                }}
                footer={
                  <>
                    <span className="mr-auto">
                      {formatCount(rows.length)} account{rows.length === 1 ? "" : "s"} ·{" "}
                      {formatCount(rows.reduce((sum, row) => sum + row.active_tokens, 0))} active tokens
                    </span>
                    <ApiHint call="GET /service-accounts" scope="org:read">
                      <code className="font-mono text-[11.5px]">GET /service-accounts</code>
                    </ApiHint>
                  </>
                }
              />
            </div>
          </div>
        )}

        <p className="text-[13px] text-fg-secondary">
          Service-account scopes are enforced on every REST route, in every auth mode. Scoped service accounts
          can&apos;t resolve approvals, even with{" "}
          <code className="font-mono text-[12px] text-fg">approvals:write</code>.
        </p>
      </div>
      {aside}
    </div>
  );
}
