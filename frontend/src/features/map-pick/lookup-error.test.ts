import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { lookupErrorMessage } from "@/features/map-pick/lookup-error";
import { ApiRequestError } from "@/shared/api/client";

const apiError = (code: string, message: string) =>
  new ApiRequestError({ status: 404, code, message });

describe("lookupErrorMessage", () => {
  test("no place here shows the server's reason", () => {
    assert.equal(
      lookupErrorMessage(apiError("no_place", "Pick a point in the US or Canada.")),
      "Pick a point in the US or Canada.",
    );
  });

  test("a point the recorded data does not cover shows no note: the pin keeps its coordinate", () => {
    assert.equal(lookupErrorMessage(apiError("not_recorded", "No recorded place.")), null);
  });

  test("anything else is a generic lookup failure", () => {
    assert.match(lookupErrorMessage(new TypeError("Failed to fetch")) ?? "", /unavailable/);
  });
});
