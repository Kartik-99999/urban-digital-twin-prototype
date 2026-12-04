# Street shadows on Apple M4

Measured 4 December 2026 with Cesium 1.147.0 and Chromium 141.0.7390.37 using ANGLE Metal on an Apple M4. The CSS viewport was 1280 × 800, DPR 1, with a 1258 × 778 WebGL drawing buffer and transparent local tiles. Both variants used the same tracked renderer. The standard harness loaded an ANUGA case, returned to Surface and entered street view before sampling 120 consecutive post-render intervals. The shadow option was applied only to the street stage.

```sh
cd e2e
npx playwright test -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
URBAN_BENCH_SHADOWS=1 npx playwright test -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```

| Street setting | Median, ms | p95, ms | Effective fps | JavaScript heap used, MB |
|---|---|---|---|---|
| Off | 16.6 / 16.6 / 16.7 | 18.4 / 19.4 / 18.5 | 60.0–60.3 | 92.9–104.0 |
| On | 16.6 / 16.6 / 16.6 | 18.5 / 18.6 / 18.7 | 60.0–60.2 | 110.6 |

All six runs passed and each recorded the requested shadow state. The street samples stayed within 20 ms p95 on this host. Refresh cadence caps this measurement near 60 fps and it does not expose shadow texture GPU memory. These runs are limited to the synthetic pilot and one DPR. The separately captured golden-hour comparison uses the same application controls with a fixed test clock and camera.
