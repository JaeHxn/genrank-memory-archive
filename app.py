import datetime as dt
import sqlite3
from contextlib import closing
import html,json,os,re
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlparse,parse_qs
from pathlib import Path
from data_layer import REGIONS,BY_CODE,year_data,genrank,festival,QUESTIONS,DATABASE
HERE=Path(__file__).parent
def latest_day():
    if DATABASE.exists():
        with closing(sqlite3.connect(DATABASE)) as c:
            day=c.execute("SELECT MAX(day) FROM visitors").fetchone()[0]
            if day: return day
    for year in (2026,2025):
        if (HERE/f"visitors-{year}.json.gz").exists():
            days=year_data(year)["days"]
            if days: return max(days)
    return dt.date.today().isoformat()
def date_value(s):
    try:
        x=dt.date.fromisoformat(s)
        if not 2010<=x.year<=2100: raise ValueError()
        return x.isoformat()
    except (ValueError,TypeError): return latest_day()
def render(day,code):
    name=BY_CODE.get(code,{}).get("name","전국")
    safe=html.escape(name)
    page=(HERE/"index.html").read_text(encoding="utf-8")
    dataset=year_data(int(day[:4])); rows=dataset["days"].get(day,{})
    value=rows.get(code); count=(f"{value[0]:,.1f}명 추정" if value else "미확인")
    coverage=f"선택일 {len(rows)}개 지역 자료 · 연도 {len(dataset['days'])}일 확보" if rows else "선택일 자료 미확인. 회색은 0명이 아닙니다."
    ai_list=""; ai_status="공식 GenRank 자료 확인 중."
    snapshot=HERE/"genrank-snapshot.json"
    if snapshot.exists():
        ai=json.loads(snapshot.read_text(encoding="utf-8"))["cities"]
        ai_status=html.escape(ai["week"]+" 주차 · 저장된 공식 자료 · "+ai["question"])
        ai_list="".join("<li>"+html.escape(r["name"]+" · AI "+str(len(r["models"]))+"종 언급")+"</li>" for r in ai["entities"][:5])
    svg="".join('<path tabindex="0" role="button" aria-label="'+html.escape(r["name"])+'" data-code="'+r["code"]+'" d="'+r["path"]+'"/>' for r in REGIONS)
    options=''.join(f'<option value="{r["code"]}"'+(' selected' if r["code"]==code else '')+'>'+html.escape(r["name"])+'</option>' for r in REGIONS)
    return page.replace("{{TITLE}}",safe+" "+day+" | 여행온도 365").replace("{{DAY}}",day).replace("{{REGION}}",safe).replace("{{OPTIONS}}",options).replace("{{MAP}}",svg).replace("{{COUNT}}",count).replace("{{COVERAGE}}",coverage).replace("{{AI_STATUS}}",ai_status).replace("{{AI_LIST}}",ai_list)
class Handler(BaseHTTPRequestHandler):
    def send_data(self,status,mime,data):
        self.send_response(status);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(data)));self.send_header("X-Content-Type-Options","nosniff");self.end_headers();self.wfile.write(data)
    def json(self,status,body): self.send_data(status,"application/json; charset=utf-8",json.dumps(body,ensure_ascii=False).encode())
    def do_GET(self):
        u=urlparse(self.path); q=parse_qs(u.query); day=date_value(q.get("date",[""])[0]); code=q.get("region",[""])[0]
        try:
            if u.path=="/": self.send_data(200,"text/html; charset=utf-8",render(day,code).encode())
            elif u.path=="/app.js": self.send_data(200,"text/javascript; charset=utf-8",(HERE/"app.js").read_bytes())
            elif u.path=="/style.css": self.send_data(200,"text/css; charset=utf-8",(HERE/"style.css").read_bytes())
            elif u.path=="/regions.json": self.send_data(200,"application/json; charset=utf-8",(HERE/"regions.json").read_bytes())
            elif u.path=="/og.svg": self.send_data(200,"image/svg+xml",(HERE/"og.svg").read_bytes())
            elif u.path=="/api/year":
                year=int(q.get("year",[str(dt.date.today().year)])[0])
                if not 2010<=year<=2100: raise ValueError()
                self.json(200,year_data(year))
            elif u.path=="/api/genrank":
                topic=q.get("topic",["cities"])[0]
                if topic not in QUESTIONS: self.json(400,{"error":"지원하지 않는 주제"});return
                self.json(200,genrank(topic))
            elif u.path=="/api/festival": self.json(200,{"events":festival(day),"date":day})
            elif u.path=="/robots.txt": self.send_data(200,"text/plain",b"User-agent: *\nAllow: /\n")
            else: self.json(404,{"error":"찾을 수 없습니다."})
        except (ValueError,RuntimeError,OSError,KeyError,TypeError,AttributeError):
            self.json(503,{"error":"자료 미연동 또는 일시 오류. 방문자 0명을 뜻하지 않습니다."})
if __name__=="__main__":
    host=os.getenv("HOST","127.0.0.1");port=int(os.getenv("PORT","8000"))
    with ThreadingHTTPServer((host,port),Handler) as server:
        print(f"http://{host}:{server.server_port}/",flush=True);server.serve_forever()
