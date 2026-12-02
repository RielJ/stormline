"""Gross vehicle weight from Load weight (spec: Inputs). Used only for routing."""

EMPTY_TRUCK_LB = 35_000.0
MAX_GVW_LB = 80_000.0
KG_PER_LB = 0.45359237


def gross_vehicle_weight_lb(load_lb: float) -> float:
    return min(EMPTY_TRUCK_LB + max(load_lb, 0.0), MAX_GVW_LB)


def gross_vehicle_weight_kg(load_lb: float) -> float:
    return gross_vehicle_weight_lb(load_lb) * KG_PER_LB
