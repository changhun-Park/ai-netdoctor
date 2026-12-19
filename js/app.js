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

  /* ---------- 로그인 ---------- */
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
    $$("[data-admin-only], [data-nav='dashboard']").forEach((el) => {
      el.classList.toggle("hidden", !admin);
      el.style.display = admin ? "" : "none";
    });
    $(".feats")?.classList.toggle("no-admin", !admin);
  }

  /* ---------- Supabase / FastAPI 연동 ---------- */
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
    const raw = (window.CONFIG?.API_BASE || "").trim().replace(/\/+$/, "");
    if (!raw) return "";
    if (typeof location !== "undefined" && raw === location.origin && !window.CONFIG?.ENABLE_SAME_ORIGIN_API) {
      return "";
    }
    return raw;
  }

  /* ---------- 장애 이력 ---------- */
  const Records = {
    all() {
      const r = store.get("records", []);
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
          if (SB.enabled()) await SB.req("POST", "incident_records", { body: SB.toDbRecord(enriched) });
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
            await SB.req("PATCH", "incident_records", { query: `?id=eq.${encodeURIComponent(id)}`, body: dbPatch });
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
          if (SB.enabled()) await SB.req("DELETE", "incident_records", { query: `?id=eq.${encodeURIComponent(id)}` });
        } catch (e) {
          console.warn("이력 삭제 폴백:", e.message);
        }
      })();
    },
  };

  /* ---------- 학교 목록 ---------- */
  const Schools = {
    all() {
      const saved = store.get("schools", null);
      if (Array.isArray(saved) && saved.length) {
        window.SCHOOLS = saved;
        return saved;
      }
      return Array.isArray(window.SCHOOLS) ? window.SCHOOLS : [];
    },
    async add(name) {
      const clean = String(name || "").trim();
      if (!clean) return { ok: false, reason: "empty" };
      const list = [...Schools.all()];
      if (list.includes(clean)) return { ok: false, reason: "duplicate" };
      list.push(clean);
      window.SCHOOLS = list;
      store.set("schools", list);
      if (!getPlacesMap()[clean]) setPlacesForSchool(clean, []);
      if (!getExtraMap()[clean]) setExtraForSchool(clean, []);
      try {
        if (SB.enabled()) await SB.req("POST", "schools", { body: { name: clean } });
      } catch (e) {
        console.warn("학교 추가 동기화 폴백:", e.message);
      }
      return { ok: true, name: clean };
    },
    async sync() {
      try {
        if (apiBase()) {
          const res = await fetch(`${apiBase()}/api/bootstrap`);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.schools) && data.schools.length) {
              window.SCHOOLS = data.schools;
              store.set("schools", data.schools);
              return data.schools;
            }
          }
        }
        if (SB.enabled()) {
          const rows = await SB.req("GET", "schools", { query: "?select=*&order=id.asc" });
          if (Array.isArray(rows) && rows.length) {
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
  };

  /* ---------- 학교별 장비/교실 목록 ---------- */
  const FLOOR_SWITCH = {
    "1층": { id: "f1", label: "1층 라인", y: 130, baseX: 390 },
    "2층": { id: "f2", label: "2층 라인", y: 265, baseX: 390 },
    "3층": { id: "f3", label: "3층 라인", y: 400, baseX: 390 },
  };

  function resolveSchoolName(school = "") {
    const clean = String(school || "").trim();
    if (clean) return clean;
    const saved = store.get("active_school", "");
    if (saved) return saved;
    const list = Schools.all();
    return list[0] || "";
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
      if (Array.isArray(list) && list.length) { window.PLACES = list; return list; }
      return Array.isArray(window.PLACES) ? window.PLACES : [];
    },
    devices(school = "") {
      const sc = resolveSchoolName(school);
      return sc && Array.isArray(getExtraMap()[sc]) ? getExtraMap()[sc] : [];
    },
    getPoeSwitches(school = "") {
      const sc = resolveSchoolName(school);
      if (!sc) return [];
      const fromExtra = Places.devices(sc).filter((d) => d.device === "PoE 스위치" || /^POE-/i.test(d.code || ""));
      const seen = new Set(fromExtra.map((d) => String(d.code || d.label).toUpperCase()));
      const fromPlaces = Places.all(sc)
        .map(parseDeviceFromPlaceName)
        .filter((p) => p && p.device === "PoE 스위치" && !seen.has(p.code.toUpperCase()));
      return [...fromExtra, ...fromPlaces];
    },
    async add(school, placeName, meta = {}) {
      const sc = resolveSchoolName(school);
      const rawPlace = String(placeName || "").trim();
      const devType = meta.deviceType || "무선 AP";
      const isPoe = devType === "PoE 스위치";
      const floor = meta.floor || "2층";
      const sw = FLOOR_SWITCH[floor] || FLOOR_SWITCH["2층"];
      const parentPoe = !isPoe && meta.parentPoe ? String(meta.parentPoe).trim() : "";
      if (!sc) return { ok: false, reason: "no_school" };
      const list = [...Places.all(sc)];
      const extra = [...Places.devices(sc)];
      const prefix = isPoe ? "PoE" : "AP";
      const usedNums = new Set();
      [...list, ...extra.map((d) => d.rawName || d.label || "")].forEach((item) => {
        const m = String(item).match(new RegExp(`^${prefix}-(\\d+)`, "i"));
        if (m) usedNums.add(parseInt(m[1], 10));
      });
      let num = parseInt(String(meta.codeNum || "").trim(), 10);
      if (!Number.isFinite(num) || num <= 0) {
        num = 1;
        while (usedNums.has(num)) num += 1;
      }
      const code = `${prefix}-${num}`;
      const label = rawPlace ? `${code} ${rawPlace}` : code;
      const storeName = rawPlace || label;
      if (list.some((x) => x.toLowerCase() === storeName.toLowerCase() || x.toLowerCase() === label.toLowerCase())) {
        return { ok: false, reason: "duplicate" };
      }
      list.push(storeName);
      setPlacesForSchool(sc, list);
      extra.push({
        id: "ex_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        code,
        parentId: isPoe ? sw.id : "",
        parentLabel: isPoe ? sw.label : parentPoe,
        school: sc,
        floor,
        switchId: sw.id,
        x: sw.baseX,
        y: sw.y,
        label,
        device: devType,
        betweenText: parentPoe ? `${parentPoe} 연결` : `${sw.label} 연결`,
        big: isPoe,
        st: "ok",
        place: storeName,
        rawName: storeName,
      });
      setExtraForSchool(sc, extra);
      try {
        if (SB.enabled()) {
          await SB.req("POST", "devices", {
            body: { name: storeName, school: sc, device_type: isPoe ? "poe" : "ap", code, floor, parent_poe: parentPoe || null },
          });
        }
      } catch (e) {
        console.warn("장비 추가 동기화 폴백:", e.message);
      }
      return { ok: true, name: storeName, code, label };
    },
    async rename(school, oldName, newName) {
      const sc = resolveSchoolName(school);
      const oldClean = String(oldName || "").trim();
      const newClean = String(newName || "").trim();
      if (!sc || !oldClean || !newClean) return { ok: false, reason: "empty" };
      const list = [...Places.all(sc)];
      const idx = list.findIndex((x) => x === oldClean);
      if (idx === -1) return { ok: false, reason: "not_found" };
      if (list.some((x, i) => i !== idx && x.toLowerCase() === newClean.toLowerCase())) return { ok: false, reason: "duplicate" };
      list[idx] = newClean;
      setPlacesForSchool(sc, list);
      const extra = Places.devices(sc).map((d) => {
        if (d.rawName !== oldClean && d.place !== oldClean && d.label !== oldClean) return d;
        const code = d.code || parseDeviceFromPlaceName(newClean)?.code || "";
        return { ...d, rawName: newClean, place: newClean, label: code ? `${code} ${newClean}` : newClean };
      });
      setExtraForSchool(sc, extra);
      try {
        if (SB.enabled()) {
          await SB.req("PATCH", "devices", {
            query: `?school=eq.${encodeURIComponent(sc)}&name=eq.${encodeURIComponent(oldClean)}`,
            body: { name: newClean },
          });
        }
      } catch (e) {
        console.warn("장비 이름 변경 폴백:", e.message);
      }
      return { ok: true, name: newClean };
    },
    async removeMany(school, names) {
      const sc = resolveSchoolName(school);
      const targets = new Set((names || []).map((x) => String(x || "").trim()).filter(Boolean));
      if (!sc || !targets.size) return 0;
      const list = Places.all(sc).filter((x) => !targets.has(x));
      setPlacesForSchool(sc, list);
      const extra = Places.devices(sc).filter((d) => !targets.has(d.rawName) && !targets.has(d.place) && !targets.has(d.label));
      setExtraForSchool(sc, extra);
      for (const n of targets) {
        try {
          if (SB.enabled()) {
            await SB.req("DELETE", "devices", { query: `?school=eq.${encodeURIComponent(sc)}&name=eq.${encodeURIComponent(n)}` });
          }
        } catch (e) {
          console.warn("장비 삭제 폴백:", e.message);
        }
      }
      return targets.size;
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
          if (Array.isArray(rows) && rows.length) {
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
                school: sc, floor, switchId: sw.id, x: sw.baseX, y: sw.y,
                label: cleanName && cleanName !== code ? `${code} ${cleanName}` : code,
                device: devType,
                betweenText: parentCode ? `${parentCode} 연결` : `${sw.label} 연결`,
                big: isPoe, st: "ok", place: r.name, rawName: r.name, fromDb: true,
              });
            });
            if (restored.length) setExtraForSchool(sc, restored);
            return names;
          }
        }
      } catch (e) {
        console.warn("학교별 장비 동기화 폴백:", e.message);
      }
      return Places.all(sc);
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
    ({
      home: renderHome,
      diagnose: renderDiagnose,
      logs: renderLogs,
      guides: renderGuides,
      history: renderHistory,
      dashboard: renderDashboard,
      login: () => renderLogin(loginRole),
    }[h])();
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
        positioned.push({ ...poe, id: nodeId, x: cursorX, y: mainY, lp: "up", st: "ok" });
        children.forEach((ap, cIdx) => {
          const apX = cursorX + (cIdx === 0 ? 0 : cIdx * 84);
          const apY = mainY + 46;
          branchEdges.push({ fromX: cursorX, fromY: mainY, toX: apX, toY: apY });
          positioned.push({ ...ap, x: apX, y: apY, lp: "down", st: "ok" });
        });
        cursorX += Math.max(98, (Math.max(1, children.length) - 1) * 84 + 94);
      });
      unlinkedAps.forEach((ap, uIdx) => positioned.push({ ...ap, x: cursorX + uIdx * 88, y: mainY, lp: "down", st: "ok" }));
    });
    return { stations: positioned, branchEdges, activeFloors };
  }

  function renderMap() {
    const locked = !Auth.user();
    $("#mapLive")?.classList.toggle("hidden", locked);
    $("#mapLocked")?.classList.toggle("hidden", !locked);
    if (locked) {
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
    const { stations: floorStations, branchEdges, activeFloors } = buildFloorStations(activeSchool ? Places.all(activeSchool) : [], activeSchool ? Places.devices(activeSchool) : []);
    const items = [...CORE_STATIONS, ...floorStations].map((s) => {
      const hit = (s.rawName && byPlace[s.rawName]) || (s.place && byPlace[s.place]) || null;
      return hit ? { ...s, st: hit.st, issue: hit.issue, recNote: hit.message } : { ...s, st: "ok", issue: null, recNote: "" };
    });
    if ($("#mapSchool")) {
      $("#mapSchool").innerHTML = allSchools.length
        ? `<span style="margin-right:8px;font-size:13px;opacity:.9">학교 선택</span><select class="in sm" id="mapSchoolSelect" style="width:auto;min-width:136px;max-width:205px;background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.35);font-weight:600;font-size:13px;padding:4px 8px;border-radius:8px">${allSchools.map((sc) => `<option value="${esc(sc)}" ${sc === activeSchool ? "selected" : ""} style="color:#111;background:#fff">${esc(sc)}</option>`).join("")}</select>`
        : `<span class="small">등록된 학교가 없습니다</span>`;
      $("#mapSchoolSelect")?.addEventListener("change", async (e) => {
        const chosen = e.target.value;
        store.set("active_school", chosen);
        renderMap();
        await Places.sync(chosen);
        if (store.get("active_school", "") === chosen && current === "home") renderMap();
      });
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
      g.addEventListener("click", () => {
        const s = items.find((x) => x.id === g.dataset.id);
        if (!s) return;
        const cleanLabel = splitLabelLines(s.label).join(" ");
        if (s.st !== "ok") {
          const f = faultById(s.issue) || faultById("ap_down") || { name: "네트워크 장애", cause: "점검이 필요합니다." };
          prefill = { school: activeSchool, place: s.rawName || s.place || cleanLabel, message: s.recNote || `${cleanLabel} ${f.name} 증상이 있어요.` };
          openModal(`<span class="pill ${s.st === "bad" ? "bad" : "warn"}">${s.st === "bad" ? "장애" : "주의"}</span><h2>${esc(cleanLabel)}</h2><p>${esc(f.name)} 의심. ${esc(f.cause)}</p><div style="margin-top:18px;display:flex;gap:10px"><button class="btn primary" id="mGo">이 장애 진단하기</button><button class="btn ghost" id="mClose">닫기</button></div>`);
          $("#mGo").onclick = () => { if (!requireLoggedIn("장애 진단")) return; closeModal(); go("diagnose"); };
          $("#mClose").onclick = closeModal;
        } else {
          toast(`${cleanLabel}: 정상 동작 중입니다`);
        }
      });
    });
    const bads = items.filter((x) => x.st === "bad");
    const warns = items.filter((x) => x.st === "warn");
    const focus = bads[0] || warns[0];
    if ($("#mapAlert")) {
      if (!focus) {
        $("#mapAlert").innerHTML = `<i class="dot ok"></i><span><b>미해결 장애 없음</b></span>`;
      } else {
        const parts = [];
        if (bads.length) parts.push(`${splitLabelLines(bads[0].label).join(" ")} 장애 접수`);
        if (warns.length) parts.push(`${splitLabelLines(warns[0].label).join(" ")} 주의`);
        $("#mapAlert").innerHTML = `<i class="dot ${bads.length ? "bad" : "warn"}"></i><span><b>${esc(parts.join(", "))}</b></span><button class="btn primary sm" id="mapGo">바로 진단</button>`;
        $("#mapGo")?.addEventListener("click", () => { if (!requireLoggedIn("장애 진단")) return; $(`#netmap [data-id="${focus.id}"]`)?.dispatchEvent(new Event("click")); });
      }
    }
  }

  function renderHome() {
    const homeSec = $('[data-view="home"]');
    if (homeSec) homeSec.classList.remove("hidden");

    if ($("#heroFaults")) {
      const faults = Array.isArray(window.FAULTS) && window.FAULTS.length ? window.FAULTS : [];
      $("#heroFaults").innerHTML = faults.map((f) => `<button type="button" class="hf-chip" data-fault="${esc(f.id)}">${esc(f.shortName || f.name)}</button>`).join("");
      $$("#heroFaults .hf-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = faultById(btn.dataset.fault);
          prefill = {
            school: resolveSchoolName(),
            place: Places.all(resolveSchoolName())[0] || "",
            message: f ? `${f.name} 증상이 있어요.` : "",
          };
          if (!requireLoggedIn("장애 진단")) return;
          go("diagnose");
        });
      });
    }
    renderMap();
    if (Auth.user()) {
      const sc = resolveSchoolName();
      Promise.all([Records.sync(), sc ? Places.sync(sc) : Promise.resolve([])]).then(() => { if (current === "home") renderMap(); });
    }
    if ($("#noticeList")) {
      $("#noticeList").innerHTML = (window.NOTICES || []).map((n) => `<li><span>${esc(n.title)}</span><time>${esc(n.date)}</time></li>`).join("");
    }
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
    $("#dxFile")?.addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      dxLog = await f.text();
      $("#dxFileName").textContent = f.name;
      $("#dxFileOn")?.classList.remove("hidden");
    });
    $("#dxFileDel")?.addEventListener("click", () => {
      dxLog = "";
      if ($("#dxFile")) $("#dxFile").value = "";
      $("#dxFileOn")?.classList.add("hidden");
    });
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
    if ($("#dxErr")) $("#dxErr").textContent = "";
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
     로그 분석 (로컬 요약 + 백엔드/Gemini API 해결 방안 + 폴백)
     ========================================================= */
  let logInit = false;
  function analyzeLogText(raw) {
    const lines = String(raw || "").split(/\r?\n/).filter((l) => l.trim());
    const errLines = lines.filter((l) => /\b(ERROR|WARN|FAIL|TIMEOUT|DOWN)\b/i.test(l));
    const lower = raw.toLowerCase();
    const hits = (window.FAULTS || [])
      .map((f) => ({ f, score: (f.keys || []).reduce((acc, k) => acc + (lower.includes(String(k).toLowerCase()) ? 1 : 0), 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);

    if ($("#logSummary")) {
      $("#logSummary").innerHTML = `
        <p>총 <b>${lines.length}</b>줄 · 오류/경고 의심 <b>${errLines.length}</b>줄</p>
        ${hits.length ? `<ul style="margin:8px 0 0 18px">${hits.map((h) => `<li><b>${esc(h.f.name)}</b> (키워드 ${h.score}건)</li>`).join("")}</ul>` : `<p class="small muted">일치하는 장애 키워드가 없습니다.</p>`}
      `;
    }
    if ($("#logOut")) {
      $("#logOut").classList.remove("hidden");
      const prevAi = $("#logOut").querySelector("[data-ai-box]");
      $("#logOut").innerHTML = `
        <div class="panel">
          <h3>주요 오류 라인 (${Math.min(errLines.length, 12)}/${errLines.length})</h3>
          <pre style="white-space:pre-wrap;font-size:12px;margin-top:8px">${esc(errLines.slice(0, 12).join("\n") || "오류/경고 라인 없음")}</pre>
        </div>
      `;
      if (prevAi) $("#logOut").appendChild(prevAi);
    }
    return hits;
  }

  function parseGeminiText(data) {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return "";
    return parts.map((p) => p?.text || "").join("").trim();
  }

  async function requestAiLogSolution(raw, localHits) {
    const base = apiBase();
    const customUrl = (window.CONFIG?.LOG_ANALYZE_URL || "").trim();
    const endpoints = [
      customUrl,
      base ? `${base}/api/logs/analyze` : "",
    ].filter((v, i, arr) => v && arr.indexOf(v) === i);

    const payload = {
      log: raw,
      candidates: localHits.map((h) => ({ id: h.f.id, name: h.f.name, score: h.score })),
    };

    let lastErr = null;
    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          lastErr = new Error(`${url} HTTP ${res.status}`);
          continue;
        }
        const data = await res.json();
        return {
          source: "api",
          cause: data.cause || data.summary || data.diagnosis || "AI 응답에서 원인을 확인했습니다.",
          steps: Array.isArray(data.steps) && data.steps.length
            ? data.steps
            : (Array.isArray(data.solutions) ? data.solutions : []),
          rawText: typeof data.text === "string" ? data.text : "",
        };
      } catch (e) {
        lastErr = e;
      }
    }

    const geminiKey = (window.CONFIG?.GEMINI_API_KEY || "").trim();
    const geminiModel = (window.CONFIG?.GEMINI_MODEL || "gemini-2.5-flash").trim();
    if (geminiKey) {
      try {
        const prompt = [
          "당신은 학교 유무선 네트워크 유지보수 엔지니어입니다.",
          "아래 로그를 분석해 JSON으로만 답하세요: {\"cause\":\"추정 원인\",\"steps\":[\"조치 1\",\"조치 2\",\"조치 3\"]}",
          raw,
        ].join("\n");
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiKey)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        });
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
        const data = await res.json();
        const text = parseGeminiText(data);
        const match = text.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          return {
            source: "gemini",
            cause: parsed.cause || "Gemini 분석 결과입니다.",
            steps: Array.isArray(parsed.steps) ? parsed.steps : [],
            rawText: text,
          };
        }
        return { source: "gemini", cause: "Gemini 분석 결과", steps: [], rawText: text };
      } catch (e) {
        lastErr = e;
      }
    }

    const top = localHits[0]?.f;
    return {
      source: "fallback",
      error: lastErr?.message || "API 미연결",
      cause: top?.cause || "로그 키워드와 일치하는 대표 장애를 찾지 못했습니다.",
      steps: Array.isArray(top?.steps) && top.steps.length
        ? top.steps
        : ["DHCP 풀/임대 현황 확인", "해당 포트 링크 업/다운 및 루프 여부 점검", "AP 채널 간섭 및 RSSI 재측정"],
    };
  }

  async function analyzeLogTextWithApi(raw) {
    const hits = analyzeLogText(raw);
    const out = $("#logOut");
    if (!out) return;
    out.classList.remove("hidden");
    out.querySelector("[data-ai-box]")?.remove();

    const box = document.createElement("div");
    box.className = "panel";
    box.dataset.aiBox = "1";
    box.style.marginTop = "12px";
    box.innerHTML = `<h3>AI 해결 방안</h3><p class="small muted">AI 분석 결과를 불러오는 중...</p>`;
    out.appendChild(box);

    const sol = await requestAiLogSolution(raw, hits);
    const badge = sol.source === "fallback" ? "로컬 폴백" : (sol.source === "gemini" ? "Gemini" : "AI API");
    const stepsHtml = sol.steps.length
      ? `<ol style="margin:10px 0 0 20px">${sol.steps.map((st) => `<li>${esc(st)}</li>`).join("")}</ol>`
      : (sol.rawText ? `<pre style="white-space:pre-wrap;font-size:13px;margin-top:8px">${esc(sol.rawText)}</pre>` : "");

    box.innerHTML = `
      <h3>AI 해결 방안 <span class="pill info">${esc(badge)}</span></h3>
      ${sol.error ? `<p class="small muted" style="margin-top:6px">API 미연결(${esc(sol.error)})로 기본 가이드를 표시했습니다.</p>` : ""}
      <p style="margin-top:8px"><b>추정 원인:</b> ${esc(sol.cause)}</p>
      ${stepsHtml}
    `;
  }

  function initLogs() {
    if (logInit) return; logInit = true;
    $("#logSample")?.addEventListener("click", async () => {
      if ($("#logText")) $("#logText").value = window.SAMPLE_LOG || "";
      toast("샘플 로그를 불러왔습니다");
      await analyzeLogTextWithApi($("#logText")?.value || "");
    });
    $("#logRun")?.addEventListener("click", async () => {
      const raw = ($("#logText")?.value || "").trim();
      if (!raw) { toast("로그를 입력하거나 샘플을 불러오세요"); return; }
      await analyzeLogTextWithApi(raw);
    });
    $("#logFile")?.addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const txt = await f.text();
      if ($("#logText")) $("#logText").value = txt;
      toast(`${f.name} 파일을 불러왔습니다`);
      await analyzeLogTextWithApi(txt);
    });
  }
  function renderLogs() {
    if (!requireLoggedIn("로그 분석")) return;
    initLogs();
  }

  /* =========================================================
     가이드 / 이력
     ========================================================= */
  function renderGuides() {
    if (!requireLoggedIn("해결 가이드")) return;
    if ($("#gList") && !$("#gList").innerHTML.trim()) {
      $("#gList").innerHTML = (window.FAULTS || []).map((f) => `<div class="guide"><h3>${esc(f.name)}</h3><p>${esc(f.cause)}</p></div>`).join("");
    }
  }
  function renderHistory() {
    if (!requireLoggedIn("장애 이력")) return;
    const rows = Records.all();
    if ($("#hCount")) $("#hCount").textContent = `총 ${rows.length}건`;
    if ($("#hEmpty")) $("#hEmpty").classList.toggle("hidden", rows.length > 0);
    if ($("#hBody")) {
      $("#hBody").innerHTML = rows.map((r) => `<tr><td>${esc(fmt(r.date))}</td><td>${esc(r.school)}</td><td>${esc(r.place)}</td><td>${esc(r.faultName)}</td><td>${statusPill(r.status)}</td><td class="num">${r.minutes != null ? `${r.minutes}분` : "-"}</td></tr>`).join("");
    }
  }

  /* =========================================================
     관리자 대시보드 (학교·PoE/AP 추가/이름변경/삭제·이력처리)
     ========================================================= */
  let dashSchool = "";
  let selectedDevices = new Set();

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
    const recs = Records.all();
    const openCount = recs.filter((r) => r.status !== "자동 복구" && r.status !== "가이드 해결").length;
    const onsiteCount = recs.filter((r) => r.status === "출동 요청").length;
    const places = dashSchool ? Places.all(dashSchool) : [];
    const poes = dashSchool ? Places.getPoeSwitches(dashSchool) : [];
    const schoolRecs = recs.filter((r) => r.school === dashSchool).slice(0, 15);

    wrap.innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="l">전체 접수</div><div class="v">${recs.length}<small>건</small></div></div>
        <div class="kpi"><div class="l">미해결/진행 중</div><div class="v">${openCount}<small>건</small></div></div>
        <div class="kpi"><div class="l">출동 요청</div><div class="v">${onsiteCount}<small>건</small></div></div>
        <div class="kpi"><div class="l">선택 학교 장비</div><div class="v">${places.length}<small>개</small></div></div>
      </div>

      <div class="dash">
        <div class="panel">
          <div class="dash-h">
            <h2>학교·장비 관리</h2>
            <span class="live">실시간 연동</span>
          </div>

          <div class="row2" style="margin-bottom:14px">
            <div>
              <label class="f" for="dashSchoolSel">관리 대상 학교</label>
              <select class="in" id="dashSchoolSel">
                ${schools.map((s) => `<option value="${esc(s)}" ${s === dashSchool ? "selected" : ""}>${esc(s)}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="f" for="dashNewSchool">새 학교 추가</label>
              <div style="display:flex;gap:8px">
                <input class="in" id="dashNewSchool" placeholder="예: 세종중학교" />
                <button type="button" class="btn primary sm" id="dashAddSchoolBtn">추가</button>
              </div>
            </div>
          </div>

          <div class="row2" style="margin-bottom:14px">
            <div>
              <label class="f" for="dashDevType">장비 구분</label>
              <select class="in" id="dashDevType">
                <option value="무선 AP">무선 AP</option>
                <option value="PoE 스위치">PoE 스위치</option>
              </select>
            </div>
            <div>
              <label class="f" for="dashDevFloor">층</label>
              <select class="in" id="dashDevFloor">
                <option value="1층">1층</option>
                <option value="2층" selected>2층</option>
                <option value="3층">3층</option>
              </select>
            </div>
          </div>

          <div class="row2" style="margin-bottom:14px">
            <div>
              <label class="f" for="dashDevParent">상위 PoE 스위치 (AP 선택 시)</label>
              <select class="in" id="dashDevParent">
                <option value="">층 라인 직접 연결</option>
                ${poes.map((p) => `<option value="${esc(p.code || p.label)}">${esc(p.label || p.code)}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="f" for="dashDevNum">장비 번호 (선택)</label>
              <input class="in" id="dashDevNum" placeholder="예: 9" />
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
            <input class="in" id="dashDevName" style="flex:1;min-width:180px" placeholder="교실/위치 이름 (예: 3-2반, 도서관)" />
            <button type="button" class="btn primary" id="dashAddDevBtn">장비 등록</button>
            <button type="button" class="btn ghost" id="dashRenameBtn">이름 변경</button>
            <button type="button" class="btn red" id="dashDelSelBtn">선택 삭제</button>
          </div>

          <div class="chips" id="dashPlaceChips">
            ${places.map((p) => {
              const checked = selectedDevices.has(p);
              return `<button type="button" class="chip" data-dev-name="${esc(p)}" aria-pressed="${checked ? "true" : "false"}">${esc(p)}</button>`;
            }).join("") || `<span class="small muted">등록된 장비가 없습니다.</span>`}
          </div>
        </div>

        <div class="panel recent">
          <h2>학교 장애 이력 빠른 처리 (${esc(dashSchool || "-")})</h2>
          <ul>
            ${schoolRecs.map((r) => `
              <li>
                <div>
                  <b>${esc(r.place || "-")}</b> · ${esc(r.faultName)}
                  <small>${esc(fmt(r.date))} · ${esc(r.ticket ? `티켓 ${r.ticket}` : (r.message || ""))}</small>
                </div>
                <div style="display:flex;gap:6px;align-items:center">
                  <select class="in sm" data-rec-status="${esc(r.id)}" style="width:auto;min-height:34px;padding:4px 8px">
                    ${["진행 중", "자동 복구", "가이드 해결", "출동 요청"].map((st) => `<option value="${st}" ${r.status === st ? "selected" : ""}>${st}</option>`).join("")}
                  </select>
                  <button type="button" class="btn ghost sm" data-rec-del="${esc(r.id)}">삭제</button>
                </div>
              </li>
            `).join("") || `<li class="small muted">이력이 없습니다.</li>`}
          </ul>
        </div>
      </div>
    `;

    $("#dashSchoolSel")?.addEventListener("change", async (e) => {
      dashSchool = e.target.value;
      selectedDevices.clear();
      store.set("active_school", dashSchool);
      await Places.sync(dashSchool);
      drawDashboard();
    });

    $("#dashAddSchoolBtn")?.addEventListener("click", async () => {
      const res = await Schools.add($("#dashNewSchool")?.value);
      if (!res.ok) { toast(res.reason === "duplicate" ? "이미 있는 학교입니다" : "학교 이름을 입력하세요"); return; }
      dashSchool = res.name;
      selectedDevices.clear();
      store.set("active_school", res.name);
      toast(`${res.name} 추가됨`);
      drawDashboard();
    });

    $("#dashAddDevBtn")?.addEventListener("click", async () => {
      const res = await Places.add(dashSchool, $("#dashDevName")?.value, {
        deviceType: $("#dashDevType")?.value || "무선 AP",
        floor: $("#dashDevFloor")?.value || "2층",
        parentPoe: $("#dashDevParent")?.value || "",
        codeNum: $("#dashDevNum")?.value || "",
      });
      if (!res.ok) { toast(res.reason === "duplicate" ? "이미 등록된 장비입니다" : "장비 등록 실패"); return; }
      if ($("#dashDevName")) $("#dashDevName").value = "";
      if ($("#dashDevNum")) $("#dashDevNum").value = "";
      toast(`${res.label} 등록됨`);
      drawDashboard();
    });

    $$("[data-dev-name]", wrap).forEach((chip) => {
      chip.addEventListener("click", () => {
        const name = chip.dataset.devName;
        if (selectedDevices.has(name)) selectedDevices.delete(name);
        else selectedDevices.add(name);
        drawDashboard();
      });
    });

    $("#dashRenameBtn")?.addEventListener("click", async () => {
      const arr = [...selectedDevices];
      if (arr.length !== 1) { toast("이름을 바꿀 장비를 1개만 선택하세요"); return; }
      const next = prompt("새 장비/교실 이름을 입력하세요", arr[0]);
      if (!next || !next.trim()) return;
      const res = await Places.rename(dashSchool, arr[0], next.trim());
      if (!res.ok) { toast("이름 변경 실패 (중복 확인)"); return; }
      selectedDevices.clear();
      toast("장비 이름이 변경되었습니다");
      drawDashboard();
    });

    $("#dashDelSelBtn")?.addEventListener("click", async () => {
      if (!selectedDevices.size) { toast("삭제할 장비를 선택하세요"); return; }
      const cnt = await Places.removeMany(dashSchool, [...selectedDevices]);
      selectedDevices.clear();
      toast(`${cnt}개 장비를 삭제했습니다`);
      drawDashboard();
    });

    $$("[data-rec-status]", wrap).forEach((sel) => {
      sel.addEventListener("change", () => {
        const patch = { status: sel.value };
        if (sel.value === "출동 요청") patch.ticket = "T" + Date.now().toString().slice(-6);
        if (sel.value === "자동 복구" || sel.value === "가이드 해결") patch.minutes = 5;
        Records.update(sel.dataset.recStatus, patch);
        toast("처리 상태를 반영했습니다");
        drawDashboard();
      });
    });

    $$("[data-rec-del]", wrap).forEach((btn) => {
      btn.addEventListener("click", () => {
        Records.remove(btn.dataset.recDel);
        toast("이력을 삭제했습니다");
        drawDashboard();
      });
    });
  }

  /* =========================================================
     로그인
     ========================================================= */
  let loginRole = "teacher";
  function renderDemoHint(role) {
    const hint = $("#lgHint");
    if (!hint) return;
    const currentDemo = USERS.find((u) => u.role === role) || USERS[0];
    hint.innerHTML = `
      <div class="small muted">
        <div><b>데모 계정</b> — ${role === "admin" ? "유지보수 관리자" : "교직원"}: <code>${esc(currentDemo.id)}</code> / <code>${esc(currentDemo.pw)}</code></div>
        <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
          ${USERS.map((u) => `<button type="button" class="btn ghost sm" data-demo-role="${esc(u.role)}">${esc(u.name)} 자동 입력</button>`).join("")}
        </div>
      </div>
    `;
    $$("[data-demo-role]", hint).forEach((btn) => {
      btn.onclick = () => {
        const u = USERS.find((x) => x.role === btn.dataset.demoRole);
        if (!u) return;
        loginRole = u.role;
        if ($("#lgId")) $("#lgId").value = u.id;
        if ($("#lgPw")) $("#lgPw").value = u.pw;
        renderLogin(u.role);
      };
    });
  }
  function renderLogin(presetRole) {
    if (presetRole) loginRole = presetRole;
    $("#tabT")?.setAttribute("aria-selected", String(loginRole !== "admin"));
    $("#tabA")?.setAttribute("aria-selected", String(loginRole === "admin"));
    if ($("#lgErr")) $("#lgErr").textContent = "";
    renderDemoHint(loginRole);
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
