import { MAX_SOLVER_RESULT_BYTES, parseVerifiedSolverPayload } from "./solver-results.js";

const STATUS_BYTES = 8192;
const REQUEST_TIMEOUT_MS = 20_000;
const SOLVE_TIMEOUT_MS = 20 * 60_000;
const POLL_INTERVAL_MS = 1250;
const SHA256 = /^sha256:[a-f0-9]{64}$/;

export function localSolverOrigin(value, pageLocation) {
  if (!value || !["127.0.0.1", "localhost"].includes(pageLocation.hostname)) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port && !url.username
        && !url.password && url.pathname === "/" && !url.search && !url.hash) return url.origin;
  } catch {
    // An absent or invalid opt-in falls back to the standalone application.
  }
  return null;
}

async function readBounded(response, limit, signal) {
  if (Number(response.headers.get("Content-Length")) > limit) {
    await response.body?.cancel();
    throw new Error("Local solver response exceeded its size limit.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Local solver returned an empty response.");
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Local solver response exceeded its size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function request(origin, path, { body, signal, limit }) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
  let response;
  try {
    response = await fetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? { "X-Urban-Twin-Solver": "1" }
        : { "X-Urban-Twin-Solver": "1", "Content-Type": "application/json" },
      body,
      signal: requestSignal,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    requestSignal.throwIfAborted();
    throw new Error("Local solver service is unavailable.", { cause: error });
  }
  const bytes = await readBounded(response, limit, requestSignal);
  if (!response.ok) {
    let message;
    try { message = JSON.parse(new TextDecoder().decode(bytes)).message; } catch { /* Use status below. */ }
    throw new Error(typeof message === "string" && message.length <= 240
      ? message : `Local solver request failed (${response.status}).`);
  }
  return bytes;
}

function waitToPoll(milliseconds, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function solveLocalPilotCase(origin, solverCase, { signal, onStatus, pollIntervalMs = POLL_INTERVAL_MS } = {}) {
  const { solverCaseKey: key, caseId } = solverCase;
  if (!SHA256.test(key) || caseId !== `live-${key.slice(7)}`) throw new TypeError("Invalid local case identity.");
  const deadline = AbortSignal.timeout(SOLVE_TIMEOUT_MS);
  const caseSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const casePath = `/cases/${key}`;
  const getStatus = async (path, body) => {
    const bytes = await request(origin, path, { body, signal: caseSignal, limit: STATUS_BYTES });
    const reply = JSON.parse(new TextDecoder().decode(bytes));
    if (reply?.solverCaseKey !== key) throw new Error("Local solver reported an unexpected case identity.");
    return reply;
  };
  let reply = await getStatus("/cases", JSON.stringify(solverCase));
  while (reply.status === "queued" || reply.status === "running") {
    onStatus?.(reply.status);
    await waitToPoll(pollIntervalMs, caseSignal);
    reply = await getStatus(casePath);
  }
  if (reply.status === "failed") throw new Error(reply.message || "Local solver calculation failed.");
  if (reply.status !== "complete" || !["computed", "cache"].includes(reply.source) || reply.caseId !== caseId
      || !SHA256.test(reply.sha256) || !Number.isSafeInteger(reply.bytes) || reply.bytes <= 0
      || reply.bytes > MAX_SOLVER_RESULT_BYTES
      || (reply.wallSeconds !== undefined && (!Number.isFinite(reply.wallSeconds) || reply.wallSeconds < 0))) {
    throw new Error("Local solver did not return a valid completed result.");
  }
  const entry = {
    caseId,
    solverCaseKey: key,
    title: solverCase.title,
    sha256: reply.sha256,
    bytes: reply.bytes,
    source: reply.source === "cache" ? "on-demand-cache" : "on-demand",
  };
  onStatus?.("verifying");
  const bytes = await request(origin, `${casePath}/result`, { signal: caseSignal, limit: entry.bytes });
  const payload = await parseVerifiedSolverPayload(bytes, entry);
  caseSignal.throwIfAborted();
  return { entry, payload, workerSeconds: reply.wallSeconds ?? null };
}
