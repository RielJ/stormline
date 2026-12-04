import { Skeleton } from "@/shared/ui/skeleton";
import { DOCK } from "@/shared/layout/layout-metrics";

type DockPlaceholderProps = {
  phone: boolean;
  /**
   * `idle`: no Trip to plan yet. `loading`: the first plan is on its way. `failed`: the plan
   * failed, so the lanes stay empty (the Recommendation card says why).
   */
  state: "idle" | "loading" | "failed";
};

const LANES = ["A", "B", "C"] as const;
const SKELETON_WIDTHS = [70, 55, 85] as const;

/**
 * The Route timeline before there is a plan. Idle shows the lanes' shape, still and dashed,
 * with a line saying what fills them; only a request in flight gets the pulsing skeleton.
 */
export function DockPlaceholder({ phone, state }: DockPlaceholderProps) {
  const size = phone ? DOCK.phone : DOCK.desktop;
  return (
    <section
      aria-label="Route timeline"
      aria-busy={state === "loading" || undefined}
      className="floating-card absolute inset-x-2 z-10 flex flex-col gap-3 p-4 md:inset-x-3"
      style={{ height: size.height, bottom: size.gap }}
    >
      {state === "loading" ? (
        SKELETON_WIDTHS.map((w) => <Skeleton key={w} className="h-3" style={{ width: `${w}%` }} />)
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            <b className="font-semibold text-foreground">Route timeline</b>
            <span className="max-md:hidden">
              {state === "failed"
                ? " · Nothing to show: this Trip could not be planned."
                : " · Each Route's driving, breaks and weather risk, hour by hour, once a Trip is planned."}
            </span>
          </p>
          <ol aria-hidden className="flex flex-1 flex-col justify-around">
            {LANES.map((lane) => (
              <li key={lane} className="flex items-center gap-3">
                <span className="grid size-6 flex-none place-items-center rounded-md border border-dashed border-muted-foreground/40 text-xs font-semibold text-muted-foreground">
                  {lane}
                </span>
                <span className="h-0 flex-1 border-t border-dashed border-muted-foreground/30" />
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
