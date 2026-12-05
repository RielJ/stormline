import { create } from "zustand";

/** A Checkpoint on one Route: the Route's id and the Checkpoint's index on it. */
export type CheckpointRef = { routeId: string; index: number };

type CheckpointViewState = {
  /** The Checkpoint the anchored card shows, or null when it is closed. */
  open: CheckpointRef | null;
  /** What had focus when the card opened; focus returns there when it closes. */
  returnTo: HTMLElement | null;
  /** The Show all Checkpoints chip is on: the selected Route's ordinary Checkpoints show. */
  showAll: boolean;
  /**
   * The selected Route's Checkpoint markers stand apart on screen at the current camera
   * (`checkpointsDistinct`): the chip shows, and with it on, the dots.
   */
  distinct: boolean;
  /** The Trip plan this state belongs to. */
  planId: string | null;
};

/**
 * What the map shows of the Checkpoints beyond the key nodes: the anchored card's Checkpoint
 * and the Show all Checkpoints chip. Written by the card, the dots, the key-node pins, the
 * chip and the on-screen spacing probe.
 */
export const useCheckpointView = create<CheckpointViewState>()(() => ({
  open: null,
  returnTo: null,
  showAll: false,
  distinct: false,
  planId: null,
}));

/**
 * Opens the anchored Checkpoint card on one Checkpoint. Every caller (a Checkpoint dot, a
 * key node, Worst checkpoint) goes through here. Opening another Checkpoint while the card
 * is open keeps the first opener as the place focus returns to.
 */
export function selectCheckpoint({ routeId, index }: CheckpointRef): void {
  const { open, returnTo } = useCheckpointView.getState();
  const active = document.activeElement;
  const opener = active instanceof HTMLElement && active !== document.body ? active : null;
  useCheckpointView.setState({
    open: { routeId, index },
    returnTo: open ? returnTo : opener,
  });
}

/** Shows another Checkpoint of the open card's Route (Previous and Next). */
export function stepCheckpoint(index: number): void {
  const { open } = useCheckpointView.getState();
  if (open && open.index !== index) useCheckpointView.setState({ open: { ...open, index } });
}

/**
 * Closes the card and returns the element focus should go back to (its opener), or null when
 * it was closed already or nothing had focus.
 */
export function closeCheckpointCard(): HTMLElement | null {
  const { open, returnTo } = useCheckpointView.getState();
  if (!open) return null;
  useCheckpointView.setState({ open: null, returnTo: null });
  return returnTo?.isConnected ? returnTo : null;
}

/** Turns the Show all Checkpoints chip on or off. */
export function setShowAllCheckpoints(showAll: boolean): void {
  useCheckpointView.setState({ showAll });
}

/** The probe's answer for the current camera; written only when it changes. */
export function setCheckpointsDistinct(distinct: boolean): void {
  if (useCheckpointView.getState().distinct !== distinct) useCheckpointView.setState({ distinct });
}

/**
 * A new Trip plan: the card closes and ordinary Checkpoints are hidden again. The same plan
 * coming back (Cancel in the Trip editor) keeps the chip as it was.
 */
export function resetCheckpointView(planId: string): void {
  if (useCheckpointView.getState().planId === planId) return;
  useCheckpointView.setState({ open: null, returnTo: null, showAll: false, planId });
}
