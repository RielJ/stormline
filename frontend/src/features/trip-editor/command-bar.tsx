import { useEffect, useId, useRef } from "react";
import { CircleAlert, LoaderCircle, Sparkles } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import { MAX_PROMPT_LENGTH, useEditorStore } from "@/features/trip-editor/editor-store";
import { useInterpret } from "@/features/trip-editor/use-interpret";

export const DISCLOSURE =
  "AI-assisted interpretation may send this text to Groq or Cloudflare. Do not include private shipment details.";

const EXAMPLE = "Woodridge, IL to Denver, CO tomorrow at 6 AM, 42,000 lb";

/**
 * The editor's command bar, a compact composer over the Trip fields: a labelled textarea of
 * up to 500 characters with the disclosure, a counter and **Interpret** along its bottom.
 * Typing only changes the text; Enter (Shift+Enter is a new line) or **Interpret** sends it
 * once. A failure, such as a 429 with its retry time, shows under it and keeps the text.
 */
export function CommandBar() {
  const id = useId();
  const counterId = useId();
  const disclosureId = useId();
  const errorId = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const prompt = useEditorStore((s) => s.prompt);
  const setPrompt = useEditorStore((s) => s.setPrompt);
  const status = useEditorStore((s) => s.interpretStatus);
  const wantsFocus = useEditorStore((s) => s.promptFocus);
  const wantsInterpret = useEditorStore((s) => s.interpretRequested);
  const interpret = useInterpret();
  const empty = prompt.trim() === "";

  useEffect(() => {
    if (!wantsFocus) return;
    ref.current?.focus();
    useEditorStore.getState().promptFocused();
  }, [wantsFocus]);

  // The landing's description is interpreted as the editor opens.
  useEffect(() => {
    // Read the store, not the render's value: a second effect run must not send it twice.
    if (!wantsInterpret || !useEditorStore.getState().interpretRequested) return;
    useEditorStore.getState().interpretStarted();
    interpret();
  }, [wantsInterpret, interpret]);

  return (
    <form
      aria-label="Describe your Trip"
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        interpret();
      }}
    >
      <Label htmlFor={id} className="sr-only">
        Describe your Trip
      </Label>
      <div
        className={cn(
          "flex flex-col rounded-xl border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
          status.kind === "failed" && "border-destructive ring-3 ring-destructive/20",
        )}
      >
        <Textarea
          ref={ref}
          id={id}
          rows={2}
          maxLength={MAX_PROMPT_LENGTH}
          value={prompt}
          placeholder={`Describe your Trip, e.g. ${EXAMPLE}`}
          autoComplete="off"
          aria-describedby={`${counterId} ${disclosureId}${status.kind === "failed" ? ` ${errorId}` : ""}`}
          aria-invalid={status.kind === "failed" || undefined}
          className="min-h-14 max-h-40 resize-none rounded-xl border-0 bg-transparent shadow-none focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            interpret();
          }}
        />
        <div className="flex items-end gap-3 px-2.5 pb-2">
          <p id={disclosureId} className="mr-auto text-[11px] leading-snug text-muted-foreground">
            {DISCLOSURE}
          </p>
          <p id={counterId} className="text-[11px] text-muted-foreground tabular-nums">
            {prompt.length}/{MAX_PROMPT_LENGTH}
            <span className="sr-only"> characters</span>
          </p>
          <Button type="submit" size="sm" disabled={empty} aria-busy={status.kind === "pending"}>
            {status.kind === "pending" ? (
              <LoaderCircle data-icon="inline-start" className="animate-spin" />
            ) : (
              <Sparkles data-icon="inline-start" />
            )}
            Interpret
          </Button>
        </div>
      </div>
      {status.kind === "failed" ? (
        <p id={errorId} role="alert" className="flex gap-1.5 text-xs text-destructive">
          <CircleAlert aria-hidden className="mt-px size-3.5 flex-none" />
          {status.message}
        </p>
      ) : null}
    </form>
  );
}
