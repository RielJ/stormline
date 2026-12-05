import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { planQueryOptions, type PlanSubmission } from "@/shared/api/plan-query";
import type { PlanRequest } from "@/shared/api/types";

const apiPost = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/client", () => ({ apiPost }));

const submission: PlanSubmission = { id: 1, request: { origin: "A" } as unknown as PlanRequest };

/** Subscribes a new observer, as a component using the query does when it mounts. */
function mount(client: QueryClient): () => void {
  return new QueryObserver(client, planQueryOptions(submission)).subscribe(() => {});
}

async function settled(client: QueryClient): Promise<void> {
  await vi.waitFor(() => expect(client.isFetching()).toBe(0));
}

describe("planQueryOptions", () => {
  afterEach(() => apiPost.mockReset());

  it("a failed Trip plan is not asked again when another component mounts; only Retry asks", async () => {
    apiPost.mockRejectedValue(new Error("502"));
    const client = new QueryClient();
    mount(client);
    await settled(client);
    expect(apiPost).toHaveBeenCalledTimes(1);

    // The failure card (or any later surface) mounts its own observer.
    mount(client);
    await settled(client);
    expect(apiPost).toHaveBeenCalledTimes(1);
  });
});
