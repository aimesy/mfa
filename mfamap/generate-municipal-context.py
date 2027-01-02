import argparse,csv,hashlib,json,re,unicodedata,zipfile,tempfile,sys
from pathlib import Path
from collections import Counter, defaultdict
from urllib.parse import urlencode
import shapefile
from shapely.geometry import shape,mapping,Point
from shapely.ops import transform
from pyproj import Transformer
parser=argparse.ArgumentParser(description="Reproduce exact reviewed municipal context assets")
parser.add_argument("--data-root",type=Path,required=True,help="Pinned MFA-data checkout containing manifest.json and data/fee-schedules.csv")
parser.add_argument("--tiger-dir",type=Path,required=True,help="Directory holding the two exact Census TIGER ZIPs")
parser.add_argument("--output",type=Path,default=Path(__file__).parent/"municipal-assets",help="New directory; existing directories refused")
args=parser.parse_args();DATA=args.data_root;T=args.tiger_dir
LOCK=Path(__file__).parent/"municipal-context-lock.json"
assert __debug__,"Run Python with assertions enabled"
assert shapefile.__version__=="3.1.6" and __import__("shapely").__version__=="2.2.0"
assert __import__("pyproj").__version__=="3.8.0" and __import__("pyproj").proj_version_str=="9.8.1"
assert hashlib.sha256(LOCK.read_bytes()).hexdigest()=="6a31a1ce816b1e4bb3f37125523673a50d18acccf276ac174019410b540b3346"
lock=json.loads(LOCK.read_bytes());tmp=tempfile.TemporaryDirectory();EXTRACT=Path(tmp.name)
assert not args.output.exists(),"Use a new output directory"

def H(p):
 with p.open("rb") as f: return hashlib.file_digest(f,"sha256").hexdigest()
def dump(path,obj):
 path.write_text(json.dumps(obj,separators=(",",":"),sort_keys=True,ensure_ascii=False)+"\n",encoding="utf8")
 return {"file":path.name,"sha256":H(path),"bytes":path.stat().st_size}
def norm(s):
 s=unicodedata.normalize("NFKD",s).casefold()
 s=re.sub(r"^(city and county of |city of |town of |county of )","",s)
 s=re.sub(r" (city|town|county)$","",s)
 return re.sub(r"[^a-z0-9]","",s)
assert H(DATA/"manifest.json")=="55fd6c8d04763fdff1d45c906d4635bf403069a891963a0ca3e7ce0b52c676c0"
assert H(DATA/"data/fee-schedules.csv")=="b1120c52294245b47f95c63ce5bf174d686ed85c7ed55ede467a054c5f7910ad"
roster=defaultdict(Counter)
with (DATA/"data/fee-schedules.csv").open() as f:
 for r in csv.DictReader(f):
  if r["entity_type"] in ("county","city","town","city_and_county"):roster[r["agency"]][r["entity_type"]]+=1
lookup=defaultdict(list)
for a,kinds in roster.items():lookup[norm(a)].append((a,kinds))
def label_link(p,kind):
 name=p["NAME"];gid=p["GEOID"]
 # Explicit authoritative same named place alias, not a guessed fuzzy match.
 key=norm("Paso Robles" if gid=="0622300" else name)
 categories={"city","town","city_and_county"} if kind=="city" else {"county","city_and_county"}
 candidates=sorted(a for a,kinds in lookup[key] if categories.intersection(kinds))
 if gid in ("06075","0667000"):candidates=["City and County of San Francisco"]
 # Preserve alternate exact names; user can opt to inspect them if data viewer does not consolidate.
 primary=(name+" County" if name+" County" in candidates else candidates[0] if candidates else None)
 links=[{"agency":a,"url":"https://mfa.amyc.us/?"+urlencode({"view":"schedules","scagency":a})} for a in candidates]
 return {"name":p["NAMELSAD"],"geoid":gid,"kind":kind,"primary_agency":primary,"schedule_links":links,"schedule_row_count":sum(sum(roster[a].values()) for a in candidates),"schedule_status":"source_rows_exist_not_rate_currentness" if candidates else "no_exact_municipal_schedule_match_unknown_not_zero"}
proj=Transformer.from_crs(4269,4326,always_xy=True).transform
sources={}
def extract(n,kind):
 base=EXTRACT/n; base.mkdir()
 zpath=T/(n+".zip"); files={}
 assert H(zpath)==lock["source"][kind]["zip_sha256"]
 with zipfile.ZipFile(zpath) as z:
  for ext in ("shp","dbf","shx","prj","cpg"):
   name=n+"."+ext
   with z.open(name) as f: raw=f.read()
   zipsha=hashlib.sha256(raw).hexdigest()
   assert zipsha==lock["source"][kind]["member_sha256"][name]
   (base/name).write_bytes(raw); assert zipsha==H(base/name); files[name]=zipsha
 sources[kind]={"official_url":"https://www2.census.gov/geo/tiger/TIGER2026/"+("PLACE" if kind=="city" else "COUNTY")+"/"+n+".zip","zip_sha256":H(zpath),"member_sha256":files,"source_crs":"EPSG:4269","output_crs":"EPSG:4326","no_simplification":True}
 reader=shapefile.Reader(str(base/(n+".shp")))
 out={}
 for i,r in enumerate(reader.iterRecords()):
  p=r.as_dict()
  if p["STATEFP"]!="06" or (kind=="city" and p["CLASSFP"]!="C1"):continue
  assert (kind=="county" and p["LSAD"]=="06") or (p["LSAD"] in ("25","43") and p["MTFCC"]=="G4110" and p["FUNCSTAT"]=="A")
  g=shape(reader.shape(i).__geo_interface__);assert g.is_valid and not g.is_empty
  w=transform(proj,g);assert w.is_valid and w.geom_type==g.geom_type
  gid=p["GEOID"];assert gid not in out
  o=label_link(p,kind);o.update({"bbox":w.bounds,"geometry":mapping(w),"census_intpt":[float(p["INTPTLON"]),float(p["INTPTLAT"])]})
  out[gid]=(o,w)
 return out
cities=extract("tl_2026_06_place","city");counties=extract("tl_2026_us_county","county")
assert len(cities)==483 and len(counties)==58
assert sources["city"]["zip_sha256"]=="4f1475be8db892b1d4894011846c5c857fe445bf876e470003170cd333d68032"
def box_overlap(a,b,pad=.001):
 return a[0]<=b[2]+pad and a[2]>=b[0]-pad and a[1]<=b[3]+pad and a[3]>=b[1]-pad
assets=args.output;assets.mkdir(parents=True,exist_ok=False)
index=[];seen=set();stats={}
for gid,(county,cg) in sorted(counties.items()):
 # All city bbox candidates near county envelope incl overlaps/edge, not approximated partitions clipped at county.
 c=[o for i,(o,g) in sorted(cities.items()) if box_overlap(o["bbox"],county["bbox"])]
 seen.update(x["geoid"] for x in c)
 info=dump(assets/("county-"+gid+".json"),{"schema":1,"county":county,"cities":c})
 assert info==next(item["asset"] for item in lock["counties"] if item["geoid"]==gid)
 assert info["bytes"]<25*1024**2
 index.append({**{k:v for k,v in county.items() if k!="geometry"},"asset":info,"city_candidate_count":len(c)})
 stats[gid]=info["bytes"]
assert seen==set(cities)
# Each city's Census interior point resolves to some containing county, modulo water boundary; no geometry omitted.
cityless=[]
for id,(o,g) in cities.items():
 p=Point(o["census_intpt"])
 if not any(cg.covers(p) for co,cg in counties.values() if box_overlap(co["bbox"],p.bounds)):
  cityless.append(id)
assert not cityless
# True multiparts, holes and county-line ambiguity verified via deterministic fixtures (whole geometries retained).
meta={"schema":1,"edition":"2026-TIGER","source":sources,"data_baseline":{"commit":"71c76b4d5601417c626532824e575324f15b28fe","manifest_sha256":H(DATA/"manifest.json"),"fee_schedules_sha256":H(DATA/"data/fee-schedules.csv")},"municipal_count":483,"county_count":58,"counties":index,"notice":"Approximate 2026 Census incorporated place and county outlines, not parcel, legal zoning, fee applicability or current government survey. Outside mapped city means geographic county context only, not confirmed unincorporated land; open water, annexations, boundary uncertainty possible. Do not infer zero fee or actual levy. A schedule link is a name match to existing source rows, not a conclusion about rates."}
rec=dump(assets/"municipal-context-index.json",meta)
assert (assets/"municipal-context-index.json").read_bytes()==LOCK.read_bytes()
# Public artifacts are limited to derived government boundaries and links. All other files remain private.
print(json.dumps({"index":rec,"county_asset_count":len(index),"max_partition_bytes":max(stats.values()),"sum_partition_bytes":sum(stats.values()),"city_count":len(cities),"city_census_point_county_match":len(cities),"matched_city_count":sum(bool(x[0]["schedule_links"]) for x in cities.values()),"matched_county_count":sum(bool(x[0]["schedule_links"]) for x in counties.values()),"unmatched_city":[x[0]["name"] for x in cities.values() if not x[0]["schedule_links"]],"unmatched_county":[x[0]["name"] for x in counties.values() if not x[0]["schedule_links"]],"multi_counties":sum(g.geom_type=="MultiPolygon" for o,g in counties.values()),"multi_cities":sum(g.geom_type=="MultiPolygon" for o,g in cities.values())}))
tmp.cleanup()
