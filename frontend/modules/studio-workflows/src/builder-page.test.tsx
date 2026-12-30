// The workflow builder against MSW: the ticket router in the Steps view (branches, Parallel and Loop containers,
// inserting on a connector, a frozen step with its output and logs), and on the graph with its validation and stats,
// adding a step from the palette, the router's CEL checked and tried in the inspector, the executor picker, delete
// with undo from the keyboard, the code view highlighting the selected step, the Runs tab, a test run in the
// Playground lighting steps up with their output, sticky notes saved with the canvas layout, the Share panel's
// snippets, and a Langflow export imported back.
import {
  sampleOrgHandlers,
  renderPage,
  studioHandlers,
  workflowCalls,
  workflowHandlers,
  type StudioCalls,
  type WorkflowCalls,
} from "@agnostic/testing";
import { TooltipProvider } from "@agnostic/ui";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { WorkflowBuilderPage as Builder } from "./builder-page";

function WorkflowBuilderPage() {
  return (
    <TooltipProvider>
      <Builder />
    </TooltipProvider>
  );
}

type Frozen = {
  step: string;
  output: string;
  run_id: string | null;
  frozen_at: string | null;
  frozen_by: string | null;
};

let calls: StudioCalls = { saves: [], publishes: [], promotions: [] };
let flows: WorkflowCalls = workflowCalls();
let frozen: Frozen[] = [];
let unfrozen: string[] = [];
const frozenHandlers = () => [
  http.get("*/api/v1/instances/:instance/studio/components/:id/frozen-steps", () =>
    HttpResponse.json({ version: 8, steps: frozen }),
  ),
  http.delete("*/api/v1/instances/:instance/studio/components/:id/steps/:step/frozen", ({ params }) => {
    unfrozen.push(String(params.step));
    frozen = frozen.filter((item) => item.step !== params.step);
    return HttpResponse.json({ version: 8, steps: frozen });
  }),
];
const handlers = () => [
  ...frozenHandlers(),
  ...sampleOrgHandlers(),
  ...workflowHandlers(flows),
  ...studioHandlers(calls),
];
const server = setupServer(...handlers());

beforeAll(() => {
  // jsdom has no layout: React Flow and CodeMirror measure with these. Canvas nodes are clicked with fireEvent: a
  // pointer press would start React Flow's node drag, which needs a real window on the event.
  const ignore = () => undefined;
  globalThis.ResizeObserver = class {
    observe = ignore;
    unobserve = ignore;
    disconnect = ignore;
  };
  Object.defineProperty(window, "DOMMatrixReadOnly", {
    configurable: true,
    value: class {
      m22 = 1;
      constructor(transform?: string) {
        const scale = /scale\(([\d.]+)\)/.exec(transform ?? "");
        if (scale?.[1]) this.m22 = Number(scale[1]);
      }
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 1200 });
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => Object.assign([], { item: () => null }),
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  calls = { saves: [], publishes: [], promotions: [] };
  flows = workflowCalls();
  frozen = [];
  unfrozen = [];
  server.resetHandlers(...handlers());
});
afterAll(() => {
  server.close();
});

const BUILDER = {
  path: "/i/$instance/studio/workflows/$componentId",
  url: "/i/staging-agentos/studio/workflows/ticket-router",
};
const GRAPH = { ...BUILDER, url: `${BUILDER.url}?view=graph` };

async function canvas() {
  const found = await screen.findByRole("application", { name: "Workflow canvas" });
  await within(found).findByRole("button", { name: /^Step Classify ticket/ }, { timeout: 5_000 });
  return found;
}

describe("WorkflowBuilderPage", () => {
  it("draws the ticket router with its validation, stats and branches", async () => {
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    expect(
      within(board).getByRole("button", { name: "Router Route by category" }),
    ).toHaveAccessibleDescription(/^cel · input/);
    expect(within(board).getByRole("button", { name: /^Parallel Investigate/ })).toBeInTheDocument();
    expect(within(board).getByRole("button", { name: /^Loop Draft & review/ })).toBeInTheDocument();
    expect(within(board).getByText("avg 1.1 s")).toBeInTheDocument();
    expect(within(board).getByText("Start · input")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Valid: 12 steps · valid" })).toBeInTheDocument();
    expect(screen.getByText(/^Draft v8\. Based on v7\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish v8" })).toBeInTheDocument();
    const palette = screen.getByRole("complementary", { name: "Step palette" });
    expect(within(palette).getByRole("button", { name: "Add a Router" })).toBeInTheDocument();
    expect(
      within(palette).getByRole("button", { name: "Add a step running agent support-triage" }),
    ).toBeInTheDocument();
  });

  it("renames the workflow from the builder", async () => {
    const user = userEvent.setup();
    const renames: unknown[] = [];
    server.use(
      http.patch("*/instances/:instance/studio/components/:id", async ({ request, params }) => {
        renames.push({ id: params.id, body: await request.json() });
        return HttpResponse.json(
          {
            type: "about:blank",
            code: "unavailable",
            title: "Unavailable",
            status: 503,
            detail: "Try again.",
          },
          { status: 503 },
        );
      }),
    );
    renderPage(WorkflowBuilderPage, GRAPH);
    await canvas();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog", { name: /^Rename / });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Ticket desk");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => {
      expect(renames).toEqual([{ id: "ticket-router", body: { name: "Ticket desk" } }]);
    });
    expect(await within(dialog).findByText("Try again.")).toBeInTheDocument();
  });

  it("adds a step from the palette after the selected one, saves it, and undoes it", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    fireEvent.click(within(board).getByRole("button", { name: /^Step Classify ticket/ }));
    const palette = screen.getByRole("complementary", { name: "Step palette" });
    await user.click(within(palette).getByRole("button", { name: "Add a Step" }));
    expect(
      await within(board).findByRole("button", { name: "Step Step", description: /^no executor yet/ }),
    ).toBeInTheDocument();
    // Validation is debounced and then asks the server, so it can take longer than findByRole's default second.
    expect(
      await screen.findByRole("button", { name: /13 steps · 1 problem/ }, { timeout: 5_000 }),
    ).toBeInTheDocument();
    await waitFor(
      () => {
        expect(calls.saves.length).toBeGreaterThan(0);
      },
      { timeout: 5_000 },
    );
    const saved = calls.saves.at(-1)?.config as { steps: { name: string }[] };
    expect(saved.steps.map((step) => step.name)).toEqual([
      "Classify ticket",
      "Step",
      "Route by category",
      "Needs a human?",
    ]);

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(within(board).queryByRole("button", { name: "Step Step" })).not.toBeInTheDocument();
    });
  });

  it("edits the router's selector with a live check, tries it, and lists its choices", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    fireEvent.click(within(board).getByRole("button", { name: /^Router Route by category/ }));
    const inspector = screen.getByRole("complementary", { name: "Step properties" });
    expect(within(inspector).getByRole("heading", { name: "Route by category" })).toBeInTheDocument();
    expect(within(inspector).getByText("Step 2 of 12")).toBeInTheDocument();
    expect(
      await within(inspector).findByText("Returns string · every result matches a choice"),
    ).toBeInTheDocument();
    expect(flows.checks.at(-1)).toMatchObject({
      context: "router",
      choices: ["Billing", "Investigate", "Draft & review"],
    });
    expect(within(inspector).getByRole("button", { name: "previous_step_outputs" })).toBeInTheDocument();
    const choices = within(inspector).getByRole("region", { name: "Choices" });
    expect(within(choices).getByText("Parallel · 2 steps")).toBeInTheDocument();

    const sandbox = within(inspector).getByRole("region", { name: "Try the expression" });
    await user.type(
      within(sandbox).getByRole("textbox", { name: "Sample input" }),
      "I was charged twice, need a refund",
    );
    await user.click(within(sandbox).getByRole("button", { name: "Evaluate" }));
    expect(await within(sandbox).findByText('→ "Billing"')).toBeInTheDocument();
    expect(within(sandbox).getByText("Evaluated by agno on the instance.")).toBeInTheDocument();
  });

  it("removes a step from the keyboard and brings it back with undo", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    fireEvent.click(within(board).getByRole("button", { name: /^Step Classify ticket/ }));
    board.focus();
    await user.keyboard("{ArrowDown}");
    expect(within(board).getByRole("button", { name: /^Router Route by category/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.keyboard("{ArrowUp}{Delete}");
    await waitFor(() => {
      expect(within(board).queryByRole("button", { name: /^Step Classify ticket/ })).not.toBeInTheDocument();
    });
    board.focus();
    await user.keyboard("{Control>}z{/Control}");
    expect(await within(board).findByRole("button", { name: /^Step Classify ticket/ })).toBeInTheDocument();
  });

  it("shows the step's runs and its executor", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    fireEvent.click(within(board).getByRole("button", { name: /^Step Classify ticket/ }));
    const inspector = screen.getByRole("complementary", { name: "Step properties" });
    expect(within(inspector).getByText("agent · support-triage")).toBeInTheDocument();
    await user.click(within(inspector).getByRole("tab", { name: "Runs" }));
    expect(await within(inspector).findByText("Category: BILLING")).toBeInTheDocument();
  });

  it("shows the code with the selected step highlighted, and keeps the selection in the URL", async () => {
    const user = userEvent.setup();
    const { router } = renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    fireEvent.click(within(board).getByRole("button", { name: /^Router Route by category/ }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ node: "steps[1]" });
    });
    await user.click(screen.getByRole("radio", { name: "Code" }));
    const code = await screen.findByRole("textbox", { name: "Generated workflows/component.py" });
    await waitFor(() => {
      expect(code.querySelectorAll(".cm-focus-line").length).toBeGreaterThan(0);
    });
    expect(screen.getByRole("complementary", { name: "Step properties" })).toBeInTheDocument();
  });

  it("runs the draft in the Playground, lights steps up and shows a step's output", async () => {
    const user = userEvent.setup();
    const run = { run_id: "run_w1", session_id: "ses_w1", workflow_id: "ticket-router" };
    const events = [
      { event: "WorkflowStarted", ...run },
      { event: "StepStarted", ...run, step_name: "Classify ticket", step_index: 0 },
      {
        event: "StepCompleted",
        ...run,
        step_name: "Classify ticket",
        step_index: 0,
        content: "Category: BILLING",
      },
      { event: "RouterExecutionStarted", ...run, step_name: "Route by category", step_index: 1 },
      { event: "StepStarted", ...run, step_name: "Billing", step_index: 0 },
    ];
    server.use(
      http.post(
        "*/api/v1/instances/:instance/studio/components/:id/test-runs",
        () =>
          new HttpResponse(
            events
              .map(
                (item) => `event: ${item.event}
data: ${JSON.stringify(item)}

`,
              )
              .join(""),
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      ),
    );
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    await user.click(screen.getByRole("button", { name: "Playground" }));
    const playground = screen.getByRole("complementary", { name: "Playground" });
    await user.type(within(playground).getByRole("textbox", { name: "Test message" }), "I was charged twice");
    await user.click(within(playground).getByRole("button", { name: "Run" }));
    await waitFor(
      () => {
        expect(board.querySelector('[data-path="steps[0]"] [data-slot="node-card"]')).toHaveAttribute(
          "data-status",
          "done",
        );
      },
      { timeout: 5_000 },
    );
    expect(board.querySelector('[data-path="steps[1].choices[0]"] [data-slot="node-card"]')).toHaveAttribute(
      "data-status",
      "running",
    );
    await user.click(within(board).getByRole("button", { name: "Inspect the output of Classify ticket" }));
    expect(await screen.findByRole("dialog", { name: "Output of Classify ticket" })).toHaveTextContent(
      "Category: BILLING",
    );
    fireEvent.click(within(board).getByRole("button", { name: /^Step Classify ticket/ }));
    const inspector = screen.getByRole("complementary", { name: "Step properties" });
    await user.click(within(inspector).getByRole("tab", { name: "Output" }));
    expect(within(inspector).getByText("Category: BILLING")).toBeInTheDocument();
  });

  it("adds a sticky note and saves it with the canvas layout", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    await user.click(within(board).getByRole("button", { name: "Add note" }));
    await user.type(await within(board).findByRole("textbox", { name: "Note" }), "Keep route names in sync");
    await waitFor(
      () => {
        const saved = flows.layouts.at(-1) as { layout: { notes: { text: string }[] } } | undefined;
        expect(saved?.layout.notes.map((note) => note.text)).toEqual(["Keep route names in sync"]);
      },
      { timeout: 5_000 },
    );
  });

  it("exports the workflow as a Langflow flow and imports it back", async () => {
    const user = userEvent.setup();
    let blob: Blob | undefined;
    Object.assign(URL, {
      createObjectURL: (value: Blob) => {
        blob = value;
        return "blob:flow";
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderPage(WorkflowBuilderPage, GRAPH);
    const board = await canvas();
    await user.click(screen.getByRole("button", { name: "Share" }));
    const share = screen.getByRole("complementary", { name: "Share" });
    await user.click(within(share).getByRole("button", { name: /^Export workflow as JSON/ }));
    await user.click(within(share).getByRole("button", { name: "Export as Langflow JSON" }));
    await waitFor(() => {
      expect(blob).toBeDefined();
    });
    const text = (await blob?.text()) ?? "";
    const flow = JSON.parse(text) as { data: { nodes: { data: { type: string } }[] } };
    expect(flow.data.nodes[0]?.data.type).toBe("ChatInput");

    // Remove the first step, then bring the exported flow back.
    fireEvent.click(within(board).getByRole("button", { name: /^Step Classify ticket/ }));
    board.focus();
    await user.keyboard("{Delete}");
    await waitFor(() => {
      expect(within(board).queryByRole("button", { name: /^Step Classify ticket/ })).not.toBeInTheDocument();
    });
    await user.upload(
      screen.getByLabelText("Langflow flow to import"),
      new File([text], "ticket-router.langflow.json", { type: "application/json" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Import the Langflow flow" });
    expect(dialog).toHaveTextContent("exported from Studio");
    await user.click(within(dialog).getByRole("button", { name: "Replace the steps" }));
    expect(await within(board).findByRole("button", { name: /^Step Classify ticket/ })).toBeInTheDocument();
  });
  it("reads the workflow top to bottom in the Steps view, with branches and containers", async () => {
    renderPage(WorkflowBuilderPage, BUILDER);
    const steps = await screen.findByRole("region", { name: "Workflow steps" });
    await within(steps).findByRole("button", { name: "Agent step Classify ticket" });
    expect(within(steps).getByText("Start")).toBeInTheDocument();
    expect(within(steps).getByText("End")).toBeInTheDocument();
    expect(within(steps).getByRole("button", { name: "Router Route by category" })).toBeInTheDocument();
    // The router's choices are its branches; the condition branches on True and False.
    for (const label of ["Billing", "Investigate", "Draft & review", "True", "False"]) {
      expect(within(steps).getAllByText(label).length).toBeGreaterThan(0);
    }
    const parallel = within(steps).getByRole("region", { name: "Parallel Investigate" });
    expect(within(parallel).getByRole("button", { name: "Agent step Search KB" })).toBeInTheDocument();
    expect(
      within(parallel).getByRole("button", { name: "Function step Check status page" }),
    ).toBeInTheDocument();
    const loop = within(steps).getByRole("region", { name: "Loop Draft & review" });
    expect(within(loop).getByText("Max 3")).toBeInTheDocument();
    expect(within(loop).getByRole("button", { name: "Agent step Review tone" })).toBeInTheDocument();
    expect(within(steps).getByRole("button", { name: "Agent team step Escalate" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Steps" })).toHaveAttribute("aria-checked", "true");
  });

  it("inserts a step on a connector and opens it in the inspector", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, BUILDER);
    const steps = await screen.findByRole("region", { name: "Workflow steps" });
    await within(steps).findByRole("button", { name: "Agent step Classify ticket" });
    const [first] = within(steps).getAllByRole("button", { name: "Insert step here" });
    if (!first) throw new Error("The Steps view has no connector.");
    await user.click(first);
    expect(await within(steps).findByRole("button", { name: "Step Step" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const inspector = screen.getByRole("complementary", { name: "Step properties" });
    expect(within(inspector).getByRole("heading", { name: "Step" })).toBeInTheDocument();
    expect(within(inspector).getByRole("tab", { name: "Parameters" })).toBeInTheDocument();
    await waitFor(
      () => {
        const saved = calls.saves.at(-1)?.config as { steps: { name: string }[] } | undefined;
        expect(saved?.steps.map((step) => step.name)).toEqual([
          "Step",
          "Classify ticket",
          "Route by category",
          "Needs a human?",
        ]);
      },
      { timeout: 5_000 },
    );
    await user.click(within(inspector).getByRole("button", { name: "Close inspector" }));
    expect(screen.queryByRole("complementary", { name: "Step properties" })).not.toBeInTheDocument();
  });

  it("shows a frozen step with the output it reuses, its logs, and unfreezes it", async () => {
    const user = userEvent.setup();
    frozen = [
      {
        step: "Classify ticket",
        output: "Category: BILLING",
        run_id: "run_w1",
        frozen_at: new Date(Date.now() - 2 * 60_000).toISOString(),
        frozen_by: "Sam Rivera",
      },
    ];
    renderPage(WorkflowBuilderPage, BUILDER);
    const steps = await screen.findByRole("region", { name: "Workflow steps" });
    const card = await within(steps).findByRole("button", {
      name: "Agent step Classify ticket",
      description: /frozen, reuses its last output/,
    });
    expect(within(steps).getByText("Frozen")).toHaveAttribute(
      "title",
      "Reuses its last output when a later step runs on its own",
    );
    expect(within(steps).getByRole("button", { name: "Run Classify ticket on its own" })).toBeInTheDocument();
    await user.click(card);
    const inspector = screen.getByRole("complementary", { name: "Step properties" });
    await user.click(within(inspector).getByRole("tab", { name: "Output" }));
    expect(within(inspector).getByText("Category: BILLING")).toBeInTheDocument();
    expect(within(inspector).getByText("Frozen from the run 2 min ago")).toBeInTheDocument();
    await user.click(within(inspector).getByRole("tab", { name: "Logs" }));
    expect(within(inspector).getByText("frozen: reuses this output")).toBeInTheDocument();
    await user.click(within(inspector).getByRole("tab", { name: "Output" }));
    await user.click(within(inspector).getByRole("button", { name: "Unfreeze" }));
    await waitFor(() => {
      expect(unfrozen).toEqual(["Classify ticket"]);
    });
    await waitFor(() => {
      expect(within(steps).queryByText("Frozen")).not.toBeInTheDocument();
    });

    await user.click(within(steps).getByRole("button", { name: "Agent step Billing" }));
    await user.click(within(inspector).getByRole("tab", { name: "Logs" }));
    expect(
      within(inspector).getByText("No logs. This step wasn't reached in the current test run."),
    ).toBeInTheDocument();
  });

  it("shares the workflow: API snippets, MCP, the agent card and the AG-UI client", async () => {
    const user = userEvent.setup();
    renderPage(WorkflowBuilderPage, BUILDER);
    await screen.findByRole("region", { name: "Workflow steps" });
    await user.click(screen.getByRole("button", { name: "Share" }));
    const share = screen.getByRole("complementary", { name: "Share" });
    expect(within(share).getByLabelText("cURL snippet")).toHaveTextContent(
      /curl -X POST ".*\/workflows\/ticket-router\/runs"/,
    );
    expect(within(share).getByText(/The API runs the published version/)).toHaveTextContent("workflows:run");
    await user.click(within(share).getByRole("tab", { name: "Python" }));
    expect(within(share).getByLabelText("Python snippet")).toHaveTextContent("requests.post(");
    await user.click(within(share).getByRole("button", { name: /^A2A agent card/ }));
    expect(within(share).getByLabelText("Agent card URL")).toHaveTextContent(
      "/a2a/workflows/ticket-router/.well-known/agent-card.json",
    );
    await user.click(within(share).getByRole("button", { name: /^Serve over MCP/ }));
    expect(within(share).getByLabelText("MCP client config")).toHaveTextContent('"mcpServers"');
    await user.click(within(share).getByRole("button", { name: "Close share" }));
    expect(screen.queryByRole("complementary", { name: "Share" })).not.toBeInTheDocument();
  });
});
