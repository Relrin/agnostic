// Filter chips for a toolbar ("Component: Any"): one opens a single-choice menu, the other a small text field.
import { useId, useState, type ReactNode } from "react";

import { Button } from "../primitives/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../primitives/dropdown-menu";
import { Input } from "../primitives/input";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/popover";
import { FilterChip } from "./data";

/** Radix radio items need a non-empty value, so "no filter" gets a sentinel. */
const ANY = "__any";

/** Long ids would stretch the chip across the toolbar; the menu still shows them whole. */
function chipText(text: string): string {
  return text.length > 28 ? `${text.slice(0, 27)}…` : text;
}

export type FilterOption = { value: string; label: ReactNode; text?: string };

/** A "Label: Value" chip that opens a single-choice menu; "Any" clears it. */
export function MenuFilter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: readonly FilterOption[];
  onChange: (value: string | undefined) => void;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <FilterChip label={label} value={chipText(current?.text ?? value ?? "Any")} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuRadioGroup
          value={value ?? ANY}
          onValueChange={(next) => {
            onChange(next === ANY ? undefined : next);
          }}
        >
          <DropdownMenuRadioItem value={ANY}>Any</DropdownMenuRadioItem>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A "Label: Value" chip that opens a small text field with Apply and Clear. */
export function TextFilter({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string | undefined;
  placeholder?: string;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDraft(value ?? "");
      }}
    >
      <PopoverTrigger asChild>
        <FilterChip label={label} value={chipText(value ?? "Any")} title={value} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onChange(draft.trim() || undefined);
            setOpen(false);
          }}
        >
          <label htmlFor={id} className="text-[12px] text-fg-secondary">
            {label}
          </label>
          <Input
            id={id}
            mono
            placeholder={placeholder}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
          />
          <div className="flex justify-end gap-2">
            {value && (
              <Button
                variant="ghost"
                size="28"
                onClick={() => {
                  onChange(undefined);
                  setOpen(false);
                }}
              >
                Clear
              </Button>
            )}
            <Button type="submit" variant="primary" size="28">
              Apply
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
