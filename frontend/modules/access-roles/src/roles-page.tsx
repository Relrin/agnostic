// Roles & permissions: org roles (built in, read-only) and access roles (a permission matrix per role) in a nav,
// the selected role's editor, and what the draft does to token scopes. `?role=<id>` selects.
import {
  accessListRolesOptions,
  accessListScopesOptions,
  describeError,
  membersListMembersOptions,
  type MemberOut,
  type RoleOut,
} from "@agnostic/api";
import { ORG_ROLE_LABELS, STALE_TIME, useCan, useInstances, withQueryFn } from "@agnostic/core";
import { Avatar, EmptyState, ErrorState, InfoTip, LoadingRows, PageActions, cn } from "@agnostic/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useId, type ReactNode } from "react";

import { NewRoleDialog } from "./role-dialogs";
import { RoleEditor } from "./role-editor";
import { ORG_ROLE_IDS, ORG_ROLE_SCOPES, ORG_ROLE_SUMMARY, plural, type OrgRoleId } from "./roles-api";

const PATH = "/access/roles";

function isOrgRole(value: string | undefined): value is OrgRoleId {
  return (ORG_ROLE_IDS as readonly (string | undefined)[]).includes(value);
}

function NavLabel({ id, info, children }: { id: string; info?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-2 pt-4 pb-1 first:pt-0">
      <h2 id={id} className="eyebrow text-fg-muted">
        {children}
      </h2>
      {info}
    </div>
  );
}

function NavItem({ id, selected, name }: { id: string; selected: boolean; name: string }) {
  return (
    <li>
      <Link
        to={PATH}
        search={{ role: id }}
        aria-current={selected ? "page" : undefined}
        className={cn(
          "flex h-8 items-center rounded-control px-2 text-[13px] text-fg-secondary hover:bg-surface-hover hover:text-fg",
          selected && "bg-surface-hover text-fg-active",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
      </Link>
    </li>
  );
}

function RolesNav({ roles, selected }: { roles: readonly RoleOut[]; selected: string | undefined }) {
  const orgId = useId();
  const accessId = useId();
  return (
    <nav
      aria-label="Roles"
      className="flex w-full shrink-0 flex-col gap-0.5 overflow-y-auto border-border-subtle px-3 py-4 lg:w-[230px] lg:border-r"
    >
      <NavLabel
        id={orgId}
        info={
          <InfoTip label="About org roles and access roles">
            Org roles are built in and cover the control plane. Access roles are yours and apply per AgentOS
            instance; saving one updates everyone holding it on their next request.
          </InfoTip>
        }
      >
        Org roles
      </NavLabel>
      <ul aria-labelledby={orgId} className="flex flex-col gap-0.5">
        {ORG_ROLE_IDS.map((id) => (
          <NavItem key={id} id={id} selected={selected === id} name={ORG_ROLE_LABELS[id]} />
        ))}
      </ul>
      <NavLabel id={accessId}>Access roles</NavLabel>
      <ul aria-labelledby={accessId} className="flex flex-col gap-0.5">
        {roles.map((role) => (
          <NavItem key={role.id} id={role.id} selected={selected === role.id} name={role.name} />
        ))}
      </ul>
    </nav>
  );
}

/** Owner, Administrator, Member: what they carry and who has them; changed per person in People & groups. */
function OrgRolePanel({ id, members }: { id: OrgRoleId; members: readonly MemberOut[] | undefined }) {
  const holders = members?.filter((member) => member.org_role === id) ?? [];
  const scopes = ORG_ROLE_SCOPES[id];
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pt-6 pb-8">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <h1 className="text-[24px] leading-8 font-medium tracking-[-0.01em]">{ORG_ROLE_LABELS[id]}</h1>
          <InfoTip label={`About the ${ORG_ROLE_LABELS[id]} role`}>{ORG_ROLE_SUMMARY[id]}</InfoTip>
        </div>
        <p className="text-[13px] text-fg-secondary">
          Built in and read-only. Change someone&apos;s org role in{" "}
          <Link to="/access/people">People & groups</Link>.
        </p>
      </div>
      {scopes && (
        <section aria-label="Control-plane scopes" className="flex flex-col gap-2">
          <h2 className="text-[14px] font-medium">Control-plane scopes</h2>
          <div className="flex flex-wrap gap-1.5">
            {scopes.map((scope) => (
              <code
                key={scope}
                className="rounded-control border border-border bg-inset px-1.5 py-0.5 font-mono text-[12px]"
              >
                {scope}
              </code>
            ))}
          </div>
        </section>
      )}
      <section aria-label="Members" className="flex flex-col gap-2">
        <h2 className="text-[14px] font-medium">{plural(holders.length, "member")}</h2>
        {holders.length === 0 ? (
          <p className="text-[13px] text-fg-muted">Nobody has this org role.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider-row rounded-tile border border-border">
            {holders.map((member) => (
              <li key={member.user_id} className="flex items-center gap-2.5 px-3 py-2 text-[13px]">
                <Avatar id={member.user_id} name={member.display_name} size={24} />
                <span className="font-medium">{member.display_name}</span>
                <span className="truncate text-fg-muted">{member.email}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** `/access/roles?role=`. */
export function RolesPage() {
  const search = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const canWrite = useCan("org:roles:write").allowed === true;
  const roles = useQuery(withQueryFn(accessListRolesOptions()));
  const catalog = useQuery({ ...withQueryFn(accessListScopesOptions()), staleTime: STALE_TIME.config });
  const members = useQuery(withQueryFn(membersListMembersOptions()));
  const instances = useInstances();

  const requested = typeof search.role === "string" && search.role ? search.role : undefined;
  const select = (id: string | undefined) => {
    void navigate({ to: PATH, search: id ? { role: id } : {} });
  };
  const list = roles.data ?? [];
  const role = list.find((item) => item.id === requested || item.slug === requested);
  const selected = isOrgRole(requested) ? requested : (role?.id ?? (requested ? undefined : list[0]?.id));
  const current = role ?? (requested ? undefined : list[0]);

  let body: ReactNode;
  if (roles.isError || catalog.isError) {
    const error = roles.error ?? catalog.error;
    body = (
      <div className="flex-1 p-6">
        <ErrorState
          {...describeError(error)}
          onRetry={() => {
            void roles.refetch();
            void catalog.refetch();
          }}
        />
      </div>
    );
  } else if (isOrgRole(requested)) {
    body = <OrgRolePanel id={requested} members={members.data} />;
  } else if (roles.isPending || catalog.isPending || instances.isPending) {
    body = (
      <div className="flex-1 p-6">
        <LoadingRows label="Loading roles" />
      </div>
    );
  } else if (!current) {
    body = (
      <div className="flex-1 p-6">
        <EmptyState title={requested ? "There is no such role" : "No access roles yet"}>
          {requested
            ? "It may have been deleted. Pick a role on the left."
            : "Create one to grant scopes on AgentOS instances."}
        </EmptyState>
      </div>
    );
  } else {
    body = (
      <RoleEditor
        key={current.id}
        role={current}
        catalog={catalog.data}
        instances={instances.data ?? []}
        onSelect={select}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      {canWrite && (
        <PageActions>
          <NewRoleDialog roles={list} onCreated={select} />
        </PageActions>
      )}
      <RolesNav roles={list} selected={selected} />
      {body}
    </div>
  );
}
