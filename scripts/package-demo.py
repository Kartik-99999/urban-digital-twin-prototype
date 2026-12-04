#!/usr/bin/env python3
"""Package the browser demonstrator for static hosting under any URL prefix."""
import argparse
from pathlib import Path
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]


def build(output):
    paths = [
        ROOT / "index.html",
        ROOT / "src/styles.css",
        *sorted((ROOT / "src").rglob("*.js")),
        ROOT / "data/chennai-streets/pantheon-roads.geojson",
        ROOT / "data/chennai-streets/osm-versions.json",
        ROOT / "data/chennai-streets/NOTICE.md",
        ROOT / "data/chennai-buildings/pantheon-buildings.geojson",
        ROOT / "data/chennai-buildings/osm-versions.json",
        ROOT / "data/chennai-buildings/pantheon-building-evidence.json",
        ROOT / "data/chennai-buildings/pantheon-building-source-extract.json",
        ROOT / "data/chennai-buildings/NOTICE.md",
        ROOT / "data/chennai-surface/pantheon-glo30.json",
        ROOT / "data/chennai-surface/NOTICE.md",
        # Precomputed ANUGA results on synthetic inputs; the catalogue fingerprints each file.
        *sorted((ROOT / "data/solver-results/anuga-pilot").glob("*.json")),
        ROOT / "data/solver-results/NOTICE.md",
    ]
    output.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as temporary:
        staged = Path(temporary.name)
    try:
        with ZipFile(staged, "w") as archive:
            for path in paths:
                entry = ZipInfo(path.relative_to(ROOT).as_posix())
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED)
        staged.replace(output)
    finally:
        staged.unlink(missing_ok=True)
    print(f"Packaged {len(paths)} browser files in {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist/chennai-demo.zip")
    build(parser.parse_args().output)
