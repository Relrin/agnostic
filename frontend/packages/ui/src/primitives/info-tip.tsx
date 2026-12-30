import { Info } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/cn";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * A 16px (i) button that opens a short explanation. A popover rather than a tooltip, so the text can hold links
 * and touch screens can open it.
 */
export function InfoTip({
  label,
  children,
  className,
  side = "bottom",
}: {
  /** Accessible name, e.g. "About sessions". */
  label: string;
  children: ReactNode;
  className?: string;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            "inline-grid size-4 shrink-0 cursor-help place-items-center rounded-full text-fg-muted hover:text-fg-secondary",
            className,
          )}
        >
          <Info className="size-4" strokeWidth={1.5} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side={side} align="start" className="max-w-sm text-[13px] leading-5 text-fg-secondary">
        {children}
      </PopoverContent>
    </Popover>
  );
}
