import { Flag, MapPin, MoveRight } from "lucide-react";
import type { ReactNode } from "react";

import type { PlanResponse, PlanRoute, RiskLevel } from "@/shared/api/types";
import { selectCheckpoint } from "@/features/checkpoints/select-checkpoint";
import { dayClock, departureMs, shortClock } from "@/features/playback/playback-format";
import { REST_STOP_STYLES } from "@/features/rest-stops/rest-stop-style";
import { RISK_STYLES, riskCssColor } from "@/features/risk/risk-style";
import { KeyNodeDot } from "@/features/routes/key-node-pins";
import { keyNodes, type KeyNode } from "@/features/routes/key-nodes";
import { useTripStore } from "@/features/trip-form/trip-store";
import { useUnits, type Units } from "@/shared/units/units-store";

/** Levels a Route worsens into that are worth calling out among the important key nodes. */
const NOTABLE: ReadonlySet<RiskLevel> = new Set(["high", "severe", "no_travel"]);

/** At most this many important key nodes: the first ones and the arrival. */
const IMPORTANT_LIMIT = 5;

const REST_TEXT = { break: "30 min break", off_duty: "10 h off-duty" } as const;

/**
 * The key nodes a driver needs at a glance: departure, each worsening into High or worse,
 * and arrival, capped at `IMPORTANT_LIMIT` (the arrival always stays).
 */
function importantNodes(nodes: readonly KeyNode[]): KeyNode[] {
  const picked = nodes.filter(
    (node) =>
      node.kind === "depart" ||
      node.kind === "arrive" ||
      (node.kind === "level_change" && NOTABLE.has(node.to) && !NOTABLE.has(node.from)),
  );
  if (picked.length <= IMPORTANT_LIMIT) return picked;
  return [...picked.slice(0, IMPORTANT_LIMIT - 1), ...picked.slice(-1)];
}

/** A Risk level as its icon, in its colour, and its name: never colour alone. */
function Level({ level }: { level: RiskLevel }) {
  const { icon: Icon, label } = RISK_STYLES[level];
  return (
    <span className="inline-flex items-center gap-1">
      <Icon aria-hidden className="size-3 shrink-0" style={{ color: riskCssColor(level) }} />
      {label}
    </span>
  );
}

type RowContext = {
  units: Units;
  at: (h: number) => string;
  clock: (h: number) => string;
  origin: string | undefined;
  destination: string | undefined;
};

function rowText(node: KeyNode, { units, at, clock, origin, destination }: RowContext) {
  const icon = "size-3.5 shrink-0 text-muted-foreground";
  const mile = units.milepost(node.mile);
  switch (node.kind) {
    case "depart":
      return {
        title: (
          <>
            <MapPin aria-hidden className={icon} />
            {origin ? `Depart ${origin}` : "Depart"}
          </>
        ),
        detail: (
          <>
            {at(0)} · starts <Level level={node.level} />
          </>
        ),
      };
    case "arrive":
      return {
        title: (
          <>
            <Flag aria-hidden className={icon} />
            {destination ? `Arrive ${destination}` : "Arrive"}
          </>
        ),
        detail: `${at(node.h)} · ${mile}`,
      };
    case "level_change":
      return {
        title: (
          <>
            <Level level={node.from} />
            <MoveRight aria-label="to" className={icon} />
            <Level level={node.to} />
          </>
        ),
        detail: `${mile} · ${at(node.h)}`,
      };
    case "break":
    case "off_duty": {
      const Icon = REST_STOP_STYLES[node.kind].icon;
      return {
        title: (
          <>
            <Icon aria-hidden className={icon} />
            {REST_TEXT[node.kind]}
          </>
        ),
        detail: (
          <>
            {mile} · {at(node.h)}–{clock(node.endH)} · <Level level={node.level} /> outside
          </>
        ),
      };
    }
  }
}

function RowBody({ node, title, detail }: { node: KeyNode; title: ReactNode; detail: ReactNode }) {
  return (
    <>
      <KeyNodeDot node={node} />
      <span className="grid min-w-0 gap-px text-left leading-tight">
        <b className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">{title}</b>
        <small className="text-muted-foreground tabular-nums">{detail}</small>
      </span>
    </>
  );
}

type JourneyListProps = {
  plan: PlanResponse;
  route: PlanRoute;
  /** `important`: the key nodes worth a glance. `full`: every key node of the Route. */
  show: "important" | "full";
  id?: string;
};

/**
 * A Route's key nodes in time order, numbered like their map pins. A node at a Checkpoint
 * opens that Checkpoint through `selectCheckpoint`; a Rest stop is listed only.
 */
export function JourneyList({ plan, route, show, id }: JourneyListProps) {
  const origin = useTripStore((s) => s.origin?.label.split(",")[0]);
  const destination = useTripStore((s) => s.destination?.label.split(",")[0]);
  const units = useUnits();
  const all = keyNodes(route);
  const nodes = show === "full" ? all : importantNodes(all);
  const depart = departureMs(route);
  const context: RowContext = {
    units,
    at: (h) => dayClock(depart, h, plan.timezone),
    clock: (h) => shortClock(depart, h, plan.timezone),
    origin,
    destination,
  };

  return (
    <ol
      id={id}
      aria-label={show === "full" ? "Full journey" : "Key nodes"}
      className="grid gap-0.5"
    >
      {nodes.map((node) => {
        const { title, detail } = rowText(node, context);
        const row = "grid w-full grid-cols-[22px_1fr] items-start gap-2 rounded-md px-1 py-1";
        if (!("checkpoint" in node)) {
          return (
            <li key={node.n} className={row}>
              <RowBody node={node} title={title} detail={detail} />
            </li>
          );
        }
        const index = route.checkpoints.indexOf(node.checkpoint);
        return (
          <li key={node.n}>
            <button
              type="button"
              className={`${row} transition-colors hover:bg-muted focus-visible:bg-muted`}
              onClick={() => selectCheckpoint({ routeId: route.id, index })}
            >
              <RowBody node={node} title={title} detail={detail} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
