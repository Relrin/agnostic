// The step palette ("Search steps"): logic primitives and every executor a step can run (agents and agent teams,
// functions, workflows), plus what the instance's registry offers around them (models, tools, knowledge, schemas)
// and the ways a run comes in and goes out. Sections collapse and a search opens every section with a match. Drag
// an executor or a primitive onto a "+", or click it to add it after the selected step (or at the end). Registry
// entries open in the registry: in a workflow they're used through the agents that hold them.
import { Input, PaletteItem, cn } from "@agnostic/ui";
import { Link } from "@tanstack/react-router";
import {
  ChevronRight,
  Clock,
  Cpu,
  FileJson,
  Library,
  MessageSquare,
  MessagesSquare,
  Plus,
  Reply,
  Webhook,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";

import { DRAG_TYPE, useBuilderContext, type DragItem } from "./context";
import { kindLabel, type ExecutorOption } from "./schema";
import { parentOf, rootSteps, type Executor, type NodeType, type Slot } from "./tree";

const LOGIC: { type: NodeType; description: string }[] = [
  { type: "Step", description: "Run an agent, agent team or function" },
  { type: "Router", description: "Pick one choice by selector" },
  { type: "Condition", description: "If / else on a CEL check" },
  { type: "Loop", description: "Repeat until an end condition" },
  { type: "Parallel", description: "Run branches at once" },
  { type: "Steps", description: "Group steps in sequence" },
];

export type IoAction = "api" | "chat" | "schedule";

const IO: { name: string; description: string; icon: LucideIcon; action: IoAction }[] = [
  {
    name: "Webhook input",
    description: "Start a run with a POST to its run endpoint",
    icon: Webhook,
    action: "api",
  },
  { name: "Chat input", description: "Start a run from a chat message", icon: MessageSquare, action: "chat" },
  { name: "Schedule trigger", description: "Start a run on a schedule", icon: Clock, action: "schedule" },
  {
    name: "Webhook response",
    description: "The run's output, returned to the caller",
    icon: Reply,
    action: "api",
  },
  {
    name: "Chat output",
    description: "The run's output, shown in the chat",
    icon: MessagesSquare,
    action: "chat",
  },
];

/** Registry entries shown in the palette, by section. */
export type RegistryItems = Record<"model" | "tool" | "knowledge" | "schema", string[]>;

const REGISTRY_SECTIONS: { type: keyof RegistryItems; label: string; icon: LucideIcon; color: string }[] = [
  { type: "model", label: "Models", icon: Cpu, color: "var(--entity-model)" },
  { type: "tool", label: "Tools", icon: Wrench, color: "var(--entity-tool)" },
  { type: "knowledge", label: "Knowledge", icon: Library, color: "var(--node-loop)" },
  { type: "schema", label: "Schemas", icon: FileJson, color: "var(--info)" },
];

function dragStart(item: DragItem) {
  return (event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
    event.dataTransfer.effectAllowed = "copy";
  };
}

function Section({
  label,
  count,
  open,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className="flex flex-col gap-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-control border-0 bg-transparent px-1.5 text-left text-[13px] font-medium text-fg hover:bg-surface-hover focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none"
      >
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-fg-muted transition-transform"
          style={{ transform: open ? "rotate(90deg)" : undefined }}
        />
        <span className="flex-1">{label}</span>
        <span className="font-mono text-[12px] font-normal text-fg-muted">{count}</span>
      </button>
      {open && <div className="flex flex-col gap-0.5 pl-3">{children}</div>}
    </section>
  );
}

/** A palette row that isn't a step: it opens something (a registry entry, the Share panel…). */
function LinkItem({
  icon: Icon,
  color,
  name,
  description,
  mono = false,
  to,
  onClick,
}: {
  icon: LucideIcon;
  color: string;
  name: string;
  description?: string | undefined;
  mono?: boolean;
  to?: string | undefined;
  onClick?: (() => void) | undefined;
}) {
  const body = (
    <>
      <Icon aria-hidden className="size-4 shrink-0" style={{ color }} strokeWidth={1.5} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-[13px] text-fg", mono && "font-mono text-[12px]")}>{name}</span>
        {description && <span className="truncate text-[11px] text-fg-muted">{description}</span>}
      </span>
    </>
  );
  const className =
    "flex w-full cursor-pointer items-center gap-2.5 rounded-control border-0 bg-transparent px-1.5 py-1 text-left no-underline hover:bg-surface-hover focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none";
  return to ? (
    <Link to={to} className={className}>
      {body}
    </Link>
  ) : (
    <button type="button" className={className} onClick={onClick}>
      {body}
    </button>
  );
}

export function Palette({
  executors,
  registry,
  registryHref,
  scheduleHref,
  onIo,
}: {
  executors: ExecutorOption[];
  registry: RegistryItems;
  /** The registry page; `registryHref(type, name)` an entry in it. */
  registryHref: (type?: string, name?: string) => string;
  scheduleHref: string;
  /** Webhook and chat rows open the Share panel or the Playground. */
  onIo: (action: Exclude<IoAction, "schedule">) => void;
}) {
  const { actions, store, doc, readOnly } = useBuilderContext();
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Set<string>>(
    new Set(["Workflows", "Models", "Tools", "Knowledge", "Schemas", "Functions"]),
  );
  const needle = query.trim().toLowerCase();
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle);
  const slot = (): Slot => {
    const selected = store.getState().selected;
    const place = selected ? parentOf(selected) : undefined;
    return place
      ? { parent: place.parent, lane: place.lane, index: place.index + 1 }
      : { parent: "", lane: "steps", index: rootSteps(doc.config).length };
  };
  const toggle = (label: string) => {
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };
  // A search opens every section with a match.
  const isOpen = (label: string) => Boolean(needle) || !closed.has(label);
  const logic = LOGIC.filter((item) => matches(item.type));
  const matching = executors.filter((item) => matches(item.id));
  const io = IO.filter((item) => matches(item.name));
  const executorItem = (item: ExecutorOption) => {
    const executor: Executor = { kind: item.kind, id: item.id };
    return (
      <PaletteItem
        key={`${item.kind}:${item.id}`}
        name={item.id}
        kind={kindLabel(item.kind)}
        executor={item.kind}
        onAdd={() => {
          if (!readOnly) actions.add(slot(), "Step", executor);
        }}
        onDragStart={dragStart({ type: "Step", executor })}
      />
    );
  };
  const executorSection = (label: string, kinds: Executor["kind"][]) => {
    const items = matching.filter((item) => kinds.includes(item.kind));
    if (items.length === 0 && needle) return null;
    return (
      <Section
        key={label}
        label={label}
        count={items.length}
        open={isOpen(label)}
        onToggle={() => {
          toggle(label);
        }}
      >
        {items.length === 0 && <p className="m-0 px-1.5 py-1 text-[12px] text-fg-muted">None registered.</p>}
        {items.map(executorItem)}
      </Section>
    );
  };
  const registryCount = REGISTRY_SECTIONS.reduce(
    (sum, section) => sum + registry[section.type].filter(matches).length,
    0,
  );
  const nothing =
    needle && logic.length === 0 && matching.length === 0 && io.length === 0 && registryCount === 0;
  return (
    <aside
      aria-label="Step palette"
      className="flex min-h-0 w-[240px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-rail px-2.5 py-3"
    >
      <Input
        aria-label="Search steps"
        placeholder="Search steps"
        value={query}
        className="mb-1.5 shrink-0"
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <Section
        label="Logic"
        count={logic.length}
        open={isOpen("Logic")}
        onToggle={() => {
          toggle("Logic");
        }}
      >
        {logic.map((item) => (
          <PaletteItem
            key={item.type}
            type={item.type}
            name={item.type}
            description={item.description}
            onAdd={() => {
              if (!readOnly) actions.add(slot(), item.type);
            }}
            onDragStart={dragStart({ type: item.type })}
          />
        ))}
      </Section>
      {executorSection("Agents & teams", ["agent", "team"])}
      {executorSection("Functions", ["function"])}
      {executorSection("Workflows", ["workflow"])}
      {(io.length > 0 || !needle) && (
        <Section
          label="Inputs & outputs"
          count={io.length}
          open={isOpen("Inputs & outputs")}
          onToggle={() => {
            toggle("Inputs & outputs");
          }}
        >
          {io.map((item) => (
            <LinkItem
              key={item.name}
              icon={item.icon}
              color="var(--fg-secondary)"
              name={item.name}
              description={item.description}
              to={item.action === "schedule" ? scheduleHref : undefined}
              onClick={
                item.action === "schedule"
                  ? undefined
                  : () => {
                      onIo(item.action as Exclude<IoAction, "schedule">);
                    }
              }
            />
          ))}
        </Section>
      )}
      {REGISTRY_SECTIONS.map((section) => {
        const items = registry[section.type].filter(matches);
        if (items.length === 0 && needle) return null;
        return (
          <Section
            key={section.type}
            label={section.label}
            count={items.length}
            open={isOpen(section.label)}
            onToggle={() => {
              toggle(section.label);
            }}
          >
            {items.length === 0 && (
              <p className="m-0 px-1.5 py-1 text-[12px] text-fg-muted">None registered.</p>
            )}
            {items.map((name) => (
              <LinkItem
                key={name}
                icon={section.icon}
                color={section.color}
                name={name}
                mono
                to={registryHref(section.type, name)}
              />
            ))}
          </Section>
        );
      })}
      {nothing && <p className="m-0 px-1.5 text-[12px] text-fg-muted">Nothing matches.</p>}
      <div className="mt-auto flex flex-col gap-2 border-t border-border-subtle pt-3">
        {!readOnly && (
          <button
            type="button"
            onClick={() => {
              actions.add(slot(), "Step", undefined, "Python step");
            }}
            className="flex h-8 cursor-pointer items-center gap-2 rounded-button border border-dashed border-border-dashed bg-transparent px-3 text-[13px] text-fg hover:bg-surface-hover focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none"
          >
            <Plus aria-hidden className="size-4 text-fg-secondary" />
            New Python step
          </button>
        )}
        <Link to={registryHref()} className="px-1 text-[13px]">
          {`Open the registry · ${String(executors.length)}`}
        </Link>
      </div>
    </aside>
  );
}
