# Pantheon Road geographical surface context

`pantheon-glo30.json` contains a 9 × 9 window extracted from the public
Copernicus GLO-30 digital surface model. The source was acquired on
4 December 2026 from the [public N13 E080 COG tile](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N13_00_E080_00_DEM/Copernicus_DSM_COG_10_N13_00_E080_00_DEM.tif).
The source tile stays local. The distributed crop preserves native point
samples in northwest-to-southeast row order without resampling. Each axis has
one-arc-second spacing on WGS 84. The sampled section spans approximately
241 m east–west by 246 m north–south between the outer sample centres.

Heights are metres above the EGM2008 geoid according to the product
specification. The display subtracts the minimum valid height and places this
relative relief above the globe for visual comparison. It provides no
ellipsoidal height transform, surveyed ground level, street-scale drainage
detail, or hydraulic input. Structures and vegetation can contribute to DSM
heights. The product's global nominal vertical accuracy is below 4 m LE90
and local error is unknown. [Product specification and DOI](https://doi.org/10.5270/ESA-c5d3d65)

## Reuse notice

produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.

The GLO-30 Public terms allow reproduction, distribution and adaptation with
the required notice. [GLO-30 Public licence, articles 4 and 6](https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf#page=23)

## Reproduction

Run from the repository root with Python and Pillow 11.3.0. The script checks
the source TIFF and raw Float32 crop SHA-256 fingerprints before it compares
the distributed JSON byte for byte. Use `--write-context` in place of
`--check-context` to export an independent copy.

```sh
curl --fail --location --output /tmp/chennai-glo30.tif \
  https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N13_00_E080_00_DEM/Copernicus_DSM_COG_10_N13_00_E080_00_DEM.tif
python3 scripts/check-pilot-surface-elevation.py /tmp/chennai-glo30.tif \
  --check-context data/chennai-surface/pantheon-glo30.json
```
