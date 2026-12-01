/* =========================================================
     장애 이력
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
