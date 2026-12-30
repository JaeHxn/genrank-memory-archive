"""Build reduced map paths from attributed V-World derivative GeoJSON."""
import json
from pathlib import Path

def build(source):
    features = json.loads(Path(source).read_text(encoding="utf-8"))["features"]
    out = []
    for f in features:
        p, g = f["properties"], f["geometry"]
        polygons = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        paths = []
        for polygon in polygons:
            for ring in polygon:
                pts = []
                for x, y, *_ in ring:
                    q = (round((x-124)*93,1),round((39-y)*113,1))
                    if not pts or pts[-1] != q: pts.append(q)
                if len(pts) >= 4:
                    paths.append("M"+"L".join(f"{x},{y}" for x,y in pts)+"Z")
        out.append({"code":p["SIG_CD"],"name":p["FULL_NM"],"short":p["SIG_KOR_NM"],"path":"".join(paths)})
    return out

if __name__ == "__main__":
    import sys
    Path("regions.json").write_text(json.dumps(build(sys.argv[1]),ensure_ascii=False,separators=(",",":")),encoding="utf-8")
