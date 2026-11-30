import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import osm_pilot  # noqa: E402

VALID = b'<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"><bounds minlat="13.0738" minlon="80.2638" maxlat="13.0762" maxlon="80.2662"/></osm>'
INTERNAL_ENTITY = '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE osm [<!ENTITY e "expanded">]><osm v="&e;"/>'


class ParseXmlTest(unittest.TestCase):
    def test_valid_osm_xml_parses(self):
        self.assertEqual(osm_pilot.parse_xml(VALID).find("bounds").attrib["minlat"], "13.0738")

    def test_doctype_is_refused_in_utf8(self):
        with self.assertRaises(ValueError):
            osm_pilot.parse_xml(INTERNAL_ENTITY.replace("UTF-16", "UTF-8").encode("utf-8"))

    def test_doctype_is_refused_whatever_the_encoding(self):
        # A raw-byte search cannot see "<!DOCTYPE" in UTF-16; the parser must.
        with self.assertRaises(ValueError):
            osm_pilot.parse_xml(INTERNAL_ENTITY.encode("utf-16"))



def load_buildings_module():
    import importlib.util
    spec = importlib.util.spec_from_file_location("build_pilot_buildings", ROOT / "scripts" / "build-pilot-buildings.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BuildingTagsTest(unittest.TestCase):
    def footprint(self, **tags):
        import xml.etree.ElementTree as ET
        nodes = {str(i): ET.fromstring(f'<node id="{i}" version="1" lat="13.075{i}" lon="80.265{i}"/>') for i in range(1, 4)}
        tag_xml = "".join(f'<tag k="{k.replace("_", ":")}" v="{v}"/>' for k, v in {"building": "yes", **tags}.items())
        way = ET.fromstring(f'<way id="7" version="2"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/>{tag_xml}</way>')
        text, _, _ = load_buildings_module().build({"7": way}, nodes)
        import json
        return json.loads(text)["features"][0]["properties"]

    def test_ascii_numbers_are_copied(self):
        props = self.footprint(height="12.5", building_levels="4")
        self.assertEqual((props["height"], props["building_levels_tag"]), ("12.5", 4))

    def test_non_ascii_digits_are_ignored_not_fatal(self):
        # "²".isdigit() is True but int("²") raises; Arabic-Indic digits must not pass as metres either.
        props = self.footprint(height="١٢", building_levels="²")
        self.assertNotIn("height", props)
        self.assertNotIn("building_levels_tag", props)


class IsolatedModeTest(unittest.TestCase):
    def test_builders_import_under_python_isolated_mode(self):
        import subprocess
        for script in ("build-pilot-streets.py", "build-pilot-buildings.py"):
            done = subprocess.run([sys.executable, "-I", str(ROOT / "scripts" / script), "--help"], capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, done.stderr)


if __name__ == "__main__":
    unittest.main()
