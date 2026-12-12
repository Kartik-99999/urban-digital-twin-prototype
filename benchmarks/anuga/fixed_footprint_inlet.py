"""Candidate free-draining inlet exchange for isolated experiments."""

from __future__ import annotations

from dataclasses import dataclass
from math import fsum, isclose, isfinite, sqrt


def nonnegative(value, label):
    if not isfinite(value) or value < 0:
        raise ValueError(f"{label} must be finite and nonnegative")
    return value


@dataclass(frozen=True)
class FreeInlet:
    weir_length_m: float
    opening_area_m2: float
    capacity_m3s: float
    weir_coefficient: float
    orifice_coefficient: float
    gravity_m_s2: float

    def __post_init__(self):
        for key in ("weir_length_m", "opening_area_m2", "capacity_m3s",
                    "weir_coefficient", "orifice_coefficient", "gravity_m_s2"):
            nonnegative(getattr(self, key), key)
        if self.gravity_m_s2 == 0:
            raise ValueError("Gravity must be positive")

    def discharge(self, depth_m):
        """Request one total m³/s discharge from the declared physical inlet."""
        nonnegative(depth_m, "Support depth")
        velocity = sqrt(2 * self.gravity_m_s2 * depth_m)
        weir = self.weir_coefficient * self.weir_length_m * depth_m * velocity
        orifice = self.orifice_coefficient * self.opening_area_m2 * velocity
        if not (isfinite(weir) and isfinite(orifice)):
            raise ValueError("Inlet discharge overflowed")
        return min(self.capacity_m3s, weir, orifice)


@dataclass(frozen=True)
class Rectangle:
    west_m: float
    east_m: float
    south_m: float
    north_m: float

    def __post_init__(self):
        if not all(isfinite(v) for v in (self.west_m, self.east_m, self.south_m, self.north_m)):
            raise ValueError("Inlet support bounds must be finite")
        if not (self.east_m > self.west_m and self.north_m > self.south_m):
            raise ValueError("Inlet support must have positive dimensions")
        if not isfinite(self.area_m2) or self.area_m2 == 0:
            raise ValueError("Inlet support area must be finite and positive")

    @property
    def area_m2(self):
        return (self.east_m - self.west_m) * (self.north_m - self.south_m)


@dataclass(frozen=True)
class Overlap:
    triangle_index: int
    triangle_area_m2: float
    support_area_m2: float


@dataclass(frozen=True)
class Transfer:
    mean_support_depth_m: float
    requested_discharge_m3s: float
    available_m3: float
    captured_m3: float
    remaining_depths_m: tuple[float, ...]


def polygon_area(vertices):
    """Area after translating to the first point to avoid large coordinate products."""
    if len(vertices) < 3:
        return 0.0
    x0, y0 = vertices[0]
    return 0.5 * abs(fsum(
        (a[0] - x0) * (b[1] - y0) - (a[1] - y0) * (b[0] - x0)
        for a, b in zip(vertices[1:], vertices[2:])
    ))


def clip(vertices, axis, limit, keep_greater):
    if not vertices:
        return []
    points = []
    previous = vertices[-1]
    previous_distance = previous[axis] - limit
    previous_inside = previous_distance >= 0 if keep_greater else previous_distance <= 0
    for current in vertices:
        distance = current[axis] - limit
        inside = distance >= 0 if keep_greater else distance <= 0
        if inside != previous_inside:
            other = 1 - axis
            fraction = previous_distance / (previous_distance - distance)
            value = previous[other] + fraction * (current[other] - previous[other])
            points.append((limit, value) if axis == 0 else (value, limit))
        if inside:
            points.append(current)
        previous, previous_distance, previous_inside = current, distance, inside
    return points


def triangle_support(triangles, support):
    """Return physical overlap areas for a covering, non-overlapping triangle mesh."""
    overlaps = []
    for index, point_set in enumerate(triangles):
        vertices = list(point_set)
        if len(vertices) != 3 or not all(len(p) == 2 and all(map(isfinite, p)) for p in vertices):
            raise ValueError("Each triangle must have three finite vertices")
        area = polygon_area(vertices)
        if not isfinite(area) or area <= 0:
            raise ValueError("Triangle area must be finite and positive")
        if (max(p[0] for p in vertices) <= support.west_m or min(p[0] for p in vertices) >= support.east_m
                or max(p[1] for p in vertices) <= support.south_m or min(p[1] for p in vertices) >= support.north_m):
            continue
        for axis, limit, greater in ((0, support.west_m, True), (0, support.east_m, False),
                                     (1, support.south_m, True), (1, support.north_m, False)):
            vertices = clip(vertices, axis, limit, greater)
        patch_area = polygon_area(vertices)
        if patch_area > area and not isclose(patch_area, area, rel_tol=1e-12):
            raise ValueError("Inlet overlap exceeds a triangle's area")
        if patch_area > 0:
            overlaps.append(Overlap(index, area, min(area, patch_area)))
    if not isclose(fsum(p.support_area_m2 for p in overlaps), support.area_m2, abs_tol=1e-10, rel_tol=0):
        raise ValueError("Mesh does not recover the declared inlet support area")
    return tuple(overlaps)


def transfer(inlet, overlaps, local_depths_m, step_seconds):
    """Remove one bounded volume using depths in overlap order."""
    if not isfinite(step_seconds) or step_seconds <= 0:
        raise ValueError("Inlet timestep must be finite and positive")
    values = tuple(nonnegative(d, "Triangle depth") for d in local_depths_m)
    if len(values) != len(overlaps) or not overlaps:
        raise ValueError("Triangle depths must match the inlet support")
    available = tuple(depth * patch.support_area_m2 for depth, patch in zip(values, overlaps))
    total = fsum(available)
    support_depth = total / fsum(patch.support_area_m2 for patch in overlaps)
    discharge = inlet.discharge(support_depth)
    requested_m3 = discharge * step_seconds
    if not isfinite(requested_m3):
        raise ValueError("Requested inlet transfer overflowed")
    fraction = min(1, requested_m3 / total) if total > 0 else 0
    withdrawals = tuple(volume * fraction for volume in available)
    remaining = tuple(depth - removal / patch.triangle_area_m2
                      for depth, removal, patch in zip(values, withdrawals, overlaps))
    # At full withdrawal the last multiply/divide can round above the original
    # depth. Recording the realized removal below closes the ledger for that case.
    remaining = tuple(max(0.0, depth) for depth in remaining)
    realized = fsum((before - after) * patch.triangle_area_m2
                    for before, after, patch in zip(values, remaining, overlaps))
    return Transfer(support_depth, discharge, total, realized, remaining)
