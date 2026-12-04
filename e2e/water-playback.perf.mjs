import { test, expect } from "@playwright/test";
import { openScene, saveJson } from "./runtime.mjs";

const cases = [
  { id: "mapped-app-driven", mapped: true, water: true, flow: "live", cadence: "app" },
  { id: "mapped-animated", mapped: true, water: true, flow: "live" },
  { id: "mapped-flow-compute-only", mapped: true, water: true, flow: "compute" },
  { id: "mapped-frozen-flow", mapped: true, water: true, flow: "frozen" },
  { id: "mapped-water-only", mapped: true, water: true, flow: "hidden" },
  { id: "mapped-no-water", mapped: true, water: false, flow: "hidden" },
  { id: "mapped-no-outlines", mapped: true, outlines: false, water: true, flow: "live" },
  { id: "mapped-no-fill", mapped: true, fill: false, water: true, flow: "live" },
  { id: "bare-animated", mapped: false, water: true, flow: "live" },
  { id: "synthetic-animated", mapped: false, massing: true, water: true, flow: "live" },
  { id: "both-geographies-animated", mapped: true, massing: true, water: true, flow: "live" },
  { id: "mapped-timeline", mapped: true, water: true, flow: "live", timeline: true },
  { id: "mapped-fast-timeline", mapped: true, water: true, flow: "live", timeline: true, fast: true },
];

function summarize(values, key) {
  const unit = key === "submittedCommands" ? "Count" : "Ms";
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = fraction => sorted[Math.ceil(fraction * sorted.length) - 1];
  const duration = values.reduce((total, value) => total + value, 0);
  return {
    samples: sorted.length,
    [`median${unit}`]: at(0.5),
    [`p95${unit}`]: at(0.95),
    ...(sorted.length >= 100 ? { [`p99${unit}`]: at(0.99) } : {}),
    [`max${unit}`]: sorted.at(-1),
    [`mean${unit}`]: duration / values.length,
    ...(key === "frameInterval" ? { effectiveFramesPerSecond: duration ? values.length * 1000 / duration : null } : {}),
  };
}

async function startTrace(page) {
  const protocol = await page.context().newCDPSession(page);
  const events = [];
  protocol.on("Tracing.dataCollected", ({ value }) => events.push(...value));
  await protocol.send("Tracing.start", {
    categories: "-*,devtools.timeline,v8,blink.user_timing",
    transferMode: "ReportEvents",
  });
  return async () => {
    const finished = new Promise(resolve => protocol.once("Tracing.tracingComplete", resolve));
    await protocol.send("Tracing.end");
    await finished;
    await protocol.detach();
    return events;
  };
}

function gcEvidence(events, { id, slowFrames }) {
  const start = events.find(event => event.name === `urban-water:${id}:start`);
  const end = events.find(event => event.name === `urban-water:${id}:end`);
  if (!start || !end) return { status: "missing-timing-mark" };
  const pauses = events.filter(event => event.pid === start.pid && event.tid === start.tid
    && event.ts >= start.ts && event.ts <= end.ts
    && event.ph === "X" && (event.name === "MinorGC" || event.name === "MajorGC"))
    .map(event => ({ kind: event.name, startMs: (event.ts - start.ts) / 1000, durationMs: event.dur / 1000 }));
  const overlappingSlowFrames = slowFrames.filter(frame => pauses.some(pause => (
    pause.startMs <= frame.endMs && pause.startMs + pause.durationMs >= frame.endMs - frame.intervalMs
  ))).length;
  return { status: "captured", pauses, overlappingSlowFrames, slowFrameCount: slowFrames.length };
}

async function instrument(page, { measureGpu, measureUploads }) {
  return page.evaluate(async ({ measureGpu, measureUploads }) => {
    const { MapScene } = await import("/src/map-scene.js");
    const { FlowTracers } = await import("/src/flow-tracers.js");
    const { WaterGridPrimitive } = await import("/src/water-grid-renderer.js");
    const { RainOverlay } = await import("/src/weather-effects.js");
    const cesium = window.Cesium;
    const scene = window.__urbanTwinRenderMetrics.scene;
    let map;
    const originalStatus = MapScene.prototype.flowTracerStatus;
    MapScene.prototype.flowTracerStatus = function () {
      map = this;
      return originalStatus.call(this);
    };
    window.__urbanTwinFlowTracers();
    MapScene.prototype.flowTracerStatus = originalStatus;
    if (!map || !map.flowTracers.active || !map.waterGridPrimitive?.primitive?.ready) {
      throw new Error("Expected an active solver frame and a ready batched water primitive.");
    }

    const mappedLayer = map.importedLayers.find(layer => layer.geojson.features.length === 51);
    if (!mappedLayer) throw new Error("Expected the 51-feature reviewed pilot building layer.");
    const gl = scene.canvas.getContext("webgl2");
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    const gpuTimer = measureGpu ? gl?.getExtension("EXT_disjoint_timer_query_webgl2") : null;
    let samples = null;
    let computeOnly = false;
    let requestCount = 0;
    let tracerUpdate = null;

    if (measureUploads && gl) {
      for (const method of ["bufferData", "bufferSubData"]) {
        const original = gl[method];
        gl[method] = function (...args) {
          if (tracerUpdate) {
            const data = args[method === "bufferData" ? 1 : 2];
            tracerUpdate.calls++;
            tracerUpdate.bytes += typeof data === "number" ? data : (data?.byteLength ?? 0);
          }
          return original.apply(this, args);
        };
      }
    }

    function time(prototype, method, metric, skip) {
      const original = prototype[method];
      if (typeof original !== "function") return;
      prototype[method] = function (...args) {
        if (skip?.()) {
          scene.requestRender();
          return;
        }
        const started = performance.now();
        const value = original.apply(this, args);
        if (samples) samples[metric].push(performance.now() - started);
        return value;
      };
    }

    time(FlowTracers.prototype, "step", "flowStep");
    time(MapScene.prototype, "renderFlowTracers", "flowGeometry", () => computeOnly);
    time(MapScene.prototype, "setFrame", "timelineSetFrame");
    time(WaterGridPrimitive.prototype, "applyFrameIfReady", "waterAttributes");
    time(RainOverlay.prototype, "draw", "rainDraw");
    time(MapScene.prototype, "stepDecorativeTraffic", "trafficUpdate");
    for (const Collection of [cesium.PolylineCollection, cesium.BufferPolylineCollection]) {
      if (!Collection) continue;
      const update = Collection.prototype.update;
      Collection.prototype.update = function (...args) {
        if (!samples) return update.apply(this, args);
        const isTracer = this === map.flowTracerCollection;
        if (isTracer && measureUploads) tracerUpdate = { calls: 0, bytes: 0 };
        const started = performance.now();
        try {
          return update.apply(this, args);
        } finally {
          const duration = performance.now() - started;
          samples.polylineCollectionUpdate.push(duration);
          if (isTracer) samples.tracerCollectionUpdate.push(duration);
          if (tracerUpdate) {
            samples.tracerUploadCalls.push(tracerUpdate.calls);
            samples.tracerUploadBytes.push(tracerUpdate.bytes);
            tracerUpdate = null;
          }
        }
      };
    }

    const requestRender = scene.requestRender;
    scene.requestRender = function (...args) {
      if (samples) requestCount += 1;
      return requestRender.apply(this, args);
    };

    function setFootprintVisibility(outlines, fill) {
      for (const source of mappedLayer.dataSources) {
        for (const entity of source.entities.values) {
          if (entity.polyline) entity.polyline.show = outlines;
          if (entity.polygon) entity.polygon.show = fill;
        }
      }
    }

    window.__urbanWaterProfile = {
      configure(testCase) {
        computeOnly = false;
        map.setSyntheticMassingVisible(Boolean(testCase.massing));
        map.setImportedLayerVisible(mappedLayer.id, testCase.mapped);
        setFootprintVisibility(testCase.outlines ?? true, testCase.fill ?? true);
        map.setFrame(map.result.frames.length - 1);
        map.stopFlowTracerLoop();
        map.flowTracers.settle();
        map.renderFlowTracers();
        map.waterGridPrimitive.setVisible(testCase.water);
        map.flowTracerCollection.show = testCase.flow !== "hidden";
        computeOnly = testCase.flow === "compute";
        if (testCase.flow === "live" || computeOnly) map.startFlowTracerLoop();
        scene.requestRender();
      },

      async collect({ id, durationMs, target, cadence, trace }) {
        const raw = Object.fromEntries([
          "frameInterval", "renderCpu", "updateAndRenderCpu", "flowStep", "flowGeometry",
          "timelineSetFrame", "waterAttributes", "rainDraw", "trafficUpdate", "polylineCollectionUpdate",
          "tracerCollectionUpdate", "tracerUploadCalls", "tracerUploadBytes", "submittedCommands", "gpuElapsed",
        ].map(key => [key, []]));
        samples = raw;
        requestCount = 0;
        const initialFrame = map.frameIndex;
        const beforeHeap = performance.memory?.usedJSHeapSize ?? null;
        const started = trace ? performance.mark(`urban-water:${id}:start`).startTime : performance.now();
        const longTasks = [];
        const slowFrames = [];
        const queries = [];
        let gpuDiscarded = false;
        let tracerBufferRebuilds = 0;
        // This private diagnostic is confined to the pinned Cesium benchmark.
        // A different object indicates a replaced position buffer, not a sub-data upload.
        let tracerBuffer = map.flowTracerCollection?._positionBuffer;
        let previousFrame;
        let updateStart;
        let renderStart;
        let activeQuery;

        const longTaskObserver = PerformanceObserver.supportedEntryTypes.includes("longtask")
          ? new PerformanceObserver(list => {
            for (const entry of list.getEntries()) if (entry.startTime >= started) longTasks.push(entry.duration);
          })
          : null;
        longTaskObserver?.observe({ type: "longtask" });

        const removeUpdate = scene.preUpdate.addEventListener(() => {
          updateStart = performance.now();
        });
        const removePre = scene.preRender.addEventListener(() => {
          renderStart = performance.now();
          if (gpuTimer && queries.length < 12) {
            activeQuery = gl.createQuery();
            gl.beginQuery(gpuTimer.TIME_ELAPSED_EXT, activeQuery);
          }
        });
        const removePost = scene.postRender.addEventListener(() => {
          const now = performance.now();
          const nextTracerBuffer = map.flowTracerCollection?._positionBuffer;
          const tracerBufferRebuilt = Boolean(tracerBuffer && nextTracerBuffer && tracerBuffer !== nextTracerBuffer);
          tracerBuffer = nextTracerBuffer;
          if (tracerBufferRebuilt) tracerBufferRebuilds += 1;
          if (previousFrame !== undefined) {
            const intervalMs = now - previousFrame;
            raw.frameInterval.push(intervalMs);
            if (intervalMs > 25) slowFrames.push({ endMs: now - started, intervalMs, tracerBufferRebuilt });
          }
          previousFrame = now;
          raw.renderCpu.push(now - renderStart);
          raw.updateAndRenderCpu.push(now - updateStart);
          raw.submittedCommands.push(scene.frameState.commandList.length);
          if (activeQuery) {
            gl.endQuery(gpuTimer.TIME_ELAPSED_EXT);
            queries.push(activeQuery);
            activeQuery = null;
          }
          if (gpuTimer && gl.getParameter(gpuTimer.GPU_DISJOINT_EXT)) gpuDiscarded = true;
          while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
            const query = queries.shift();
            raw.gpuElapsed.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(query);
          }
        });
        try {
          if (cadence === "app") await new Promise(resolve => setTimeout(resolve, durationMs));
          else {
            while (raw.frameInterval.length < target && performance.now() - started < durationMs) {
              scene.requestRender();
              await new Promise(resolve => requestAnimationFrame(resolve));
            }
          }
        } finally {
          removePost();
          removePre();
          removeUpdate();
          if (trace) performance.mark(`urban-water:${id}:end`);
          longTaskObserver?.disconnect();
          for (const query of queries) gl.deleteQuery(query);
          samples = null;
        }

        if (gpuDiscarded) raw.gpuElapsed.length = 0;
        return {
          raw,
          elapsedMs: performance.now() - started,
          initialFrame,
          finalFrame: map.frameIndex,
          requestCount,
          longTasks,
          slowFrames,
          gpuDiscarded,
          tracerBufferRebuilds,
          beforeHeap,
          afterHeap: performance.memory?.usedJSHeapSize ?? null,
        };
      },

      environment() {
        return {
          renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unavailable",
          cesium: cesium.VERSION,
          viewport: [innerWidth, innerHeight],
          drawBuffer: [gl?.drawingBufferWidth, gl?.drawingBufferHeight],
          devicePixelRatio,
          hardwareConcurrency: navigator.hardwareConcurrency,
          gpuTimerEnabled: Boolean(gpuTimer),
          resultRunId: map.result.run.runId,
          solverFrameCount: map.result.frames.length,
          tracerLimit: map.flowTracers.settings.count,
          tracerBackend: map.flowTracerCollection instanceof cesium.PolylineCollection ? "legacy" : "buffered",
          uploadInstrumentation: measureUploads,
          mappedFeatures: mappedLayer.geojson.features.length,
        };
      },
    };
  }, { measureGpu, measureUploads });
}

test("profile causal factors in the pinned mapped ANUGA scene", async ({ page, browser }, info) => {
  test.setTimeout(360_000);
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics?.totalPasses ?? 0)).toBeGreaterThan(2);
  await page.waitForFunction(() => window.__urbanTwinRenderMetrics.scene.globe.tilesLoaded);

  await page.locator("#importGeoJsonButton").click();
  await page.locator("#reviewPilotBuildings").click();
  await expect(page.locator("#addGeoJsonLayer")).toBeDisabled();
  await page.locator("#geoJsonRightsConfirmed").check();
  await page.locator("#addGeoJsonLayer").click();
  await expect(page.locator("#geoJsonStatus")).toContainText("Added 51 visual features");
  await page.locator("#cancelGeoJson").click();

  await page.locator("#rainButton").click();
  await page.locator("#rainTotal").fill("150");
  await page.locator("#rainDuration").fill("3");
  await page.locator("#runRain").click();
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  await expect.poll(() => page.evaluate(() => {
    const primitives = window.__urbanTwinRenderMetrics.scene.primitives;
    for (let index = 0; index < primitives.length; index += 1) {
      const primitive = primitives.get(index);
      if (primitive.ready && primitive.getGeometryInstanceAttributes?.("water-cell-0")) return true;
    }
    return false;
  })).toBe(true);
  await instrument(page, {
    measureGpu: process.env.URBAN_WATER_PROFILE_GPU === "1",
    measureUploads: process.env.URBAN_WATER_PROFILE_UPLOADS === "1",
  });

  const requested = new Set((process.env.URBAN_WATER_PROFILE_CASES || "").split(",").filter(Boolean));
  const selected = requested.size ? cases.filter(candidate => requested.has(candidate.id)) : cases;
  expect(selected.length).toBeGreaterThan(0);
  if (requested.size) expect(selected.length).toBe(requested.size);
  const offset = info.repeatEachIndex % selected.length;
  const ordered = [...selected.slice(offset), ...selected.slice(0, offset)];
  const target = info.project.name === "swiftshader" ? 25 : 120;
  const workloads = [];
  const environment = await page.evaluate(() => window.__urbanWaterProfile.environment());
  const trace = process.env.URBAN_WATER_PROFILE_TRACE === "1";
  const stopTrace = trace ? await startTrace(page) : null;

  for (const variant of ordered) {
    await page.evaluate(testCase => window.__urbanWaterProfile.configure(testCase), variant);
    if (variant.timeline) {
      await page.evaluate(() => {
        const slider = document.querySelector("#timeSlider");
        slider.value = String(Math.min(8, Number(slider.max)));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      });
      if (variant.fast) {
        await page.locator("#playbackSpeedButton").click();
        await page.locator("#playbackSpeedButton").click();
      }
      await page.locator("#playButton").click();
    }
    await page.waitForTimeout(400);
    const measured = await page.evaluate(measurement => window.__urbanWaterProfile.collect(measurement), {
      id: variant.id,
      target,
      durationMs: variant.cadence === "app" ? 5000 : 15000,
      cadence: variant.cadence ?? "forced",
      trace,
    });
    const { raw, ...details } = measured;
    const metrics = Object.fromEntries(Object.entries(raw).map(([key, values]) => [
      key, summarize(values, key),
    ]));
    workloads.push({ ...variant, ...details, metrics });
    console.log(`${variant.id} ${JSON.stringify({
      frameMs: metrics.frameInterval,
      renderCpuMs: metrics.renderCpu?.p95Ms,
      flowGeometryCpuMs: metrics.flowGeometry?.p95Ms,
      polylineCpuMs: metrics.polylineCollectionUpdate?.p95Ms,
      tracerCollectionCpuMs: metrics.tracerCollectionUpdate?.p95Ms,
      tracerUploadCalls: metrics.tracerUploadCalls?.medianMs,
      waterAttributeCpuMs: metrics.waterAttributes?.p95Ms,
      commandCountMedian: metrics.submittedCommands?.medianCount,
    })}`);
    if (variant.timeline) {
      const play = page.locator("#playButton");
      if (await play.getAttribute("aria-label") === "Pause timeline") await play.click();
      if (variant.fast) {
        await page.locator("#playbackSpeedButton").click();
        await page.locator("#playbackSpeedButton").click();
      }
    }
  }
  if (stopTrace) {
    const events = await stopTrace();
    for (const workload of workloads) workload.gc = gcEvidence(events, workload);
    await saveJson(info, "water-playback-trace", { traceEvents: events });
  }

  await saveJson(info, "water-playback-" + info.project.name, {
    project: info.project.name,
    browser: browser.version(),
    measuredAt: new Date().toISOString(),
    method: {
      forced: "Request one Cesium render per browser animation frame up to target sample count or 15 seconds.",
      appDriven: "Observe application-triggered Cesium renders for five seconds.",
      cpu: "JavaScript wall-clock time including native calls, measured separately for each stage.",
      commands: "Cesium submitted command-list entries, not executed draw calls.",
      gpu: "Optional WebGL timer query around Cesium preRender/postRender. Unsupported or disjoint measurements are omitted.",
      uploads: "Optional WebGL bufferData and bufferSubData calls during the tracer collection update, including allocations on rebuild.",
      timelines: "Pinned model result at a common initial wet frame. Advance at UI rates of 360 and 90 ms.",
      tileSource: "Transparent one-pixel fixture tiles. Same camera and solver run throughout.",
    },
    environment,
    workloads,
  });
  expect(errors).toEqual([]);
});
