import { cn } from "@/shared/lib/utils";
import type { UnitSystem } from "@/shared/units/format";
import { useUnitsStore } from "@/shared/units/units-store";

const OPTIONS = [
  { value: "us", label: "mi", spoken: "US units: miles, pounds, mph" },
  { value: "metric", label: "km", spoken: "Metric units: kilometres, kilograms, km/h" },
] as const satisfies readonly { value: UnitSystem; label: string; spoken: string }[];

/**
 * The global Unit system switch. Every distance, weight, wind, rain and snow figure on the
 * page follows it, as do the Load weight and Sampling interval inputs.
 */
export function UnitsSwitch({ className }: { className?: string }) {
  const system = useUnitsStore((s) => s.system);
  const setSystem = useUnitsStore((s) => s.setSystem);
  return (
    <div
      role="radiogroup"
      aria-label="Units"
      className={cn("inline-flex items-center gap-0.5 p-1", className)}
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
            className="h-8 min-w-9 rounded-[9px] px-2 text-xs font-semibold text-muted-foreground transition-[background-color,color] duration-150 hover:text-foreground aria-checked:bg-primary aria-checked:text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            onClick={() => setSystem(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
