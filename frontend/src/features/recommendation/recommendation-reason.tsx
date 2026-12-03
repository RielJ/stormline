import type { Recommendation } from "@/shared/api/types";

/**
 * The one-line reason the Recommended route ranks first, naming the Deciding tier against
 * the runner-up, e.g. "Route A: 12.4 fewer Severe miles than Route B".
 */
export function RecommendationReason({ recommendation }: { recommendation: Recommendation }) {
  const [reason] = recommendation.why;
  if (!reason) return null;
  return <p className="text-xs text-muted-foreground">{reason}</p>;
}
