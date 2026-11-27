import { parseGeoJsonImport } from "./geospatial-import.js";

const KML_NAMESPACE = "http://www.opengis.net/kml/2.2";
const GX_NAMESPACE = "http://www.google.com/kml/ext/2.2";
const MAX_XML_CHARACTERS = 20_000_000;
const MAX_XML_ELEMENTS = 300_000;
const MAX_XML_DEPTH = 64;
const MAX_PLACEMARKS = 10_000;
const MAX_FEATURES = 10_000;
const MAX_POSITIONS = 250_000;
const MAX_EXTENDED_DATA_ITEMS = 256;

export const KML_IMPORT_LIMITS = Object.freeze({
  maxCharacters: MAX_XML_CHARACTERS,
  maxElements: MAX_XML_ELEMENTS,
  maxDepth: MAX_XML_DEPTH,
  maxPlacemarks: MAX_PLACEMARKS,
  maxFeatures: MAX_FEATURES,
  maxPositions: MAX_POSITIONS,
});

function decodeXmlEntities(value, label) {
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
    if (!numeric) throw new TypeError(`${label} contains an unsupported XML entity.`);
    const codePoint = numeric[1][0].toLowerCase() === "x"
      ? Number.parseInt(numeric[1].slice(1), 16)
      : Number.parseInt(numeric[1], 10);
    const validXmlCharacter = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
      || (codePoint >= 0x20 && codePoint <= 0xd7ff)
      || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    if (!validXmlCharacter) throw new TypeError(`${label} contains an invalid XML character reference.`);
    return String.fromCodePoint(codePoint);
  });
}

function parseAttributes(source, elementName) {
  const attributes = Object.create(null);
  const namePattern = /[A-Za-z_][\w:.-]*/y;
  let cursor = 0;
  while (cursor < source.length) {
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    if (cursor === source.length) break;
    namePattern.lastIndex = cursor;
    const match = namePattern.exec(source);
    if (!match) throw new SyntaxError(`<${elementName}> has malformed XML attributes.`);
    const name = match[0];
    cursor = namePattern.lastIndex;
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    if (source[cursor] !== "=") throw new SyntaxError(`<${elementName}> attribute ${name} has no value.`);
    cursor += 1;
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    const quote = source[cursor];
    if (quote !== '"' && quote !== "'") throw new SyntaxError(`<${elementName}> attribute ${name} must be quoted.`);
    cursor += 1;
    const start = cursor;
    while (cursor < source.length && source[cursor] !== quote) cursor += 1;
    if (cursor >= source.length) throw new SyntaxError(`<${elementName}> attribute ${name} is unterminated.`);
    if (Object.hasOwn(attributes, name)) throw new SyntaxError(`<${elementName}> repeats the ${name} attribute.`);
    attributes[name] = decodeXmlEntities(source.slice(start, cursor), `${elementName}.${name}`);
    cursor += 1;
  }
  return attributes;
}

function readTag(xml, open) {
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
  if (end >= xml.length) throw new SyntaxError("KML contains an unterminated XML element.");
  const raw = xml.slice(open + 1, end).trim();
  if (raw.startsWith("/")) {
    const name = raw.slice(1).trim();
    if (!/^[A-Za-z_][\w:.-]*$/.test(name)) throw new SyntaxError("KML contains an invalid closing tag.");
    return { token: { kind: "close", name }, next: end + 1 };
  }
  const selfClosing = raw.endsWith("/");
  const body = selfClosing ? raw.slice(0, -1).trimEnd() : raw;
  const match = /^[A-Za-z_][\w:.-]*/.exec(body);
  if (!match) throw new SyntaxError("KML contains an invalid element name.");
  const name = match[0];
  return {
    token: { kind: "open", name, attributes: parseAttributes(body.slice(name.length), name), selfClosing },
    next: end + 1,
  };
}

function parseXmlTree(xml) {
  const stack = [];
  let root = null;
  let elementCount = 0;
  const xmlNamespace = Object.assign(Object.create(null), { xml: "http://www.w3.org/XML/1998/namespace" });
  let cursor = xml.charCodeAt(0) === 0xfeff ? 1 : 0;

  function appendText(text, label, decode = true) {
    if (!stack.length) {
      if (text.trim()) throw new SyntaxError("KML must not contain text outside its root element.");
      return;
    }
    const value = decode ? decodeXmlEntities(text, label) : text;
    stack.at(-1).content.push({ kind: "text", value });
  }

  while (cursor < xml.length) {
    const open = xml.indexOf("<", cursor);
    if (open < 0) {
      appendText(xml.slice(cursor), "KML text");
      cursor = xml.length;
      break;
    }
    if (open > cursor) appendText(xml.slice(cursor, open), "KML text");
    if (xml.startsWith("<!--", open)) {
      const end = xml.indexOf("-->", open + 4);
      if (end < 0) throw new SyntaxError("KML contains an unterminated XML comment.");
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith("<?", open)) {
      const end = xml.indexOf("?>", open + 2);
      if (end < 0) throw new SyntaxError("KML contains an unterminated processing instruction.");
      cursor = end + 2;
      continue;
    }
    if (xml.startsWith("<![CDATA[", open)) {
      const end = xml.indexOf("]]>", open + 9);
      if (end < 0) throw new SyntaxError("KML contains an unterminated CDATA section.");
      appendText(xml.slice(open + 9, end), "KML CDATA", false);
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith("<!", open)) {
      throw new TypeError("KML document type declarations and custom entities are not supported.");
    }

    const { token, next } = readTag(xml, open);
    cursor = next;
    if (token.kind === "close") {
      const node = stack.pop();
      if (!node || node.qname !== token.name) throw new SyntaxError(`KML has mismatched closing tag ${token.name}.`);
      continue;
    }
    if (++elementCount > MAX_XML_ELEMENTS) throw new RangeError(`KML exceeds the ${MAX_XML_ELEMENTS} element limit.`);
    const depth = stack.length + 1;
    if (depth > MAX_XML_DEPTH) throw new RangeError(`KML exceeds the ${MAX_XML_DEPTH} XML nesting limit.`);
    if (!stack.length && root) throw new SyntaxError("KML must contain one root element.");

    const parentNamespaces = stack.at(-1)?.namespaces || xmlNamespace;
    const namespaces = Object.assign(Object.create(null), parentNamespaces);
    for (const [key, value] of Object.entries(token.attributes)) {
      if (key === "xmlns") namespaces[""] = value;
      else if (key.startsWith("xmlns:")) namespaces[key.slice(6)] = value;
    }
    for (const key of Object.keys(token.attributes)) {
      const separatorIndex = key.indexOf(":");
      if (separatorIndex > 0 && !key.startsWith("xmlns:") && !Object.hasOwn(namespaces, key.slice(0, separatorIndex))) {
        throw new SyntaxError(`KML uses undeclared namespace prefix ${key.slice(0, separatorIndex)} in an attribute.`);
      }
    }
    const separator = token.name.indexOf(":");
    const prefix = separator < 0 ? "" : token.name.slice(0, separator);
    const name = separator < 0 ? token.name : token.name.slice(separator + 1);
    if (prefix && !Object.hasOwn(namespaces, prefix)) throw new SyntaxError(`KML uses undeclared namespace prefix ${prefix}.`);
    const node = {
      qname: token.name,
      name,
      namespaceURI: namespaces[prefix] || "",
      attributes: token.attributes,
      namespaces,
      children: [],
      content: [],
    };
    const parent = stack.at(-1);
    if (parent) {
      parent.children.push(node);
      parent.content.push({ kind: "element", node });
    } else {
      root = node;
    }
    if (!token.selfClosing) stack.push(node);
  }
  if (stack.length) throw new SyntaxError(`KML element ${stack.at(-1).qname} is not closed.`);
  if (!root) throw new TypeError("KML file is empty.");
  return { root, elementCount };
}

function kmlChildren(node, name) {
  return node.children.filter((child) => child.name === name && child.namespaceURI === KML_NAMESPACE);
}

function kmlChild(node, name) {
  return kmlChildren(node, name)[0] || null;
}

function textContent(node) {
  if (!node) return "";
  return node.content.map((item) => item.kind === "text" ? item.value : textContent(item.node)).join("").trim();
}

function descendants(node, predicate, output = []) {
  for (const child of node.children) {
    if (predicate(child)) output.push(child);
    descendants(child, predicate, output);
  }
  return output;
}

function validateNamespace(root) {
  if (root.name !== "kml" || root.namespaceURI !== KML_NAMESPACE) {
    throw new TypeError(`Expected an OGC KML 2.2 root using ${KML_NAMESPACE}.`);
  }
}

function altitudeMode(node, fallback) {
  const candidate = node.children.find((child) => child.name === "altitudeMode" &&
    (child.namespaceURI === KML_NAMESPACE || child.namespaceURI === GX_NAMESPACE));
  const value = candidate ? textContent(candidate) : fallback;
  const supported = new Set(["clampToGround", "relativeToGround", "absolute", "clampToSeaFloor", "relativeToSeaFloor"]);
  if (!supported.has(value)) throw new TypeError(`KML altitude mode ${value || "(empty)"} is unsupported.`);
  return value;
}

function parseCoordinateTuples(coordinatesNode, label, budget) {
  const text = textContent(coordinatesNode);
  if (!text) throw new TypeError(`${label} has no coordinate tuples.`);
  const tuples = text.split(/\s+/).map((entry, index) => {
    const fields = entry.split(",");
    if (fields.length < 2 || fields.length > 3 || fields.some((field) => field.trim() === "")) {
      throw new TypeError(`${label} coordinate ${index + 1} must be longitude,latitude[,altitude].`);
    }
    if (fields.some((field) => !/^[+-]?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?$/i.test(field.trim()))) {
      throw new TypeError(`${label} coordinate ${index + 1} contains a malformed numeric value.`);
    }
    const values = fields.map(Number);
    if (!values.every(Number.isFinite)) throw new TypeError(`${label} coordinate ${index + 1} contains a non-finite number.`);
    const [longitude, latitude] = values;
    if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
      throw new RangeError(`${label} coordinate ${index + 1} is outside WGS84 longitude/latitude bounds.`);
    }
    if (++budget.positions > MAX_POSITIONS) throw new RangeError(`KML exceeds the ${MAX_POSITIONS} position limit.`);
    return values;
  });
  return tuples;
}

function applyAltitudeMode(positions, mode) {
  return mode === "clampToGround" || mode === "clampToSeaFloor"
    ? positions.map((position) => position.slice(0, 2))
    : positions;
}

function parseRing(boundary, label, budget, mode) {
  const ringNode = descendants(boundary, (node) => node.name === "LinearRing" && node.namespaceURI === KML_NAMESPACE)[0];
  const coordinates = ringNode && kmlChild(ringNode, "coordinates");
  if (!coordinates) throw new TypeError(`${label} must contain a KML LinearRing coordinates element.`);
  const positions = applyAltitudeMode(parseCoordinateTuples(coordinates, label, budget), mode);
  if (positions.length < 4) throw new TypeError(`${label} must contain at least four positions.`);
  const first = positions[0];
  const last = positions.at(-1);
  if (first.length !== last.length || first.some((value, index) => value !== last[index])) {
    throw new TypeError(`${label} must be closed.`);
  }
  return positions;
}

function geometryFromNode(node, inheritedAltitudeMode, budget) {
  const mode = altitudeMode(node, inheritedAltitudeMode);
  if (node.name === "MultiGeometry") {
    return node.children.filter((child) => child.namespaceURI === KML_NAMESPACE &&
      ["Point", "LineString", "Polygon", "MultiGeometry"].includes(child.name))
      .flatMap((child) => geometryFromNode(child, mode, budget));
  }
  if (node.name === "Point") {
    const coordinates = kmlChild(node, "coordinates");
    if (!coordinates) throw new TypeError("KML Point must contain a coordinates element.");
    const positions = parseCoordinateTuples(coordinates, "KML Point", budget);
    if (positions.length !== 1) throw new TypeError("KML Point must contain exactly one coordinate tuple.");
    return [{ type: "Point", coordinates: applyAltitudeMode(positions, mode)[0], altitudeMode: mode }];
  }
  if (node.name === "LineString") {
    const coordinates = kmlChild(node, "coordinates");
    if (!coordinates) throw new TypeError("KML LineString must contain a coordinates element.");
    const positions = parseCoordinateTuples(coordinates, "KML LineString", budget);
    if (positions.length < 2) throw new TypeError("KML LineString must contain at least two positions.");
    return [{ type: "LineString", coordinates: applyAltitudeMode(positions, mode), altitudeMode: mode }];
  }
  if (node.name === "Polygon") {
    const outer = kmlChild(node, "outerBoundaryIs");
    if (!outer) throw new TypeError("KML Polygon requires an outerBoundaryIs ring.");
    const rings = [parseRing(outer, "KML Polygon outer boundary", budget, mode)];
    for (const inner of kmlChildren(node, "innerBoundaryIs")) {
      rings.push(parseRing(inner, "KML Polygon inner boundary", budget, mode));
    }
    return [{ type: "Polygon", coordinates: rings, altitudeMode: mode }];
  }
  return [];
}

function extendedData(placemark) {
  const data = Object.create(null);
  const containers = kmlChildren(placemark, "ExtendedData");
  let itemCount = 0;
  for (const container of containers) {
    const entries = descendants(container, (node) => node.namespaceURI === KML_NAMESPACE &&
      (node.name === "Data" || node.name === "SimpleData"));
    for (const entry of entries) {
      if (++itemCount > MAX_EXTENDED_DATA_ITEMS) throw new RangeError(`KML Placemark exceeds the ${MAX_EXTENDED_DATA_ITEMS} ExtendedData item limit.`);
      const key = entry.attributes.name;
      if (!key || Object.hasOwn(data, key)) throw new TypeError("KML ExtendedData names must be non-empty and unique per Placemark.");
      const value = entry.name === "Data" ? kmlChild(entry, "value") : entry;
      data[key] = value ? textContent(value) : "";
    }
  }
  return data;
}

/** Parse a bounded OGC KML 2.2 vector file into visual-only WGS84 GeoJSON. */
export function parseKmlImport(xml, metadata = {}, filename = "import.kml") {
  if (typeof xml !== "string" || xml.trim().length === 0) throw new TypeError("KML file is empty.");
  if (xml.length > MAX_XML_CHARACTERS) throw new RangeError(`KML exceeds the ${MAX_XML_CHARACTERS} character import limit.`);
  const { root, elementCount } = parseXmlTree(xml);
  validateNamespace(root);
  const placemarks = descendants(root, (node) => node.name === "Placemark" && node.namespaceURI === KML_NAMESPACE);
  if (placemarks.length > MAX_PLACEMARKS) throw new RangeError(`KML exceeds the ${MAX_PLACEMARKS} Placemark limit.`);

  const budget = { positions: 0 };
  const features = [];
  let placemarksWithoutSupportedGeometry = 0;
  for (const [placemarkIndex, placemark] of placemarks.entries()) {
    const placemarkModeNode = placemark.children.find((child) => child.name === "altitudeMode" &&
      (child.namespaceURI === KML_NAMESPACE || child.namespaceURI === GX_NAMESPACE));
    const fallbackMode = placemarkModeNode ? textContent(placemarkModeNode) : "clampToGround";
    const geometries = placemark.children.filter((child) => child.namespaceURI === KML_NAMESPACE &&
      ["Point", "LineString", "Polygon", "MultiGeometry"].includes(child.name))
      .flatMap((node) => geometryFromNode(node, fallbackMode, budget));
    if (!geometries.length) {
      placemarksWithoutSupportedGeometry += 1;
      continue;
    }
    const name = textContent(kmlChild(placemark, "name"));
    const description = textContent(kmlChild(placemark, "description"));
    const data = extendedData(placemark);
    for (const [geometryIndex, geometry] of geometries.entries()) {
      if (features.length >= MAX_FEATURES) throw new RangeError(`KML exceeds the ${MAX_FEATURES} rendered feature limit.`);
      const properties = {
        kml_name: name || null,
        kml_description_text: description || null,
        kml_placemark_id: placemark.attributes.id || null,
        kml_geometry_index: geometryIndex,
        kml_altitude_mode: geometry.altitudeMode,
        kml_altitude_note: "Clamp modes ignore source altitude; other altitude values remain unverified and are not vertically transformed or used by simulation.",
        kml_extended_data: data,
      };
      features.push({
        type: "Feature",
        id: `kml-feature-${placemarkIndex + 1}-${geometryIndex + 1}`,
        properties,
        geometry: { type: geometry.type, coordinates: geometry.coordinates },
      });
    }
  }
  if (!features.length) throw new TypeError("KML contains no supported Point, LineString, or Polygon Placemark geometries.");

  const networkLinks = descendants(root, (node) => node.name === "NetworkLink" && node.namespaceURI === KML_NAMESPACE).length;
  const groundOverlays = descendants(root, (node) => node.name === "GroundOverlay" && node.namespaceURI === KML_NAMESPACE).length;
  const styleDefinitions = descendants(root, (node) => ["Style", "StyleMap"].includes(node.name) && node.namespaceURI === KML_NAMESPACE).length;
  const timeFeatures = descendants(root, (node) => ["TimeSpan", "TimeStamp"].includes(node.name) && node.namespaceURI === KML_NAMESPACE).length;
  const unsupportedGeometryCount = descendants(root, (node) => node.namespaceURI === KML_NAMESPACE && node.name === "Model").length
    + descendants(root, (node) => node.name === "Track" && node.namespaceURI === GX_NAMESPACE).length;
  const warnings = [];
  if (placemarksWithoutSupportedGeometry) warnings.push(`${placemarksWithoutSupportedGeometry} Placemark(s) had no supported vector geometry and were skipped.`);
  if (networkLinks) warnings.push(`${networkLinks} NetworkLink(s) were not fetched; imports never access remote KML resources.`);
  if (groundOverlays) warnings.push(`${groundOverlays} GroundOverlay(s) were not imported as raster layers.`);
  if (styleDefinitions) warnings.push(`${styleDefinitions} KML Style/StyleMap definition(s) were not applied; imported features use the viewer's context styling.`);
  if (timeFeatures) warnings.push(`${timeFeatures} KML TimeSpan/TimeStamp element(s) were not imported into the scenario timeline.`);
  if (unsupportedGeometryCount) warnings.push(`${unsupportedGeometryCount} 3D Model or gx:Track geometry item(s) are not supported.`);
  const documentNode = kmlChild(root, "Document");
  const documentName = documentNode ? textContent(kmlChild(documentNode, "name")) : "";
  const sourceMetadata = {
    ...metadata,
    layerName: metadata.layerName || documentName || filename,
    dataFormat: "KML 2.2",
    contentClass: "kml-vector-import",
    processingMethod: "kml-2.2-parser",
    processingNote: `Parsed ${placemarks.length} Placemarks and ${elementCount} XML elements; split supported MultiGeometry members into separate visual features. ${warnings.join(" ")}`.trim(),
  };
  const parsed = parseGeoJsonImport(JSON.stringify({ type: "FeatureCollection", features }), sourceMetadata, filename);
  return Object.freeze({
    ...parsed,
    conversionSummary: Object.freeze({
      placemarks: placemarks.length,
      renderedFeatures: features.length,
      placemarksWithoutSupportedGeometry,
      networkLinksNotFetched: networkLinks,
      groundOverlaysSkipped: groundOverlays,
      styleDefinitionsNotApplied: styleDefinitions,
      timeFeaturesIgnored: timeFeatures,
      unsupportedGeometryItems: unsupportedGeometryCount,
      warnings: Object.freeze(warnings),
    }),
  });
}
