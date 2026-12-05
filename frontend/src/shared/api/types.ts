/**
 * Named aliases for the generated OpenAPI types (schema.d.ts, from `pnpm gen:types`).
 * Import API shapes from here, never redeclare them.
 */
import type { components } from "@/shared/api/schema";

type Schemas = components["schemas"];

export type Place = Schemas["Place"];
export type PlanRequest = Schemas["PlanRequest"];
export type PlanResponse = Schemas["PlanResponse"];
export type PlanRoute = Schemas["PlanRoute"];
export type Checkpoint = Schemas["Checkpoint"];
export type RestStop = Schemas["RestStopOut"];
export type RouteSummary = Schemas["RouteSummary"];
export type Recommendation = Schemas["Recommendation"];
export type ProfilePoint = Schemas["ProfilePoint"];
export type Suggestion = Schemas["Suggestion"];
export type TimeZoneOut = Schemas["TimeZoneOut"];
export type ApiErrorBody = Schemas["ErrorOut"];
export type HeatmapResponse = Schemas["HeatmapResponse"];
export type HeatmapCell = Schemas["HeatmapCell"];
export type InterpretRequest = Schemas["InterpretRequest"];
export type InterpretResponse = Schemas["InterpretResponse"];
export type TripProposal = Schemas["TripProposal"];
export type PlaceMatch = Schemas["PlaceMatch"];
export type PlaceCandidate = Schemas["PlaceCandidate"];
export type InvalidField = Schemas["InvalidField"];
export type RateLimitedBody = Schemas["RateLimitedOut"];
export type ForecastMeta = Schemas["ForecastMeta"];

export type RiskLevel = Checkpoint["risk_level"];
export type IntervalMi = PlanRequest["interval_mi"];
/** [lon, lat] */
export type LonLat = PlanRoute["polyline"][number];
