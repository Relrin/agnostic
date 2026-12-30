import { releaseRun, runRegistry } from "@agnostic/core";
import {
  API,
  CODING_RUN_ID,
  CODING_SESSION_ID,
  GATEWAY,
  codingHandlers,
  sampleCodingArtifact,
  sampleOrgHandlers,
  samplePiRunEvents,
  operateHandlers,
  renderPage,
} from "@agnostic/testing";
import { TooltipProvider } from "@agnostic/ui";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ChatPage as Page } from "./chat-page";

/** Tooltips need the provider the shell mounts. */
function ChatPage() {
  return (
    <TooltipProvider>
      <Page />
    </TooltipProvider>
  );
}

const handlers = () => [...sampleOrgHandlers(), ...operateHandlers()];
const server = setupServer(...handlers());

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers(...handlers());
  sessionStorage.clear();
  for (const key of Object.keys(runRegistry.getState().streams)) releaseRun(key);
});
afterAll(() => {
  server.close();
});

const SESSION_URL = "/i/prod-agentos/chat/agents/support-triage/ses_7f3a91c2";
const PATH = "/i/$instance/chat/$kind/$componentId/$sessionId";

describe("ChatPage", () => {
  it("shows the session list, the paused run and an inline approval", async () => {
    const user = userEvent.setup();
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });
    const sessions = await screen.findByRole("navigation", { name: "Sessions for support-triage" });
    const current = within(sessions).getByRole("button", { name: /Refund for order 4471/ });
    expect(current).toHaveAttribute("aria-current", "page");
    // The paused session says so; rows show the time only, not who started them.
    expect(within(current).getByText("Paused")).toBeInTheDocument();
    expect(within(sessions).queryByText(/cust_8812/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New session" })).toBeInTheDocument();

    const run = await screen.findByRole("article", { name: "Run run_9f2c41" });
    expect(within(run).getByText("Paused")).toBeInTheDocument();
    expect(within(run).getAllByText("refund_customer").length).toBeGreaterThan(0);
    expect(within(run).getByText("Awaiting approval")).toBeInTheDocument();
    expect(screen.getByText("Please refund 49 for cus_8812")).toBeInTheDocument();
    // A paused run keeps its actions; Copy and Retry are icon buttons with names.
    const actions = within(run).getByRole("toolbar", { name: "Run actions" });
    expect(within(actions).getByRole("button", { name: "Copy response" })).toBeInTheDocument();
    expect(within(actions).getByRole("button", { name: "Fork session" })).toBeInTheDocument();
    expect(within(actions).getByRole("link", { name: "View trace" })).toHaveAttribute(
      "href",
      "/i/prod-agentos/traces?run_id=run_9f2c41",
    );

    const approval = await screen.findByRole("region", { name: "Approval required for refund_customer" });
    expect(within(approval).getByLabelText("Tool arguments")).toHaveTextContent('"amount": 49');
    expect(within(approval).getByText(/^Requested /)).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Approve refund" })).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(within(approval).getByRole("button", { name: "Edit arguments" })).toBeInTheDocument();
    await user.click(within(approval).getByRole("button", { name: "Why you can approve this" }));
    expect(await screen.findByText(/You can approve because you hold/)).toHaveTextContent(
      "approvals:write on prod-agentos",
    );
    expect(screen.getByRole("textbox", { name: "Message Support triage" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mention member" })).toBeDisabled();
  });

  it("labels the session details and splits the tokens in a tooltip", async () => {
    server.use(
      http.get(`${GATEWAY}/sessions/:session`, () =>
        HttpResponse.json({
          session_id: "ses_7f3a91c2",
          session_name: "Refund for order 4471",
          session_state: { status: "paused", order_id: "4471" },
          user_id: "cust_8812",
          agent_id: "support-triage",
          metrics: { input_tokens: 1648, output_tokens: 458, total_tokens: 2106 },
          created_at: "2026-11-01T10:41:00Z",
        }),
      ),
    );
    const user = userEvent.setup();
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });
    const rail = await screen.findByRole("complementary", { name: "Session" });
    for (const label of ["Session ID", "User ID", "Started", "Runs", "Tokens"])
      expect(within(rail).getByText(label)).toBeInTheDocument();
    expect(within(rail).getByText("ses_7f3a91c2")).toBeInTheDocument();
    const tokens = within(rail).getByText("2,106");
    expect(tokens).toHaveTextContent("1,648 input, 458 output");
    await user.hover(tokens);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("1,648 input, 458 output");
    expect(within(rail).getByRole("heading", { name: "Session state" })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: "Rename session" })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: "Delete session" })).toBeInTheDocument();
  });

  it("approves with edited arguments through the control plane, then streams the continuation", async () => {
    const decisions: unknown[] = [];
    const resumes: string[] = [];
    const run = { run_id: "run_9f2c41", session_id: "ses_7f3a91c2", agent_id: "support-triage" };
    const replay = [
      { event: "RunStarted", event_index: 0, ...run },
      {
        event: "RunPaused",
        event_index: 1,
        ...run,
        tools: [{ tool_call_id: "call_refund", tool_name: "refund_customer" }],
      },
      { event: "RunContinued", event_index: 2, ...run },
      { event: "RunContent", event_index: 3, ...run, content: "Refunded 45.00 to cus_8812." },
      { event: "RunCompleted", event_index: 4, ...run },
    ]
      .map(
        (event) => `event: ${event.event}
data: ${JSON.stringify(event)}

`,
      )
      .join("");
    server.use(
      http.post(`${API}/instances/:instance/approvals/:approval/decide`, async ({ request }) => {
        decisions.push(await request.json());
        return HttpResponse.json({
          approval_id: "apr_1",
          instance_id: "ins_x",
          decision: "approve",
          status: "approved",
          run_id: "run_9f2c41",
          session_id: "ses_7f3a91c2",
          continue_state: "continued",
          continue_detail: null,
          already_resolved: false,
          args_changed: ["amount"],
        });
      }),
      // The run continued in the background: the page replays it from the start through /resume.
      http.post(`${GATEWAY}/agents/:agent/runs/:run/resume`, async ({ request }) => {
        resumes.push(await request.text());
        return new HttpResponse(replay, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    const user = userEvent.setup();
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });
    const approval = await screen.findByRole("region", { name: "Approval required for refund_customer" });
    await user.click(within(approval).getByRole("button", { name: "Edit arguments" }));
    const editor = within(approval).getByLabelText("Tool arguments (JSON)");
    await user.clear(editor);
    await user.click(editor);
    await user.paste('{"customer_id": "cus_8812", "amount": 45, "reason": "requested in chat"}');
    await user.click(within(approval).getByRole("button", { name: "Approve with edits" }));
    expect(await screen.findByText("Refunded 45.00 to cus_8812.")).toBeInTheDocument();
    expect(
      within(screen.getByRole("article", { name: "Run run_9f2c41" })).getByText("Completed"),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(resumes).toEqual(["session_id=ses_7f3a91c2"]);
    });
    expect(decisions).toEqual([
      {
        decision: "approve",
        edited_args: { customer_id: "cus_8812", amount: 45, reason: "requested in chat" },
      },
    ]);
  });

  it("explains when the person can't decide", async () => {
    server.use(
      http.get(`${API}/me/access`, () =>
        HttpResponse.json({
          user_id: "usr_viewer",
          instance_id: "ins_x",
          org_role: "member",
          roles: ["Viewer"],
          token_scopes: ["agents:read", "sessions:read", "approvals:read"],
          runtime_scopes: ["agents:read", "sessions:read", "approvals:read"],
          control_plane_scopes: ["org:read", "os:read"],
          grants: [],
        }),
      ),
    );
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });
    const approval = await screen.findByRole("region", { name: "Approval required for refund_customer" });
    expect(
      within(approval).getByText("Waiting for someone with approvals:write on prod-agentos."),
    ).toBeInTheDocument();
    expect(within(approval).queryByRole("button", { name: /^Approve/ })).not.toBeInTheDocument();
  });

  it("shows a coding agent's harness and its tool calls as cards", async () => {
    server.use(
      ...codingHandlers(),
      http.get(`${GATEWAY}/sessions/:session`, () =>
        HttpResponse.json({
          session_id: CODING_SESSION_ID,
          session_name: "Support report",
          agent_id: "repo-coder",
        }),
      ),
      http.get(`${GATEWAY}/sessions/:session/runs`, () =>
        HttpResponse.json([
          {
            run_id: CODING_RUN_ID,
            agent_id: "repo-coder",
            status: "COMPLETED",
            run_input: "Write the support volume report",
            events: samplePiRunEvents,
            created_at: 1793534400,
          },
        ]),
      ),
      http.get(`${GATEWAY}/agnostic/v1/artifacts`, () =>
        HttpResponse.json({ data: [sampleCodingArtifact], scanned_sessions: 1 }),
      ),
    );
    renderPage(ChatPage, { path: PATH, url: `/i/prod-agentos/chat/agents/repo-coder/${CODING_SESSION_ID}` });
    expect(await screen.findByRole("button", { name: "Coding agent: Pi on Docker" })).toBeInTheDocument();

    const run = await screen.findByRole("article", { name: `Run ${CODING_RUN_ID}` });
    const calls = within(run).getByRole("list", { name: "Tool calls" });
    expect(within(calls).getByRole("group", { name: "write: outputs/report.md" })).toBeInTheDocument();
    expect(within(calls).getByLabelText("Diff of outputs/report.md")).toHaveTextContent("+| Q3 | 97 |");
    const bash = within(calls).getByRole("group", { name: /^bash: wc -l outputs\/report.md/ });
    expect(within(bash).getByText("exit 1")).toBeInTheDocument();
    expect(within(run).getByText("Reasoning")).toBeInTheDocument();
    expect(
      within(run).getByText("I wrote the report to outputs/report.md and added Q3."),
    ).toBeInTheDocument();
    expect(await within(run).findByText("report.md")).toBeInTheDocument();
  });

  it("sends the reasoning effort picked in the composer, and remembers it", async () => {
    const sent: (string | null)[] = [];
    const run = { run_id: "run_effort", session_id: "ses_effort", agent_id: "support-triage" };
    const events = [
      { event: "RunStarted", event_index: 0, ...run },
      { event: "RunContent", event_index: 1, ...run, content: "Thought about it." },
      { event: "RunCompleted", event_index: 2, ...run },
    ]
      .map((event) => `event: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`)
      .join("");
    server.use(
      http.get(`${GATEWAY}/agnostic/v1/capabilities`, () =>
        HttpResponse.json({
          bridge_version: "1.0.0",
          endpoints: ["GET /agnostic/v1/capabilities", "GET /agnostic/v1/reasoning/{family}/{component_id}"],
        }),
      ),
      http.get(`${GATEWAY}/agnostic/v1/reasoning/agents/support-triage`, () =>
        HttpResponse.json({
          levels: ["low", "medium", "high"],
          configured: "medium",
          parameter: "reasoning_effort",
        }),
      ),
      http.post(`${GATEWAY}/agents/support-triage/runs`, async ({ request }) => {
        sent.push((await request.formData()).get("reasoning_effort") as string | null);
        return new HttpResponse(events, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    const user = userEvent.setup();
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });

    const picker = await screen.findByRole("button", { name: "Reasoning effort: Default" });
    await user.click(picker);
    expect(await screen.findByRole("menuitemradio", { name: /Default · Medium/ })).toBeChecked();
    await user.click(screen.getByRole("menuitemradio", { name: /^High/ }));
    expect(screen.getByRole("button", { name: "Reasoning effort: High" })).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Message Support triage" }), "think hard{Enter}");
    await waitFor(() => {
      expect(sent).toEqual(["high"]);
    });
    expect(localStorage.getItem("agnostic.reasoning.prod-agentos.support-triage")).toBe("high");
    localStorage.clear();
  });

  it("hints the send keys on the Send button instead of beside it", async () => {
    const user = userEvent.setup();
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });
    const box = await screen.findByRole("textbox", { name: "Message Support triage" });
    expect(screen.queryByText(/for a new line/)).not.toBeInTheDocument();
    await user.type(box, "hi");
    await user.hover(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findAllByText(/for a new line/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Reasoning effort/ })).not.toBeInTheDocument();
  });

  it("keeps plain chips for an ordinary agent", async () => {
    server.use(...codingHandlers());
    renderPage(ChatPage, { path: PATH, url: SESSION_URL });
    const run = await screen.findByRole("article", { name: "Run run_9f2c41" });
    expect(within(run).queryByRole("list", { name: "Tool calls" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Coding agent/ })).not.toBeInTheDocument();
  });
});
