import { parseGeoJsonImport } from "./geospatial-import.js";

const MAX_XML_CHARACTERS = 20_000_000;
const MAX_NODES = 250_000;
const MAX_WAYS = 10_000;
const MAX_NODE_REFERENCES = 250_000;
const MAX_TAGS_PER_ELEMENT = 256;
const MAX_FEATURES = 10_000;
const MAX_VISUAL_BUILDING_HEIGHT_M = 1_000;

/** Parse the supported numeric subset of OSM height tags without estimating. */
export function parseOsmHeightMeters(value, { allowZero = false } = {}) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const metres = /^(\d+(?:\.\d+)?|\.\d+)\s*(?:m|met(?:er|re)s?)?$/i.exec(text);
  const feetAndInches = /^(\d+(?:\.\d+)?)'\s*(\d+(?:\.\d+)?)?"?$/.exec(text);
  let result = null;
  if (metres) result = Number(metres[1]);
  else if (feetAndInches) {
    const feet = Number(feetAndInches[1]);
    const inches = feetAndInches[2] === undefined ? 0 : Number(feetAndInches[2]);
    if (inches < 12) result = feet * 0.3048 + inches * 0.0254;
  }
  if (!Number.isFinite(result) || result > MAX_VISUAL_BUILDING_HEIGHT_M || (allowZero ? result < 0 : result <= 0)) return null;
  return result;
}

function visualBuildingHeight(tags) {
  if (!Object.hasOwn(tags, "height")) return { baseHeightM: null, topHeightM: null };
  const topHeightM = parseOsmHeightMeters(tags.height);
  const minHeightTagPresent = Object.hasOwn(tags, "min_height");
  const baseHeightM = minHeightTagPresent ? parseOsmHeightMeters(tags.min_height, { allowZero: true }) : 0;
  if (topHeightM === null || baseHeightM === null || baseHeightM >= topHeightM) {
    return { baseHeightM: null, topHeightM: null };
  }
  return { baseHeightM, topHeightM };
}

function decodeXmlAttribute(value, label) {
  if (value.includes("<") || /&(?!amp;|lt;|gt;|quot;|apos;|#(?:x[\da-f]+|\d+);)/i.test(value)) {
    throw new TypeError(`${label} contains an invalid XML entity or character.`);
  }
  return value.replace(/&([^;]+);/g, (entity, name) => {
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    const numeric = /^#(x[\da-f]+|\d+)$/i.exec(name);
    if (numeric) {
      const codePoint = numeric[1][0].toLowerCase() === "x"
        ? Number.parseInt(numeric[1].slice(1), 16)
        : Number.parseInt(numeric[1], 10);
      const validXmlCharacter = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
        || (codePoint >= 0x20 && codePoint <= 0xd7ff)
        || (codePoint >= 0xe000 && codePoint <= 0xfffd)
        || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
      if (!validXmlCharacter) {
        throw new TypeError(`${label} contains an invalid XML character reference.`);
      }
      return String.fromCodePoint(codePoint);
    }
    throw new TypeError(`${label} contains an unsupported XML entity.`);
  });
}

function parseAttributes(source, label) {
  const attributes = {};
  let cursor = 0;
  const namePattern = /[A-Za-z_][\w:.-]*/y;
  while (cursor < source.length) {
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    if (cursor >= source.length) break;
    namePattern.lastIndex = cursor;
    const nameMatch = namePattern.exec(source);
    if (!nameMatch) throw new SyntaxError(`${label} has malformed XML attributes.`);
    const name = nameMatch[0];
    cursor = namePattern.lastIndex;
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    if (source[cursor] !== "=") throw new SyntaxError(`${label} attribute ${name} has no value.`);
    cursor += 1;
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    const quote = source[cursor];
    if (quote !== '"' && quote !== "'") throw new SyntaxError(`${label} attribute ${name} must be quoted.`);
    cursor += 1;
    const valueStart = cursor;
    while (cursor < source.length && source[cursor] !== quote) cursor += 1;
    if (cursor >= source.length) throw new SyntaxError(`${label} attribute ${name} is unterminated.`);
    if (Object.hasOwn(attributes, name)) throw new SyntaxError(`${label} repeats the ${name} attribute.`);
    attributes[name] = decodeXmlAttribute(source.slice(valueStart, cursor), `${label}.${name}`);
    cursor += 1;
  }
  return attributes;
}

function* xmlTokens(xml) {
  let cursor = 0;
  while (cursor < xml.length) {
    const open = xml.indexOf("<", cursor);
    if (open < 0) {
      if (xml.slice(cursor).trim()) throw new SyntaxError("OSM XML must not contain text outside elements.");
      return;
    }
    if (xml.slice(cursor, open).trim()) throw new SyntaxError("OSM XML must not contain text between elements.");
    if (xml.startsWith("<!--", open)) {
      const end = xml.indexOf("-->", open + 4);
      if (end < 0) throw new SyntaxError("OSM XML contains an unterminated comment.");
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith("<?", open)) {
      const end = xml.indexOf("?>", open + 2);
      if (end < 0) throw new SyntaxError("OSM XML contains an unterminated processing instruction.");
      cursor = end + 2;
      continue;
    }
    if (xml.startsWith("<!", open)) {
      throw new TypeError("OSM XML document type declarations and custom entities are not supported.");
    }
    let quote = null;
    let end = open + 1;
    for (; end < xml.length; end += 1) {
      const character = xml[end];
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ">") {
        break;
      }
    }
    if (end >= xml.length) throw new SyntaxError("OSM XML contains an unterminated element.");
    const raw = xml.slice(open + 1, end).trim();
    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim();
      if (!/^[A-Za-z_][\w:.-]*$/.test(name)) throw new SyntaxError("OSM XML contains an invalid closing tag.");
      yield { kind: "close", name };
    } else {
      const selfClosing = raw.endsWith("/");
      const body = selfClosing ? raw.slice(0, -1).trimEnd() : raw;
      const nameMatch = /^[A-Za-z_][\w:.-]*/.exec(body);
      if (!nameMatch) throw new SyntaxError("OSM XML contains an invalid element name.");
      const name = nameMatch[0];
      const attributes = parseAttributes(body.slice(name.length), `<${name}>`);
      yield { kind: "open", name, attributes, selfClosing };
    }
    cursor = end + 1;
  }
}

function requiredAttribute(attributes, name, label) {
  const value = attributes[name];
  if (typeof value !== "string" || !value) throw new TypeError(`${label} requires the ${name} attribute.`);
  return value;
}

function requiredId(attributes, label) {
  const id = requiredAttribute(attributes, "id", label);
  if (!/^-?\d+$/.test(id)) throw new TypeError(`${label} has an invalid OpenStreetMap ID.`);
  return id;
}

function parseCoordinate(attributes, id) {
  const latitude = Number(requiredAttribute(attributes, "lat", `OSM node ${id}`));
  const longitude = Number(requiredAttribute(attributes, "lon", `OSM node ${id}`));
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new RangeError(`OSM node ${id} has coordinates outside WGS84 bounds.`);
  }
  return { latitude, longitude };
}

function addTag(element, attributes) {
  const key = requiredAttribute(attributes, "k", `OSM ${element.kind} ${element.id} tag`);
  const value = requiredAttribute(attributes, "v", `OSM ${element.kind} ${element.id} tag`);
  if (Object.hasOwn(element.tags, key)) throw new TypeError(`OSM ${element.kind} ${element.id} repeats tag ${key}.`);
  if (Object.keys(element.tags).length >= MAX_TAGS_PER_ELEMENT) {
    throw new RangeError(`OSM ${element.kind} ${element.id} exceeds the ${MAX_TAGS_PER_ELEMENT} tag limit.`);
  }
  element.tags[key] = value;
}

function addFeature(features, osmType, id, tags, geometryType, coordinates) {
  if (features.length >= MAX_FEATURES) throw new RangeError(`OSM import exceeds the ${MAX_FEATURES} rendered feature limit.`);
  const featureClass = osmType === "way" && geometryType === "Polygon"
    ? "building-footprint"
    : osmType === "way" ? "road-or-way" : "tagged-node";
  const visualHeight = featureClass === "building-footprint"
    ? visualBuildingHeight(tags)
    : { baseHeightM: null, topHeightM: null };
  features.push({
    type: "Feature",
    id: `osm-${osmType}-${id}`,
    properties: {
      osm_type: osmType,
      osm_id: String(id),
      feature_class: featureClass,
      tags,
      visual_base_height_m: visualHeight.baseHeightM,
      visual_top_height_m: visualHeight.topHeightM,
      visual_height_source: visualHeight.topHeightM === null ? null : "OSM height/min_height tags; unverified visual geometry",
    },
    geometry: { type: geometryType, coordinates },
  });
}

/** Parse a bounded OSM XML 0.6 extract into visual-only, provenance-labeled GeoJSON. */
export function parseOsmXmlImport(xml, metadata = {}, filename = "import.osm") {
  if (typeof xml !== "string" || xml.length === 0) throw new TypeError("OSM XML file is empty.");
  if (xml.length > MAX_XML_CHARACTERS) throw new RangeError(`OSM XML exceeds the ${MAX_XML_CHARACTERS} character import limit.`);

  const nodes = new Map();
  const ways = [];
  const wayIds = new Set();
  const stack = [];
  let rootSeen = false;
  let rootClosed = false;
  let nodeCount = 0;
  let wayCount = 0;
  let referenceCount = 0;
  let relationCount = 0;
  let extractTimestamp = null;

  const finalizeElement = (element) => {
    if (element?.kind === "node") {
      if (!element.visible) return;
      if (nodes.has(element.id)) throw new TypeError(`OSM extract repeats node ID ${element.id}.`);
      nodes.set(element.id, element);
    } else if (element?.kind === "way") {
      if (!element.visible) return;
      if (wayIds.has(element.id)) throw new TypeError(`OSM extract repeats way ID ${element.id}.`);
      wayIds.add(element.id);
      ways.push(element);
    }
  };

  for (const token of xmlTokens(xml)) {
    if (token.kind === "close") {
      const frame = stack.pop();
      if (!frame || frame.name !== token.name) throw new SyntaxError(`OSM XML has mismatched closing tag ${token.name}.`);
      finalizeElement(frame.element);
      if (stack.length === 0) rootClosed = true;
      continue;
    }

    const parent = stack.at(-1);
    if (!parent) {
      if (rootSeen || token.name !== "osm" || token.selfClosing) throw new SyntaxError("Expected one non-empty OSM XML <osm> root element.");
      if (token.attributes.version !== "0.6") throw new TypeError("Only OpenStreetMap XML API version 0.6 is supported.");
      rootSeen = true;
    }

    let element = null;
    if (parent?.name === "osm" && token.name === "node") {
      nodeCount += 1;
      if (nodeCount > MAX_NODES) throw new RangeError(`OSM XML exceeds the ${MAX_NODES} node limit.`);
      const id = requiredId(token.attributes, "OSM node");
      const coordinate = parseCoordinate(token.attributes, id);
      element = { kind: "node", id, ...coordinate, visible: token.attributes.visible !== "false", tags: Object.create(null) };
    } else if (parent?.name === "osm" && token.name === "way") {
      wayCount += 1;
      if (wayCount > MAX_WAYS) throw new RangeError(`OSM XML exceeds the ${MAX_WAYS} way limit.`);
      element = { kind: "way", id: requiredId(token.attributes, "id", "OSM way"), visible: token.attributes.visible !== "false", refs: [], tags: Object.create(null) };
    } else if (parent?.name === "osm" && token.name === "relation") {
      relationCount += 1;
    } else if (parent?.name === "osm" && token.name === "meta") {
      extractTimestamp = token.attributes.osm_base || token.attributes.timestamp || extractTimestamp;
    } else if (parent?.element?.kind === "node" && token.name === "tag") {
      addTag(parent.element, token.attributes);
    } else if (parent?.element?.kind === "way" && token.name === "tag") {
      addTag(parent.element, token.attributes);
    } else if (parent?.element?.kind === "way" && token.name === "nd") {
      referenceCount += 1;
      if (referenceCount > MAX_NODE_REFERENCES) throw new RangeError(`OSM XML exceeds the ${MAX_NODE_REFERENCES} node-reference limit.`);
      parent.element.refs.push(requiredAttribute(token.attributes, "ref", `OSM way ${parent.element.id} node reference`));
    }

    const frame = { name: token.name, element };
    if (token.selfClosing) finalizeElement(element);
    else stack.push(frame);
  }
  if (!rootSeen || !rootClosed || stack.length !== 0) throw new SyntaxError("OSM XML document is incomplete.");

  const features = [];
  for (const node of nodes.values()) {
    if (Object.keys(node.tags).length) {
      addFeature(features, "node", node.id, node.tags, "Point", [node.longitude, node.latitude]);
    }
  }

  let missingNodeReferences = 0;
  let skippedUnclosedBuildings = 0;
  let skippedShortWays = 0;
  for (const way of ways) {
    const isBuilding = (way.tags.building && way.tags.building !== "no") || way.tags["building:part"];
    const isRoad = Boolean(way.tags.highway);
    if (!isBuilding && !isRoad) continue;
    const positions = way.refs.map((ref) => {
      const node = nodes.get(ref);
      return node ? [node.longitude, node.latitude] : null;
    });
    if (positions.some((position) => position === null)) {
      missingNodeReferences += 1;
      continue;
    }
    if (isBuilding) {
      if (positions.length < 4 || way.refs[0] !== way.refs.at(-1)) {
        skippedUnclosedBuildings += 1;
        continue;
      }
      addFeature(features, "way", way.id, way.tags, "Polygon", [positions]);
    } else if (positions.length >= 2) {
      addFeature(features, "way", way.id, way.tags, "LineString", positions);
    } else {
      skippedShortWays += 1;
    }
  }

  if (!features.length) throw new TypeError("OSM extract contains no tagged nodes, road ways, or closed building ways to display.");
  const buildingFeatures = features.filter((feature) => feature.properties.feature_class === "building-footprint");
  const heightTaggedBuildings = buildingFeatures.filter((feature) => feature.properties.visual_top_height_m !== null).length;
  const unsupportedHeightTags = buildingFeatures.filter((feature) => (
    (feature.properties.tags.height !== undefined || feature.properties.tags.min_height !== undefined)
    && feature.properties.visual_top_height_m === null
  )).length;
  const buildingFootprintsWithoutHeight = buildingFeatures.length - heightTaggedBuildings - unsupportedHeightTags;
  const sourceDate = extractTimestamp ? new Date(extractTimestamp).toISOString().slice(0, 10) : null;
  const collection = { type: "FeatureCollection", features };
  const parsed = parseGeoJsonImport(JSON.stringify(collection), {
    ...metadata,
    sourceName: metadata.sourceName || "OpenStreetMap",
    license: metadata.license || "Open Database License 1.0 (ODbL)",
    attribution: metadata.attribution || "© OpenStreetMap contributors",
    sourceDate: metadata.sourceDate || sourceDate,
    contentClass: "openstreetmap-vector",
    extractionMethod: "osm-extract",
    processingMethod: "osm-xml-0.6-parser",
    processingNote: "OSM XML 0.6 nodes and supported ways converted; relation geometry not reconstructed.",
    dataFormat: "OpenStreetMap XML 0.6",
  }, filename);
  return Object.freeze({
    ...parsed,
    conversionSummary: Object.freeze({
      inputNodes: nodeCount,
      inputWays: wayCount,
      ignoredRelations: relationCount,
      renderedFeatures: features.length,
      waysSkippedForMissingNodeReferences: missingNodeReferences,
      unclosedBuildingsSkipped: skippedUnclosedBuildings,
      shortWaysSkipped: skippedShortWays,
      heightTaggedBuildings,
      unsupportedHeightTags,
      buildingFootprintsWithoutHeight,
      warnings: Object.freeze([
        ...(relationCount ? [`${relationCount} relations were not converted; relation-based multipolygon geometry is unsupported.`] : []),
        ...(missingNodeReferences ? [`${missingNodeReferences} selected ways were skipped because one or more referenced nodes were absent.`] : []),
        ...(skippedUnclosedBuildings ? [`${skippedUnclosedBuildings} building ways were skipped because their footprint rings were not closed.`] : []),
        ...(skippedShortWays ? [`${skippedShortWays} road ways were skipped because fewer than two node references were present.`] : []),
        ...(unsupportedHeightTags ? [`${unsupportedHeightTags} building height tag(s) could not be represented; unsupported values remain unextruded.`] : []),
      ]),
    }),
  });
}

export const OSM_IMPORT_LIMITS = Object.freeze({
  maxCharacters: MAX_XML_CHARACTERS,
  maxNodes: MAX_NODES,
  maxWays: MAX_WAYS,
  maxNodeReferences: MAX_NODE_REFERENCES,
  maxTagsPerElement: MAX_TAGS_PER_ELEMENT,
  maxFeatures: MAX_FEATURES,
  maxVisualBuildingHeightM: MAX_VISUAL_BUILDING_HEIGHT_M,
});
