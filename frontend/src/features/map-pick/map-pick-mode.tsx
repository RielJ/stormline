import { CircleAlert, Crosshair, LoaderCircle, MapPin } from "lucide-react";
import type { MapMouseEvent } from "maplibre-gl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Marker, useMap } from "react-map-gl/maplibre";

import { apiGet } from "@/shared/api/client";
import { Button } from "@/shared/ui/button";
import { useMapPickStore, type PickField } from "@/features/map-pick/map-pick-store";
import { lookupErrorMessage } from "@/features/map-pick/lookup-error";
import { checkPickPoint } from "@/features/map-pick/pick-point";
import { useSelectPlace } from "@/features/trip-form/use-select-place";

type PickStatus =
  | { kind: "aim" }
  | { kind: "locating"; lat: number; lon: number }
  | { kind: "rejected"; message: string; lat: number; lon: number };

/** Rendered inside `<Map>`: while "Choose on map" is on, the next map click sets the field. */
export function MapPickMode() {
  const field = useMapPickStore((s) => s.field);
  // Keyed by field, so switching from origin to destination starts over.
  return field ? <Picking key={field} field={field} /> : null;
}

function Picking({ field }: { field: PickField }) {
  const map = useMap().current?.getMap();
  const stop = useMapPickStore((s) => s.stop);
  const selectPlace = useSelectPlace();
  const [status, setStatus] = useState<PickStatus>({ kind: "aim" });
  const pending = useRef<AbortController | null>(null);

  const pick = useEffectEvent((lat: number, lon: number, onWater: boolean) => {
    const check = checkPickPoint({ lat, lon, onWater });
    if (!check.ok) {
      setStatus({ kind: "rejected", message: check.message, lat, lon });
      return;
    }
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setStatus({ kind: "locating", lat, lon });
    apiGet("/api/geocode/reverse", { lat: lat.toFixed(5), lon: lon.toFixed(5) }, request.signal)
      .then((place) => {
        if (request.signal.aborted) return;
        void selectPlace(field, { label: place.label, lat: place.lat, lon: place.lon });
        stop();
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        setStatus({ kind: "rejected", message: lookupErrorMessage(error), lat, lon });
      });
  });

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    container.classList.add("map-picking");
    // MapLibre fires `click` only for a press without a drag, so panning still works.
    const onClick = (e: MapMouseEvent) => {
      const onWater = map.queryRenderedFeatures(e.point).some((f) => f.sourceLayer === "water");
      pick(e.lngLat.lat, e.lngLat.lng, onWater);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      stop();
    };
    map.on("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      container.classList.remove("map-picking");
      map.off("click", onClick);
      document.removeEventListener("keydown", onKey);
      pending.current?.abort();
    };
  }, [map, stop]);

  return (
    <>
      {status.kind === "aim" ? null : (
        <Marker longitude={status.lon} latitude={status.lat} anchor="bottom">
          <MapPin
            aria-hidden
            className={
              status.kind === "locating"
                ? "size-7 fill-primary/20 text-primary"
                : "size-7 fill-muted text-muted-foreground"
            }
          />
        </Marker>
      )}
      <div
        data-testid="map-pick-banner"
        className="floating-card absolute top-4 left-1/2 z-30 flex max-w-[calc(100%-32px)] -translate-x-1/2 items-center gap-3 py-2 pr-2 pl-3.5 text-sm"
      >
        <p role="status" className="flex min-w-0 items-center gap-2">
          <PickMessage field={field} status={status} />
        </p>
        <Button type="button" variant="outline" size="sm" onClick={stop}>
          Cancel
        </Button>
      </div>
    </>
  );
}

function PickMessage({ field, status }: { field: PickField; status: PickStatus }) {
  switch (status.kind) {
    case "aim":
      return (
        <>
          <Crosshair aria-hidden className="size-4 flex-none text-primary" />
          <span>
            Click the map to set the <b>{field}</b>
            <span className="text-muted-foreground max-md:hidden"> · Esc to cancel</span>
          </span>
        </>
      );
    case "locating":
      return (
        <>
          <LoaderCircle
            aria-hidden
            className="size-4 flex-none animate-spin text-primary motion-reduce:animate-none"
          />
          <span>Finding the nearest road…</span>
        </>
      );
    case "rejected":
      return (
        <>
          <CircleAlert aria-hidden className="size-4 flex-none text-destructive" />
          <span>{status.message}</span>
        </>
      );
  }
}
