const USER_STORAGE_KEY = "seabass_lure_manager_v2";
const LEGACY_STORAGE_KEY = "seabass_lure_manager_v1";
const CATALOG_CACHE_KEY = "seabass_lure_catalog_cache_v1";

const STANDARD_GENRES = [
  "ミノー",
  "シャローランナー",
  "ウェイクベイト",
  "シンキングペンシル",
  "ファットシンペン",
  "トップウォーター",
  "バイブレーション",
  "メタルバイブレーション",
  "スピンテール",
  "ワーム",
];

let catalogData = { catalogVersion: 2, lures: [] };
let userData = null;

let listMode = "mine"; // "mine" | "catalog"
let currentTypeFilter = "ALL";
let currentMakerFilter = "ALL";
let currentGenreFilter = "ALL";
let currentSort = "default";
let searchQuery = "";
let showLost = true;
let purchaseMode = "existing";
let activeBoxId = null;
let boxAddGenreFilter = "ALL";
let boxAddSearchQuery = "";
const expandedSeriesIds = new Set();

function createDefaultUserData() {
  return {
    dataVersion: 2,
    ownedLures: {}, // { [lureId]: { stock: number, personalMemo?: string, override?: {...} } }
    customLures: [], // カタログに未掲載の個人登録ルアー
    purchaseHistory: [],
    lostHistory: [],
    catchLogs: [],
    boxes: [
      { id: "box_180v", name: "メイホウ180V", maxSlots: 7, maxSizeMm: 170, items: [] },
      { id: "box_140", name: "メイホウ140", maxSlots: 10, maxSizeMm: 125, items: [] },
      { id: "box_120", name: "メイホウ120", maxSlots: 12, maxSizeMm: 110, items: [] },
    ],
  };
}

function migrateLegacyV1ToV2(v1) {
  const migrated = createDefaultUserData();
  const catalogIds = new Set(catalogData.lures.map((c) => c.id));
  const catalogMap = new Map(catalogData.lures.map((c) => [c.id, c]));

  (v1.lures || []).forEach((l) => {
    if (catalogIds.has(l.id)) {
      const cat = catalogMap.get(l.id);
      const entry = { stock: Number(l.stock) || 0 };
      if (l.memo && l.memo !== cat.specMemo) {
        entry.personalMemo = l.memo;
      }
      if (l.userEdited) {
        entry.override = {
          name: l.name,
          maker: l.maker,
          genre: l.genre,
          type: l.type,
          sizeMm: l.sizeMm,
          weightG: l.weightG,
          hookSize: l.hookSize,
          ringSize: l.ringSize,
          range: l.range,
        };
      }
      migrated.ownedLures[l.id] = entry;
    } else {
      migrated.customLures.push({
        id: l.id,
        name: l.name,
        maker: l.maker,
        genre: l.genre,
        type: l.type,
        sizeMm: l.sizeMm,
        weightG: l.weightG,
        hookSize: l.hookSize,
        ringSize: l.ringSize,
        range: l.range,
        specMemo: l.memo || "",
      });
      migrated.ownedLures[l.id] = { stock: Number(l.stock) || 0 };
    }
  });

  migrated.purchaseHistory = Array.isArray(v1.purchaseHistory) ? v1.purchaseHistory : [];
  migrated.lostHistory = Array.isArray(v1.lostHistory) ? v1.lostHistory : [];
  migrated.catchLogs = Array.isArray(v1.catchLogs) ? v1.catchLogs : [];
  if (Array.isArray(v1.boxes) && v1.boxes.length > 0) {
    migrated.boxes = v1.boxes;
  }
  return migrated;
}

async function loadCatalog() {
  try {
    const res = await fetch("./data/lure_catalog.json", { cache: "no-store" });
    if (res.ok) {
      const fetched = await res.json();
      if (fetched && Array.isArray(fetched.lures)) {
        catalogData = fetched;
        try {
          localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(catalogData));
        } catch (storageErr) {
          // 容量上限時はメモリのみ保持（SWキャッシュがオフラインを支える）
        }
        return;
      }
    }
  } catch (e) {
    // オフライン時はキャッシュを利用
  }
  const cached = localStorage.getItem(CATALOG_CACHE_KEY);
  if (cached) {
    try {
      catalogData = JSON.parse(cached);
    } catch (e) {}
  }
}

async function initApp() {
  await loadCatalog();

  const savedV2 = localStorage.getItem(USER_STORAGE_KEY);
  if (savedV2) {
    try {
      userData = JSON.parse(savedV2);
    } catch (e) {
      userData = null;
    }
  }

  if (!userData) {
    const legacyV1 = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyV1) {
      try {
        const parsedV1 = JSON.parse(legacyV1);
        userData = migrateLegacyV1ToV2(parsedV1);
        saveUserData();
        setTimeout(() => showToast("既存データを新形式（カタログ分離）へ自動移行しました"), 400);
      } catch (e) {
        userData = createDefaultUserData();
        saveUserData();
      }
    } else {
      userData = createDefaultUserData();
      saveUserData();
    }
  }

  userData.ownedLures = userData.ownedLures || {};
  userData.customLures = userData.customLures || [];
  userData.purchaseHistory = userData.purchaseHistory || [];
  userData.lostHistory = userData.lostHistory || [];
  userData.catchLogs = userData.catchLogs || [];
  userData.boxes = userData.boxes || [];

  if (userData.boxes.length > 0) {
    activeBoxId = userData.boxes[0].id;
  }

  updateCatalogStatusText();
  setDefaultDates();
  bindEvents();
  registerServiceWorker();
  renderAll();
}

function updateCatalogStatusText() {
  const catStatus = document.getElementById("catalog-status-text");
  if (!catStatus) return;
  const seriesSet = new Set(catalogData.lures.map((l) => l.seriesId || l.name));
  const makerSet = new Set(catalogData.lures.map((l) => l.maker).filter(Boolean));
  catStatus.textContent = `共通カタログ：${makerSet.size}メーカー / ${seriesSet.size}シリーズ / ${catalogData.lures.length}モデル（Ver.${catalogData.catalogVersion || 1}） / 個人カスタム：${userData.customLures.length}種`;
}

function saveUserData() {
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
}

function isValidNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function formatSize(lure) {
  if (isValidNumber(lure.sizeMm)) return `${lure.sizeMm}mm`;
  if (lure.sizeRaw) return lure.sizeRaw;
  return "個別確認";
}

function formatWeight(lure) {
  if (isValidNumber(lure.weightG)) return `${lure.weightG}g`;
  if (lure.weightRaw) return lure.weightRaw;
  return "個別確認";
}

function formatSizeWeight(lure) {
  return `${formatSize(lure)} / ${formatWeight(lure)}`;
}

/* カタログ + 個人データを統合したリストを返す */
function getMergedLures() {
  const catalogIds = new Set(catalogData.lures.map((c) => c.id));
  const allBase = [...catalogData.lures, ...userData.customLures];
  return allBase.map((base) => {
    const owned = userData.ownedLures[base.id];
    const override = owned && owned.override ? owned.override : {};
    const sizeMm = override.sizeMm !== undefined ? override.sizeMm : base.sizeMm;
    const weightG = override.weightG !== undefined ? override.weightG : base.weightG;
    return {
      id: base.id,
      seriesId: base.seriesId || base.id,
      seriesName: base.seriesName || override.name || base.name,
      modelLabel: base.modelLabel || "",
      name: override.name ?? base.name,
      maker: override.maker ?? base.maker,
      genre: override.genre ?? base.genre,
      type: override.type ?? base.type,
      sizeMm: isValidNumber(sizeMm) ? sizeMm : null,
      sizeRaw: base.sizeRaw || (isValidNumber(sizeMm) ? String(sizeMm) : ""),
      weightG: isValidNumber(weightG) ? weightG : null,
      weightRaw: base.weightRaw || (isValidNumber(weightG) ? String(weightG) : ""),
      hookSize: override.hookSize ?? base.hookSize ?? "個別確認",
      ringSize: override.ringSize ?? base.ringSize ?? "個別確認",
      range: override.range ?? base.range ?? "個別確認",
      specMemo: base.specMemo || "",
      officialUrl: base.officialUrl || "",
      personalMemo: owned && owned.personalMemo !== undefined ? owned.personalMemo : "",
      memo: (owned && owned.personalMemo !== undefined ? owned.personalMemo : base.specMemo) || "",
      stock: owned ? Number(owned.stock) || 0 : 0,
      inMyList: Boolean(owned),
      isCustom: !catalogIds.has(base.id),
    };
  });
}

function findMergedLure(lureId) {
  return getMergedLures().find((l) => l.id === lureId);
}

function registerServiceWorker() {
  const statusEl = document.getElementById("pwa-status-text");
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("./sw.js")
      .then(() => {
        if (statusEl) {
          statusEl.textContent = "オフラインキャッシュ有効（電波の弱い釣り場でも動作します）";
        }
      })
      .catch(() => {
        if (statusEl) {
          statusEl.textContent = "オフラインキャッシュの登録に失敗しました（通常利用は可能です）";
        }
      });
  } else if (statusEl) {
    statusEl.textContent = "このブラウザはService Workerに対応していません。";
  }
}

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getRoundedDateTimeLocalStr() {
  const d = new Date();
  const roundedMins = d.getMinutes() < 30 ? 0 : 30;
  d.setMinutes(roundedMins, 0, 0);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function setDefaultDates() {
  const today = getTodayStr();
  document.getElementById("purchase-date").value = today;
  document.getElementById("lost-date").value = today;
  document.getElementById("catch-datetime").value = getRoundedDateTimeLocalStr();
}

function bindEvents() {
  document.querySelectorAll(".list-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      listMode = btn.dataset.listmode;
      document.querySelectorAll(".list-mode-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.listmode === listMode);
      });
      document.getElementById("lost-toggle-wrap").classList.toggle("hidden", listMode !== "mine");
      renderList();
    });
  });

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

  document.getElementById("maker-filter").addEventListener("change", (e) => {
    currentMakerFilter = e.target.value;
    renderList();
  });

  document.getElementById("genre-filter").addEventListener("change", (e) => {
    currentGenreFilter = e.target.value;
    renderList();
  });

  document.getElementById("sort-select").addEventListener("change", (e) => {
    currentSort = e.target.value;
    renderList();
  });

  document.getElementById("btn-collapse-all").addEventListener("click", () => {
    expandedSeriesIds.clear();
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
  document.getElementById("catch-form").addEventListener("submit", handleCatchSubmit);

  document.getElementById("btn-add-box").addEventListener("click", () => openBoxModal(null));
  document.getElementById("box-form").addEventListener("submit", handleBoxFormSubmit);
  document.getElementById("box-modal-backdrop").addEventListener("click", closeBoxModal);
  document.getElementById("box-modal-close").addEventListener("click", closeBoxModal);

  document.getElementById("modal-backdrop").addEventListener("click", closeModal);
  document.getElementById("modal-close").addEventListener("click", closeModal);

  document.getElementById("edit-lure-form").addEventListener("submit", handleEditLureSubmit);
  document.getElementById("edit-lure-backdrop").addEventListener("click", closeEditLureModal);
  document.getElementById("edit-lure-close").addEventListener("click", closeEditLureModal);

  document.getElementById("btn-export-json").addEventListener("click", exportJson);
  document.getElementById("btn-export-csv").addEventListener("click", exportCsv);
  document.getElementById("btn-import-json").addEventListener("click", () => {
    document.getElementById("import-file-input").click();
  });
  document.getElementById("import-file-input").addEventListener("change", handleImportJson);
  document.getElementById("btn-reset-data").addEventListener("click", resetData);
}

function switchTab(tab) {
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));

  document.getElementById("list-controls").classList.toggle("hidden", tab !== "list");

  if (tab === "list") {
    document.getElementById("view-list").classList.add("active");
    renderList();
  } else if (tab === "stock") {
    document.getElementById("view-stock").classList.add("active");
    renderStockForms();
    renderHistory();
  } else if (tab === "boxes") {
    document.getElementById("view-boxes").classList.add("active");
    renderBoxes();
  } else if (tab === "settings") {
    document.getElementById("view-settings").classList.add("active");
    updateCatalogStatusText();
  }
}

function switchSubTab(subtab) {
  document.querySelectorAll(".sub-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.subtab === subtab);
  });
  document.querySelectorAll(".subview").forEach((v) => v.classList.remove("active"));
  document.getElementById(`subview-${subtab}`).classList.add("active");
  if (subtab === "catch") {
    document.getElementById("catch-datetime").value = getRoundedDateTimeLocalStr();
  }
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
  renderMakerOptions();
  renderGenreOptions();
  renderNewLureGenreSelect();
  renderList();
  renderStockForms();
  renderHistory();
  renderBoxes();
  updateCatalogStatusText();
}

function renderSummaryBadge() {
  const merged = getMergedLures();
  const ownedModels = merged.filter((l) => l.stock > 0).length;
  const totalStock = merged.reduce((sum, l) => sum + l.stock, 0);
  document.getElementById("summary-badge").textContent = `所持 ${ownedModels}種 / ${totalStock}個`;
}

function getAllGenres() {
  const merged = getMergedLures();
  return [...new Set([...STANDARD_GENRES, ...merged.map((l) => l.genre)])].filter(Boolean);
}

function getAllMakers() {
  const merged = getMergedLures();
  return [...new Set(merged.map((l) => l.maker).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "ja")
  );
}

function renderMakerOptions() {
  const select = document.getElementById("maker-filter");
  if (!select) return;
  const prev = currentMakerFilter;
  const makers = getAllMakers();
  select.innerHTML =
    `<option value="ALL">全メーカー (${makers.length})</option>` +
    makers.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
  if (prev === "ALL" || makers.includes(prev)) {
    select.value = prev;
  } else {
    currentMakerFilter = "ALL";
    select.value = "ALL";
  }
}

function renderGenreOptions() {
  const select = document.getElementById("genre-filter");
  const prev = currentGenreFilter;
  const genres = getAllGenres();
  select.innerHTML =
    `<option value="ALL">全ジャンル (${genres.length})</option>` +
    genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
  if (prev === "ALL" || genres.includes(prev)) {
    select.value = prev;
  } else {
    currentGenreFilter = "ALL";
    select.value = "ALL";
  }
}

function renderNewLureGenreSelect() {
  const sel = document.getElementById("new-lure-genre");
  if (!sel) return;
  sel.innerHTML = STANDARD_GENRES.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
}

function matchesTypeFilter(lureType, filter) {
  if (filter === "ALL") return true;
  if (filter === "F") return lureType === "フローティング" || lureType === "スローフローティング";
  if (filter === "S") {
    return (
      lureType === "シンキング" ||
      lureType === "スローシンキング" ||
      lureType === "ファストシンキング"
    );
  }
  if (filter === "SP") return lureType === "サスペンド";
  if (filter === "ワーム") return lureType === "ワーム";
  return lureType === filter;
}

function getTypeShort(typeStr) {
  if (typeStr === "フローティング") return { label: "F", cls: "f" };
  if (typeStr === "スローフローティング") return { label: "SF", cls: "sf" };
  if (typeStr === "シンキング") return { label: "S", cls: "s" };
  if (typeStr === "スローシンキング") return { label: "SS", cls: "ss" };
  if (typeStr === "ファストシンキング") return { label: "FS", cls: "fs" };
  if (typeStr === "サスペンド") return { label: "SP", cls: "sp" };
  if (typeStr === "ワーム") return { label: "W", cls: "w" };
  if (typeStr === "個別確認") return { label: "?", cls: "" };
  return { label: typeStr || "-", cls: "" };
}

function hasAnyUserReference(lureId) {
  if (userData.catchLogs.some((c) => c.lureId === lureId)) return true;
  if (userData.purchaseHistory.some((p) => p.lureId === lureId)) return true;
  if (userData.lostHistory.some((h) => h.lureId === lureId)) return true;
  if (userData.boxes.some((b) => (b.items || []).some((i) => i.lureId === lureId))) return true;
  return false;
}

function adjustCatalogStock(lureId, delta) {
  const lure = findMergedLure(lureId);
  if (!lure) return;

  const current = userData.ownedLures[lureId];
  const prevStock = current ? Number(current.stock) || 0 : 0;
  const nextStock = Math.max(0, prevStock + delta);

  if (delta > 0) {
    if (!current) {
      userData.ownedLures[lureId] = { stock: nextStock };
    } else {
      current.stock = nextStock;
    }
    showToast(`${lure.name} を所持登録（所持 ${nextStock}個）`);
  } else if (delta < 0) {
    if (!current) return;
    if (nextStock === 0) {
      if (hasAnyUserReference(lureId)) {
        current.stock = 0;
        showToast(`${lure.name} を所持 0個 に更新しました`);
      } else {
        delete userData.ownedLures[lureId];
        showToast(`${lure.name} をマイリストから外しました`);
      }
    } else {
      current.stock = nextStock;
      showToast(`${lure.name} の所持数を ${nextStock}個 に変更しました`);
    }
  }

  saveUserData();
  renderSummaryBadge();
  renderList();
  renderStockForms();
  renderBoxes();
  updateCatalogStatusText();
}

function pickCatalogLure(lureId) {
  adjustCatalogStock(lureId, 1);
}

function filterLures(allLures) {
  return allLures.filter((lure) => {
    if (listMode === "mine") {
      if (!lure.inMyList) return false;
      if (!showLost && lure.stock === 0) return false;
    }
    if (!matchesTypeFilter(lure.type, currentTypeFilter)) return false;
    if (currentMakerFilter !== "ALL" && lure.maker !== currentMakerFilter) return false;
    if (currentGenreFilter !== "ALL" && lure.genre !== currentGenreFilter) return false;
    if (searchQuery) {
      const target = `${lure.name} ${lure.seriesName} ${lure.modelLabel} ${lure.maker} ${lure.genre}`.toLowerCase();
      if (!target.includes(searchQuery)) return false;
    }
    return true;
  });
}

function sortLures(arr) {
  const copy = [...arr];
  if (currentSort === "genre") {
    return copy.sort((a, b) => a.genre.localeCompare(b.genre, "ja") || a.name.localeCompare(b.name, "ja"));
  }
  if (currentSort === "name") {
    return copy.sort((a, b) => a.name.localeCompare(b.name, "ja"));
  }
  if (currentSort === "sizeDesc") {
    return copy.sort((a, b) => (b.sizeMm ?? -1) - (a.sizeMm ?? -1));
  }
  if (currentSort === "weightDesc") {
    return copy.sort((a, b) => (b.weightG ?? -1) - (a.weightG ?? -1));
  }
  if (currentSort === "stockDesc") {
    return copy.sort((a, b) => b.stock - a.stock || a.name.localeCompare(b.name, "ja"));
  }
  return copy;
}

function renderList() {
  renderSummaryBadge();

  const allLures = getMergedLures();
  const filtered = filterLures(allLures);
  const collapseBtn = document.getElementById("btn-collapse-all");
  const listEl = document.getElementById("lure-list");
  listEl.innerHTML = "";

  if (listMode === "catalog") {
    renderCatalogSeriesList(filtered, listEl, collapseBtn);
  } else {
    collapseBtn.classList.add("hidden");
    renderMyFlatList(sortLures(filtered), listEl);
  }
}

function renderMyFlatList(filtered, listEl) {
  document.getElementById("lure-count-bar").textContent = `マイリスト：${filtered.length} 件表示中`;

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-guide">
        条件に一致するルアーがありません。<br>
        上の「<strong>カタログから追加</strong>」からシリーズを選んで登録できます。
      </div>
    `;
    return;
  }

  const frag = document.createDocumentFragment();
  filtered.forEach((lure) => {
    const card = document.createElement("div");
    const isLostInMine = lure.stock === 0;
    card.className = `lure-card${isLostInMine ? " is-lost" : ""}`;
    const typeInfo = getTypeShort(lure.type);
    const catchCount = userData.catchLogs.filter((c) => c.lureId === lure.id).length;
    const catchBadge = catchCount > 0 ? `<span class="catch-badge">釣果 ${catchCount}</span>` : "";

    card.innerHTML = `
      <div class="card-top">
        <div class="lure-name">${escapeHtml(lure.name)}</div>
        <div class="stock-pill${lure.stock === 0 ? " zero" : ""}">
          ${lure.stock === 0 ? "ロスト(0)" : `所持 ${lure.stock}`}
        </div>
      </div>
      <div class="card-meta">
        <span class="type-tag ${typeInfo.cls}">${escapeHtml(typeInfo.label)}</span>
        <span>${escapeHtml(lure.maker)}</span>
        <span>•</span>
        <span>${escapeHtml(formatSizeWeight(lure))}</span>
        <span>•</span>
        <span>${escapeHtml(lure.genre)}</span>
        ${catchBadge}
      </div>
    `;

    card.addEventListener("click", () => openModal(lure));
    frag.appendChild(card);
  });
  listEl.appendChild(frag);
}

function renderCatalogSeriesList(filtered, listEl, collapseBtn) {
  // 親シリーズIDごとにグルーピング
  const groupMap = new Map();
  filtered.forEach((lure) => {
    const key = lure.seriesId || `${lure.maker}::${lure.seriesName}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        seriesName: lure.seriesName || lure.name,
        maker: lure.maker,
        genres: new Set(),
        variants: [],
      });
    }
    const g = groupMap.get(key);
    if (lure.genre) g.genres.add(lure.genre);
    g.variants.push(lure);
  });

  let groups = Array.from(groupMap.values());

  // グループ内バリエーション並び替え
  groups.forEach((g) => {
    if (currentSort === "default") {
      g.variants.sort((a, b) => (a.sizeMm ?? 9999) - (b.sizeMm ?? 9999) || a.name.localeCompare(b.name, "ja"));
    } else {
      g.variants = sortLures(g.variants);
    }
    g.ownedModelCount = g.variants.filter((v) => v.stock > 0).length;
    g.ownedTotalStock = g.variants.reduce((sum, v) => sum + v.stock, 0);
    g.maxSize = g.variants.reduce((mx, v) => Math.max(mx, v.sizeMm ?? -1), -1);
    g.maxWeight = g.variants.reduce((mx, v) => Math.max(mx, v.weightG ?? -1), -1);
  });

  // 親シリーズ並び替え
  if (currentSort === "name") {
    groups.sort((a, b) => a.seriesName.localeCompare(b.seriesName, "ja"));
  } else if (currentSort === "genre") {
    groups.sort((a, b) => {
      const ga = [...a.genres][0] || "";
      const gb = [...b.genres][0] || "";
      return ga.localeCompare(gb, "ja") || a.seriesName.localeCompare(b.seriesName, "ja");
    });
  } else if (currentSort === "sizeDesc") {
    groups.sort((a, b) => b.maxSize - a.maxSize);
  } else if (currentSort === "weightDesc") {
    groups.sort((a, b) => b.maxWeight - a.maxWeight);
  } else if (currentSort === "stockDesc") {
    groups.sort((a, b) => b.ownedTotalStock - a.ownedTotalStock || a.seriesName.localeCompare(b.seriesName, "ja"));
  } else {
    groups.sort((a, b) => a.maker.localeCompare(b.maker, "ja") || a.seriesName.localeCompare(b.seriesName, "ja"));
  }

  const autoExpandSearch = Boolean(searchQuery) && groups.length > 0 && groups.length <= 5;
  collapseBtn.classList.toggle("hidden", expandedSeriesIds.size === 0);

  document.getElementById("lure-count-bar").textContent =
    `カタログ：${groups.length}シリーズ / ${filtered.length}モデル（タップで展開）`;

  if (groups.length === 0) {
    listEl.innerHTML = `
      <div class="empty-guide">
        該当するルアーが見つかりません。<br>
        メーカー・ジャンル・キーワードを調整してみてください。
      </div>
    `;
    return;
  }

  const frag = document.createDocumentFragment();
  groups.forEach((group) => {
    const isExpanded = autoExpandSearch || expandedSeriesIds.has(group.key);
    const card = document.createElement("div");
    card.className = `series-card${isExpanded ? " expanded" : ""}`;

    const genreText = [...group.genres].slice(0, 2).join(" / ");
    const ownedBadgeHtml =
      group.ownedModelCount > 0
        ? `<span class="series-owned-badge">所持 ${group.ownedTotalStock}</span>`
        : "";

    let variantsHtml = "";
    if (isExpanded) {
      variantsHtml =
        `<div class="series-variants">` +
        group.variants
          .map((v) => {
            const typeInfo = getTypeShort(v.type);
            const modelTitle = v.modelLabel || v.name;
            const rangePart = v.range && v.range !== "個別確認" ? `<span>${escapeHtml(v.range)}</span>` : "";
            const actionHtml =
              v.stock > 0
                ? `
                  <div class="variant-stepper" data-stop-detail="1">
                    <button type="button" class="v-step-btn" data-v-dec="${escapeHtml(v.id)}" aria-label="1つ減らす">－</button>
                    <span class="v-step-qty">${v.stock}</span>
                    <button type="button" class="v-step-btn" data-v-inc="${escapeHtml(v.id)}" aria-label="1つ増やす">＋</button>
                  </div>
                `
                : `<button type="button" class="pick-btn" data-pick-id="${escapeHtml(v.id)}">＋ 登録</button>`;

            return `
              <div class="variant-row" data-detail-id="${escapeHtml(v.id)}">
                <div class="variant-info">
                  <div class="variant-model">
                    <span class="type-tag ${typeInfo.cls}">${escapeHtml(typeInfo.label)}</span>
                    <span>${escapeHtml(modelTitle)}</span>
                  </div>
                  <div class="variant-spec">
                    <span>${escapeHtml(formatSizeWeight(v))}</span>
                    ${rangePart}
                  </div>
                </div>
                <div class="variant-actions">${actionHtml}</div>
              </div>
            `;
          })
          .join("") +
        `</div>`;
    }

    card.innerHTML = `
      <button type="button" class="series-header" data-series-toggle="${escapeHtml(group.key)}">
        <div class="series-main">
          <div class="series-title-row">
            <span class="series-name">${escapeHtml(group.seriesName)}</span>
          </div>
          <div class="series-meta">
            <span>${escapeHtml(group.maker)}</span>
            <span>•</span>
            <span>${escapeHtml(genreText)}</span>
          </div>
        </div>
        <div class="series-right">
          ${ownedBadgeHtml}
          <span class="series-count-badge">${group.variants.length}モデル</span>
          <span class="series-chevron">▸</span>
        </div>
      </button>
      ${variantsHtml}
    `;

    const headerBtn = card.querySelector("[data-series-toggle]");
    headerBtn.addEventListener("click", () => {
      if (expandedSeriesIds.has(group.key)) {
        expandedSeriesIds.delete(group.key);
      } else {
        expandedSeriesIds.add(group.key);
      }
      renderList();
    });

    card.querySelectorAll("[data-pick-id]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        expandedSeriesIds.add(group.key);
        adjustCatalogStock(btn.dataset.pickId, 1);
      });
    });

    card.querySelectorAll("[data-v-inc]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        expandedSeriesIds.add(group.key);
        adjustCatalogStock(btn.dataset.vInc, 1);
      });
    });

    card.querySelectorAll("[data-v-dec]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        expandedSeriesIds.add(group.key);
        adjustCatalogStock(btn.dataset.vDec, -1);
      });
    });

    card.querySelectorAll("[data-detail-id]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-stop-detail]") || e.target.closest("button")) return;
        const targetLure = findMergedLure(row.dataset.detailId);
        if (targetLure) openModal(targetLure);
      });
    });

    frag.appendChild(card);
  });

  listEl.appendChild(frag);
}

function renderStockForms() {
  const purchaseSelect = document.getElementById("purchase-lure-select");
  const lostSelect = document.getElementById("lost-lure-select");
  const catchSelect = document.getElementById("catch-lure-select");
  const prevPurchaseVal = purchaseSelect.value;
  const prevLostVal = lostSelect.value;
  const prevCatchVal = catchSelect.value;

  const merged = getMergedLures().sort((a, b) => a.name.localeCompare(b.name, "ja"));

  // 購入先は所持中を先頭にして選びやすくする
  const purchaseSorted = [
    ...merged.filter((l) => l.inMyList),
    ...merged.filter((l) => !l.inMyList),
  ];
  purchaseSelect.innerHTML = purchaseSorted
    .map((l) => `<option value="${l.id}">${escapeHtml(l.maker)} / ${escapeHtml(l.name)}（所持 ${l.stock}）</option>`)
    .join("");
  if (prevPurchaseVal && merged.some((l) => l.id === prevPurchaseVal)) {
    purchaseSelect.value = prevPurchaseVal;
  }

  const catchCandidates = merged.filter((l) => l.inMyList);
  const catchList = catchCandidates.length > 0 ? catchCandidates : merged;
  catchSelect.innerHTML = catchList
    .map((l) => `<option value="${l.id}">${escapeHtml(l.name)}</option>`)
    .join("");
  if (prevCatchVal && catchList.some((l) => l.id === prevCatchVal)) {
    catchSelect.value = prevCatchVal;
  }

  const inStockLures = merged.filter((l) => l.stock > 0);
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

  let targetId = null;
  let targetName = "";

  if (purchaseMode === "existing") {
    targetId = document.getElementById("purchase-lure-select").value;
    const lure = findMergedLure(targetId);
    if (!lure) return;
    targetName = lure.name;
    if (!userData.ownedLures[targetId]) {
      userData.ownedLures[targetId] = { stock: qty };
    } else {
      userData.ownedLures[targetId].stock = (Number(userData.ownedLures[targetId].stock) || 0) + qty;
    }
  } else {
    const name = document.getElementById("new-lure-name").value.trim();
    const maker = document.getElementById("new-lure-maker").value.trim();
    const genre = document.getElementById("new-lure-genre").value;
    if (!name || !maker || !genre) return;

    const sizeVal = parseFloat(document.getElementById("new-lure-size").value);
    const weightVal = parseFloat(document.getElementById("new-lure-weight").value);

    targetId = `custom_${Date.now().toString(36)}`;
    targetName = name;
    userData.customLures.unshift({
      id: targetId,
      seriesId: targetId,
      seriesName: name,
      modelLabel: "",
      name,
      maker,
      genre,
      type: document.getElementById("new-lure-type").value,
      sizeMm: Number.isFinite(sizeVal) ? sizeVal : null,
      sizeRaw: Number.isFinite(sizeVal) ? String(sizeVal) : "個別確認",
      weightG: Number.isFinite(weightVal) ? weightVal : null,
      weightRaw: Number.isFinite(weightVal) ? String(weightVal) : "個別確認",
      hookSize: document.getElementById("new-lure-hook").value.trim() || "個別確認",
      ringSize: document.getElementById("new-lure-ring").value.trim() || "個別確認",
      range: document.getElementById("new-lure-range").value.trim() || "個別確認",
      specMemo: "",
    });
    userData.ownedLures[targetId] = { stock: qty };
  }

  userData.purchaseHistory.unshift({
    id: `pur_${Date.now()}`,
    date,
    lureId: targetId,
    lureName: targetName,
    qty,
    unitPrice,
    memo,
  });

  saveUserData();
  renderAll();
  document.getElementById("purchase-form").reset();
  setDefaultDates();
  document.getElementById("purchase-qty").value = 1;
  setPurchaseMode("existing");
  showToast(`${targetName} を +${qty}個 登録しました`);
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

function handleCatchSubmit(e) {
  e.preventDefault();
  const lureId = document.getElementById("catch-lure-select").value;
  const lure = findMergedLure(lureId);
  if (!lure) return;

  const kind = document.getElementById("catch-kind").value;
  const sizeRaw = document.getElementById("catch-size").value;
  const fishSizeCm = sizeRaw ? parseFloat(sizeRaw) : null;
  const datetime = document.getElementById("catch-datetime").value;
  const place = document.getElementById("catch-place").value.trim();
  const memo = document.getElementById("catch-memo").value.trim();

  userData.catchLogs.unshift({
    id: `catch_${Date.now()}`,
    lureId: lure.id,
    lureName: lure.name,
    kind,
    fishSizeCm,
    datetime,
    place,
    memo,
  });

  saveUserData();
  renderAll();
  document.getElementById("catch-size").value = "";
  document.getElementById("catch-place").value = "";
  document.getElementById("catch-memo").value = "";
  document.getElementById("catch-datetime").value = getRoundedDateTimeLocalStr();
  showToast(`${lure.name} の釣果を記録しました`);
}

function recordLost(lureId, date, memo) {
  const lure = findMergedLure(lureId);
  if (!lure || lure.stock <= 0) return;

  const nextStock = lure.stock - 1;
  userData.ownedLures[lureId].stock = nextStock;

  if (Array.isArray(userData.boxes)) {
    userData.boxes.forEach((box) => {
      if (!Array.isArray(box.items)) return;
      box.items = box.items
        .map((item) => {
          if (item.lureId === lureId && item.qty > nextStock) {
            return { ...item, qty: nextStock };
          }
          return item;
        })
        .filter((item) => item.qty > 0);
    });
  }

  userData.lostHistory.unshift({
    id: `lost_${Date.now()}`,
    date,
    lureId: lure.id,
    lureName: lure.name,
    memo,
  });

  saveUserData();
  renderAll();
  showToast(`${lure.name} をロスト登録しました（残 ${nextStock}個）`);
}

function formatCatchLine(c) {
  const kindStr = c.kind ? `[${c.kind}] ` : "";
  const sizeStr = c.fishSizeCm ? `${c.fishSizeCm}cm ` : "";
  const dtStr = c.datetime ? c.datetime.replace("T", " ") : "日時未設定";
  const placeStr = c.place ? ` @ ${escapeHtml(c.place)}` : "";
  const memoStr = c.memo ? ` ・ ${escapeHtml(c.memo)}` : "";
  return { kindStr, sizeStr, dtStr, placeStr, memoStr };
}

function renderHistory() {
  const catchEl = document.getElementById("catch-history-list");
  if (userData.catchLogs.length === 0) {
    catchEl.innerHTML = `<div class="empty-text">釣果記録はまだありません。</div>`;
  } else {
    catchEl.innerHTML = userData.catchLogs
      .map((c) => {
        const f = formatCatchLine(c);
        return `
          <div class="history-item">
            <div class="history-top">
              <span>${escapeHtml(f.kindStr)}${escapeHtml(c.lureName)} ${escapeHtml(f.sizeStr)}</span>
              <span class="history-date">${escapeHtml(f.dtStr)}</span>
            </div>
            <div class="history-sub">${f.placeStr || "場所未設定"}${f.memoStr}</div>
          </div>
        `;
      })
      .join("");
  }

  const purEl = document.getElementById("purchase-history-list");
  if (userData.purchaseHistory.length === 0) {
    purEl.innerHTML = `<div class="empty-text">購入履歴はまだありません。</div>`;
  } else {
    purEl.innerHTML = userData.purchaseHistory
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
  if (userData.lostHistory.length === 0) {
    lostEl.innerHTML = `<div class="empty-text">ロスト履歴はまだありません。</div>`;
  } else {
    lostEl.innerHTML = userData.lostHistory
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

/* ===== 仮想ボックス編成 ===== */
function getBoxUsedSlots(box) {
  return (box.items || []).reduce((sum, item) => sum + item.qty, 0);
}

function findOtherBoxForLure(lureId, excludeBoxId) {
  return userData.boxes.find(
    (b) => b.id !== excludeBoxId && (b.items || []).some((i) => i.lureId === lureId && i.qty > 0)
  );
}

function classifyRange(rangeStr) {
  const s = String(rangeStr || "");
  if (s.includes("ボトム") || s.includes("1.8m") || s.includes("2m") || s.includes("オールレンジ")) {
    return "ディープ・ボトム";
  }
  if (s.includes("100cm") || s.includes("120cm") || s.includes("150cm") || s.includes("1.5m") || s.includes("1.0m") || s.includes("1.2m")) {
    return "ミドル (80〜150cm)";
  }
  if (s.includes("60cm") || s.includes("80cm") || s.includes("20cm〜") || s.includes("0.8m")) {
    return "シャロー (〜80cm)";
  }
  return "表層・直下 (〜50cm)";
}

function getBoxCandidateOptionsHtml(box) {
  const candidateLures = getMergedLures()
    .filter((l) => {
      if (l.stock <= 0) return false;
      if (boxAddGenreFilter !== "ALL" && l.genre !== boxAddGenreFilter) return false;
      if (boxAddSearchQuery) {
        const t = `${l.name} ${l.maker} ${l.genre}`.toLowerCase();
        if (!t.includes(boxAddSearchQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));

  if (candidateLures.length === 0) {
    return `<option value="" disabled selected>投入できる所持ルアーがありません</option>`;
  }

  return candidateLures
    .map((l) => {
      const otherBox = findOtherBoxForLure(l.id, box.id);
      const inThisBox = (box.items || []).find((i) => i.lureId === l.id);
      const overSize = isValidNumber(l.sizeMm) && l.sizeMm > box.maxSizeMm;

      let note = `${formatSizeWeight(l)} 所持${l.stock}`;
      let disabled = false;

      if (overSize) {
        note = `サイズ超過(${l.sizeMm}mm)`;
        disabled = true;
      } else if (otherBox) {
        note = `${otherBox.name}に編成中`;
        disabled = true;
      } else if (inThisBox && inThisBox.qty >= l.stock) {
        note = `上限(${l.stock}個済)`;
        disabled = true;
      }

      return `<option value="${l.id}" ${disabled ? "disabled" : ""}>${escapeHtml(l.name)} [${note}]</option>`;
    })
    .join("");
}

function moveBoxOrder(boxId, delta) {
  const idx = userData.boxes.findIndex((b) => b.id === boxId);
  if (idx < 0) return;
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= userData.boxes.length) return;
  const temp = userData.boxes[idx];
  userData.boxes[idx] = userData.boxes[targetIdx];
  userData.boxes[targetIdx] = temp;
  saveUserData();
  renderBoxes();
}

function renderBoxes() {
  const tabsEl = document.getElementById("box-tabs");
  const contentEl = document.getElementById("box-content");

  if (userData.boxes.length === 0) {
    tabsEl.innerHTML = "";
    contentEl.innerHTML = `<div class="box-card"><div class="empty-text">ボックスがありません。「＋ 新規」から作成してください。</div></div>`;
    return;
  }

  if (!userData.boxes.some((b) => b.id === activeBoxId)) {
    activeBoxId = userData.boxes[0].id;
  }

  tabsEl.innerHTML = userData.boxes
    .map((b) => {
      const used = getBoxUsedSlots(b);
      return `<button class="box-tab${b.id === activeBoxId ? " active" : ""}" data-box-id="${b.id}">${escapeHtml(b.name)} (${used}/${b.maxSlots})</button>`;
    })
    .join("");

  tabsEl.querySelectorAll(".box-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeBoxId = btn.dataset.boxId;
      renderBoxes();
    });
  });

  const boxIdx = userData.boxes.findIndex((b) => b.id === activeBoxId);
  const box = userData.boxes[boxIdx];
  const usedSlots = getBoxUsedSlots(box);
  const fillPct = Math.min(100, Math.round((usedSlots / box.maxSlots) * 100));

  let totalWeight = 0;
  let totalCount = 0;
  const typeCounts = { フローティング: 0, シンキング: 0, サスペンド: 0 };
  const rangeCounts = {
    "表層・直下 (〜50cm)": 0,
    "シャロー (〜80cm)": 0,
    "ミドル (80〜150cm)": 0,
    "ディープ・ボトム": 0,
  };
  const genreCounts = {};

  const mergedMap = new Map(getMergedLures().map((l) => [l.id, l]));
  const resolvedItems = [];
  (box.items || []).forEach((item) => {
    const lure = mergedMap.get(item.lureId);
    if (!lure) return;
    resolvedItems.push({ item, lure });
    totalCount += item.qty;
    totalWeight += (isValidNumber(lure.weightG) ? lure.weightG : 0) * item.qty;
    if (lure.type === "フローティング" || lure.type === "スローフローティング") {
      typeCounts["フローティング"] += item.qty;
    } else if (
      lure.type === "シンキング" ||
      lure.type === "スローシンキング" ||
      lure.type === "ファストシンキング"
    ) {
      typeCounts["シンキング"] += item.qty;
    } else if (lure.type === "サスペンド") {
      typeCounts["サスペンド"] += item.qty;
    }
    const rCat = classifyRange(lure.range);
    rangeCounts[rCat] = (rangeCounts[rCat] || 0) + item.qty;
    genreCounts[lure.genre] = (genreCounts[lure.genre] || 0) + item.qty;
  });

  const avgWeight = totalCount > 0 ? (totalWeight / totalCount).toFixed(1) : "0.0";

  const rangeBarsHtml = Object.entries(rangeCounts)
    .map(([label, cnt]) => {
      const pct = totalCount > 0 ? Math.round((cnt / totalCount) * 100) : 0;
      return `
        <div class="bar-row">
          <span class="bar-label">${label}</span>
          <div class="bar-track"><div class="bar-fill range" style="width:${pct}%"></div></div>
          <span class="bar-count">${cnt}個</span>
        </div>
      `;
    })
    .join("");

  const genreEntries = Object.entries(genreCounts).sort((a, b) => b[1] - a[1]);
  const genreBarsHtml = genreEntries.length
    ? genreEntries
        .map(([g, cnt]) => {
          const pct = Math.round((cnt / totalCount) * 100);
          return `
            <div class="bar-row">
              <span class="bar-label">${escapeHtml(g)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
              <span class="bar-count">${cnt}個</span>
            </div>
          `;
        })
        .join("")
    : `<div class="empty-text">ルアーを入れると内訳が表示されます。</div>`;

  const itemsHtml = resolvedItems.length
    ? resolvedItems
        .map(({ item, lure }) => {
          const canAddMore = item.qty < lure.stock && usedSlots < box.maxSlots;
          return `
            <div class="box-item-row">
              <div class="box-item-info">
                <div class="box-item-name">${escapeHtml(lure.name)}</div>
                <div class="box-item-sub">
                  ${escapeHtml(formatSizeWeight(lure))} ・ ${escapeHtml(lure.range)}（所持${lure.stock}）
                </div>
              </div>
              <div class="qty-stepper">
                <button class="step-btn" data-action="dec" data-lure-id="${lure.id}">－</button>
                <span class="step-qty">${item.qty}</span>
                <button class="step-btn" data-action="inc" data-lure-id="${lure.id}" ${canAddMore ? "" : "disabled"}>＋</button>
              </div>
            </div>
          `;
        })
        .join("")
    : `<div class="empty-text">このボックスにはまだルアーが入っていません。</div>`;

  const genreOpts =
    `<option value="ALL">全ジャンル</option>` +
    getAllGenres()
      .map(
        (g) =>
          `<option value="${escapeHtml(g)}"${boxAddGenreFilter === g ? " selected" : ""}>${escapeHtml(g)}</option>`
      )
      .join("");

  contentEl.innerHTML = `
    <div class="box-card">
      <div class="box-header-row">
        <h2 class="box-title">${escapeHtml(box.name)}</h2>
        <div class="box-actions-inline">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-move-box-left" ${boxIdx === 0 ? "disabled" : ""} aria-label="左へ移動">◀</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-move-box-right" ${boxIdx === userData.boxes.length - 1 ? "disabled" : ""} aria-label="右へ移動">▶</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-edit-box">編集</button>
          <button type="button" class="btn btn-danger btn-sm" id="btn-delete-box">削除</button>
        </div>
      </div>
      <div class="box-meta-line">
        <span>使用枠：<strong>${usedSlots} / ${box.maxSlots} 枠</strong></span>
        <span>投入限界サイズ：<strong>${box.maxSizeMm} mm</strong></span>
      </div>
      <div class="progress-track">
        <div class="progress-fill${usedSlots >= box.maxSlots ? " full" : ""}" style="width:${fillPct}%"></div>
      </div>
    </div>

    <div class="box-card">
      <h3 class="analysis-title">戦力分析</h3>
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">総重量</div>
          <div class="kpi-val">${totalWeight.toFixed(1)}g</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">平均重量</div>
          <div class="kpi-val">${avgWeight}g</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">F / S / SP</div>
          <div class="kpi-val">${typeCounts["フローティング"]} / ${typeCounts["シンキング"]} / ${typeCounts["サスペンド"]}</div>
        </div>
      </div>
      <div class="dist-section">
        <div class="dist-heading">レンジ分布</div>
        ${rangeBarsHtml}
      </div>
      <div class="dist-section">
        <div class="dist-heading">ジャンル内訳</div>
        ${genreBarsHtml}
      </div>
    </div>

    <div class="box-card">
      <h3 class="analysis-title">ルアー追加（残り ${Math.max(0, box.maxSlots - usedSlots)} 枠）</h3>
      <div class="box-filter-row">
        <select id="box-add-genre">${genreOpts}</select>
        <input type="search" id="box-add-search" placeholder="名前で絞り込み" value="${escapeHtml(boxAddSearchQuery)}" />
      </div>
      <div class="add-to-box-row">
        <select id="box-add-select">${getBoxCandidateOptionsHtml(box)}</select>
        <button type="button" class="btn btn-primary" id="btn-add-to-box" ${usedSlots >= box.maxSlots ? "disabled" : ""}>投入</button>
      </div>
    </div>

    <div class="box-card">
      <h3 class="analysis-title">編成中のルアー（${totalCount}個）</h3>
      ${itemsHtml}
    </div>
  `;

  document.getElementById("btn-move-box-left").addEventListener("click", () => moveBoxOrder(box.id, -1));
  document.getElementById("btn-move-box-right").addEventListener("click", () => moveBoxOrder(box.id, 1));
  document.getElementById("btn-edit-box").addEventListener("click", () => openBoxModal(box));
  document.getElementById("btn-delete-box").addEventListener("click", () => deleteBox(box));

  document.getElementById("box-add-genre").addEventListener("change", (e) => {
    boxAddGenreFilter = e.target.value;
    document.getElementById("box-add-select").innerHTML = getBoxCandidateOptionsHtml(box);
  });

  document.getElementById("box-add-search").addEventListener("input", (e) => {
    boxAddSearchQuery = e.target.value.trim().toLowerCase();
    document.getElementById("box-add-select").innerHTML = getBoxCandidateOptionsHtml(box);
  });

  document.getElementById("btn-add-to-box").addEventListener("click", () => {
    const sel = document.getElementById("box-add-select");
    const opt = sel.options[sel.selectedIndex];
    if (!opt || opt.disabled || !sel.value) {
      showToast("投入可能なルアーを選択してください");
      return;
    }
    changeBoxItemQty(box.id, sel.value, 1);
  });

  contentEl.querySelectorAll(".step-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const delta = btn.dataset.action === "inc" ? 1 : -1;
      changeBoxItemQty(box.id, btn.dataset.lureId, delta);
    });
  });
}

function changeBoxItemQty(boxId, lureId, delta) {
  const box = userData.boxes.find((b) => b.id === boxId);
  const lure = findMergedLure(lureId);
  if (!box || !lure) return false;

  box.items = box.items || [];
  const used = getBoxUsedSlots(box);

  if (delta > 0) {
    if (used >= box.maxSlots) {
      showToast(`${box.name} の枠がいっぱいです`);
      return false;
    }
    if (isValidNumber(lure.sizeMm) && lure.sizeMm > box.maxSizeMm) {
      showToast(`${box.name} のサイズ上限(${box.maxSizeMm}mm)を超えています`);
      return false;
    }
    if (findOtherBoxForLure(lureId, boxId)) {
      showToast("他のボックスにすでに登録されています");
      return false;
    }
  }

  let item = box.items.find((i) => i.lureId === lureId);
  if (!item && delta > 0) {
    if (lure.stock < 1) return false;
    box.items.push({ lureId, qty: 1 });
  } else if (item) {
    const nextQty = item.qty + delta;
    if (nextQty > lure.stock) {
      showToast(`所持数(${lure.stock}個)を超えて編成できません`);
      return false;
    }
    if (nextQty <= 0) {
      box.items = box.items.filter((i) => i.lureId !== lureId);
    } else {
      item.qty = nextQty;
    }
  }

  saveUserData();
  renderBoxes();
  return true;
}

function openBoxModal(box) {
  document.getElementById("box-edit-id").value = box ? box.id : "";
  document.getElementById("box-modal-title").textContent = box ? "ボックス設定を編集" : "新規ボックス登録";
  document.getElementById("box-name-input").value = box ? box.name : "";
  document.getElementById("box-slots-input").value = box ? box.maxSlots : 10;
  document.getElementById("box-maxsize-input").value = box ? box.maxSizeMm : 140;
  document.getElementById("box-modal").classList.remove("hidden");
}

function closeBoxModal() {
  document.getElementById("box-modal").classList.add("hidden");
}

function handleBoxFormSubmit(e) {
  e.preventDefault();
  const editId = document.getElementById("box-edit-id").value;
  const name = document.getElementById("box-name-input").value.trim();
  const maxSlots = Math.max(1, parseInt(document.getElementById("box-slots-input").value, 10) || 1);
  const maxSizeMm = Math.max(10, parseInt(document.getElementById("box-maxsize-input").value, 10) || 10);
  if (!name) return;

  if (editId) {
    const box = userData.boxes.find((b) => b.id === editId);
    if (box) {
      box.name = name;
      box.maxSlots = maxSlots;
      box.maxSizeMm = maxSizeMm;
    }
    showToast(`${name} を更新しました`);
  } else {
    const newBox = {
      id: `box_${Date.now().toString(36)}`,
      name,
      maxSlots,
      maxSizeMm,
      items: [],
    };
    userData.boxes.push(newBox);
    activeBoxId = newBox.id;
    showToast(`${name} を作成しました`);
  }

  saveUserData();
  closeBoxModal();
  renderBoxes();
}

function deleteBox(box) {
  if (!confirm(`ボックス「${box.name}」を削除しますか？（中のルアーは所持在庫に戻ります）`)) return;
  userData.boxes = userData.boxes.filter((b) => b.id !== box.id);
  activeBoxId = userData.boxes.length > 0 ? userData.boxes[0].id : null;
  saveUserData();
  renderBoxes();
  showToast(`${box.name} を削除しました`);
}

function formatSpecTextHtml(val) {
  const s = String(val || "個別確認");
  if (s.startsWith("推定:") || s.startsWith("推定：")) {
    return `<span class="spec-estimated">${escapeHtml(s)}</span>`;
  }
  return escapeHtml(s);
}

/* ===== 詳細モーダル ===== */
function openModal(lure) {
  const assignedBox = userData.boxes.find((b) => (b.items || []).some((i) => i.lureId === lure.id));
  const boxText = assignedBox ? assignedBox.name : "未編成";

  let boxAssignHtml = "";
  if (lure.stock > 0 && userData.boxes.length > 0) {
    const boxOptions = userData.boxes
      .map((b) => {
        const used = getBoxUsedSlots(b);
        const other = findOtherBoxForLure(lure.id, b.id);
        const overSize = isValidNumber(lure.sizeMm) && lure.sizeMm > b.maxSizeMm;
        const inThis = (b.items || []).find((i) => i.lureId === lure.id);
        let note = `残${Math.max(0, b.maxSlots - used)}枠`;
        let disabled = false;
        if (overSize) {
          note = `サイズ超過`;
          disabled = true;
        } else if (other) {
          note = `他ボックス中`;
          disabled = true;
        } else if (used >= b.maxSlots) {
          note = `満杯`;
          disabled = true;
        } else if (inThis && inThis.qty >= lure.stock) {
          note = `所持上限`;
          disabled = true;
        }
        return `<option value="${b.id}" ${disabled ? "disabled" : ""}>${escapeHtml(b.name)} (${note})</option>`;
      })
      .join("");

    boxAssignHtml = `
      <div class="modal-box-assign">
        <label for="modal-box-select">ボックスへ直接投入</label>
        <div class="add-to-box-row">
          <select id="modal-box-select">${boxOptions}</select>
          <button type="button" class="btn btn-primary" id="modal-btn-to-box">投入</button>
        </div>
      </div>
    `;
  }

  const lureCatches = userData.catchLogs.filter((c) => c.lureId === lure.id).slice(0, 5);
  const catchLogsHtml = lureCatches.length
    ? `
      <div class="modal-catch-logs">
        <h4>このルアーの釣果（直近${lureCatches.length}件）</h4>
        ${lureCatches
          .map((c) => {
            const f = formatCatchLine(c);
            return `<div class="modal-catch-row">${escapeHtml(f.dtStr)} ${escapeHtml(f.kindStr)}${escapeHtml(f.sizeStr)}${f.placeStr}</div>`;
          })
          .join("")}
      </div>
    `
    : "";

  const officialUrlHtml =
    lure.officialUrl && /^https?:\/\//.test(lure.officialUrl)
      ? `<div class="official-link-row"><a class="official-link-btn" href="${escapeHtml(lure.officialUrl)}" target="_blank" rel="noopener noreferrer">公式製品ページを開く ↗</a></div>`
      : "";

  const seriesSubHtml =
    lure.seriesName && lure.seriesName !== lure.name
      ? `<div class="modal-sub-series">シリーズ：${escapeHtml(lure.seriesName)}</div>`
      : "";

  document.getElementById("modal-title").textContent = lure.name;
  document.getElementById("modal-body").innerHTML = `
    ${seriesSubHtml}
    <div style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:8px;">
      ${lure.stock === 0 ? `<button type="button" class="btn btn-primary btn-sm" id="modal-btn-pick">＋ マイリストに追加</button>` : ""}
      <button type="button" class="btn btn-secondary btn-sm" id="modal-btn-edit-spec">✏️ スペックを編集</button>
    </div>
    <div class="spec-grid">
      <div class="spec-item"><div class="spec-label">メーカー</div><div class="spec-value">${escapeHtml(lure.maker)}</div></div>
      <div class="spec-item"><div class="spec-label">所持数 / 編成先</div><div class="spec-value">${lure.stock} 個 (${escapeHtml(boxText)})</div></div>
      <div class="spec-item"><div class="spec-label">ジャンル</div><div class="spec-value">${escapeHtml(lure.genre)}</div></div>
      <div class="spec-item"><div class="spec-label">タイプ（浮力）</div><div class="spec-value">${escapeHtml(lure.type)}</div></div>
      <div class="spec-item"><div class="spec-label">サイズ / 重量</div><div class="spec-value">${escapeHtml(formatSizeWeight(lure))}</div></div>
      <div class="spec-item"><div class="spec-label">レンジ</div><div class="spec-value">${formatSpecTextHtml(lure.range)}</div></div>
      <div class="spec-item"><div class="spec-label">フックサイズ</div><div class="spec-value">${formatSpecTextHtml(lure.hookSize)}</div></div>
      <div class="spec-item"><div class="spec-label">リングサイズ</div><div class="spec-value">${formatSpecTextHtml(lure.ringSize)}</div></div>
    </div>
    <div class="memo-box">${escapeHtml(lure.memo || "メモなし")}</div>
    ${officialUrlHtml}
    ${catchLogsHtml}
    ${boxAssignHtml}
    <div class="modal-actions">
      <button type="button" class="btn btn-catch" id="modal-btn-catch">🎣 釣果記録</button>
      <button type="button" class="btn btn-primary" id="modal-btn-buy">＋ 購入</button>
      <button type="button" class="btn btn-danger" id="modal-btn-lost" ${lure.stock <= 0 ? "disabled" : ""}>－ ロスト</button>
    </div>
  `;

  const pickBtn = document.getElementById("modal-btn-pick");
  if (pickBtn) {
    pickBtn.addEventListener("click", () => {
      pickCatalogLure(lure.id);
      openModal(findMergedLure(lure.id));
    });
  }

  document.getElementById("modal-btn-edit-spec").addEventListener("click", () => {
    closeModal();
    openEditLureModal(lure);
  });

  const toBoxBtn = document.getElementById("modal-btn-to-box");
  if (toBoxBtn) {
    toBoxBtn.addEventListener("click", () => {
      const sel = document.getElementById("modal-box-select");
      const opt = sel.options[sel.selectedIndex];
      if (!opt || opt.disabled || !sel.value) {
        showToast("投入可能なボックスがありません");
        return;
      }
      if (changeBoxItemQty(sel.value, lure.id, 1)) {
        const targetBox = userData.boxes.find((b) => b.id === sel.value);
        showToast(`${targetBox.name} に1個投入しました`);
        openModal(findMergedLure(lure.id));
      }
    });
  }

  document.getElementById("modal-btn-catch").addEventListener("click", () => {
    closeModal();
    switchTab("stock");
    switchSubTab("catch");
    document.getElementById("catch-lure-select").value = lure.id;
  });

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

function openEditLureModal(lure) {
  document.getElementById("edit-lure-id").value = lure.id;
  document.getElementById("edit-lure-name").value = lure.name || "";
  document.getElementById("edit-lure-maker").value = lure.maker || "";

  const genres = [...new Set([...STANDARD_GENRES, ...getAllGenres()])];
  const genreSel = document.getElementById("edit-lure-genre");
  genreSel.innerHTML = genres
    .map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`)
    .join("");
  genreSel.value = lure.genre || STANDARD_GENRES[0];

  const typeSel = document.getElementById("edit-lure-type");
  const typeVal = lure.type || "フローティング";
  if ([...typeSel.options].some((o) => o.value === typeVal)) {
    typeSel.value = typeVal;
  } else {
    typeSel.value = "フローティング";
  }

  document.getElementById("edit-lure-size").value = isValidNumber(lure.sizeMm) ? lure.sizeMm : "";
  document.getElementById("edit-lure-weight").value = isValidNumber(lure.weightG) ? lure.weightG : "";
  document.getElementById("edit-lure-range").value = lure.range || "";
  document.getElementById("edit-lure-hook").value = lure.hookSize || "";
  document.getElementById("edit-lure-ring").value = lure.ringSize || "";
  document.getElementById("edit-lure-memo").value = lure.memo || "";

  document.getElementById("edit-lure-modal").classList.remove("hidden");
}

function closeEditLureModal() {
  document.getElementById("edit-lure-modal").classList.add("hidden");
}

function handleEditLureSubmit(e) {
  e.preventDefault();
  const id = document.getElementById("edit-lure-id").value;
  const lure = findMergedLure(id);
  if (!lure) return;

  const newName = document.getElementById("edit-lure-name").value.trim() || lure.name;
  const newMaker = document.getElementById("edit-lure-maker").value.trim() || lure.maker;
  const newGenre = document.getElementById("edit-lure-genre").value;
  const newType = document.getElementById("edit-lure-type").value;
  const sizeStr = document.getElementById("edit-lure-size").value.trim();
  const weightStr = document.getElementById("edit-lure-weight").value.trim();
  const newSize = sizeStr !== "" ? parseFloat(sizeStr) : null;
  const newWeight = weightStr !== "" ? parseFloat(weightStr) : null;
  const newRange = document.getElementById("edit-lure-range").value.trim() || "個別確認";
  const newHook = document.getElementById("edit-lure-hook").value.trim() || "個別確認";
  const newRing = document.getElementById("edit-lure-ring").value.trim() || "個別確認";
  const newMemo = document.getElementById("edit-lure-memo").value.trim();

  if (!userData.ownedLures[id]) {
    userData.ownedLures[id] = { stock: 0 };
  }
  userData.ownedLures[id].personalMemo = newMemo;
  userData.ownedLures[id].override = {
    name: newName,
    maker: newMaker,
    genre: newGenre,
    type: newType,
    sizeMm: Number.isFinite(newSize) ? newSize : null,
    weightG: Number.isFinite(newWeight) ? newWeight : null,
    range: newRange,
    hookSize: newHook,
    ringSize: newRing,
  };

  saveUserData();
  closeEditLureModal();
  renderAll();
  showToast(`${newName} の情報を保存しました`);
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function exportJson() {
  const blob = new Blob([JSON.stringify(userData, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `seabass-my-data-${getTodayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function csvCell(val) {
  const s = String(val ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

function exportCsv() {
  const headers = [
    "ID",
    "シリーズ名",
    "モデル表記",
    "ルアー名",
    "メーカー",
    "ジャンル",
    "タイプ",
    "サイズ(mm)",
    "重量(g)",
    "フックサイズ",
    "リングサイズ",
    "レンジ",
    "所持数",
    "メモ",
  ];
  const targetLures = getMergedLures().filter((l) => l.inMyList);
  const rows = targetLures.map((l) => [
    l.id,
    l.seriesName,
    l.modelLabel,
    l.name,
    l.maker,
    l.genre,
    l.type,
    isValidNumber(l.sizeMm) ? l.sizeMm : l.sizeRaw,
    isValidNumber(l.weightG) ? l.weightG : l.weightRaw,
    l.hookSize,
    l.ringSize,
    l.range,
    l.stock,
    l.memo,
  ]);

  const csvContent =
    "\uFEFF" +
    [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `seabass-mylist-${getTodayStr()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("マイリストCSVを出力しました");
}

function handleImportJson(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (parsed && parsed.ownedLures && typeof parsed.ownedLures === "object") {
        if (!confirm("個人データバックアップを復元しますか？\n現在のデータは上書きされます。")) return;
        userData = {
          dataVersion: parsed.dataVersion || 2,
          ownedLures: parsed.ownedLures,
          customLures: Array.isArray(parsed.customLures) ? parsed.customLures : [],
          purchaseHistory: Array.isArray(parsed.purchaseHistory) ? parsed.purchaseHistory : [],
          lostHistory: Array.isArray(parsed.lostHistory) ? parsed.lostHistory : [],
          catchLogs: Array.isArray(parsed.catchLogs) ? parsed.catchLogs : [],
          boxes: Array.isArray(parsed.boxes) ? parsed.boxes : [],
        };
      } else if (parsed && Array.isArray(parsed.lures)) {
        if (!confirm(`旧形式バックアップ（${parsed.lures.length}件）を新形式へ変換して復元しますか？`)) return;
        userData = migrateLegacyV1ToV2(parsed);
      } else {
        alert("有効なバックアップJSONファイルではありません。");
        return;
      }

      if (userData.boxes.length > 0) activeBoxId = userData.boxes[0].id;
      saveUserData();
      renderAll();
      showToast("バックアップから復元しました");
    } catch (err) {
      alert("JSONファイルの読み込みに失敗しました。");
    }
  };
  reader.readAsText(file);
}

function resetData() {
  if (!confirm("あなたの所持数・ボックス・履歴をすべて空（所持0個）にリセットしますか？")) return;
  localStorage.removeItem(USER_STORAGE_KEY);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  userData = createDefaultUserData();
  saveUserData();
  activeBoxId = userData.boxes[0].id;
  renderAll();
  switchTab("list");
  showToast("個人データを空にリセットしました");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

initApp();
