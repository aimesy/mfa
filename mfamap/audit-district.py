"""Recompute the reviewed Rainbow district snapshot; read-only offline QA."""
import argparse
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile

import shapefile
from pyproj import CRS, Transformer
from shapely import transform
from shapely.geometry import shape
from shapely.validation import explain_validity

HERE = Path(__file__).resolve().parent
GEOMETRY_SHA = "021e687fa5cadcf37a4efc8ed8ebc3086464b5810b3fa4ea8b06c3557d6077fb"
OVERLAP_SHA = "05cdc3bd2aed61349ef5b0dd7b65307b169d9184105ec5d151a8147b4825ff7a"
TIGER_SHA = "4f1475be8db892b1d4894011846c5c857fe445bf876e470003170cd333d68032"
FALLBROOK_SHA = "daf7129ebe5c97dc3a1ccef9bb6b9451dd2c672d2ba2e42b18666181703566f3"
SQMI_IN_M2 = 2589988.110336
DISTRICT_AREA = 80.25572738197974
TOL = 1e-8


def checked_bytes(path, digest):
    value = path.read_bytes()
    if hashlib.sha256(value).hexdigest() != digest:
        raise ValueError(f"Unreviewed source revision: {path.name}")
    return value


def projected(geom, source):
    project = Transformer.from_crs(source, "EPSG:3310", always_xy=True)
    return transform(geom, project.transform, interleaved=False)


def verified_geometry(raw):
    fc = json.loads(raw)
    if fc.get("type") != "FeatureCollection" or len(fc["features"]) != 1:
        raise ValueError("Expected one district feature")
    f = fc["features"][0]
    if f["properties"] != {"OBJECTID": 40, "DISTRICT": "RAINBOW MUNICIPAL WATER DISTRICT", "FUND": 667000}:
        raise ValueError("Unexpected district identity")
    geom = shape(f["geometry"])
    if geom.is_empty or not geom.is_valid or geom.geom_type not in {"Polygon", "MultiPolygon"}:
        raise ValueError(f"Invalid district geometry: {explain_validity(geom)}")
    return geom


def place_intersections(tiger, district):
    # Read exact archive members by name without extracting or altering files.
    base = "tl_2026_06_place"
    with ZipFile(io.BytesIO(tiger)) as z:
        crs = CRS.from_wkt(z.read(base + ".prj").decode("ascii"))
        if crs.to_epsg() != 4269:
            raise ValueError(f"Unexpected TIGER place CRS: {crs}")
        reader = shapefile.Reader(
            shp=io.BytesIO(z.read(base + ".shp")),
            shx=io.BytesIO(z.read(base + ".shx")),
            dbf=io.BytesIO(z.read(base + ".dbf")),
        )
        try:
            # 0.01 degrees is only a broad candidate bbox margin, not a
            # quantitative overlap buffer; final computations use raw shapes.
            left, bottom, right, top = district.bounds
            dg = projected(district, "EPSG:4326")
            if abs(dg.area / SQMI_IN_M2 - DISTRICT_AREA) >= TOL:
                raise ValueError("District area mismatch")
            rows = []
            for record in reader.iterShapeRecords():
                west, south, east, north = record.shape.bbox
                if west > right + .01 or south > top + .01 or east < left - .01 or north < bottom - .01:
                    continue
                properties = record.record.as_dict()
                place = shape(record.shape.__geo_interface__)
                if place.is_empty or not place.is_valid:
                    raise ValueError(f"Invalid nearby place {properties['GEOID']}: {explain_validity(place)}")
                pg = projected(place, "EPSG:4269")
                area = dg.intersection(pg).area
                if area <= 0:
                    continue
                rows.append(dict(
                    name=properties["NAME"], geoid=properties["GEOID"], lsad=properties["LSAD"],
                    sqmi=area / SQMI_IN_M2,
                    percent_district=area / dg.area * 100,
                    percent_place=area / pg.area * 100,
                ))
            return sorted(rows, key=lambda row: row["geoid"])
        finally:
            reader.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--layer-272", required=True, type=Path)
    p.add_argument("--layer-364", required=True, type=Path)
    p.add_argument("--tiger", required=True, type=Path)
    p.add_argument("--fallbrook", required=True, type=Path)
    args = p.parse_args()
    raw = checked_bytes(HERE / "rainbow-district.geojson", GEOMETRY_SHA)
    for layer in (args.layer_272, args.layer_364):
        if checked_bytes(layer, GEOMETRY_SHA) != raw:
            raise ValueError("District category layers differ")
    district = verified_geometry(raw)
    expected = sorted(json.loads(checked_bytes(HERE / "rainbow-place-intersections.json", OVERLAP_SHA)),
                      key=lambda row: row["geoid"])
    actual = place_intersections(checked_bytes(args.tiger, TIGER_SHA), district)
    if len(actual) != len(expected):
        raise ValueError("Unexpected number of positive intersections")
    for a, b in zip(actual, expected):
        for k, value in a.items():
            if (abs(value - b[k]) >= TOL if isinstance(value, float) else value != b[k]):
                raise ValueError(f"Place overlap mismatch: {a['geoid']} {k}")
    rejected = json.loads(checked_bytes(args.fallbrook, FALLBROOK_SHA))
    held = shape(rejected["features"][0]["geometry"])
    if held.is_valid or held.is_empty:
        raise ValueError("Expected the recorded invalid Fallbrook source")
    print(json.dumps(dict(
        rainbow_sha256=GEOMETRY_SHA, overlap_sha256=OVERLAP_SHA, tiger_sha256=TIGER_SHA,
        geometry_status=explain_validity(district), district_area_sqmi=DISTRICT_AREA,
        bounds=district.bounds, byte_identical_layers=[272, 364], positive_intersections=actual,
        fallbrook_sha256=FALLBROOK_SHA, fallbrook_held=explain_validity(held),
    ), indent=2))


if __name__ == "__main__":
    main()
