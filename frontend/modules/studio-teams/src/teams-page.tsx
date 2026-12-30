import { studioListComponentsOptions } from "@agnostic/api";
import { withQueryFn } from "@agnostic/core";
import {
  ComponentIndex,
  ConfigForm,
  FieldControl,
  MODE_BLURB,
  MODE_LABEL,
  StudioEditor,
  TEAM_MODES,
  flowSteps,
  memberId,
  members,
  modelId,
  teamMode,
  useComponent,
  useConfigSchema,
  withField,
  type DraftDocument,
  type EditorPane,
  type FormContext,
  type MemberEntry,
  type TeamMode,
} from "@agnostic/studio";
import {
  Button,
  Combobox,
  EntitySquare,
  InfoTip,
  LineLinkBadge,
  LoadingRows,
  SortableList,
  cn,
} from "@agnostic/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { Play, Plus, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/** `/i/:instance/studio/teams`: agent teams stored in Studio and defined in code. */
export function TeamsPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  return <ComponentIndex instance={params.instance ?? ""} kind="team" />;
}

const USED = "rgba(125,166,255,0.3)";
const TEAM_PANES: readonly EditorPane[] = ["form", "code"];

/** A 60px sketch of the mode: leader box, member circles (unused ones dashed), or the tasks checklist. */
function ModeDiagram({ mode }: { mode: TeamMode }) {
  const used =
    mode === "route"
      ? [true, false, false]
      : mode === "coordinate"
        ? [true, true, false]
        : [true, true, true];
  return (
    <svg viewBox="0 0 120 60" className="h-[60px] w-full" aria-hidden>
      <rect x="44" y="4" width="32" height="16" rx="4" fill="rgba(183,156,255,0.22)" stroke="#B79CFF" />
      {mode === "tasks"
        ? [0, 1, 2, 3].map((row) => (
            <g key={row}>
              <rect
                x="34"
                y={26 + row * 8}
                width="6"
                height="6"
                rx="1.5"
                fill={row < 2 ? "var(--accent)" : "none"}
                stroke={row < 2 ? "var(--accent)" : "var(--border-dashed)"}
              />
              <line
                x1="44"
                y1={29 + row * 8}
                x2="86"
                y2={29 + row * 8}
                stroke="var(--border-strong)"
                strokeWidth="2"
              />
            </g>
          ))
        : [24, 60, 96].map((x, index) => (
            <g key={x}>
              <line
                x1="60"
                y1="20"
                x2={x}
                y2="42"
                stroke={used[index] ? "var(--fg-muted)" : "var(--border-strong)"}
              />
              <circle
                cx={x}
                cy="48"
                r="8"
                fill={used[index] ? USED : "none"}
                stroke={used[index] ? "var(--modified)" : "var(--border-dashed)"}
                strokeDasharray={used[index] ? undefined : "3 2"}
              />
            </g>
          ))}
    </svg>
  );
}

/** A plain form section: an h2 with an optional (i) explainer and an action on the right. */
function FormSection({
  id,
  title,
  info,
  infoLabel,
  action,
  children,
}: {
  id: string;
  title: string;
  info?: ReactNode;
  infoLabel?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex min-h-8 items-center gap-2">
        <h2 id={id} className="text-[14px] font-medium">
          {title}
        </h2>
        {info && <InfoTip label={infoLabel ?? `About ${title.toLowerCase()}`}>{info}</InfoTip>}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

function ModeCards({ ctx }: { ctx: FormContext }) {
  const mode = teamMode(ctx.config);
  const name = useId();
  const readOnly = ctx.readOnly ?? false;
  return (
    <fieldset disabled={readOnly}>
      <legend className="sr-only">Team mode</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-3">
        {TEAM_MODES.map((value) => {
          const checked = value === mode;
          return (
            <label
              key={value}
              // The blurb is a tooltip on hover and the radio's description for screen readers.
              title={MODE_BLURB[value]}
              className={cn(
                "flex cursor-pointer flex-col gap-2 rounded-card border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
                checked ? "border-accent bg-track" : "border-border-subtle bg-surface hover:bg-surface-hover",
              )}
            >
              <input
                type="radio"
                name={name}
                value={value}
                checked={checked}
                aria-describedby={`${name}-${value}`}
                onChange={() => {
                  ctx.onChange((config) => {
                    let updated = withField(config, "mode", value);
                    updated = withField(updated, "respond_directly", undefined);
                    return withField(updated, "delegate_to_all_members", undefined);
                  });
                }}
                className="sr-only"
              />
              <ModeDiagram mode={value} />
              <span className="flex items-baseline gap-2 text-[14px] font-medium">
                {MODE_LABEL[value]}
                {value === "coordinate" && (
                  <span className="text-[12px] font-normal text-fg-muted">Default</span>
                )}
              </span>
              <span id={`${name}-${value}`} className="sr-only">
                {MODE_BLURB[value]}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ModeSection({
  ctx,
  fields,
}: {
  ctx: FormContext;
  fields: ReturnType<typeof useConfigSchema>["fields"];
}) {
  const mode = teamMode(ctx.config);
  const span = ctx.spans.mode;
  const settings = mode === "tasks" ? "max_iterations" : "determine_input_for_members";
  const info = fields[settings];
  return (
    <FormSection
      id="team-mode"
      title="Mode"
      infoLabel="About team modes"
      info={
        <>
          <code className="font-mono">mode</code> replaces the legacy respond_directly and
          delegate_to_all_members flags.
        </>
      }
      action={
        span && (
          <LineLinkBadge
            line={span.line}
            active={ctx.focusedPath === "mode"}
            onClick={() => {
              ctx.onFocusPath(ctx.focusedPath === "mode" ? undefined : "mode");
            }}
          />
        )
      }
    >
      <ModeCards ctx={ctx} />
      <div className="flex flex-wrap gap-6 pt-1">
        <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-2">
          <h3 className="text-[12px] font-normal text-fg-muted">{`How a request flows in ${MODE_LABEL[mode]} mode`}</h3>
          <ol className="flex flex-col gap-2" aria-label="Request flow">
            {flowSteps(ctx.config).map((step, index) => (
              <li key={step} className="flex gap-2 text-[13px]">
                <span aria-hidden className="w-4 shrink-0 text-fg-muted tabular-nums">
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
        <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-2">
          {info && <FieldControl name={settings} info={info} ctx={ctx} />}
        </div>
      </div>
    </FormSection>
  );
}

function MemberRow({
  instance,
  member,
  pinned,
  isCode,
  onPin,
  onRemove,
  handle,
  readOnly,
}: {
  instance: string;
  member: MemberEntry;
  pinned: number | undefined;
  isCode: boolean;
  onPin: (version: number) => void;
  onRemove: () => void;
  handle: ReactNode;
  readOnly: boolean;
}) {
  const id = memberId(member);
  const detail = useComponent(instance, isCode ? "" : id);
  const stored = isCode ? undefined : detail.data;
  const config = stored?.current?.config ?? stored?.draft?.config ?? undefined;
  const current = stored?.component.current_version ?? undefined;
  const role = typeof config?.role === "string" ? config.role : (stored?.component.description ?? undefined);
  const model = modelId(config?.model);
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      {handle}
      <EntitySquare kind={member.type === "team" ? "team" : "agent"} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-mono text-[13px]">{id}</span>
          <span className="text-[12px] text-fg-muted">
            {isCode ? "Code" : pinned ? `v${String(pinned)}` : current ? `v${String(current)}` : ""}
          </span>
        </span>
        <span className="truncate text-[12px] text-fg-muted">
          {role ?? (isCode ? "Defined in code" : "")}
        </span>
      </div>
      {model && <span className="hidden font-mono text-[12px] text-fg-muted sm:inline">{model}</span>}
      {!readOnly && pinned !== undefined && current !== undefined && pinned < current && (
        <Button
          variant="ghost"
          size="28"
          onClick={() => {
            onPin(current);
          }}
        >
          {`Update to v${String(current)}`}
        </Button>
      )}
      {!readOnly && (
        <Button variant="icon" size="28" aria-label={`Remove ${id}`} onClick={onRemove}>
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

function MembersSection({
  instance,
  ctx,
  doc,
  selfId,
}: {
  instance: string;
  ctx: FormContext;
  doc: DraftDocument;
  selfId: string;
}) {
  const list = members(ctx.config);
  const [adding, setAdding] = useState(false);
  const agents = useQuery(
    withQueryFn(studioListComponentsOptions({ path: { instance }, query: { kind: "agent" } })),
  );
  const teams = useQuery(
    withQueryFn(studioListComponentsOptions({ path: { instance }, query: { kind: "team" } })),
  );
  const present = new Set(list.map(memberId));
  const candidates = [
    ...(agents.data ?? []).map((row) => ({
      id: row.component.id,
      type: "agent" as const,
      source: row.component.source,
    })),
    ...(teams.data ?? []).map((row) => ({
      id: row.component.id,
      type: "team" as const,
      source: row.component.source,
    })),
  ].filter((item) => item.id !== selfId && !present.has(item.id));
  const codeIds = new Set(
    [...(agents.data ?? []), ...(teams.data ?? [])]
      .filter((row) => row.component.source === "code")
      .map((row) => row.component.id),
  );
  const readOnly = ctx.readOnly ?? false;
  const update = (next: MemberEntry[]) => {
    ctx.onChange((config) => withField(config, "members", next.length ? next : undefined));
  };
  return (
    <FormSection
      id="team-members"
      title="Members"
      action={
        !readOnly && (
          <Button
            variant="outline"
            size="32"
            aria-expanded={adding}
            onClick={() => {
              setAdding(!adding);
            }}
          >
            <Plus aria-hidden />
            Add member
          </Button>
        )
      }
    >
      {!readOnly && adding && (
        <Combobox
          aria-label="Add a member"
          mono
          value={undefined}
          placeholder="Pick an agent or agent team"
          searchPlaceholder="Search agents and agent teams…"
          emptyText="Every agent and agent team is a member already."
          options={candidates.map((item) => ({
            value: `${item.type}:${item.id}`,
            label: item.id,
            hint: `${item.type === "team" ? "Agent team" : "Agent"}${item.source === "code" ? " · code" : ""}`,
          }))}
          onValueChange={(value) => {
            setAdding(false);
            const [type, id] = value.split(":", 2) as ["agent" | "team", string];
            update([...list, type === "team" ? { type, team_id: id } : { type, agent_id: id }]);
          }}
        />
      )}
      {list.length === 0 ? (
        <p className="text-[13px] text-fg-muted">No members yet.</p>
      ) : (
        <SortableList
          aria-label="Members"
          items={list}
          getId={memberId}
          getLabel={memberId}
          disabled={readOnly}
          onReorder={update}
          className="gap-0 divide-y divide-border-subtle rounded-card border border-border-subtle"
          renderItem={(member, state) => (
            <div
              className={cn(
                ctx.focusedPath === `members[${String(state.index)}]` &&
                  "ring-[3px] ring-accent/14 ring-inset",
              )}
            >
              <MemberRow
                instance={instance}
                member={member}
                pinned={doc.pins[memberId(member)]}
                isCode={codeIds.has(memberId(member))}
                handle={state.handle}
                readOnly={readOnly}
                onPin={(version) => {
                  doc.setPin(memberId(member), version);
                }}
                onRemove={() => {
                  doc.setPin(memberId(member), undefined);
                  update(list.filter((item) => memberId(item) !== memberId(member)));
                }}
              />
            </div>
          )}
        />
      )}
    </FormSection>
  );
}

// Shown in the Leader section, so the accordion below leaves them out.
const LEADER_FIELDS = ["model", "instructions"] as const;

function LeaderSection({
  ctx,
  fields,
}: {
  ctx: FormContext;
  fields: ReturnType<typeof useConfigSchema>["fields"];
}) {
  const model = fields.model;
  const instructions = fields.instructions;
  return (
    <FormSection id="team-leader" title="Leader">
      {model && (
        <div className="max-w-[340px]">
          <FieldControl name="model" info={model} ctx={ctx} />
        </div>
      )}
      {instructions && (
        <div className="flex flex-col gap-2">
          <span className="text-[12px] text-fg-secondary">Instructions</span>
          <FieldControl name="instructions" info={instructions} ctx={ctx} />
        </div>
      )}
    </FormSection>
  );
}

function TeamForm({
  instance,
  componentId,
  ctx,
  doc,
}: {
  instance: string;
  componentId: string;
  ctx: FormContext;
  doc: DraftDocument;
}) {
  const schema = useConfigSchema("team");
  if (schema.isPending) return <LoadingRows rows={6} label="Loading the form" />;
  return (
    <div className="flex flex-col gap-6 p-6">
      <ModeSection ctx={ctx} fields={schema.fields} />
      <MembersSection instance={instance} ctx={ctx} doc={doc} selfId={componentId} />
      <LeaderSection ctx={ctx} fields={schema.fields} />
      <ConfigForm
        sections={schema.sections.filter((section) => section.id !== "team" && section.id !== "members")}
        fields={schema.fields}
        ctx={ctx}
        exclude={LEADER_FIELDS}
        ariaLabel="More team settings"
      />
    </div>
  );
}

/** `/i/:instance/studio/teams/:id`: the agent team editor (form and code; teams are tried out in Chat). */
export function TeamEditorPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const instance = params.instance ?? "";
  const componentId = params.componentId ?? "";
  return (
    <StudioEditor
      instance={instance}
      componentId={componentId}
      kind="team"
      panes={TEAM_PANES}
      toolbarExtra={(doc) => (
        <Button asChild variant="outline" size="32">
          <Link
            to={`/i/${encodeURIComponent(instance)}/chat/teams/${encodeURIComponent(componentId)}`}
            search={doc.draft ? { version: doc.draft.version } : {}}
          >
            <Play aria-hidden />
            Test in Chat
          </Link>
        </Button>
      )}
      renderForm={(ctx, doc) => (
        <section aria-label="Team configuration">
          <TeamForm instance={instance} componentId={componentId} ctx={ctx} doc={doc} />
        </section>
      )}
    />
  );
}
