import { cn } from "../lib/cn";
import { createContext, use, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Slots = { start: HTMLElement | null; end: HTMLElement | null };
type SlotSetters = {
  setStart: (node: HTMLElement | null) => void;
  setEnd: (node: HTMLElement | null) => void;
};

const SlotsContext = createContext<Slots>({ start: null, end: null });
const SettersContext = createContext<SlotSetters | null>(null);

/** Lets a page put its own buttons and status text into the shell's top bar. Wrap the shell once. */
export function PageActionsProvider({ children }: { children: ReactNode }) {
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  return (
    <SettersContext value={{ setStart, setEnd }}>
      <SlotsContext value={{ start, end }}>{children}</SlotsContext>
    </SettersContext>
  );
}

/** Where the top bar shows what pages send with `PageActions`. */
export function PageActionsOutlet({ side }: { side: "start" | "end" }) {
  const setters = use(SettersContext);
  return (
    <div
      ref={side === "start" ? setters?.setStart : setters?.setEnd}
      data-slot={`page-actions-${side}`}
      className={cn(
        "flex flex-wrap items-center gap-2 empty:hidden lg:flex-nowrap",
        side === "start" && "min-w-0",
      )}
    />
  );
}

/**
 * The page's primary actions and status ("New schedule", "Scheduler running"), shown at the right of the top bar
 * (or after the breadcrumb with `side="start"`). Outside a provider they render in place.
 */
export function PageActions({ children, side = "end" }: { children: ReactNode; side?: "start" | "end" }) {
  const slots = use(SlotsContext);
  const setters = use(SettersContext);
  const target = side === "start" ? slots.start : slots.end;
  if (!setters) return <div className="flex flex-wrap items-center gap-2">{children}</div>;
  return target ? createPortal(children, target) : null;
}
