"""Corridor grid (pure): cell size, the 400-cell cap, alignment and coverage."""

import itertools
import math

import pytest

from heatmap.grid import MAX_CELLS, LonLat, corridor_cells, corridor_grid, thin

MI_PER_DEG = 69.0


def straight(a: LonLat, b: LonLat, steps: int = 400) -> list[LonLat]:
    """A [lon, lat] polyline from a to b with `steps` segments."""
    return [
        (a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps)
        for i in range(steps + 1)
    ]


def path(*stops: LonLat) -> list[LonLat]:
    line: list[LonLat] = []
    for a, b in itertools.pairwise(stops):
        line.extend(straight(a, b)[:-1])
    line.append(stops[-1])
    return line


def miles(a: LonLat, b: LonLat) -> float:
    mi_per_deg_lon = MI_PER_DEG * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((b[0] - a[0]) * mi_per_deg_lon, (b[1] - a[1]) * MI_PER_DEG)


TORONTO = (-79.38, 43.65)
CHICAGO = (-87.63, 41.88)
DENVER = (-104.99, 39.74)
LOS_ANGELES = (-118.24, 34.05)
PEORIA = (-89.59, 40.69)


def test_short_trip_keeps_quarter_degree_cells():
    grid = corridor_grid([straight(CHICAGO, PEORIA)])

    assert grid.cell_deg == 0.25
    assert 0 < len(grid.cells) <= MAX_CELLS


def test_long_corridor_grows_cells_in_005_steps_until_it_fits():
    """Toronto -> Los Angeles shaped, three diverging Routes: about 2,500 miles each."""
    routes = [
        path(TORONTO, CHICAGO, DENVER, LOS_ANGELES),
        path(TORONTO, (-86.0, 39.8), (-97.5, 35.5), (-106.6, 35.1), LOS_ANGELES),
        path(TORONTO, CHICAGO, (-96.0, 43.5), (-111.9, 40.8), LOS_ANGELES),
    ]

    grid = corridor_grid(routes)

    assert len(grid.cells) <= MAX_CELLS
    assert grid.cell_deg > 0.25
    steps = (grid.cell_deg - 0.25) / 0.05
    assert steps == pytest.approx(round(steps))
    # The previous size did not fit, so this is the finest size that does.
    finer = corridor_cells(routes, radius_mi=40, cell_deg=round(grid.cell_deg - 0.05, 6))
    assert len(finer) > MAX_CELLS


def test_cells_sit_on_a_global_grid_and_inside_the_bbox():
    grid = corridor_grid([straight(CHICAGO, DENVER)])
    d = grid.cell_deg
    west, south, east, north = grid.bbox

    for cell in grid.cells:
        assert (cell.lat / d - 0.5) == pytest.approx(round(cell.lat / d - 0.5))
        assert (cell.lon / d - 0.5) == pytest.approx(round(cell.lon / d - 0.5))
        assert west < cell.lon < east and south < cell.lat < north
    assert grid.cells == sorted(grid.cells, key=lambda c: (c.lat, c.lon))


def test_cell_centres_are_within_the_radius_and_cover_the_route():
    line = straight(CHICAGO, PEORIA)
    grid = corridor_grid([line], radius_mi=40)

    for cell in grid.cells:
        nearest = min(miles((cell.lon, cell.lat), p) for p in line)
        assert nearest <= 40.5
    # Every point of the Route lies in a Corridor cell.
    for lon, lat in line:
        assert grid.cell_index_of(lat, lon) is not None
    # A point 60 miles off the Route is outside the Corridor.
    assert grid.cell_index_of(CHICAGO[1] + 60 / MI_PER_DEG, CHICAGO[0]) is None


def test_overlapping_routes_share_cells():
    one = corridor_grid([straight(CHICAGO, PEORIA)])
    twice = corridor_grid([straight(CHICAGO, PEORIA), straight(CHICAGO, PEORIA)])

    assert twice.cells == one.cells


def test_thin_keeps_the_ends_and_drops_close_vertices():
    line = straight(CHICAGO, PEORIA, steps=2000)  # about 0.08 mi apart

    kept = thin(line, min_step_mi=2.0)

    assert kept[0] == line[0] and kept[-1] == line[-1]
    assert len(kept) < len(line) / 10
