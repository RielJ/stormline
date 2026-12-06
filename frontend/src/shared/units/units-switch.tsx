import { cn } from "@/shared/lib/utils";
import { toggleVariants } from "@/shared/ui/toggle";
import type { UnitSystem } from "@/shared/units/format";
import { useUnitsStore } from "@/shared/units/units-store";

const OPTIONS = [
  { value: "us", label: "mi", spoken: "US units: miles, pounds, mph" },
  { value: "metric", label: "km", spoken: "Metric units: kilometres, kilograms, km/h" },
] as const satisfies readonly { value: UnitSystem; label: string; spoken: string }[];

const PILL =
  "h-8 min-w-9 rounded-[9px] px-2 text-xs font-semibold text-muted-foreground transition-[background-color,color] duration-150 hover:text-foreground aria-checked:bg-primary aria-checked:text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";

/** The joined outline buttons of a `ToggleGroup variant="outline" size="sm" spacing={0}`. */
const SEGMENTED = cn(
  toggleVariants({ variant: "outline", size: "sm" }),
  "rounded-none border-l-0 px-2 first:rounded-l-lg first:border-l last:rounded-r-lg focus-visible:z-10 aria-checked:border-primary aria-checked:bg-primary aria-checked:text-primary-foreground aria-checked:hover:bg-primary/90",
);

type UnitsSwitchProps = {
  className?: string;
  /** `pill` (default) for the Trip card; `segmented` matches the editor's toggle groups. */
  look?: "pill" | "segmented";
};

/**
 * The global Unit system switch. Every distance, weight, wind, rain and snow figure on the
 * page follows it, as do the Load weight and Sampling interval inputs.
 */
export function UnitsSwitch({ className, look = "pill" }: UnitsSwitchProps) {
  const system = useUnitsStore((s) => s.system);
  const setSystem = useUnitsStore((s) => s.setSystem);
  return (
    <div
      role="radiogroup"
      aria-label="Units"
      className={cn(
        "inline-flex items-center",
        look === "pill" ? "gap-0.5 p-1" : "w-fit",
        className,
      )}
      onKeyDown={(e) => {
        // Arrow keys move between the two options, as in a native radio group.
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        const next = system === "us" ? "metric" : "us";
        setSystem(next);
        e.currentTarget
          .querySelector<HTMLElement>(`[data-value="${next}"]`)
          ?.focus({ preventScroll: true });
      }}
    >
      {OPTIONS.map((option) => {
        const checked = system === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.spoken}
            title={option.spoken}
            data-value={option.value}
            tabIndex={checked ? 0 : -1}
            className={look === "pill" ? PILL : SEGMENTED}
            onClick={() => setSystem(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
