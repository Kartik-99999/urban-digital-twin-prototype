import { parseGeoJsonImport } from "./geospatial-import.js";
import { hasOsmAreaTags, hasOsmLinearTags } from "./osm-area.js";

const MAX_XML_CHARACTERS = 20_000_000;
const MAX_NODES = 250_000;
const MAX_WAYS = 10_000;
const MAX_RELATIONS = 10_000;
const MAX_NODE_REFERENCES = 250_000;
const MAX_RELATION_MEMBERS = 50_000;
const MAX_RELATION_TOPOLOGY_CHECKS = 1_000_000;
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

function hasBuildingTag(tags) {
  return (tags.building && tags.building !== "no")
    || (tags["building:part"] && tags["building:part"] !== "no");
}

function addFeature(features, osmType, id, tags, geometryType, coordinates, variant = null) {
  if (features.length >= MAX_FEATURES) throw new RangeError(`OSM import exceeds the ${MAX_FEATURES} rendered feature limit.`);
  const featureClass = hasBuildingTag(tags) && ["Polygon", "MultiPolygon"].includes(geometryType)
    ? "building-footprint"
    : osmType === "node" ? "tagged-node"
      : geometryType === "LineString" ? "road-or-way" : "area";
  const visualHeight = featureClass === "building-footprint"
    ? visualBuildingHeight(tags)
    : { baseHeightM: null, topHeightM: null };
  features.push({
    type: "Feature",
    id: `osm-${osmType}-${id}${variant ? `-${variant}` : ""}`,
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

function assembleRoleRings(segments) {
  const closedRings = [];
  const openSegments = [];
  const adjacency = new Map();
  for (const segment of segments) {
    if (segment.length < 2) return null;
    if (segment[0] === segment.at(-1)) {
      if (segment.length < 4) return null;
      closedRings.push([...segment]);
      continue;
    }
    const index = openSegments.push([...segment]) - 1;
    for (const endpoint of [segment[0], segment.at(-1)]) {
      if (!adjacency.has(endpoint)) adjacency.set(endpoint, []);
      adjacency.get(endpoint).push(index);
    }
  }
  if ([...adjacency.values()].some((incident) => incident.length !== 2)) return null;

  const used = new Uint8Array(openSegments.length);
  const rings = [...closedRings];
  for (let startIndex = 0; startIndex < openSegments.length; startIndex += 1) {
    if (used[startIndex]) continue;
    const chain = [...openSegments[startIndex]];
    used[startIndex] = 1;
    const start = chain[0];
    let tail = chain.at(-1);
    let steps = 0;
    while (tail !== start) {
      if (++steps > openSegments.length) return null;
      const candidates = adjacency.get(tail)?.filter((index) => !used[index]) || [];
      if (candidates.length !== 1) return null;
      const nextIndex = candidates[0];
      const next = openSegments[nextIndex];
      if (next[0] === tail) {
        for (let index = 1; index < next.length; index += 1) chain.push(next[index]);
      } else if (next.at(-1) === tail) {
        for (let index = next.length - 2; index >= 0; index -= 1) chain.push(next[index]);
      } else return null;
      used[nextIndex] = 1;
      tail = chain.at(-1);
    }
    if (chain.length < 4) return null;
    rings.push(chain);
  }
  return rings;
}

function signedRingArea(ring) {
  let twiceArea = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    twiceArea += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1];
  }
  return twiceArea / 2;
}

function orientRing(ring, counterClockwise) {
  const area = signedRingArea(ring);
  if (!Number.isFinite(area) || Math.abs(area) < 1e-15) return null;
  return (area > 0) === counterClockwise ? ring : [...ring].reverse();
}

function boundsForRing(ring) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [longitude, latitude] of ring) {
    bounds[0] = Math.min(bounds[0], longitude);
    bounds[1] = Math.min(bounds[1], latitude);
    bounds[2] = Math.max(bounds[2], longitude);
    bounds[3] = Math.max(bounds[3], latitude);
  }
  if (bounds[2] - bounds[0] > 180) return null;
  return bounds;
}

function pointInRing(point, ring, budget) {
  const [x, y] = point;
  let inside = false;
  for (let index = 0, previous = ring.length - 2; index < ring.length - 1; previous = index, index += 1) {
    if (budget.topologyChecks >= MAX_RELATION_TOPOLOGY_CHECKS) return "limit";
    budget.topologyChecks += 1;
    const [x1, y1] = ring[previous];
    const [x2, y2] = ring[index];
    const cross = (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1);
    if (Math.abs(cross) < 1e-12 && x >= Math.min(x1, x2) - 1e-12 && x <= Math.max(x1, x2) + 1e-12
      && y >= Math.min(y1, y2) - 1e-12 && y <= Math.max(y1, y2) + 1e-12) return "boundary";
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside ? "inside" : "outside";
}

function orientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointOnSegment(point, a, b) {
  return Math.abs(orientation(a, b, point)) < 1e-12
    && point[0] >= Math.min(a[0], b[0]) - 1e-12 && point[0] <= Math.max(a[0], b[0]) + 1e-12
    && point[1] >= Math.min(a[1], b[1]) - 1e-12 && point[1] <= Math.max(a[1], b[1]) + 1e-12;
}

function segmentsIntersect(a, b, c, d) {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if ((abC > 1e-12 && abD < -1e-12 || abC < -1e-12 && abD > 1e-12)
      && (cdA > 1e-12 && cdB < -1e-12 || cdA < -1e-12 && cdB > 1e-12)) return true;
  return pointOnSegment(c, a, b) || pointOnSegment(d, a, b)
    || pointOnSegment(a, c, d) || pointOnSegment(b, c, d);
}

function classifyInnerRing(inner, outer, budget) {
  for (const point of inner.slice(0, -1)) {
    const result = pointInRing(point, outer, budget);
    if (result !== "inside") return result;
  }
  for (let innerIndex = 0; innerIndex < inner.length - 1; innerIndex += 1) {
    const a = inner[innerIndex];
    const b = inner[innerIndex + 1];
    for (let outerIndex = 0; outerIndex < outer.length - 1; outerIndex += 1) {
      if (budget.topologyChecks >= MAX_RELATION_TOPOLOGY_CHECKS) return "limit";
      budget.topologyChecks += 1;
      const c = outer[outerIndex];
      const d = outer[outerIndex + 1];
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])
          || Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
      if (segmentsIntersect(a, b, c, d)) return "boundary";
    }
  }
  return "inside";
}

function reconstructAreaMultipolygon(relation, waysById, nodes, budget) {
  if (relation.tags.type !== "multipolygon") return { reason: "not-multipolygon" };
  if (!hasOsmAreaTags(relation.tags)) return { reason: "not-area" };

  const segments = { outer: [], inner: [] };
  for (const member of relation.members) {
    if (member.type !== "way" || !Object.hasOwn(segments, member.role)) return { reason: "unsupported-members" };
    const way = waysById.get(member.ref);
    if (!way) return { reason: "missing-member-way" };
    if (way.refs.some((reference) => !nodes.has(reference))) return { reason: "missing-member-node" };
    if (way.refs.length < 2) return { reason: "invalid-ring" };
    segments[member.role].push(way.refs);
  }

  const outerNodeRings = assembleRoleRings(segments.outer);
  const innerNodeRings = segments.inner.length ? assembleRoleRings(segments.inner) : [];
  if (!outerNodeRings?.length || !innerNodeRings) return { reason: "invalid-ring" };
  const toCoordinates = (nodeRing) => nodeRing.map((reference) => {
    const node = nodes.get(reference);
    return [node.longitude, node.latitude];
  });
  const outerRings = outerNodeRings.map((ring) => orientRing(toCoordinates(ring), true));
  const innerRings = innerNodeRings.map((ring) => orientRing(toCoordinates(ring), false));
  if (outerRings.some((ring) => !ring) || innerRings.some((ring) => !ring)) return { reason: "invalid-ring" };
  const outerBounds = outerRings.map(boundsForRing);
  const innerBounds = innerRings.map(boundsForRing);
  if ([...outerBounds, ...innerBounds].some((bounds) => !bounds)) return { reason: "antimeridian-ring" };
  const polygons = outerRings.map((outer) => [outer]);
  for (let innerIndex = 0; innerIndex < innerRings.length; innerIndex += 1) {
    const inner = innerRings[innerIndex];
    const bounds = innerBounds[innerIndex];
    const containing = [];
    for (let outerIndex = 0; outerIndex < outerRings.length; outerIndex += 1) {
      if (budget.topologyChecks >= MAX_RELATION_TOPOLOGY_CHECKS) return { reason: "topology-check-limit" };
      budget.topologyChecks += 1;
      const candidateBounds = outerBounds[outerIndex];
      if (bounds[0] < candidateBounds[0] || bounds[1] < candidateBounds[1]
          || bounds[2] > candidateBounds[2] || bounds[3] > candidateBounds[3]) continue;
      const result = classifyInnerRing(inner, outerRings[outerIndex], budget);
      if (result === "limit") return { reason: "topology-check-limit" };
      if (result === "inside") containing.push(outerIndex);
    }
    if (containing.length !== 1) return { reason: "unassigned-inner-ring" };
    polygons[containing[0]].push(inner);
  }
  return { geometryType: "MultiPolygon", coordinates: polygons };
}

/** Parse a bounded OSM XML 0.6 extract into visual-only, provenance-labeled GeoJSON. */
export function parseOsmXmlImport(xml, metadata = {}, filename = "import.osm") {
  if (typeof xml !== "string" || xml.length === 0) throw new TypeError("OSM XML file is empty.");
  if (xml.length > MAX_XML_CHARACTERS) throw new RangeError(`OSM XML exceeds the ${MAX_XML_CHARACTERS} character import limit.`);

  const nodes = new Map();
  const ways = [];
  const relations = [];
  const wayIds = new Set();
  const relationIds = new Set();
  const stack = [];
  let rootSeen = false;
  let rootClosed = false;
  let nodeCount = 0;
  let wayCount = 0;
  let referenceCount = 0;
  let relationMemberCount = 0;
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
    } else if (element?.kind === "relation") {
      if (!element.visible) return;
      if (relationIds.has(element.id)) throw new TypeError(`OSM extract repeats relation ID ${element.id}.`);
      relationIds.add(element.id);
      relations.push(element);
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
      if (relationCount > MAX_RELATIONS) throw new RangeError(`OSM XML exceeds the ${MAX_RELATIONS} relation limit.`);
      element = {
        kind: "relation",
        id: requiredId(token.attributes, "OSM relation"),
        visible: token.attributes.visible !== "false",
        members: [],
        tags: Object.create(null),
      };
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
    } else if (parent?.element?.kind === "relation" && token.name === "tag") {
      addTag(parent.element, token.attributes);
    } else if (parent?.element?.kind === "relation" && token.name === "member") {
      relationMemberCount += 1;
      if (relationMemberCount > MAX_RELATION_MEMBERS) {
        throw new RangeError(`OSM XML exceeds the ${MAX_RELATION_MEMBERS} relation-member limit.`);
      }
      parent.element.members.push({
        type: requiredAttribute(token.attributes, "type", `OSM relation ${parent.element.id} member`),
        ref: requiredAttribute(token.attributes, "ref", `OSM relation ${parent.element.id} member`),
        role: token.attributes.role || "",
      });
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

  const waysById = new Map(ways.map((way) => [way.id, way]));
  let missingNodeReferences = 0;
  let skippedUnclosedBuildings = 0;
  let skippedOpenAreaWays = 0;
  let skippedShortWays = 0;
  const areaMultipolygonMemberWays = new Set();
  for (const relation of relations) {
    if (relation.tags.type !== "multipolygon" || !hasOsmAreaTags(relation.tags)) continue;
    for (const member of relation.members) {
      if (member.type === "way") areaMultipolygonMemberWays.add(member.ref);
    }
  }
  for (const way of ways) {
    const isBuilding = hasBuildingTag(way.tags);
    const isAreaMember = areaMultipolygonMemberWays.has(way.id);
    const isLinear = hasOsmLinearTags(way.tags);
    const hasAreaTags = hasOsmAreaTags(way.tags);
    if (!isBuilding && !hasAreaTags && !isLinear) continue;
    const positions = way.refs.map((ref) => {
      const node = nodes.get(ref);
      return node ? [node.longitude, node.latitude] : null;
    });
    if (positions.some((position) => position === null)) {
      missingNodeReferences += 1;
      continue;
    }
    const isClosed = positions.length >= 4 && way.refs[0] === way.refs.at(-1);
    const isArea = isClosed && hasAreaTags && !isAreaMember;
    if (hasAreaTags && !isClosed && !isAreaMember) {
      if (isBuilding) skippedUnclosedBuildings += 1;
      else skippedOpenAreaWays += 1;
    }
    if (isArea) {
      addFeature(features, "way", way.id, way.tags, "Polygon", [positions]);
    }
    if (isLinear && positions.length >= 2) {
      addFeature(features, "way", way.id, way.tags, "LineString", positions, isArea ? "line" : null);
    } else if (isLinear) {
      skippedShortWays += 1;
    }
  }

  const topologyBudget = { topologyChecks: 0 };
  const relationSkipReasons = Object.create(null);
  let eligibleMultipolygonRelations = 0;
  let multipolygonRelationsRendered = 0;
  let multipolygonRelationsSkipped = 0;
  for (const relation of relations) {
    if (relation.tags.type !== "multipolygon" || !hasOsmAreaTags(relation.tags)) continue;
    eligibleMultipolygonRelations += 1;
    const reconstructed = reconstructAreaMultipolygon(relation, waysById, nodes, topologyBudget);
    if (reconstructed.geometryType) {
      addFeature(features, "relation", relation.id, relation.tags, reconstructed.geometryType, reconstructed.coordinates);
      multipolygonRelationsRendered += 1;
    } else {
      multipolygonRelationsSkipped += 1;
      relationSkipReasons[reconstructed.reason] = (relationSkipReasons[reconstructed.reason] || 0) + 1;
    }
  }

  if (!features.length) throw new TypeError("OSM extract contains no tagged nodes, supported linear ways, or closed area ways to display.");
  const buildingFeatures = features.filter((feature) => feature.properties.feature_class === "building-footprint");
  const heightTaggedBuildings = buildingFeatures.filter((feature) => feature.properties.visual_top_height_m !== null).length;
  const unsupportedHeightTags = buildingFeatures.filter((feature) => (
    (feature.properties.tags.height !== undefined || feature.properties.tags.min_height !== undefined)
    && feature.properties.visual_top_height_m === null
  )).length;
  const buildingFootprintsWithoutHeight = buildingFeatures.length - heightTaggedBuildings - unsupportedHeightTags;
  const ignoredRelations = relations.length - multipolygonRelationsRendered;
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
    processingNote: "OSM XML 0.6 tagged nodes, supported linear ways, closed area ways, and reconstructable multipolygon areas converted. Other relations and incomplete area geometry are skipped with warnings.",
    dataFormat: "OpenStreetMap XML 0.6",
  }, filename);
  return Object.freeze({
    ...parsed,
    conversionSummary: Object.freeze({
      inputNodes: nodeCount,
      inputWays: wayCount,
      inputRelations: relationCount,
      visibleRelations: relations.length,
      ignoredRelations,
      renderedFeatures: features.length,
      eligibleMultipolygonRelations,
      multipolygonRelationsRendered,
      multipolygonRelationsSkipped,
      multipolygonRelationSkipReasons: Object.freeze({ ...relationSkipReasons }),
      relationTopologyChecks: topologyBudget.topologyChecks,
      waysSkippedForMissingNodeReferences: missingNodeReferences,
      unclosedBuildingsSkipped: skippedUnclosedBuildings,
      shortWaysSkipped: skippedShortWays,
      heightTaggedBuildings,
      unsupportedHeightTags,
      buildingFootprintsWithoutHeight,
      warnings: Object.freeze([
        ...(ignoredRelations ? [`${ignoredRelations} relation(s) were not imported. Only complete multipolygon areas with outer/inner way roles are converted.`] : []),
        ...(relationSkipReasons["missing-member-way"] ? [`${relationSkipReasons["missing-member-way"]} multipolygon area relation(s) were skipped because a member way was absent from the extract.`] : []),
        ...(relationSkipReasons["missing-member-node"] ? [`${relationSkipReasons["missing-member-node"]} multipolygon area relation(s) were skipped because a member way referenced a missing node.`] : []),
        ...(relationSkipReasons["unsupported-members"] ? [`${relationSkipReasons["unsupported-members"]} multipolygon area relation(s) were skipped because they contained non-way members or unsupported roles.`] : []),
        ...(relationSkipReasons["invalid-ring"] ? [`${relationSkipReasons["invalid-ring"]} multipolygon area relation(s) were skipped because member ways did not form non-zero-area closed rings.`] : []),
        ...(relationSkipReasons["antimeridian-ring"] ? [`${relationSkipReasons["antimeridian-ring"]} multipolygon area relation(s) crossing the antimeridian were skipped by this local-coordinate subset.`] : []),
        ...(relationSkipReasons["unassigned-inner-ring"] ? [`${relationSkipReasons["unassigned-inner-ring"]} multipolygon area relation(s) had inner rings that could not be assigned to exactly one outer ring.`] : []),
        ...(relationSkipReasons["topology-check-limit"] ? [`${relationSkipReasons["topology-check-limit"]} multipolygon area relation(s) exceeded the bounded topology-check limit and were skipped.`] : []),
        ...(missingNodeReferences ? [`${missingNodeReferences} selected ways were skipped because one or more referenced nodes were absent.`] : []),
        ...(skippedUnclosedBuildings ? [`${skippedUnclosedBuildings} building ways were skipped because their footprint rings were not closed.`] : []),
        ...(skippedOpenAreaWays ? [`${skippedOpenAreaWays} tagged area way(s) were open and not part of a supported multipolygon; they were skipped.`] : []),
        ...(skippedShortWays ? [`${skippedShortWays} supported linear ways were skipped because fewer than two node references were present.`] : []),
        ...(unsupportedHeightTags ? [`${unsupportedHeightTags} building height tag(s) could not be represented; unsupported values remain unextruded.`] : []),
      ]),
    }),
  });
}

export const OSM_IMPORT_LIMITS = Object.freeze({
  maxCharacters: MAX_XML_CHARACTERS,
  maxNodes: MAX_NODES,
  maxWays: MAX_WAYS,
  maxRelations: MAX_RELATIONS,
  maxNodeReferences: MAX_NODE_REFERENCES,
  maxRelationMembers: MAX_RELATION_MEMBERS,
  maxRelationTopologyChecks: MAX_RELATION_TOPOLOGY_CHECKS,
  maxTagsPerElement: MAX_TAGS_PER_ELEMENT,
  maxFeatures: MAX_FEATURES,
  maxVisualBuildingHeightM: MAX_VISUAL_BUILDING_HEIGHT_M,
});
