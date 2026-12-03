import { memo } from "react";
import { Marker } from "react-map-gl/maplibre";

import type { PlanRoute } from "@/shared/api/types";
import { riskCssColor } from "@/features/risk/risk-style";
import { keyNodes, type KeyNode } from "@/features/routes/key-nodes";

const ENDS_COLOR = "#0f172a";
const REST_COLOR = "#334155";
/** Opacity of a pin the truck has not reached yet, while `upTo` is set. */
const LATER_OPACITY = 0.55;

/** The colour of a key node's numbered dot, on the map and in the Route summary card. */
function keyNodeColor(node: KeyNode): string {
  if (node.kind === "level_change") return riskCssColor(node.to);
  return node.kind === "depart" || node.kind === "arrive" ? ENDS_COLOR : REST_COLOR;
}

/** A key node's number in a 20 px dot of its colour, ringed in white. */
export function KeyNodeDot({ node }: { node: KeyNode }) {
  return (
    <span
      className="grid size-5 shrink-0 place-items-center rounded-full text-[10.5px] leading-none font-bold text-white tabular-nums shadow-[0_0_0_2px_white]"
      style={{ background: keyNodeColor(node) }}
    >
      {node.n}
    </span>
  );
}

type KeyNodePinsProps = {
  route: PlanRoute;
  /** Slider hour: pins later than it are dimmed (for a Drive). Null shows every pin alike. */
  upTo?: number | null;
};

/**
 * The numbered pins of a Route's key nodes on the map, matching the rows of its summary
 * card. Renders inside `<Map>` as react-map-gl Markers, above the deck.gl layers; the pins
 * let the pointer through to the Route line and Checkpoints under them.
 */
export const KeyNodePins = memo(function KeyNodePins({ route, upTo = null }: KeyNodePinsProps) {
  return keyNodes(route).map((node) => (
    <Marker
      key={node.n}
      longitude={node.position[0]}
      latitude={node.position[1]}
      anchor="center"
      style={{
        pointerEvents: "none",
        opacity: upTo !== null && node.h > upTo + 1e-6 ? LATER_OPACITY : 1,
      }}
    >
      <span data-testid="key-node-pin" aria-hidden>
        <KeyNodeDot node={node} />
      </span>
    </Marker>
  ));
});
