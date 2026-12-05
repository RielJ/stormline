import { memo } from "react";
import { Marker } from "react-map-gl/maplibre";

import type { PlanRoute } from "@/shared/api/types";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cssEase } from "@/shared/motion/easing";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { keyNodeCheckpointIndex, keyNodes, type KeyNode } from "@/features/routes/key-nodes";
import { KEY_NODES_SWAP, stepOf, timingOf } from "@/features/routes/route-map-motion";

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

/** What a key node is, for its pin's accessible name. */
function keyNodeText(node: KeyNode): string {
  switch (node.kind) {
    case "depart":
      return "Depart";
    case "arrive":
      return "Arrive";
    case "level_change":
      return `Risk changes to ${RISK_STYLES[node.to].label}`;
    case "break":
      return "30 min break";
    case "off_duty":
      return "10 h off-duty";
    default: {
      const _exhaustive: never = node;
      return _exhaustive;
    }
  }
}

type KeyNodePinsProps = {
  route: PlanRoute;
  /** Slider hour: pins later than it are dimmed (for a Drive). Null shows every pin alike. */
  upTo?: number | null;
  /**
   * Makes each pin a button that opens its Checkpoint (the selected Route's pins). Without it
   * the pins let the pointer through to the Route line and Checkpoints under them.
   */
  onOpen?: (index: number) => void;
};

/**
 * The numbered pins of a Route's key nodes on the map, matching the rows of its summary
 * card. Renders inside `<Map>` as react-map-gl Markers, above the deck.gl layers. A new set
 * of pins (another Route selected or hovered) fades in (`KEY_NODES_SWAP`).
 */
export const KeyNodePins = memo(function KeyNodePins({
  route,
  upTo = null,
  onOpen,
}: KeyNodePinsProps) {
  const reduced = usePrefersReducedMotion();
  const swap = timingOf(stepOf(KEY_NODES_SWAP, "key-nodes"), reduced);
  // tw-animate-css's fade-in on each pin's content; the Marker keeps its own opacity.
  const fadeIn = {
    animationDuration: `${swap.duration}ms`,
    animationTimingFunction: cssEase(swap.ease),
  };
  return keyNodes(route).map((node) => (
    <Marker
      key={node.n}
      longitude={node.position[0]}
      latitude={node.position[1]}
      anchor="center"
      style={{
        pointerEvents: onOpen ? "auto" : "none",
        opacity: upTo !== null && node.h > upTo + 1e-6 ? LATER_OPACITY : 1,
      }}
    >
      {onOpen ? (
        <button
          type="button"
          data-testid="key-node-pin"
          data-route-id={route.id}
          aria-label={`Key node ${node.n}: ${keyNodeText(node)}`}
          className="block animate-in cursor-pointer rounded-full outline-none fade-in-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          style={fadeIn}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(keyNodeCheckpointIndex(route, node));
          }}
        >
          <KeyNodeDot node={node} />
        </button>
      ) : (
        <span
          data-testid="key-node-pin"
          data-route-id={route.id}
          aria-hidden
          className="block animate-in fade-in-0"
          style={fadeIn}
        >
          <KeyNodeDot node={node} />
        </span>
      )}
    </Marker>
  ));
});
