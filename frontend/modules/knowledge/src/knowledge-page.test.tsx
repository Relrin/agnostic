import {
  API,
  contextHandlers,
  operateHandlers,
  renderPage,
  sampleKnowledgeBases,
  sampleOrgHandlers,
} from "@agnostic/testing";
import { TooltipProvider } from "@agnostic/ui";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { KnowledgePage as Page, chunkScore } from "./knowledge-page";

/** Tooltips need the provider the shell mounts. */
function KnowledgePage() {
  return (
    <TooltipProvider>
      <Page />
    </TooltipProvider>
  );
}

const handlers = () => [...contextHandlers(), ...sampleOrgHandlers(), ...operateHandlers()];
const server = setupServer(...handlers());

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers(...handlers());
});
afterAll(() => {
  server.close();
});

describe("KnowledgePage", () => {
  it("shows the knowledge base, its readers, counters and content statuses", async () => {
    renderPage(KnowledgePage, { path: "/i/$instance/knowledge", url: "/i/prod-agentos/knowledge" });
    expect(await screen.findByRole("heading", { level: 1, name: "help_center" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Knowledge base" })).toHaveValue("kb_help_center");
    expect(screen.getByRole("link", { name: "support-triage" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Content" });
    // Only states that need a look are chips; Completed is plain text.
    expect(within(table).getByText("Processing")).toHaveAttribute("data-slot", "badge");
    expect(within(table).getAllByText("Completed")[0]).not.toHaveAttribute("data-slot", "badge");
    expect(within(table).getByText("Reader error: file is password-protected")).toBeInTheDocument();
    expect(within(table).getByText("Embedding, 62%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 failed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 processing" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Add to help_center" })).toBeDisabled();
  });

  it("runs a test retrieval and shows scored chunks", async () => {
    const user = userEvent.setup();
    let sent: unknown;
    server.use(
      http.post(`${API}/instances/:instance/os/knowledge/search`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          data: [
            {
              content: "Refunds take 5 to 10 business days.",
              name: "refund-policy-2026.pdf",
              reranking_score: 0.86,
            },
            {
              content: "Duplicate charges are refunded to the original card.",
              name: "refund-policy-2026.pdf",
              meta_data: { similarity_score: 0.734 },
            },
          ],
          meta: { page: 1, limit: 5, total_count: 1, total_pages: 1, search_time_ms: 142 },
        });
      }),
    );
    renderPage(KnowledgePage, { path: "/i/$instance/knowledge", url: "/i/prod-agentos/knowledge" });
    await user.type(await screen.findByRole("textbox", { name: "Query" }), "customer charged twice");
    await user.click(screen.getByRole("button", { name: "Search" }));
    const results = await screen.findByRole("list", { name: "Top chunks" });
    expect(within(results).getByText("0.86")).toBeInTheDocument();
    expect(within(results).getByText("0.73")).toBeInTheDocument();
    expect(screen.getByText(/2 results in 142 ms · hybrid search · reranking on/)).toBeInTheDocument();
    expect(sent).toMatchObject({
      query: "customer charged twice",
      knowledge_id: "kb_help_center",
      max_results: 5,
    });
  });

  it("adds pasted text to the selected knowledge base", async () => {
    const user = userEvent.setup();
    let form: FormData | undefined;
    server.use(
      http.post(`${API}/instances/:instance/os/knowledge/content`, async ({ request }) => {
        form = await request.formData();
        return HttpResponse.json({ id: "c9", status: "processing" }, { status: 202 });
      }),
    );
    renderPage(KnowledgePage, { path: "/i/$instance/knowledge", url: "/i/prod-agentos/knowledge" });
    const aside = await screen.findByRole("complementary", { name: "Add content" });
    await user.click(within(aside).getByRole("radio", { name: "Text" }));
    await user.type(await within(aside).findByRole("textbox", { name: "Text" }), "Status page FAQ");
    await user.click(within(aside).getByRole("button", { name: "Add to help_center" }));
    await waitFor(() => {
      expect(form?.get("text_content")).toBe("Status page FAQ");
    });
  });

  it("crawls a site when following links is checked", async () => {
    const user = userEvent.setup();
    let crawl: { query: string; body: unknown } | undefined;
    server.use(
      http.get(`${API}/instances/:instance/knowledge/bases`, () =>
        HttpResponse.json({ ...sampleKnowledgeBases, crawl: true }),
      ),
      http.post(`${API}/instances/:instance/knowledge/crawl`, async ({ request }) => {
        crawl = { query: new URL(request.url).search, body: await request.json() };
        return HttpResponse.json(
          { id: "c10", name: "help", status: "processing", levels: 2, max_pages: 50 },
          { status: 202 },
        );
      }),
    );
    renderPage(KnowledgePage, { path: "/i/$instance/knowledge", url: "/i/prod-agentos/knowledge" });
    const aside = await screen.findByRole("complementary", { name: "Add content" });
    await user.click(within(aside).getByRole("radio", { name: "URL" }));
    await user.type(within(aside).getByRole("textbox", { name: "URL" }), "https://help.example.com/");
    const levels = within(aside).getByRole("combobox", { name: "Levels of links to follow" });
    expect(levels).toBeDisabled();
    await user.click(within(aside).getByRole("checkbox", { name: /Follow links on the same site/ }));
    await user.selectOptions(levels, "2");
    await user.click(within(aside).getByRole("button", { name: "Add to help_center" }));
    await waitFor(() => {
      expect(crawl?.body).toMatchObject({ url: "https://help.example.com/", levels: 2 });
    });
    expect(crawl?.query).toBe("?knowledge_id=kb_help_center");
  });

  it("only offers following links when the instance can crawl", async () => {
    const user = userEvent.setup();
    renderPage(KnowledgePage, { path: "/i/$instance/knowledge", url: "/i/prod-agentos/knowledge" });
    const aside = await screen.findByRole("complementary", { name: "Add content" });
    await user.click(within(aside).getByRole("radio", { name: "URL" }));
    expect(within(aside).queryByRole("checkbox", { name: /Follow links/ })).not.toBeInTheDocument();
    expect(within(aside).getByText(/Following links needs agnostic-bridge/)).toBeInTheDocument();
  });
});

describe("chunkScore", () => {
  it("prefers the vector store's similarity over the reranker's score", () => {
    expect(chunkScore({ reranking_score: 0.9, meta_data: { similarity_score: 0.5 } })).toBe(0.5);
    expect(chunkScore({ reranking_score: 0.9, meta_data: {} })).toBe(0.9);
    expect(chunkScore({ meta_data: null })).toBeUndefined();
  });
});
