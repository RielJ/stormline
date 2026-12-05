import { ApiRequestError } from "@/shared/api/client";

/**
 * What to show under the field when a reverse lookup fails: the server's own reason when it
 * has one. Null for a point the recorded (fixture) data does not cover: the pin keeps its
 * coordinate, which is enough to plan, so there is nothing to say.
 */
export function lookupErrorMessage(error: unknown): string | null {
  if (error instanceof ApiRequestError) {
    if (error.code === "not_recorded") return null;
    if (error.code === "no_place" || error.code === "rate_limited") return error.message;
  }
  return "Location lookup is unavailable. Try again, or search instead.";
}
