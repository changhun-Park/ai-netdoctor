import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

import requests
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

app = FastAPI(title="AI 넷닥터 분석 서버")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

BASE_DIR = Path(__file__).resolve().parent.parent

SUPABASE_URL = os.getenv("SUPABASE_URL", "https://xqiserrafmkxzssvydrw.supabase.co").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "sb_publishable_KLcDmdZQFmh1RBTjvJf4uw_VUP1p5gx")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite").strip()

FAULT_META = {
    "dhcp": {"name": "IP 주소 자동 할당 실패 (DHCP)", "cat": "유선·무선", "minutes": 10, "level": "쉬움", "auto": "DHCP 리스 갱신 및 임대 풀 점검", "onsite": False},
    "dns": {"name": "도메인 이름 확인 실패 (DNS)", "cat": "서비스", "minutes": 10, "level": "쉬움", "auto": "DNS 캐시 초기화 및 리졸버 전환", "onsite": False},
    "ap_down": {"name": "무선 AP 오프라인", "cat": "무선", "minutes": 20, "level": "보통", "auto": "AP 원격 재부팅", "onsite": True},
    "weak": {"name": "무선 신호 약함·채널 간섭", "cat": "무선", "minutes": 15, "level": "보통", "auto": "채널/출력 자동 최적화", "onsite": False},
    "auth": {"name": "무선 인증 실패 (802.1X·비밀번호)", "cat": "무선", "minutes": 15, "level": "보통", "auto": None, "onsite": False},
    "conflict": {"name": "IP 주소 충돌", "cat": "유선·무선", "minutes": 15, "level": "보통", "auto": "ARP 테이블 갱신 및 충돌 IP 회수", "onsite": False},
    "link": {"name": "유선 연결 끊김 (케이블·포트)", "cat": "유선", "minutes": 20, "level": "보통", "auto": "스위치 포트 리셋(Bounce)", "onsite": True},
    "loop": {"name": "네트워크 루프 (브로드캐스트 폭주)", "cat": "장비", "minutes": 25, "level": "어려움", "auto": "폭주 포트 임시 차단(Err-Disable 해제)", "onsite": True},
    "bandwidth": {"name": "대역폭 포화 (속도 저하)", "cat": "서비스", "minutes": 15, "level": "보통", "auto": "QoS 대역폭 제한 적용", "onsite": False},
    "isp": {"name": "외부 인터넷 회선 장애", "cat": "장비", "minutes": 40, "level": "어려움", "auto": None, "onsite": True},
    "hw": {"name": "네트워크 장비 고장 (전원·과열)", "cat": "장비", "minutes": 60, "level": "어려움", "auto": None, "onsite": True},
    "block": {"name": "사이트 접속 차단 (보안 정책)", "cat": "서비스", "minutes": 10, "level": "쉬움", "auto": None, "onsite": False},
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


import time


def call_gemini(prompt: str) -> dict:
    if not GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY 환경 변수가 설정되지 않았습니다.")

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
            "thinkingConfig": {"thinkingBudget": 0},
        },
    }

    last_err = None
    for attempt in range(3):
        res = requests.post(
    url,
    params={"key": GEMINI_API_KEY},
    json=payload,
    timeout=(5, 15),
)
        if res.ok:
            body = res.json()
            text = (
                body.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            if not text:
                raise RuntimeError("Gemini 응답 텍스트가 비어 있습니다.")
            return json.loads(text)

        last_err = f"Gemini API 오류 ({res.status_code}): {res.text[:300]}"
        if res.status_code in (503, 429) and attempt < 2:
            time.sleep(1.5 * (attempt + 1))
            continue
        raise RuntimeError(last_err)

    raise RuntimeError(last_err or "Gemini 호출 실패")

@app.get("/api/health")
def health():
    return {
        "ok": True,
        "gemini": bool(GEMINI_API_KEY),
        "model": GEMINI_MODEL,
        "supabase": bool(SUPABASE_URL and SUPABASE_KEY),
    }


@app.post("/api/analyze")
def analyze(req: AnalyzeIn):
    message = req.message.strip()[:2000]
    log_lines = [
        l for l in req.log.splitlines()
        if any(k in l.upper() for k in ("ERROR", "WARN", "%LINK", "FAIL", "DHCP", "DNS", "TIMEOUT"))
    ][:80]

    fault_choices = {k: v["name"] for k, v in FAULT_META.items()}
    prompt = f"""당신은 학교 네트워크 유지보수 전문가입니다.
아래 장애 접수 내용을 보고 가장 가능성 높은 장애 유형 하나를 고르세요.
가능한 유형(id: 이름): {json.dumps(fault_choices, ensure_ascii=False)}

[학교/장소] {req.school or "미지정"} / {req.place or "미지정"}
[증상 선택] {", ".join(req.symptoms) or "없음"}
[설명] {message or "없음"}
[로그 오류 줄]
{chr(10).join(log_lines) or "없음"}

반드시 아래 JSON 형식으로만 답하세요:
{{
  "fault_id": "위 id 중 하나",
  "confidence": 85,
  "cause": "비전문가용 원인 설명 2문장",
  "steps": ["교사도 따라 할 수 있는 해결 단계 1", "해결 단계 2"],
  "evidence": ["판단 근거 키워드1", "판단 근거 키워드2"]
}}"""

    try:
        ai = call_gemini(prompt)
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))

    fault_id = ai.get("fault_id")
    if fault_id not in FAULT_META:
        fault_id = "dhcp" if "DHCP" in (message + "\n".join(log_lines)).upper() else "bandwidth"

    meta = FAULT_META[fault_id]
    try:
        conf = max(1, min(99, int(ai.get("confidence", 80))))
    except (TypeError, ValueError):
        conf = 80

    cause = str(ai.get("cause") or "네트워크 경로 또는 설정 점검이 필요한 상태입니다.").strip()
    steps = ai.get("steps")
    if not isinstance(steps, list) or not steps:
        steps = [
            "해당 교실/구역의 AP 또는 스위치 전원 및 케이블 연결 상태를 확인합니다.",
            "단말기 Wi-Fi 또는 랜선을 껐다가 다시 연결해 IP 할당 상태를 확인합니다.",
        ]
    else:
        steps = [str(s) for s in steps[:6]]

    evidence = ai.get("evidence")
    if not isinstance(evidence, list) or not evidence:
        evidence = req.symptoms or (log_lines[:2] if log_lines else [fault_id])
    else:
        evidence = [str(ev) for ev in evidence[:5]]

    candidate = {
        "id": fault_id,
        "name": meta["name"],
        "cat": meta["cat"],
        "confidence": conf,
        "minutes": meta["minutes"],
        "level": meta["level"],
        "cause": cause,
        "evidence": evidence,
        "steps": steps,
        "auto": meta["auto"],
        "onsite": meta["onsite"],
    }

    return {
        "matched": True,
        "engine": "server",
        "candidates": [candidate],
    }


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


@app.get("/")
def serve_index():
    index_file = BASE_DIR / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return {"ok": True, "message": "AI 넷닥터 API 서버 실행 중"}


if BASE_DIR.exists():
    app.mount("/", StaticFiles(directory=str(BASE_DIR), html=True), name="static")
