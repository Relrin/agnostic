// The Share panel's copyable text and the single-step helpers: snippets for the run endpoint in each language, the
// MCP, A2A and AG-UI config, which steps can run on their own, and frozen outputs merged into the test run.
import { describe, expect, it } from "vitest";

import { agentCardUrl, aguiSnippet, apiSnippet, mcpConfig } from "./share-panel";
import { ago, cantRunAlone, mergeResults } from "./step-tools";

const ENDPOINT = "https://agentos.example.test/";

describe("share snippets", () => {
  it("calls the workflow's run endpoint in every language", () => {
    const url = "https://agentos.example.test/workflows/ticket-router/runs";
    expect(apiSnippet("curl", ENDPOINT, "ticket-router")).toContain(`curl -X POST "${url}"`);
    expect(apiSnippet("curl", ENDPOINT, "ticket-router")).toContain('-H "Authorization: Bearer $AGNO_PAT"');
    expect(apiSnippet("python", ENDPOINT, "ticket-router")).toContain(`    "${url}",`);
    expect(apiSnippet("js", ENDPOINT, "ticket-router")).toContain(`await fetch("${url}"`);
  });

  it("builds the MCP, A2A and AG-UI config from the endpoint", () => {
    const mcp = JSON.parse(mcpConfig(ENDPOINT, "staging-agentos")) as {
      mcpServers: Record<string, { url: string }>;
    };
    expect(mcp.mcpServers["staging-agentos"]?.url).toBe("https://agentos.example.test/mcp");
    expect(agentCardUrl(ENDPOINT, "ticket router")).toBe(
      "https://agentos.example.test/a2a/workflows/ticket%20router/.well-known/agent-card.json",
    );
    expect(aguiSnippet(ENDPOINT)).toContain('url: "https://agentos.example.test/agui"');
  });
});

describe("one step at a time", () => {
  it("runs agent, team and workflow steps on their own, not functions or containers", () => {
    expect(cantRunAlone({ type: "Step", name: "a", agent_id: "support-triage" })).toBeUndefined();
    expect(cantRunAlone({ type: "Step", name: "t", team_id: "escalation-team" })).toBeUndefined();
    expect(cantRunAlone({ type: "Step", name: "f", executor_ref: "send_reply" })).toMatch(/function/);
    expect(cantRunAlone({ type: "Step", name: "empty" })).toMatch(/Pick what it runs/);
    expect(cantRunAlone({ type: "Loop", name: "l", steps: [] })).toMatch(/steps inside it/);
  });

  it("marks frozen steps on the test run's results and keeps their output when they didn't run", () => {
    const frozen = new Map([
      [
        "Classify ticket",
        { step: "Classify ticket", output: "BILLING", run_id: null, frozen_at: null, frozen_by: null },
      ],
    ]);
    const ran = new Map([["Billing", { status: "running" as const, content: "", tools: [] }]]);
    const merged = mergeResults(ran, { frozen, single: undefined });
    expect(merged.get("Classify ticket")).toMatchObject({ status: "idle", content: "BILLING", frozen: true });
    expect(merged.get("Billing")).toMatchObject({ status: "running" });
    expect(merged.get("Billing")?.frozen).toBeUndefined();
  });

  it("says how long ago an output was frozen", () => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    expect(ago("2026-12-30T11:58:00Z", now)).toBe("2 min ago");
    expect(ago("2026-12-30T11:59:50Z", now)).toBe("just now");
    expect(ago("2026-12-30T09:00:00Z", now)).toBe("3 h ago");
  });
});
