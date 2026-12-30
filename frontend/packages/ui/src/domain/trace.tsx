// Trace views: a virtualized waterfall with ticks, depth indent, error bars and ghost bars from a comparison run;
// a tree with coloured kind words; and the span attribute table (OpenInference keys).
import { useState, type ReactNode } from "react";

import { cn } from "../lib/cn";
import { useDensityContext } from "../lib/density";
import { ROW_HEIGHTS, niceTicks, tickLabel, visibleRange } from "../lib/virtual";
import { KindLabel } from "../patterns/entity-kind";
import { Badge } from "../primitives/badge";

export type SpanKindName = "workflow" | "step" | "agent" | "team" | "model" | "tool" | "other";

export type SpanRowView = {
  id: string;
  name: string;
  kind: SpanKindName;
  depth: number;
  startMs: number;
  durationMs: number;
  failed: boolean;
};

export type GhostBar = { startMs: number; durationMs: number };

/** Rows shown before the list scrolls. */
const VISIBLE_ROWS = 14;

/** Seconds with one decimal ("30.0 s"); two for spans under 0.1 s, which would otherwise all read "0.0 s". */
function seconds(value: number): string {
  return `${(value / 1_000).toFixed(value > 0 && value < 100 ? 2 : 1)} s`;
}

/** The kind word in its entity colour; spans of no known kind show none. */
function SpanKind({ kind }: { kind: SpanKindName }) {
  return kind === "other" ? null : <KindLabel kind={kind} className="shrink-0 font-normal" />;
}

function pct(value: number, total: number): string {
  return `${String(total > 0 ? Math.min(Math.max((value / total) * 100, 0), 100) : 0)}%`;
}

/** Scrollable fixed-height rows that render only what is in view (2 000+ spans stay smooth). */
function VirtualRows<T>({
  rows,
  rowHeight,
  height,
  render,
  label,
}: {
  rows: readonly T[];
  rowHeight: number;
  height: number;
  render: (row: T, index: number) => ReactNode;
  label: string;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const viewport = Math.min(height, rows.length * rowHeight);
  const [start, end] = visibleRange(scrollTop, viewport, rowHeight, rows.length);
  return (
    <div
      role="rowgroup"
      aria-label={label}
      className="relative overflow-y-auto"
      style={{ height: viewport }}
      onScroll={(event) => {
        setScrollTop(event.currentTarget.scrollTop);
      }}
    >
      <div style={{ height: rows.length * rowHeight, position: "relative" }}>
        {rows.slice(start, end).map((row, offset) => (
          <div
            key={start + offset}
            className="absolute inset-x-0"
            style={{ top: (start + offset) * rowHeight, height: rowHeight }}
          >
            {render(row, start + offset)}
          </div>
        ))}
      </div>
    </div>
  );
}

export function SpanWaterfall({
  spans,
  totalMs,
  selectedId,
  onSelect,
  ghosts,
  height,
  label = "Span waterfall",
}: {
  spans: readonly SpanRowView[];
  totalMs: number;
  selectedId?: string | undefined;
  onSelect?: (id: string) => void;
  /** Baseline timings drawn under the matching spans (dashed). */
  ghosts?: Readonly<Record<string, GhostBar>> | undefined;
  height?: number;
  label?: string;
}) {
  const rowHeight = ROW_HEIGHTS[useDensityContext()].table;
  const scale = Math.max(
    totalMs,
    ...Object.values(ghosts ?? {}).map((ghost) => ghost.startMs + ghost.durationMs),
  );
  const ticks = niceTicks(scale);
  return (
    <div role="table" aria-label={label} aria-rowcount={spans.length} className="min-w-[560px] text-[12.5px]">
      <div
        role="row"
        className="grid h-8 grid-cols-[210px_1fr_72px] items-center border-b border-border-subtle text-[12px] font-medium text-fg-muted"
      >
        <span role="columnheader" className="px-3">
          Span
        </span>
        <span role="columnheader" className="relative mx-3 h-full font-normal tabular-nums">
          <span className="sr-only">Timeline</span>
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden
              className="absolute top-[7px] -translate-x-1/2 whitespace-nowrap first:translate-x-0"
              style={{ left: pct(tick, scale) }}
            >
              {tickLabel(tick)}
            </span>
          ))}
        </span>
        <span role="columnheader" className="pr-3 text-right">
          Duration
        </span>
      </div>
      <VirtualRows
        rows={spans}
        rowHeight={rowHeight}
        height={height ?? rowHeight * VISIBLE_ROWS}
        label={label}
        render={(span) => {
          const ghost = ghosts?.[span.id];
          const selected = span.id === selectedId;
          return (
            <div
              role="row"
              aria-selected={selected}
              tabIndex={0}
              onClick={() => onSelect?.(span.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect?.(span.id);
                }
              }}
              className={cn(
                "grid h-full cursor-pointer grid-cols-[210px_1fr_72px] items-center border-b border-border-subtle hover:bg-[rgb(236_237_239/0.04)] focus-visible:outline-offset-[-2px]",
                selected && "bg-track hover:bg-track",
              )}
            >
              <span
                role="cell"
                className="flex min-w-0 items-center gap-2 pr-3"
                style={{ paddingLeft: 12 + span.depth * 14 }}
              >
                <span className="truncate font-mono text-[12px]">{span.name}</span>
                <SpanKind kind={span.kind} />
              </span>
              <span role="cell" className="relative mx-3 h-full">
                {ticks.map((tick) => (
                  <span
                    key={tick}
                    aria-hidden
                    className="absolute inset-y-0 w-px bg-border-subtle"
                    style={{ left: pct(tick, scale) }}
                  />
                ))}
                <span
                  title={`${span.name}: starts at +${seconds(span.startMs)}, runs ${seconds(span.durationMs)}, ${span.failed ? "error" : "OK"}`}
                  className={cn(
                    "absolute h-3 min-w-[3px]",
                    span.failed ? "bg-danger" : "bg-neutral-mark",
                    ghost ? "top-[20%]" : "top-1/2 -translate-y-1/2",
                  )}
                  style={{ left: pct(span.startMs, scale), width: pct(span.durationMs, scale) }}
                />
                {ghost && (
                  <span
                    aria-hidden
                    data-ghost
                    className="absolute top-[62%] h-2 min-w-[3px] border-[1.5px] border-dashed border-fg-secondary"
                    style={{ left: pct(ghost.startMs, scale), width: pct(ghost.durationMs, scale) }}
                  />
                )}
              </span>
              <span
                role="cell"
                className={cn(
                  "pr-3 text-right text-[12px] tabular-nums",
                  span.failed ? "text-danger" : "text-fg-secondary",
                )}
              >
                {seconds(span.durationMs)}
              </span>
            </div>
          );
        }}
      />
    </div>
  );
}

export function SpanTree({
  spans,
  selectedId,
  onSelect,
  height,
}: {
  spans: readonly SpanRowView[];
  selectedId?: string | undefined;
  onSelect?: (id: string) => void;
  height?: number;
}) {
  const rowHeight = ROW_HEIGHTS[useDensityContext()].tree;
  return (
    <div role="tree" aria-label="Span tree" className="py-2 text-[13px]">
      <VirtualRows
        rows={spans}
        rowHeight={rowHeight}
        height={height ?? rowHeight * VISIBLE_ROWS}
        label="Spans"
        render={(span) => {
          const selected = span.id === selectedId;
          return (
            <div
              role="treeitem"
              aria-selected={selected}
              aria-level={span.depth + 1}
              tabIndex={0}
              onClick={() => onSelect?.(span.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect?.(span.id);
                }
              }}
              className={cn(
                "flex h-full cursor-pointer items-center gap-2 pr-3.5 hover:bg-[rgb(236_237_239/0.04)] focus-visible:outline-offset-[-2px]",
                selected && "bg-track hover:bg-track",
              )}
              style={{ paddingLeft: 14 + span.depth * 20 }}
            >
              <span className="truncate font-mono">{span.name}</span>
              <SpanKind kind={span.kind} />
              <span className="flex-1" />
              {span.failed && <Badge tone="danger">Error</Badge>}
              <span
                className={cn(
                  "w-16 shrink-0 text-right text-[12px] tabular-nums",
                  span.failed ? "text-danger" : "text-fg-secondary",
                )}
              >
                {seconds(span.durationMs)}
              </span>
            </div>
          );
        }}
      />
    </div>
  );
}

function attributeValue(key: string, value: unknown): ReactNode {
  if (value === null || value === undefined || value === "None")
    return <span className="text-fg-muted">null</span>;
  if (key === "status" || key.startsWith("exception.")) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return <span className={cn(text === "OK" ? "text-accent" : "text-danger")}>{text}</span>;
  }
  if (typeof value === "number") return <span className="text-[var(--syntax-number)]">{value}</span>;
  if (typeof value === "string") {
    const looksJson = value.startsWith("{") || value.startsWith("[");
    return <span className={looksJson ? "text-[var(--syntax-string)]" : "text-fg-prose"}>{value}</span>;
  }
  return <span className="text-[var(--syntax-string)]">{JSON.stringify(value)}</span>;
}

const ATTRIBUTE_ORDER = [
  "openinference.span.kind",
  "tool.name",
  "llm.model_name",
  "input.value",
  "output.value",
  "status",
  "exception.type",
  "exception.message",
];

/** Key/value table of a span's attributes, OpenInference keys first. */
export function SpanAttributes({ attributes }: { attributes: Readonly<Record<string, unknown>> }) {
  const keys = Object.keys(attributes).sort((a, b) => {
    const rank = (key: string) => (ATTRIBUTE_ORDER.includes(key) ? ATTRIBUTE_ORDER.indexOf(key) : 100);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return (
    <table className="w-full border-collapse font-mono text-[12px]" aria-label="Span attributes">
      <tbody>
        {keys.map((key) => (
          <tr key={key} className="border-t border-border-subtle first:border-0">
            <th
              scope="row"
              className="w-44 py-2 pr-3 pl-4 text-left align-top font-normal [overflow-wrap:anywhere] text-fg-muted"
            >
              {key}
            </th>
            <td className="py-2 pr-4 align-top [overflow-wrap:anywhere] whitespace-pre-wrap">
              {attributeValue(key, attributes[key])}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
