import type { LonLat } from "@/shared/api/types";

/**
 * **Use current location**: one browser position, asked for only when the user presses the
 * action. It calls `getCurrentPosition` once, never watches the position, and makes no
 * application or provider request.
 */

/** How long the browser may take before the action reports a timeout. */
export const LOCATE_TIMEOUT_MS = 10_000;

export type Located = { kind: "located"; position: LonLat; accuracyM: number };

export type LocateFailure = { kind: "denied" | "timeout" | "unavailable"; message: string };

export type LocateResult = Located | LocateFailure;

/** The parts of `navigator.geolocation` this uses. Tests pass a fake. */
export type Geolocator = Pick<Geolocation, "getCurrentPosition">;

const MESSAGES = {
  denied: "Location permission was denied. Allow it in the browser, or choose on the map.",
  timeout: "Finding your location took too long.",
  unavailable: "Your location is unavailable right now.",
} as const satisfies Record<LocateFailure["kind"], string>;

/** `GeolocationPositionError` codes, which a fake error carries too. */
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

function failure(kind: LocateFailure["kind"]): LocateFailure {
  return { kind, message: MESSAGES[kind] };
}

/** Asks the browser for its position once. It never rejects: a failure is a result. */
export function locate(geolocation: Geolocator | undefined): Promise<LocateResult> {
  if (!geolocation) return Promise.resolve(failure("unavailable"));
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      (position) => {
        const { longitude, latitude, accuracy } = position.coords;
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
          resolve(failure("unavailable"));
          return;
        }
        resolve({ kind: "located", position: [longitude, latitude], accuracyM: accuracy });
      },
      (error) => {
        if (error.code === PERMISSION_DENIED) resolve(failure("denied"));
        else if (error.code === TIMEOUT) resolve(failure("timeout"));
        else resolve(failure("unavailable"));
      },
      { enableHighAccuracy: false, timeout: LOCATE_TIMEOUT_MS, maximumAge: 60_000 },
    );
  });
}

/** The browser's accuracy estimate in the global units, such as "±40 m" or "±130 ft". */
export function accuracyLabel(metres: number, system: "us" | "metric"): string {
  if (system === "metric") return `±${Math.max(1, Math.round(metres)).toLocaleString("en-US")} m`;
  const feet = Math.max(10, Math.round((metres * 3.28084) / 10) * 10);
  return `±${feet.toLocaleString("en-US")} ft`;
}
