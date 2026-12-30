// The Share panel: how to call the workflow from outside Studio. An API snippet (cURL, Python, JavaScript) for the
// instance's run endpoint, then copyable config for the ways AgentOS already serves a workflow (MCP, an A2A agent
// card, the AG-UI interface) and the JSON / Langflow import and export. Everything here is built from what the
// builder already knows (the instance's endpoint and the workflow's id); nothing new runs on the instance.
import { Button, cn, toast } from "@agnostic/ui";
import { ChevronRight, Copy, Download, Upload, X } from "lucide-react";
import { useState, type ReactNode } from "react";

export type SnippetLanguage = "curl" | "python" | "js";

const LANGUAGES: { value: SnippetLanguage; label: string }[] = [
  { value: "curl", label: "cURL" },
  { value: "python", label: "Python" },
  { value: "js", label: "JavaScript" },
];

const SAMPLE = "Hello from the API";

function trimmed(endpoint: string): string {
  return endpoint.replace(/\/+$/, "");
}

/** How to run the workflow's published version through the instance's API. */
export function apiSnippet(language: SnippetLanguage, endpoint: string, workflowId: string): string {
  const url = `${trimmed(endpoint)}/workflows/${encodeURIComponent(workflowId)}/runs`;
  switch (language) {
    case "curl":
      return [
        `curl -X POST "${url}" \\`,
        '  -H "Authorization: Bearer $AGNO_PAT" \\',
        `  -F "message=${SAMPLE}" \\`,
        '  -F "stream=false"',
      ].join("\n");
    case "python":
      return [
        "import os",
        "",
        "import requests",
        "",
        "response = requests.post(",
        `    "${url}",`,
        '    headers={"Authorization": f"Bearer {os.environ[\'AGNO_PAT\']}"},',
        `    data={"message": "${SAMPLE}", "stream": "false"},`,
        ")",
        'print(response.json()["content"])',
      ].join("\n");
    case "js":
      return [
        "const form = new FormData();",
        `form.append("message", "${SAMPLE}");`,
        'form.append("stream", "false");',
        "",
        `const response = await fetch("${url}", {`,
        '  method: "POST",',
        "  headers: { Authorization: `Bearer ${AGNO_PAT}` },",
        "  body: form,",
        "});",
        "console.log((await response.json()).content);",
      ].join("\n");
  }
}

/** An MCP client entry for the AgentOS MCP server, which lists the workflow as a tool. */
export function mcpConfig(endpoint: string, instanceName: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [instanceName]: {
          url: `${trimmed(endpoint)}/mcp`,
          headers: { Authorization: "Bearer ${AGNO_PAT}" },
        },
      },
    },
    null,
    2,
  );
}

/** Where the A2A interface publishes the workflow's agent card. */
export function agentCardUrl(endpoint: string, workflowId: string): string {
  return `${trimmed(endpoint)}/a2a/workflows/${encodeURIComponent(workflowId)}/.well-known/agent-card.json`;
}

/** An AG-UI client pointed at the instance's AG-UI interface. */
export function aguiSnippet(endpoint: string): string {
  return [
    'import { HttpAgent } from "@ag-ui/client";',
    "",
    "const agent = new HttpAgent({",
    `  url: "${trimmed(endpoint)}/agui",`,
    "  headers: { Authorization: `Bearer ${AGNO_PAT}` },",
    "});",
  ].join("\n");
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${what}.`);
  } catch {
    toast.error("The browser didn't allow copying. Select the text and copy it.");
  }
}

function Code({ children, label }: { children: string; label: string }) {
  return (
    <pre
      aria-label={label}
      className="m-0 max-h-60 overflow-auto rounded-button border border-border bg-inset px-3 py-2.5 font-mono text-[12px] leading-relaxed whitespace-pre text-fg-prose"
    >
      {children}
    </pre>
  );
}

/** A row that opens to show what to copy. */
function ShareRow({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-border-subtle">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((current) => !current);
        }}
        className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-0 py-3 text-left focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[13px] font-medium text-fg">{title}</span>
          <span className="truncate text-[12px] text-fg-muted">{description}</span>
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-fg-muted transition-transform"
          style={{ transform: open ? "rotate(90deg)" : undefined }}
        />
      </button>
      {open && <div className="flex flex-col gap-2 pb-3">{children}</div>}
    </li>
  );
}

function CopyButton({ text, what }: { text: string; what: string }) {
  return (
    <Button variant="outline" size="28" className="self-start" onClick={() => void copy(text, what)}>
      <Copy aria-hidden />
      Copy
    </Button>
  );
}

export function SharePanel({
  workflowId,
  instanceName,
  endpoint,
  onExportJson,
  onExportLangflow,
  onImportLangflow,
  onClose,
}: {
  workflowId: string;
  instanceName: string;
  /** The instance's base URL, as callers reach it. */
  endpoint: string;
  onExportJson: () => void;
  onExportLangflow: () => void;
  /** Absent when the draft can't be edited. */
  onImportLangflow?: (() => void) | undefined;
  onClose: () => void;
}) {
  const [language, setLanguage] = useState<SnippetLanguage>("curl");
  const snippet = apiSnippet(language, endpoint, workflowId);
  const card = agentCardUrl(endpoint, workflowId);
  const mcp = mcpConfig(endpoint, instanceName);
  const agui = aguiSnippet(endpoint);
  return (
    <aside
      aria-label="Share"
      className="flex min-h-0 w-[min(400px,42vw)] shrink-0 flex-col border-l border-border bg-rail"
    >
      <div className="flex items-center gap-2 border-b border-border-subtle py-2.5 pr-2.5 pl-4">
        <h2 className="flex-1 text-[14px] font-medium">Share</h2>
        <Button variant="icon" size="28" aria-label="Close share" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
        <section aria-label="API" className="flex flex-col gap-2">
          <div role="tablist" aria-label="Snippet language" className="flex items-center gap-1">
            {LANGUAGES.map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={language === item.value}
                onClick={() => {
                  setLanguage(item.value);
                }}
                className={cn(
                  "h-7 cursor-pointer rounded-control border-0 px-2.5 text-[13px] font-medium focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none",
                  language === item.value
                    ? "bg-track text-accent"
                    : "bg-transparent text-fg-secondary hover:text-fg",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <Code label={`${LANGUAGES.find((item) => item.value === language)?.label ?? ""} snippet`}>
            {snippet}
          </Code>
          <p className="m-0 text-[12px] text-fg-muted">
            The API runs the published version. The caller needs{" "}
            <code className="font-mono">workflows:run</code>.
          </p>
          <Button
            variant="outline"
            size="28"
            className="self-start"
            onClick={() => void copy(snippet, "the snippet")}
          >
            <Copy aria-hidden />
            Copy snippet
          </Button>
        </section>
        <ul className="m-0 flex list-none flex-col p-0">
          <ShareRow
            title="Export workflow as JSON"
            description="The workflow config, for import into another instance"
          >
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="28" onClick={onExportJson}>
                <Download aria-hidden />
                Export JSON
              </Button>
              <Button variant="outline" size="28" onClick={onExportLangflow}>
                <Download aria-hidden />
                Export as Langflow JSON
              </Button>
              {onImportLangflow && (
                <Button variant="outline" size="28" onClick={onImportLangflow}>
                  <Upload aria-hidden />
                  Import Langflow JSON…
                </Button>
              )}
            </div>
          </ShareRow>
          <ShareRow
            title="Serve over MCP"
            description={`Expose ${workflowId} as a tool on the AgentOS MCP server`}
          >
            <Code label="MCP client config">{mcp}</Code>
            <p className="m-0 text-[12px] text-fg-muted">
              Needs the MCP server turned on in the AgentOS app.
            </p>
            <CopyButton text={mcp} what="the MCP config" />
          </ShareRow>
          <ShareRow
            title="A2A agent card"
            description={`/a2a/workflows/${workflowId}/.well-known/agent-card.json`}
          >
            <Code label="Agent card URL">{card}</Code>
            <p className="m-0 text-[12px] text-fg-muted">Needs the A2A interface in the AgentOS app.</p>
            <CopyButton text={card} what="the agent card URL" />
          </ShareRow>
          <ShareRow
            title="Embed a chat (AG-UI)"
            description="Add the workflow to a web app through the AG-UI interface"
          >
            <Code label="AG-UI client">{agui}</Code>
            <p className="m-0 text-[12px] text-fg-muted">Needs the AG-UI interface in the AgentOS app.</p>
            <CopyButton text={agui} what="the AG-UI client" />
          </ShareRow>
        </ul>
      </div>
    </aside>
  );
}
