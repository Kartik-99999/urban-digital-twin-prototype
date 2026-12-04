"""Inspect and reproduce the native Copernicus GLO-30 Chennai display crop."""

import argparse
import hashlib
import json
import math
import struct
from pathlib import Path


TILE_ID = "Copernicus_DSM_COG_10_N13_00_E080_00_DEM"
SOURCE_URL = f"https://copernicus-dem-30m.s3.amazonaws.com/{TILE_ID}/{TILE_ID}.tif"
PILOT_TILE_SHA256 = "93a01adb7be880f39fb500487d89e2b089bdac3772fdfff4e4ef055e04111e2d"
PILOT_CROP_SHA256 = "b3d19182eedcec20621e86114cf4f89f2c1b83618f4d0fb599949dec86e0b5b8"
PILOT_BOUNDS = (80.2638, 13.0738, 80.2662, 13.0762)
ARC_SECOND = 1 / 3600
LICENSE_URL = (
    "https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/"
    "copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf#page=23"
)
ATTRIBUTION = (
    "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence "
    "and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; "
    "all rights reserved."
)
LIABILITY_NOTICE = (
    "The organisations in charge of the Copernicus programme by law or by delegation "
    "do not incur any liability for any use of the Copernicus WorldDEM-30."
)


def point_crop(tags, mode, size):
    """Return raster crop bounds and the WGS 84 position of its first sample."""
    directory = tags.get(34735, ())
    keys = {tuple(directory[i:i + 4]) for i in range(4, len(directory), 4)}
    if not {(1025, 0, 1, 2), (2048, 0, 1, 4326)} <= keys or mode != "F":
        raise ValueError("Expected a float32 WGS 84 point-sampled GeoTIFF.")

    scales, tie = tags.get(33550, ()), tags.get(33922, ())
    if len(scales) != 3 or len(tie) != 6 or 34264 in tags:
        raise ValueError("Expected a single north-up GeoTIFF tiepoint and pixel scale.")
    step_east, step_south, _ = scales
    column, row, _, tie_lon, tie_lat, _ = tie
    if not (math.isclose(step_east, ARC_SECOND, rel_tol=0, abs_tol=1e-14)
            and math.isclose(step_south, ARC_SECOND, rel_tol=0, abs_tol=1e-14)
            and 0 <= column < size[0] and 0 <= row < size[1]
            and -180 <= tie_lon <= 180 and -90 <= tie_lat <= 90):
        raise ValueError("Invalid WGS 84 tiepoint or native one-arc-second spacing.")

    west, south, east, north = PILOT_BOUNDS
    bounds = (
        math.ceil((west - tie_lon) / step_east + column),
        math.ceil((tie_lat - north) / step_south + row),
        math.floor((east - tie_lon) / step_east + column) + 1,
        math.floor((tie_lat - south) / step_south + row) + 1,
    )
    if not (0 <= bounds[0] < bounds[2] <= size[0] and 0 <= bounds[1] < bounds[3] <= size[1]):
        raise ValueError("The tile does not cover the pilot.")

    return bounds, (
        tie_lon + (bounds[0] - column) * step_east,
        tie_lat - (bounds[1] - row) * step_south,
        step_east,
        -step_south,
    )


def decode_samples(values, nodata_tag):
    """Preserve finite Float32 values and replace missing samples with null."""
    sentinel = None
    if nodata_tag is not None:
        # The TIFF tag is ASCII, while the pixel values have Float32 precision.
        try:
            sentinel = struct.unpack("<f", struct.pack("<f", float(nodata_tag.rstrip("\0"))))[0]
        except (AttributeError, OverflowError, ValueError) as exc:
            raise ValueError("Invalid GDAL_NODATA tag in the GeoTIFF.") from exc
    return [value if math.isfinite(value) and value != sentinel else None for value in values]


def read_pilot_crop(path: Path):
    source_digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if source_digest != PILOT_TILE_SHA256:
        raise ValueError("Expected the pinned Copernicus GLO-30 Chennai tile.")

    # Only the offline extraction needs Pillow. Unit validation and the renderer
    # use the standard library and the shipped JSON, respectively.
    from PIL import Image

    with Image.open(path) as image:
        bounds, grid = point_crop(image.tag_v2, image.mode, image.size)
        nodata_tag = image.tag_v2.get(42113)
        with image.crop(bounds) as crop:
            columns, rows = crop.size
            values = list(crop.getdata())

    crop_digest = hashlib.sha256(struct.pack(f"<{len(values)}f", *values)).hexdigest()
    if crop_digest != PILOT_CROP_SHA256:
        raise ValueError("Native crop fingerprint does not match the pinned Chennai samples.")

    heights = decode_samples(values, nodata_tag)
    valid = [value for value in heights if value is not None]
    if not valid:
        raise ValueError("The native crop has no finite surface samples.")

    first_longitude, first_latitude, longitude_step, latitude_step = grid
    return {
        "schemaVersion": 1,
        "product": "Copernicus DEM GLO-30 Public",
        "tileId": TILE_ID,
        "sourceUrl": SOURCE_URL,
        "sourceSha256": source_digest,
        "sourceAccessDate": "2026-12-04",
        "cropFloat32LittleEndianSha256": crop_digest,
        "horizontalCrs": "EPSG:4326",
        "verticalDatum": "EGM2008",
        "verticalUnits": "m",
        "registration": "PixelIsPoint",
        "visualOnly": True,
        "boundsWgs84": PILOT_BOUNDS,
        "pixelBounds": bounds,
        "columns": columns,
        "rows": rows,
        "firstLongitude": first_longitude,
        "firstLatitude": first_latitude,
        "longitudeStepDegrees": longitude_step,
        "latitudeStepDegrees": latitude_step,
        "finiteCells": len(valid),
        "nativeSurfaceRangeM": [min(valid), max(valid)],
        "referenceHeightM": min(valid),
        "sourceNoDataTag": nodata_tag,
        "heightsM": heights,
        "licenseUrl": LICENSE_URL,
        "attribution": ATTRIBUTION,
        "liabilityNotice": LIABILITY_NOTICE,
    }


def inspect_pilot_tile(path: Path) -> dict:
    return crop_summary(read_pilot_crop(path))


def crop_summary(data):
    return {
        "sourceSha256": data["sourceSha256"],
        "boundsWgs84": data["boundsWgs84"],
        "pixelBounds": data["pixelBounds"],
        "size": (data["columns"], data["rows"]),
        "finiteCells": data["finiteCells"],
        "nativeSurfaceRangeM": data["nativeSurfaceRangeM"],
        "verticalDatum": "EGM2008 (provider specification)",
        "cropFloat32LittleEndianSha256": data["cropFloat32LittleEndianSha256"],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tile", type=Path, help="Path to the pinned source GeoTIFF")
    targets = parser.add_mutually_exclusive_group()
    targets.add_argument("--write-context", type=Path, help="Export the deterministic display JSON")
    targets.add_argument("--check-context", type=Path, help="Check a display JSON byte for byte")
    args = parser.parse_args()

    data = read_pilot_crop(args.tile)
    payload = (json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode("utf-8")
    if args.write_context:
        args.write_context.write_bytes(payload)
    elif args.check_context and args.check_context.read_bytes() != payload:
        parser.error("Display JSON differs from the pinned source crop.")
    print(json.dumps(crop_summary(data), indent=2))
