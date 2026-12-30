// The workflow builder (`studio/workflows/:id`, `?view=steps|graph|code&node=`). The shell's top bar carries the
// component, its draft state and the page actions (Versions, Playground, Share, Save draft, Publish); the toolbar
// below has the view switch (Steps / Graph / Code), undo and redo, zoom and auto-layout, Run test with its progress,
// and the validation. Then the palette, the Steps view (or the graph, or the code) and a side panel: the inspector,
// the Playground or Share, with the problems below. Every view edits one document: the selected step highlights its
// lines, and the cursor in the code selects a step. A workflow defined in code (`?source=code`) opens locked, with
// "Duplicate to edit" as the way to change it.
import {
  describeError,
  studioGetCanvasLayoutOptions,
  studioPutCanvasLayout,
  studioStepStatsOptions,
  studioValidateWorkflow,
} from "@agnostic/api";
import { findInstance, useCan, useDebouncedCallback, useInstances, withQueryFn } from "@agnostic/core";
import {
  CodePane,
  ConflictDialog,
  DefinedInCodeCallout,
  DefinedInCodeChip,
  DraftStatus,
  DuplicateDialog,
  RenameComponentDialog,
  IncomingChip,
  PublishDialog,
  SourceBar,
  VersionsDrawer,
  incomingMarks,
  unpublished,
  useCodeDocument,
  useComponentSource,
  useConfigSchema,
  useDebouncedValue,
  useDefinedInCode,
  useDraftDocument,
  useRegistry,
  type DraftDocument,
  type DuplicateSource,
  type FormContext,
} from "@agnostic/studio";
import {
  Button,
  Callout,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ErrorState,
  LoadingRows,
  PageActions,
  SegmentedControl,
  Tooltip,
  cn,
  toast,
} from "@agnostic/ui";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Code2,
  Copy,
  EllipsisVertical,
  History,
  LayoutGrid,
  ListOrdered,
  Minus,
  Pencil,
  Play,
  Plus,
  Redo2,
  Share2,
  Undo2,
  Waypoints,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import { CanvasProvider, WorkflowCanvas, useCanvas } from "./canvas";
import { BuilderProvider, useActions, type Builder } from "./context";
import { useExecutorDetails } from "./executor-details";
import { createBuilderStore, useBuilder } from "./history";
import { Inspector } from "./inspector";
import { fromLangflow, toLangflow, type ImportResult } from "./langflow";
import { followOffsets, readCanvasState, type CanvasState } from "./notes";
import { Palette, type RegistryItems } from "./palette";
import { ProblemsPanel, nodePathOf, problemCounts } from "./problems";
import { PLAYGROUND_INPUT, PlaygroundPanel, stepResults, useTestRun } from "./run-test";
import { useExecutors, useWorkflowSchema } from "./schema";
import { SharePanel } from "./share-panel";
import { StepToolsProvider, mergeResults, useStepToolsState } from "./step-tools";
import { StepsView } from "./steps-view";
import { flatten, followPaths, nodeName, stepCount } from "./tree";

type View = "steps" | "graph" | "code";
type Panel = "inspector" | "playground" | "share" | "none";
const ZOOM = { min: 0.5, max: 1.5, step: 0.1 };
const VALIDATE_MS = 400;
const LAYOUT_SAVE_MS = 1_500;

function useBuilderSearch(): [
  { view: View; node: string | undefined },
  (next: { view?: View; node?: string | undefined }) => void,
] {
  const raw = useSearch({ strict: false }) as unknown as Record<string, unknown>;
  const navigate = useNavigate();
  // `canvas` is what the graph view was called before the Steps view existed; old links still open it.
  const view: View =
    raw.view === "code" ? "code" : raw.view === "graph" || raw.view === "canvas" ? "graph" : "steps";
  const node = typeof raw.node === "string" && raw.node ? raw.node : undefined;
  return [
    { view, node },
    (next) => {
      void navigate({
        to: ".",
        search: (previous: Record<string, unknown>) => ({
          ...previous,
          ...("view" in next ? { view: next.view } : {}),
          ...("node" in next ? { node: next.node } : {}),
        }),
        replace: true,
      });
    },
  ];
}

/** `/i/:instance/studio/workflows/:componentId`. */
export function WorkflowBuilderPage() {
  const params = useParams({ strict: false }) as unknown as Record<string, string | undefined>;
  const instance = params.instance ?? "";
  const componentId = params.componentId ?? "";
  return (
    <CanvasProvider>
      {useDefinedInCode() ? (
        <CodeDefinedWorkflow instance={instance} componentId={componentId} />
      ) : (
        <StoredWorkflow instance={instance} componentId={componentId} />
      )}
    </CanvasProvider>
  );
}

function StoredWorkflow({ instance, componentId }: { instance: string; componentId: string }) {
  const doc = useDraftDocument(instance, componentId);
  return <WorkflowBuilder instance={instance} componentId={componentId} doc={doc} />;
}

function CodeDefinedWorkflow({ instance, componentId }: { instance: string; componentId: string }) {
  const doc = useCodeDocument(instance, "workflow", componentId);
  return <WorkflowBuilder instance={instance} componentId={componentId} doc={doc} />;
}

function useValidation(instance: string, doc: DraftDocument) {
  const settled = useDebouncedValue(doc.config, VALIDATE_MS);
  return useQuery({
    queryKey: [instance, "studio", "workflow-validate", settled],
    queryFn: settled
      ? async () =>
          (
            await studioValidateWorkflow({
              path: { instance },
              body: { config: settled },
              throwOnError: true,
            })
          ).data
      : skipToken,
    staleTime: Infinity,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

/** Running step N of M: how far the test run got among the workflow's steps (containers don't count). */
function progressOf(
  config: DraftDocument["config"],
  results: ReadonlyMap<string, { status: string }>,
): { at: number; of: number } {
  const steps = flatten(config).filter((item) => item.type === "Step");
  const started = steps.filter((item) => {
    const status = results.get(nodeName(item.node))?.status;
    return status !== undefined && status !== "idle";
  });
  return { at: Math.max(1, started.length), of: steps.length };
}

/** Downloads `content` as a file. */
function download(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ImportDialog({
  result,
  onCancel,
  onApply,
}: {
  result: ImportResult | undefined;
  onCancel: () => void;
  onApply: (result: ImportResult) => void;
}) {
  const notes = result?.notes.length ?? 0;
  const steps = result?.steps.length ?? 0;
  return (
    <Dialog
      open={result !== undefined}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import the Langflow flow</DialogTitle>
          <DialogDescription>
            {result?.source === "agnostic"
              ? "This flow was exported from Studio: it replaces the draft's steps exactly as they were."
              : "Its components that pass messages on become steps, in the order they run. It replaces the draft's steps; Undo brings them back."}
          </DialogDescription>
        </DialogHeader>
        {result && (
          <div className="flex flex-col gap-2 text-[13px]">
            <p className="m-0">
              {`${String(steps)} top-level step${steps === 1 ? "" : "s"}${notes ? `, ${String(notes)} note${notes === 1 ? "" : "s"}` : ""}.`}
            </p>
            {result.warnings.length > 0 && (
              <ul aria-label="What doesn't carry over" className="m-0 flex flex-col gap-1 pl-4 text-warning">
                {result.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="secondary" size="32" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="32"
            onClick={() => {
              if (result) onApply(result);
            }}
          >
            Replace the steps
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WorkflowBuilder({
  instance,
  componentId,
  doc,
}: {
  instance: string;
  componentId: string;
  doc: DraftDocument;
}) {
  const locked = doc.origin === "code";
  const source = useComponentSource(instance, componentId, !locked);
  const [store] = useState(createBuilderStore);
  const canWrite = useCan("components:write", instance);
  const readOnly = canWrite.allowed !== true || !doc.draft;
  const [duplicating, setDuplicating] = useState<DuplicateSource | undefined>(undefined);
  const [renaming, setRenaming] = useState(false);
  const actions = useActions(doc, store, readOnly);
  const schema = useWorkflowSchema();
  const workflowSchema = useConfigSchema("workflow");
  const registry = useRegistry(instance);
  const { options: executors } = useExecutors(instance, componentId);
  const instances = useInstances();
  const instanceName = findInstance(instances.data, instance)?.display_name ?? instance;
  const [search, setSearch] = useBuilderSearch();
  const [dialog, setDialog] = useState<"versions" | "publish" | undefined>(undefined);
  const [panel, setPanel] = useState<Panel>("inspector");
  const [zoom, setZoom] = useState(1);
  const [importing, setImporting] = useState<ImportResult | undefined>(undefined);
  const importInput = useRef<HTMLInputElement>(null);
  const flow = useCanvas();
  const [layoutVersion, setLayoutVersion] = useState(0);
  // A field focused in the form or the code wins over the selected step until the selection changes.
  const [fieldFocus, setFieldFocus] = useState<{ selected: string | undefined; path: string | undefined }>({
    selected: undefined,
    path: undefined,
  });
  const inspector = useRef<HTMLElement>(null);
  const selected = useBuilder(store, (state) => state.selected);
  const canUndo = useBuilder(store, (state) => state.past.length > 0);
  const canRedo = useBuilder(store, (state) => state.future.length > 0);
  const validation = useValidation(instance, doc);
  const run = useTestRun(instance, componentId);
  const details = useExecutorDetails(instance, doc.config);
  const scoped = `/i/${encodeURIComponent(instance)}`;
  const draft = doc.draft;

  // Selection and the URL's `node` follow each other; the selected step is what the code highlights.
  const initial = useRef(search.node);
  useEffect(() => {
    if (initial.current) store.getState().select(initial.current);
  }, [store]);
  useEffect(() => {
    if (selected !== search.node) setSearch({ node: selected });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection writes the URL
  }, [selected]);
  // Selecting a step shows its settings (adjusted while rendering, as React suggests for derived state).
  const [shownSelection, setShownSelection] = useState(selected);
  if (selected !== shownSelection) {
    setShownSelection(selected);
    if (selected) setPanel("inspector");
  }
  const focusedPath = fieldFocus.selected === selected ? (fieldFocus.path ?? selected) : selected;
  const setFocusedPath = (path: string | undefined) => {
    setFieldFocus({ selected: store.getState().selected, path });
  };

  const stats = useQuery({
    ...withQueryFn(
      studioStepStatsOptions({ path: { instance, component_id: componentId }, query: { window: "7d" } }),
    ),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: !locked,
  });
  const averages = useMemo(
    () => new Map((stats.data?.steps ?? []).map((item) => [item.name, item.avg_ms])),
    [stats.data],
  );
  const layoutQuery = useQuery({
    ...withQueryFn(
      studioGetCanvasLayoutOptions({
        path: { instance, component_id: componentId },
        query: { version: draft?.version ?? 1 },
      }),
    ),
    enabled: Boolean(draft),
    staleTime: Infinity,
  });
  // Manual moves and sticky notes, as edited here or as last saved for this draft.
  const [canvasState, setCanvasState] = useState<CanvasState | undefined>(undefined);
  const shown = useMemo<CanvasState>(
    () => canvasState ?? readCanvasState(layoutQuery.data?.layout),
    [canvasState, layoutQuery.data],
  );
  const saveLayout = useDebouncedCallback((next: CanvasState) => {
    if (!draft || readOnly) return;
    void studioPutCanvasLayout({
      path: { instance, component_id: componentId },
      body: { version: draft.version, layout: { positions: next.positions, notes: next.notes } },
    });
  }, LAYOUT_SAVE_MS);
  const updateCanvas = (next: Partial<CanvasState>) => {
    const merged = { ...shown, ...next };
    setCanvasState(merged);
    saveLayout(merged);
  };
  // Manual moves are kept by node path: after an edit each one follows its node (removing a step renumbers the
  // steps after it), so a step never takes over the place another one was moved to.
  const previousConfig = useRef(doc.config);
  useEffect(() => {
    const before = previousConfig.current;
    previousConfig.current = doc.config;
    if (!before || !doc.config || before === doc.config) return;
    const positions = followOffsets(shown.positions, followPaths(before, doc.config));
    if (positions !== shown.positions) updateCanvas({ positions });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new config moves the offsets
  }, [doc.config]);
  const tools = useStepToolsState({
    instance,
    componentId,
    config: doc.config,
    version: draft?.version,
    canWrite: !readOnly,
    lastMessage: run.lastMessage,
    beforeRun: doc.save,
  });
  const testResults = useMemo(() => stepResults(run.state?.steps), [run.state?.steps]);
  const results = useMemo(
    () => mergeResults(testResults, { single: tools.single, frozen: tools.frozen }),
    [testResults, tools.single, tools.frozen],
  );
  const problems = useMemo(() => problemCounts(validation.data), [validation.data]);
  const registryItems = useMemo<RegistryItems>(() => {
    const names = (type: string) => registry.byType(type).map((entry) => entry.name);
    return {
      model: names("model"),
      tool: names("tool"),
      knowledge: names("knowledge"),
      schema: names("schema"),
    };
  }, [registry]);
  const endpoint = findInstance(instances.data, instance)?.endpoint_url ?? "";

  if (doc.isPending) return <LoadingRows rows={8} label="Loading the workflow" />;
  if (doc.error || !doc.detail) {
    return (
      <div className="p-6">
        <ErrorState {...describeError(doc.error ?? new Error("This workflow couldn't be found."))} />
      </div>
    );
  }
  const detail = doc.detail;
  const component = detail.component;
  const builder: Builder = { instance, componentId, doc, store, readOnly, actions };
  const count = stepCount(doc.config);
  const sentence = validation.data?.sentence ?? `${String(count)} step${count === 1 ? "" : "s"} · checking…`;
  const valid = validation.data?.validation.ok;
  const errorCount =
    validation.data?.validation.layers
      .flatMap((layer) => layer.diagnostics)
      .filter((item) => item.severity === "error").length ?? 0;
  const validLabel =
    valid === false
      ? `${String(errorCount)} problem${errorCount === 1 ? "" : "s"}`
      : valid
        ? "Valid"
        : "Checking…";
  const inputSchema = doc.config?.input_schema;
  const inputLabel =
    typeof inputSchema === "string" ? inputSchema : inputSchema ? "structured input" : "input";
  // A stored workflow is copied from its current (or newest) version; one in code only when its config is known.
  const canDuplicate = canWrite.allowed === true && (!locked || Boolean(doc.config));
  const duplicate = () => {
    setDuplicating({ id: component.id, name: component.name, origin: locked ? "code" : "studio" });
  };

  const exportFlow = async () => {
    const exported = await toLangflow({
      config: doc.config,
      id: component.id,
      name: component.name,
      inputLabel,
      offsets: shown.positions,
      notes: shown.notes,
      viewport: flow.getViewport(),
    });
    download(`${component.id}.langflow.json`, `${JSON.stringify(exported, null, 2)}\n`);
    toast.success(`Exported ${component.id}.langflow.json`);
  };
  const exportJson = () => {
    download(`${component.id}.workflow.json`, `${JSON.stringify(doc.config ?? {}, null, 2)}\n`);
    toast.success(`Exported ${component.id}.workflow.json`);
  };
  const openPlayground = () => {
    setPanel("playground");
    requestAnimationFrame(() => document.getElementById(PLAYGROUND_INPUT)?.focus());
  };
  const runTest = async () => {
    if (!draft) return;
    const message = run.lastMessage;
    if (!message) {
      openPlayground();
      return;
    }
    setPanel("playground");
    if (await doc.save()) run.start(message, draft.version);
  };
  const running = run.state?.status === "running" || run.state?.status === "pending";
  const progress = progressOf(doc.config, testResults);
  const togglePanel = (next: Panel) => {
    setPanel((current) => (current === next ? "none" : next));
  };
  const readImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setImporting(fromLangflow(JSON.parse(await file.text())));
    } catch (error) {
      toast.error(error instanceof SyntaxError ? "This file isn't JSON." : (error as Error).message);
    }
  };
  const applyImport = (result: ImportResult) => {
    actions.updateWorkflow("Import a Langflow flow", (config) => {
      config.steps = result.steps;
    });
    updateCanvas({ positions: {}, notes: result.notes });
    setImporting(undefined);
    setLayoutVersion((current) => current + 1);
    toast.success("Imported the Langflow flow.");
  };

  const workflowCtx: FormContext | undefined = doc.config
    ? {
        config: doc.config,
        onChange: (update) => {
          actions.updateWorkflow("Edit the workflow settings", (config) => {
            const next = update({ ...config });
            for (const key of Object.keys(config)) if (!(key in next)) Reflect.deleteProperty(config, key);
            Object.assign(config, next);
          });
        },
        spans: doc.spans,
        focusedPath,
        onFocusPath: setFocusedPath,
        registry,
        readOnly,
        isCodeOwned: (path) =>
          doc.source.codeOwned.some((owned) => path === owned || path.startsWith(`${owned}.`)),
        onEditInCode: (path) => {
          setFocusedPath(path);
          setSearch({ view: "code" });
        },
      }
    : undefined;

  return (
    <BuilderProvider value={builder}>
      <StepToolsProvider value={tools}>
        <div className="flex h-full min-h-0 flex-col">
          {/* The shell's breadcrumb already reads "Build › Workflows"; the bar adds the workflow and its state. */}
          <PageActions side="start">
            <span className="inline-flex min-w-0 items-center gap-2">
              <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
              <span className="truncate font-mono text-[13px] text-fg">{component.id}</span>
            </span>
            {locked ? (
              <DefinedInCodeChip definition={doc.definedInCode} />
            ) : (
              <>
                <DraftStatus doc={doc} />
                <IncomingChip instance={instance} componentId={componentId} />
              </>
            )}
          </PageActions>
          <PageActions>
            {locked && canDuplicate && (
              <Button variant="primary" size="32" onClick={duplicate}>
                <Copy aria-hidden />
                Duplicate to edit
              </Button>
            )}
            {!locked && (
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
            )}
            {draft && canWrite.allowed && (
              <Button
                variant="outline"
                size="32"
                aria-pressed={panel === "playground"}
                className={cn(panel === "playground" && "bg-track")}
                onClick={() => {
                  if (panel === "playground") setPanel("none");
                  else openPlayground();
                }}
              >
                <Play aria-hidden className="fill-accent text-accent" />
                Playground
              </Button>
            )}
            <Button
              variant="outline"
              size="32"
              aria-pressed={panel === "share"}
              className={cn(panel === "share" && "bg-track")}
              onClick={() => {
                togglePanel("share");
              }}
            >
              <Waypoints aria-hidden />
              Share
            </Button>
            {draft && canWrite.allowed && (
              <Button
                variant="outline"
                size="32"
                disabled={doc.state === "saving" || doc.state === "saved"}
                onClick={() => void doc.save()}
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
            {!locked && (canWrite.allowed === true || canDuplicate) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="icon" size="32" aria-label="More actions">
                    <EllipsisVertical aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canWrite.allowed && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setRenaming(true);
                      }}
                    >
                      <Pencil aria-hidden />
                      Rename
                    </DropdownMenuItem>
                  )}
                  {canDuplicate && (
                    <DropdownMenuItem onSelect={duplicate}>
                      <Copy aria-hidden />
                      Duplicate
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </PageActions>
          <input
            ref={importInput}
            type="file"
            accept="application/json,.json"
            aria-label="Langflow flow to import"
            className="hidden"
            onChange={(event) => void readImport(event)}
          />
          {locked && (
            <div className="mx-6 mt-3">
              <DefinedInCodeCallout
                kind="workflow"
                definition={doc.definedInCode}
                canDuplicate={canDuplicate}
                onDuplicate={duplicate}
              />
            </div>
          )}
          {!draft && !locked && (
            <Callout tone="info" className="mx-6 mt-3" title="No open draft">
              {`The current version is v${String(component.current_version ?? "")}. Start a draft from Versions to edit it.`}
            </Callout>
          )}
          <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle px-6 py-2">
            <SegmentedControl
              label="Builder view"
              value={search.view}
              onValueChange={(view) => {
                setSearch({ view });
              }}
              options={[
                { value: "steps", label: "Steps", icon: <ListOrdered aria-hidden /> },
                { value: "graph", label: "Graph", icon: <Share2 aria-hidden /> },
                { value: "code", label: "Code", icon: <Code2 aria-hidden /> },
              ]}
            />
            <div className="flex items-center gap-1 rounded-[9px] border border-border px-1">
              <Button
                variant="icon"
                size="28"
                aria-label="Undo"
                disabled={!canUndo || readOnly}
                onClick={actions.undo}
              >
                <Undo2 aria-hidden />
              </Button>
              <Button
                variant="icon"
                size="28"
                aria-label="Redo"
                disabled={!canRedo || readOnly}
                onClick={actions.redo}
              >
                <Redo2 aria-hidden />
              </Button>
            </div>
            {search.view === "steps" && (
              <div
                role="group"
                aria-label="Zoom"
                className="flex items-center gap-1 rounded-[9px] border border-border px-1"
              >
                <Button
                  variant="icon"
                  size="28"
                  aria-label="Zoom out"
                  disabled={zoom <= ZOOM.min}
                  onClick={() => {
                    setZoom((current) => Math.max(ZOOM.min, Math.round((current - ZOOM.step) * 10) / 10));
                  }}
                >
                  <Minus aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="28"
                  aria-label="Reset zoom to 100%"
                  className="min-w-12 font-mono"
                  onClick={() => {
                    setZoom(1);
                  }}
                >
                  {`${String(Math.round(zoom * 100))}%`}
                </Button>
                <Button
                  variant="icon"
                  size="28"
                  aria-label="Zoom in"
                  disabled={zoom >= ZOOM.max}
                  onClick={() => {
                    setZoom((current) => Math.min(ZOOM.max, Math.round((current + ZOOM.step) * 10) / 10));
                  }}
                >
                  <Plus aria-hidden />
                </Button>
              </div>
            )}
            {search.view !== "code" && (
              <Button
                variant="ghost"
                size="28"
                onClick={() => {
                  if (search.view === "steps") {
                    // The Steps view always lays itself out: auto-layout brings it back to 100% at the top.
                    setZoom(1);
                    document.querySelector('[aria-label="Workflow steps"]')?.scrollTo({ top: 0, left: 0 });
                    return;
                  }
                  updateCanvas({ positions: {} });
                  setLayoutVersion((current) => current + 1);
                }}
              >
                <LayoutGrid aria-hidden />
                Auto-layout
              </Button>
            )}
            <span className="flex-1" />
            {draft && canWrite.allowed && (
              <Button variant="outline" size="28" disabled={running} onClick={() => void runTest()}>
                <Play aria-hidden className="fill-accent text-accent" />
                Run test
              </Button>
            )}
            {running && (
              <span className="text-[13px] text-accent" aria-live="polite">
                {`Running step ${String(Math.min(progress.at, progress.of))} of ${String(progress.of)}`}
              </span>
            )}
            <Tooltip
              content={
                <span className="flex flex-col gap-0.5">
                  <span>{sentence}</span>
                  {run.state?.status === "completed" && <span>The last test passed.</span>}
                  <span className="text-fg-muted">
                    Every Step and every container (Steps, Parallel, Condition, Loop, Router) counts as a
                    step.
                  </span>
                </span>
              }
            >
              <button
                type="button"
                className={cn(
                  "inline-flex h-7 cursor-default items-center gap-1.5 rounded-control border-0 bg-transparent px-1.5 text-[13px] focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none",
                  valid === false ? "text-danger" : "text-fg-secondary",
                )}
                aria-live="polite"
                aria-label={`${validLabel}: ${sentence}`}
              >
                {valid === false ? (
                  <CircleAlert aria-hidden className="size-4" />
                ) : (
                  <CircleCheck aria-hidden className="size-4 text-success" />
                )}
                {validLabel}
              </button>
            </Tooltip>
            {unpublished(doc.base?.config, doc.config) && (
              <span className="font-mono text-[11.5px] text-warning">
                {unpublished(doc.base?.config, doc.config)}
              </span>
            )}
          </div>
          <div className="flex min-h-0 flex-1">
            {search.view !== "code" && (
              <Palette
                executors={executors}
                registry={registryItems}
                registryHref={(type, name) =>
                  type && name
                    ? `${scoped}/studio/registry/${type}/${encodeURIComponent(name)}`
                    : `${scoped}/studio/registry`
                }
                scheduleHref={`${scoped}/scheduler`}
                onIo={(action) => {
                  if (action === "api") setPanel("share");
                  else openPlayground();
                }}
              />
            )}
            {search.view === "steps" ? (
              <StepsView
                config={doc.config}
                results={results}
                problems={problems}
                zoom={zoom}
                onOpenInspector={() => {
                  setPanel("inspector");
                }}
              />
            ) : search.view === "graph" ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
                <WorkflowCanvas
                  config={doc.config}
                  inputLabel={inputLabel}
                  results={results}
                  problems={problems}
                  stats={averages}
                  details={details}
                  offsets={shown.positions}
                  notes={shown.notes}
                  onNotes={(notes) => {
                    updateCanvas({ notes });
                  }}
                  onArrange={updateCanvas}
                  onOpenInspector={() => {
                    setPanel("inspector");
                    requestAnimationFrame(() => inspector.current?.focus());
                  }}
                  layoutVersion={layoutVersion}
                />
              </div>
            ) : (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col p-3">
                <CodePane
                  code={doc.code}
                  source={doc.source}
                  onCode={doc.setCode}
                  onGenerate={doc.generateFromForm}
                  config={doc.config}
                  kind="workflow"
                  focusedPath={focusedPath}
                  onFocusPath={(path) => {
                    setFocusedPath(path);
                    const node = path ? nodePathOf(path) : undefined;
                    if (node && node !== store.getState().selected) store.getState().select(node);
                  }}
                  registryHref={(entry) => `${scoped}/studio/registry/tool/${encodeURIComponent(entry)}`}
                  uncommitted={undefined}
                  pending={doc.state === "dirty"}
                  readOnly={readOnly}
                  sourceBar={
                    locked ? undefined : (
                      <SourceBar instance={instance} componentId={componentId} canWrite={!readOnly} />
                    )
                  }
                  incomingMarks={locked ? undefined : incomingMarks(source.data, doc.draft?.version)}
                />
              </div>
            )}
            {panel === "playground" && draft ? (
              <PlaygroundPanel
                run={run}
                instance={instance}
                instanceName={instanceName}
                componentName={component.name}
                version={draft.version}
                config={doc.config}
                results={results}
                beforeRun={doc.save}
                onClose={() => {
                  setPanel("none");
                }}
              />
            ) : panel === "share" ? (
              <SharePanel
                workflowId={component.id}
                instanceName={instanceName}
                endpoint={endpoint}
                onExportJson={exportJson}
                onExportLangflow={() => void exportFlow()}
                onImportLangflow={
                  readOnly
                    ? undefined
                    : () => {
                        importInput.current?.click();
                      }
                }
                onClose={() => {
                  setPanel("none");
                }}
              />
            ) : panel === "inspector" ? (
              <Inspector
                ref={inspector}
                instance={instance}
                componentId={componentId}
                schema={schema}
                executors={executors}
                workflowForm={{
                  sections: workflowSchema.sections,
                  fields: workflowSchema.fields,
                  ctx: workflowCtx,
                }}
                focusedPath={focusedPath}
                onFocusPath={setFocusedPath}
                results={results}
                onOpenCode={() => {
                  setSearch({ view: "code" });
                }}
                onClose={() => {
                  setPanel("none");
                }}
              />
            ) : null}
          </div>
          <ProblemsPanel validation={validation.data} />
          <ImportDialog
            result={importing}
            onCancel={() => {
              setImporting(undefined);
            }}
            onApply={applyImport}
          />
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
            kind="workflow"
            source={duplicating}
            onOpenChange={(open) => {
              if (!open) setDuplicating(undefined);
            }}
          />
          <RenameComponentDialog
            instance={instance}
            target={renaming ? { id: component.id, name: component.name, kind: "workflow" } : undefined}
            onClose={() => {
              setRenaming(false);
            }}
            before={() => (doc.state === "dirty" ? doc.save() : Promise.resolve())}
            onRenamed={(renamed) => {
              doc.renamed(renamed.component.name, renamed.draft?.revision);
            }}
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
          <ConflictDialog
            open={doc.conflict !== undefined}
            savedBy={doc.conflict?.savedBy}
            savedAt={doc.conflict?.savedAt}
            onKeep={doc.resolveConflict}
          />
        </div>
      </StepToolsProvider>
    </BuilderProvider>
  );
}
