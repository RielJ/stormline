import { create } from "zustand";

type RiskZonesToggle = {
  /** The Heatmap's risk zones draw on the map. On by default (spec: Heatmap and forecast source). */
  shown: boolean;
  setShown: (shown: boolean) => void;
};

/**
 * The dock header's Risk zones toggle. Hiding the zones only drops their map layers: the
 * painted hours stay, so showing them again needs no repaint and no request (ADR-0009).
 */
export const useRiskZonesToggle = create<RiskZonesToggle>()((set) => ({
  shown: true,
  setShown: (shown) => set({ shown }),
}));
