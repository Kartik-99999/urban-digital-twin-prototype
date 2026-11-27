const INDIA_TIME_ZONE_OFFSET_MINUTES = 330;
const PILOT_SOLAR_HOURS = Object.freeze({ day: 16, night: 20.5 });

function assertValidDate(value, label) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError(`${label} must be a valid Date.`);
  }
}

/** Return the same local calendar date at a fixed India Standard Time hour. */
export function createPilotSolarTargetDate(date, preset) {
  assertValidDate(date, "Scene time");
  if (!Object.hasOwn(PILOT_SOLAR_HOURS, preset)) {
    throw new TypeError("Scene lighting preset must be day or night.");
  }
  const offsetMs = INDIA_TIME_ZONE_OFFSET_MINUTES * 60_000;
  const localDate = new Date(date.getTime() + offsetMs);
  const targetLocalMs = Date.UTC(
    localDate.getUTCFullYear(),
    localDate.getUTCMonth(),
    localDate.getUTCDate(),
    Math.floor(PILOT_SOLAR_HOURS[preset]),
    (PILOT_SOLAR_HOURS[preset] % 1) * 60,
  );
  return new Date(targetLocalMs - offsetMs);
}

/** Smooth, bounded interpolation progress for a view-only environment transition. */
export function easeEnvironmentTransition(progress) {
  if (!Number.isFinite(progress)) throw new TypeError("Transition progress must be finite.");
  const bounded = Math.max(0, Math.min(1, progress));
  return bounded * bounded * (3 - 2 * bounded);
}

export function formatIndiaLocalTime(date) {
  assertValidDate(date, "Scene time");
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
