import { API, notificationsHandlers, sampleOrgHandlers, PROD, renderPage } from "@agnostic/testing";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { SettingsPage } from "./settings-page";

const config = {
  instance_id: PROD,
  fetched_at: "2026-11-01T09:00:00Z",
  os_id: "prod-os",
  name: "prod-agentos",
  description: null,
  available_models: [],
  databases: ["prod-db", "vector-db"],
  os_database: "prod-db",
  interfaces: [{ type: "slack", route: "/slack", version: "1" }],
  agents: [],
  teams: [],
  workflows: [],
  sections: { queue: { durable: true, queue_per_session: false }, traces: { dbs: [{ db_id: "trace-db" }] } },
  authorization_enabled: true,
  excluded_route_paths: null,
  database_details: [
    {
      id: "prod-db",
      os_database: true,
      domains: ["memory", "session"],
      tables: ["agno_memories", "agno_sessions"],
    },
    { id: "vector-db", os_database: false, domains: ["knowledge"], tables: [] },
  ],
};
const handlers = [
  ...sampleOrgHandlers(),
  http.get(`${API}/instances/:instance/config`, () => HttpResponse.json(config)),
];
const server = setupServer(...handlers);

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers(...handlers);
});
afterAll(() => {
  server.close();
});

describe("SettingsPage", () => {
  it("shows the connection and the capability matrix", async () => {
    renderPage(SettingsPage, { path: "/i/$instance/settings", url: "/i/prod-agentos/settings" });
    expect(await screen.findByRole("heading", { level: 1, name: "Connection" })).toBeInTheDocument();
    expect(screen.getByText("http://prod-agentos.internal:7777")).toBeInTheDocument();
    expect(await screen.findByText("Per-user permissions (JWT authorization enforced)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test connection" })).toBeInTheDocument();
  });

  it("renders the runtime's databases from /config", async () => {
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/databases",
    });
    expect(await screen.findByText("vector-db")).toBeInTheDocument();
    expect(screen.getByText("OS database")).toBeInTheDocument();
    expect(screen.getByText("Memory, Sessions")).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Tables in prod-db" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(await screen.findByRole("button", { name: "Migrate vector-db" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Migrate all" })).toBeInTheDocument();
  });

  it("navigates sections from a vertical nav with the current one marked", async () => {
    const user = userEvent.setup();
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/queue",
    });
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("link", { name: "Queue" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Danger zone" })).toHaveClass("text-danger");
    expect(within(nav).getAllByRole("separator")).toHaveLength(1);
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Connection",
      "Authorization",
      "Databases",
      "Interfaces",
      "Tracing",
      "Queue",
      "Danger zone",
      "Approvals",
      "Notifications",
    ]);

    const table = await screen.findByRole("table", { name: "Queue configuration" });
    expect(within(table).getByRole("rowheader", { name: "durable" })).toBeInTheDocument();
    expect(
      within(table).getByText("Runs in the same session execute one at a time, in the order they were sent"),
    ).toBeInTheDocument();

    await user.click(within(nav).getByRole("link", { name: "Tracing" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tracing" })).toBeInTheDocument();
    const tracing = await screen.findByRole("table", { name: "Tracing configuration" });
    expect(within(tracing).getByText("trace-db")).toBeInTheDocument();
  });

  it("lists every known interface and mutes the unconfigured ones", async () => {
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/interfaces",
    });
    const list = await screen.findByRole("list", { name: "Interfaces" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.firstChild?.textContent)).toEqual([
      "Slack",
      "Telegram",
      "WhatsApp",
      "A2A",
      "AG-UI",
      "MCP",
    ]);
    const [slack, telegram] = rows;
    if (!slack || !telegram) throw new Error("missing interface rows");
    expect(within(slack).getByText("Webhook signatures verified")).toBeInTheDocument();
    expect(within(telegram).getByText("Not configured")).toBeInTheDocument();
  });

  it("asks inline before disabling, and returns focus on cancel", async () => {
    const user = userEvent.setup();
    const updates: unknown[] = [];
    server.use(
      http.patch(`${API}/instances/:instance`, async ({ request }) => {
        updates.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/danger",
    });
    const disable = await screen.findByRole("button", { name: "Disable" });
    await user.click(disable);
    const confirm = screen.getByRole("group", { name: "Confirm disable the instance" });
    await waitFor(() => {
      expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    });
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Disable" })).toHaveFocus();
    });
    expect(updates).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Delete record" }));
    const del = screen.getByRole("group", { name: "Confirm delete instance record" });
    const submit = within(del).getByRole("button", { name: "Delete record" });
    expect(submit).toBeDisabled();
    await user.type(within(del).getByLabelText("Type prod-agentos to confirm"), "prod-agentos");
    expect(submit).toBeEnabled();
  });
});

const key = (kid: string, status: "active" | "next") => ({
  kid,
  alg: "RS256",
  status,
  public_pem: "-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----",
  created_at: "2026-11-01T09:00:00Z",
  activated_at: null,
});
const stagedKeys = {
  keys: [key("kid-active-000000000", "active"), key("kid-next-0000000000", "next")],
  issuer: "http://agnostic.test",
  audience: "prod-os",
  env_snippet: null,
  python_snippet: null,
  jwks_path: `/.well-known/agnostic/instances/${PROD}/jwks.json`,
  rotation_note: "A next key is staged.",
};

describe("SettingsPage authorization", () => {
  it("shows the mode read-only and what the runtime enforces", async () => {
    server.use(http.get(`${API}/instances/:instance/keys/public`, () => HttpResponse.json(stagedKeys)));
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/authorization",
    });
    const modes = await screen.findByRole("list", { name: "Authentication mode" });
    expect(within(modes).getByText("JWT").closest("li")).toHaveAttribute("aria-current", "true");
    expect(within(modes).queryByRole("radio")).toBeNull();
    expect(await screen.findByText("authorization=True")).toBeInTheDocument();
    expect(screen.getByText("This runtime doesn't report them in /config.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Download public key" })).toHaveAttribute(
      "download",
      "prod-agentos-active.pem",
    );
    expect(screen.getByText("kid-active-000000000")).toBeInTheDocument();
  });

  it("asks before activating a staged key", async () => {
    const actions: unknown[] = [];
    server.use(
      http.get(`${API}/instances/:instance/keys/public`, () => HttpResponse.json(stagedKeys)),
      http.post(`${API}/instances/:instance/keys/rotate`, async ({ request }) => {
        actions.push(await request.json());
        return HttpResponse.json(stagedKeys);
      }),
    );
    const user = userEvent.setup();
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/authorization",
    });
    await user.click(await screen.findByRole("button", { name: "Activate next key" }));
    expect(await screen.findByRole("dialog", { name: "Activate the next key?" })).toBeInTheDocument();
    expect(actions).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Activate next key" }));
    const dialog = await screen.findByRole("dialog", { name: "Activate the next key?" });
    await user.click(within(dialog).getByRole("button", { name: "Activate next key" }));
    await waitFor(() => {
      expect(actions).toEqual([{ action: "activate" }]);
    });
  });
});

describe("SettingsPage control sections", () => {
  it("lists org notification channels and the defaults", async () => {
    server.use(...notificationsHandlers());
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/notifications",
    });
    expect(await screen.findByText("Slack · billing-ops")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Enable Slack · billing-ops" })).toBeChecked();
    expect(await screen.findByRole("checkbox", { name: "Default Schedule failed by In app" })).toBeChecked();
  });

  it("shows the approval expiry policy", async () => {
    server.use(...notificationsHandlers());
    renderPage(SettingsPage, {
      path: "/i/$instance/settings/$section",
      url: "/i/prod-agentos/settings/approvals",
    });
    expect(
      await screen.findByRole("switch", { name: "Stop runs when their approval expires" }),
    ).not.toBeChecked();
  });
});
