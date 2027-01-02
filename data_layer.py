"""Public data adapters. No request URL, response body or credential is logged."""
import csv, gzip, json, os, re, sqlite3, datetime as dt, math, bisect, threading, time
from pathlib import Path
from urllib.parse import urlencode, unquote
from urllib.request import urlopen, Request
from urllib.error import HTTPError
from decimal import Decimal
from contextlib import closing

HERE=Path(__file__).parent
REGIONS=json.loads((HERE/"regions.json").read_text(encoding="utf-8"))
BY_CODE={r["code"]:r for r in REGIONS}
DATABASE=HERE/"visitors.sqlite3"
QUESTIONS={"cities":"cities-best-general","attractions":"travel-attractions-best-general","events":"events-best-general","spring":"cultural-best-general-3","winter":"travel-mountains-best-general-2"}
SOURCE="https://www.genrank.com/ko-kr/q/"
DATALAB="https://apis.data.go.kr/B551011/DataLabService/locgoRegnVisitrDDList"
TOUR="https://apis.data.go.kr/B551011/KorService2/searchFestival2"
GEN="https://www.genrank.com/api/v2"
SNIPPET_MAX=120
REASONS={"역사·문화":("역사","문화","유적","한옥","유네스코"),"바다":("바다","해변","해수욕장","해안"),"자연·산책":("자연","산책","숲","산행"),"미식":("음식","맛집","먹거리","시장"),"계절 체험":("벚꽃","눈꽃","축제","단풍","스키")}
LOCK=threading.Lock()
cache={}
def read_json(url,headers=None):
    request=Request(url)
    for k,v in (headers or {}).items(): request.add_unredirected_header(k,v)  # never forward the key to a redirect target
    with urlopen(request,timeout=10) as r:
        return json.load(r)

def cached(key, ttl, fn):
    with LOCK:
        item=cache.get(key)
        if item and time.monotonic() < item[0]: return item[1]
        value=fn()
        cache[key]=(time.monotonic()+ttl,value)
        return value

def database(path=DATABASE):
    c=sqlite3.connect(path)
    c.execute("CREATE TABLE IF NOT EXISTS visitors(day TEXT, code TEXT, value REAL NOT NULL, PRIMARY KEY(day,code))")
    return c

def parse_visitor(row):
    if row.get("touDivNm") != "외지인(b)": return None
    day=dt.datetime.strptime(str(row["baseYmd"]),"%Y%m%d").date().isoformat()
    code=str(row["signguCode"])
    if code not in BY_CODE: return None
    value=float(Decimal(str(row["touNum"])))
    if not math.isfinite(value) or value<0: raise ValueError("invalid visitor value")
    return day,code,value

def govt_page(url,key,params):
    raw=read_json(url+"?"+urlencode(dict(params,serviceKey=unquote(key),MobileApp="TravelTemperature365",MobileOS="ETC",_type="json")))
    response=raw["response"]; header=response["header"]
    if str(header["resultCode"]) not in ("0000","00","0"): raise RuntimeError("Public API unsuccessful")
    body=response["body"]
    items=body.get("items") or {}
    rows=items.get("item",[]) if isinstance(items,dict) else []
    if isinstance(rows,dict): rows=[rows]
    return rows,int(body.get("totalCount",0))

def ingest(start,end):
    key=os.getenv("KTO_VISITOR_KEY","").strip()
    if not key: raise RuntimeError("KTO_VISITOR_KEY missing")
    start,end=dt.date.fromisoformat(start),dt.date.fromisoformat(end)
    if start>end or end>=dt.date.today(): raise ValueError("bad period")
    count=0; calls=0; day=start
    while day<=end:
        last=min(day+dt.timedelta(days=6),end)
        collected={}; page=1
        while True:
            if calls>=425: raise RuntimeError("run soft request limit reached")
            calls+=1
            rows,total=govt_page(DATALAB,key,{"startYmd":day.strftime("%Y%m%d"),"endYmd":last.strftime("%Y%m%d"),"pageNo":page,"numOfRows":1000})
            for r in rows:
                item=parse_visitor(r)
                if item:
                    d,code,v=item
                    if not day.isoformat()<=d<=last.isoformat(): raise ValueError("wrong date returned")
                    if (d,code) in collected and collected[d,code]!=v: raise ValueError("conflicting count")
                    collected[d,code]=v
            if page*1000>=total: break
            if not rows: raise ValueError("incomplete page")
            page+=1
            time.sleep(0.25)
        with closing(database()) as c, c:
            c.executemany("INSERT OR REPLACE INTO visitors VALUES(?,?,?)",[(d,code,v) for (d,code),v in collected.items()])
        count+=len(collected)
        print(last.isoformat(),len(collected),"API calls",calls,flush=True)
        day=last+dt.timedelta(days=1)
    return count

def import_csv(path):
    # Only manually exported normalized KTO data, no synthetic inputs in production.
    with open(path,encoding="utf-8-sig",newline="") as f:
        rows=list(csv.DictReader(f))
    values={}
    for row in rows:
        d=dt.date.fromisoformat(row["date"]).isoformat()
        code=row["region_code"]; v=float(row["visitors"])
        if code not in BY_CODE or not math.isfinite(v) or v<0 or d>=dt.date.today().isoformat(): raise ValueError("invalid row")
        if (d,code) in values and values[d,code]!=v: raise ValueError("duplicate conflict")
        values[d,code]=v
    with closing(database()) as c, c: c.executemany("INSERT OR REPLACE INTO visitors VALUES(?,?,?)",[(d,code,v) for (d,code),v in values.items()])
    return len(values)

def year_data(year,path=DATABASE):
    if not Path(path).exists():
        snapshot=HERE/f"visitors-{year}.json.gz"
        if path==DATABASE and snapshot.exists():
            with gzip.open(snapshot,"rt",encoding="utf-8") as f: return json.load(f)
        return {"days":{},"covered":0}
    with closing(sqlite3.connect(path)) as c:
        rows=c.execute("SELECT day,code,value FROM visitors WHERE day>=? AND day<=?",(f"{year}-01-01",f"{year}-12-31")).fetchall()
    by_code={}
    for day,code,value in rows: by_code.setdefault(code,[]).append(value)
    for vals in by_code.values(): vals.sort()
    result={}
    for day,code,value in rows:
        vals=by_code[code]
        pct=round(100*(bisect.bisect_left(vals,value)+bisect.bisect_right(vals,value))/(2*len(vals))) if len(vals)>=30 else None
        result.setdefault(day,{})[code]=[value,pct,len(vals)]
    return {"days":result,"covered":len(rows)}

def genrank(topic, week=None):
    slug=QUESTIONS[topic]
    if week is not None:
        date=dt.date.fromisoformat(week)
        if date.isoformat()!=week or date.weekday()!=6:
            raise ValueError("GenRank week must be a Sunday in YYYY-MM-DD")
    key=os.getenv("GENRANK_API_KEY","").strip()
    if not key:
        snapshot=HERE/"genrank-snapshot.json"
        if snapshot.exists():
            saved=json.loads(snapshot.read_text(encoding="utf-8"))
            result=saved.get(topic)
            if result and (week is None or result["week"]==week):
                return result
            if f"{topic}@{week}" in saved:
                return saved[f"{topic}@{week}"]
        raise RuntimeError("GenRank edition is not stored and GENRANK_API_KEY is missing")

    def fetch():
        url=GEN+"/questions/"+slug+"/results?language=ko"
        if week is not None: url+="&week="+week
        raw=read_json(url,{"Authorization":"Bearer "+key})
        edition=dt.date.fromisoformat(raw["week_start"])
        if edition.weekday()!=6 or (week is not None and edition.isoformat()!=week):
            raise ValueError("GenRank returned a different edition")
        if not any(r.get("status")=="ok" for r in raw["responses"]):
            raise ValueError("GenRank returned no successful model answer")
        rows={}; models={str(m["model_id"]):str(m["name"]) for m in raw["models"]}
        for response in raw["responses"]:
            if response.get("status")!="ok": continue
            model=str(response["model_id"])
            names={str(e["name"]) for e in response.get("entities",[])}
            text=re.sub(r"\[([^\]]*)\]\([^)\s]*\)|[*`]",r"\1",str(response.get("response_text") or ""))
            sentences=[s.strip(" \t#>-•") for s in re.split(r"[\r\n]+|(?<=[.!?])\s+",text)]
            for entity in response.get("entities",[]):
                if entity.get("role")!="answer": continue
                name=str(entity["name"])
                row=rows.setdefault(name,{"name":name,"models":set(),"positions":[],"reasons":set(),"evidence":{},"domains":set()})
                label=models.get(model,model); row["models"].add(label)
                rank=entity.get("rank"); position=rank if type(rank) is int and rank>0 else None
                if position: row["positions"].append(position)
                for sentence in sentences:
                    if name not in sentence: continue
                    tags={t for t,words in REASONS.items() if any(w in sentence for w in words)}
                    row["reasons"]|=tags
                    # First matching sentence per model (markdown removed), only when it names no other entity of that answer.
                    if not tags or label in row["evidence"] or any(o in sentence and o not in name for o in names): continue
                    short=sentence if len(sentence)<=SNIPPET_MAX else sentence[:SNIPPET_MAX-1]+"…"
                    if name in short: row["evidence"][label]={"model":label,"position":position,"text":short}
                for citation in response.get("citations",[]):
                    if citation.get("domain"): row["domains"].add(str(citation["domain"]))
        out=[{"name":r["name"],"models":sorted(r["models"]),"answer_positions":sorted(r["positions"]),"reason_tags":sorted(r["reasons"]),"evidence":[v for _,v in sorted(r["evidence"].items())],"answer_citation_domains":sorted(r["domains"])} for r in rows.values()]
        out.sort(key=lambda r:(-len(r["models"]),r["name"]))
        return {"week":edition.isoformat(),"question":raw["question"]["text"],"source":SOURCE+slug,"entities":out,"snapshot":False}
    return cached(f"ai:{topic}:{week or 'latest'}",86400,fetch)


def save_genrank_snapshot(week=None, path=HERE/"genrank-snapshot.json"):
    from tempfile import NamedTemporaryFile

    if not os.getenv("GENRANK_API_KEY", "").strip(): raise RuntimeError("GENRANK_API_KEY missing")
    fresh={topic:dict(genrank(topic, week),snapshot=True) for topic in QUESTIONS}
    if len({entry["week"] for entry in fresh.values()})!=1:
        raise ValueError("GenRank returned mixed editions; retry with an explicit week")
    saved=json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    for topic, entry in fresh.items():
        current=saved.get(topic)
        if current is None or entry["week"]>=current["week"]:
            if current and current["week"]!=entry["week"]:
                saved[f"{topic}@{current['week']}"]=current
            saved[topic]=entry
        else:
            saved[f"{topic}@{entry['week']}"]=entry
    with NamedTemporaryFile(mode="w",encoding="utf-8",dir=path.parent,delete=False) as tmp:
        staged=Path(tmp.name)
        try:
            json.dump(saved,tmp,ensure_ascii=False,separators=(",",":"))
            tmp.close()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)
    return len(fresh)

def festival(day):
    key=os.getenv("KTO_EVENT_KEY","").strip()
    if not key: raise RuntimeError("KTO_EVENT_KEY missing")
    date=dt.date.fromisoformat(day).strftime("%Y%m%d")
    def fetch():
        rows,_=govt_page(TOUR,key,{"eventStartDate":date,"eventEndDate":date,"numOfRows":100,"pageNo":1,"arrange":"A"})
        return [{"title":str(r["title"]),"address":str(r.get("addr1","")),"start":r.get("eventstartdate"),"end":r.get("eventenddate"),"id":str(r.get("contentid",""))} for r in rows if str(r.get("eventstartdate",""))<=date<=str(r.get("eventenddate",""))]
    return cached("events:"+day,3600,fetch)

if __name__=="__main__":
    import sys
    try:
        if sys.argv[1]=="snapshot":
            year=int(sys.argv[2]); result=year_data(year)
            if not result["covered"]: raise ValueError("no valid source rows")
            with gzip.open(HERE/f"visitors-{year}.json.gz","wt",encoding="utf-8") as f: json.dump(result,f,ensure_ascii=False,separators=(",",":"))
            print("Snapshot",year,"days",len(result["days"]),"rows",result["covered"])
        elif sys.argv[1]=="ai-snapshot":
            print("GenRank snapshots",save_genrank_snapshot(sys.argv[2] if len(sys.argv)>2 else None))
        elif sys.argv[1]=="fetch": print("Imported rows:",ingest(sys.argv[2],sys.argv[3]))
        elif sys.argv[1]=="csv": print("Imported rows:",import_csv(sys.argv[2]))
        else: raise ValueError()
    except HTTPError as e:
        if sys.argv[1] == "ai-snapshot" and e.code == 401:
            print("GenRank HTTP 401: use the account's current API key from https://www.genrank.com/api-key. Saved editions were preserved.")
        else:
            print("Import stopped: HTTP", e.code)
        sys.exit(1)
    except Exception as e:
        print("Import stopped:",type(e).__name__,"Check service activation, returned field names, dates and quota.")
        sys.exit(1)
