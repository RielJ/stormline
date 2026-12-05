import { useEffect, useId, useRef } from "react";
import { CircleAlert, LoaderCircle, Sparkles } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import { MAX_PROMPT_LENGTH, useEditorStore } from "@/features/trip-editor/editor-store";
import { useInterpret } from "@/features/trip-editor/use-interpret";

export const DISCLOSURE =
  "AI-assisted interpretation may send this text to Groq or Cloudflare. Do not include private shipment details.";

const EXAMPLE = "Woodridge, IL to Denver, CO tomorrow at 6 AM, 42,000 lb";

/**
 * Describe mode's command bar: a labelled textarea of up to 500 characters with a counter.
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
  const interpret = useInterpret();
  const empty = prompt.trim() === "";

  useEffect(() => {
    if (!wantsFocus) return;
    ref.current?.focus();
    useEditorStore.getState().promptFocused();
  }, [wantsFocus]);

  return (
    <form
      aria-label="Describe your Trip"
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        interpret();
      }}
    >
      <Label htmlFor={id}>Describe your Trip</Label>
      <Textarea
        ref={ref}
        id={id}
        rows={4}
        maxLength={MAX_PROMPT_LENGTH}
        value={prompt}
        placeholder={EXAMPLE}
        autoComplete="off"
        aria-describedby={`${counterId} ${disclosureId}${status.kind === "failed" ? ` ${errorId}` : ""}`}
        aria-invalid={status.kind === "failed" || undefined}
        className="min-h-28 max-h-56 resize-none"
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          interpret();
        }}
      />
      <div className="flex items-center gap-2">
        <p id={counterId} className="mr-auto text-xs text-muted-foreground tabular-nums">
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
      <p id={disclosureId} className="text-xs text-muted-foreground">
        {DISCLOSURE}
      </p>
      {status.kind === "failed" ? (
        <p id={errorId} role="alert" className="flex gap-1.5 text-xs text-destructive">
          <CircleAlert aria-hidden className="mt-px size-3.5 flex-none" />
          {status.message}
        </p>
      ) : null}
    </form>
  );
}
