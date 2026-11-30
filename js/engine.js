/* =========================================================
   engine.js — 장애 분석 엔진
   1) CONFIG.API_BASE 가 있으면 FastAPI 서버(/api/analyze)에 요청 → OpenAI 분석
   2) 없거나 실패하면 브라우저 안의 지식 기반 + 범용 이상 탐지 엔진으로 분석
   ========================================================= */
(function () {
  const isAscii = (s) => /^[\x00-\x7f]+$/.test(s);

  // 짧은 영문 키워드("ap", "lan")는 단어 단위로만 찾기 — "apipa" 안의 "ap"가 잡히지 않도록
  function hasKey(text, key) {
    if (!key) return false;
    const k = String(key).toLowerCase().trim();
    if (!k) return false;
    if (isAscii(k) && k.length <= 3) {
      return new RegExp("(^|[^a-z0-9])" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)").test(text);
    }
    return text.includes(k);
  }

  function faultsList() {
    return Array.isArray(window.FAULTS) ? window.FAULTS : [];
  }

  function findFaultByPattern(regex, fallbackId = "", fallbackName = "", fallbackKeys = []) {
    const faults = faultsList();
    const matched = faults.find((f) => regex.test(`${f.id || ""} ${f.name || ""} ${(f.keys || []).join(" ")}`));
    if (matched) return matched;
    if (fallbackId) {
      const byId = faults.find((f) => f.id === fallbackId);
      if (byId) return byId;
    }
    return {
      id: fallbackId || "general_anomaly",
      name: fallbackName || "네트워크 장비 이상 로그",
      cat: "장비",
      level: "중간",
      minutes: 25,
      onsite: true,
      cause: "로그에서 비정상 상태 변화 또는 반복 이벤트가 감지되었습니다. 해당 인터페이스, 전원, 회선 및 설정 상태를 점검하세요.",
      steps: [
        "해당 로그가 발생한 인터페이스·포트·장비 상태와 연결 케이블을 확인합니다.",
        "동일 메시지가 짧은 간격으로 반복되는지(플랩/루프/전원 불안정) 확인합니다.",
        "장비 상태(전원, 온도, 트래픽, 인증/IP 할당)를 점검하고 필요 시 포트 리셋 또는 현장 점검을 진행합니다.",
      ],
      keys: fallbackKeys,
    };
  }

  function detectHeuristicFault(line) {
    const t = String(line || "").toLowerCase();
    if (!t) return null;

    if (/powered\s+off|power\s+denied|poe|pd\s+is\s+powered|power\s+budget|over\s*current|전원/i.test(t)) {
      return findFaultByPattern(/poe|전원|pd|power/i, "poe_power", "PoE 전원 공급 이상", ["poe", "pd", "powered off", "powered on", "power"]);
    }
    if (/err-?disable|bpdu\s*guard|storm\s*control|loop|stp|spanning.?tree|mac\s*flap|루프/i.test(t)) {
      return findFaultByPattern(/loop|루프|stp|bpdu|storm|flap/i, "loop_storm", "루프·포트 차단(err-disable) 의심", ["err-disable", "bpdu", "loop", "storm", "flap"]);
    }
    if (/link\s*(down|flap)|line\s*protocol.*down|interface.*down|port.*down|sfp|transceiver|crc|duplex|단선|링크/i.test(t)) {
      return findFaultByPattern(/link|down|포트|케이블|단선|인터페이스|sfp/i, "link_down", "인터페이스·링크 다운 이상", ["link down", "line protocol", "down", "sfp", "crc"]);
    }
    if (/dhcp|ip\s*conflict|duplicate\s*address|arp|dns|gateway|unreachable|timeout|ip\s*할당/i.test(t)) {
      return findFaultByPattern(/dhcp|ip|dns|gateway|timeout|arp/i, "ip_dhcp", "IP·DHCP·연결 타임아웃 이상", ["dhcp", "ip conflict", "timeout", "dns", "unreachable"]);
    }
    if (/auth|802\.1x|radius|dot1x|eap|wpa|psk|login\s*fail|permission\s*denied|인증/i.test(t)) {
      return findFaultByPattern(/auth|인증|radius|802\.1x|wpa|denied/i, "auth_fail", "인증·접근 제어 실패", ["auth", "radius", "802.1x", "wpa", "denied"]);
    }
    if (/temp|thermal|overheat|fan\s*(fail|down)|cpu\s*high|memory|온도|과열|팬/i.test(t)) {
      return findFaultByPattern(/temp|온도|과열|fan|cpu|memory|hw/i, "hw_thermal", "장비 온도·팬·리소스 이상", ["temp", "thermal", "overheat", "fan", "cpu"]);
    }
    if (/bgp|ospf|route|routing|vpn|isp|wan|회선|게이트웨이/i.test(t)) {
      return findFaultByPattern(/isp|회선|route|routing|bgp|ospf|wan/i, "wan_routing", "회선·라우팅 장애 의심", ["bgp", "ospf", "route", "wan", "isp"]);
    }
    if (/\b(error|err|crit|critical|fail|failed|failure|fatal|alert|emerg|down|drop|dropped|reject|refused|reset|flap|fault|invalid|corrupt)\b/i.test(t)) {
      return findFaultByPattern(/error|장애|오류|fail|down/i, "general_anomaly", "미분류 장애·오류 로그", ["error", "fail", "down", "drop", "timeout"]);
    }
    return null;
  }

  /** 텍스트에서 장애 유형별 점수 계산 */
  function scoreText(text) {
    const raw = String(text || "");
    const t = raw.toLowerCase();
    const scores = {};
    const hits = {};

    for (const f of faultsList()) {
      for (const k of f.keys || []) {
        if (hasKey(t, k)) {
          const cleanKey = String(k).trim();
          scores[f.id] = (scores[f.id] || 0) + (cleanKey.length >= 6 ? 3 : 2);
          (hits[f.id] = hits[f.id] || []).push(cleanKey);
        }
      }
    }

    // 로그/문구 안에 이상 패턴이 있는데 FAULTS 키워드 점수가 비어 있으면 휴리스틱 보완
    if (!Object.keys(scores).length && t.trim()) {
      const lines = raw.split(/\r?\n/).filter((l) => l.trim() && !/^\s*--More--\s*$/i.test(l));
      for (const line of lines) {
        const hFault = detectHeuristicFault(line);
        if (hFault) {
          scores[hFault.id] = (scores[hFault.id] || 0) + 2;
          (hits[hFault.id] = hits[hFault.id] || []).push(hFault.name);
        }
      }
    }

    return { scores, hits };
  }

  /** 장애 진단: 메시지 + 선택한 증상 + (선택) 로그 */
  function diagnoseLocal({ message, symptoms = [], log = "" }) {
    const { scores, hits } = scoreText(message);

    // 증상 버튼 가중치
    (symptoms || []).forEach((label) => {
      const s = (window.SYMPTOMS || []).find((x) => x.label === label);
      if (s) {
        (s.hit || []).forEach((id, i) => {
          scores[id] = (scores[id] || 0) + (i === 0 ? 5 : 3);
          (hits[id] = hits[id] || []).push("증상: " + label);
        });
      }
    });

    // 로그 가중치
    if (log) {
      const analyzed = analyzeLog(log);
      analyzed.issues.forEach((iss) => {
        scores[iss.id] = (scores[iss.id] || 0) + Math.min(6, iss.count * 1.5 + (iss.error ? 2 : 0));
        (hits[iss.id] = hits[iss.id] || []).push("로그 " + iss.count + "건");
      });
      if (!analyzed.issues.length && analyzed.rows.length) {
        const fallbackLine = analyzed.rows.find((r) => r.level !== "INFO") || analyzed.rows[0];
        const hFault = detectHeuristicFault(fallbackLine?.text || log) || findFaultByPattern(/./, "general_anomaly", "미분류 장애·오류 로그");
        scores[hFault.id] = (scores[hFault.id] || 0) + 2;
        (hits[hFault.id] = hits[hFault.id] || []).push("로그 " + analyzed.rows.length + "줄");
      }
    }

    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    if (!ranked.length) return { matched: false, candidates: [] };

    const exps = ranked.map(([, s]) => Math.exp(s / 2));
    const sum = exps.reduce((a, b) => a + b, 0);
    const candidates = ranked.slice(0, 3).map(([id, s], i) => {
      const f =
        faultsList().find((x) => x.id === id) ||
        detectHeuristicFault(`${id} ${message} ${log}`) ||
        findFaultByPattern(/./, id, "네트워크 이상 징후");
      const share = exps[i] / sum;
      const conf = i === 0 ? Math.min(97, Math.round(30 + 50 * share + Math.min(17, s * 2.2))) : Math.round(share * 100);
      return {
        ...f,
        score: s,
        confidence: Math.max(conf, 5),
        evidence: [...new Set(hits[id] || [])].slice(0, 5),
      };
    });

    if (ranked[0][1] < 3) candidates[0].confidence = Math.min(candidates[0].confidence, 58);
    return { matched: true, candidates, engine: "local" };
  }

  /** 서버(FastAPI + OpenAI)가 설정돼 있으면 서버로, 아니면 로컬 엔진으로 */
  async function diagnose(input) {
    const base = (window.CONFIG && window.CONFIG.API_BASE) || "";
    if (base) {
      try {
        const res = await fetch(base.replace(/\/$/, "") + "/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + (window.Auth?.token() || "") },
          body: JSON.stringify(input),
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        const f = faultsList().find((x) => x.id === data.fault_id);
        if (f) {
          const local = diagnoseLocal(input);
          const others = (local.candidates || []).filter((c) => c.id !== f.id).slice(0, 2);
          return {
            matched: true,
            engine: "server",
            candidates: [
              {
                ...f,
                cause: data.cause || f.cause,
                steps: data.steps?.length ? data.steps : f.steps,
                confidence: Math.round(data.confidence || 80),
                evidence: data.evidence || ["OpenAI 분석"],
              },
              ...others,
            ],
          };
        }
      } catch (e) {
        console.warn("서버 분석 실패, 로컬 엔진으로 전환:", e.message);
      }
    }
    return diagnoseLocal(input);
  }

  /** 로그 분석: 줄 단위로 시간·등급·장애 유형을 뽑아냄 */
  function analyzeLog(text) {
    const lines = (text || "").split(/\r?\n/).filter((l) => l.trim() && !/^\s*--More--\s*$/i.test(l));
    const rows = [];
    const byId = {};
    const counts = { ERROR: 0, WARN: 0, INFO: 0 };

    const poeOffCount = lines.filter((l) => /powered\s+off|power\s+denied|poe.*err|poe.*fail|전원\s*차단/i.test(l)).length;
    const poeOnCount = lines.filter((l) => /powered\s+on|전원\s*공급/i.test(l)).length;
    const isPoeFlap = poeOffCount >= 2 || (poeOffCount >= 1 && poeOnCount >= 2);

    // 동일/유사 메시지 반복 여부 체크
    const normCounts = {};
    for (const l of lines) {
      const norm = l.toLowerCase().replace(/\d+/g, "#").trim();
      normCounts[norm] = (normCounts[norm] || 0) + 1;
    }

    lines.forEach((line, i) => {
      const low = line.toLowerCase();
      const norm = low.replace(/\d+/g, "#").trim();
      const isRepeated = (normCounts[norm] || 0) >= 3;

      let level = "INFO";
      if (/\b(error|err|crit|critical|fail|failed|failure|fatal|alert|emerg|refused)\b|%[a-z_]+-[0-3]-|err-?disable/i.test(line)) {
        level = "ERROR";
      } else if (
        /\b(warn|warning|down|drop|dropped|timeout|denied|conflict|flap|reset|fault|invalid|corrupt)\b|%[a-z_]+-4-|powered\s+off/i.test(line) ||
        (isPoeFlap && /powered\s+on/i.test(line)) ||
        (isRepeated && /link|port|interface|poe|power|bpdu|loop|auth|dhcp|arp|dns|route/i.test(low))
      ) {
        level = "WARN";
      }

      const tm = line.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
      const time = tm ? tm[1].padStart(2, "0") + ":" + tm[2] : "";

      let fault = null;
      let best = 0;
      for (const f of faultsList()) {
        let s = 0;
        for (const k of f.keys || []) if (hasKey(low, k)) s += String(k).trim().length >= 6 ? 3 : 2;
        if (s > best) { best = s; fault = f; }
      }

      if (!fault) {
        fault = detectHeuristicFault(line);
      }

      if (fault && level === "INFO") {
        level = "WARN";
      }

      counts[level]++;
      if (fault) {
        const b = (byId[fault.id] = byId[fault.id] || { id: fault.id, name: fault.name, count: 0, error: false, first: time, last: time });
        b.count++;
        b.last = time || b.last;
        if (level === "ERROR" || poeOffCount >= 3) b.error = true;
      }

      rows.push({
        n: i + 1,
        time,
        level,
        text: line,
        fault: fault ? fault.name : "",
        faultId: fault ? fault.id : "",
      });
    });

    const issues = Object.values(byId).sort((a, b) => (b.error - a.error) || (b.count - a.count));
    const buckets = {};
    rows.forEach((r) => {
      if (!r.time) return;
      const key = r.time.slice(0, 4) + "0";
      buckets[key] = buckets[key] || { ERROR: 0, WARN: 0, INFO: 0 };
      buckets[key][r.level]++;
    });

    return { total: rows.length, counts, rows, issues, buckets };
  }

  window.Engine = { diagnose, diagnoseLocal, analyzeLog };
})();