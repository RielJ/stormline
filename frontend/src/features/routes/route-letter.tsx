import { cn } from "@/shared/lib/utils";

/** The Route's letter badge; the Recommended route's is blue (v6 `.v2-letter[data-rec]`). */
export function RouteLetter({
  index,
  recommended,
  small = false,
  large = false,
}: {
  index: number;
  recommended: boolean;
  small?: boolean;
  large?: boolean;
}) {
  return (
    <span
      aria-hidden
      data-rec={recommended || undefined}
      className={cn(
        "inline-grid flex-none place-items-center rounded-md border bg-muted font-bold text-foreground data-rec:border-primary data-rec:bg-primary data-rec:text-primary-foreground",
        large
          ? "size-[34px] rounded-lg text-[21px]"
          : small
            ? "size-6 text-[13px]"
            : "size-6 text-[15px]",
      )}
    >
      {String.fromCharCode(65 + index)}
    </span>
  );
}
