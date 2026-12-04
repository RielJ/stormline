/**
 * What a failed Trip plan tells the user: a plain title and line, the actions that can fix
 * it, and the provider's own text (kept out of the body, shown only on request).
 *
 * Pure, with no imports, so `node --test` can load it. It reads the error by shape rather than
 * by class: an ApiRequestError carries `code` and `field`; a network failure carries neither.
 */

/** `origin`/`destination` open that place picker; `retry` sends the same request again. */
export type PlanErrorAction = "origin" | "destination" | "retry";

export type PlanErrorView = {
  title: string;
  body: string;
  actions: PlanErrorAction[];
  /** The provider's raw message, for the "Details" toggle; null when the body already says it. */
  detail: string | null;
};

type ErrorShape = { message: string; code?: unknown; field?: unknown };

function placeAction(field: unknown): PlanErrorAction[] {
  return field === "origin" || field === "destination" ? [field] : [];
}

export function describePlanError(error: ErrorShape): PlanErrorView {
  const code = typeof error.code === "string" ? error.code : null;
  switch (code) {
    case "no_route":
      return {
        title: "No truck route between these places",
        body: "One of them may be off the road network, on an island or across water. Try a nearby city.",
        actions: ["origin", "destination"],
        detail: error.message,
      };
    case "routing_failed":
    case "provider_failed":
      return {
        title: "The routing service did not answer",
        body: "This is on our side, not your Trip. Try again in a moment.",
        actions: ["retry"],
        detail: error.message,
      };
    case "rate_limited":
      return {
        title: "Too many requests",
        body: "Wait a minute, then try again.",
        actions: ["retry"],
        detail: null,
      };
    case "invalid_trip":
      return {
        title: "Check the Trip",
        body: error.message,
        actions: placeAction(error.field),
        detail: null,
      };
    case null:
      return {
        title: "Cannot reach the server",
        body: "Check your connection, then try again.",
        actions: ["retry"],
        detail: error.message,
      };
    default:
      return {
        title: "Could not plan this trip",
        body: "Something went wrong on our side. Try again in a moment.",
        actions: ["retry"],
        detail: error.message,
      };
  }
}
