import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { FocusScope } from "radix-ui/internal";
import { AnimatePresence, animate, motion, useIsPresent } from "motion/react";
import { CircleAlert } from "lucide-react";

import { useIsPhone } from "@/shared/layout/use-is-phone";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { useVeil } from "@/shared/motion/veil";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { usePickStore } from "@/features/map-pick/pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { DescribeMode } from "@/features/trip-editor/describe-mode";
import {
  CONTENT_BLUR_PX,
  MODE_SWITCH,
  SHEET_EASE,
  motionTransition,
  stepOf,
} from "@/features/trip-editor/describe-sequences";
import { MapModeForm } from "@/features/trip-editor/map-mode-form";
import { ModeSwitch } from "@/features/trip-editor/mode-switch";
import { openTripEditor } from "@/features/trip-editor/open-trip-editor";
import { useCancelTripEditor } from "@/features/trip-editor/use-cancel-trip-editor";
import { RecentTripsControl } from "@/features/trip-editor/recent-trips-control";
import { useDefaultDeparture } from "@/features/trip-form/default-departure";
import { useTripStore } from "@/features/trip-form/trip-store";

/**
 * The editor's motion (spec: Edit Trip and Cancel): it enters over 250 ms, scaling from
 * 0.97 with a fade on `--ease-out`, and exits in 150 ms; the map veil follows it. The
 * classes set the same numbers on `DialogContent`; under reduced motion only the fade runs.
 * The phone sheet rises a little from the bottom edge instead of scaling.
 */
const EDITOR_MOTION = {
  enterMs: 250,
  exitMs: 150,
  className:
    "ease-(--ease-out) data-open:duration-250 data-closed:duration-150 data-open:zoom-in-[0.97] data-closed:zoom-out-[0.97] motion-reduce:data-open:zoom-in-100 motion-reduce:data-closed:zoom-out-100",
  sheetClassName:
    "ease-(--ease-drawer) data-open:duration-250 data-closed:duration-150 data-open:zoom-in-100 data-closed:zoom-out-100 motion-safe:data-open:slide-in-from-bottom-6 motion-safe:data-closed:slide-out-to-bottom-6",
} as const;

/** True while the user types in a field: `/` is then a character, not a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement &&
      !["button", "checkbox", "radio", "range", "submit", "reset"].includes(target.type))
  );
}

/**
 * Opens the editor: on `/` (outside a text field and a playback), and on the Trip store's
 * requested mode, which Reset sets.
 */
function useEditorLaunchers(): void {
  const requested = useTripStore((s) => s.requestedMode);
  useEffect(() => {
    if (requested === null) return;
    useTripStore.getState().clearRequestedMode();
    openTripEditor({ prefill: "empty", mode: requested });
  }, [requested]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (useEditorStore.getState().open || usePlaybackStore.getState().phase !== "idle") return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      e.preventDefault();
      openTripEditor({ prefill: "submitted" });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

/** Focus back to the control that opened the editor, if it is still on the page. */
function focusLauncher(): void {
  const { open, launcher } = useEditorStore.getState();
  if (open) return;
  if (launcher?.isConnected) launcher.focus({ preventScroll: true });
}

/**
 * The centered, transactional Trip editor: a dialog on desktop and a full-width bottom
 * sheet on a phone. It edits a draft of the Trip; **Cancel** (or Escape) restores the Trip
 * and Trip plan from before it opened, and only its primary action plans.
 *
 * It has no backdrop, so the map and its ambient micro-trips stay visible around it; the
 * page behind it is inert and Tab stays inside. While a map-picking session runs it gives
 * way to the picking pill and then comes back with the draft intact.
 */
export function TripEditor() {
  useEditorLaunchers();
  // Lives with the page, so it also fills the draft while a map pick hides the editor.
  useDefaultDeparture();
  const open = useEditorStore((s) => s.open);
  const picking = usePickStore((s) => s.field !== null);
  const phone = useIsPhone();
  const shown = open && !picking;
  const cancel = useCancelTripEditor();

  // The page behind is out of reach while the editor shows: no backdrop, but inert.
  useEffect(() => {
    if (!shown) return;
    const page = document.querySelector("main");
    if (!page) return;
    page.inert = true;
    return () => {
      page.inert = false;
    };
  }, [shown]);

  // The map veil comes and goes with the editor.
  const { show: showVeil, hide: hideVeil } = useVeil();
  useEffect(() => {
    if (!shown) return;
    showVeil({ durationMs: EDITOR_MOTION.enterMs });
    return () => hideVeil({ durationMs: EDITOR_MOTION.exitMs });
  }, [shown, showVeil, hideVeil]);

  return (
    // Not Radix's modal mode: it brings a backdrop. The FocusScope below traps focus and
    // the effect above makes the page inert.
    <Dialog open={shown} modal={false} onOpenChange={(next) => (next ? null : cancel())}>
      <DialogContent
        showCloseButton={false}
        aria-modal="true"
        data-trip-editor=""
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 shadow-xl",
          phone
            ? cn(
                "top-auto bottom-0 max-h-[calc(100dvh-1rem)] max-w-full translate-y-0 rounded-b-none pb-[env(safe-area-inset-bottom)] sm:max-w-full",
                EDITOR_MOTION.sheetClassName,
              )
            : cn("sm:max-w-[600px]", EDITOR_MOTION.className),
        )}
        // The editor stays open on clicks elsewhere; only Cancel or Escape close it. Radix
        // reports only Escape through onOpenChange (no close button, outside clicks ignored).
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          // An open place menu takes Escape first.
          const editor = useEditorStore.getState();
          if (editor.menuField === null) return;
          e.preventDefault();
          editor.setMenuField(null);
        }}
        // Each place field takes focus itself (the store's focusField).
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          focusLauncher();
        }}
      >
        <FocusScope.FocusScope
          trapped
          loop
          className="flex min-h-0 flex-col"
          onMountAutoFocus={(e) => e.preventDefault()}
          onUnmountAutoFocus={(e) => e.preventDefault()}
        >
          <EditorHeader />
          <EditorBody />
        </FocusScope.FocusScope>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The open mode: Describe (command bar and proposal) or Map (the full Trip card). A mode
 * switch reads as one card changing height (spec: Editor motion): the body morphs from its
 * old height to the new one while the old content fades out and the new one fades in from
 * a slight blur. At rest the body's height is `auto`, so it grows with the proposal and
 * scrolls inside the editor's max height as before.
 */
function EditorBody() {
  const mode = useEditorStore((s) => s.mode);
  const reduced = usePrefersReducedMotion();
  const phone = useIsPhone();
  const ref = useRef<HTMLDivElement>(null);
  const lastHeight = useRef<number | null>(null);
  const lastMode = useRef(mode);

  // The height before a switch: the observer reports after layout, so in the layout
  // effect below it still holds the old mode's height.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (el.style.height === "" || el.style.height === "auto") {
        lastHeight.current = el.getBoundingClientRect().height;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    const from = lastHeight.current;
    if (lastMode.current === mode || !el || from === null) {
      lastMode.current = mode;
      return;
    }
    lastMode.current = mode;
    if (reduced) return;
    // The new height, inside the editor's max height; then morph to it and let go.
    el.style.height = "auto";
    const to = el.getBoundingClientRect().height;
    if (Math.abs(to - from) < 1) return;
    const morph = animate(
      el,
      { height: [from, to] },
      motionTransition(stepOf(MODE_SWITCH, "card"), {
        reduced,
        ease: phone ? SHEET_EASE : undefined,
      }),
    );
    void morph.then(() => {
      el.style.height = "auto";
      lastHeight.current = el.getBoundingClientRect().height;
    });
    return () => {
      morph.stop();
      el.style.height = "auto";
    };
  }, [mode, reduced, phone]);

  const body = mode === "describe" ? <DescribeMode /> : <MapModeForm />;
  return (
    <div ref={ref} className="relative flex min-h-0 flex-col overflow-hidden">
      {reduced ? (
        // Under reduced motion the old content goes at once and the new one fades in.
        <ModeContent key={mode}>{body}</ModeContent>
      ) : (
        <AnimatePresence initial={false} mode="popLayout">
          <ModeContent key={mode}>{body}</ModeContent>
        </AnimatePresence>
      )}
    </div>
  );
}

/** One mode's content. While it fades out it is inert, so nothing in it takes input. */
function ModeContent({ children }: { children: ReactNode }) {
  const reduced = usePrefersReducedMotion();
  const present = useIsPresent();
  return (
    <motion.div
      inert={!present}
      className="flex min-h-0 flex-col"
      initial={{ opacity: 0, filter: reduced ? "blur(0px)" : `blur(${CONTENT_BLUR_PX}px)` }}
      animate={{
        opacity: 1,
        filter: "blur(0px)",
        // No filter left at rest: it would make a containing block for fixed descendants.
        transitionEnd: { filter: "none" },
        transition: motionTransition(stepOf(MODE_SWITCH, "content-in"), { reduced }),
      }}
      exit={{
        opacity: 0,
        transition: motionTransition(stepOf(MODE_SWITCH, "content-out"), { reduced }),
      }}
    >
      {children}
    </motion.div>
  );
}

function EditorHeader() {
  const issues = useEditorStore((s) => s.urlIssues);
  return (
    <div className="flex flex-col gap-2 px-4 pt-3.5 pb-3">
      <div className="flex items-center gap-2">
        <DialogTitle className="mr-auto text-[17px] font-bold">Trip editor</DialogTitle>
        <ModeSwitch />
        <RecentTripsControl />
      </div>
      <DialogDescription className="sr-only">
        Edit the Trip, then plan it. Cancel keeps the Trip as it was.
      </DialogDescription>
      {issues.length > 0 ? (
        <div
          role="alert"
          className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 flex-none text-destructive" />
          <p>
            This Trip link needs attention: <b>{issues.join(", ")}</b>.
          </p>
        </div>
      ) : null}
    </div>
  );
}
