/**
 * What a failed Trip plan tells the user: a plain title and line, and the provider's own text (kept out of the body, shown only on request).
 *
 * Pure, with no imports. It reads the error by shape rather than by class: an ApiRequestError carries `code`; a network failure does not.
 */

export type PlanErrorView = {
  title: string;
  body: string;
  /** The provider's raw message, for the "Details" toggle; null when the body already says it. */
  detail: string | null;
};

type ErrorShape = { message: string; code?: unknown };

export function describePlanError(error: ErrorShape): PlanErrorView {
  const code = typeof error.code === "string" ? error.code : null;
  switch (code) {
    case "no_route":
      return {
        title: "No truck route between these places",
        body: "One of them may be off the road network, on an island or across water. Try a nearby city.",
        detail: error.message,
      };
    case "routing_failed":
    case "provider_failed":
      return {
        title: "The routing service did not answer",
        body: "This is on our side, not your Trip. Try again in a moment.",
        detail: error.message,
      };
    case "rate_limited":
      return {
        title: "Too many requests",
        body: "Wait a minute, then try again.",
        detail: null,
      };
    case "invalid_trip":
      return {
        title: "Check the Trip",
        body: error.message,
        detail: null,
      };
    case null:
      return {
        title: "Cannot reach the server",
        body: "Check your connection, then try again.",
        detail: error.message,
      };
    default:
      return {
        title: "Could not plan this trip",
        body: "Something went wrong on our side. Try again in a moment.",
        detail: error.message,
      };
  }
}
