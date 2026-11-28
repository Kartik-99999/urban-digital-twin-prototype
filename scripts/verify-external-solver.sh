#!/usr/bin/env bash
# Provision and run one standalone benchmark, retaining all diagnostics in a fresh directory.
set -euo pipefail
if [[ $# != 2 || ( $1 != anuga && $1 != swmm ) ]]; then
  echo "Usage: $0 {anuga|swmm} EMPTY_OUTPUT_DIRECTORY" >&2
  exit 2
fi
solver=$1
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p -- "$2"
output=$(cd -- "$2" && pwd)
if [[ -n $(find "$output" -mindepth 1 -maxdepth 1 -print -quit) ]]; then
  echo "Output directory must be empty: $output" >&2
  exit 2
fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
exec > >(tee "$output/run.log") 2>&1
cd "$scratch"
python3 - <<'PY'
import platform, sys
if (platform.system(), platform.machine(), sys.version_info[:2]) != ("Linux", "x86_64", (3, 12)):
    sys.exit("The wheel locks require Linux x86_64 and CPython 3.12.")
print(platform.platform(), sys.version)
PY
python3 -m venv venv
export PATH="$scratch/venv/bin:$PATH"
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
lock=anuga
if [[ $solver == swmm ]]; then lock=cmake; fi
python -m pip --isolated install --index-url https://pypi.org/simple --only-binary=:all: \
  --require-hashes -r "$repo/benchmarks/locks/$lock-linux-x86_64-py312.txt"
python -m pip check
python -m pip freeze --all > "$output/packages.txt"

if [[ $solver == anuga ]]; then
  python "$repo/benchmarks/anuga/flat_uniform_rain.py" > "$output/flat-rain.json"
  cat "$output/flat-rain.json"
else
  revision=7952ca837988b1c32f791812eccc9fd64547e093
  git clone --depth=1 --branch v5.2.4 https://github.com/USEPA/Stormwater-Management-Model.git swmm
  test "$(git -C swmm rev-parse HEAD)" = "$revision"
  {
    git -C swmm rev-parse HEAD
    cmake --version
    cc --version
  } > "$output/build-versions.txt"
  cmake -S swmm -B build -DCMAKE_BUILD_TYPE=Release
  cmake --build build --parallel 2 --target runswmm
  SWMM_RUNSWMM="$scratch/build/src/run/runswmm" SWMM_OUTPUT_DIR="$output/cases" "$repo/scripts/run-swmm-smoke.sh"
fi
