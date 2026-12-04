"""Inspect native Copernicus GLO-30 surface pixels within the Chennai pilot."""

import argparse
import hashlib
import json
import math
import struct
from pathlib import Path

from PIL import Image


PILOT_TILE_SHA256 = "93a01adb7be880f39fb500487d89e2b089bdac3772fdfff4e4ef055e04111e2d"
PILOT_BOUNDS = (80.2638, 13.0738, 80.2662, 13.0762)


def inspect_pilot_tile(path: Path) -> dict:
    source_digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if source_digest != PILOT_TILE_SHA256:
        raise ValueError("Expected the pinned Copernicus GLO-30 Chennai tile.")

    west, south, east, north = PILOT_BOUNDS
    with Image.open(path) as image:
        step_east, step_south, _ = image.tag_v2[33550]
        column, row, _, tie_lon, tie_lat, _ = image.tag_v2[33922]
        # The verified tile declares PixelIsPoint (2) and WGS 84 (EPSG:4326).
        directory = image.tag_v2[34735]
        keys = {tuple(directory[i:i + 4]) for i in range(4, len(directory), 4)}
        if not {(1025, 0, 1, 2), (2048, 0, 1, 4326)} <= keys or image.mode != "F":
            raise ValueError("Expected a float32 WGS 84 point-sampled GeoTIFF.")

        bounds = (
            math.ceil((west - tie_lon) / step_east + column),
            math.ceil((tie_lat - north) / step_south + row),
            math.floor((east - tie_lon) / step_east + column) + 1,
            math.floor((tie_lat - south) / step_south + row) + 1,
        )
        if not (0 <= bounds[0] < bounds[2] <= image.width
                and 0 <= bounds[1] < bounds[3] <= image.height):
            raise ValueError("The tile does not cover the pilot.")

        with image.crop(bounds) as crop:
            size = crop.size
            values = list(crop.getdata())

    valid = [value for value in values if math.isfinite(value)]
    if not valid:
        raise ValueError("The native crop has no finite surface samples.")
    return {
        "sourceSha256": source_digest,
        "boundsWgs84": PILOT_BOUNDS,
        "pixelBounds": bounds,
        "size": size,
        "finiteCells": len(valid),
        "nativeSurfaceRangeM": [min(valid), max(valid)],
        "verticalDatum": "EGM2008 (provider specification)",
        "cropFloat32LittleEndianSha256": hashlib.sha256(
            struct.pack(f"<{len(values)}f", *values)
        ).hexdigest(),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tile", type=Path, help="Path to the pinned source GeoTIFF")
    print(json.dumps(inspect_pilot_tile(parser.parse_args().tile), indent=2))
