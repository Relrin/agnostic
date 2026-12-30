// "Explain this config": a generated plain-words reading of the configuration being edited (unsaved edits
// included). Hidden when AI summaries are off.
import { GeneratedText, useAssistant } from "@agnostic/assistant";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@agnostic/ui";
import { Sparkles } from "lucide-react";

import type { Config } from "./config";

type ExplainProps = { instance: string; componentId: string; config: Config | undefined };

/** Whether "Explain" can be offered: AI summaries are on and the config is loaded. */
export function useCanExplain(config: Config | undefined): boolean {
  const { available } = useAssistant("summaries");
  return available && config !== undefined;
}

function Explanation({ instance, componentId, config }: ExplainProps & { config: Config }) {
  return (
    <GeneratedText
      instance={instance}
      action="Explain this config"
      label="Generated explanation"
      request={{
        kind: "studio.config_explanation",
        subject: { component_id: componentId },
        material: config,
      }}
    />
  );
}

/** A button that opens the explanation in a popover. */
export function ExplainConfig({ instance, componentId, config }: ExplainProps) {
  const canExplain = useCanExplain(config);
  if (!canExplain || !config) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="32">
          <Sparkles aria-hidden />
          Explain
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[480px]" aria-label="Explain this config">
        <Explanation instance={instance} componentId={componentId} config={config} />
      </PopoverContent>
    </Popover>
  );
}

/** The explanation in a dialog, for when "Explain" is picked from a menu (a menu item can't anchor a popover). */
export function ExplainConfigDialog({
  instance,
  componentId,
  config,
  open,
  onOpenChange,
}: ExplainProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  if (!config) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Explain this config</DialogTitle>
          <DialogDescription>
            A generated reading of the settings as they are now, unsaved edits included.
          </DialogDescription>
        </DialogHeader>
        {open && <Explanation instance={instance} componentId={componentId} config={config} />}
      </DialogContent>
    </Dialog>
  );
}
