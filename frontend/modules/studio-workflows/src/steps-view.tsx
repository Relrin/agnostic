// The Steps view: the workflow read top to bottom, the way it runs. Start and End pills, a card per step, an
// "Insert step here" (+) on every connector, a Router's choices and a Condition's True / False branches side by side,
// and tinted Loop, Parallel and Steps containers holding their own steps. It edits the same tree as the graph, so a
// card selects the node the inspector edits and an insert adds a node in that exact slot.
import {
  BranchLabel,
  FlowPill,
  InsertButton,
  StepCard,
  WorkflowGlyph,
  NODE_COLORS,
  cn,
  stepKindLabel,
  tint,
} from "@agnostic/ui";
import type { Config } from "@agnostic/studio";
import { Play } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, type DragEvent, type ReactNode, type RefObject } from "react";

import { readDragItem, useBuilderContext } from "./context";
import { describeNode } from "./graph";
import { useBuilder } from "./history";
import { seconds, type StepResult } from "./run-test";
import { cantRunAlone, useStepTools } from "./step-tools";
import {
  childPath,
  children,
  executorOf,
  nodeName,
  nodeType,
  rootSteps,
  type Lane,
  type Slot,
  type WorkflowNode,
} from "./tree";

export type StepsViewProps = {
  config: Config | undefined;
  results: ReadonlyMap<string, StepResult>;
  problems: ReadonlyMap<string, number>;
  /** 1 is 100%. */
  zoom: number;
  onOpenInspector: () => void;
};

const LINE = "bg-border-strong";
const CARD = 240;
const COLUMN = 208;

/** What a card shows under its name: what a step runs, a Router's selector, a Condition's check. */
function detailOf(node: WorkflowNode): string | undefined {
  const executor = executorOf(node);
  if (executor) return executor.id;
  const chip = describeNode(node, undefined).chip;
  if (!chip || chip === "no executor yet")
    return chip === "no executor yet" ? "Nothing to run yet" : undefined;
  return chip.replace(/^(cel|fn) · /, "");
}

function Line({ height = 24, grow = false }: { height?: number; grow?: boolean }) {
  return (
    <div
      aria-hidden
      className={cn("w-0.5 shrink-0", LINE, grow && "flex-1")}
      style={grow ? { minHeight: height } : { height }}
    />
  );
}

/** A connector with its "+": inserts a step in `slot`, or drops a palette item there. */
function Connector({ slot, label }: { slot: Slot; label?: string | undefined }) {
  const { actions, readOnly } = useBuilderContext();
  const drop = useCallback(
    (event: DragEvent<HTMLButtonElement>) => {
      event.preventDefault();
      const item = readDragItem(event.dataTransfer);
      if (item) actions.drop(slot, item);
    },
    [actions, slot],
  );
  return (
    <div className={cn("relative flex h-9 w-0.5 shrink-0 items-center justify-center", LINE)}>
      {!readOnly && (
        <span className="absolute">
          <InsertButton
            label={label ?? "Insert step here"}
            onInsert={() => {
              actions.add(slot, "Step");
            }}
            onDropItem={drop}
          />
        </span>
      )}
    </div>
  );
}

/** A lane read top to bottom: a connector with its "+" before each node and after the last. */
function Sequence({
  nodes,
  parent,
  lane,
  props,
  closing = true,
}: {
  nodes: WorkflowNode[];
  parent: string;
  lane: Lane;
  props: StepsViewProps;
  /** Draw the connector after the last node (the root's leads to End). */
  closing?: boolean;
}) {
  return (
    <>
      {nodes.map((node, index) => {
        const path = childPath(parent, lane, index);
        return (
          <div key={path} className="flex flex-col items-center">
            <Connector slot={{ parent, lane, index }} />
            <NodeBlock node={node} path={path} props={props} />
          </div>
        );
      })}
      {closing && <Connector slot={{ parent, lane, index: nodes.length }} />}
    </>
  );
}

function useSelect(path: string, onOpenInspector: () => void) {
  const { store } = useBuilderContext();
  const selected = useBuilder(store, (state) => state.selected === path);
  return {
    selected,
    select: () => {
      store.getState().select(path);
      onOpenInspector();
    },
  };
}

/** ▶ on a card: run that step on its own. */
function RunAlone({ node, path }: { node: WorkflowNode; path: string }) {
  const tools = useStepTools();
  if (!tools.canRun || cantRunAlone(node)) return null;
  const name = nodeName(node) || "the step";
  return (
    <button
      type="button"
      aria-label={`Run ${name} on its own`}
      title={`Run ${name} on its own`}
      onClick={() => {
        tools.runAlone(path);
      }}
      className="relative z-10 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-fg-secondary hover:bg-surface-hover hover:text-fg focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none"
    >
      <Play aria-hidden className="size-3.5 fill-current" />
    </button>
  );
}

function Card({
  node,
  path,
  props,
  width = CARD,
}: {
  node: WorkflowNode;
  path: string;
  props: StepsViewProps;
  width?: number;
}) {
  const { selected, select } = useSelect(path, props.onOpenInspector);
  const type = nodeType(node);
  const name = nodeName(node);
  const result = props.results.get(name);
  return (
    <StepCard
      type={type}
      executor={executorOf(node)?.kind}
      title={name}
      detail={detailOf(node)}
      status={result?.status ?? "idle"}
      time={result?.ms !== undefined ? seconds(result.ms) : undefined}
      frozen={result?.frozen}
      problems={props.problems.get(path) ?? 0}
      selected={selected}
      onSelect={select}
      actions={type === "Step" ? <RunAlone node={node} path={path} /> : undefined}
      width={width}
    />
  );
}

/** Branches side by side, joined by a bar above and below. */
function Columns({ children: columns }: { children: ReactNode[] }) {
  const count = columns.length;
  return (
    <div className="flex items-stretch">
      {columns.map((column, index) => (
        <div key={index} className="relative flex flex-col items-center px-2" style={{ minWidth: COLUMN }}>
          {count > 1 && (
            <>
              <div
                aria-hidden
                className={cn("absolute top-0 h-0.5", LINE)}
                style={{ left: index === 0 ? "50%" : 0, right: index === count - 1 ? "50%" : 0 }}
              />
              <div
                aria-hidden
                className={cn("absolute bottom-0 h-0.5", LINE)}
                style={{ left: index === 0 ? "50%" : 0, right: index === count - 1 ? "50%" : 0 }}
              />
            </>
          )}
          {column}
          <Line height={16} grow />
        </div>
      ))}
    </div>
  );
}

/** A branch of a Router or a Condition: its label, then its steps. */
function Branch({
  label,
  tone,
  children: content,
}: {
  label: string;
  tone: "choice" | "true" | "else";
  children: ReactNode;
}) {
  return (
    <>
      <Line height={16} />
      <BranchLabel tone={tone}>{label}</BranchLabel>
      {content}
    </>
  );
}

function NodeBlock({ node, path, props }: { node: WorkflowNode; path: string; props: StepsViewProps }) {
  const { actions, readOnly } = useBuilderContext();
  const type = nodeType(node);
  switch (type) {
    case "Step":
      return <Card node={node} path={path} props={props} />;
    case "Router": {
      const choices = children(node, "choices");
      return (
        <div className="flex flex-col items-center">
          <Card node={node} path={path} props={props} width={300} />
          <Line height={20} />
          <Columns>
            {[
              ...choices.map((choice, index) => {
                const choicePath = childPath(path, "choices", index);
                return (
                  <Branch
                    key={choicePath}
                    label={nodeName(choice) || `Choice ${String(index + 1)}`}
                    tone="choice"
                  >
                    <Line height={12} />
                    <NodeBlock node={choice} path={choicePath} props={props} />
                  </Branch>
                );
              }),
              ...(readOnly
                ? []
                : [
                    <div key="add" className="flex flex-col items-center pt-6">
                      <InsertButton
                        label={`Add a choice to ${nodeName(node) || "the router"}`}
                        onInsert={() => {
                          actions.add({ parent: path, lane: "choices", index: choices.length }, "Step");
                        }}
                      />
                    </div>,
                  ]),
            ]}
          </Columns>
        </div>
      );
    }
    case "Condition":
      return (
        <div className="flex flex-col items-center">
          <Card node={node} path={path} props={props} width={300} />
          <Line height={20} />
          <Columns>
            {[
              <Branch key="true" label="True" tone="true">
                <Sequence nodes={children(node, "steps")} parent={path} lane="steps" props={props} />
              </Branch>,
              <Branch key="false" label="False" tone="else">
                <Sequence
                  nodes={children(node, "else_steps")}
                  parent={path}
                  lane="else_steps"
                  props={props}
                />
              </Branch>,
            ]}
          </Columns>
        </div>
      );
    case "Parallel":
    case "Loop":
    case "Steps":
      return <Container node={node} path={path} props={props} />;
  }
}

/** A tinted Loop, Parallel or Steps holding its steps; a Parallel's run side by side. */
function Container({ node, path, props }: { node: WorkflowNode; path: string; props: StepsViewProps }) {
  const { actions, readOnly } = useBuilderContext();
  const { selected, select } = useSelect(path, props.onOpenInspector);
  const type = nodeType(node);
  const color = NODE_COLORS[type];
  const name = nodeName(node);
  const inner = children(node, "steps");
  const described = describeNode(node, undefined);
  const meta =
    type === "Loop" && typeof node.max_iterations === "number"
      ? `Max ${String(node.max_iterations)}`
      : described.meta;
  const result = props.results.get(name);
  return (
    <section
      aria-label={`${type} ${name || "Untitled"}`}
      data-slot="steps-container"
      data-status={result?.status ?? "idle"}
      className={cn(
        "flex flex-col items-center rounded-panel border px-3 pt-3 pb-3",
        selected && "outline-[2px] outline-offset-[-1px] outline-accent",
      )}
      style={{ borderColor: tint(color, 0.45), backgroundColor: tint(color, 0.05) }}
    >
      <div className="flex w-full min-w-[216px] items-center gap-2">
        <WorkflowGlyph type={type} size={20} />
        <span className="text-[12px] text-fg-muted">{stepKindLabel(type)}</span>
        <button
          type="button"
          aria-label={`${type} ${name || "Untitled"}`}
          aria-pressed={selected}
          onClick={select}
          className="min-w-0 flex-1 cursor-pointer truncate rounded-type border-0 bg-transparent p-0 text-left text-[14px] font-medium text-fg focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none"
        >
          {name || "Untitled"}
        </button>
        {meta && (
          <span className="shrink-0 font-mono text-[12px]" style={{ color }}>
            {meta}
          </span>
        )}
      </div>
      {type === "Parallel" ? (
        <div className="mt-1 flex items-start">
          <Columns>
            {[
              ...inner.map((child, index) => {
                const childAt = childPath(path, "steps", index);
                return (
                  <div key={childAt} className="flex flex-col items-center">
                    <Line height={16} />
                    <NodeBlock node={child} path={childAt} props={props} />
                  </div>
                );
              }),
              ...(readOnly
                ? []
                : [
                    <div key="add" className="flex flex-col items-center pt-5">
                      <InsertButton
                        label={`Add a step to ${name || "the parallel"}`}
                        onInsert={() => {
                          actions.add({ parent: path, lane: "steps", index: inner.length }, "Step");
                        }}
                      />
                    </div>,
                  ]),
            ]}
          </Columns>
        </div>
      ) : (
        <div className="flex flex-col items-center">
          <Sequence nodes={inner} parent={path} lane="steps" props={props} />
        </div>
      )}
      {described.footer && (
        <span className="mt-1 max-w-[280px] self-start truncate font-mono text-[12px]" style={{ color }}>
          {described.footer}
        </span>
      )}
    </section>
  );
}

/**
 * Keeps the flow's spine in view. Until the person scrolls it stays centered horizontally (where Start sits), also as
 * the workflow loads and grows; zooming keeps the point at the middle of the view where it was.
 */
function useCenteredScroll(
  ref: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  zoom: number,
): () => void {
  // The middle of the view in unzoomed content pixels, and whether the person has moved the view yet.
  const state = useRef<{ x: number; y: number; touched: boolean; zoom: number }>({
    x: 0,
    y: 0,
    touched: false,
    zoom,
  });

  const place = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const current = state.current;
    if (current.touched) {
      element.scrollLeft = current.x * current.zoom - element.clientWidth / 2;
      element.scrollTop = current.y * current.zoom - element.clientHeight / 2;
    } else {
      element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
    }
  }, [ref]);

  useLayoutEffect(() => {
    state.current.zoom = zoom;
    place();
  }, [zoom, place]);

  useLayoutEffect(() => {
    const node = content.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!state.current.touched) place();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [content, place]);

  const onScroll = useCallback(() => {
    const element = ref.current;
    if (!element || !state.current.touched) return;
    const current = state.current;
    current.x = (element.scrollLeft + element.clientWidth / 2) / current.zoom;
    current.y = (element.scrollTop + element.clientHeight / 2) / current.zoom;
  }, [ref]);

  // The first wheel, pointer or key in the view hands it to the person: from then on it stays where they put it.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const touch = () => {
      const current = state.current;
      if (current.touched) return;
      current.touched = true;
      current.x = (element.scrollLeft + element.clientWidth / 2) / current.zoom;
      current.y = (element.scrollTop + element.clientHeight / 2) / current.zoom;
    };
    const events = ["wheel", "pointerdown", "keydown"] as const;
    for (const name of events) element.addEventListener(name, touch, { passive: true });
    return () => {
      for (const name of events) element.removeEventListener(name, touch);
    };
  }, [ref]);

  return onScroll;
}

export function StepsView(props: StepsViewProps) {
  const steps = rootSteps(props.config);
  const ref = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const onScroll = useCenteredScroll(ref, content, props.zoom);
  return (
    <section
      ref={ref}
      onScroll={onScroll}
      aria-label="Workflow steps"
      className="min-h-0 min-w-0 flex-1 overflow-auto bg-canvas"
    >
      {/* As wide as the flow (never clipped on the left), and at least as wide as the view, to center a narrow one. */}
      <div
        className="flex w-max min-w-full flex-col items-center px-4 pt-6 pb-10"
        style={{ zoom: props.zoom }}
      >
        <FlowPill>Start</FlowPill>
        <Line height={12} />
        <Sequence nodes={steps} parent="" lane="steps" props={props} />
        <Line height={12} />
        <FlowPill>End</FlowPill>
      </div>
    </section>
  );
}
