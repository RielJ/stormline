"""Corridor grid for the Heatmap (pure; ADR-0009).

The Corridor is every grid cell whose centre lies within `radius_mi` (about 40 miles) of
any Route. Cells sit on a global lat/lon grid of `cell_deg` degrees (0.25° by default),
so the same place always falls in the same cell, whatever the Trip.

At most `max_cells` cells (400) are allowed. When the Corridor needs more, the cell size
grows in 0.05° steps (0.25° -> 0.30° -> 0.35° ...), with no maximum, until it fits. The
whole Corridor stays covered; long Trips get coarser cells. The response's `cell_deg`
says which size was used. Cells align to a global grid at each size, so a cell (and its
cached weather) is shared by every Trip that uses the same size.

The loop always ends: once a cell is wider than the Corridor, each Route segment touches
only a few cells, and the count keeps falling as cells grow.

Distances use a local equirectangular projection around each Route segment, which is
accurate to well under a mile at these distances.
"""

import itertools
import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

CELL_DEG: Final = 0.25
CELL_STEP_DEG: Final = 0.05
CORRIDOR_MI: Final = 40.0
MAX_CELLS: Final = 400
MI_PER_DEG_LAT: Final = 69.0
THIN_STEP_MI: Final = 2.0

# [lon, lat], as in Route polylines.
LonLat = tuple[float, float]
# (row, col): row = floor(lat / cell_deg), col = floor(lon / cell_deg).
CellIndex = tuple[int, int]


@dataclass(frozen=True)
class Cell:
    lat: float
    lon: float


@dataclass(frozen=True)
class Grid:
    cell_deg: float
    cells: list[Cell]
    """Cell centres, sorted south to north, then west to east."""
    bbox: tuple[float, float, float, float]
    """(west, south, east, north): the outer edges of the outermost cells."""

    def cell_index_of(self, lat: float, lon: float) -> int | None:
        """Index into `cells` of the cell holding a point, or None outside the Corridor."""
        target = _index(lat, lon, self.cell_deg)
        for i, cell in enumerate(self.cells):
            if _index(cell.lat, cell.lon, self.cell_deg) == target:
                return i
        return None


def corridor_grid(
    polylines: Sequence[Sequence[LonLat]],
    *,
    radius_mi: float = CORRIDOR_MI,
    cell_deg: float = CELL_DEG,
    step_deg: float = CELL_STEP_DEG,
    max_cells: int = MAX_CELLS,
) -> Grid:
    """The Corridor around the Routes, with at most `max_cells` cells."""
    steps = 0
    while True:
        # Rounded so sizes print as 0.45, not 0.45000000000000007.
        size = round(cell_deg + steps * step_deg, 6)
        indices = corridor_cells(polylines, radius_mi=radius_mi, cell_deg=size)
        if len(indices) <= max_cells:
            return _grid(indices, size)
        steps += 1


def corridor_cells(
    polylines: Sequence[Sequence[LonLat]], *, radius_mi: float, cell_deg: float
) -> set[CellIndex]:
    """Every cell whose centre is within `radius_mi` of a polyline."""
    found: set[CellIndex] = set()
    for line in polylines:
        thinned = thin(line)
        for a, b in itertools.pairwise(thinned):
            _add_segment_cells(a, b, radius_mi, cell_deg, found)
    return found


def thin(line: Sequence[LonLat], min_step_mi: float = THIN_STEP_MI) -> list[LonLat]:
    """The polyline with vertices closer than `min_step_mi` to the last kept one dropped
    (the ends are always kept). Roads bend little within a mile or two, so the Corridor
    barely changes while a 10,000-point Route shrinks to a few hundred segments."""
    if not line:
        return []
    kept = [line[0]]
    for point in line[1:-1]:
        if _miles(kept[-1], point) >= min_step_mi:
            kept.append(point)
    kept.append(line[-1])
    return kept


def _miles(a: LonLat, b: LonLat) -> float:
    mi_per_deg_lon = MI_PER_DEG_LAT * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((b[0] - a[0]) * mi_per_deg_lon, (b[1] - a[1]) * MI_PER_DEG_LAT)


def _add_segment_cells(
    a: LonLat, b: LonLat, radius_mi: float, cell_deg: float, found: set[CellIndex]
) -> None:
    mid_lat = (a[1] + b[1]) / 2
    mi_per_deg_lon = MI_PER_DEG_LAT * max(math.cos(math.radians(mid_lat)), 0.01)
    dlat = radius_mi / MI_PER_DEG_LAT
    dlon = radius_mi / mi_per_deg_lon
    row_lo = math.floor((min(a[1], b[1]) - dlat) / cell_deg)
    row_hi = math.floor((max(a[1], b[1]) + dlat) / cell_deg)
    col_lo = math.floor((min(a[0], b[0]) - dlon) / cell_deg)
    col_hi = math.floor((max(a[0], b[0]) + dlon) / cell_deg)

    # Segment in miles, relative to a.
    bx = (b[0] - a[0]) * mi_per_deg_lon
    by = (b[1] - a[1]) * MI_PER_DEG_LAT
    seg_len_sq = bx * bx + by * by
    radius_sq = radius_mi * radius_mi
    for row in range(row_lo, row_hi + 1):
        py = ((row + 0.5) * cell_deg - a[1]) * MI_PER_DEG_LAT
        for col in range(col_lo, col_hi + 1):
            if (row, col) in found:
                continue
            px = ((col + 0.5) * cell_deg - a[0]) * mi_per_deg_lon
            t = 0.0 if seg_len_sq == 0 else max(0.0, min(1.0, (px * bx + py * by) / seg_len_sq))
            dx, dy = px - t * bx, py - t * by
            if dx * dx + dy * dy <= radius_sq:
                found.add((row, col))


def _index(lat: float, lon: float, cell_deg: float) -> CellIndex:
    return (math.floor(lat / cell_deg), math.floor(lon / cell_deg))


def _grid(indices: set[CellIndex], cell_deg: float) -> Grid:
    ordered = sorted(indices)
    cells = [Cell(lat=(r + 0.5) * cell_deg, lon=(c + 0.5) * cell_deg) for r, c in ordered]
    if not ordered:
        return Grid(cell_deg=cell_deg, cells=[], bbox=(0.0, 0.0, 0.0, 0.0))
    rows = [r for r, _ in ordered]
    cols = [c for _, c in ordered]
    bbox = (
        min(cols) * cell_deg,
        min(rows) * cell_deg,
        (max(cols) + 1) * cell_deg,
        (max(rows) + 1) * cell_deg,
    )
    return Grid(cell_deg=cell_deg, cells=cells, bbox=bbox)
