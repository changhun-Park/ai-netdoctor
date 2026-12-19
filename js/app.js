/* =========================================================
   app.js — 화면 이동(라우터), 로그인, 각 화면 기능
   화면 주소: #home #diagnose #logs #guides #history #dashboard #login
   ========================================================= */
{
  /* ---------- 공통 도구 ---------- */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const fmt = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 브라우저 저장소 (막혀 있으면 메모리에 보관)
  const mem = {};
  const store = {
    get(k, def) { try { const v = localStorage.getItem("nd_" + k); return v ? JSON.parse(v) : def; } catch { return k in mem ? mem[k] : def; } },
    set(k, v) { try { localStorage.setItem("nd_" + k, JSON.stringify(v)); } catch { mem[k] = v; } },
    del(k) { try { localStorage.removeItem("nd_" + k); } catch { delete mem[k]; } },
  };

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toast.tm);
    toast.tm = setTimeout(() => t.classList.add("hidden"), 2600);
  }
  function openModal(html) { $("#modalBody").innerHTML = html; $("#modal").classList.remove("hidden"); $("#modalX").focus(); }
  function closeModal() { $("#modal").classList.add("hidden"); }
  $("#modalX").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

  const STATUS = {
    "자동 복구": "ok", "가이드 해결": "info", "출동 요청": "bad", "진행 중": "warn",
  };
  const statusPill = (s) => `<span class="pill ${STATUS[s] || "gray"}">${esc(s)}</span>`;
  const faultById = (id) => (window.FAULTS || []).find((f) => f.id === id);

  /* ---------- 로그인 (데모 계정, 실제 서비스에서는 FastAPI + JWT) ---------- */
  const USERS = [
    { id: "teacher", pw: "1234", name: "교직원", role: "teacher", school: "" },
    { id: "admin", pw: "admin1234", name: "유지보수 관리자", role: "admin", school: "" },
  ];
  const Auth = {
    user: () => store.get("user", null),
    token: () => store.get("user", null)?.token || "",
    login(id, pw, role) {
      const u = USERS.find((x) => x.id === id && x.pw === pw && x.role === role);
      if (!u) return null;
      const payload = btoa(unescape(encodeURIComponent(JSON.stringify({ sub: u.id, role: u.role, exp: Date.now() + 3600e3 }))));
      const user = { id: u.id, name: u.name, role: u.role, school: u.school, token: "eyJhbGciOiJIUzI1NiJ9." + payload + ".demo" };
      store.set("user", user);
      return user;
    },
    logout() { store.del("user"); },
  };
  window.Auth = Auth;

  function renderWho() {
    const u = Auth.user();
    $("#who").innerHTML = u
      ? `<span class="name">${esc(u.name)}</span><button class="btn ghost sm" id="logoutBtn">로그아웃</button>`
      : `<a class="btn primary sm" href="#login">로그인</a>`;
    if (u) $("#logoutBtn").onclick = () => { Auth.logout(); renderWho(); toast("로그아웃했습니다"); go("home"); };
  }

  /* ---------- 장애 이력 데이터 (Supabase / FastAPI 연동) ---------- */
  const SB = {
    enabled() {
      return Boolean(window.CONFIG?.SUPABASE_REST_URL && window.CONFIG?.SUPABASE_KEY);
    },
    url(table) {
      const base = String(window.CONFIG.SUPABASE_REST_URL).replace(/\/+$/, "");
      return `${base}/${table}`;
    },
    headers(prefer = "return=representation") {
      return {
        apikey: window.CONFIG.SUPABASE_KEY,
        Authorization: `Bearer ${window.CONFIG.SUPABASE_KEY}`,
        "Content-Type": "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
      };
    },
    toDbRecord(rec) {
      return {
        id: rec.id,
        date: rec.date || new Date().toISOString(),
        school: rec.school || "",
        place: rec.place || "",
        fault_id: rec.faultId ?? rec.fault_id ?? "unknown",
        fault_name: rec.faultName ?? rec.fault_name ?? "원인 미상",
        message: rec.message ?? "",
        status: rec.status || "진행 중",
        minutes: rec.minutes ?? null,
        confidence: Number.isFinite(+rec.confidence) ? +rec.confidence : 0,
        by_role: rec.by ?? rec.by_role ?? "교사",
        ticket: rec.ticket ?? null,
        tel: rec.tel ?? null,
      };
    },
    fromDbRecord(r) {
      return {
        id: r.id,
        date: r.date,
        school: r.school,
        place: r.place,
        faultId: r.fault_id,
        faultName: r.fault_name,
        message: r.message || "",
        status: r.status || "진행 중",
        minutes: r.minutes ?? null,
        confidence: r.confidence ?? 0,
        by: r.by_role || "교사",
        ...(r.ticket ? { ticket: r.ticket } : {}),
        ...(r.tel ? { tel: r.tel } : {}),
      };
    },
    async req(method, table, { query = "", body = null, prefer = "return=representation" } = {}) {
      const res = await fetch(SB.url(table) + query, {
        method,
        headers: SB.headers(prefer),
        body: body != null ? JSON.stringify(body) : null,
      });
      if (!res.ok) throw new Error(`Supabase ${method} ${table} HTTP ${res.status}`);
      const txt = await res.text();
      return txt ? JSON.parse(txt) : [];
    },
  };

  function apiBase() {
    return (window.CONFIG?.API_BASE || "").trim().replace(/\/+$/, "");
  }

  const Records = {
    all() {
      const r = store.get("records", []);
      Records.sync().catch(() => { });
      return Array.isArray(r) ? r : [];
    },
    async sync() {
      try {
        if (apiBase()) {
          const res = await fetch(`${apiBase()}/api/records`);
          if (!res.ok) throw new Error("API records failed");
          const rows = await res.json();
          if (Array.isArray(rows)) {
            store.set("records", rows);
            return rows;
          }
        }
        if (SB.enabled()) {
          const rows = await SB.req("GET", "incident_records", { query: "?select=*&order=date.desc" });
          if (Array.isArray(rows)) {
            const mapped = rows.map(SB.fromDbRecord);
            store.set("records", mapped);
            return mapped;
          }
        }
      } catch (e) {
        console.warn("이력 동기화 폴백:", e.message);
      }
      return store.get("records", []);
    },
    add(rec) {
      const list = Records.all();
      list.unshift(rec);
      store.set("records", list);
      (async () => {
        try {
          if (apiBase()) {
            await fetch(`${apiBase()}/api/records`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(rec),
            });
            return;
          }
          if (SB.enabled()) {
            await SB.req("POST", "incident_records", { body: SB.toDbRecord(rec) });
          }
        } catch (e) {
          console.warn("이력 저장 폴백:", e.message);
        }
      })();
    },
    update(id, patch) {
      const list = Records.all();
      const i = list.findIndex((x) => x.id === id);
      if (i > -1) {
        Object.assign(list[i], patch);
        store.set("records", list);
      }
      (async () => {
        try {
          if (apiBase()) {
            await fetch(`${apiBase()}/api/records/${encodeURIComponent(id)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(patch),
            });
            return;
          }
          if (SB.enabled()) {
            const dbPatch = {};
            if ("status" in patch) dbPatch.status = patch.status;
            if ("minutes" in patch) dbPatch.minutes = patch.minutes;
            if ("ticket" in patch) dbPatch.ticket = patch.ticket;
            if ("tel" in patch) dbPatch.tel = patch.tel;
            if ("faultId" in patch) dbPatch.fault_id = patch.faultId;
            if ("faultName" in patch) dbPatch.fault_name = patch.faultName;
            if ("message" in patch) dbPatch.message = patch.message;
            if ("confidence" in patch) dbPatch.confidence = patch.confidence;
            await SB.req("PATCH", "incident_records", {
              query: `?id=eq.${encodeURIComponent(id)}`,
              body: dbPatch,
            });
          }
        } catch (e) {
          console.warn("이력 수정 폴백:", e.message);
        }
      })();
    },
    remove(id) {
      store.set("records", Records.all().filter((x) => x.id !== id));
      (async () => {
        try {
          if (apiBase()) {
            await fetch(`${apiBase()}/api/records/${encodeURIComponent(id)}`, { method: "DELETE" });
            return;
          }
          if (SB.enabled()) {
            await SB.req("DELETE", "incident_records", { query: `?id=eq.${encodeURIComponent(id)}` });
          }
        } catch (e) {
          console.warn("이력 삭제 폴백:", e.message);
        }
      })();
    },
  };

  /* ---------- 학교 목록 (Supabase schools 연동) ---------- */
  const Schools = {
    all() {
      const saved = store.get("schools", null);
      if (Array.isArray(saved)) {
        window.SCHOOLS = saved;
        return saved;
      }
      return Array.isArray(window.SCHOOLS) ? window.SCHOOLS : [];
    },
    async sync() {
      try {
        if (apiBase()) {
          const res = await fetch(`${apiBase()}/api/bootstrap`);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.schools)) {
              window.SCHOOLS = data.schools;
              store.set("schools", data.schools);
              return data.schools;
            }
          }
        }
        if (SB.enabled()) {
          const rows = await SB.req("GET", "schools", { query: "?select=*&order=id.asc" });
          if (Array.isArray(rows)) {
            const names = rows.map((r) => r.name).filter(Boolean);
            window.SCHOOLS = names;
            store.set("schools", names);
            return names;
          }
        }
      } catch (e) {
        console.warn("학교 목록 동기화 폴백:", e.message);
      }
      return Schools.all();
    },
    async add(name) {
      const clean = String(name || "").trim();
      if (!clean) return { ok: false, reason: "empty" };
      const list = [...Schools.all()];
      if (list.includes(clean)) {
        return { ok: false, reason: "duplicate" };
      }
      list.push(clean);
      window.SCHOOLS = list;
      store.set("schools", list);

      try {
        if (SB.enabled()) {
          await SB.req("POST", "schools", { body: { name: clean } });
        }
      } catch (e) {
        console.warn("학교 DB 저장 실패(로컬 반영됨):", e.message);
      }
      return { ok: true, name: clean };
    },
  };

  /* ---------- 학교별 장비/교실 목록 (devices 테이블 연동) ---------- */
  const FLOOR_SWITCH = {
    "1층": { id: "f1", label: "1층 라인", y: 130, baseX: 390 },
    "2층": { id: "f2", label: "2층 라인", y: 265, baseX: 390 },
    "3층": { id: "f3", label: "3층 라인", y: 400, baseX: 390 },
  };
  const SWITCH_TO_FLOOR = {
    f1: "1층",
    f2: "2층",
    f3: "3층",
  };

  function resolveSchoolName(school = "") {
    const clean = String(school || "").trim();
    if (clean) return clean;
    const saved = store.get("active_school", "");
    if (saved) return saved;
    const list = Schools.all();
    return list[0] || "";
  }

  function nextDeviceNumber(prefix, extraList) {
    const re = new RegExp(`^${prefix}-(\\d+)`, "i");
    let maxN = 0;
    for (const d of extraList || []) {
      const m = String(d.code || d.label || "").match(re);
      if (m) maxN = Math.max(maxN, +m[1]);
    }
    return maxN + 1;
  }

  function resolveDeviceNumber(customNum, prefix, extraList) {
    const raw = String(customNum ?? "").trim();
    if (!raw) return { ok: true, num: nextDeviceNumber(prefix, extraList) };
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 9999) {
      return { ok: false, reason: "bad_num" };
    }
    const targetCode = `${prefix}-${n}`.toLowerCase();
    const dup = (extraList || []).some((d) => String(d.code || "").toLowerCase() === targetCode);
    if (dup) return { ok: false, reason: "dup_num", code: `${prefix}-${n}` };
    return { ok: true, num: n };
  }

  function parseDeviceFromPlaceName(name) {
    const raw = String(name || "").trim();
    const m = raw.match(/^(PoE-\d+|AP-\d+)\s*(?:\(([^)]+)\)|(.+))?$/i);
    if (!m) return null;
    const code = m[1].toUpperCase();
    const isPoe = code.startsWith("POE-");
    const placeName = (m[2] || m[3] || "").trim().replace(/^\((.*)\)$/, "$1").trim() || code;
    const floorMatch = raw.match(/([1-3]층)/);
    const floor = floorMatch ? floorMatch[1] : "";
    return {
      id: "db_dev_" + raw,
      code,
      device: isPoe ? "PoE 스위치" : "무선 AP",
      place: placeName,
      rawName: raw,
      label: placeName && placeName !== code ? `${code} ${placeName}` : code,
      floor,
      big: isPoe,
      fromDb: true,
    };
  }

  function parsePoeFromPlaceName(name) {
    const parsed = parseDeviceFromPlaceName(name);
    return parsed && parsed.device === "PoE 스위치" ? parsed : null;
  }

  function getPoeSwitches(extraList, schoolPlaces = []) {
    const fromExtra = (extraList || []).filter((d) => d.device === "PoE 스위치");
    const existingLabels = new Set(fromExtra.map((d) => String(d.label || d.code || "").toLowerCase()));
    const fromPlaces = [];
    for (const p of schoolPlaces || []) {
      const parsed = parsePoeFromPlaceName(p);
      if (parsed && !existingLabels.has(parsed.label.toLowerCase())) {
        fromPlaces.push(parsed);
      }
    }
    return [...fromExtra, ...fromPlaces];
  }

  function getPlacesMap() {
    return store.get("places_by_school", {}) || {};
  }

  function setPlacesForSchool(school, list) {
    const map = { ...getPlacesMap() };
    map[school] = list;
    store.set("places_by_school", map);
    window.PLACES = list;
  }

  function getExtraMap() {
    return store.get("extra_stations_by_school", {}) || {};
  }

  function setExtraForSchool(school, list) {
    const map = { ...getExtraMap() };
    map[school] = list;
    store.set("extra_stations_by_school", map);
  }

  const Places = {
    all(school = "") {
      const sc = resolveSchoolName(school);
      if (!sc) return [];
      const map = getPlacesMap();
      if (Array.isArray(map[sc])) {
        window.PLACES = map[sc];
        return map[sc];
      }
      return [];
    },
    devices(school = "") {
      const sc = resolveSchoolName(school);
      if (!sc) return [];
      const map = getExtraMap();
      if (Array.isArray(map[sc])) return map[sc];
      return [];
    },
    async sync(school = "") {
      const sc = resolveSchoolName(school);
      if (!sc) return [];
      try {
        if (SB.enabled()) {
          const rows = await SB.req("GET", "devices", {
            query: `?select=id,name,school,device_type,code,floor,parent_poe&school=eq.${encodeURIComponent(sc)}&order=id.asc`,
          });
          if (Array.isArray(rows)) {
            const names = rows.map((r) => r.name).filter(Boolean);
            setPlacesForSchool(sc, names);

            const restored = [];
            rows.forEach((r, idx) => {
              const parsed = parseDeviceFromPlaceName(r.name);
              const devType = r.device_type === "poe" || r.device_type === "ap"
                ? (r.device_type === "poe" ? "PoE 스위치" : "무선 AP")
                : (parsed?.device || null);
              if (!devType) return;

              const code = (r.code || parsed?.code || "").toUpperCase();
              const cleanName = String(r.name || "")
                .replace(/^(PoE-\d+|AP-\d+)\s*/i, "")
                .replace(/^\((.*)\)$/, "$1")
                .trim() || parsed?.place || code;
              const floor = r.floor || parsed?.floor || "2층";
              const sw = FLOOR_SWITCH[floor] || FLOOR_SWITCH["2층"];
              const isPoe = devType === "PoE 스위치";
              const parentCode = r.parent_poe || "";

              restored.push({
                id: r.id ? `db_${r.id}` : `db_idx_${idx}`,
                code,
                parentId: isPoe ? sw.id : "",
                parentLabel: isPoe ? sw.label : parentCode,
                school: sc,
                floor,
                switchId: sw.id,
                x: sw.baseX,
                y: sw.y,
                label: cleanName && cleanName !== code ? `${code} ${cleanName}` : code,
                device: devType,
                betweenText: parentCode ? `${parentCode} 연결` : `${sw.label} 연결`,
                big: isPoe,
                st: "ok",
                place: r.name,
                rawName: r.name,
                fromDb: true,
              });
            });
            if (restored.length) {
              setExtraForSchool(sc, restored);
            }
            return names;
          }
        }
        if (apiBase()) {
          const res = await fetch(`${apiBase()}/api/bootstrap?school=${encodeURIComponent(sc)}`);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.places)) {
              setPlacesForSchool(sc, data.places);
              return data.places;
            }
          }
        }
      } catch (e) {
        console.warn("학교별 장비 동기화 폴백:", e.message);
      }
      return Places.all(sc);
    },
    async add(name, floor = "2층", device = "무선 AP", switchTarget = "auto", school = "", parentPoeId = "", customNum = "") {
      const targetSchool = resolveSchoolName(school);
      if (!targetSchool) return { ok: false, reason: "no_school" };
      const devType = device || "무선 AP";
      const isPoeSwitch = devType === "PoE 스위치";
      const extra = [...Places.devices(targetSchool)];

      const list = [...Places.all(targetSchool)];
      const combinedForNumber = [...extra, ...getPoeSwitches(extra, list)];

      const prefix = isPoeSwitch ? "PoE" : "AP";
      const numCheck = resolveDeviceNumber(customNum, prefix, combinedForNumber);
      if (!numCheck.ok) {
        return { ok: false, reason: numCheck.reason, code: numCheck.code };
      }
      const devNum = numCheck.num;
      const code = `${prefix}-${devNum}`;
      const rawName = String(name || "").trim().replace(/^\((.*)\)$/, "$1").trim();
      const displayLabel = rawName ? `${code} ${rawName}` : `${code} ${devType}`;
      const storeKey = rawName || code;

      if (list.includes(storeKey) || list.includes(displayLabel)) {
        return { ok: false, reason: "duplicate" };
      }

      list.push(storeKey);
      setPlacesForSchool(targetSchool, list);

      const poeList = getPoeSwitches(extra, list);
      const chosenPoe = !isPoeSwitch
        ? (poeList.find((p) => p.id === parentPoeId) || poeList[poeList.length - 1] || null)
        : null;

      const resolvedFloor = (isPoeSwitch && switchTarget && SWITCH_TO_FLOOR[switchTarget])
        || chosenPoe?.floor
        || floor
        || "2층";
      const sw = FLOOR_SWITCH[resolvedFloor] || FLOOR_SWITCH["2층"];
      const parentPoeCode = chosenPoe ? (chosenPoe.code || chosenPoe.label) : null;

      extra.push({
        id: "ex_" + Date.now().toString(36) + "_" + devNum,
        code,
        num: devNum,
        parentId: chosenPoe ? chosenPoe.id : sw.id,
        parentLabel: parentPoeCode || sw.label,
        school: targetSchool,
        floor: resolvedFloor,
        switchId: sw.id,
        x: sw.baseX,
        y: sw.y,
        label: displayLabel,
        device: devType,
        betweenText: parentPoeCode ? `${parentPoeCode} 연결` : `${sw.label} 연결`,
        big: isPoeSwitch,
        st: "ok",
        place: storeKey,
      });
      setExtraForSchool(targetSchool, extra);

      try {
        if (SB.enabled()) {
          await SB.req("POST", "devices", {
            body: {
              name: storeKey,
              school: targetSchool,
              device_type: isPoeSwitch ? "poe" : "ap",
              code,
              floor: resolvedFloor,
              parent_poe: parentPoeCode,
            },
          });
        }
      } catch (e) {
        console.warn("장비 DB 저장 실패(로컬 반영됨):", e.message);
      }
      return {
        ok: true,
        name: storeKey,
        school: targetSchool,
        code,
        label: displayLabel,
        floor: resolvedFloor,
        device: devType,
        betweenText: parentPoeCode ? `${parentPoeCode} 연결` : `${sw.label} 연결`,
      };
    },
    async rename(oldName, newName, school = "") {
      const targetSchool = resolveSchoolName(school);
      const prev = String(oldName || "").trim();
      const next = String(newName || "").trim().replace(/^\((.*)\)$/, "$1").trim();
      if (!prev || !next) return { ok: false, reason: "empty" };
      if (prev === next) return { ok: false, reason: "same" };

      const list = Places.all(targetSchool).map((p) => (p === prev ? next : p));
      setPlacesForSchool(targetSchool, list);

      const extra = Places.devices(targetSchool).map((s) => {
        if (s.place === prev) {
          const nextLabel = s.code ? `${s.code} ${next}` : next;
          return { ...s, place: next, label: nextLabel };
        }
        return s;
      });
      setExtraForSchool(targetSchool, extra);

      const recs = store.get("records", []).map((r) => (r.school === targetSchool && r.place === prev ? { ...r, place: next } : r));
      store.set("records", recs);

      try {
        if (SB.enabled()) {
          await SB.req("PATCH", "devices", {
            query: `?school=eq.${encodeURIComponent(targetSchool)}&name=eq.${encodeURIComponent(prev)}`,
            body: { name: next },
          });
          await SB.req("PATCH", "incident_records", {
            query: `?school=eq.${encodeURIComponent(targetSchool)}&place=eq.${encodeURIComponent(prev)}`,
            body: { place: next },
          });
        }
      } catch (e) {
        console.warn("장비 이름 DB 변경 실패(로컬 반영됨):", e.message);
      }
      return { ok: true, oldName: prev, newName: next, school: targetSchool };
    },
    async removeMany(names, school = "") {
      const targetSchool = resolveSchoolName(school);
      const targets = [...new Set((names || []).map((n) => String(n || "").trim()).filter(Boolean))];
      if (!targets.length) return { ok: false, reason: "empty" };
      const targetSet = new Set(targets);

      const list = Places.all(targetSchool).filter((p) => !targetSet.has(p));
      setPlacesForSchool(targetSchool, list);

      const extra = Places.devices(targetSchool).filter((s) => !targetSet.has(s.place) && !targetSet.has(s.label));
      setExtraForSchool(targetSchool, extra);

      if (SB.enabled()) {
        for (const t of targets) {
          try {
            await SB.req("DELETE", "devices", {
              query: `?school=eq.${encodeURIComponent(targetSchool)}&name=eq.${encodeURIComponent(t)}`,
            });
          } catch (e) {
            console.warn(`장비 '${t}' DB 삭제 실패(로컬 반영됨):`, e.message);
          }
        }
      }
      return { ok: true, removed: targets, school: targetSchool };
    },
  };

  /* ---------- 라우터 ---------- */
  const VIEWS = ["home", "diagnose", "logs", "guides", "history", "dashboard", "login"];
  let current = "";
  let liveTimer = null;
  function go(name) { if (location.hash !== "#" + name) location.hash = name; else route(); }
  function route() {
    let h = location.hash.slice(1) || "home";
    let loginRole = null;
    if (h === "login-teacher") { h = "login"; loginRole = "teacher"; }
    if (h === "login-admin") { h = "login"; loginRole = "admin"; }
    if (!VIEWS.includes(h)) h = "home";
    clearInterval(liveTimer);
    $$("[data-view]").forEach((s) => s.classList.toggle("hidden", s.dataset.view !== h));
    $$("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === h));
    $("#nav").classList.remove("open");
    $("#menuBtn").setAttribute("aria-expanded", "false");
    if (current !== h) window.scrollTo(0, 0);
    current = h;
    ({ home: renderHome, diagnose: renderDiagnose, logs: () => { }, guides: renderGuides, history: renderHistory, dashboard: renderDashboard, login: () => renderLogin(loginRole) }[h])();
  }
  window.addEventListener("hashchange", route);
  $("#menuBtn").addEventListener("click", () => {
    const open = $("#nav").classList.toggle("open");
    $("#menuBtn").setAttribute("aria-expanded", String(open));
  });

  /* =========================================================
     홈: 학교망 노선도 (코어 → 존재하는 층 라인 → PoE → 무선 AP 가지)
     ========================================================= */
  const CORE_STATIONS = [
    { id: "isp", x: 65, y: 60, label: "인터넷", device: "회선 게이트웨이", lp: "up", st: "ok" },
    { id: "fw", x: 175, y: 60, label: "방화벽", device: "UTM 방화벽", lp: "up", st: "ok" },
    { id: "core", x: 285, y: 60, label: "코어 스위치", device: "L3 코어 스위치", lp: "up", st: "ok", big: true },
  ];

  const FLOOR_Y = [130, 265, 400];
  const ST_COL = { ok: "#00a05a", warn: "#ffb400", bad: "#e6261f" };

  function faultToMapState(r) {
    if (r.status === "출동 요청") return { st: "bad", issue: r.faultId || "ap_down" };
    if (["ap_down", "hw", "isp", "loop"].includes(r.faultId)) {
      return { st: "bad", issue: r.faultId };
    }
    return { st: "warn", issue: r.faultId || "weak" };
  }

  function inferFloorIndex(item, fallbackIdx) {
    const text = `${item.floor || ""} ${item.rawName || ""} ${item.label || ""} ${item.code || ""}`;
    const m = text.match(/([1-3])층/);
    if (m) return Math.max(0, Math.min(2, parseInt(m[1], 10) - 1));

    const numMatch = String(item.code || item.label || "").match(/-(\d+)/);
    if (numMatch) {
      const n = parseInt(numMatch[1], 10);
      if (n >= 1 && n <= 3) return 0;
      if (n >= 4 && n <= 6) return 1;
      if (n >= 7) return 2;
    }
    return fallbackIdx % 3;
  }

  function splitLabelLines(label) {
    const raw = String(label || "").trim();
    if (!raw) return [""];
    const cleanPart = (p) => String(p).trim().replace(/^\((.*)\)$/, "$1").trim();
    const byDelim = raw.split(/\s*·\s*|\s*\n\s*/).map(cleanPart).filter(Boolean);
    if (byDelim.length > 1) return byDelim;
    const m = raw.match(/^(PoE-\d+|AP-\d+)\s+(.+)$/i);
    if (m) return [m[1].toUpperCase(), cleanPart(m[2])].filter(Boolean);
    return [cleanPart(raw)];
  }

  function formatPlaceChipLabel(placeName, extra) {
    const cleanPlace = String(placeName || "").trim().replace(/^\((.*)\)$/, "$1").trim();
    const parsed = parseDeviceFromPlaceName(cleanPlace);
    if (parsed) {
      return parsed.place && parsed.place !== parsed.code
        ? `${parsed.code} ${parsed.place}`
        : parsed.code;
    }
    if (extra?.code) {
      return cleanPlace && cleanPlace !== extra.code
        ? `${extra.code} ${cleanPlace}`
        : extra.code;
    }
    return cleanPlace;
  }

  function buildFloorStations(schoolPlaces, extraDevices) {
    const known = new Set();
    const rawDevices = [];

    for (const d of extraDevices || []) {
      const keys = [
        String(d.rawName || "").trim().toLowerCase(),
        String(d.place || "").trim().toLowerCase(),
        String(d.code || "").trim().toUpperCase(),
      ].filter(Boolean);
      keys.forEach((k) => known.add(k));
      const cleanPlace = String(d.place || "").replace(/^\((.*)\)$/, "$1").trim();
      const cleanLabel = d.code && cleanPlace && cleanPlace !== d.code
        ? `${d.code} ${cleanPlace}`
        : String(d.label || d.place || "").replace(/^\((.*)\)$/, "$1").trim();
      rawDevices.push({
        id: d.id,
        code: d.code || "",
        parentId: d.parentId || "",
        parentLabel: d.parentLabel || "",
        floor: d.floor || "",
        rawName: d.rawName || d.place || d.label,
        place: cleanPlace || d.place || d.label,
        label: cleanLabel,
        device: d.device || (/^POE-/i.test(d.code || "") ? "PoE 스위치" : "무선 AP"),
        big: d.device === "PoE 스위치" || /^POE-/i.test(d.code || ""),
      });
    }

    for (const raw of schoolPlaces || []) {
      const parsed = parseDeviceFromPlaceName(raw);
      if (!parsed) continue;
      const keys = [
        String(parsed.rawName || "").trim().toLowerCase(),
        String(parsed.place || "").trim().toLowerCase(),
        String(parsed.code || "").trim().toUpperCase(),
      ].filter(Boolean);
      if (keys.some((k) => known.has(k))) continue;
      keys.forEach((k) => known.add(k));

      rawDevices.push({
        id: parsed.id,
        code: parsed.code,
        parentId: "",
        parentLabel: "",
        floor: parsed.floor,
        rawName: parsed.rawName,
        place: parsed.place,
        label: parsed.place && parsed.place !== parsed.code ? `${parsed.code} ${parsed.place}` : parsed.code,
        device: parsed.device,
        big: parsed.device === "PoE 스위치",
      });
    }

    const buckets = [[], [], []];
    rawDevices.forEach((item, idx) => {
      const fIdx = inferFloorIndex(item, idx);
      buckets[fIdx].push(item);
    });

    const activeFloors = [false, false, false];
    buckets.forEach((list, fIdx) => {
      if (list.length > 0) activeFloors[fIdx] = true;
    });

    const positioned = [];
    const branchEdges = [];

    buckets.forEach((list, fIdx) => {
      if (!list.length) return;
      const mainY = FLOOR_Y[fIdx];
      const poes = list.filter((d) => d.big);
      const aps = list.filter((d) => !d.big);

      const poeChildren = new Map();
      poes.forEach((p, idx) => poeChildren.set(p.id || `poe_${fIdx}_${idx}`, []));
      const unlinkedAps = [];

      aps.forEach((ap) => {
        let matchedPoe = poes.find((p) => p.id && ap.parentId && p.id === ap.parentId);
        if (!matchedPoe && ap.parentLabel) {
          const pl = String(ap.parentLabel).trim().toLowerCase();
          matchedPoe = poes.find((p) =>
            String(p.code || "").toLowerCase() === pl ||
            String(p.label || "").toLowerCase() === pl
          );
        }
        if (matchedPoe) {
          const key = matchedPoe.id || `poe_${fIdx}_${poes.indexOf(matchedPoe)}`;
          poeChildren.get(key).push(ap);
        } else {
          unlinkedAps.push(ap);
        }
      });

      let cursorX = 385;

      poes.forEach((poe, pIdx) => {
        const nodeId = poe.id || `poe_${fIdx}_${pIdx}`;
        const children = poeChildren.get(nodeId) || [];
        const poeX = cursorX;

        positioned.push({
          ...poe,
          id: nodeId,
          x: poeX,
          y: mainY,
          lp: "up",
          betweenText: `${fIdx + 1}층 라인 · ${poe.code || poe.label}`,
          st: "ok",
        });

        children.forEach((ap, cIdx) => {
          const apX = poeX + (cIdx === 0 ? 0 : cIdx * 84);
          const apY = mainY + 46;
          branchEdges.push({
            fromX: poeX,
            fromY: mainY,
            toX: apX,
            toY: apY,
          });
          positioned.push({
            ...ap,
            x: apX,
            y: apY,
            lp: "down",
            parentLabel: poe.code || poe.label,
            betweenText: `${poe.code || poe.label} 하위 AP`,
            st: "ok",
          });
        });

        const groupWidth = Math.max(98, (Math.max(1, children.length) - 1) * 84 + 94);
        cursorX += groupWidth;
      });

      unlinkedAps.forEach((ap, uIdx) => {
        positioned.push({
          ...ap,
          x: cursorX + uIdx * 88,
          y: mainY,
          lp: "down",
          betweenText: `${fIdx + 1}층 직결 AP`,
          st: "ok",
        });
      });
    });

    return { stations: positioned, branchEdges, activeFloors };
  }

  function renderMap() {
    const allSchools = Schools.all();
    const savedSchool = store.get("active_school", "");
    const activeSchool = (savedSchool && allSchools.includes(savedSchool) ? savedSchool : "") || allSchools[0] || "";
    const openRecs = activeSchool
      ? Records.all().filter((r) => r.school === activeSchool && r.status !== "자동 복구" && r.status !== "가이드 해결")
      : [];

    const byPlace = {};
    for (const r of openRecs) {
      if (!r.place) continue;
      const next = faultToMapState(r);
      const prev = byPlace[r.place];
      if (!prev || (prev.st !== "bad" && next.st === "bad")) {
        byPlace[r.place] = { ...next, faultName: r.faultName, message: r.message };
      }
    }

    const schoolPlaces = activeSchool ? Places.all(activeSchool) : [];
    const extraDevices = activeSchool ? Places.devices(activeSchool) : [];
    const { stations: floorStations, branchEdges, activeFloors } = buildFloorStations(schoolPlaces, extraDevices);

    const items = [...CORE_STATIONS, ...floorStations].map((s) => {
      const hit = (s.rawName && byPlace[s.rawName]) || (s.place && byPlace[s.place]) || null;
      if (hit) {
        return { ...s, st: hit.st, issue: hit.issue, recNote: hit.message };
      }
      return { ...s, st: "ok", issue: null, recNote: "" };
    });

    if ($("#mapSchool")) {
      if (!allSchools.length) {
        $("#mapSchool").innerHTML = `<span class="small">등록된 학교가 없습니다</span>`;
      } else {
        $("#mapSchool").innerHTML = `
          <label class="sr-only" for="mapSchoolSelect">학교 선택</label>
          <select class="in sm" id="mapSchoolSelect" aria-label="노선도 조회 학교 선택" style="width:auto;min-width:136px;max-width:205px;background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.35);font-weight:600;font-size:13px;padding:4px 8px;border-radius:8px">
            ${allSchools.map((sc) => `<option value="${esc(sc)}" ${sc === activeSchool ? "selected" : ""} style="color:#111;background:#fff">${esc(sc)}</option>`).join("")}
          </select>`;
        const sel = $("#mapSchoolSelect");
        if (sel) {
          sel.addEventListener("change", async () => {
            const chosen = sel.value;
            store.set("active_school", chosen);
            renderMap();
            await Places.sync(chosen);
            if (store.get("active_school", "") === chosen && current === "home") {
              renderMap();
            }
          });
        }
      }
    }

    const maxRowX = (y) => {
      const rowNodes = items.filter((s) => s.y === y);
      if (!rowNodes.length) return 410;
      return Math.max(...rowNodes.map((s) => s.x + 18));
    };
    const lines = ["M65 60 H285"];

    if (activeFloors[0]) {
      lines.push(`M285 60 L345 ${FLOOR_Y[0]} H${maxRowX(FLOOR_Y[0])}`);
    }
    if (activeFloors[1]) {
      lines.push(`M285 60 V${FLOOR_Y[1]} H${maxRowX(FLOOR_Y[1])}`);
    }
    if (activeFloors[2]) {
      lines.push(`M285 60 L245 100 V${FLOOR_Y[2]} H${maxRowX(FLOOR_Y[2])}`);
    }

    branchEdges.forEach((e) => {
      if (e.fromX === e.toX) {
        lines.push(`M${e.fromX} ${e.fromY} V${e.toY}`);
      } else {
        lines.push(`M${e.fromX} ${e.fromY} V${e.toY} H${e.toX}`);
      }
    });

    const viewW = Math.max(660, ...items.map((s) => s.x + 60));
    const viewH = Math.max(250, ...items.map((s) => s.y + 72));
    const svgEl = $("#netmap");
    svgEl.setAttribute("viewBox", `0 0 ${viewW} ${viewH}`);

    let svg = lines.map((d) => `<path d="${d}" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
    svg += items.map((s) => {
      const r = s.big ? 10 : 8;
      const isUp = s.lp === "up";
      const linesText = splitLabelLines(s.label);
      const linePitch = 12;
      const baseY = isUp
        ? s.y - 16 - (linesText.length - 1) * linePitch
        : s.y + 19;

      const textSvg = `<text x="${s.x}" y="${baseY}" text-anchor="middle" fill="#fff" font-size="10.5" font-weight="${s.st === "ok" ? 500 : 700}">${linesText.map((part, idx) => `<tspan x="${s.x}" dy="${idx === 0 ? 0 : linePitch}">${esc(part)}</tspan>`).join("")
        }</text>`;

      const fill = s.st === "bad" ? ST_COL.bad : "#fff";
      const ring = s.st === "ok" && !s.big ? "#0847c7" : ST_COL[s.st];
      return `<g class="station" data-id="${s.id}" tabindex="0" role="button" aria-label="${esc(linesText.join(" "))} ${s.st === "ok" ? "정상" : s.st === "warn" ? "주의" : "장애"}">
        ${s.st !== "ok" ? `<circle class="pulse" cx="${s.x}" cy="${s.y}" r="${r + 2}" fill="${ST_COL[s.st]}"/>` : ""}
        <circle class="o" cx="${s.x}" cy="${s.y}" r="${r}" fill="${fill}" stroke="${ring}" stroke-width="${s.big ? 4.5 : 3.5}"/>
        ${textSvg}
      </g>`;
    }).join("");
    svgEl.innerHTML = svg;

    $$("#netmap .station").forEach((g) => {
      const open = () => {
        const s = items.find((x) => x.id === g.dataset.id);
        if (!s) return;
        const cleanLabel = splitLabelLines(s.label).join(" ");
        const codeInfo = s.code ? ` [${s.code}]` : "";
        const devInfo = s.device ? `장비: ${s.device}${codeInfo}` : "";
        const posInfo = s.betweenText ? ` · ${s.betweenText}` : "";
        if (s.st !== "ok") {
          const f = faultById(s.issue) || faultById("ap_down") || { name: "네트워크 장애", cause: "점검이 필요합니다." };
          prefill = {
            school: activeSchool,
            place: s.rawName || s.place || cleanLabel,
            symptoms: f.id === "ap_down" ? ["와이파이가 안 보여요"] : ["와이파이가 자꾸 끊겨요"],
            message: s.recNote || `${cleanLabel} ${f.name} 증상이 있어요.`,
          };
          openModal(`<span class="pill ${s.st === "bad" ? "bad" : "warn"}">${s.st === "bad" ? "장애" : "주의"}</span><h2>${esc(cleanLabel)}</h2><p class="muted small">${esc(devInfo + posInfo)}</p><p>${esc(f.name)} 의심. ${esc(f.cause)}</p><div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" id="mGo">이 장애 진단하기</button><button class="btn ghost" id="mClose">닫기</button></div>`);
          $("#mGo").onclick = () => { closeModal(); go("diagnose"); };
          $("#mClose").onclick = closeModal;
        } else {
          toast(`${cleanLabel}: 정상 동작 중입니다`);
        }
      };
      g.addEventListener("click", open);
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });

    const bads = items.filter((x) => x.st === "bad");
    const warns = items.filter((x) => x.st === "warn");
    const focus = bads[0] || warns[0];
    if (!focus) {
      $("#mapAlert").innerHTML = `<i class="dot ok"></i><span><b>미해결 장애 없음</b> (모든 구역 정상 또는 해결 완료)</span>`;
    } else {
      const parts = [];
      if (bads.length) parts.push(`<b>${bads.map((x) => `${esc(splitLabelLines(x.label).join(" "))} 장애 접수`).join(", ")}</b>`);
      if (warns.length) parts.push(`${warns.map((x) => `${esc(splitLabelLines(x.label).join(" "))} 주의`).join(", ")}`);
      $("#mapAlert").innerHTML = `<i class="dot ${bads.length ? "bad" : "warn"}"></i><span>${parts.join(", ")}</span><button class="btn primary sm" id="mapGo">바로 진단</button>`;
      $("#mapGo").onclick = () => $(`#netmap [data-id="${focus.id}"]`).dispatchEvent(new Event("click"));
    }
  }

  function renderHome() {
    renderMap();
    const sc = resolveSchoolName();
    Promise.all([Records.sync(), sc ? Places.sync(sc) : Promise.resolve([])]).then(() => {
      if (current === "home") renderMap();
    });
    $("#noticeList").innerHTML = (window.NOTICES || []).map((n) => `<li><span>${esc(n.title)}</span><time>${esc(n.date)}</time></li>`).join("");
  }

  /* =========================================================
     장애 진단
     ========================================================= */
  let prefill = null;
  let dxLog = "";
  let dxInit = false;

  function populateDxPlaces(school, preferredPlace = "") {
    const allPlaces = Places.all(school);
    $("#dxPlace").innerHTML = allPlaces.map((p) => `<option>${esc(p)}</option>`).join("");
    if (preferredPlace && allPlaces.includes(preferredPlace)) {
      $("#dxPlace").value = preferredPlace;
    }
  }

  function initDiagnose() {
    if (dxInit) return; dxInit = true;
    const initialSchool = resolveSchoolName();
    $("#dxSchool").innerHTML = Schools.all().map((s) => `<option>${esc(s)}</option>`).join("");
    if (Schools.all().includes(initialSchool)) $("#dxSchool").value = initialSchool;
    populateDxPlaces($("#dxSchool").value);

    $("#dxSchool").addEventListener("change", async () => {
      const sc = $("#dxSchool").value;
      populateDxPlaces(sc);
      await Places.sync(sc);
      populateDxPlaces(sc, $("#dxPlace").value);
    });

    $("#dxSymptoms").innerHTML = (window.SYMPTOMS || []).map((s) => `<button type="button" class="chip" aria-pressed="false">${esc(s.label)}</button>`).join("");
    $$("#dxSymptoms .chip").forEach((c) => c.addEventListener("click", () => c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"))));
    const drop = $("#dxDrop");
    const setFile = (file) => {
      if (!file) return;
      if (file.size > 2e6) { $("#dxErr").textContent = "로그 파일은 2MB 이하만 올릴 수 있습니다."; return; }
      const fr = new FileReader();
      fr.onload = () => { dxLog = String(fr.result); $("#dxFileName").textContent = `${file.name} (${dxLog.split(/\n/).length}줄)`; drop.classList.add("hidden"); $("#dxFileOn").classList.remove("hidden"); };
      fr.readAsText(file);
    };
    $("#dxFile").addEventListener("change", (e) => setFile(e.target.files[0]));
    drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#dxFile").click(); } });
    ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", (e) => setFile(e.dataTransfer.files[0]));
    $("#dxFileDel").addEventListener("click", clearDxFile);
    $("#dxForm").addEventListener("submit", (e) => { e.preventDefault(); runDiagnose(); });
    $("#dxMsg").addEventListener("input", () => store.set("draft", $("#dxMsg").value));
    $("#dxMsg").value = store.get("draft", "");
  }
  function clearDxFile() { dxLog = ""; $("#dxFile").value = ""; $("#dxDrop").classList.remove("hidden"); $("#dxFileOn").classList.add("hidden"); }

  function renderDiagnose() {
    initDiagnose();
    const schools = Schools.all();
    const u = Auth.user();
    const targetSchool = prefill?.school
      || (u?.school && schools.includes(u.school) ? u.school : "")
      || (schools.includes($("#dxSchool").value) ? $("#dxSchool").value : "")
      || schools[0] || "";

    $("#dxSchool").innerHTML = schools.map((s) => `<option>${esc(s)}</option>`).join("");
    if (schools.includes(targetSchool)) $("#dxSchool").value = targetSchool;

    const prevPlace = prefill?.place || $("#dxPlace").value;
    populateDxPlaces(targetSchool, prevPlace);
    if (targetSchool) {
      Places.sync(targetSchool).then(() => populateDxPlaces(targetSchool, prefill?.place || $("#dxPlace").value));
    }

    if (prefill) {
      $("#dxMsg").value = prefill.message || "";
      $$("#dxSymptoms .chip").forEach((c) => c.setAttribute("aria-pressed", String((prefill.symptoms || []).includes(c.textContent))));
      if (prefill.log) { dxLog = prefill.log; $("#dxFileName").textContent = `로그 분석 화면에서 가져온 로그 (${dxLog.split(/\n/).length}줄)`; $("#dxDrop").classList.add("hidden"); $("#dxFileOn").classList.remove("hidden"); }
      const auto = prefill.auto; prefill = null;
      if (auto) { runDiagnose(); return; }
    }
    if (!$("#dxResult").dataset.state) showDxEmpty();
  }
  function showDxEmpty() {
    const r = $("#dxResult");
    r.dataset.state = "empty";
    r.innerHTML = `<div class="empty">
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="var(--blue-soft)"/><path d="M14 40h10l8-18 8 18h10" fill="none" stroke="var(--blue)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <h3>증상을 입력하면 원인과 해결 순서가 여기에 나옵니다</h3>
      <p>왼쪽에 학교와 구역, 증상 또는 오류 내용을 입력한 뒤 진단을 실행해 주세요.</p>
    </div>`;
  }

  let running = false;
  async function runDiagnose() {
    if (running) return;
    const message = $("#dxMsg").value.trim();
    const symptoms = $$("#dxSymptoms .chip[aria-pressed=true]").map((c) => c.textContent);
    if (!message && !symptoms.length && !dxLog) { $("#dxErr").textContent = "증상을 하나 이상 고르거나 오류 내용을 적어 주세요."; $("#dxMsg").focus(); return; }
    $("#dxErr").textContent = "";
    running = true;
    $("#dxBtn").disabled = true;
    const r = $("#dxResult");
    r.dataset.state = "run";
    const stages = ["요청 접수", "데이터 전처리와 검증", "AI 장애 유형 분석", "해결 가이드 생성"];
    r.innerHTML = `<h2>분석 중입니다</h2><div class="pipeline">${stages.map((s) => `<div><i></i>${s}</div>`).join("")}</div>`;
    if (window.innerWidth < 1080) r.scrollIntoView({ behavior: "smooth", block: "start" });
    const rows = $$(".pipeline div", r);

    const base = apiBase();
    const school = $("#dxSchool").value;
    const place = $("#dxPlace").value;

    const resultP = (async () => {
      if (base) {
        try {
          const res = await fetch(`${base}/api/analyze`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ school, place, message, symptoms, log: dxLog }),
          });
          if (res.ok) {
            const data = await res.json();
            return { ...data, engine: data.engine || "server" };
          }
        } catch (err) {
          console.warn("서버 AI 분석 실패, 로컬 엔진으로 대체:", err);
        }
      }
      return window.Engine.diagnose({ message, symptoms, log: dxLog });
    })();

    for (let i = 0; i < rows.length; i++) {
      rows[i].classList.add("run");
      await sleep(420);
      rows[i].classList.remove("run"); rows[i].classList.add("done"); rows[i].querySelector("i").textContent = "✓";
    }
    const result = await resultP;
    running = false;
    $("#dxBtn").disabled = false;
    store.del("draft");
    showResult(result, { message, symptoms, school, place });
  }

  function showResult(res, input) {
    const r = $("#dxResult");
    r.dataset.state = "result";
    if (!res.matched) {
      r.innerHTML = `<div class="empty" style="text-align:left;padding:10px 0"><h3>원인을 특정하지 못했습니다</h3>
        <p>오류 메시지 원문이나 증상 버튼을 추가하면 정확도가 올라갑니다. 급한 경우 바로 기술자 출동을 요청할 수 있습니다.</p></div>
        <div class="action onsite"><h3>기술자에게 바로 요청하기</h3>${dispatchForm()}</div>`;
      const rec = newRecord(input, { id: "unknown", name: "원인 미상", minutes: 60 }, 0);
      bindDispatch(rec);
      return;
    }
    const f = res.candidates[0];
    const rec = newRecord(input, f, f.confidence);
    r.innerHTML = `
      <div class="res-top">
        <div><span class="pill ${f.onsite ? "bad" : "info"}">${esc(f.cat)}</span><h2>${esc(f.name)}</h2></div>
        <div class="conf"><span class="muted small">AI 확신도</span><br /><b>${f.confidence}%</b><div class="meter" style="width:140px"><span style="width:0"></span></div></div>
      </div>
      <div class="facts">
        <span class="pill gray">예상 해결 ${f.minutes}분</span>
        <span class="pill gray">난이도 ${esc(f.level)}</span>
        ${f.auto ? `<span class="pill ok">원격 자동 복구 가능</span>` : ""}
        ${f.onsite ? `<span class="pill bad">현장 점검 필요 가능성 높음</span>` : `<span class="pill ok">현장 출동 불필요</span>`}
      </div>
      <div class="cause">${esc(f.cause)}</div>
      <p class="evid">판단 근거: ${f.evidence.map((e) => `<code>${esc(e)}</code>`).join(" ")} · 분석 엔진: ${res.engine === "server" ? "Gemini API (서버)" : "내장 지식 엔진"}</p>
      <h3 style="margin-top:22px;font-size:17px">단계별 해결 방법</h3>
      <ol class="checklist">${f.steps.map((s, i) => `<li><input type="checkbox" id="ck${i}" /><label for="ck${i}"><span>${esc(s)}</span></label></li>`).join("")}</ol>
      <div class="progress-line"><span id="ckText">0 / ${f.steps.length} 단계 완료</span><span>접수 번호 ${esc(rec.id)}</span></div>
      <div class="action ${f.onsite ? "onsite" : ""}" id="actBox">
        ${f.auto ? `<h3>원격 자동 복구</h3><p class="muted small">${esc(f.auto)} 작업을 원격으로 실행합니다. 수업에는 영향이 거의 없습니다.</p>` : f.onsite ? `<h3>현장 점검이 필요할 수 있습니다</h3><p class="muted small">원격으로 고칠 수 없는 유형입니다. 위 단계를 확인한 뒤 해결되지 않으면 출동을 요청하세요.</p>` : `<h3>가이드대로 해결해 보세요</h3><p class="muted small">위 단계를 차례로 확인하면 대부분 해결됩니다.</p>`}
        <div class="btns">
          ${f.auto ? `<button class="btn primary" id="autoBtn">자동 복구 실행</button>` : ""}
          <button class="btn green" id="solvedBtn">해결됐어요</button>
          <button class="btn ghost" id="dispatchBtn">${f.onsite ? "기술자 출동 요청" : "해결이 안 돼요"}</button>
        </div>
        <div id="actOut"></div>
      </div>
      ${res.candidates.length > 1 ? `<div class="alts"><h3>다른 가능성</h3>${res.candidates.slice(1).map((c) => `<div class="alt-row"><span>${esc(c.name)}</span><div class="meter"><span style="width:${c.confidence}%"></span></div><em>${c.confidence}%</em></div>`).join("")}</div>` : ""}
      <div style="margin-top:20px"><button class="btn ghost sm" id="newDx">새로 진단하기</button></div>`;
    requestAnimationFrame(() => { const m = $(".conf .meter span", r); if (m) m.style.width = f.confidence + "%"; });

    $$(".checklist input", r).forEach((c) => c.addEventListener("change", () => {
      c.closest("li").classList.toggle("done", c.checked);
      const n = $$(".checklist input:checked", r).length;
      $("#ckText").textContent = `${n} / ${f.steps.length} 단계 완료`;
    }));
    $("#newDx").onclick = () => { $("#dxForm").reset(); clearDxFile(); $$("#dxSymptoms .chip").forEach((c) => c.setAttribute("aria-pressed", "false")); showDxEmpty(); $("#dxMsg").focus(); };
    $("#solvedBtn").onclick = () => {
      Records.update(rec.id, { status: "가이드 해결", minutes: f.minutes });
      $("#actOut").innerHTML = `<p class="ticket" style="background:var(--green-soft)"><b style="color:var(--green)">해결 완료로 기록했습니다.</b> 장애 이력에서 확인할 수 있습니다.</p>`;
      lockActions();
    };
    $("#dispatchBtn").onclick = () => { $("#actOut").innerHTML = dispatchForm(); bindDispatch(rec); };
    if (f.auto) $("#autoBtn").onclick = () => runAutoFix(f, rec);
  }
  function lockActions() { $$("#actBox .btns button").forEach((b) => (b.disabled = true)); }

  function newRecord(input, f, conf) {
    const rec = {
      id: "R" + Date.now().toString().slice(-6), date: new Date().toISOString(), school: input.school, place: input.place, faultId: f.id, faultName: f.name,
      message: input.message || input.symptoms.join(", "), status: "진행 중", minutes: null, confidence: conf, by: Auth.user()?.role === "admin" ? "관리자" : "교사"
    };
    Records.add(rec);
    return rec;
  }

  async function runAutoFix(f, rec) {
    lockActions();
    const out = $("#actOut");
    out.innerHTML = `<div class="console" id="con"></div>`;
    const con = $("#con");
    const lines = [
      `$ connect controller.${rec.school.replace(/\s/g, "")}.edu`,
      `연결됨. 대상 장비: ${rec.place} 구간`,
      `실행: ${f.auto}`,
      "명령 전송 완료, 장비 응답 대기 중...",
      "상태 확인: 연결 기기 수 정상, 응답 시간 18ms",
      "복구 성공. 학교망 상태가 정상으로 바뀌었습니다.",
    ];
    for (const l of lines) { con.insertAdjacentHTML("beforeend", `<div>${esc(l)}</div>`); con.scrollTop = con.scrollHeight; await sleep(520); }
    const minutes = Math.max(2, Math.round(f.minutes * 0.4));
    Records.update(rec.id, { status: "자동 복구", minutes });
    out.insertAdjacentHTML("beforeend", `<p class="ticket" style="background:var(--green-soft)"><b style="color:var(--green)">자동 복구 완료 (${minutes}분 소요)</b> 기기를 다시 연결해 확인해 보세요.</p>`);
    toast("자동 복구가 완료되었습니다");
  }

  function dispatchForm() {
    return `<form id="dispForm" style="margin-top:14px;display:grid;gap:12px" novalidate>
      <div><label class="f" for="dpTel">연락받을 전화번호</label><input class="in" id="dpTel" inputmode="tel" placeholder="010-0000-0000" /></div>
      <div><label class="f" for="dpMemo">기술자에게 전할 내용 (선택)</label><input class="in" id="dpMemo" placeholder="현장 출입 안내나 특이사항을 적어 주세요" /></div>
      <p class="err" id="dpErr"></p>
      <button class="btn red">출동 요청 보내기</button></form>`;
  }
  function bindDispatch(rec) {
    $("#dispForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const tel = $("#dpTel").value.trim();
      if (!/^0\d{1,2}-?\d{3,4}-?\d{4}$/.test(tel)) { $("#dpErr").textContent = "전화번호를 010-1234-5678 형식으로 적어 주세요."; return; }
      const no = "NT-" + new Date().toISOString().slice(0, 10).replace(/-/g, "") + "-" + rec.id.slice(-4);
      Records.update(rec.id, { status: "출동 요청", minutes: 90, ticket: no, tel });
      $("#dispForm").outerHTML = `<div class="ticket"><b>출동 요청이 접수되었습니다.</b><br />접수 번호 ${esc(no)} · 담당 기술자가 ${esc(tel)}(으)로 연락드립니다.</div>`;
      lockActions();
      toast("출동 요청을 접수했습니다");
    });
  }

  /* =========================================================
     로그 분석
     ========================================================= */
  let lastLog = null;
  let logRO = null;
  $("#logSample").addEventListener("click", () => { $("#logText").value = window.SAMPLE_LOG || ""; runLog(); });
  $("#logRun").addEventListener("click", runLog);
  $("#logFile").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    const fr = new FileReader();
    fr.onload = () => { $("#logText").value = String(fr.result); runLog(); };
    fr.readAsText(file);
  });
  function runLog() {
    const text = $("#logText").value;
    if (!text.trim()) { $("#logSummary").innerHTML = `<p class="err">분석할 로그가 없습니다. 붙여 넣거나 로그 파일을 불러오세요.</p>`; return; }
    const a = window.Engine.analyzeLog(text);
    lastLog = { text, a };
    $("#logSummary").innerHTML = `
      <div class="stat3"><div><span class="small muted">전체</span><b>${a.total}</b></div><div class="e"><span class="small muted">오류</span><b>${a.counts.ERROR}</b></div><div class="w"><span class="small muted">경고</span><b>${a.counts.WARN}</b></div></div>
      <h3 style="font-size:15px;margin:18px 0 4px">발견된 장애 원인</h3>
      ${a.issues.length ? a.issues.slice(0, 5).map((i) => `<div class="issue"><div>${esc(i.name)}<small>${i.count}건 · ${esc(i.first)}~${esc(i.last)}</small></div>${i.error ? `<span class="pill bad">오류</span>` : `<span class="pill warn">경고</span>`}</div>`).join("") : `<p class="muted small">알려진 장애 패턴이 없습니다.</p>`}
      ${a.issues.length ? `<button class="btn primary" style="width:100%;margin-top:16px" id="logToDx">이 로그로 AI 진단하기</button>` : ""}`;
    if (a.issues.length) $("#logToDx").onclick = () => {
      prefill = { message: `로그 분석 결과 주요 문제: ${a.issues.slice(0, 2).map((i) => i.name).join(", ")}`, log: text, auto: true, place: "" };
      go("diagnose");
    };
    const out = $("#logOut");
    out.classList.remove("hidden");
    out.innerHTML = `
      <div class="panel"><div class="dash-h"><h2>시간대별 이벤트 (10분 단위)</h2><div class="lg"><span><i style="background:var(--red)"></i>오류</span><span><i style="background:var(--amber)"></i>경고</span><span><i style="background:#9aa4b2"></i>정보</span></div></div><div class="fig" style="min-height:240px"><svg id="logChart" role="img" aria-label="시간대별 로그 이벤트 막대그래프"></svg></div></div>
      <div class="panel"><div class="dash-h"><h2>로그 상세</h2><div class="chips" id="lvChips"><button class="chip" aria-pressed="true" data-lv="">전체</button><button class="chip" aria-pressed="false" data-lv="ERROR">오류만</button><button class="chip" aria-pressed="false" data-lv="WARN">경고만</button></div></div><div class="loglines" id="logLines"></div></div>`;
    const drawLines = (lv) => {
      $("#logLines").innerHTML = a.rows.filter((r) => !lv || r.level === lv).map((r) => `<div class="${r.level}"><span class="n">${r.n}</span><span class="lv ${r.level}">${r.level}</span><span class="t">${esc(r.text)}${r.fault ? `<span class="tag">→ ${esc(r.fault)}</span>` : ""}</span></div>`).join("") || `<div><span></span><span></span><span class="t muted">해당하는 줄이 없습니다.</span></div>`;
    };
    drawLines("");
    $$("#lvChips .chip").forEach((c) => c.addEventListener("click", () => { $$("#lvChips .chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c))); drawLines(c.dataset.lv); }));
    const svg = $("#logChart");
    const keys = Object.keys(a.buckets).sort();
    const draw = () => {
      const W = svg.clientWidth, H = svg.clientHeight;
      if (!W || !keys.length) { svg.innerHTML = `<text x="16" y="30" fill="currentColor">시간 정보가 있는 줄이 없습니다</text>`; return; }
      const max = Math.max(1, ...keys.map((k) => a.buckets[k].ERROR + a.buckets[k].WARN + a.buckets[k].INFO));
      const pl = 30, pb = 26, pt = 10, cw = (W - pl - 8) / keys.length, bw = Math.min(46, cw * 0.62);
      let g = "";
      for (let t = 0; t <= max; t += Math.max(1, Math.ceil(max / 4))) { const y = H - pb - (t / max) * (H - pb - pt); g += `<line x1="${pl}" x2="${W - 8}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${pl - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--ink3)">${t}</text>`; }
      keys.forEach((k, i) => {
        const b = a.buckets[k]; let y = H - pb; const x = pl + i * cw + (cw - bw) / 2;
        [["INFO", "#9aa4b2"], ["WARN", "#ffb400"], ["ERROR", "#e6261f"]].forEach(([lv, col]) => { const h = (b[lv] / max) * (H - pb - pt); if (h > 0) { y -= h; g += `<rect x="${x}" y="${y}" width="${bw}" height="${h}" fill="${col}" rx="2"><title>${k} ${lv} ${b[lv]}건</title></rect>`; } });
        if (W > 520 || i % 2 === 0) g += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--ink3)">${k}</text>`;
      });
      svg.innerHTML = g;
    };
    if (logRO) logRO.disconnect();
    logRO = new ResizeObserver(draw);
    logRO.observe(svg);
  }

  /* =========================================================
     해결 가이드
     ========================================================= */
  let gCat = "";
  let gInit = false;
  function renderGuides() {
    if (!gInit) {
      gInit = true;
      $("#gCats").innerHTML = ["전체", "무선", "유선", "서비스", "장비"].map((c, i) => `<button class="chip" aria-pressed="${i === 0}" data-c="${i ? c : ""}">${c}</button>`).join("");
      $$("#gCats .chip").forEach((b) => b.addEventListener("click", () => { gCat = b.dataset.c; $$("#gCats .chip").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); drawGuides(); }));
      $("#gQ").addEventListener("input", drawGuides);
    }
    drawGuides();
  }
  function drawGuides() {
    const q = $("#gQ").value.trim().toLowerCase();
    const list = (window.FAULTS || []).filter((f) => (!gCat || f.cat.includes(gCat)) && (!q || (f.name + f.cause + f.keys.join(" ") + f.steps.join(" ")).toLowerCase().includes(q)));
    $("#gList").innerHTML = list.length ? list.map((f) => `<button class="guide" data-id="${f.id}"><span class="pill info">${esc(f.cat)}</span><h3>${esc(f.name)}</h3><p>${esc(f.cause)}</p>
      <div class="meta"><span class="pill gray">${f.minutes}분</span><span class="pill gray">${esc(f.level)}</span>${f.auto ? `<span class="pill ok">자동 복구</span>` : ""}${f.onsite ? `<span class="pill bad">현장 점검</span>` : ""}</div></button>`).join("")
      : `<div class="empty" style="grid-column:1/-1"><h3>'${esc(q)}'에 맞는 가이드가 없습니다</h3><p>다른 표현으로 검색하거나 AI 장애 진단을 이용해 보세요.</p></div>`;
    $$("#gList .guide").forEach((b) => b.addEventListener("click", () => {
      const f = faultById(b.dataset.id);
      openModal(`<span class="pill info">${esc(f.cat)}</span><h2>${esc(f.name)}</h2><div class="cause">${esc(f.cause)}</div>
        <ol>${f.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
        <div class="facts"><span class="pill gray">예상 ${f.minutes}분</span><span class="pill gray">난이도 ${esc(f.level)}</span>${f.auto ? `<span class="pill ok">${esc(f.auto)}</span>` : ""}</div>
        <button class="btn primary" id="gGo">이 증상으로 진단하기</button>`);
      $("#gGo").onclick = () => { prefill = { message: `${f.name} 증상이 있어요.`, symptoms: [] }; closeModal(); go("diagnose"); };
    }));
  }

  /* =========================================================
     장애 이력 (장비 번호 표시 + 페이지네이션)
     ========================================================= */
  let hInit = false;
  let hPage = 1;
  const H_PAGE_SIZE = 10;

  function resolveHistoryDeviceCode(rec) {
    const rawPlace = String(rec.place || "").trim();
    const codeMatch = rawPlace.match(/^(PoE-\d+|AP-\d+)\b/i);
    if (codeMatch) return codeMatch[1].toUpperCase();

    const cleanPlace = rawPlace.replace(/^\((.*)\)$/, "$1").trim().toLowerCase();
    if (!cleanPlace || !rec.school) return "";

    const extraList = Places.devices(rec.school) || [];
    const hit = extraList.find((d) => {
      const p = String(d.place || "").replace(/^\((.*)\)$/, "$1").trim().toLowerCase();
      const raw = String(d.rawName || "").trim().toLowerCase();
      const lbl = String(d.label || "").trim().toLowerCase();
      return p === cleanPlace || raw === cleanPlace || lbl === cleanPlace;
    });
    return hit?.code ? String(hit.code).toUpperCase() : "";
  }

  function formatHistoryPlace(rec) {
    const placeText = formatPlaceChipLabel(rec.place) || rec.place || "-";
    const code = resolveHistoryDeviceCode(rec);
    if (!code || placeText.toUpperCase().includes(code)) return placeText;
    return `${code} · ${placeText}`;
  }

  function renderHistory() {
    if (!hInit) {
      hInit = true;
      $("#hStatus").insertAdjacentHTML("beforeend", Object.keys(STATUS).map((s) => `<option>${s}</option>`).join(""));
      $("#hType").insertAdjacentHTML("beforeend", (window.FAULTS || []).map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join(""));
      ["input", "change"].forEach((ev) => ["#hQ", "#hStatus", "#hType"].forEach((s) => $(s).addEventListener(ev, () => {
        hPage = 1;
        drawHistory();
      })));
      $("#hCopy").onclick = async () => {
        const rows = filteredHistory();
        const csv = ["접수일시,학교,장비번호,장소,장애유형,상태,해결시간(분),내용"].concat(
          rows.map((r) => {
            const code = resolveHistoryDeviceCode(r);
            return [fmt(r.date), r.school, code, r.place, r.faultName, r.status, r.minutes ?? "", r.message || ""]
              .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
          })
        ).join("\n");
        try {
          await navigator.clipboard.writeText(csv);
          toast(`이력 ${rows.length}건을 CSV로 복사했습니다`);
        } catch {
          toast("클립보드 복사에 실패했습니다");
        }
      };
    }
    const schools = [...new Set(Records.all().map((r) => r.school).filter(Boolean))];
    Promise.all([
      Records.sync(),
      ...schools.map((sc) => Places.sync(sc).catch(() => [])),
    ]).then(() => drawHistory());
    drawHistory();
  }

  function filteredHistory() {
    const q = ($("#hQ")?.value || "").trim().toLowerCase();
    const st = $("#hStatus")?.value || "";
    const tp = $("#hType")?.value || "";
    return Records.all().filter((r) => {
      if (st && r.status !== st) return false;
      if (tp && r.faultId !== tp) return false;
      if (!q) return true;
      const code = resolveHistoryDeviceCode(r);
      return [r.school, r.place, code, r.faultName, r.message, r.id, r.by].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }

  function ensureHistoryPager(tableEl) {
    let pager = $("#hPager");
    if (!pager && tableEl?.parentElement) {
      pager = document.createElement("div");
      pager.id = "hPager";
      pager.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)";
      tableEl.parentElement.appendChild(pager);
    }
    return pager;
  }

  function drawHistory() {
    const rows = filteredHistory();
    const totalPages = Math.max(1, Math.ceil(rows.length / H_PAGE_SIZE));
    if (hPage > totalPages) hPage = totalPages;

    const startIdx = (hPage - 1) * H_PAGE_SIZE;
    const pageRows = rows.slice(startIdx, startIdx + H_PAGE_SIZE);

    if ($("#hCount")) {
      const rangeText = rows.length ? ` (${startIdx + 1}~${Math.min(rows.length, startIdx + pageRows.length)}건 · ${hPage}/${totalPages}페이지)` : "";
      $("#hCount").textContent = `총 ${rows.length}건${rangeText}`;
    }

    const body = $("#hBody");
    const empty = $("#hEmpty");
    if (!body) return;

    const pager = ensureHistoryPager(body.closest("table"));

    if (!rows.length) {
      body.innerHTML = "";
      empty?.classList.remove("hidden");
      if (pager) pager.innerHTML = "";
      return;
    }
    empty?.classList.add("hidden");

    body.innerHTML = pageRows.map((r) => {
      const code = resolveHistoryDeviceCode(r);
      const placeLabel = formatHistoryPlace(r);
      return `
      <tr data-id="${esc(r.id)}">
        <td class="nowrap" data-l="접수 일시">${esc(fmt(r.date))}</td>
        <td data-l="학교">${esc(r.school)}</td>
        <td data-l="장소">${esc(placeLabel)}${code ? ` <span class="pill gray" style="margin-left:4px">${esc(code)}</span>` : ""}</td>
        <td data-l="장애 유형">${esc(r.faultName)}</td>
        <td data-l="처리 상태">${statusPill(r.status)}</td>
        <td class="num" data-l="해결 시간">${r.minutes != null ? `${r.minutes}분` : "-"}</td>
      </tr>`;
    }).join("");

    $$("tr[data-id]", body).forEach((tr) => {
      tr.addEventListener("click", () => {
        const r = Records.all().find((x) => x.id === tr.dataset.id);
        if (!r) return;
        const code = resolveHistoryDeviceCode(r);
        openModal(`
          ${statusPill(r.status)}
          <h2>${esc(r.faultName)}</h2>
          <p class="muted small">접수 번호 ${esc(r.id)} · ${esc(fmt(r.date))} · ${esc(r.school)} ${esc(formatHistoryPlace(r))} · 접수자 ${esc(r.by || "교사")}</p>
          <div class="cause" style="margin-top:14px">${esc(r.message || "내용 없음")}</div>
          <div class="facts">
            ${code ? `<span class="pill info">장비 번호 ${esc(code)}</span>` : ""}
            <span class="pill gray">AI 확신도 ${r.confidence ?? 0}%</span>
            <span class="pill gray">해결 시간 ${r.minutes != null ? r.minutes + "분" : "진행 중"}</span>
            ${r.ticket ? `<span class="pill bad">접수 ${esc(r.ticket)}</span>` : ""}
            ${r.tel ? `<span class="pill gray">연락처 ${esc(r.tel)}</span>` : ""}
          </div>
          <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn green sm" id="mSolve">해결 완료로 표시</button>
            <button class="btn ghost sm" id="mDel">삭제</button>
            <button class="btn ghost sm" id="mClose">닫기</button>
          </div>`);
        $("#mSolve").onclick = () => {
          Records.update(r.id, { status: "가이드 해결", minutes: r.minutes ?? 10 });
          closeModal();
          drawHistory();
          toast("해결 완료로 변경했습니다");
        };
        $("#mDel").onclick = () => {
          Records.remove(r.id);
          closeModal();
          drawHistory();
          toast("이력을 삭제했습니다");
        };
        $("#mClose").onclick = closeModal;
      });
    });

    if (pager) {
      const pageNums = Array.from({ length: totalPages }, (_, idx) => idx + 1);
      pager.innerHTML = `
        <span class="small muted">페이지당 ${H_PAGE_SIZE}건 · ${hPage} / ${totalPages} 페이지</span>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <button type="button" class="btn ghost sm" id="hPrevPage" ${hPage <= 1 ? "disabled" : ""}>이전</button>
          ${pageNums.map((p) => `<button type="button" class="btn ${p === hPage ? "primary" : "ghost"} sm" data-hpage="${p}">${p}</button>`).join("")}
          <button type="button" class="btn ghost sm" id="hNextPage" ${hPage >= totalPages ? "disabled" : ""}>다음</button>
        </div>`;

      $("#hPrevPage", pager)?.addEventListener("click", () => {
        if (hPage > 1) { hPage -= 1; drawHistory(); }
      });
      $("#hNextPage", pager)?.addEventListener("click", () => {
        if (hPage < totalPages) { hPage += 1; drawHistory(); }
      });
      $$("[data-hpage]", pager).forEach((btn) => {
        btn.addEventListener("click", () => {
          hPage = Number(btn.dataset.hpage) || 1;
          drawHistory();
        });
      });
    }
  }

  /* =========================================================
     관리자 대시보드
     ========================================================= */
  let dashSchool = "";
  const selectedPlaces = new Set();

  function renderDashboard() {
    const u = Auth.user();
    const wrap = $("#dashBody");
    if (!u || u.role !== "admin") {
      wrap.innerHTML = `<div class="panel empty">
        <h3>유지보수 관리자 전용 화면입니다</h3>
        <p>관리자 계정으로 로그인하면 학교별 실시간 상태와 장애 통계를 볼 수 있습니다.</p>
        <div style="margin-top:16px"><a class="btn primary" href="#login-admin">관리자 로그인</a></div>
      </div>`;
      return;
    }
    const targetSc = resolveSchoolName(dashSchool);
    Promise.all([Records.sync(), Schools.sync(), targetSc ? Places.sync(targetSc) : Promise.resolve([])]).then(() => drawDashboard());
    drawDashboard();
  }

  function drawDashboard() {
    const wrap = $("#dashBody");
    if (!wrap) return;
    const all = Records.all();
    const total = all.length;
    const resolved = all.filter((r) => r.status === "자동 복구" || r.status === "가이드 해결").length;
    const onsite = all.filter((r) => r.status === "출동 요청").length;
    const timed = all.filter((r) => typeof r.minutes === "number");
    const avgMin = timed.length ? Math.round(timed.reduce((a, b) => a + b.minutes, 0) / timed.length) : 0;
    const rate = total ? Math.round((resolved / total) * 100) : 0;

    const byFault = {};
    all.forEach((r) => { byFault[r.faultName] = (byFault[r.faultName] || 0) + 1; });
    const topFaults = Object.entries(byFault).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const maxF = Math.max(1, ...topFaults.map(([, c]) => c));

    const schools = Schools.all();
    const savedSchool = store.get("active_school", "");
    if (!dashSchool || !schools.includes(dashSchool)) {
      dashSchool = (savedSchool && schools.includes(savedSchool) ? savedSchool : "") || schools[0] || "";
    }
    const places = dashSchool ? Places.all(dashSchool) : [];
    for (const p of [...selectedPlaces]) {
      if (!places.includes(p)) selectedPlaces.delete(p);
    }
    const allExtra = dashSchool ? Places.devices(dashSchool) : [];
    const poeSwitches = getPoeSwitches(allExtra, places);
    const extraByPlace = {};
    for (const d of allExtra) {
      const key = d.place || d.label;
      if (key) extraByPlace[key] = d;
    }

    wrap.innerHTML = `
      <div class="panel" style="margin-bottom:18px">
        <div class="dash-h"><h2>학교 추가</h2><span class="muted small">등록된 학교 ${schools.length}곳</span></div>
        <form id="addSchoolForm" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center" novalidate>
          <input class="in" id="newSchoolName" type="text" placeholder="학교 이름 입력" aria-label="추가할 학교 이름" style="flex:1;min-width:220px" />
          <button class="btn primary" type="submit">학교 추가</button>
        </form>
        <div class="chips" style="margin-top:12px">
          ${schools.map((sc) => `<span class="chip" style="cursor:default;display:inline-flex;align-items:center;justify-content:center;text-align:center;min-width:104px">${esc(sc)}</span>`).join("")}
        </div>
      </div>

      <div class="panel" style="margin-bottom:18px">
        <div class="dash-h">
          <h2>PoE 스위치 · 무선 AP · 교실 관리</h2>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label class="small muted" for="dashSchoolSelect">대상 학교</label>
            <select class="in sm" id="dashSchoolSelect" style="width:auto;min-width:140px;max-width:220px;padding:6px 10px">
              ${schools.map((sc) => `<option value="${esc(sc)}" ${sc === dashSchool ? "selected" : ""}>${esc(sc)}</option>`).join("")}
            </select>
          </div>
        </div>

        <form id="addPlaceForm" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center" novalidate>
          <select class="in" id="newPlaceDevice" aria-label="장비 종류" style="width:128px">
            <option value="PoE 스위치">PoE 스위치</option>
            <option value="무선 AP" selected>무선 AP</option>
          </select>
          <input class="in" id="newDeviceNum" type="number" min="1" max="9999" placeholder="번호" aria-label="장비 번호" style="width:92px" />
          <select class="in" id="newPlaceFloor" aria-label="층 선택" style="width:94px">
            <option value="1층">1층</option>
            <option value="2층" selected>2층</option>
            <option value="3층">3층</option>
          </select>
          <select class="in" id="newPlaceSwitch" aria-label="코어 및 층 라인" style="width:168px">
            <option value="auto" selected>코어 ↔ 해당 층 라인</option>
            <option value="f1">코어 ↔ 1층 라인</option>
            <option value="f2">코어 ↔ 2층 라인</option>
            <option value="f3">코어 ↔ 3층 라인</option>
          </select>
          <select class="in" id="newPlaceParentPoe" aria-label="연결할 PoE 스위치" style="min-width:170px;flex:1">
            <option value="">상위 PoE 선택 (없으면 층 라인)</option>
            ${poeSwitches.map((p) => `<option value="${esc(p.id)}">${esc(formatPlaceChipLabel(p.label || p.code, p))}${p.floor && !String(p.label || "").includes(p.floor) ? ` (${esc(p.floor)})` : ""}</option>`).join("")}
          </select>
          <input class="in" id="newPlaceName" type="text" placeholder="교실/구역 이름 (선택)" aria-label="추가할 교실 또는 구역 이름" style="flex:1.4;min-width:170px" />
          <button class="btn primary" type="submit">추가</button>
        </form>

        <form id="renamePlaceForm" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px" novalidate>
          <select class="in" id="oldPlaceName" aria-label="기존 항목 선택" style="min-width:175px">
            ${places.map((p) => `<option value="${esc(p)}">${esc(formatPlaceChipLabel(p, extraByPlace[p]))}</option>`).join("")}
          </select>
          <input class="in" id="renamedPlaceInput" type="text" placeholder="새 이름" aria-label="새 이름" style="flex:1;min-width:190px" />
          <button class="btn ghost" type="submit">이름 변경</button>
        </form>

        <div style="margin-top:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
            <span class="small muted">${esc(dashSchool || "학교 미선택")} 항목 (${places.length}개 · ${selectedPlaces.size}개 선택됨)</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn ghost sm" id="toggleAllPlacesBtn">${places.length && selectedPlaces.size === places.length ? "선택 해제" : "전체 선택"}</button>
              <button type="button" class="btn red sm" id="deleteSelectedPlacesBtn" ${selectedPlaces.size ? "" : "disabled"}>선택 삭제 (${selectedPlaces.size})</button>
            </div>
          </div>
          <div class="chips" id="selectablePlaceChips">
            ${places.map((p) => {
      const on = selectedPlaces.has(p);
      const extra = extraByPlace[p];
      const chipText = formatPlaceChipLabel(p, extra);
      return `<button type="button" class="chip" data-place="${esc(p)}" aria-pressed="${on ? "true" : "false"}" style="display:inline-flex;align-items:center;justify-content:center;text-align:center">${on ? "✓ " : ""}${esc(chipText)}</button>`;
    }).join("")}
          </div>
        </div>
      </div>

      <div class="kpis">
        <div class="kpi"><div class="l">최근 30일 접수</div><div class="v">${total}<small>건</small></div><div class="d up">실시간 이력 반영</div></div>
        <div class="kpi"><div class="l">원격·가이드 해결률</div><div class="v">${rate}<small>%</small></div><div class="d up">${resolved}건 처리 완료</div></div>
        <div class="kpi"><div class="l">현장 출동 요청</div><div class="v">${onsite}<small>건</small></div><div class="d down">점검·교체 대상</div></div>
        <div class="kpi"><div class="l">평균 해결 시간</div><div class="v">${avgMin}<small>분</small></div><div class="d up">완료 건 기준</div></div>
      </div>
      <div class="dash">
        <div style="display:grid;gap:18px">
          <div class="panel">
            <div class="dash-h"><h2>주요 장애 유형 TOP 6</h2><span class="live">LIVE</span></div>
            ${topFaults.map(([name, cnt]) => `
              <div class="hbar">
                <span>${esc(name)}</span>
                <div class="tr"><span style="width:${Math.round((cnt / maxF) * 100)}%"></span></div>
                <em>${cnt}</em>
              </div>`).join("") || `<p class="muted small">집계할 이력이 없습니다.</p>`}
          </div>
          <div class="panel">
            <div class="dash-h"><h2>학교별 회선·AP 상태</h2><div class="lg"><span><i style="background:var(--green)"></i>정상</span><span><i style="background:var(--amber)"></i>주의</span><span><i style="background:var(--red)"></i>장애</span></div></div>
            <div class="schools">
              ${schools.map((sc) => {
      const sRecs = all.filter((r) => r.school === sc);
      const badCnt = sRecs.filter((r) => r.status === "출동 요청").length;
      const openCnt = sRecs.filter((r) => r.status !== "자동 복구" && r.status !== "가이드 해결").length;
      const st = badCnt > 0 ? "bad" : openCnt > 0 ? "warn" : "ok";
      const bars = Array.from({ length: 12 }, (_, i) => {
        if (st === "bad" && i === 10) return "bad";
        if (st === "warn" && i === 8) return "warn";
        return "";
      });
      return `<div class="school">
                  <h3><i class="dot ${st}"></i>${esc(sc)}</h3>
                  <div class="bars">${bars.map((cls) => `<i class="${cls}"></i>`).join("")}</div>
                  <div class="sub"><span>이력 ${sRecs.length}건</span><span>${st === "ok" ? "정상" : st === "warn" ? "주의" : "점검 필요"}</span></div>
                </div>`;
    }).join("")}
            </div>
          </div>
        </div>
        <div class="panel recent">
          <div class="dash-h"><h2>최근 접수 내역</h2><a class="btn ghost sm" href="#history">전체 보기</a></div>
          <ul>
            ${all.slice(0, 8).map((r) => `
              <li>
                <div><strong>${esc(r.school)} · ${esc(formatHistoryPlace(r))}</strong><small>${esc(r.faultName)} · ${esc(fmt(r.date))}</small></div>
                <div>${statusPill(r.status)}</div>
              </li>`).join("") || `<li><span class="muted">접수 내역이 없습니다.</span></li>`}
          </ul>
        </div>
      </div>`;

    const schoolSel = $("#dashSchoolSelect", wrap);
    if (schoolSel) {
      schoolSel.addEventListener("change", async () => {
        dashSchool = schoolSel.value;
        store.set("active_school", dashSchool);
        selectedPlaces.clear();
        drawDashboard();
        await Places.sync(dashSchool);
        if (dashSchool === schoolSel.value) drawDashboard();
        toast(`대상 학교를 '${dashSchool}'(으)로 선택했습니다`);
      });
    }

    const schoolForm = $("#addSchoolForm", wrap);
    if (schoolForm) {
      schoolForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = $("#newSchoolName", wrap);
        const res = await Schools.add(input.value);
        if (!res.ok) {
          toast(res.reason === "duplicate" ? "이미 등록된 학교입니다" : "학교 이름을 입력해 주세요");
          input.focus();
          return;
        }
        dashSchool = res.name;
        store.set("active_school", dashSchool);
        selectedPlaces.clear();
        toast(`'${res.name}' 학교를 추가했습니다`);
        drawDashboard();
      });
    }

    const syncDeviceFormFields = () => {
      const devSel = $("#newPlaceDevice", wrap);
      const swSel = $("#newPlaceSwitch", wrap);
      const poeSel = $("#newPlaceParentPoe", wrap);
      if (!devSel || !swSel) return;
      const isPoe = devSel.value === "PoE 스위치";
      swSel.classList.toggle("hidden", !isPoe);
      if (poeSel) {
        poeSel.classList.toggle("hidden", isPoe);
        if (isPoe) poeSel.value = "";
      }
    };
    syncDeviceFormFields();
    $("#newPlaceDevice", wrap)?.addEventListener("change", syncDeviceFormFields);

    const addPlaceForm = $("#addPlaceForm", wrap);
    if (addPlaceForm) {
      addPlaceForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const targetSchool = $("#dashSchoolSelect", wrap)?.value || dashSchool;
        if (!targetSchool) {
          toast("먼저 학교를 추가하거나 선택해 주세요");
          return;
        }
        const device = $("#newPlaceDevice", wrap).value;
        const customNum = $("#newDeviceNum", wrap).value;
        const floor = $("#newPlaceFloor", wrap).value;
        const switchTarget = $("#newPlaceSwitch", wrap).value;
        const parentPoeId = $("#newPlaceParentPoe", wrap).value;
        const input = $("#newPlaceName", wrap);
        const res = await Places.add(input.value, floor, device, switchTarget, targetSchool, parentPoeId, customNum);
        if (!res.ok) {
          if (res.reason === "bad_num") {
            toast("번호는 1부터 9999 사이의 정수로 입력해 주세요");
            $("#newDeviceNum", wrap).focus();
          } else if (res.reason === "dup_num") {
            toast(`이미 사용 중인 번호입니다 (${res.code})`);
            $("#newDeviceNum", wrap).focus();
          } else if (res.reason === "duplicate") {
            toast("이미 등록된 이름입니다");
            input.focus();
          } else {
            toast("이름을 입력해 주세요");
            input.focus();
          }
          return;
        }
        toast(`${targetSchool} · ${res.code} '${res.name}' (${res.betweenText}) 추가 완료`);
        drawDashboard();
      });
    }

    const renamePlaceForm = $("#renamePlaceForm", wrap);
    if (renamePlaceForm) {
      renamePlaceForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const targetSchool = $("#dashSchoolSelect", wrap)?.value || dashSchool;
        const oldName = $("#oldPlaceName", wrap).value;
        const input = $("#renamedPlaceInput", wrap);
        const res = await Places.rename(oldName, input.value, targetSchool);
        if (!res.ok) {
          toast(res.reason === "same" ? "기존 이름과 다릅니다" : "새 이름을 입력해 주세요");
          input.focus();
          return;
        }
        if (selectedPlaces.has(res.oldName)) {
          selectedPlaces.delete(res.oldName);
          selectedPlaces.add(res.newName);
        }
        toast(`${targetSchool}: '${res.oldName}' → '${res.newName}'으로 변경했습니다`);
        drawDashboard();
      });
    }

    $$("#selectablePlaceChips .chip", wrap).forEach((btn) => {
      btn.addEventListener("click", () => {
        const placeName = btn.dataset.place;
        if (!placeName) return;
        if (selectedPlaces.has(placeName)) {
          selectedPlaces.delete(placeName);
        } else {
          selectedPlaces.add(placeName);
        }
        drawDashboard();
        const oldSel = $("#oldPlaceName", wrap);
        if (oldSel && selectedPlaces.has(placeName)) {
          oldSel.value = placeName;
        }
      });
    });

    const toggleAllBtn = $("#toggleAllPlacesBtn", wrap);
    if (toggleAllBtn) {
      toggleAllBtn.addEventListener("click", () => {
        if (places.length && selectedPlaces.size === places.length) {
          selectedPlaces.clear();
        } else {
          selectedPlaces.clear();
          places.forEach((p) => selectedPlaces.add(p));
        }
        drawDashboard();
      });
    }

    const delSelBtn = $("#deleteSelectedPlacesBtn", wrap);
    if (delSelBtn) {
      delSelBtn.addEventListener("click", async () => {
        if (!selectedPlaces.size) return;
        const targetSchool = $("#dashSchoolSelect", wrap)?.value || dashSchool;
        const names = [...selectedPlaces];
        const res = await Places.removeMany(names, targetSchool);
        if (!res.ok) {
          toast("삭제할 항목을 선택해 주세요");
          return;
        }
        res.removed.forEach((n) => selectedPlaces.delete(n));
        toast(`${targetSchool}: ${res.removed.join(", ")} 항목을 삭제했습니다`);
        drawDashboard();
      });
    }
  }

  /* =========================================================
     로그인
     ========================================================= */
  let loginRole = "teacher";
  function fillDemoAccount(role, autoSubmit = false) {
    const targetRole = role === "admin" ? "admin" : "teacher";
    loginRole = targetRole;
    renderLogin(targetRole);
    const acc = USERS.find((x) => x.role === targetRole);
    if (!acc) return;
    $("#lgId").value = acc.id;
    $("#lgPw").value = acc.pw;
    $("#lgErr").textContent = "";
    if (autoSubmit) {
      $("#loginForm").requestSubmit();
    } else {
      toast(`${acc.name} 데모 계정이 입력되었습니다`);
    }
  }

  function renderLogin(presetRole) {
    if (presetRole) loginRole = presetRole;
    const isAdmin = loginRole === "admin";
    $("#tabT").setAttribute("aria-selected", String(!isAdmin));
    $("#tabA").setAttribute("aria-selected", String(isAdmin));

    const hint = $("#lgHint");
    hint.style.background = "transparent";
    hint.style.border = "none";
    hint.style.padding = "0";

    hint.innerHTML = isAdmin
      ? `<button type="button" id="demoFillBtn" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-radius:10px;border:1px solid rgba(59,130,246,.35);background:rgba(59,130,246,.12);color:#93c5fd;font-size:13px;font-weight:500;cursor:pointer;transition:.15s">
           <span>관리자 데모 계정 (<code>admin</code> / <code>admin1234</code>)</span>
           <span style="font-size:12px;font-weight:600;color:#60a5fa">자동 입력 →</span>
         </button>`
      : `<button type="button" id="demoFillBtn" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-radius:10px;border:1px solid rgba(59,130,246,.35);background:rgba(59,130,246,.12);color:#93c5fd;font-size:13px;font-weight:500;cursor:pointer;transition:.15s">
           <span>교직원 데모 계정 (<code>teacher</code> / <code>1234</code>)</span>
           <span style="font-size:12px;font-weight:600;color:#60a5fa">자동 입력 →</span>
         </button>`;
    $("#lgErr").textContent = "";

    const fillBtn = $("#demoFillBtn");
    if (fillBtn) {
      fillBtn.onmouseenter = () => { fillBtn.style.background = "rgba(59,130,246,.2)"; };
      fillBtn.onmouseleave = () => { fillBtn.style.background = "rgba(59,130,246,.12)"; };
      fillBtn.onclick = () => fillDemoAccount(loginRole, false);
    }
  }
  $("#tabT").addEventListener("click", () => renderLogin("teacher"));
  $("#tabA").addEventListener("click", () => renderLogin("admin"));
  $("#loginForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = $("#lgId").value.trim();
    const pw = $("#lgPw").value;
    const u = Auth.login(id, pw, loginRole);
    if (!u) {
      $("#lgErr").textContent = "아이디, 비밀번호 또는 역할 탭을 다시 확인해 주세요.";
      return;
    }
    renderWho();
    toast(`${u.name}님, 환영합니다`);
    go(u.role === "admin" ? "dashboard" : "diagnose");
  });

  /* ---------- 시작 ---------- */
  renderWho();
  Records.sync().catch(() => { });
  Schools.sync().then((list) => {
    const initial = resolveSchoolName();
    const target = list?.[0] || initial;
    return target ? Places.sync(target) : Promise.resolve([]);
  }).catch(() => { });
  route();
}
