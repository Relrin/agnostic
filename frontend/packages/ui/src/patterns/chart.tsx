// Charts: Recharts with the chart tokens, and always a "View as table" alternative.
import { useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
  type BarShapeProps,
} from "recharts";

import { cn } from "../lib/cn";

export type BarSeries = { key: string; label: string; color: string };

/** The space left between two stacked segments, so neighbouring colours never touch. */
const SEGMENT_GAP = 2;
const AXIS_TICK = { fill: "var(--fg-muted)", fontSize: 12 } as const;

/** Stacked bars per category (e.g. runs per day by component type), with a y-axis and gridlines. */
export function StackedBarChart({
  data,
  series,
  categoryKey,
  categoryLabel,
  label,
  title,
  height = 200,
  formatCategory = (value) => value,
  formatValue = (value) => String(value),
  formatTick,
  endLabels = false,
  className,
}: {
  data: readonly Record<string, string | number>[];
  series: readonly BarSeries[];
  categoryKey: string;
  /** Header of the category column in the table view; defaults to `categoryKey`. */
  categoryLabel?: string;
  /** Accessible name: "Runs per day, Oct 25 to Oct 31". */
  label: string;
  /** A visible heading, shown left of the legend. */
  title?: ReactNode;
  height?: number;
  formatCategory?: (value: string) => string;
  formatValue?: (value: number) => string;
  /** Y-axis labels, when they read better rounder than the values ("3 M" against "2.99 M"). */
  formatTick?: (value: number) => string;
  /** Show each series' value for the last category next to the legend ("Workflow 237"). */
  endLabels?: boolean;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const last = data.at(-1);
  // A one-series chart needs no legend: the title already says what the bars are.
  const legend = series.length > 1 || endLabels;
  const segment = (index: number) => {
    const below = series.slice(0, index);
    return function Segment(props: BarShapeProps) {
      const { x, y, width, height: barHeight } = props;
      const row = props.payload as Record<string, unknown> | undefined;
      const stacked = below.some((item) => Number(row?.[item.key] ?? 0) > 0);
      const visible = stacked ? barHeight - SEGMENT_GAP : barHeight;
      if (!(visible > 0) || !(width > 0)) return null;
      return <rect x={x} y={y} width={width} height={visible} fill={series[index]?.color} />;
    };
  };
  return (
    <figure className={cn("flex min-w-0 flex-col gap-3", className)} aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {title && <h2 className="text-[14px] font-medium">{title}</h2>}
        <div className="ml-auto flex flex-wrap items-center gap-4 text-[12px] text-fg-secondary">
          {legend &&
            series.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-2">
                <span aria-hidden className="size-3" style={{ background: item.color }} />
                {item.label}
                {endLabels && last && (
                  <span className="font-medium text-fg tabular-nums">
                    {formatValue(Number(last[item.key] ?? 0))}
                  </span>
                )}
              </span>
            ))}
          <button
            type="button"
            className="hover:text-white cursor-pointer text-fg underline decoration-[rgb(236_237_239/0.32)] underline-offset-3"
            aria-pressed={asTable}
            onClick={() => {
              setAsTable(!asTable);
            }}
          >
            {asTable ? "View as chart" : "View as table"}
          </button>
        </div>
      </div>
      {asTable ? (
        <table className="w-full text-[13px]" aria-label={label}>
          <thead>
            <tr className="border-b border-border-subtle text-left text-[12px] text-fg-muted">
              <th scope="col" className="py-2 font-medium">
                {categoryLabel ?? categoryKey}
              </th>
              {series.map((item) => (
                <th key={item.key} scope="col" className="py-2 text-right font-medium">
                  {item.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={String(row[categoryKey])} className="border-b border-border-subtle last:border-0">
                <td className="py-2">{formatCategory(String(row[categoryKey]))}</td>
                {series.map((item) => (
                  <td key={item.key} className="py-2 text-right tabular-nums">
                    {formatValue(Number(row[item.key] ?? 0))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="w-full" style={{ height }} role="img" aria-label={label}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={[...data]}
              margin={{ top: 4, right: 0, bottom: 0, left: -8 }}
              barCategoryGap="20%"
            >
              <CartesianGrid vertical={false} stroke="var(--track)" />
              <XAxis
                dataKey={categoryKey}
                tickFormatter={(value: string) => formatCategory(value)}
                tick={AXIS_TICK}
                axisLine={{ stroke: "rgb(236 237 239 / 0.12)" }}
                tickLine={false}
                tickMargin={8}
              />
              <YAxis
                tickFormatter={(value: number) => (formatTick ?? formatValue)(value)}
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
                tickCount={4}
                width={48}
              />
              <ChartTooltip
                cursor={{ fill: "rgb(236 237 239 / 0.04)" }}
                contentStyle={{
                  background: "var(--surface-raised)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
                labelFormatter={(value) =>
                  formatCategory(typeof value === "string" || typeof value === "number" ? String(value) : "")
                }
              />
              {series.map((item, index) => (
                <Bar
                  key={item.key}
                  dataKey={item.key}
                  name={item.label}
                  stackId="stack"
                  fill={item.color}
                  shape={segment(index)}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}

/** Horizontal share bars ("Model usage by runs"). */
export function ShareList({
  items,
}: {
  items: readonly { key: string; label: string; value: string; share: number }[];
}) {
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item) => (
        <li key={item.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
            <span className="truncate font-mono">{item.label}</span>
            <span className="shrink-0 text-fg-muted tabular-nums">{item.value}</span>
          </div>
          <div className="h-1.5 bg-track">
            <div
              className="h-full bg-chart-1"
              style={{ width: `${String(Math.round(item.share * 100))}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A thin relative bar (4px) for ranked lists such as "Slowest span types". */
export function ThinBar({ share, label }: { share: number; label?: string }) {
  return (
    <div className="h-1 w-full rounded-bar bg-track" role={label ? "img" : undefined} aria-label={label}>
      <div
        className="h-full rounded-bar bg-neutral-mark"
        style={{ width: `${String(Math.round(Math.min(Math.max(share, 0), 1) * 100))}%` }}
      />
    </div>
  );
}
