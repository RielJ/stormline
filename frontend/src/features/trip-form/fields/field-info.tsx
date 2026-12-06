import type { ReactNode } from "react";
import { Info } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

/**
 * An (i) beside a field label that opens a short explanation. A popover, not a tooltip, so
 * it opens on tap too.
 */
export function FieldInfo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`About ${label}`}
        className="-m-1 inline-grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Info className="size-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-2 text-sm">
        {children}
      </PopoverContent>
    </Popover>
  );
}
