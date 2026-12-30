// The editor frame shared by agents and teams. Its actions (Versions, Run evals, Save draft, Publish vN and a menu
// with Rename, Duplicate, Promote and Explain) and the draft status sit in the shell's top bar; below them the
// Form / Split / Code switch with the diff link, then the form, code and test panes edge to edge.
// A component defined in code opens in the same frame, read-only, with "Duplicate to edit" as the way to change it.
import {
  describeError,
  studioDiffVersionsOptions,
  studioFormatCode,
  type ComponentDetailOut,
  type RegistryEntryOut,
} from "@agnostic/api";
import { findInstance, formatRelative, useCan, useInstances, withQueryFn } from "@agnostic/core";
import { preloadCodeEditor, preloadCodeView } from "@agnostic/editor";
import {
  Button,
  Callout,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  InfoTip,
  LoadingRows,
  PageActions,
  SegmentedControl,
  Tooltip,
  cn,
  toast,
} from "@agnostic/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  History,
  MoreHorizontal,
  Pencil,
  Rows3,
  Sparkles,
  Upload,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { CodePane } from "./code-pane";
import { CodingAgentSection, isCodingAgent } from "./coding-agent-section";
import { ExplainConfigDialog, useCanExplain } from "./explain-config";
import { changedFields, type Config, type EditableKind } from "./config";
import {
  DefinedInCodeCallout,
  DefinedInCodeChip,
  DuplicateDialog,
  useDefinedInCode,
  type DuplicateSource,
} from "./defined-in-code";
import { ConflictDialog, DiffDialog, PromoteDialog, PublishDialog, VersionsDrawer } from "./dialogs";
import { useCodeDocument, useDraftDocument, useRegistry, type DraftDocument } from "./document";
import { IncomingChip, SourceBar, incomingMarks, useComponentSource } from "./source-bar";
import { fieldId, type FormContext } from "./form";
import { RenameComponentDialog } from "./rename";
import { TestPane } from "./test-pane";

export type Layout = "form" | "split" | "code";
/** The panes an editor shows: agents have all three; agent teams test in Chat, so they leave the test pane out. */
export type EditorPane = "form" | "code" | "test";
const LAYOUTS: readonly Layout[] = ["form", "split", "code"];
const ALL_PANES: readonly EditorPane[] = ["form", "code", "test"];
export const FAMILY_LABEL: Record<EditableKind, string> = {
  agent: "Agents",
  team: "Agent teams",
  workflow: "Workflows",
};
const NOUN: Record<EditableKind, string> = { agent: "agent", team: "agent team", workflow: "workflow" };

function useLayout(): [Layout, (layout: Layout) => void] {
  const raw = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  const layout = LAYOUTS.includes(raw.layout as Layout) ? (raw.layout as Layout) : "split";
  return [
    layout,
    (next) => {
      void navigate({
        to: ".",
        search: (previous: Record<string, unknown>) => ({ ...previous, layout: next }),
        replace: true,
      });
    },
  ];
}

/** "Autosaved 10 s ago", "Unsaved changes": where the draft's autosave stands. */
function saveState(doc: DraftDocument): string {
  switch (doc.state) {
    case "saving":
      return "Saving…";
    case "dirty":
      return "Unsaved changes";
    case "conflict":
      return "Save conflict";
    case "error":
      return "Not saved";
    default:
      return doc.savedAt ? `Autosaved ${formatRelative(doc.savedAt)}` : "Saved";
  }
}

function basedOn(doc: DraftDocument): number | undefined {
  const draft = doc.draft;
  const base = draft?.based_on_version ?? doc.detail?.component.current_version ?? undefined;
  return draft && base && base !== draft.version ? base : undefined;
}

/**
 * "Draft v4" for the top bar, with what it is based on and the autosave state in a tooltip (and for screen readers).
 * A failed or conflicting save also shows in the bar, since it needs attention. With `onOpen` it is a button (the
 * editor opens the versions), which also lets keyboard users reach the tooltip.
 */
export function DraftStatus({ doc, onOpen }: { doc: DraftDocument; onOpen?: () => void }) {
  const draft = doc.draft;
  if (!draft) return null;
  const base = basedOn(doc);
  const detail = [base ? `Based on v${String(base)}` : undefined, saveState(doc)].filter(Boolean).join(". ");
  const problem = doc.state === "error" || doc.state === "conflict";
  const label = `Draft v${String(draft.version)}`;
  // One accessible name: the sr-only part is positioned out of flow, so as a sibling it would read "Draft v4 . …".
  const spoken = `${label}. ${detail}.`;
  const className = "rounded-control text-[13px] whitespace-nowrap text-fg-secondary";
  return (
    <span className="inline-flex items-center gap-2" aria-live="polite">
      <Tooltip content={`${detail}.`}>
        {onOpen ? (
          <button
            type="button"
            aria-label={spoken}
            className={cn(className, "cursor-pointer hover:text-fg")}
            onClick={onOpen}
          >
            {label}
          </button>
        ) : (
          <span className={className}>
            <span aria-hidden>{label}</span>
            <span className="sr-only">{spoken}</span>
          </span>
        )}
      </Tooltip>
      {problem && <span className="text-[13px] text-danger">{saveState(doc)}</span>}
    </span>
  );
}

/** "↑ 1 unpublished · mode changed": what the draft changes compared with the current version. */
export function unpublished(base: Config | null | undefined, config: Config | undefined): string | undefined {
  if (!base || !config) return undefined;
  const fields = changedFields(base, config);
  if (!fields.length) return undefined;
  return fields.length === 1
    ? `↑ 1 unpublished · ${fields[0] ?? ""} changed`
    : `↑ ${String(fields.length)} unpublished`;
}

type EditorProps = {
  instance: string;
  componentId: string;
  kind: EditableKind;
  /** The form for this kind; it gets the shared form context (config, registry, spans, focus). */
  renderForm: (ctx: FormContext, doc: DraftDocument) => ReactNode;
  toolbarExtra?: (doc: DraftDocument) => ReactNode;
  /** Which panes to show (all three by default). Without the test pane, form and code split 3:2. */
  panes?: readonly EditorPane[];
};

/** The editor of a component stored in Studio, or the read-only view of one defined in code (`?source=code`). */
export function StudioEditor(props: EditorProps) {
  return useDefinedInCode() ? <CodeDefinedEditor {...props} /> : <StoredEditor {...props} />;
}

function StoredEditor(props: EditorProps) {
  const doc = useDraftDocument(props.instance, props.componentId);
  return <EditorFrame {...props} doc={doc} />;
}

function CodeDefinedEditor(props: EditorProps) {
  const doc = useCodeDocument(props.instance, props.kind, props.componentId);
  return <EditorFrame {...props} doc={doc} />;
}

type MenuAction = { label: string; icon: ReactNode; onSelect: () => void };

/** The editor's less frequent actions, behind one "More actions" button. */
function MoreActions({ actions }: { actions: readonly MenuAction[] }) {
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="32" aria-label="More actions" className="w-8 px-0">
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem key={action.label} onSelect={action.onSelect}>
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EditorFrame({
  instance,
  componentId,
  kind,
  renderForm,
  toolbarExtra,
  panes = ALL_PANES,
  doc,
}: EditorProps & { doc: DraftDocument }) {
  const locked = doc.origin === "code";
  const [duplicating, setDuplicating] = useState<DuplicateSource | undefined>(undefined);
  const [renaming, setRenaming] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const registry = useRegistry(instance);
  const instances = useInstances();
  const found = findInstance(instances.data, instance);
  const instanceName = found?.display_name ?? instance;
  const canWrite = useCan("components:write", instance);
  const canPromote = useCan("studio:promote", instance);
  const canExplain = useCanExplain(doc.config);
  const [layout, setLayout] = useLayout();
  const [focusedPath, setFocusedPath] = useState<string | undefined>(undefined);
  const [dialog, setDialog] = useState<"diff" | "versions" | "publish" | "promote" | undefined>(undefined);
  const scoped = `/i/${encodeURIComponent(instance)}`;

  // Runs Ruff's formatter over the person's code, with the instance's import convention, and keeps the result.
  const formatCode = () => {
    const code = doc.source.code;
    if (code === undefined) return;
    studioFormatCode({
      path: { instance },
      body: { kind, code, component_id: componentId },
      throwOnError: true,
    })
      .then(({ data }) => {
        if (data.error) toast.error(data.error);
        else if (data.code !== code) doc.setCode(data.code);
      })
      .catch((error: unknown) => toast.error(describeError(error).reason));
  };

  const detail: ComponentDetailOut | undefined = doc.detail;
  const draft = doc.draft;
  const base = doc.base;
  const diffOptions = studioDiffVersionsOptions({
    path: { instance, component_id: componentId },
    query: { from: base?.version ?? 0, to: draft?.version ?? 0 },
  });
  const diff = useQuery({ ...withQueryFn(diffOptions), enabled: Boolean(base && draft) });
  const source = useComponentSource(instance, componentId, !locked);

  useEffect(() => {
    if (!focusedPath) return;
    const element = document.getElementById(fieldId(focusedPath));
    if (element && typeof element.scrollIntoView === "function") element.scrollIntoView({ block: "nearest" });
  }, [focusedPath]);

  if (doc.isPending) return <LoadingRows rows={8} label="Loading the editor" />;
  if (doc.error || !detail) {
    return (
      <div className="p-6">
        <ErrorState {...describeError(doc.error ?? new Error("This component couldn't be found."))} />
      </div>
    );
  }

  const schemaName = typeof doc.config?.output_schema === "string" ? doc.config.output_schema : undefined;
  const outputSchema: RegistryEntryOut | undefined = schemaName
    ? registry.find("schema", schemaName)
    : undefined;
  const ctx: FormContext | undefined = doc.config
    ? {
        config: doc.config,
        onChange: doc.setConfig,
        base: base ? { version: base.version, config: base.config } : undefined,
        spans: doc.spans,
        focusedPath,
        onFocusPath: setFocusedPath,
        registry,
        instance,
        readOnly: canWrite.allowed !== true || locked,
        isCodeOwned: (path: string) =>
          doc.source.codeOwned.some((owned) => path === owned || path.startsWith(`${owned}.`)),
        onEditInCode: (path: string) => {
          setFocusedPath(path);
          if (layout === "form") setLayout("split");
        },
      }
    : undefined;
  const component = detail.component;
  const counts = diff.data?.counts;
  // A stored component is copied from its current (or newest) version; one in code only when its config is known.
  const canDuplicate = canWrite.allowed === true && (!locked || Boolean(doc.config));
  const duplicate = () => {
    setDuplicating({ id: component.id, name: component.name, origin: locked ? "code" : "studio" });
  };
  const explain: MenuAction[] = canExplain
    ? [
        {
          label: "Explain",
          icon: <Sparkles aria-hidden />,
          onSelect: () => {
            setExplaining(true);
          },
        },
      ]
    : [];
  const menu: MenuAction[] = locked
    ? explain
    : [
        ...(canWrite.allowed
          ? [
              {
                label: "Rename",
                icon: <Pencil aria-hidden />,
                onSelect: () => {
                  setRenaming(true);
                },
              },
            ]
          : []),
        ...(canDuplicate ? [{ label: "Duplicate", icon: <Copy aria-hidden />, onSelect: duplicate }] : []),
        ...(component.current_version && canPromote.allowed
          ? [
              {
                label: "Promote…",
                icon: <Upload aria-hidden />,
                onSelect: () => {
                  setDialog("promote");
                },
              },
            ]
          : []),
        ...explain,
      ];

  // The shell's breadcrumb already reads "Studio › Agents"; the bar adds the component and its draft state.
  const status = (
    <PageActions side="start">
      <span className="inline-flex min-w-0 items-center gap-2">
        <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <span className="truncate font-mono text-[13px] text-fg">{component.id}</span>
      </span>
      {locked ? (
        <DefinedInCodeChip definition={doc.definedInCode} />
      ) : (
        <DraftStatus
          doc={doc}
          onOpen={() => {
            setDialog("versions");
          }}
        />
      )}
      {!locked && <IncomingChip instance={instance} componentId={componentId} />}
    </PageActions>
  );

  const actions = locked ? (
    <PageActions>
      {canDuplicate && (
        <Button variant="primary" size="32" onClick={duplicate}>
          <Copy aria-hidden />
          Duplicate to edit
        </Button>
      )}
      <MoreActions actions={menu} />
    </PageActions>
  ) : (
    <PageActions>
      <Button
        variant="outline"
        size="32"
        onClick={() => {
          setDialog("versions");
        }}
      >
        <History aria-hidden />
        Versions
      </Button>
      {draft && (
        <Button asChild variant="outline" size="32">
          <Link to={`${scoped}/evals`}>Run evals</Link>
        </Button>
      )}
      {draft && canWrite.allowed && (
        <Button
          variant="outline"
          size="32"
          disabled={doc.state === "saving" || doc.state === "saved"}
          onClick={() => {
            void doc.save();
          }}
        >
          Save draft
        </Button>
      )}
      {draft && canWrite.allowed && (
        <Button
          variant="primary"
          size="32"
          onClick={() => {
            setDialog("publish");
          }}
        >
          {`Publish v${String(draft.version)}`}
        </Button>
      )}
      <MoreActions actions={menu} />
    </PageActions>
  );

  const changes = counts ? counts.added + counts.changed + counts.removed : 0;
  const toolbar = (
    <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle px-6 py-2">
      <span
        className="inline-flex items-center gap-2"
        onMouseEnter={() => {
          preloadCodeView();
          preloadCodeEditor();
        }}
      >
        <SegmentedControl
          label="Editor layout"
          value={layout}
          onValueChange={setLayout}
          options={[
            { value: "form", label: "Form", icon: <Rows3 aria-hidden /> },
            { value: "split", label: "Split", icon: <Columns2 aria-hidden /> },
            { value: "code", label: "Code", icon: <Code2 aria-hidden /> },
          ]}
        />
        <InfoTip label="About editor layouts">
          {locked
            ? "Read-only: the form and the code show the config this runtime defines in code."
            : `Form and code edit the same ${NOUN[kind]}. Changes in one show up in the other.`}
        </InfoTip>
      </span>
      <span className="flex-1" />
      {toolbarExtra?.(doc)}
      {base && draft && (
        <button
          type="button"
          className="group inline-flex cursor-pointer items-center gap-2 text-[13px] text-fg"
          onClick={() => {
            setDialog("diff");
          }}
        >
          {counts && counts.added > 0 && (
            <span className="font-mono text-success">{`+${String(counts.added)}`}</span>
          )}
          {counts && counts.changed > 0 && (
            <span className="font-mono text-modified">{`~${String(counts.changed)}`}</span>
          )}
          {counts && counts.removed > 0 && (
            <span className="font-mono text-danger">{`−${String(counts.removed)}`}</span>
          )}
          <span className="group-hover:text-white underline decoration-[rgb(236_237_239/0.32)] underline-offset-3">
            {`View diff against v${String(base.version)}`}
          </span>
          {changes === 0 && counts && <span className="sr-only"> (no changes yet)</span>}
        </button>
      )}
    </div>
  );

  const lockedNote = locked && (
    <DefinedInCodeCallout
      kind={kind}
      definition={doc.definedInCode}
      canDuplicate={canDuplicate}
      onDuplicate={duplicate}
    />
  );
  const noDraft = !draft && !locked && (
    <Callout
      tone="info"
      title="No open draft"
      action={
        canWrite.allowed ? (
          <Button
            variant="primary"
            size="30"
            disabled={doc.startingDraft}
            onClick={() => {
              void doc.startDraft();
            }}
          >
            {`Start a draft from v${String(component.current_version ?? "")}`}
          </Button>
        ) : undefined
      }
    >
      {`The current version is v${String(component.current_version ?? "")}. Edits go into a new draft; the current version keeps serving until you publish.`}
    </Callout>
  );

  const form = ctx
    ? renderForm(ctx, doc)
    : noDraft || <EmptyState title={locked ? "Nothing to show" : "Nothing to edit"} />;
  const code = (
    <CodePane
      variant="flush"
      code={doc.code}
      source={doc.source}
      onCode={doc.setCode}
      onFormat={doc.source.codeBacked ? formatCode : undefined}
      onGenerate={doc.generateFromForm}
      config={doc.config}
      kind={kind}
      focusedPath={focusedPath}
      onFocusPath={setFocusedPath}
      registryHref={(entry) => `${scoped}/studio/registry/tool/${encodeURIComponent(entry)}`}
      uncommitted={unpublished(base?.config, doc.config)}
      pending={doc.state === "dirty"}
      readOnly={canWrite.allowed !== true || locked}
      sourceBar={
        locked ? undefined : (
          <SourceBar instance={instance} componentId={componentId} canWrite={canWrite.allowed === true} />
        )
      }
      incomingMarks={locked ? undefined : incomingMarks(source.data, draft?.version)}
    />
  );
  const test = (
    <TestPane
      instance={instance}
      instanceName={instanceName}
      componentId={component.id}
      componentName={component.name}
      kind={kind}
      draft={draft}
      currentVersion={component.current_version}
      outputSchema={outputSchema}
      canTestDraft={canWrite}
      beforeRun={doc.save}
    />
  );

  const showTest = panes.includes("test") && !locked;
  const showForm = panes.includes("form") && layout !== "code";
  const showCode = panes.includes("code") && layout !== "form";
  return (
    <div className="flex flex-1 flex-col">
      {status}
      {actions}
      {toolbar}
      {lockedNote && <div className="px-6 pt-3">{lockedNote}</div>}
      {!draft && ctx === undefined && <div className="px-6 pt-3">{noDraft}</div>}
      <div className="flex flex-1 flex-wrap items-stretch">
        {showForm && (
          <div
            className={cn(
              "flex min-w-0 flex-col border-border-subtle",
              (showCode || showTest) && "border-r",
              showTest
                ? layout === "split"
                  ? "max-w-[360px] flex-[1_1_300px]"
                  : "max-w-[760px] flex-[2_1_520px]"
                : "flex-[3_1_520px]",
            )}
          >
            {ctx && kind === "agent" && isCodingAgent(doc.config) && (
              <div className="border-b border-border-subtle p-4">
                <CodingAgentSection ctx={ctx} />
              </div>
            )}
            {form}
          </div>
        )}
        {showCode && (
          <div
            className={cn(
              "flex min-w-0 flex-col border-border-subtle",
              showTest ? "flex-[2_1_440px] border-r" : "flex-[2_1_420px]",
            )}
          >
            {code}
          </div>
        )}
        {showTest && (
          <div
            className={cn(
              "flex min-w-0 flex-col",
              layout === "split" ? "max-w-[380px] flex-[1_1_300px]" : "max-w-[520px] flex-[1_1_380px]",
            )}
          >
            {test}
          </div>
        )}
      </div>

      {base && draft && (
        <DiffDialog
          open={dialog === "diff"}
          onOpenChange={(open) => {
            setDialog(open ? "diff" : undefined);
          }}
          instance={instance}
          componentId={component.id}
          from={base.version}
          to={draft.version}
        />
      )}
      {!locked && (
        <VersionsDrawer
          open={dialog === "versions"}
          onOpenChange={(open) => {
            setDialog(open ? "versions" : undefined);
          }}
          instance={instance}
          instanceName={instanceName}
          detail={detail}
        />
      )}
      <DuplicateDialog
        instance={instance}
        kind={kind}
        source={duplicating}
        onOpenChange={(open) => {
          if (!open) setDuplicating(undefined);
        }}
      />
      <RenameComponentDialog
        instance={instance}
        target={renaming ? { id: component.id, name: component.name, kind } : undefined}
        onClose={() => {
          setRenaming(false);
        }}
        before={() => (doc.state === "dirty" ? doc.save() : Promise.resolve())}
        onRenamed={(renamed) => {
          doc.renamed(renamed.component.name, renamed.draft?.revision);
        }}
      />
      <ExplainConfigDialog
        instance={instance}
        componentId={componentId}
        config={doc.config}
        open={explaining}
        onOpenChange={setExplaining}
      />
      {draft && (
        <PublishDialog
          open={dialog === "publish"}
          onOpenChange={(open) => {
            setDialog(open ? "publish" : undefined);
          }}
          instance={instance}
          componentId={component.id}
          version={draft.version}
          evalsHref={`${scoped}/evals`}
          beforeCheck={doc.save}
          onPublished={() => undefined}
        />
      )}
      {component.current_version && (
        <PromoteDialog
          open={dialog === "promote"}
          onOpenChange={(open) => {
            setDialog(open ? "promote" : undefined);
          }}
          instance={instance}
          componentId={component.id}
          version={component.current_version}
        />
      )}
      <ConflictDialog
        open={doc.conflict !== undefined}
        savedBy={doc.conflict?.savedBy}
        savedAt={doc.conflict?.savedAt}
        onKeep={doc.resolveConflict}
      />
    </div>
  );
}
