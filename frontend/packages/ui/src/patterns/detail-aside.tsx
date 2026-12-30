import type { ReactNode } from "react";

import { cn } from "../lib/cn";

/**
 * A detail panel docked to the right edge of a list page: inset background, a header block, a body that scrolls on
 * its own and an optional sticky footer. Below 1024px it stacks under the list.
 */
export function DetailAside({
  label,
  header,
  footer,
  children,
  className,
}: {
  /** Accessible name of the region, e.g. "Approval details". */
  label: string;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <aside
      aria-label={label}
      className={cn(
        "flex min-h-0 w-full min-w-0 flex-col border-t border-border-subtle bg-inset lg:max-w-[540px] lg:flex-[2_1_400px] lg:border-t-0 lg:border-l",
        className,
      )}
    >
      {header && <div className="flex flex-col gap-2 border-b border-border-subtle px-5 py-4">{header}</div>}
      <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
      {footer && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-5 py-3">
          {footer}
        </div>
      )}
    </aside>
  );
}
