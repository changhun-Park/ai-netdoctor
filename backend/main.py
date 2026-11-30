import json
import os
import uuid
from datetime import datetime, timezone

import requests
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="AI 넷닥터 분석 서버")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

SUPABASE_URL = os.getenv("SUPABASE_URL", "https://xqiserrafmkxzssvydrw.supabase.co").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "sb_publishable_KLcDmdZQFmh1RBTjvJf4uw_VUP1p5gx")

FAULT_IDS = {
    "dhcp": "IP 주소 자동 할당 실패 (DHCP)",
    "dns": "도메인 이름 확인 실패 (DNS)",
    "ap_down": "무선 AP 오프라인",
    "weak": "무선 신호 약함·채널 간섭",
    "auth": "무선 인증 실패 (802.1X·비밀번호)",
    "conflict": "IP 주소 충돌",
    "link": "유선 연결 끊김 (케이블·포트)",
    "loop": "네트워크 루프 (브로드캐스트 폭주)",
    "bandwidth": "대역폭 포화 (속도 저하)",
    "isp": "외부 인터넷 회선 장애",
    "hw": "네트워크 장비 고장 (전원·과열)",
    "block": "사이트 접속 차단 (보안 정책)",
}


def sb_headers() -> dict:
    return {
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }


def sb_request(method: str, table: str, params: dict | None = None, payload=None):
    url = f"{SUPABASE_URL}/rest/v1/{table}"
    res = requests.request(method, url, headers=sb_headers(), params=params, json=payload, timeout=10)
    if not res.ok:
        raise HTTPException(status_code=res.status_code, detail=res.text)
    return res.json() if res.text else []


class AnalyzeIn(BaseModel):
    message: str = ""
    symptoms: list[str] = []
    log: str = ""
    school: str = ""
    place: str = ""
    by: str = "교사"


class RecordIn(BaseModel):
    id: str | None = None
    date: str | None = None
    school: str = ""
    place: str = ""
    faultId: str = "unknown"
    faultName: str = "원인 미상"
    message: str = ""
    status: str = "진행 중"
    minutes: int | None = None
    confidence: int = 0
    by: str = "교사"
    ticket: str | None = None
    tel: str | None = None


class RecordPatch(BaseModel):
    status: str | None = None
    minutes: int | None = None
    ticket: str | None = None
    tel: str | None = None
    faultId: str | None = None
    faultName: str | None = None
    message: str | None = None
    confidence: int | None = None


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "openai": bool(os.getenv("OPENAI_API_KEY")),
        "supabase": bool(SUPABASE_URL and SUPABASE_KEY),
    }


@app.post("/api/analyze")
def analyze(req: AnalyzeIn):
    message = req.message.strip()[:2000]
    log_lines = [l for l in req.log.splitlines() if any(k in l.upper() for k in ("ERROR", "WARN", "%LINK", "FAIL"))][:80]

    from openai import OpenAI

    client = OpenAI()
    prompt = f"""당신은 학교 네트워크 유지보수 전문가입니다.
아래 장애 접수 내용을 보고 가장 가능성 높은 장애 유형 하나를 고르세요.
가능한 유형(id: 이름): {json.dumps(FAULT_IDS, ensure_ascii=False)}

[증상 선택] {", ".join(req.symptoms) or "없음"}
[설명] {message or "없음"}
[로그 오류 줄]
{chr(10).join(log_lines) or "없음"}

JSON으로만 답하세요:
{{"fault_id": "위 id 중 하나", "confidence": 0~100 정수, "cause": "비전문가용 원인 설명 2문장",
  "steps": ["교사도 따라 할 수 있는 해결 단계", "..."], "evidence": ["판단 근거 키워드", "..."]}}"""

    res = client.chat.completions.create(
        model=os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
        messages=[{"role": "user", "content": prompt}],
        response_format={"type": "json_object"},
        temperature=0.2,
    )
    data = json.loads(res.choices[0].message.content)
    if data.get("fault_id") not in FAULT_IDS:
        data["fault_id"] = "bandwidth"
        data["confidence"] = min(int(data.get("confidence", 40)), 40)

    fault_id = data["fault_id"]
    fault_name = FAULT_IDS.get(fault_id, "원인 미상")
    conf = int(data.get("confidence", 80))

    try:
        sb_request(
            "POST",
            "incident_records",
            payload={
                "id": "R" + uuid.uuid4().hex[:8],
                "date": datetime.now(timezone.utc).isoformat(),
                "school": req.school,
                "place": req.place,
                "fault_id": fault_id,
                "fault_name": fault_name,
                "message": message or ", ".join(req.symptoms),
                "status": "진행 중",
                "minutes": None,
                "confidence": conf,
                "by_role": req.by or "교사",
                "ticket": None,
                "tel": None,
            },
        )
    except Exception:
        pass

    return data


@app.get("/api/records")
def list_records():
    rows = sb_request("GET", "incident_records", params={"select": "*", "order": "date.desc"})
    return [
        {
            "id": r["id"],
            "date": r["date"],
            "school": r["school"],
            "place": r["place"],
            "faultId": r["fault_id"],
            "faultName": r["fault_name"],
            "message": r.get("message") or "",
            "status": r.get("status") or "진행 중",
            "minutes": r.get("minutes"),
            "confidence": r.get("confidence") if r.get("confidence") is not None else 0,
            "by": r.get("by_role") or "교사",
            "ticket": r.get("ticket"),
            "tel": r.get("tel"),
        }
        for r in rows
    ]


@app.post("/api/records")
def create_record(rec: RecordIn):
    row = {
        "id": rec.id or ("R" + uuid.uuid4().hex[:8]),
        "date": rec.date or datetime.now(timezone.utc).isoformat(),
        "school": rec.school,
        "place": rec.place,
        "fault_id": rec.faultId,
        "fault_name": rec.faultName,
        "message": rec.message,
        "status": rec.status,
        "minutes": rec.minutes,
        "confidence": rec.confidence,
        "by_role": rec.by,
        "ticket": rec.ticket,
        "tel": rec.tel,
    }
    created = sb_request("POST", "incident_records", payload=row)
    return created[0] if isinstance(created, list) and created else row


@app.patch("/api/records/{record_id}")
def patch_record(record_id: str, patch: RecordPatch):
    col_map = {
        "status": "status",
        "minutes": "minutes",
        "ticket": "ticket",
        "tel": "tel",
        "faultId": "fault_id",
        "faultName": "fault_name",
        "message": "message",
        "confidence": "confidence",
    }
    raw = patch.model_dump(exclude_unset=True)
    db_patch = {col_map[k]: v for k, v in raw.items() if k in col_map}
    updated = sb_request("PATCH", "incident_records", params={"id": f"eq.{record_id}"}, payload=db_patch)
    return updated[0] if isinstance(updated, list) and updated else {"ok": True}


@app.delete("/api/records/{record_id}")
def delete_record(record_id: str):
    sb_request("DELETE", "incident_records", params={"id": f"eq.{record_id}"})
    return {"ok": True}


@app.get("/api/bootstrap")
def get_bootstrap():
    faults = sb_request("GET", "faults", params={"select": "*"})
    symptoms = sb_request("GET", "symptoms", params={"select": "*", "order": "sort_order.asc.nullslast,id.asc"})
    schools = sb_request("GET", "schools", params={"select": "*", "order": "id.asc"})
    places = sb_request("GET", "places", params={"select": "*", "order": "id.asc"})
    notices = sb_request("GET", "notices", params={"select": "*", "order": "id.desc"})
    return {
        "faults": faults,
        "symptoms": [
            {"id": s["id"], "label": s["label"], "hit": s.get("hit") or [], "sort_order": s.get("sort_order")}
            for s in symptoms
        ],
        "schools": [s["name"] for s in schools],
        "places": [p["name"] for p in places],
        "notices": [{"id": n["id"], "date": n["notice_date"], "title": n["title"]} for n in notices],
    }

from pathlib import Path
from fastapi.staticfiles import StaticFiles

ROOT_DIR = Path(__file__).resolve().parent.parent
app.mount("/", StaticFiles(directory=str(ROOT_DIR), html=True), name="static")
