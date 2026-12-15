const STORAGE_KEY = "seabass_lure_manager_v1";

let appState = null;
let currentTypeFilter = "ALL";
let searchQuery = "";
let showLost = true;
let purchaseMode = "existing";

async function initApp() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      appState = JSON.parse(saved);
    } catch (e) {
      appState = null;
    }
  }

  if (!appState || !Array.isArray(appState.lures)) {
    const res = await fetch("./data/initial_lures.json");
    appState = await res.json();
    saveState();
  }

  appState.purchaseHistory = appState.purchaseHistory || [];
  appState.lostHistory = appState.lostHistory || [];
  appState.boxes = appState.boxes || [];

  setDefaultDates();
  bindEvents();
  renderAll();
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
}

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function setDefaultDates() {
  const today = getTodayStr();
  document.getElementById("purchase-date").value = today;
  document.getElementById("lost-date").value = today;
}

function bindEvents() {
  document.getElementById("search-input").addEventListener("input", (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    renderList();
  });

  document.getElementById("type-filters").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    document.querySelectorAll("#type-filters .chip").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    currentTypeFilter = btn.dataset.type;
    renderList();
  });

  document.getElementById("show-lost-toggle").addEventListener("change", (e) => {
    showLost = e.target.checked;
    renderList();
  });

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll(".sub-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSubTab(btn.dataset.subtab));
  });

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => setPurchaseMode(btn.dataset.mode));
  });

  document.getElementById("purchase-form").addEventListener("submit", handlePurchaseSubmit);
  document.getElementById("lost-form").addEventListener("submit", handleLostSubmit);

  document.getElementById("modal-backdrop").addEventListener("click", closeModal);
  document.getElementById("modal-close").addEventListener("click", closeModal);

  document.getElementById("btn-export-json").addEventListener("click", exportJson);
  document.getElementById("btn-reset-data").addEventListener("click", resetData);
}

function switchTab(tab) {
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));

  const listControls = document.getElementById("list-controls");
  listControls.classList.toggle("hidden", tab !== "list");

  if (tab === "list") {
    document.getElementById("view-list").classList.add("active");
  } else if (tab === "stock") {
    document.getElementById("view-stock").classList.add("active");
    renderStockForms();
    renderHistory();
  } else if (tab === "settings") {
    document.getElementById("view-settings").classList.add("active");
  } else {
    document.getElementById("view-placeholder").classList.add("active");
  }
}

function switchSubTab(subtab) {
  document.querySelectorAll(".sub-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.subtab === subtab);
  });
  document.querySelectorAll(".subview").forEach((v) => v.classList.remove("active"));
  document.getElementById(`subview-${subtab}`).classList.add("active");
  if (subtab === "history") renderHistory();
}

function setPurchaseMode(mode) {
  purchaseMode = mode;
  document.querySelectorAll(".mode-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });
  document.getElementById("existing-lure-group").classList.toggle("hidden", mode !== "existing");
  document.getElementById("new-lure-fields").classList.toggle("hidden", mode !== "new");
  document.getElementById("purchase-lure-select").required = mode === "existing";
  document.getElementById("new-lure-name").required = mode === "new";
  document.getElementById("new-lure-maker").required = mode === "new";
  document.getElementById("new-lure-genre").required = mode === "new";
}

function renderAll() {
  renderSummaryBadge();
  renderList();
  renderStockForms();
  renderHistory();
}

function renderSummaryBadge() {
  const totalModels = appState.lures.length;
  const totalStock = appState.lures.reduce((sum, l) => sum + l.stock, 0);
  document.getElementById("summary-badge").textContent = `${totalModels}種 / ${totalStock}個`;
}

function getTypeShort(typeStr) {
  if (typeStr === "フローティング") return { label: "F", cls: "f" };
  if (typeStr === "シンキング") return { label: "S", cls: "s" };
  if (typeStr === "サスペンド") return { label: "SP", cls: "sp" };
  return { label: typeStr, cls: "" };
}

function renderList() {
  renderSummaryBadge();

  const filtered = appState.lures.filter((lure) => {
    if (!showLost && lure.stock === 0) return false;
    if (currentTypeFilter !== "ALL" && lure.type !== currentTypeFilter) return false;
    if (searchQuery) {
      const target = `${lure.name} ${lure.maker} ${lure.genre}`.toLowerCase();
      if (!target.includes(searchQuery)) return false;
    }
    return true;
  });

  document.getElementById("lure-count-bar").textContent = `${filtered.length} 件表示中`;

  const listEl = document.getElementById("lure-list");
  listEl.innerHTML = "";

  filtered.forEach((lure) => {
    const card = document.createElement("div");
    card.className = `lure-card${lure.stock === 0 ? " is-lost" : ""}`;
    const typeInfo = getTypeShort(lure.type);

    card.innerHTML = `
      <div class="card-top">
        <div class="lure-name">${escapeHtml(lure.name)}</div>
        <div class="stock-pill${lure.stock === 0 ? " zero" : ""}">
          ${lure.stock === 0 ? "ロスト(0)" : `所持 ${lure.stock}`}
        </div>
      </div>
      <div class="card-meta">
        <span class="type-tag ${typeInfo.cls}">${typeInfo.label}</span>
        <span>${escapeHtml(lure.maker)}</span>
        <span>•</span>
        <span>${lure.sizeMm}mm / ${lure.weightG}g</span>
        <span>•</span>
        <span>${escapeHtml(lure.genre)}</span>
      </div>
    `;
    card.addEventListener("click", () => openModal(lure));
    listEl.appendChild(card);
  });
}

function renderStockForms() {
  const purchaseSelect = document.getElementById("purchase-lure-select");
  const lostSelect = document.getElementById("lost-lure-select");
  const prevPurchaseVal = purchaseSelect.value;
  const prevLostVal = lostSelect.value;

  const sortedLures = [...appState.lures].sort((a, b) => a.name.localeCompare(b.name, "ja"));

  purchaseSelect.innerHTML = sortedLures
    .map((l) => `<option value="${l.id}">${escapeHtml(l.name)}（現在 ${l.stock}個）</option>`)
    .join("");
  if (prevPurchaseVal && sortedLures.some((l) => l.id === prevPurchaseVal)) {
    purchaseSelect.value = prevPurchaseVal;
  }

  const inStockLures = sortedLures.filter((l) => l.stock > 0);
  if (inStockLures.length === 0) {
    lostSelect.innerHTML = `<option value="">所持中のルアーがありません</option>`;
  } else {
    lostSelect.innerHTML = inStockLures
      .map((l) => `<option value="${l.id}">${escapeHtml(l.name)}（所持 ${l.stock}個）</option>`)
      .join("");
    if (prevLostVal && inStockLures.some((l) => l.id === prevLostVal)) {
      lostSelect.value = prevLostVal;
    }
  }
}

function handlePurchaseSubmit(e) {
  e.preventDefault();
  const date = document.getElementById("purchase-date").value;
  const qty = Math.max(1, parseInt(document.getElementById("purchase-qty").value, 10) || 1);
  const priceRaw = document.getElementById("purchase-price").value;
  const unitPrice = priceRaw ? parseInt(priceRaw, 10) : null;
  const memo = document.getElementById("purchase-memo").value.trim();

  let targetLure = null;

  if (purchaseMode === "existing") {
    const lureId = document.getElementById("purchase-lure-select").value;
    targetLure = appState.lures.find((l) => l.id === lureId);
    if (!targetLure) return;
    targetLure.stock += qty;
  } else {
    const name = document.getElementById("new-lure-name").value.trim();
    const maker = document.getElementById("new-lure-maker").value.trim();
    const genre = document.getElementById("new-lure-genre").value.trim();
    if (!name || !maker || !genre) return;

    const nextNum = appState.lures.length + 1;
    targetLure = {
      id: `lure_${String(nextNum).padStart(3, "0")}_${Date.now().toString(36)}`,
      name,
      maker,
      genre,
      type: document.getElementById("new-lure-type").value,
      sizeMm: parseFloat(document.getElementById("new-lure-size").value) || 0,
      weightG: parseFloat(document.getElementById("new-lure-weight").value) || 0,
      hookSize: document.getElementById("new-lure-hook").value.trim() || "-",
      ringSize: document.getElementById("new-lure-ring").value.trim() || "-",
      range: document.getElementById("new-lure-range").value.trim() || "-",
      memo: "",
      stock: qty,
      initialLost: false,
    };
    appState.lures.unshift(targetLure);
  }

  appState.purchaseHistory.unshift({
    id: `pur_${Date.now()}`,
    date,
    lureId: targetLure.id,
    lureName: targetLure.name,
    qty,
    unitPrice,
    memo,
  });

  saveState();
  renderAll();
  document.getElementById("purchase-form").reset();
  setDefaultDates();
  document.getElementById("purchase-qty").value = 1;
  setPurchaseMode("existing");
  showToast(`${targetLure.name} を +${qty}個 登録しました`);
}

function handleLostSubmit(e) {
  e.preventDefault();
  const lureId = document.getElementById("lost-lure-select").value;
  if (!lureId) return;
  const date = document.getElementById("lost-date").value;
  const memo = document.getElementById("lost-memo").value.trim();

  recordLost(lureId, date, memo);
  document.getElementById("lost-memo").value = "";
}

function recordLost(lureId, date, memo) {
  const lure = appState.lures.find((l) => l.id === lureId);
  if (!lure || lure.stock <= 0) return;

  lure.stock -= 1;

  // 仮想ボックス編成との連動（所持数を超えた場合は自動で減らす）
  if (Array.isArray(appState.boxes)) {
    appState.boxes.forEach((box) => {
      if (!Array.isArray(box.items)) return;
      box.items = box.items
        .map((item) => {
          if (item.lureId === lureId && item.qty > lure.stock) {
            return { ...item, qty: lure.stock };
          }
          return item;
        })
        .filter((item) => item.qty > 0);
    });
  }

  appState.lostHistory.unshift({
    id: `lost_${Date.now()}`,
    date,
    lureId: lure.id,
    lureName: lure.name,
    memo,
  });

  saveState();
  renderAll();
  showToast(`${lure.name} をロスト登録しました（残 ${lure.stock}個）`);
}

function renderHistory() {
  const purEl = document.getElementById("purchase-history-list");
  if (appState.purchaseHistory.length === 0) {
    purEl.innerHTML = `<div class="empty-text">導入後の購入履歴はまだありません。</div>`;
  } else {
    purEl.innerHTML = appState.purchaseHistory
      .map((h) => {
        const priceStr = h.unitPrice ? ` / ¥${h.unitPrice.toLocaleString()}` : "";
        const memoStr = h.memo ? ` ・ ${escapeHtml(h.memo)}` : "";
        return `
          <div class="history-item">
            <div class="history-top">
              <span>${escapeHtml(h.lureName)}（+${h.qty}個）</span>
              <span class="history-date">${escapeHtml(h.date)}</span>
            </div>
            <div class="history-sub">購入${priceStr}${memoStr}</div>
          </div>
        `;
      })
      .join("");
  }

  const lostEl = document.getElementById("lost-history-list");
  if (appState.lostHistory.length === 0) {
    lostEl.innerHTML = `<div class="empty-text">導入後のロスト履歴はまだありません。</div>`;
  } else {
    lostEl.innerHTML = appState.lostHistory
      .map((h) => {
        const memoStr = h.memo ? escapeHtml(h.memo) : "メモなし";
        return `
          <div class="history-item">
            <div class="history-top">
              <span>${escapeHtml(h.lureName)}（-1個）</span>
              <span class="history-date">${escapeHtml(h.date)}</span>
            </div>
            <div class="history-sub">${memoStr}</div>
          </div>
        `;
      })
      .join("");
  }
}

function openModal(lure) {
  document.getElementById("modal-title").textContent = lure.name;
  document.getElementById("modal-body").innerHTML = `
    <div class="spec-grid">
      <div class="spec-item"><div class="spec-label">メーカー</div><div class="spec-value">${escapeHtml(lure.maker)}</div></div>
      <div class="spec-item"><div class="spec-label">所持数</div><div class="spec-value">${lure.stock} 個</div></div>
      <div class="spec-item"><div class="spec-label">ジャンル</div><div class="spec-value">${escapeHtml(lure.genre)}</div></div>
      <div class="spec-item"><div class="spec-label">タイプ（浮力）</div><div class="spec-value">${escapeHtml(lure.type)}</div></div>
      <div class="spec-item"><div class="spec-label">サイズ / 重量</div><div class="spec-value">${lure.sizeMm}mm / ${lure.weightG}g</div></div>
      <div class="spec-item"><div class="spec-label">推定レンジ</div><div class="spec-value">${escapeHtml(lure.range)}</div></div>
      <div class="spec-item"><div class="spec-label">フックサイズ</div><div class="spec-value">${escapeHtml(lure.hookSize)}</div></div>
      <div class="spec-item"><div class="spec-label">リングサイズ</div><div class="spec-value">${escapeHtml(lure.ringSize)}</div></div>
    </div>
    <div class="memo-box">${escapeHtml(lure.memo || "メモなし")}</div>
    <div class="modal-actions">
      <button type="button" class="btn btn-primary" id="modal-btn-buy">＋ 購入登録</button>
      <button type="button" class="btn btn-danger" id="modal-btn-lost" ${lure.stock <= 0 ? "disabled" : ""}>－ ロスト(-1)</button>
    </div>
  `;

  document.getElementById("modal-btn-buy").addEventListener("click", () => {
    closeModal();
    switchTab("stock");
    switchSubTab("purchase");
    setPurchaseMode("existing");
    document.getElementById("purchase-lure-select").value = lure.id;
  });

  document.getElementById("modal-btn-lost").addEventListener("click", () => {
    if (lure.stock <= 0) return;
    if (!confirm(`「${lure.name}」を1個ロストとして記録しますか？`)) return;
    recordLost(lure.id, getTodayStr(), "");
    closeModal();
  });

  document.getElementById("detail-modal").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("detail-modal").classList.add("hidden");
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function exportJson() {
  const blob = new Blob([JSON.stringify(appState, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `seabass-lures-backup-${getTodayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function resetData() {
  if (!confirm("保存データを初期状態（78種・65個）に戻しますか？")) return;
  localStorage.removeItem(STORAGE_KEY);
  const res = await fetch("./data/initial_lures.json");
  appState = await res.json();
  saveState();
  renderAll();
  switchTab("list");
  showToast("初期データにリセットしました");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

initApp();
