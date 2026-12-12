const SCHEMA_VERSION = 1;
const INTENT_TYPE = "compareSyntheticDrainage";
const MAX_COMMAND_LENGTH = 2048;
const MAX_ALTERNATIVES = 3;

const RAIN_PATTERNS = new Map([
  ["uniform", "uniform"],
  ["early burst", "earlyBurst"],
  ["mid event peak", "midEventPeak"],
  ["late burst", "lateBurst"],
]);
const VALID_RAIN_PATTERNS = new Set(RAIN_PATTERNS.values());
const DRAIN_GROUPS = new Set(["southern-corridor", "central-crossing", "all-synthetic"]);
const NUMBER_WORDS = new Map([
  ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6],
  ["seven", 7], ["eight", 8], ["nine", 9], ["ten", 10], ["eleven", 11], ["twelve", 12],
  ["fifteen", 15], ["twenty", 20], ["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60],
]);

const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const DURATION_NUMBER = `(?:${NUMBER}|${[...NUMBER_WORDS.keys()].join("|")})`;
const PATTERN = "(?:uniform|early[ -]burst|mid[ -]event[ -]peak|late[ -]burst)";
const RAIN_COMMAND = new RegExp(
  "^(?:simulate|model) " +
  `(?:(?<amount>${NUMBER})(?:(?: mm)? (?:or|to) (?<otherAmount>${NUMBER}))? mm (?:of )?)?` +
  `(?:(?<pattern>${PATTERN})(?: or (?<otherPattern>${PATTERN}))? )?(?:rainfall|rain|storm)` +
  `(?: (?:over|for) (?<duration>${DURATION_NUMBER})(?: (?:or|to) (?<otherDuration>${DURATION_NUMBER}))? (?<unit>hours?|hrs?|h|minutes?|mins?))?$`,
  "u",
);
const ADD_INLET = new RegExp(
  "^(?:add|adding) (?:a )?(?:synthetic )?inlet" +
  `(?: at (?:east (?<east>${NUMBER}) m(?:,? north (?<north>${NUMBER}) m)?|north ${NUMBER} m))?` +
  `(?:(?:,| with)? (?:a )?capacity (?:of )?(?<capacity>${NUMBER}) m3/s)?$`,
  "u",
);
const GROUP = "(?:southern[ -]corridor|central[ -]crossing|all[ -]synthetic)";
const DERATE_GROUP = new RegExp(
  `^(?:derate|derating)(?: (?:the )?(?<group>${GROUP})(?: group| inlets)?)?` +
  `(?: by (?<percent>${NUMBER})(?: ?(?:%|percent)? (?:or|to) (?<otherPercent>${NUMBER}))? ?(?:%|percent))?$`,
  "u",
);
const BLOCK_GROUP = new RegExp(`^(?:block|blocking)(?: (?:the )?(?<group>${GROUP})(?: group| inlets)?)?$`, "u");
const ALTERNATIVE_BOUNDARY = / (?:or|versus) (?=(?:add|adding|derate|derating|block|blocking)(?: |$))/u;
const ASK_FOR_ALTERNATIVES = /^(?:(?:alternative )?(?:synthetic )?drainage (?:locations|alternatives)|alternatives?)$/u;
const UNSUPPORTED = "This interpreter supports rainfall and comparisons of one to three synthetic inlet additions or group deratings.";

function dataFields(value, names, label) {
  const prototype = value === null || typeof value !== "object" ? undefined : Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`${label} must be a plain record.`);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== names.length) throw new TypeError(`${label} contains missing or unsupported fields.`);
  return Object.fromEntries(names.map((name) => {
    const field = Object.hasOwn(descriptors, name) && descriptors[name];
    if (!field || !field.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError(`${label} contains missing or unsupported fields.`);
    }
    return [name, field.value];
  }));
}

function boundedNumber(value, minimum, maximum, label) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} must be between ${minimum} and ${maximum}.`);
  }
  return value === 0 ? 0 : value;
}

function validateDuration(value, pattern) {
  boundedNumber(value, 15, 720, "Storm duration in minutes");
  if (value % 5 !== 0) throw new RangeError("Use storm duration in five-minute increments.");
  if (pattern && pattern !== "uniform" && value % 30 !== 0) {
    throw new RangeError("Use thirty-minute duration increments for nonuniform rainfall.");
  }
  return value;
}

function validateAlternative(source) {
  const descriptor = source && typeof source === "object" && Object.getOwnPropertyDescriptor(source, "type");
  const type = descriptor && descriptor.value;
  if (type === "addSyntheticInlet") {
    const { eastM, northM, capacityM3s } = dataFields(source, ["type", "eastM", "northM", "capacityM3s"], "Inlet addition");
    return Object.freeze({
      type,
      eastM: boundedNumber(eastM, -124, 124, "East coordinate in metres"),
      northM: boundedNumber(northM, -124, 124, "North coordinate in metres"),
      capacityM3s: boundedNumber(capacityM3s, 0.001, 0.08, "Inlet capacity in m³/s"),
    });
  }
  if (type === "derateSyntheticInletGroup") {
    const { group, blockedFraction } = dataFields(source, ["type", "group", "blockedFraction"], "Inlet group derating");
    if (!DRAIN_GROUPS.has(group)) throw new RangeError("Use a supported synthetic inlet group.");
    if (blockedFraction !== 0.5 && blockedFraction !== 1) throw new RangeError("Use a 50% or 100% inlet capacity reduction.");
    return Object.freeze({ type, group, blockedFraction });
  }
  throw new TypeError("Use a supported synthetic inlet alternative.");
}

function validateAlternatives(source) {
  if (!Array.isArray(source) || Object.getPrototypeOf(source) !== Array.prototype) {
    throw new TypeError("Alternatives must be an array.");
  }
  const length = Object.getOwnPropertyDescriptor(source, "length").value;
  if (length < 1 || length > MAX_ALTERNATIVES) throw new RangeError("Specify one to three alternatives.");
  if (Reflect.ownKeys(source).length !== length + 1) throw new TypeError("Supply only alternative array entries.");
  const alternatives = Array.from({ length }, (_, index) => {
    const entry = Object.getOwnPropertyDescriptor(source, String(index));
    if (!entry || !entry.enumerable || !Object.hasOwn(entry, "value")) {
      throw new TypeError("Supply a data record for every alternative.");
    }
    return validateAlternative(entry.value);
  });
  if (new Set(alternatives.map((entry) => JSON.stringify(entry))).size !== length) {
    throw new RangeError("Each alternative must be different.");
  }
  return Object.freeze(alternatives);
}

// v1 accepts plain JSON data. The controller still resolves the actual grid and binds approval.
export function validatePlanningIntent(source) {
  const intent = dataFields(source, ["version", "type", "rainfall", "alternatives"], "Planning intent");
  if (intent.version !== SCHEMA_VERSION || intent.type !== INTENT_TYPE) {
    throw new TypeError("Use the version 1 synthetic drainage comparison intent.");
  }
  const rainfall = dataFields(intent.rainfall, ["totalMm", "durationMinutes", "pattern"], "Rainfall");
  if (!VALID_RAIN_PATTERNS.has(rainfall.pattern)) throw new RangeError("Use a supported rainfall pattern.");
  return Object.freeze({
    version: SCHEMA_VERSION,
    type: INTENT_TYPE,
    rainfall: Object.freeze({
      totalMm: boundedNumber(rainfall.totalMm, 0, 500, "Total rainfall in millimetres"),
      durationMinutes: validateDuration(rainfall.durationMinutes, rainfall.pattern),
      pattern: rainfall.pattern,
    }),
    alternatives: validateAlternatives(intent.alternatives),
  });
}

function parseRainfall(groups) {
  const rainfall = {};
  if (groups.pattern && !groups.otherPattern) rainfall.pattern = RAIN_PATTERNS.get(groups.pattern.replaceAll("-", " "));
  if (groups.amount && !groups.otherAmount) {
    rainfall.totalMm = boundedNumber(Number(groups.amount), 0, 500, "Total rainfall in millimetres");
  }
  if (groups.duration && !groups.otherDuration) {
    const amount = NUMBER_WORDS.get(groups.duration) ?? Number(groups.duration);
    rainfall.durationMinutes = validateDuration(amount * (groups.unit.startsWith("h") ? 60 : 1), rainfall.pattern);
  }
  return rainfall;
}

function parseAlternative(text) {
  const inlet = text.match(ADD_INLET)?.groups;
  if (inlet) {
    if (!inlet.east || !inlet.north || !inlet.capacity) return { missing: true };
    return { value: validateAlternative({
      type: "addSyntheticInlet",
      eastM: Number(inlet.east),
      northM: Number(inlet.north),
      capacityM3s: Number(inlet.capacity),
    }) };
  }
  const block = text.match(BLOCK_GROUP)?.groups;
  const derate = text.match(DERATE_GROUP)?.groups;
  if (!block && !derate) return null;
  const group = (block ?? derate).group;
  if (!group || (derate && (!derate.percent || derate.otherPercent))) return { missing: true };
  return { value: validateAlternative({
    type: "derateSyntheticInletGroup",
    group: group.replaceAll(" ", "-"),
    blockedFraction: block ? 1 : Number(derate.percent) / 100,
  }) };
}

function clarify(rainfall, missing) {
  return {
    status: "needsClarification",
    rainfall,
    missing,
    message: [
      missing.includes("totalMm") && "Specify one rainfall total in millimetres.",
      missing.includes("durationMinutes") && "Specify one storm duration.",
      missing.includes("pattern") && "Choose a rainfall pattern (uniform, early burst, mid-event peak or late burst).",
      missing.includes("alternatives") && "Specify one to three alternatives with inlet locations and capacities, or a synthetic group and its capacity reduction.",
    ].filter(Boolean).join(" "),
  };
}

// The interpreter accepts a limited grammar and returns data without solver authority.
export function interpretPlanningCommand(text) {
  if (typeof text !== "string" || text.length > MAX_COMMAND_LENGTH) {
    return { status: "invalid", message: "Enter a planning command of up to 2,048 characters." };
  }
  const command = text.normalize("NFKC").replace(/[−–]/gu, "-").trim().replace(/\s+/gu, " ").toLowerCase().replace(/\.$/u, "");
  if (!command) return clarify({}, ["totalMm", "durationMinutes", "pattern", "alternatives"]);
  const clauses = command.split(/ and compare(?: |$)/u);
  const match = clauses[0].match(RAIN_COMMAND);
  if (!match || clauses.length > 2) return { status: "unsupported", message: UNSUPPORTED };

  try {
    const rainfall = parseRainfall(match.groups);
    const missing = ["totalMm", "durationMinutes", "pattern"].filter((name) => !Object.hasOwn(rainfall, name));
    const comparison = clauses[1];
    const alternatives = [];
    if (!comparison || ASK_FOR_ALTERNATIVES.test(comparison)) {
      missing.push("alternatives");
    } else {
      const entries = comparison.split(ALTERNATIVE_BOUNDARY);
      if (entries.length > MAX_ALTERNATIVES) throw new RangeError("Specify one to three alternatives.");
      for (const entry of entries) {
        const alternative = parseAlternative(entry);
        if (!alternative) return { status: "unsupported", message: UNSUPPORTED };
        if (alternative.missing) {
          if (!missing.includes("alternatives")) missing.push("alternatives");
        } else {
          alternatives.push(alternative.value);
        }
      }
    }
    if (missing.length) return clarify(rainfall, missing);
    const intent = validatePlanningIntent({ version: SCHEMA_VERSION, type: INTENT_TYPE, rainfall, alternatives });
    return { status: "draft", intent, defaults: [] };
  } catch (error) {
    return { status: "invalid", message: error.message };
  }
}
