import { openTripEditor } from "@/features/trip-editor/open-trip-editor";

export type PlaceField = "origin" | "destination";

/**
 * A plan error's **Change origin** or **Change destination**: opens the Trip editor on the
 * submitted Trip (Map mode), focused on that field.
 */
export function editPlace(field: PlaceField): void {
  openTripEditor({ prefill: "submitted", focus: field });
}
