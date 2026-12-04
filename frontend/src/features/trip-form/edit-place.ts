/** Asks the Trip card to open (it listens for this event) before a place picker is opened. */
export const EDIT_PLACE_EVENT = "trip:edit-place";

export type PlaceField = "origin" | "destination";

/**
 * Opens the origin or destination picker from outside the form, e.g. from a plan error.
 * The Trip card may be collapsed, so it is opened first and the picker a frame later.
 */
export function editPlace(field: PlaceField) {
  document.dispatchEvent(new CustomEvent(EDIT_PLACE_EVENT));
  // Two frames: one for the card's commit, one for its layout.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const trigger = document.querySelector<HTMLElement>(`[data-trip-field="${field}"]`);
      trigger?.scrollIntoView({ block: "nearest" });
      trigger?.click();
    }),
  );
}
