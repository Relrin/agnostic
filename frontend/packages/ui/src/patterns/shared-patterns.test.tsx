// Shared page pieces: top-bar actions sent from a page, the (i) explainer, the native select, both switch sizes, the
// table's clickable rows with their chevron, the docked detail panel, entity kind words and status chips.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { StatusPill, statusLabel } from "../primitives/badge";
import { NativeSelect, Switch } from "../primitives/form";
import { InfoTip } from "../primitives/info-tip";
import { DataTable } from "./data";
import { DetailAside } from "./detail-aside";
import { KindLabel, entityKindLabel } from "./entity-kind";
import { PageActions, PageActionsOutlet, PageActionsProvider } from "./page-actions";
import { PageIntro } from "./page-header";

describe("PageActions", () => {
  it("renders the page's actions in the top bar outlet", () => {
    render(
      <PageActionsProvider>
        <header data-testid="bar">
          <PageActionsOutlet side="end" />
        </header>
        <main data-testid="page">
          <PageActions>
            <button type="button">New schedule</button>
          </PageActions>
        </main>
      </PageActionsProvider>,
    );
    const button = screen.getByRole("button", { name: "New schedule" });
    expect(screen.getByTestId("bar")).toContainElement(button);
    expect(screen.getByTestId("page")).not.toContainElement(button);
  });

  it("renders in place without a provider", () => {
    render(
      <PageActions>
        <button type="button">Refresh</button>
      </PageActions>,
    );
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });
});

describe("PageIntro and InfoTip", () => {
  it("puts the explainer behind an (i) button named after the title", () => {
    render(<PageIntro title="Sessions">Every conversation with an agent.</PageIntro>);
    expect(screen.getByRole("heading", { level: 1, name: "Sessions" })).toBeInTheDocument();
    expect(screen.queryByText("Every conversation with an agent.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "About sessions" }));
    expect(screen.getByText("Every conversation with an agent.")).toBeInTheDocument();
  });

  it("opens on click with links inside", () => {
    render(
      <InfoTip label="Folder access">
        Readable by <a href="/roles">Operators</a>.
      </InfoTip>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Folder access" }));
    expect(screen.getByRole("link", { name: "Operators" })).toBeInTheDocument();
  });
});

describe("NativeSelect", () => {
  it("is a labelled select that reports changes", () => {
    const onChange = vi.fn();
    render(
      <NativeSelect aria-label="Database" value="a" onChange={onChange}>
        <option value="a">agno-db</option>
        <option value="b">traces-db</option>
      </NativeSelect>,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Database" }), { target: { value: "b" } });
    expect(onChange).toHaveBeenCalledOnce();
  });
});

describe("Switch", () => {
  it.each([
    ["sm", "translate-x-3.5", "translate-x-0.5"],
    ["md", "translate-x-5", "translate-x-1"],
  ] as const)("keeps the %s knob inset the same on and off", (size, on, off) => {
    const { rerender } = render(
      <Switch size={size} checked label="Enabled" hideLabel onCheckedChange={() => undefined} />,
    );
    const knob = () => screen.getByRole("switch", { name: "Enabled" }).firstElementChild;
    expect(knob()).toHaveClass(on);
    rerender(
      <Switch size={size} checked={false} label="Enabled" hideLabel onCheckedChange={() => undefined} />,
    );
    expect(knob()).toHaveClass(off);
  });

  it("toggles", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} label="Gate publish" onCheckedChange={onChange} />);
    fireEvent.click(screen.getByRole("switch", { name: "Gate publish" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("DataTable", () => {
  const rows = [
    { id: "a", name: "daily-brief" },
    { id: "b", name: "weekly-digest" },
  ];
  const columns = [{ id: "name", header: "Schedule", cell: (row: (typeof rows)[number]) => row.name }];

  it("adds a chevron column and opens a row by click or Enter", () => {
    const onRowClick = vi.fn();
    render(
      <DataTable
        label="Schedules"
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={onRowClick}
      />,
    );
    expect(screen.getByRole("columnheader", { name: "Open" })).toBeInTheDocument();
    const row = screen.getByText("weekly-digest").closest("tr");
    if (!row) throw new Error("row missing");
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });

  it("has no chevron when rows aren't clickable", () => {
    render(<DataTable label="Schedules" rows={rows} columns={columns} rowKey={(r) => r.id} />);
    expect(screen.queryByRole("columnheader", { name: "Open" })).not.toBeInTheDocument();
  });
});

describe("DetailAside", () => {
  it("is a named region with header, body and footer", () => {
    render(
      <DetailAside
        label="Job details"
        header={<h2>run_42</h2>}
        footer={<button type="button">Requeue</button>}
      >
        Failure reason
      </DetailAside>,
    );
    const region = screen.getByRole("complementary", { name: "Job details" });
    expect(region).toHaveTextContent("run_42");
    expect(region).toHaveTextContent("Failure reason");
    expect(screen.getByRole("button", { name: "Requeue" })).toBeInTheDocument();
  });
});

describe("KindLabel", () => {
  it("normalises kind words", () => {
    expect(entityKindLabel("agent_team")).toBe("Agent team");
    expect(entityKindLabel("teams")).toBe("Agent team");
    expect(entityKindLabel("tool")).toBe("Tool");
    render(<KindLabel kind="workflow" />);
    expect(screen.getByText("Workflow")).toHaveClass("text-entity-workflow");
  });
});

describe("StatusPill", () => {
  it("uses sentence case and stays quiet for OK states when asked", () => {
    expect(statusLabel("IN_PROGRESS")).toBe("In progress");
    const { rerender } = render(<StatusPill status="FAILED" />);
    expect(screen.getByText("Failed")).toHaveAttribute("data-slot", "badge");
    rerender(<StatusPill status="COMPLETED" quietWhenOk />);
    expect(screen.getByText("Completed")).toHaveAttribute("data-slot", "status-text");
  });
});
