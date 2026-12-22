"""Offline checks for the geometry builder. Run python3 -IB tests/legislative_test.py."""
import importlib.util
import unittest
from pathlib import Path

path = Path(__file__).resolve().parents[1] / "scripts" / "legislative.py"
spec = importlib.util.spec_from_file_location("legislative", path)
gis = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gis)


class TaxAreas(unittest.TestCase):
    def setUp(self):
        self.layer = gis.boe_layer("Solano", "48", "0101", "LIBRARY", "DIXON UNIFIED SCHOOL DISTRICT", 2)
        self.members = [{"attributes": {**self.layer["district"], "TRA": code}} for code in ("002001", "002002")]
        self.polygons = [{"properties": {"OBJECTID": i, "TRA": f"00200{i}"},
                          "geometry": {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 0]]]}}
                         for i in (1, 2)]
        self.truncated = False
        self.reads = 0

    def query(self, url, params):
        self.reads += 1
        if url == self.layer["table"]:
            self.assertEqual(params["where"], "D_CODE='0101'")
            self.assertEqual(params["outFields"], "CO,TRA,DISTRICT,DIST_CAT,D_CODE")
            self.assertEqual(params["returnGeometry"], "false")
            return {"features": self.members}
        self.assertEqual(url, self.layer["url"])
        self.assertEqual(params["where"], "TRA IN ('002001','002002')")
        self.assertEqual(params["outFields"], "OBJECTID,TRA")
        return {"features": self.polygons, "exceededTransferLimit": self.truncated}

    def test_join(self):
        self.assertEqual(set(gis.fetch_features(self, self.layer)), {1, 2})
        self.assertEqual(self.reads, 2)

    def test_wrong_table_never_requests_geometry(self):
        first = self.members[0]["attributes"]
        for field, wrong in (("CO", "33"), ("DIST_CAT", "UNIFIED SCHOOL"), ("D_CODE", "101"),
                             ("DISTRICT", "OTHER"), ("TRA", "002002"), ("TRA", "2001")):
            with self.subTest(field=field, wrong=wrong):
                before, self.reads = first[field], 0
                first[field] = wrong
                with self.assertRaises(SystemExit):
                    gis.fetch_features(self, self.layer)
                self.assertEqual(self.reads, 1)
                first[field] = before

    def test_missing_polygon_or_truncated_results_fail(self):
        self.truncated = True
        with self.assertRaises(SystemExit):
            gis.fetch_features(self, self.layer)
        self.truncated = False
        self.polygons.pop()
        with self.assertRaises(SystemExit):
            gis.fetch_features(self, self.layer)


class TulareServiceArea(unittest.TestCase):
    def setUp(self):
        self.layer = gis.LAYERS["tulare1"]
        self.unmapped = {"124019", "153005", "153054"}
        codes = [f"{i:06d}" for i in range(521)] + sorted(self.unmapped) + [None]
        self.members = [{"attributes": {**self.layer["district"], "TRA": code}} for code in codes]
        self.skip = self.unmapped.copy()

    def query(self, url, params):
        if url == self.layer["table"]:
            self.assertEqual(params["where"], "D_CODE='0217'")
            self.assertEqual(params["returnGeometry"], "false")
            return {"features": self.members}
        self.assertEqual(url, self.layer["url"])
        self.assertEqual(params["outFields"], "OBJECTID,TRA")
        codes = params["where"].removeprefix("TRA IN (").removesuffix(")").replace("'", "").split(",")
        return {"features": [
            {"properties": {"TRA": code, "OBJECTID": int(code)}, "geometry": {"type": "Polygon"}}
            for code in codes if code not in self.skip]}

    def test_known_gaps(self):
        self.assertEqual(len(gis.fetch_features(self, self.layer)), 521)
        for missing in [self.unmapped | {"000014"}, self.unmapped - {"153054"}]:
            self.skip = missing
            with self.assertRaises(SystemExit):
                gis.fetch_features(self, self.layer)

    def test_changed_roster(self):
        for key, value in [("D_CODE", "0218"), ("TRA", "000001"), ("CO", "13"), ("TRA", None)]:
            first = self.members[0]["attributes"]
            old, first[key] = first[key], value
            with self.assertRaises(SystemExit):
                gis.fetch_features(self, self.layer)
            first[key] = old
        self.members.pop()
        with self.assertRaises(SystemExit):
            gis.fetch_features(self, self.layer)


class Identities(unittest.TestCase):
    def test_source_identity_needs_the_right_recipient_and_document(self):
        name = "Washington Unified"
        source = {"source_id": "annual-c4eae8efbbc70e4c8c",
                  "source_sha256": "c4eae8efbbc70e4c8c61674e203e551fa1a49e94235d8490198264d4b5fcdd8a"}
        self.assertEqual(gis.source_identity(source, name), ("school_district", "Fresno"))
        self.assertEqual(gis.source_identity(source, "Another district"), ("", ""))
        self.assertEqual(gis.source_identity({"source_id": "unrelated"}, name), ("", ""))
        self.assertEqual(gis.source_identity({"county": "Yolo"}, name), ("", "Yolo"))
        with self.assertRaises(SystemExit):
            gis.source_identity({**source, "source_sha256": "0" * 64}, name)


if __name__ == "__main__":
    unittest.main()
