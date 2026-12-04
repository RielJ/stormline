import { CircleAlert, LoaderCircle, MapPin, X } from "lucide-react";
import type { MapMouseEvent } from "maplibre-gl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Marker, useMap } from "react-map-gl/maplibre";

import { apiGet } from "@/shared/api/client";
import { Button } from "@/shared/ui/button";
import { useMapPickStore, type PickField } from "@/features/map-pick/map-pick-store";
import { lookupErrorMessage } from "@/features/map-pick/lookup-error";
import { PLACE_LABEL_LAYERS, placeLabelAt, type PlaceLabel } from "@/features/map-pick/place-label";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { useTripStore } from "@/features/trip-form/trip-store";
import { useSelectPlace } from "@/features/trip-form/use-select-place";

type CardStatus =
  | { kind: "choosing" }
  | { kind: "locating"; field: PickField }
  | { kind: "failed"; field: PickField; message: string };

/**
 * Rendered inside `<Map>`. While the Trip still needs an origin or a destination, a click on a
 * city or town label opens a card to use that place. Browsing labels costs nothing: only
 * choosing a button calls the reverse geocoder.
 */
export function PlaceLabelCard() {
  const needsPlace = useTripStore((s) => s.origin === null || s.destination === null);
  const picking = useMapPickStore((s) => s.field !== null);
  const playing = usePlaybackStore((s) => s.phase !== "idle");
  return needsPlace && !picking && !playing ? <LabelClicks /> : null;
}

function LabelClicks() {
  const map = useMap().current?.getMap();
  const [label, setLabel] = useState<PlaceLabel | null>(null);

  useEffect(() => {
    if (!map) return;
    const layers = () => PLACE_LABEL_LAYERS.filter((id) => map.getLayer(id) !== undefined);
    const labelAt = (e: MapMouseEvent) => {
      const ids = layers();
      return ids.length === 0
        ? null
        : placeLabelAt(map.queryRenderedFeatures(e.point, { layers: ids }));
    };
    const canvas = map.getCanvas();
    const onMove = (e: MapMouseEvent) => {
      canvas.classList.toggle("over-place-label", labelAt(e) !== null);
    };
    // MapLibre fires `click` only for a press without a drag, so panning still works.
    const onClick = (e: MapMouseEvent) => setLabel(labelAt(e));
    map.on("mousemove", onMove);
    map.on("click", onClick);
    return () => {
      map.off("mousemove", onMove);
      map.off("click", onClick);
      canvas.classList.remove("over-place-label");
    };
  }, [map]);

  if (!label) return null;
  // Keyed by place, so opening another label starts over.
  return (
    <LabelCard key={`${label.lat},${label.lon}`} label={label} onClose={() => setLabel(null)} />
  );
}

function LabelCard({ label, onClose }: { label: PlaceLabel; onClose: () => void }) {
  const originMissing = useTripStore((s) => s.origin === null);
  const selectPlace = useSelectPlace();
  const [status, setStatus] = useState<CardStatus>({ kind: "choosing" });
  const pending = useRef<AbortController | null>(null);
  const firstButton = useRef<HTMLButtonElement>(null);

  const close = useEffectEvent(onClose);

  useEffect(() => {
    firstButton.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      pending.current?.abort();
    };
  }, []);

  const choose = (field: PickField) => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setStatus({ kind: "locating", field });
    apiGet(
      "/api/geocode/reverse",
      { lat: label.lat.toFixed(5), lon: label.lon.toFixed(5) },
      request.signal,
    )
      .then((place) => {
        if (request.signal.aborted) return;
        void selectPlace(field, { label: place.label, lat: place.lat, lon: place.lon });
        onClose();
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        setStatus({ kind: "failed", field, message: lookupErrorMessage(error) });
      });
  };

  const busy = status.kind === "locating";
  // The field the Trip still needs is the main action.
  const order: PickField[] = originMissing ? ["origin", "destination"] : ["destination", "origin"];

  return (
    <Marker longitude={label.lon} latitude={label.lat} anchor="bottom" offset={[0, -10]}>
      <section
        aria-label={`Use ${label.name}`}
        data-testid="place-label-card"
        className="floating-card flex w-60 flex-col gap-2.5 p-3 text-sm"
        // Clicks inside the card must not reach the map and reopen or close it.
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start gap-2">
          <MapPin aria-hidden className="mt-0.5 size-4 flex-none text-primary" />
          <h2 className="min-w-0 flex-1 font-semibold break-words">{label.name}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-m-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X aria-hidden className="size-4" />
          </button>
        </header>
        {status.kind === "failed" ? (
          <p role="alert" className="flex gap-2 text-destructive">
            <CircleAlert aria-hidden className="mt-0.5 size-4 flex-none" />
            <span>{status.message}</span>
          </p>
        ) : null}
        <div className="flex flex-col gap-1.5">
          {order.map((field, i) => (
            <Button
              key={field}
              ref={i === 0 ? firstButton : undefined}
              type="button"
              size="sm"
              variant={i === 0 ? "default" : "outline"}
              disabled={busy}
              onClick={() => choose(field)}
            >
              {status.kind === "locating" && status.field === field ? (
                <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : null}
              {status.kind === "failed" && status.field === field
                ? `Try again as ${field}`
                : `Set as ${field}`}
            </Button>
          ))}
        </div>
      </section>
    </Marker>
  );
}
