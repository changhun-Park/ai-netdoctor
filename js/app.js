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
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toast.tm);
    toast.tm = setTimeout(() => t.classList.add("hidden"), 2600);
  }
  function openModal(html) { $("#modalBody").innerHTML = html; $("#modal").classList.remove("hidden"); $("#modalX")?.focus(); }
  function closeModal() { $("#modal")?.classList.add("hidden"); }
  $("#modalX")?.addEventListener("click", closeModal);
  $("#modal")?.addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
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

  const isAdmin = (u = Auth.user()) => Boolean(u && u.role === "admin");

  function requireLoggedIn(actionLabel = "장애 접수") {
    if (Auth.user()) return true;
    toast(`${actionLabel}는 로그인 후 이용할 수 있습니다.`);
    go("login-teacher");
    return false;
  }

  function renderWho() {
    const u = Auth.user();
    const who = $("#who");
    if (who) {
      who.innerHTML = u
        ? `<span class="name">${esc(u.name)}</span><button class="btn ghost sm" id="logoutBtn">로그아웃</button>`
        : `<a class="btn primary sm" href="#login">로그인</a>`;
      if (u) {
        $("#logoutBtn").onclick = () => {
          Auth.logout();
          renderWho();
          toast("로그아웃했습니다");
          go("home");
        };
      }
    }
    const admin = isAdmin(u);
    $$("[data-admin-only], [data-nav='dashboard'], [data-page='dashboard'], [data-page='admin'], #navDashboard, #navAdmin, a[href='#dashboard'], a[href='#admin']").forEach((el) => {
      el.classList.toggle("hidden", !admin);
      el.style.display = admin ? "" : "none";
    });
    $(".feats")?.classList.toggle("no-admin", !admin);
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
      if (!requireLoggedIn("장애 접수")) return;
      const u = Auth.user();
      const enriched = { ...rec, by: rec?.by || (u?.role === "admin" ? "관리자" : "교사") };
      const list = Records.all();
      list.unshift(enriched);
      store.set("records", list);
      (async () => {
        try {
          if (apiBase()) {
            await fetch(`${apiBase()}/api/records`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(enriched),
            });
            return;
          }
          if (SB.enabled()) {
            await SB.req("POST", "incident_records", { body: SB.toDbRecord(enriched) });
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
      if (list.includes(clean)) return { ok: false, reason: "duplicate" };
      list.push(clean);
      window.SCHOOLS = list;
      store.set("schools", list);
      try {
        if (SB.enabled()) await SB.req("POST", "schools", { body: { name: clean } });
      } catch (e) {
        console.warn("학교 DB 저장 실패(로컬 반영됨):", e.message);
      }
      return { ok: true, name: clean };
    },
  };

  /* ---------- 학교별 장비/교실 목록 (devices 우선, places 폴백) ---------- */
  const FLOOR_SWITCH = {
    "1층": { id: "f1", label: "1층 라인", y: 130, baseX: 390 },
    "2층": { id: "f2", label: "2층 라인", y: 265, baseX: 390 },
    "3층": { id: "f3", label: "3층 라인", y: 400, baseX: 390 },
  };
  const SWITCH_TO_FLOOR = { f1: "1층", f2: "2층", f3: "3층" };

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
    if (!Number.isInteger(n) || n < 1 || n > 9999) return { ok: false, reason: "bad_num" };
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
      if (parsed && !existingLabels.has(parsed.label.toLowerCase())) fromPlaces.push(parsed);
    }
    return [...fromExtra, ...fromPlaces];
  }

  function getPlacesMap() { return store.get("places_by_school", {}) || {}; }
  function setPlacesForSchool(school, list) {
    const map = { ...getPlacesMap(), [school]: list };
    store.set("places_by_school", map);
    window.PLACES = list;
  }
  function getExtraMap() { return store.get("extra_stations_by_school", {}) || {}; }
  function setExtraForSchool(school, list) {
    store.set("extra_stations_by_school", { ...getExtraMap(), [school]: list });
  }

  const Places = {
    all(school = "") {
      const sc = resolveSchoolName(school);
      if (!sc) return [];
      const list = getPlacesMap()[sc];
      if (Array.isArray(list)) { window.PLACES = list; return list; }
      return [];
    },
    devices(school = "") {
      const sc = resolveSchoolName(school);
      return sc && Array.isArray(getExtraMap()[sc]) ? getExtraMap()[sc] : [];
    },
    async sync(school = "") {
      const sc = resolveSchoolName(school);
      if (!sc) return [];
      try {
        if (SB.enabled()) {
          let rows = null;
          try {
            rows = await SB.req("GET", "devices", {
              query: `?select=id,name,school,device_type,code,floor,parent_poe&school=eq.${encodeURIComponent(sc)}&order=id.asc`,
            });
          } catch (_) {
            rows = await SB.req("GET", "places", {
              query: `?select=id,name,school&school=eq.${encodeURIComponent(sc)}&order=id.asc`,
            });
          }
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
              const cleanName = String(r.name || "").replace(/^(PoE-\d+|AP-\d+)\s*/i, "").replace(/^\((.*)\)$/, "$1").trim() || parsed?.place || code;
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
            if (restored.length) setExtraForSchool(sc, restored);
            return names;
          }
        }
        if (apiBase()) {
          const res = await fetch(`${apiBase()}/api/bootstrap?school=${encodeURIComponent(sc)}`);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.places)) { setPlacesForSchool(sc, data.places); return data.places; }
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
      const prefix = isPoeSwitch ? "PoE" : "AP";
      const numCheck = resolveDeviceNumber(customNum, prefix, [...extra, ...getPoeSwitches(extra, list)]);
      if (!numCheck.ok) return { ok: false, reason: numCheck.reason, code: numCheck.code };
      const devNum = numCheck.num;
      const code = `${prefix}-${devNum}`;
      const rawName = String(name || "").trim().replace(/^\((.*)\)$/, "$1").trim();
      const displayLabel = rawName ? `${code} ${rawName}` : `${code} ${devType}`;
      const storeKey = rawName || code;
      if (list.includes(storeKey) || list.includes(displayLabel)) return { ok: false, reason: "duplicate" };

      list.push(storeKey);
      setPlacesForSchool(targetSchool, list);
      const poeList = getPoeSwitches(extra, list);
      const chosenPoe = !isPoeSwitch ? (poeList.find((p) => p.id === parentPoeId) || poeList[poeList.length - 1] || null) : null;
      const resolvedFloor = (isPoeSwitch && switchTarget && SWITCH_TO_FLOOR[switchTarget]) || chosenPoe?.floor || floor || "2층";
      const sw = FLOOR_SWITCH[resolvedFloor] || FLOOR_SWITCH["2층"];
      const parentPoeCode = chosenPoe ? (chosenPoe.code || chosenPoe.label) : null;

      extra.push({
        id: "ex_" + Date.now().toString(36) + "_" + devNum,
        code, num: devNum,
        parentId: chosenPoe ? chosenPoe.id : sw.id,
        parentLabel: parentPoeCode || sw.label,
        school: targetSchool, floor: resolvedFloor, switchId: sw.id,
        x: sw.baseX, y: sw.y, label: displayLabel, device: devType,
        betweenText: parentPoeCode ? `${parentPoeCode} 연결` : `${sw.label} 연결`,
        big: isPoeSwitch, st: "ok", place: storeKey,
      });
      setExtraForSchool(targetSchool, extra);

      try {
        if (SB.enabled()) {
          await SB.req("POST", "devices", {
            body: { name: storeKey, school: targetSchool, device_type: isPoeSwitch ? "poe" : "ap", code, floor: resolvedFloor, parent_poe: parentPoeCode },
          });
        }
      } catch (_) {
        try { if (SB.enabled()) await SB.req("POST", "places", { body: { name: storeKey, school: targetSchool } }); } catch (e) { console.warn("장비 DB 저장 실패:", e.message); }
      }
      return { ok: true, name: storeKey, school: targetSchool, code, label: displayLabel, floor: resolvedFloor, device: devType, betweenText: parentPoeCode ? `${parentPoeCode} 연결` : `${sw.label} 연결` };
    },
    async rename(oldName, newName, school = "") {
      const targetSchool = resolveSchoolName(school);
      const prev = String(oldName || "").trim();
      const next = String(newName || "").trim().replace(/^\((.*)\)$/, "$1").trim();
      if (!prev || !next) return { ok: false, reason: "empty" };
      if (prev === next) return { ok: false, reason: "same" };
      setPlacesForSchool(targetSchool, Places.all(targetSchool).map((p) => (p === prev ? next : p)));
      setExtraForSchool(targetSchool, Places.devices(targetSchool).map((s) => (s.place === prev ? { ...s, place: next, label: s.code ? `${s.code} ${next}` : next } : s)));
      store.set("records", store.get("records", []).map((r) => (r.school === targetSchool && r.place === prev ? { ...r, place: next } : r)));
      try {
        if (SB.enabled()) {
          await SB.req("PATCH", "devices", { query: `?school=eq.${encodeURIComponent(targetSchool)}&name=eq.${encodeURIComponent(prev)}`, body: { name: next } });
          await SB.req("PATCH", "incident_records", { query: `?school=eq.${encodeURIComponent(targetSchool)}&place=eq.${encodeURIComponent(prev)}`, body: { place: next } });
        }
      } catch (_) {
        try { if (SB.enabled()) await SB.req("PATCH", "places", { query: `?school=eq.${encodeURIComponent(targetSchool)}&name=eq.${encodeURIComponent(prev)}`, body: { name: next } }); } catch (e) { console.warn("장비 이름 변경 실패:", e.message); }
      }
      return { ok: true, oldName: prev, newName: next, school: targetSchool };
    },
    async removeMany(names, school = "") {
      const targetSchool = resolveSchoolName(school);
      const targets = [...new Set((names || []).map((n) => String(n || "").trim()).filter(Boolean))];
      if (!targets.length) return { ok: false, reason: "empty" };
      const targetSet = new Set(targets);
      setPlacesForSchool(targetSchool, Places.all(targetSchool).filter((p) => !targetSet.has(p)));
      setExtraForSchool(targetSchool, Places.devices(targetSchool).filter((s) => !targetSet.has(s.place) && !targetSet.has(s.label)));
      if (SB.enabled()) {
        for (const t of targets) {
          try {
            await SB.req("DELETE", "devices", { query: `?school=eq.${encodeURIComponent(targetSchool)}&name=eq.${encodeURIComponent(t)}` });
          } catch (_) {
            try { await SB.req("DELETE", "places", { query: `?school=eq.${encodeURIComponent(targetSchool)}&name=eq.${encodeURIComponent(t)}` }); } catch (e) { console.warn("장비 삭제 실패:", e.message); }
          }
        }
      }
      return { ok: true, removed: targets, school: targetSchool };
    },
  };

  /* ---------- 라우터 ---------- */
  const VIEWS = ["home", "diagnose", "logs", "guides", "history", "dashboard", "login"];
  const LOGIN_ONLY = ["diagnose", "logs", "history"];
  let current = "";
  let liveTimer = null;
  let afterLogin = null;
  function go(name) { if (location.hash !== "#" + name) location.hash = name; else route(); }
  function route() {
    let h = location.hash.slice(1) || "home";
    let loginRole = null;
    if (h === "login-teacher") { h = "login"; loginRole = "teacher"; }
    if (h === "login-admin") { h = "login"; loginRole = "admin"; }
    if (!VIEWS.includes(h)) h = "home";

    renderWho();

    if (h === "dashboard" && !isAdmin()) {
      toast(!Auth.user() ? "관리자 로그인이 필요합니다" : "관리자 대시보드는 유지보수 관리자만 이용할 수 있습니다");
      location.replace(Auth.user() ? "#home" : "#login-admin");
      return;
    }
    if (LOGIN_ONLY.includes(h) && !Auth.user()) {
      afterLogin = h;
      toast("로그인한 뒤에 이용할 수 있습니다");
      location.replace("#login-teacher");
      return;
    }

    clearInterval(liveTimer);
    $$("[data-view]").forEach((s) => s.classList.toggle("hidden", s.dataset.view !== h));
    $$("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === h));
    $("#nav")?.classList.remove("open");
    $("#menuBtn")?.setAttribute("aria-expanded", "false");
    if (current !== h) window.scrollTo(0, 0);
    current = h;
    ({ home: renderHome, diagnose: renderDiagnose, logs: () => { }, guides: renderGuides, history: renderHistory, dashboard: renderDashboard, login: () => renderLogin(loginRole) }[h])();
  }
  window.addEventListener("hashchange", route);
  $("#menuBtn")?.addEventListener("click", () => {
    const open = $("#nav").classList.toggle("open");
    $("#menuBtn").setAttribute("aria-expanded", String(open));
  });

  /* =========================================================
     홈: 학교망 노선도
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
    if (["ap_down", "hw", "isp", "loop"].includes(r.faultId)) return { st: "bad", issue: r.faultId };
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
    if (parsed) return parsed.place && parsed.place !== parsed.code ? `${parsed.code} ${parsed.place}` : parsed.code;
    if (extra?.code) return cleanPlace && cleanPlace !== extra.code ? `${extra.code} ${cleanPlace}` : extra.code;
    return cleanPlace;
  }

  function buildFloorStations(schoolPlaces, extraDevices) {
    const known = new Set();
    const rawDevices = [];
    for (const d of extraDevices || []) {
      const keys = [String(d.rawName || "").trim().toLowerCase(), String(d.place || "").trim().toLowerCase(), String(d.code || "").trim().toUpperCase()].filter(Boolean);
      keys.forEach((k) => known.add(k));
      const cleanPlace = String(d.place || "").replace(/^\((.*)\)$/, "$1").trim();
      const cleanLabel = d.code && cleanPlace && cleanPlace !== d.code ? `${d.code} ${cleanPlace}` : String(d.label || d.place || "").replace(/^\((.*)\)$/, "$1").trim();
      rawDevices.push({ id: d.id, code: d.code || "", parentId: d.parentId || "", parentLabel: d.parentLabel || "", floor: d.floor || "", rawName: d.rawName || d.place || d.label, place: cleanPlace || d.place || d.label, label: cleanLabel, device: d.device || (/^POE-/i.test(d.code || "") ? "PoE 스위치" : "무선 AP"), big: d.device === "PoE 스위치" || /^POE-/i.test(d.code || "") });
    }
    for (const raw of schoolPlaces || []) {
      const parsed = parseDeviceFromPlaceName(raw);
      if (!parsed) continue;
      const keys = [String(parsed.rawName || "").trim().toLowerCase(), String(parsed.place || "").trim().toLowerCase(), String(parsed.code || "").trim().toUpperCase()].filter(Boolean);
      if (keys.some((k) => known.has(k))) continue;
      keys.forEach((k) => known.add(k));
      rawDevices.push({ id: parsed.id, code: parsed.code, parentId: "", parentLabel: "", floor: parsed.floor, rawName: parsed.rawName, place: parsed.place, label: parsed.place && parsed.place !== parsed.code ? `${parsed.code} ${parsed.place}` : parsed.code, device: parsed.device, big: parsed.device === "PoE 스위치" });
    }

    const buckets = [[], [], []];
    rawDevices.forEach((item, idx) => buckets[inferFloorIndex(item, idx)].push(item));
    const activeFloors = buckets.map((list) => list.length > 0);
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
      aps.forEach((ap, i) => {
        let matchedPoe = poes.find((p) => p.id === ap.parentId);
        if (!matchedPoe && ap.parentLabel) {
          const pl = String(ap.parentLabel).toLowerCase();
          matchedPoe = poes.find((p) => String(p.code || "").toLowerCase() === pl || String(p.label || "").toLowerCase() === pl);
        }
        if (!matchedPoe && poes.length > 0) matchedPoe = poes[i % poes.length];
        if (matchedPoe) poeChildren.get(matchedPoe.id || `poe_${fIdx}_${poes.indexOf(matchedPoe)}`).push(ap);
        else unlinkedAps.push(ap);
      });

      let cursorX = 385;
      poes.forEach((poe, pIdx) => {
        const nodeId = poe.id || `poe_${fIdx}_${pIdx}`;
        const children = poeChildren.get(nodeId) || [];
        positioned.push({ ...poe, id: nodeId, x: cursorX, y: mainY, lp: "up", betweenText: `${fIdx + 1}층 라인 · ${poe.code || poe.label}`, st: "ok" });
        children.forEach((ap, cIdx) => {
          const apX = cursorX + (cIdx === 0 ? 0 : cIdx * 84);
          const apY = mainY + 46;
          branchEdges.push({ fromX: cursorX, fromY: mainY, toX: apX, toY: apY });
          positioned.push({ ...ap, x: apX, y: apY, lp: "down", parentLabel: poe.code || poe.label, betweenText: `${poe.code || poe.label} 하위 AP`, st: "ok" });
        });
        cursorX += Math.max(98, (Math.max(1, children.length) - 1) * 84 + 94);
      });
      unlinkedAps.forEach((ap, uIdx) => positioned.push({ ...ap, x: cursorX + uIdx * 88, y: mainY, lp: "down", betweenText: `${fIdx + 1}층 직결 AP`, st: "ok" }));
    });
    return { stations: positioned, branchEdges, activeFloors };
  }

  function renderMap() {
    const locked = !Auth.user();
    const mapLive = $("#mapLive");
    const mapLocked = $("#mapLocked");
    if (mapLive) mapLive.classList.toggle("hidden", locked);
    if (mapLocked) mapLocked.classList.toggle("hidden", !locked);

    if (locked && mapLive && mapLocked) {
      if ($("#netmap")) $("#netmap").innerHTML = "";
      if ($("#mapAlert")) $("#mapAlert").innerHTML = "";
      return;
    }

    const allSchools = Schools.all();
    const savedSchool = store.get("active_school", "");
    const activeSchool = (savedSchool && allSchools.includes(savedSchool) ? savedSchool : "") || allSchools[0] || "";
    const openRecs = activeSchool ? Records.all().filter((r) => r.school === activeSchool && r.status !== "자동 복구" && r.status !== "가이드 해결") : [];

    const byPlace = {};
    for (const r of openRecs) {
      if (!r.place) continue;
      const next = faultToMapState(r);
      const prev = byPlace[r.place];
      if (!prev || (prev.st !== "bad" && next.st === "bad")) byPlace[r.place] = { ...next, faultName: r.faultName, message: r.message };
    }

    const { stations: floorStations, branchEdges, activeFloors } = buildFloorStations(
      activeSchool ? Places.all(activeSchool) : [],
      activeSchool ? Places.devices(activeSchool) : []
    );

    const items = [...CORE_STATIONS, ...floorStations].map((s) => {
      const hit = (s.rawName && byPlace[s.rawName]) || (s.place && byPlace[s.place]) || null;
      return hit ? { ...s, st: hit.st, issue: hit.issue, recNote: hit.message } : { ...s, st: "ok", issue: null, recNote: "" };
    });

    if ($("#mapSchool")) {
      if (!allSchools.length) {
        $("#mapSchool").innerHTML = `<span class="small">등록된 학교가 없습니다</span>`;
      } else {
        $("#mapSchool").innerHTML = `<select class="in sm" id="mapSchoolSelect" style="width:auto;min-width:136px;max-width:205px;background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.35);font-weight:600;font-size:13px;padding:4px 8px;border-radius:8px">${allSchools.map((sc) => `<option value="${esc(sc)}" ${sc === activeSchool ? "selected" : ""} style="color:#111;background:#fff">${esc(sc)}</option>`).join("")}</select>`;
        $("#mapSchoolSelect")?.addEventListener("change", async (e) => {
          const chosen = e.target.value;
          store.set("active_school", chosen);
          renderMap();
          await Places.sync(chosen);
          if (store.get("active_school", "") === chosen && current === "home") renderMap();
        });
      }
    }

    const maxRowX = (y) => {
      const rowNodes = items.filter((s) => s.y === y);
      return rowNodes.length ? Math.max(...rowNodes.map((s) => s.x + 18)) : 410;
    };
    const lines = ["M65 60 H285"];
    if (activeFloors[0]) lines.push(`M285 60 L345 ${FLOOR_Y[0]} H${maxRowX(FLOOR_Y[0])}`);
    if (activeFloors[1]) lines.push(`M285 60 V${FLOOR_Y[1]} H${maxRowX(FLOOR_Y[1])}`);
    if (activeFloors[2]) lines.push(`M285 60 L245 100 V${FLOOR_Y[2]} H${maxRowX(FLOOR_Y[2])}`);
    branchEdges.forEach((e) => lines.push(e.fromX === e.toX ? `M${e.fromX} ${e.fromY} V${e.toY}` : `M${e.fromX} ${e.fromY} V${e.toY} H${e.toX}`));

    const svgEl = $("#netmap");
    if (!svgEl) return;
    svgEl.setAttribute("viewBox", `0 0 ${Math.max(660, ...items.map((s) => s.x + 60))} ${Math.max(250, ...items.map((s) => s.y + 72))}`);
    let svg = lines.map((d) => `<path d="${d}" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
    svg += items.map((s) => {
      const r = s.big ? 10 : 8;
      const linesText = splitLabelLines(s.label);
      const baseY = s.lp === "up" ? s.y - 16 - (linesText.length - 1) * 12 : s.y + 19;
      const fill = s.st === "bad" ? ST_COL.bad : "#fff";
      const ring = s.st === "ok" && !s.big ? "#0847c7" : ST_COL[s.st];
      return `<g class="station" data-id="${s.id}" tabindex="0" role="button">${s.st !== "ok" ? `<circle class="pulse" cx="${s.x}" cy="${s.y}" r="${r + 2}" fill="${ST_COL[s.st]}"/>` : ""}<circle class="o" cx="${s.x}" cy="${s.y}" r="${r}" fill="${fill}" stroke="${ring}" stroke-width="${s.big ? 4.5 : 3.5}"/><text x="${s.x}" y="${baseY}" text-anchor="middle" fill="#fff" font-size="10.5" font-weight="${s.st === "ok" ? 500 : 700}">${linesText.map((part, idx) => `<tspan x="${s.x}" dy="${idx === 0 ? 0 : 12}">${esc(part)}</tspan>`).join("")}</text></g>`;
    }).join("");
    svgEl.innerHTML = svg;

    $$("#netmap .station").forEach((g) => {
      const open = () => {
        const s = items.find((x) => x.id === g.dataset.id);
        if (!s) return;
        const cleanLabel = splitLabelLines(s.label).join(" ");
        if (s.st !== "ok") {
          const f = faultById(s.issue) || faultById("ap_down") || { name: "네트워크 장애", cause: "점검이 필요합니다." };
          prefill = { school: activeSchool, place: s.rawName || s.place || cleanLabel, symptoms: [f.id === "ap_down" ? "와이파이가 안 보여요" : "와이파이가 자꾸 끊겨요"], message: s.recNote || `${cleanLabel} ${f.name} 증상이 있어요.` };
          openModal(`<span class="pill ${s.st === "bad" ? "bad" : "warn"}">${s.st === "bad" ? "장애" : "주의"}</span><h2>${esc(cleanLabel)}</h2><p>${esc(f.name)} 의심. ${esc(f.cause)}</p><div style="margin-top:18px;display:flex;gap:10px"><button class="btn primary" id="mGo">이 장애 진단하기</button><button class="btn ghost" id="mClose">닫기</button></div>`);
          $("#mGo").onclick = () => { if (!requireLoggedIn("장애 진단")) return; closeModal(); go("diagnose"); };
          $("#mClose").onclick = closeModal;
        } else {
          toast(`${cleanLabel}: 정상 동작 중입니다`);
        }
      };
      g.addEventListener("click", open);
    });

    const bads = items.filter((x) => x.st === "bad");
    const warns = items.filter((x) => x.st === "warn");
    const focus = bads[0] || warns[0];
    if ($("#mapAlert")) {
      if (!focus) {
        $("#mapAlert").innerHTML = `<i class="dot ok"></i><span><b>미해결 장애 없음</b></span>`;
      } else {
        $("#mapAlert").innerHTML = `<i class="dot ${bads.length ? "bad" : "warn"}"></i><span>${bads.length ? "장애 접수" : "주의"}</span><button class="btn primary sm" id="mapGo">바로 진단</button>`;
        $("#mapGo").onclick = () => { if (!requireLoggedIn("장애 진단")) return; $(`#netmap [data-id="${focus.id}"]`)?.dispatchEvent(new Event("click")); };
      }
    }
  }

  function renderHome() {
    renderMap();
    const sc = resolveSchoolName();
    Promise.all([Records.sync(), sc ? Places.sync(sc) : Promise.resolve([])]).then(() => { if (current === "home") renderMap(); });
    if ($("#noticeList")) $("#noticeList").innerHTML = (window.NOTICES || []).map((n) => `<li><span>${esc(n.title)}</span><time>${esc(n.date)}</time></li>`).join("");
  }

  /* =========================================================
     장애 진단
     ========================================================= */
  let prefill = null, dxLog = "", dxInit = false, running = false;
  function populateDxPlaces(school, preferredPlace = "") {
    const allPlaces = Places.all(school);
    if ($("#dxPlace")) {
      $("#dxPlace").innerHTML = allPlaces.map((p) => `<option>${esc(p)}</option>`).join("");
      if (preferredPlace && allPlaces.includes(preferredPlace)) $("#dxPlace").value = preferredPlace;
    }
  }
  function initDiagnose() {
    if (dxInit) return; dxInit = true;
    const initialSchool = resolveSchoolName();
    if ($("#dxSchool")) {
      $("#dxSchool").innerHTML = Schools.all().map((s) => `<option>${esc(s)}</option>`).join("");
      if (Schools.all().includes(initialSchool)) $("#dxSchool").value = initialSchool;
      $("#dxSchool").addEventListener("change", async () => { const sc = $("#dxSchool").value; populateDxPlaces(sc); await Places.sync(sc); populateDxPlaces(sc, $("#dxPlace")?.value); });
    }
    populateDxPlaces($("#dxSchool")?.value);
    if ($("#dxSymptoms")) {
      $("#dxSymptoms").innerHTML = (window.SYMPTOMS || []).map((s) => `<button type="button" class="chip" aria-pressed="false">${esc(s.label)}</button>`).join("");
      $$("#dxSymptoms .chip").forEach((c) => c.addEventListener("click", () => c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"))));
    }
    $("#dxForm")?.addEventListener("submit", (e) => { e.preventDefault(); runDiagnose(); });
  }
  function renderDiagnose() {
    if (!requireLoggedIn("장애 진단")) return;
    initDiagnose();
    const schools = Schools.all();
    const targetSchool = prefill?.school || schools[0] || "";
    if ($("#dxSchool")) {
      $("#dxSchool").innerHTML = schools.map((s) => `<option>${esc(s)}</option>`).join("");
      if (schools.includes(targetSchool)) $("#dxSchool").value = targetSchool;
    }
    populateDxPlaces(targetSchool, prefill?.place || $("#dxPlace")?.value);
    if (prefill) {
      if ($("#dxMsg")) $("#dxMsg").value = prefill.message || "";
      const auto = prefill.auto; prefill = null;
      if (auto) { runDiagnose(); return; }
    }
    if ($("#dxResult") && !$("#dxResult").dataset.state) $("#dxResult").innerHTML = `<div class="empty"><h3>증상을 입력해 주세요</h3></div>`;
  }
  async function runDiagnose() {
    if (!requireLoggedIn("장애 진단 및 접수") || running) return;
    const message = ($("#dxMsg")?.value || "").trim();
    const symptoms = $$("#dxSymptoms .chip[aria-pressed=true]").map((c) => c.textContent);
    if (!message && !symptoms.length && !dxLog) { if ($("#dxErr")) $("#dxErr").textContent = "증상이나 오류 내용을 입력해 주세요."; return; }
    running = true; if ($("#dxBtn")) $("#dxBtn").disabled = true;
    const school = $("#dxSchool")?.value || resolveSchoolName();
    const place = $("#dxPlace")?.value || "";
    const result = window.Engine?.diagnose ? window.Engine.diagnose({ message, symptoms, log: dxLog }) : { matched: false, candidates: [] };
    running = false; if ($("#dxBtn")) $("#dxBtn").disabled = false;
    const f = result.matched ? result.candidates[0] : { id: "unknown", name: "원인 미상", minutes: 60, cat: "기타", level: "보통", cause: "확인 필요", steps: [], evidence: [] };
    const rec = { id: "R" + Date.now().toString().slice(-6), date: new Date().toISOString(), school, place, faultId: f.id, faultName: f.name, message: message || symptoms.join(", "), status: "진행 중", minutes: null, confidence: f.confidence || 0 };
    Records.add(rec);
    if ($("#dxResult")) {
      $("#dxResult").dataset.state = "result";
      $("#dxResult").innerHTML = `<h2>${esc(f.name)}</h2><p>${esc(f.cause)}</p><p class="small muted">접수 번호 ${esc(rec.id)}</p>`;
    }
  }

  /* =========================================================
     가이드 / 이력
     ========================================================= */
  function renderGuides() {
    if ($("#gList") && !$("#gList").innerHTML.trim()) {
      $("#gList").innerHTML = (window.FAULTS || []).map((f) => `<div class="guide"><h3>${esc(f.name)}</h3><p>${esc(f.cause)}</p></div>`).join("");
    }
  }
  function renderHistory() {
    if (!requireLoggedIn("장애 이력")) return;
    const rows = Records.all();
    const body = $("#hBody");
    if (body) {
      body.innerHTML = rows.map((r) => `<tr><td>${esc(fmt(r.date))}</td><td>${esc(r.school)}</td><td>${esc(r.place)}</td><td>${esc(r.faultName)}</td><td>${statusPill(r.status)}</td><td>${r.minutes != null ? `${r.minutes}분` : "-"}</td></tr>`).join("");
    }
  }

  /* =========================================================
     관리자 대시보드
     ========================================================= */
  let dashSchool = "";
  function renderDashboard() {
    if (!isAdmin()) {
      toast(!Auth.user() ? "관리자 로그인이 필요합니다" : "관리자 대시보드는 관리자만 이용할 수 있습니다");
      go(Auth.user() ? "home" : "login-admin");
      return;
    }
    const targetSc = resolveSchoolName(dashSchool);
    Promise.all([Records.sync(), Schools.sync(), targetSc ? Places.sync(targetSc) : Promise.resolve([])]).then(() => drawDashboard());
    drawDashboard();
  }
  function drawDashboard() {
    if (!isAdmin()) return;
    const wrap = $("#dashBody");
    if (!wrap) return;
    const schools = Schools.all();
    dashSchool = (dashSchool && schools.includes(dashSchool) ? dashSchool : "") || schools[0] || "";
    const places = dashSchool ? Places.all(dashSchool) : [];
    wrap.innerHTML = `<div class="panel"><h2>학교·장비 관리 (${esc(dashSchool)})</h2><p class="small muted">등록 장비 ${places.length}개 · 이력 ${Records.all().length}건</p></div>`;
  }

  /* =========================================================
     로그인
     ========================================================= */
  let loginRole = "teacher";
  function renderLogin(presetRole) {
    if (presetRole) loginRole = presetRole;
    $("#tabT")?.setAttribute("aria-selected", String(loginRole !== "admin"));
    $("#tabA")?.setAttribute("aria-selected", String(loginRole === "admin"));
    if ($("#lgErr")) $("#lgErr").textContent = "";
  }
  $("#tabT")?.addEventListener("click", () => renderLogin("teacher"));
  $("#tabA")?.addEventListener("click", () => renderLogin("admin"));
  $("#loginForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const u = Auth.login($("#lgId")?.value.trim(), $("#lgPw")?.value, loginRole);
    if (!u) { if ($("#lgErr")) $("#lgErr").textContent = "계정 정보를 확인해 주세요."; return; }
    renderWho();
    toast(`${u.name}님, 환영합니다`);
    const target = afterLogin; afterLogin = null;
    go(u.role === "admin" ? "dashboard" : (target || "diagnose"));
  });

  /* ---------- 시작 ---------- */
  renderWho();
  Records.sync().catch(() => { });
  Schools.sync().then((list) => {
    const target = list?.[0] || resolveSchoolName();
    return target ? Places.sync(target) : Promise.resolve([]);
  }).catch(() => { });
  route();
}
