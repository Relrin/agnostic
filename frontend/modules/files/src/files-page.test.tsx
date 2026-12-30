import {
  API,
  contextHandlers,
  operateHandlers,
  renderPage,
  sampleFileProvenance,
  sampleOrgHandlers,
} from "@agnostic/testing";
import { TooltipProvider, toast } from "@agnostic/ui";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { parseCsv } from "./files-api";
import { FilesPage as Page } from "./files-page";

/** Tooltips need the provider the shell mounts. */
function FilesPage() {
  return (
    <TooltipProvider>
      <Page />
    </TooltipProvider>
  );
}

const writable = { writable: true, reason: null, max_upload_bytes: 1_000_000, max_upload_files: 20 };
const handlers = () => [
  http.get(`${API}/instances/:instance/files/write-support`, () => HttpResponse.json(writable)),
  ...contextHandlers(),
  ...sampleOrgHandlers(),
  ...operateHandlers(),
];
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

describe("FilesPage", () => {
  it("browses folders, previews a brief and says where it came from", async () => {
    renderPage(FilesPage, {
      path: "/i/$instance/files",
      url: "/i/prod-agentos/files?dir=reports%2Fdaily-brief&file=reports%2Fdaily-brief%2F2026-10-30.md",
    });
    const user = userEvent.setup();
    expect(await screen.findByText("2.1 GB of 20.0 GB used")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "daily-brief" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Files" });
    expect(within(table).getByText("2026-10-31.md")).toBeInTheDocument();
    expect(within(table).queryByText(".keep")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Who can use this folder" }));
    expect(
      await screen.findByText(/daily-brief writes here; kb-researcher can only read/),
    ).toBeInTheDocument();
    const preview = await screen.findByRole("complementary", { name: "File preview" });
    expect(
      await within(preview).findByRole("heading", { name: "Daily brief: Thu 30 Oct 2026" }),
    ).toBeInTheDocument();
    const origin = within(preview).getByRole("region", { name: "Where this came from" });
    expect(await within(origin).findByText("Compile brief")).toBeInTheDocument();
    expect(within(origin).getByText("kb-researcher, 2 times")).toBeInTheDocument();
    expect(within(origin).getByRole("link", { name: "Open trace" })).toHaveAttribute(
      "href",
      "/i/prod-agentos/traces/tr_2f81c0",
    );
  });

  it("opens the first file and marks a partial one", async () => {
    server.use(
      http.get(`${API}/instances/:instance/files/provenance`, () =>
        HttpResponse.json({
          ...sampleFileProvenance,
          path: "reports/daily-brief/2026-10-31.md",
          partial: true,
        }),
      ),
    );
    renderPage(FilesPage, {
      path: "/i/$instance/files",
      url: "/i/prod-agentos/files?dir=reports%2Fdaily-brief",
    });
    const preview = await screen.findByRole("complementary", { name: "File preview" });
    expect(within(preview).getByRole("heading", { name: "2026-10-31.md" })).toBeInTheDocument();
    expect(await within(preview).findByText("Partial file")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Files" });
    const row = within(table).getByText("2026-10-31.md").closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("Partial")).toBeInTheDocument();
  });

  it("uploads files into the open folder", async () => {
    const user = userEvent.setup();
    let contentType: string | null = null;
    server.use(
      // Only the headers: under jsdom, reading a multipart body that holds a File never finishes.
      http.post(`${API}/instances/:instance/files/uploads`, ({ request }) => {
        contentType = request.headers.get("content-type");
        return HttpResponse.json(
          {
            files: [
              {
                name: "notes.md",
                path: "reports/daily-brief/notes.md",
                error: null,
                written: {
                  namespace: "workspace",
                  path: "reports/daily-brief/notes.md",
                  size_bytes: 5,
                  version: 1,
                  updated_at: null,
                  user_id: null,
                },
              },
            ],
          },
          { status: 201 },
        );
      }),
    );
    renderPage(FilesPage, {
      path: "/i/$instance/files",
      url: "/i/prod-agentos/files?dir=reports%2Fdaily-brief",
    });
    expect(await screen.findByRole("button", { name: "Upload files" })).toBeEnabled();
    const success = vi.spyOn(toast, "success");
    await user.upload(screen.getByLabelText("Files to upload"), new File(["hello"], "notes.md"));
    await waitFor(() => {
      expect(success).toHaveBeenCalledWith("Uploaded 1 file to reports/daily-brief");
    });
    expect(contentType).toMatch(/^multipart\/form-data/);
  });

  it("creates a folder inside the open one", async () => {
    const user = userEvent.setup();
    let body: unknown;
    server.use(
      http.post(`${API}/instances/:instance/files/folders`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          {
            namespace: "workspace",
            path: "reports/drafts/.keep",
            size_bytes: 0,
            version: 1,
            updated_at: null,
            user_id: null,
          },
          { status: 201 },
        );
      }),
    );
    renderPage(FilesPage, { path: "/i/$instance/files", url: "/i/prod-agentos/files?dir=reports" });
    await user.click(await screen.findByRole("button", { name: "New folder" }));
    await user.type(await screen.findByRole("textbox", { name: "Folder name" }), "drafts");
    await user.click(screen.getByRole("button", { name: "Create folder" }));
    await waitFor(() => {
      expect(body).toEqual({ namespace: "workspace", path: "reports/drafts" });
    });
  });

  it("disables writing and says why when the instance can't", async () => {
    server.use(
      http.get(`${API}/instances/:instance/files/write-support`, () =>
        HttpResponse.json({ ...writable, writable: false, reason: "Uploading needs agnostic-bridge." }),
      ),
    );
    renderPage(FilesPage, { path: "/i/$instance/files", url: "/i/prod-agentos/files" });
    const upload = await screen.findByRole("button", { name: "Upload files" });
    expect(upload).toBeDisabled();
    expect(upload).toHaveAttribute("title", "Uploading needs agnostic-bridge.");
    expect(screen.getByRole("button", { name: "New folder" })).toBeDisabled();
  });

  it("renders CSV files as a grid", async () => {
    renderPage(FilesPage, {
      path: "/i/$instance/files",
      url: "/i/prod-agentos/files?dir=reports%2Fdaily-brief&file=reports%2Fdaily-brief%2Fsources-2026-10-30.csv",
    });
    const grid = await screen.findByRole("table", { name: "CSV preview" });
    expect(within(grid).getByRole("columnheader", { name: "source" })).toBeInTheDocument();
    expect(within(grid).getByText("Android 4.12 sync")).toBeInTheDocument();
  });

  it("parses quoted CSV fields", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\r\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
    ]);
  });
});
