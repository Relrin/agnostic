// `/access/people?tab=&member=&group=`: the org directory. Members with their effective access per instance, groups
// (manual or synced by SCIM), invitations and temporary access requests. The selected member or group sits in a
// docked aside beside the list; both deep-link (the audit log and notifications link here).
import { apiUrl } from "@agnostic/api";
import { PermissionGate, formatRelative, useCan, useMe } from "@agnostic/core";
import {
  Button,
  PageActions,
  PageIntro,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  buttonVariants,
  cn,
} from "@agnostic/ui";
import { Download, Plus } from "lucide-react";
import { useState } from "react";

import { GroupAside } from "./group-aside";
import { GroupsTab } from "./groups-tab";
import { InvitationsTab, InviteDialog, useInvitations } from "./invitations-tab";
import { MemberAside } from "./member-aside";
import { MembersTab, visibleMembers } from "./members-tab";
import { usePeopleSearch, useDirectory, useScimSource, type PeopleTab } from "./people-api";
import { RequestsTab, useRequests } from "./requests-tab";

/** "Synced from Okta" when an IdP provisions people over SCIM; nothing when people are managed here. */
function SyncStatus() {
  const source = useScimSource();
  if (!source) return null;
  const { provider, label, healthy, lastSyncAt, lastError } = source;
  const text = !healthy
    ? `Sync from ${provider} failed`
    : lastSyncAt
      ? `Synced from ${provider}`
      : `Waiting for the first sync from ${provider}`;
  const detail = !healthy
    ? (lastError ?? `${label}: the last request failed`)
    : lastSyncAt
      ? `${label}, last synced ${formatRelative(lastSyncAt)}`
      : `${label} is connected and hasn't called yet`;
  return (
    <span
      role="status"
      title={detail}
      className={cn("text-[13px]", healthy ? "text-fg-secondary" : "text-warning")}
    >
      {text}
    </span>
  );
}

export function PeoplePage() {
  const [state, go] = usePeopleSearch();
  const directory = useDirectory();
  const me = useMe();
  const canBind = useCan("org:roles:write").allowed === true;
  const [inviting, setInviting] = useState(false);
  const [query, setQuery] = useState("");
  // Set when the aside the person was in goes away (closed or the member removed), so focus lands on the aside
  // that replaces it instead of falling back to the top of the page.
  const [refocus, setRefocus] = useState(false);
  const invitations = useInvitations();
  const pendingRequests = useRequests(false);

  const pending = pendingRequests.data ?? [];
  const showRequests =
    canBind ||
    state.tab === "requests" ||
    pending.some((request) => request.can_decide === true || request.requester_id === me.data?.id);
  const count = (value: number | undefined) => (value === undefined ? {} : { count: value });

  // Members and Groups keep their first row open, so the aside is never empty; other tabs show one only when a
  // link names a member or group.
  const visible = visibleMembers(directory, state, query);
  const memberId = state.member ?? (state.tab === "members" ? visible[0]?.user_id : undefined);
  const member = memberId ? directory.allMembers.find((item) => item.user_id === memberId) : undefined;
  const groupId =
    state.group ?? (state.tab === "groups" ? directory.groupsQuery.data?.[0]?.id : undefined) ?? undefined;
  const showGroup = groupId !== undefined && !member;
  const asideOpen = member !== undefined || showGroup;

  // Only Members and Groups put another aside in its place; elsewhere the list keeps focus where it falls.
  const replaced = state.tab === "members" || state.tab === "groups";
  const leaveMember = () => {
    setRefocus(replaced);
    go({ member: undefined });
  };
  const leaveGroup = () => {
    setRefocus(replaced);
    go({ group: undefined });
  };
  const focused = () => {
    setRefocus(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <PageActions side="start">
        <SyncStatus />
      </PageActions>
      <PageActions>
        <a
          href={apiUrl("/api/v1/members/export.csv")}
          download
          className={buttonVariants({ variant: "outline", size: "32" })}
        >
          <Download aria-hidden />
          Export CSV
        </a>
        <PermissionGate scope="org:members:write">
          {/* The aside's "Save access" is the primary action while it's open; one primary at a time. */}
          <Button
            variant={asideOpen ? "outline" : "primary"}
            size="32"
            onClick={() => {
              setInviting(true);
            }}
          >
            <Plus aria-hidden />
            Invite people
          </Button>
        </PermissionGate>
      </PageActions>
      <div className="flex min-w-0 flex-col gap-4 overflow-y-auto p-6 lg:flex-[3_1_560px]">
        <PageIntro title="People & groups" infoLabel="About org roles and access roles">
          An org role controls the control plane. Access roles, given directly or through a group, control
          what someone can do on each AgentOS instance. Role bindings on a group apply to all of its members;
          synced groups follow the IdP.
        </PageIntro>
        <Tabs
          value={state.tab}
          onValueChange={(tab) => {
            go({ tab: tab as PeopleTab });
          }}
        >
          <TabsList aria-label="People">
            <TabsTrigger value="members" {...count(directory.members.data?.length)}>
              Members
            </TabsTrigger>
            <TabsTrigger value="groups" {...count(directory.groupsQuery.data?.length)}>
              Groups
            </TabsTrigger>
            <TabsTrigger
              value="invitations"
              {...count(invitations.data?.filter((invitation) => invitation.status === "pending").length)}
            >
              Invitations
            </TabsTrigger>
            {showRequests && (
              <TabsTrigger
                value="requests"
                countTone={pending.some((request) => request.can_decide) ? "warning" : "muted"}
                {...count(pendingRequests.data?.length)}
              >
                Requests
              </TabsTrigger>
            )}
          </TabsList>
          <TabsContent value="members" className="pt-4">
            <MembersTab
              directory={directory}
              state={state}
              go={go}
              query={query}
              onQuery={setQuery}
              visible={visible}
              selectedKey={member?.user_id}
            />
          </TabsContent>
          <TabsContent value="groups" className="pt-4">
            <GroupsTab directory={directory} go={go} selectedKey={showGroup ? groupId : undefined} />
          </TabsContent>
          <TabsContent value="invitations" className="pt-4">
            <InvitationsTab directory={directory} />
          </TabsContent>
          {showRequests && (
            <TabsContent value="requests" className="pt-4">
              <RequestsTab directory={directory} state={state} go={go} />
            </TabsContent>
          )}
        </Tabs>
      </div>
      {member && (
        <MemberAside
          key={member.user_id}
          member={member}
          directory={directory}
          go={go}
          onClose={state.member ? leaveMember : undefined}
          onRemoved={leaveMember}
          focusHeading={refocus}
          onFocused={focused}
        />
      )}
      {showGroup && (
        <GroupAside
          key={groupId}
          groupId={groupId}
          directory={directory}
          onClose={state.group ? leaveGroup : undefined}
          onDeleted={leaveGroup}
          focusHeading={refocus}
          onFocused={focused}
        />
      )}
      <InviteDialog open={inviting} onOpenChange={setInviting} directory={directory} />
    </div>
  );
}
