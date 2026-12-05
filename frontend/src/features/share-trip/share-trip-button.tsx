import { Share } from "lucide-react";
import { useState } from "react";

import type { PlanRequest } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import { useShareableTrip } from "@/features/trip-form/plan-status";
import { useRevealDone } from "@/features/reveal/reveal-store";
import { shareUrl } from "@/features/share-trip/share-url";

/** What the status region says after the clipboard fallback. */
const COPIED = "Trip link copied.";

/**
 * Shares the link with the native share sheet when the browser has one; otherwise copies
 * it and returns true. A dismissed share sheet is not an error. No request is made.
 */
async function shareLink(url: string): Promise<boolean> {
  // `navigator.share` is missing in some browsers even though the DOM types always declare it.
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Stormline Trip", url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    }
    return false;
  }
  await navigator.clipboard.writeText(url);
  return true;
}

/**
 * **Share Trip** (spec: Share Trip): only in a non-demo Planned state whose successful Trip
 * plan matches the committed Trip, so it is hidden while editing, planning and after a
 * failure, and until the Trip plan's reveal is done. Above it a note says who can see the link.
 */
export function ShareTripButton() {
  const request = useShareableTrip();
  const done = useRevealDone();
  return request && done ? <ShareTrip request={request} /> : null;
}

function ShareTrip({ request }: { request: PlanRequest }) {
  const [announcement, setAnnouncement] = useState("");
  const share = async () => {
    setAnnouncement("");
    const url = shareUrl({ request, location: window.location });
    try {
      if (await shareLink(url)) setAnnouncement(COPIED);
    } catch {
      setAnnouncement("The Trip link could not be shared.");
    }
  };
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p className="text-xs text-muted-foreground">
        Anyone with the link can see this Trip&apos;s inputs.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void share()}>
        <Share data-icon="inline-start" />
        Share Trip
      </Button>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
