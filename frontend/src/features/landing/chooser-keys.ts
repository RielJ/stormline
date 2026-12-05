/**
 * The index arrow-key navigation moves to from `current` among `count` stops, or null for a
 * key it does not handle. Up and Down wrap; Home and End jump to the ends.
 */
export function rovingIndex({
  key,
  current,
  count,
}: {
  key: string;
  current: number;
  count: number;
}): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowDown":
      return current < 0 ? 0 : (current + 1) % count;
    case "ArrowUp":
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
