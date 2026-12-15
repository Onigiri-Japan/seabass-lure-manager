const STORAGE_KEY = "seabass_lure_manager_v1";

let appState = null;
let currentTypeFilter = "ALL";
let searchQuery = "";
let showLost = true;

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

  bindEvents();
  renderList();
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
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

  if (tab === "list") {
    document.getElementById("view-list").classList.add("active");
  } else if (tab === "settings") {
    document.getElementById("view-settings").classList.add("active");
  } else {
    const titleEl = document.getElementById("placeholder-title");
    const descEl = document.getElementById("placeholder-desc");
    if (tab === "stock") {
      titleEl.textContent = "購入・ロスト管理（フェーズ3）";
      descEl.textContent = "次回フェーズで、購入登録・ロスト登録と在庫自動更新を実装します。";
    } else {
      titleEl.textContent = "仮想ボックス編成（フェーズ4）";
      descEl.textContent = "メイホウ180V / 140 / 120 のケース編成機能を実装します。";
    }
    document.getElementById("view-placeholder").classList.add("active");
  }
}

function getTypeShort(typeStr) {
  if (typeStr === "フローティング") return { label: "F", cls: "f" };
  if (typeStr === "シンキング") return { label: "S", cls: "s" };
  if (typeStr === "サスペンド") return { label: "SP", cls: "sp" };
  return { label: typeStr, cls: "" };
}

function renderList() {
  const totalModels = appState.lures.length;
  const totalStock = appState.lures.reduce((sum, l) => sum + l.stock, 0);
  document.getElementById("summary-badge").textContent = `${totalModels}種 / ${totalStock}個`;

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
  `;
  document.getElementById("detail-modal").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("detail-modal").classList.add("hidden");
}

function exportJson() {
  const blob = new Blob([JSON.stringify(appState, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `seabass-lures-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function resetData() {
  if (!confirm("保存データを初期状態（78種・65個）に戻しますか？")) return;
  localStorage.removeItem(STORAGE_KEY);
  const res = await fetch("./data/initial_lures.json");
  appState = await res.json();
  saveState();
  renderList();
  switchTab("list");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

initApp();
