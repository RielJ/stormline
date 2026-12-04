import { ApiRequestError } from "@/shared/api/client";

/** What to show when a reverse lookup fails: the server's own reason when it has one. */
export function lookupErrorMessage(error: unknown): string {
  if (
    error instanceof ApiRequestError &&
    (error.code === "no_place" || error.code === "rate_limited")
  ) {
    return error.message;
  }
  return "Location lookup is unavailable. Try again, or search instead.";
}
