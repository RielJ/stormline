import { RotateCw, ServerCrash } from "lucide-react";

import { useHealthQuery } from "@/shared/api/health-query";
import { Button } from "@/shared/ui/button";

/**
 * The waking-server state (story 73): a card over the page while GET /api/health has not
 * answered yet, and a retry if it still has not after 90 s. Renders nothing once healthy.
 */
export function WakingServer() {
  const health = useHealthQuery();
  if (health.isSuccess) return null;

  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-slate-50/80 p-4 backdrop-blur-sm">
      <div
        role={health.isError ? "alert" : "status"}
        className="floating-card flex w-full max-w-sm flex-col items-center gap-3 p-6 text-center"
      >
        {health.isError ? (
          <>
            <ServerCrash aria-hidden className="size-8 text-muted-foreground" />
            <h2 className="text-lg font-semibold">The server did not wake up</h2>
            <p className="text-sm text-muted-foreground">
              It did not answer for 90 seconds. It may still be starting.
            </p>
            <Button onClick={() => void health.refetch()}>
              <RotateCw data-icon="inline-start" />
              Try again
            </Button>
          </>
        ) : (
          <>
            <span
              aria-hidden
              className="size-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600 motion-reduce:animate-none"
            />
            <h2 className="text-lg font-semibold">Waking the server…</h2>
            <p className="text-sm text-muted-foreground">
              The free host sleeps when idle. The first load can take up to a minute.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
