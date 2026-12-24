import {
  USER_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  CATALOG_CACHE_KEY,
  STANDARD_GENRES,
  TACKLE_SIZE_PRESETS,
  TACKLE_CAT_LABELS,
  TACKLE_DEFAULT_UNIT,
  COLOR_OPTIONS,
} from "./js/constants.js?v=26";
import { loadCachedWeather, fetchCurrentWeather } from "./js/weather.js?v=26";
import {
  TIDE_STATION_STORAGE_KEY,
  loadOfficialJmaTideYear,
  buildDailyTideSeries,
  buildMonthTideCalendar,
  renderTideSvg,
} from "./js/tide.js?v=26";
import {
  isValidNumber,
  escapeHtml,
  getTodayStr,
  getRoundedDateTimeLocalStr,
  splitMakers,
  formatSize,
  formatWeight,
  formatSizeWeight,
  getTypeShort,
  weatherIcon,
  csvCell,
  extractHashSizes,
  classifyRange,
  parseTackleSizeRank,
} from "./js/utils.js?v=26";
import { getBackupStatus, buildBackupFilename } from "./js/backup.js?v=26";
import { computeTripSessionStats } from "./js/trip-stats.js?v=26";

let catalogData = { catalogVersion: 5, lures: [] };
let userData = null;

let listMode = "mine"; // "mine" | "catalog"
let currentMakerFilter = "ALL";
let currentGenreFilter = "ALL";
let currentSort = "default";
let searchQuery = "";
let showLost = true;

let activeBoxId = null;
let boxAddMakerFilter = "ALL";
let boxAddGenreFilter = "ALL";
let boxAddSearchQuery = "";
let boxAddShowUnavailable = false;
let boxAnalysisExpanded = false;

let tackleCategory = "hook"; // "hook" | "snap" | "ring" | "line"



let catchSearchQuery = "";
let catchMakerFilter = "ALL";
let catchGenreFilter = "ALL";
let selectedCatchLureId = "";

let historyFilter = "all"; // "all" | "trip" | "catch" | "purchase" | "lost"

const expandedSeriesIds = new Set();

function createDefaultUserData() {
  return {
    dataVersion: 2,
    ownedLures: {}, // { [lureId]: { stock: number, personalMemo?: string, override?: {...} } }
    customLures: [],
    purchaseHistory: [],
    lostHistory: [],
    catchLogs: [],
    tripLogs: [],
    boxes: [
      { id: "box_1", name: "ボックス１", maxSlots: 10, maxSizeMm: 120, items: [] },
    ],
    tackleItems: [],
    profileName: "",
    lastBackupAt: "",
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
        makers: splitMakers(l.maker),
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
  migrated.tripLogs = Array.isArray(v1.tripLogs) ? v1.tripLogs : [];
  if (Array.isArray(v1.boxes) && v1.boxes.length > 0) {
    migrated.boxes = v1.boxes;
  }
  return migrated;
}

function lureMatchesMaker(lure, makerFilter) {
  if (makerFilter === "ALL") return true;
  const arr = Array.isArray(lure.makers) && lure.makers.length > 0 ? lure.makers : splitMakers(lure.maker);
  return arr.includes(makerFilter);
}

async function fetchCatalogWithTimeout(timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("./data/lure_catalog.json", { signal: controller.signal });
    if (!res.ok) return null;
    const fetched = await res.json();
    if (fetched && Array.isArray(fetched.lures)) {
      return fetched;
    }
    return null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function loadCatalog() {
  let hasCache = false;
  const cached = localStorage.getItem(CATALOG_CACHE_KEY);
  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      if (parsed && Array.isArray(parsed.lures)) {
        catalogData = parsed;
        hasCache = true;
      }
    } catch (e) {}
  }

  if (hasCache) {
    // キャッシュがある場合は即起動し、裏で2.5秒タイムアウト付き更新
    fetchCatalogWithTimeout(2500).then((fetched) => {
      if (!fetched) return;
      const changed =
        fetched.catalogVersion !== catalogData.catalogVersion ||
        fetched.lures.length !== catalogData.lures.length;
      catalogData = fetched;
      try {
        localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(catalogData));
      } catch (storageErr) {}
      if (changed) renderAll();
    });
    return;
  }

  // 初回（キャッシュなし）は最大2.5秒待って取得
  const fetched = await fetchCatalogWithTimeout(2500);
  if (fetched) {
    catalogData = fetched;
    try {
      localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(catalogData));
    } catch (storageErr) {}
  }
}

async function initApp() {
  try {
    registerServiceWorker();
  } catch (e) {
    // SW登録エラーで起動を止めない
  }

  try {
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
    userData.tripLogs = userData.tripLogs || [];
    userData.boxes = userData.boxes || [];
    userData.tackleItems = Array.isArray(userData.tackleItems) ? userData.tackleItems : [];

    if (userData.boxes.length > 0) {
      activeBoxId = userData.boxes[0].id;
    }

    updateCatalogStatusText();
    setDefaultDates();
    bindEvents();
    renderAll();
  } catch (err) {
    const badge = document.getElementById("summary-badge");
    if (badge) badge.textContent = "起動エラー";
    const listEl = document.getElementById("lure-list");
    if (listEl) {
      listEl.innerHTML = `<div class="empty-guide">読み込み中にエラーが発生しました。再読み込みしてください。</div>`;
    }
    console.error("initApp error:", err);
  }
}

function updateCatalogStatusText() {
  const catStatus = document.getElementById("catalog-status-text");
  if (!catStatus) return;
  const seriesSet = new Set(catalogData.lures.map((l) => l.seriesId || l.name));
  const makerSet = new Set();
  catalogData.lures.forEach((l) => {
    const arr = Array.isArray(l.makers) && l.makers.length > 0 ? l.makers : splitMakers(l.maker);
    arr.forEach((m) => makerSet.add(m));
  });
  catStatus.textContent = `共通カタログ：${makerSet.size}メーカー / ${seriesSet.size}シリーズ / ${catalogData.lures.length}モデル（Ver.${catalogData.catalogVersion || 5}） / 個人カスタム：${userData.customLures.length}種`;
}

function saveUserData() {
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
}

function getMergedLures() {
  const catalogIds = new Set(catalogData.lures.map((c) => c.id));
  const allBase = [...catalogData.lures, ...userData.customLures];
  return allBase.map((base) => {
    const owned = userData.ownedLures[base.id];
    const override = owned && owned.override ? owned.override : {};
    const sizeMm = override.sizeMm !== undefined ? override.sizeMm : base.sizeMm;
    const weightG = override.weightG !== undefined ? override.weightG : base.weightG;
    const maker = override.maker ?? base.maker;
    const makers =
      override.maker !== undefined
        ? splitMakers(override.maker)
        : Array.isArray(base.makers) && base.makers.length > 0
        ? base.makers
        : splitMakers(maker);
    return {
      id: base.id,
      seriesId: base.seriesId || base.id,
      seriesName: base.seriesName || override.name || base.name,
      modelLabel: base.modelLabel || "",
      name: override.name ?? base.name,
      maker,
      makers,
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

function setDefaultDates() {
  const dt = getRoundedDateTimeLocalStr();
  const today = getTodayStr();
  const catchDt = document.getElementById("catch-datetime");
  if (catchDt) catchDt.value = dt;
  const tripStart = document.getElementById("trip-start");
  if (tripStart) tripStart.value = dt;
  const newLureDate = document.getElementById("new-lure-date");
  if (newLureDate) newLureDate.value = today;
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

  document.getElementById("btn-open-new-lure").addEventListener("click", openNewLureModal);
  document.getElementById("new-lure-backdrop").addEventListener("click", closeNewLureModal);
  document.getElementById("new-lure-close").addEventListener("click", closeNewLureModal);
  document.getElementById("new-lure-form").addEventListener("submit", handleNewLureSubmit);

  document.getElementById("btn-open-settings").addEventListener("click", () => switchTab("settings"));

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("#view-stock .sub-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSubTab(btn.dataset.subtab));
  });

  // 小物在庫管理
  document.querySelectorAll("#tackle-cat-tabs .sub-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      tackleCategory = btn.dataset.tcat;
      document.querySelectorAll("#tackle-cat-tabs .sub-tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.tcat === tackleCategory);
      });
      renderTackle();
      resetMainScroll();
    });
  });
  document.getElementById("btn-add-tackle").addEventListener("click", () => openTackleModal(null));
  document.getElementById("tackle-modal-backdrop").addEventListener("click", closeTackleModal);
  document.getElementById("tackle-modal-close").addEventListener("click", closeTackleModal);
  document.getElementById("tackle-cat-select").addEventListener("change", (e) => {
    updateTackleModalFields(e.target.value, true);
  });
  document.getElementById("tackle-form").addEventListener("submit", handleTackleFormSubmit);
  document.getElementById("btn-delete-tackle").addEventListener("click", handleDeleteTackle);

  // 釣果ルアーピッカー
  document.getElementById("catch-lure-search").addEventListener("input", (e) => {
    catchSearchQuery = e.target.value.trim().toLowerCase();
    renderCatchLurePicker();
  });
  document.getElementById("catch-maker-filter").addEventListener("change", (e) => {
    catchMakerFilter = e.target.value;
    renderCatchLurePicker();
  });
  document.getElementById("catch-genre-filter").addEventListener("change", (e) => {
    catchGenreFilter = e.target.value;
    renderCatchLurePicker();
  });

  document.getElementById("catch-form").addEventListener("submit", handleCatchSubmit);

  // 釣行フォーム
  document.getElementById("trip-weather-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".weather-btn");
    if (!btn) return;
    document.querySelectorAll(".weather-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("trip-weather").value = btn.dataset.weather;
  });
  document.getElementById("trip-form").addEventListener("submit", handleTripSubmit);

  // 履歴フィルタ
  document.getElementById("history-filters").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    historyFilter = btn.dataset.hfilter;
    document.querySelectorAll("#history-filters .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.hfilter === historyFilter);
    });
    renderHistory();
  });

  document.getElementById("btn-add-box").addEventListener("click", () => openBoxModal(null));
  document.getElementById("box-form").addEventListener("submit", handleBoxFormSubmit);
  document.getElementById("box-modal-backdrop").addEventListener("click", closeBoxModal);
  document.getElementById("box-modal-close").addEventListener("click", closeBoxModal);
  document.getElementById("btn-move-box-left").addEventListener("click", () => {
    const id = document.getElementById("box-edit-id").value;
    if (id) {
      moveBoxOrder(id, -1);
      syncBoxModalManageButtons(id);
    }
  });
  document.getElementById("btn-move-box-right").addEventListener("click", () => {
    const id = document.getElementById("box-edit-id").value;
    if (id) {
      moveBoxOrder(id, 1);
      syncBoxModalManageButtons(id);
    }
  });
  document.getElementById("btn-clear-box").addEventListener("click", () => {
    const id = document.getElementById("box-edit-id").value;
    const box = userData.boxes.find((b) => b.id === id);
    if (box) clearBox(box);
  });
  document.getElementById("btn-delete-box").addEventListener("click", () => {
    const id = document.getElementById("box-edit-id").value;
    const box = userData.boxes.find((b) => b.id === id);
    if (box) deleteBox(box);
  });

  // ボックス追加ピッカーモーダル
  document.getElementById("box-add-backdrop").addEventListener("click", closeBoxAddModal);
  document.getElementById("box-add-close").addEventListener("click", closeBoxAddModal);
  document.getElementById("box-add-search").addEventListener("input", (e) => {
    boxAddSearchQuery = e.target.value.trim().toLowerCase();
    renderBoxAddPicker();
  });
  document.getElementById("box-add-maker").addEventListener("change", (e) => {
    boxAddMakerFilter = e.target.value;
    renderBoxAddPicker();
  });
  document.getElementById("box-add-genre").addEventListener("change", (e) => {
    boxAddGenreFilter = e.target.value;
    renderBoxAddPicker();
  });
  document.getElementById("box-add-show-unavailable").addEventListener("change", (e) => {
    boxAddShowUnavailable = e.target.checked;
    renderBoxAddPicker();
  });

  document.getElementById("modal-backdrop").addEventListener("click", closeModal);
  document.getElementById("modal-close").addEventListener("click", closeModal);

  document.getElementById("edit-lure-form").addEventListener("submit", handleEditLureSubmit);
  document.getElementById("edit-lure-backdrop").addEventListener("click", closeEditLureModal);
  document.getElementById("edit-lure-close").addEventListener("click", closeEditLureModal);

  const catchEditClose = document.getElementById("catch-edit-close");
  if (catchEditClose) catchEditClose.addEventListener("click", closeCatchEditModal);
  const catchEditBackdrop = document.getElementById("catch-edit-backdrop");
  if (catchEditBackdrop) catchEditBackdrop.addEventListener("click", closeCatchEditModal);
  const catchEditForm = document.getElementById("catch-edit-form");
  if (catchEditForm) catchEditForm.addEventListener("submit", handleCatchEditSubmit);
  const catchDeleteBtn = document.getElementById("btn-delete-catch");
  if (catchDeleteBtn) catchDeleteBtn.addEventListener("click", handleCatchDelete);

  const refreshWeatherBtn = document.getElementById("btn-refresh-weather");
  if (refreshWeatherBtn) refreshWeatherBtn.addEventListener("click", refreshWeatherByGeo);
  const applyWeatherBtn = document.getElementById("btn-apply-weather");
  if (applyWeatherBtn) applyWeatherBtn.addEventListener("click", applyWeatherToTripForm);
  const tideStationSel = document.getElementById("tide-station-select");
  if (tideStationSel) {
    tideStationSel.addEventListener("change", () => {
      try { localStorage.setItem(TIDE_STATION_STORAGE_KEY, tideStationSel.value); } catch {}
      renderTideWidget();
    });
  }
  const applyTideBtn = document.getElementById("btn-apply-tide");
  if (applyTideBtn) applyTideBtn.addEventListener("click", applyTideToTripForm);
  const calPrev = document.getElementById("btn-cal-prev");
  if (calPrev) calPrev.addEventListener("click", () => shiftCalendarMonth(-1));
  const calNext = document.getElementById("btn-cal-next");
  if (calNext) calNext.addEventListener("click", () => shiftCalendarMonth(1));
  const calToday = document.getElementById("btn-cal-today");
  if (calToday) calToday.addEventListener("click", selectCalendarToday);

  document.getElementById("btn-export-json").addEventListener("click", exportJson);
  const profileInput = document.getElementById("profile-name-input");
  if (profileInput) {
    profileInput.addEventListener("input", () => {
      userData.profileName = profileInput.value.trim();
      saveUserData();
    });
  }
  document.getElementById("btn-export-csv").addEventListener("click", exportCsv);
  document.getElementById("btn-import-json").addEventListener("click", () => {
    document.getElementById("import-file-input").click();
  });
  document.getElementById("import-file-input").addEventListener("change", handleImportJson);
  document.getElementById("btn-reset-data").addEventListener("click", resetData);
}

function resetMainScroll() {
  const mainEl = document.getElementById("main-content");
  if (mainEl) mainEl.scrollTop = 0;
}

function switchTab(tab) {
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  const settingsBtn = document.getElementById("btn-open-settings");
  if (settingsBtn) settingsBtn.classList.toggle("active", tab === "settings");
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));

  document.getElementById("list-controls").classList.toggle("hidden", tab !== "list");

  if (tab === "list") {
    document.getElementById("view-list").classList.add("active");
    renderList();
  } else if (tab === "stock") {
    document.getElementById("view-stock").classList.add("active");
    renderCatchFormControls();
    renderHistory();
  } else if (tab === "boxes") {
    document.getElementById("view-boxes").classList.add("active");
    renderBoxes();
  } else if (tab === "tackle") {
    document.getElementById("view-tackle").classList.add("active");
    renderTackle();
  } else if (tab === "conditions") {
    document.getElementById("view-conditions").classList.add("active");
    renderWeatherWidget();
    renderTideWidget();
    renderTideCalendar();
  } else if (tab === "settings") {
    document.getElementById("view-settings").classList.add("active");
    updateCatalogStatusText();
  }
  resetMainScroll();
}

function switchSubTab(subtab) {
  document.querySelectorAll("#view-stock .sub-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.subtab === subtab);
  });
  document.querySelectorAll("#view-stock .subview").forEach((v) => v.classList.remove("active"));
  document.getElementById(`subview-${subtab}`).classList.add("active");
  if (subtab === "catch") {
    renderCatchFormControls();
  } else if (subtab === "trip") {
    const tripStart = document.getElementById("trip-start");
    if (tripStart && !tripStart.value) tripStart.value = getRoundedDateTimeLocalStr();
  } else if (subtab === "history") {
    renderHistory();
  }
  resetMainScroll();
}

function renderAll() {
  renderSummaryBadge();
  renderMakerOptions();
  renderGenreOptions();
  renderNewLureGenreSelect();
  renderList();
  renderCatchFormControls();
  renderHistory();
  renderBoxes();
  renderTackle();
  updateCatalogStatusText();
  renderBackupStatus();
  renderColorSelectOptions();
  renderWeatherWidget();
  renderTideWidget();
  renderTideCalendar();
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
  const set = new Set();
  getMergedLures().forEach((l) => {
    (l.makers || []).forEach((m) => {
      if (m) set.add(m);
    });
  });
  return [...set].sort((a, b) => a.localeCompare(b, "ja"));
}

function renderMakerOptions() {
  const makers = getAllMakers();
  const html =
    `<option value="ALL">全メーカー (${makers.length})</option>` +
    makers.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");

  const select = document.getElementById("maker-filter");
  if (select) {
    select.innerHTML = html;
    if (currentMakerFilter === "ALL" || makers.includes(currentMakerFilter)) {
      select.value = currentMakerFilter;
    } else {
      currentMakerFilter = "ALL";
      select.value = "ALL";
    }
  }

  const catchSelect = document.getElementById("catch-maker-filter");
  if (catchSelect) {
    const ownedMakersSet = new Set();
    getMergedLures()
      .filter((l) => l.inMyList && l.stock > 0)
      .forEach((l) => (l.makers || []).forEach((m) => ownedMakersSet.add(m)));
    const ownedMakers = [...ownedMakersSet].sort((a, b) => a.localeCompare(b, "ja"));
    catchSelect.innerHTML =
      `<option value="ALL">全メーカー (${ownedMakers.length})</option>` +
      ownedMakers.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
    if (catchMakerFilter === "ALL" || ownedMakers.includes(catchMakerFilter)) {
      catchSelect.value = catchMakerFilter;
    } else {
      catchMakerFilter = "ALL";
      catchSelect.value = "ALL";
    }
  }
}

function renderGenreOptions() {
  const genres = getAllGenres();
  const select = document.getElementById("genre-filter");
  if (select) {
    select.innerHTML =
      `<option value="ALL">全ジャンル (${genres.length})</option>` +
      genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
    if (currentGenreFilter === "ALL" || genres.includes(currentGenreFilter)) {
      select.value = currentGenreFilter;
    } else {
      currentGenreFilter = "ALL";
      select.value = "ALL";
    }
  }

  const catchGenreSel = document.getElementById("catch-genre-filter");
  if (catchGenreSel) {
    catchGenreSel.innerHTML =
      `<option value="ALL">全ジャンル (${genres.length})</option>` +
      genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
    if (catchGenreFilter === "ALL" || genres.includes(catchGenreFilter)) {
      catchGenreSel.value = catchGenreFilter;
    } else {
      catchGenreFilter = "ALL";
      catchGenreSel.value = "ALL";
    }
  }
}

function renderNewLureGenreSelect() {
  const sel = document.getElementById("new-lure-genre");
  if (!sel) return;
  sel.innerHTML = STANDARD_GENRES.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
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
        showToast(`${lure.name} を所持ルアーから外しました`);
      }
    } else {
      current.stock = nextStock;
      showToast(`${lure.name} の所持数を ${nextStock}個 に変更しました`);
    }
  }

  saveUserData();
  renderSummaryBadge();
  renderList();
  renderMakerOptions();
  renderCatchFormControls();
  renderBoxes();
  updateCatalogStatusText();
}

function pickCatalogLure(lureId) {
  adjustCatalogStock(lureId, 1);
}

function registerCatalogLureWithUndo(lureId) {
  const lure = findMergedLure(lureId);
  if (!lure) return;
  const current = userData.ownedLures[lureId];
  const nextStock = (current ? Number(current.stock) || 0 : 0) + 1;
  if (!current) {
    userData.ownedLures[lureId] = { stock: nextStock };
  } else {
    current.stock = nextStock;
  }
  saveUserData();
  renderSummaryBadge();
  renderList();
  renderMakerOptions();
  renderCatchFormControls();
  renderBoxes();
  updateCatalogStatusText();
  showToast(`${lure.name} を所持登録（所持 ${nextStock}個）`, "元に戻す", () => {
    adjustCatalogStock(lureId, -1);
  });
}

function filterLures(allLures) {
  return allLures.filter((lure) => {
    if (listMode === "mine") {
      if (!lure.inMyList) return false;
      if (!showLost && lure.stock === 0) return false;
    }
    if (!lureMatchesMaker(lure, currentMakerFilter)) return false;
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


function jumpToCatalogSeries(lure) {
  if (!lure) return;
  const targetKey = lure.seriesId || `${lure.maker}::${lure.seriesName}`;

  listMode = "catalog";
  document.querySelectorAll(".list-mode-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.listmode === "catalog");
  });
  const lostWrap = document.getElementById("lost-toggle-wrap");
  if (lostWrap) lostWrap.classList.add("hidden");

  searchQuery = "";
  currentMakerFilter = "ALL";
  currentGenreFilter = "ALL";
  const searchInput = document.getElementById("search-input");
  if (searchInput) searchInput.value = "";
  const makerSel = document.getElementById("maker-filter");
  if (makerSel) makerSel.value = "ALL";
  const genreSel = document.getElementById("genre-filter");
  if (genreSel) genreSel.value = "ALL";

  expandedSeriesIds.add(targetKey);
  renderList();

  const mainEl = document.getElementById("main-content");
  const listEl = document.getElementById("lure-list");
  if (!mainEl || !listEl) return;

  const targetCard = [...listEl.querySelectorAll(".series-card")].find(
    (el) => el.dataset.seriesKey === targetKey
  );
  if (targetCard) {
    targetCard.classList.add("jump-highlight");
    setTimeout(() => targetCard.classList.remove("jump-highlight"), 1800);
    if (typeof targetCard.scrollIntoView === "function") {
      targetCard.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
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
  document.getElementById("lure-count-bar").textContent = `所持ルアー：${filtered.length} 件表示中`;

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-guide">
        条件に一致するルアーがありません。<br>
        上の「<strong>カタログから所持登録</strong>」からシリーズを選んで登録できます。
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
        <div class="lure-name-row">
          <span class="type-tag ${typeInfo.cls}">${escapeHtml(typeInfo.label)}</span>
          <span class="lure-name">${escapeHtml(lure.name)}</span>
        </div>
        <div class="stock-pill${lure.stock === 0 ? " zero" : ""}">
          ${lure.stock === 0 ? "ロスト(0)" : `所持 ${lure.stock}`}
        </div>
      </div>
      <div class="card-meta">
        <span>${escapeHtml(lure.maker)}</span>
        <span>•</span>
        <span>${escapeHtml(formatSizeWeight(lure))}</span>
        <span>•</span>
        <span>${escapeHtml(lure.genre)}</span>
        ${catchBadge}
      </div>
      ${!lure.isCustom ? `<div class="card-footer-row"><button type="button" class="series-jump-btn" data-jump-series="1">シリーズを見る ▸</button></div>` : ""}
    `;

    const jumpBtn = card.querySelector("[data-jump-series]");
    if (jumpBtn) {
      jumpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToCatalogSeries(lure);
      });
    }

    card.addEventListener("click", () => openModal(lure));
    frag.appendChild(card);
  });
  listEl.appendChild(frag);
}

function renderCatalogSeriesList(filtered, listEl, collapseBtn) {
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
    card.dataset.seriesKey = group.key;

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
                  <div class="catalog-owned-action" data-stop-detail="1">
                    <span class="catalog-owned-pill">所持 ${v.stock}</span>
                    <button type="button" class="catalog-plus-btn" data-v-inc="${escapeHtml(v.id)}" aria-label="1つ追加">＋1</button>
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

    card.querySelector("[data-series-toggle]").addEventListener("click", () => {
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
        registerCatalogLureWithUndo(btn.dataset.pickId);
      });
    });

    card.querySelectorAll("[data-v-inc]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        expandedSeriesIds.add(group.key);
        registerCatalogLureWithUndo(btn.dataset.vInc);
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

/* ===== 未掲載ルアー新規登録モーダル（ルアー画面から開く） ===== */
function openNewLureModal() {
  renderNewLureGenreSelect();
  document.getElementById("new-lure-date").value = getTodayStr();
  document.getElementById("new-lure-qty").value = 1;
  document.getElementById("new-lure-modal").classList.remove("hidden");
}

function closeNewLureModal() {
  document.getElementById("new-lure-modal").classList.add("hidden");
}

function handleNewLureSubmit(e) {
  e.preventDefault();
  const name = document.getElementById("new-lure-name").value.trim();
  const maker = document.getElementById("new-lure-maker").value.trim();
  const genre = document.getElementById("new-lure-genre").value;
  if (!name || !maker || !genre) return;

  const sizeVal = parseFloat(document.getElementById("new-lure-size").value);
  const weightVal = parseFloat(document.getElementById("new-lure-weight").value);
  const date = document.getElementById("new-lure-date").value || getTodayStr();
  const qty = Math.max(1, parseInt(document.getElementById("new-lure-qty").value, 10) || 1);
  const priceRaw = document.getElementById("new-lure-price").value;
  const unitPrice = priceRaw ? parseInt(priceRaw, 10) : null;
  const memo = document.getElementById("new-lure-memo").value.trim();

  const targetId = `custom_${Date.now().toString(36)}`;
  userData.customLures.unshift({
    id: targetId,
    seriesId: targetId,
    seriesName: name,
    modelLabel: "",
    name,
    maker,
    makers: splitMakers(maker),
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
  userData.purchaseHistory.unshift({
    id: `pur_${Date.now()}`,
    date,
    lureId: targetId,
    lureName: name,
    qty,
    unitPrice,
    memo,
  });

  saveUserData();
  document.getElementById("new-lure-form").reset();
  closeNewLureModal();
  renderAll();
  showToast(`${name} を +${qty}個 新規登録しました`);
}

/* ===== 釣果登録（所持ルアーのみ検索ピッカー） ===== */
function renderCatchFormControls() {
  renderCatchTripSelect();
  renderMakerOptions();
  renderGenreOptions();
  renderCatchLurePicker();
}

function renderCatchTripSelect() {
  const sel = document.getElementById("catch-trip-select");
  if (!sel) return;
  const prev = sel.value;
  const trips = userData.tripLogs || [];
  sel.innerHTML =
    `<option value="">指定なし</option>` +
    trips
      .map((t) => {
        const dtLabel = formatTripDateTimeRange(t);
        return `<option value="${escapeHtml(t.id)}">${escapeHtml(t.place)}（${escapeHtml(dtLabel)}）</option>`;
      })
      .join("");
  if (prev && trips.some((t) => t.id === prev)) {
    sel.value = prev;
  }
}

function updateSelectedCatchBox() {
  const box = document.getElementById("catch-selected-lure");
  const hidden = document.getElementById("catch-lure-id");
  if (!box || !hidden) return;
  if (!selectedCatchLureId) {
    hidden.value = "";
    box.className = "selected-lure-box";
    box.textContent = "下のリストから所持ルアーを選択してください";
    return;
  }
  const lure = findMergedLure(selectedCatchLureId);
  if (!lure || lure.stock <= 0) {
    selectedCatchLureId = "";
    hidden.value = "";
    box.className = "selected-lure-box";
    box.textContent = "下のリストから所持ルアーを選択してください";
    return;
  }
  hidden.value = lure.id;
  box.className = "selected-lure-box has-value";
  box.textContent = `選択中：${lure.name}（${lure.maker} / 所持${lure.stock}）`;
}

function renderCatchLurePicker() {
  const listEl = document.getElementById("catch-lure-picker-list");
  if (!listEl) return;

  const owned = getMergedLures()
    .filter((l) => l.inMyList && l.stock > 0)
    .filter((l) => lureMatchesMaker(l, catchMakerFilter))
    .filter((l) => catchGenreFilter === "ALL" || l.genre === catchGenreFilter)
    .filter((l) => {
      if (!catchSearchQuery) return true;
      const t = `${l.name} ${l.seriesName} ${l.modelLabel} ${l.maker} ${l.genre}`.toLowerCase();
      return t.includes(catchSearchQuery);
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));

  updateSelectedCatchBox();

  if (owned.length === 0) {
    listEl.innerHTML = `<div class="empty-text" style="text-align:center;">該当する所持ルアーがありません</div>`;
    return;
  }

  listEl.innerHTML = owned
    .map((l) => {
      const typeInfo = getTypeShort(l.type);
      const isSel = l.id === selectedCatchLureId;
      return `
        <button type="button" class="picker-item${isSel ? " selected" : ""}" data-catch-pick="${escapeHtml(l.id)}">
          <div class="picker-item-main">
            <div class="picker-item-name">
              <span class="type-tag ${typeInfo.cls}">${escapeHtml(typeInfo.label)}</span>
              <span>${escapeHtml(l.name)}</span>
            </div>
            <div class="picker-item-sub">${escapeHtml(l.maker)} ・ ${escapeHtml(formatSizeWeight(l))} ・ ${escapeHtml(l.genre)}</div>
          </div>
          <span class="picker-item-stock">所持${l.stock}</span>
        </button>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-catch-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedCatchLureId = btn.dataset.catchPick;
      renderCatchLurePicker();
    });
  });
}

function openCatchForTrip(trip) {
  switchTab("stock");
  switchSubTab("catch");
  if (trip) {
    document.getElementById("catch-trip-select").value = trip.id;
    document.getElementById("catch-place").value = trip.place || "";
    if (trip.start) document.getElementById("catch-datetime").value = trip.start;
  }
}

function handleCatchSubmit(e) {
  e.preventDefault();
  const lureId = selectedCatchLureId || document.getElementById("catch-lure-id").value;
  const lure = findMergedLure(lureId);
  if (!lure || lure.stock <= 0) {
    showToast("対象の所持ルアーを選択してください");
    return;
  }

  const tripId = document.getElementById("catch-trip-select").value || "";
  const kind = document.getElementById("catch-kind").value;
  const sizeRaw = document.getElementById("catch-size").value;
  const fishSizeCm = sizeRaw ? parseFloat(sizeRaw) : null;
  const datetime = document.getElementById("catch-datetime").value;
  const colorEl = document.getElementById("catch-color");
  const color = colorEl ? colorEl.value : "";
  const place = document.getElementById("catch-place").value.trim();
  const memo = document.getElementById("catch-memo").value.trim();

  userData.catchLogs.unshift({
    id: `catch_${Date.now()}`,
    tripId: tripId || undefined,
    lureId: lure.id,
    lureName: lure.name,
    kind,
    fishSizeCm,
    color: color || undefined,
    datetime,
    place,
    memo,
  });

  saveUserData();
  renderAll();
  document.getElementById("catch-size").value = "";
  document.getElementById("catch-memo").value = "";
  const catchColorReset = document.getElementById("catch-color");
  if (catchColorReset) catchColorReset.value = "";
  if (!tripId) {
    document.getElementById("catch-place").value = "";
    document.getElementById("catch-datetime").value = getRoundedDateTimeLocalStr();
  }
  showToast(`${lure.name} の釣果を記録しました`);
}


/* ===== 釣果の編集・削除 ===== */
function openCatchEditModal(catchId) {
  const target = (userData.catchLogs || []).find((c) => c.id === catchId);
  if (!target) return;

  document.getElementById("catch-edit-id").value = target.id;
  document.getElementById("catch-edit-lure-name").value = target.lureName || "";

  const tripSel = document.getElementById("catch-edit-trip");
  const trips = userData.tripLogs || [];
  tripSel.innerHTML =
    `<option value="">紐づけなし</option>` +
    trips
      .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.place)}（${escapeHtml(formatTripDateTimeRange(t))}）</option>`)
      .join("");
  tripSel.value = target.tripId || "";

  document.getElementById("catch-edit-kind").value = target.kind ?? "";
  document.getElementById("catch-edit-size").value =
    target.fishSizeCm !== null && target.fishSizeCm !== undefined ? target.fishSizeCm : "";
  document.getElementById("catch-edit-datetime").value = target.datetime || "";
  document.getElementById("catch-edit-place").value = target.place || "";
  const editColorEl = document.getElementById("catch-edit-color");
  if (editColorEl) editColorEl.value = target.color || "";
  document.getElementById("catch-edit-memo").value = target.memo || "";

  document.getElementById("catch-edit-modal").classList.remove("hidden");
}

function closeCatchEditModal() {
  const modal = document.getElementById("catch-edit-modal");
  if (modal) modal.classList.add("hidden");
}

function handleCatchEditSubmit(e) {
  e.preventDefault();
  const catchId = document.getElementById("catch-edit-id").value;
  const target = (userData.catchLogs || []).find((c) => c.id === catchId);
  if (!target) return;

  const tripId = document.getElementById("catch-edit-trip").value || "";
  const kind = document.getElementById("catch-edit-kind").value;
  const sizeRaw = document.getElementById("catch-edit-size").value;
  const fishSizeCm = sizeRaw !== "" ? parseFloat(sizeRaw) : null;
  const datetime = document.getElementById("catch-edit-datetime").value;
  const place = document.getElementById("catch-edit-place").value.trim();
  const memo = document.getElementById("catch-edit-memo").value.trim();

  target.tripId = tripId || undefined;
  target.kind = kind;
  target.fishSizeCm = Number.isFinite(fishSizeCm) ? fishSizeCm : null;
  target.datetime = datetime;
  const editColorVal = document.getElementById("catch-edit-color");
  target.color = editColorVal && editColorVal.value ? editColorVal.value : undefined;
  target.place = place;
  target.memo = memo;

  saveUserData();
  renderAll();
  closeCatchEditModal();
  showToast("釣果を更新しました");
}

function handleCatchDelete() {
  const catchId = document.getElementById("catch-edit-id").value;
  const idx = (userData.catchLogs || []).findIndex((c) => c.id === catchId);
  if (idx < 0) return;

  const removed = userData.catchLogs[idx];
  if (!confirm(`${removed.lureName} の釣果記録を削除しますか？`)) return;

  userData.catchLogs.splice(idx, 1);
  saveUserData();
  renderAll();
  closeCatchEditModal();

  showToast("釣果を削除しました", "元に戻す", () => {
    const restoreIdx = Math.min(idx, userData.catchLogs.length);
    userData.catchLogs.splice(restoreIdx, 0, removed);
    saveUserData();
    renderAll();
  });
}

/* ===== 釣行登録 ===== */
function handleTripSubmit(e) {
  e.preventDefault();
  const place = document.getElementById("trip-place").value.trim();
  const start = document.getElementById("trip-start").value;
  const end = document.getElementById("trip-end").value;
  const weather = document.getElementById("trip-weather").value || "晴";
  const catchCount = Math.max(0, parseInt(document.getElementById("trip-catch-count").value, 10) || 0);
  const tideEl = document.getElementById("trip-tide");
  const slotEl = document.getElementById("trip-time-slot");
  const windEl = document.getElementById("trip-wind");
  const baitEl = document.getElementById("trip-bait");
  const tide = tideEl ? tideEl.value : "不明";
  const timeSlot = slotEl ? slotEl.value : "";
  const wind = windEl ? windEl.value.trim() : "";
  const bait = baitEl ? baitEl.value.trim() : "";
  const memo = document.getElementById("trip-memo").value.trim();

  if (!place || !start) return;

  const newTrip = {
    id: `trip_${Date.now()}`,
    place,
    start,
    end: end || "",
    weather,
    catchCount,
    tide,
    timeSlot,
    wind,
    bait,
    memo,
  };

  userData.tripLogs.unshift(newTrip);
  saveUserData();
  renderAll();

  document.getElementById("trip-form").reset();
  document.getElementById("trip-start").value = getRoundedDateTimeLocalStr();
  document.getElementById("trip-catch-count").value = 0;
  document.getElementById("trip-weather").value = "晴";
  document.querySelectorAll(".weather-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.weather === "晴");
  });

  showToast(`${place} の釣行を記録しました`);

  if (catchCount >= 1) {
    if (confirm(`キャッチ数 ${catchCount} の釣行を登録しました。\n続けて釣果を登録しますか？`)) {
      openCatchForTrip(newTrip);
    }
  }
}

function recordPurchase(lureId, date, qty, unitPrice, memo) {
  const lure = findMergedLure(lureId);
  if (!lure) return false;
  const safeQty = Math.max(1, parseInt(qty, 10) || 1);
  if (!userData.ownedLures[lureId]) {
    userData.ownedLures[lureId] = { stock: safeQty };
  } else {
    userData.ownedLures[lureId].stock = (Number(userData.ownedLures[lureId].stock) || 0) + safeQty;
  }
  userData.purchaseHistory.unshift({
    id: `pur_${Date.now()}`,
    date: date || getTodayStr(),
    lureId,
    lureName: lure.name,
    qty: safeQty,
    unitPrice: unitPrice ? parseInt(unitPrice, 10) : null,
    memo: memo || "",
  });
  saveUserData();
  renderAll();
  showToast(`${lure.name} を +${safeQty}個 登録しました`);
  return true;
}

function recordLost(lureId, date, memo) {
  const lure = findMergedLure(lureId);
  if (!lure || lure.stock <= 0) return false;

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
    date: date || getTodayStr(),
    lureId: lure.id,
    lureName: lure.name,
    memo: memo || "",
  });

  saveUserData();
  renderAll();
  showToast(`${lure.name} をロスト登録しました（残 ${nextStock}個）`);
  return true;
}

function formatTripDateTimeRange(t) {
  const s = (t.start || "").replace("T", " ");
  if (!t.end) return s || "日時未設定";
  const e = t.end.replace("T", " ");
  if (s.slice(0, 10) === e.slice(0, 10)) {
    return `${s} 〜 ${e.slice(11)}`;
  }
  return `${s} 〜 ${e}`;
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
  // フィルタに応じてセクション表示切替
  const map = {
    trip: "history-sec-trip",
    catch: "history-sec-catch",
    purchase: "history-sec-purchase",
    lost: "history-sec-lost",
  };
  Object.entries(map).forEach(([k, id]) => {
    const sec = document.getElementById(id);
    if (sec) sec.classList.toggle("hidden", historyFilter !== "all" && historyFilter !== k);
  });

  // 釣行セッションサマリー（ホゲ込み・潮回り別ヒット傾向）
  const summaryEl = document.getElementById("trip-session-summary");
  if (summaryEl) {
    const showSummary = historyFilter === "all" || historyFilter === "trip";
    const stats = computeTripSessionStats(userData.tripLogs || [], userData.catchLogs || []);
    if (!showSummary || stats.totalTrips === 0) {
      summaryEl.classList.add("hidden");
      summaryEl.innerHTML = "";
    } else {
      const tideBars = stats.activeTides
        .map((t) => {
          return `
            <div class="bar-row">
              <span class="bar-label">${escapeHtml(t.name)}</span>
              <div class="bar-track"><div class="bar-fill range" style="width:${t.hitRatePct}%"></div></div>
              <span class="bar-count">${t.hits}/${t.trips}回 (${t.hitRatePct}%)</span>
            </div>
          `;
        })
        .join("");
      summaryEl.innerHTML = `
        <div class="session-summary-title">釣行サマリー</div>
        <div class="session-kpi-grid">
          <div class="session-kpi-box">
            <div class="session-kpi-val">${stats.totalTrips}</div>
            <div class="session-kpi-label">総釣行</div>
          </div>
          <div class="session-kpi-box">
            <div class="session-kpi-val accent">${stats.hitRatePct}%</div>
            <div class="session-kpi-label">釣果率</div>
          </div>
          <div class="session-kpi-box">
            <div class="session-kpi-val skunk">${stats.skunkTrips}</div>
            <div class="session-kpi-label">ホゲ回数</div>
          </div>
          <div class="session-kpi-box">
            <div class="session-kpi-val">${stats.totalCatches}</div>
            <div class="session-kpi-label">累計匹数</div>
          </div>
        </div>
        ${tideBars ? `<div class="session-tide-bars">${tideBars}</div>` : ""}
      `;
      summaryEl.classList.remove("hidden");
    }
  }

  // 釣行履歴（紐づいた釣果も一緒に表示）
  const tripEl = document.getElementById("trip-history-list");
  if (tripEl) {
    const trips = userData.tripLogs || [];
    if (trips.length === 0) {
      tripEl.innerHTML = `<div class="empty-text">釣行記録はまだありません。</div>`;
    } else {
      tripEl.innerHTML = trips
        .map((t) => {
          const linked = userData.catchLogs.filter((c) => c.tripId === t.id);
          const count = Number(t.catchCount) || 0;
          const badgeCls = count === 0 && linked.length === 0 ? "trip-badge skunk" : "trip-badge";
          const badgeText =
            count === 0 && linked.length === 0
              ? "0匹（ホゲ）"
              : linked.length > 0
              ? `キャッチ ${count}（記録 ${linked.length}件）`
              : `キャッチ ${count}`;
          const memoStr = t.memo ? ` ・ ${escapeHtml(t.memo)}` : "";
          const metaPills = [];
          if (t.tide) metaPills.push(`🌊 ${t.tide}`);
          if (t.timeSlot) metaPills.push(`🕒 ${t.timeSlot}`);
          if (t.wind) metaPills.push(`💨 ${t.wind}`);
          if (t.bait) metaPills.push(`🐟 ${t.bait}`);
          const metaPillsHtml = metaPills.length
            ? `<div class="trip-meta-pills">${metaPills.map((p) => `<span class="trip-meta-pill">${escapeHtml(p)}</span>`).join("")}</div>`
            : "";
          const linkedHtml =
            linked.length > 0
              ? `<div class="trip-linked-catches">` +
                linked
                  .map((c) => {
                    const f = formatCatchLine(c);
                    const colorPill = c.color ? `<span class="catch-color-pill">${escapeHtml(c.color)}</span>` : "";
                    return `<div class="trip-catch-row clickable" data-edit-catch="${escapeHtml(c.id)}"><span>🎣 ${escapeHtml(f.kindStr)}${escapeHtml(c.lureName)} ${escapeHtml(f.sizeStr)}${colorPill}</span><span class="trip-catch-edit-hint">編集</span></div>`;
                  })
                  .join("") +
                `</div>`
              : "";

          return `
            <div class="history-item">
              <div class="history-top">
                <span>${escapeHtml(t.place)}</span>
                <span class="${badgeCls}">${badgeText}</span>
              </div>
              <div class="history-sub">${escapeHtml(formatTripDateTimeRange(t))} ・ ${weatherIcon(t.weather)}${memoStr}</div>
              ${metaPillsHtml}
              ${linkedHtml}
              <div class="trip-card-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-add-catch-trip="${escapeHtml(t.id)}">＋ この釣行に釣果を追加</button>
              </div>
            </div>
          `;
        })
        .join("");

      tripEl.querySelectorAll("[data-add-catch-trip]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = (userData.tripLogs || []).find((t) => t.id === btn.dataset.addCatchTrip);
          if (target) openCatchForTrip(target);
        });
      });

      tripEl.querySelectorAll("[data-edit-catch]").forEach((row) => {
        row.addEventListener("click", () => openCatchEditModal(row.dataset.editCatch));
      });
    }
  }

  // 釣果履歴
  const catchEl = document.getElementById("catch-history-list");
  if (catchEl) {
    if (userData.catchLogs.length === 0) {
      catchEl.innerHTML = `<div class="empty-text">釣果記録はまだありません。</div>`;
    } else {
      catchEl.innerHTML = userData.catchLogs
        .map((c) => {
          const f = formatCatchLine(c);
          const colorPill = c.color ? `<span class="catch-color-pill">${escapeHtml(c.color)}</span>` : "";
          return `
            <div class="history-item">
              <div class="history-top">
                <span>${escapeHtml(f.kindStr)}${escapeHtml(c.lureName)} ${escapeHtml(f.sizeStr)}${colorPill}</span>
                <span class="history-date">${escapeHtml(f.dtStr)}</span>
              </div>
              <div class="history-sub">${f.placeStr || "場所未設定"}${f.memoStr}</div>
              <div class="history-item-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-edit-catch="${escapeHtml(c.id)}">編集 / 削除</button>
              </div>
            </div>
          `;
        })
        .join("");

      catchEl.querySelectorAll("[data-edit-catch]").forEach((btn) => {
        btn.addEventListener("click", () => openCatchEditModal(btn.dataset.editCatch));
      });
    }
  }

  // 購入履歴
  const purEl = document.getElementById("purchase-history-list");
  if (purEl) {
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
  }

  // ロスト履歴
  const lostEl = document.getElementById("lost-history-list");
  if (lostEl) {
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

function syncBoxModalManageButtons(boxId) {
  const idx = userData.boxes.findIndex((b) => b.id === boxId);
  const box = userData.boxes[idx];
  const leftBtn = document.getElementById("btn-move-box-left");
  const rightBtn = document.getElementById("btn-move-box-right");
  const clearBtn = document.getElementById("btn-clear-box");
  if (leftBtn) leftBtn.disabled = idx <= 0;
  if (rightBtn) rightBtn.disabled = idx < 0 || idx >= userData.boxes.length - 1;
  if (clearBtn) clearBtn.disabled = !box || getBoxUsedSlots(box) === 0;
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

  const box = userData.boxes.find((b) => b.id === activeBoxId);
  const usedSlots = getBoxUsedSlots(box);
  const remainingSlots = Math.max(0, box.maxSlots - usedSlots);
  const fillPct = Math.min(100, Math.round((usedSlots / box.maxSlots) * 100));

  let totalWeight = 0;
  let totalCount = 0;
  const typeCounts = { F: 0, S: 0, SP: 0 };
  const rangeCounts = {
    "水面・表層 (〜50cm)": 0,
    "シャロー (〜80cm)": 0,
    "ミドル (〜150cm)": 0,
    "ディープ (150cm〜)": 0,
    "シンキング（任意レンジ）": 0,
  };
  const genreCounts = {};
  let unknownRangeCount = 0;

  const mergedMap = new Map(getMergedLures().map((l) => [l.id, l]));
  const resolvedItems = [];
  (box.items || []).forEach((item) => {
    const lure = mergedMap.get(item.lureId);
    if (!lure) return;
    resolvedItems.push({ item, lure });
    totalCount += item.qty;
    totalWeight += (isValidNumber(lure.weightG) ? lure.weightG : 0) * item.qty;
    if (lure.type === "フローティング" || lure.type === "スローフローティング") {
      typeCounts.F += item.qty;
    } else if (
      lure.type === "シンキング" ||
      lure.type === "スローシンキング" ||
      lure.type === "ファストシンキング"
    ) {
      typeCounts.S += item.qty;
    } else if (lure.type === "サスペンド") {
      typeCounts.SP += item.qty;
    }
    const rCat = classifyRange(lure.range);
    if (rCat && rangeCounts[rCat] !== undefined) {
      rangeCounts[rCat] += item.qty;
    } else {
      unknownRangeCount += item.qty;
    }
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
    .join("") +
    (unknownRangeCount > 0
      ? `<div class="box-range-note">※ レンジ未公表：${unknownRangeCount}個（分布バー集計外）</div>`
      : "");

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
              <div class="box-item-info" data-box-detail="${escapeHtml(lure.id)}">
                <div class="box-item-name">${escapeHtml(lure.name)}</div>
                <div class="box-item-sub">
                  ${escapeHtml(formatSizeWeight(lure))} ・ ${escapeHtml(lure.range)}（所持${lure.stock}）
                </div>
              </div>
              <div class="qty-stepper">
                <button type="button" class="step-btn" data-action="dec" data-lure-id="${escapeHtml(lure.id)}">－</button>
                <span class="step-qty">${item.qty}</span>
                <button type="button" class="step-btn" data-action="inc" data-lure-id="${escapeHtml(lure.id)}" ${canAddMore ? "" : "disabled"}>＋</button>
              </div>
            </div>
          `;
        })
        .join("")
    : `<div class="empty-text">このボックスにはまだルアーが入っていません。右上の「＋ ルアーを入れる」から追加できます。</div>`;

  contentEl.innerHTML = `
    <div class="box-card">
      <div class="box-header-row">
        <h2 class="box-title">${escapeHtml(box.name)}</h2>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-edit-box">編集</button>
      </div>
      <div class="box-meta-line">
        <span>使用枠：<strong>${usedSlots} / ${box.maxSlots} 枠</strong></span>
        <span>上限：<strong>${box.maxSizeMm} mm</strong></span>
      </div>
      <div class="progress-track">
        <div class="progress-fill${usedSlots >= box.maxSlots ? " full" : ""}" style="width:${fillPct}%"></div>
      </div>
      <div class="box-kpi-line">
        <span>総重量 <strong>${totalWeight.toFixed(1)}g</strong></span>
        <span>平均 <strong>${avgWeight}g</strong></span>
        <span>F <strong>${typeCounts.F}</strong> / S <strong>${typeCounts.S}</strong> / SP <strong>${typeCounts.SP}</strong></span>
      </div>
    </div>

    <div class="box-card">
      <div class="box-section-header">
        <h3 class="analysis-title">編成中のルアー（${totalCount}個）</h3>
        <button type="button" class="btn-outline-sm" id="btn-open-box-add" ${remainingSlots === 0 ? "disabled" : ""}>＋ ルアーを入れる</button>
      </div>
      ${itemsHtml}
    </div>

    <details class="box-analysis-details" id="box-analysis-details"${boxAnalysisExpanded ? " open" : ""}>
      <summary>戦力分析（レンジ分布・ジャンル内訳）</summary>
      <div class="box-analysis-body">
        <div class="dist-section" style="margin-top:0;">
          <div class="dist-heading">レンジ分布</div>
          ${rangeBarsHtml}
        </div>
        <div class="dist-section">
          <div class="dist-heading">ジャンル内訳</div>
          ${genreBarsHtml}
        </div>
      </div>
    </details>
  `;

  document.getElementById("btn-edit-box").addEventListener("click", () => openBoxModal(box));
  const addBtn = document.getElementById("btn-open-box-add");
  if (addBtn) addBtn.addEventListener("click", () => openBoxAddModal(box));

  const detailsEl = document.getElementById("box-analysis-details");
  if (detailsEl) {
    detailsEl.addEventListener("toggle", () => {
      boxAnalysisExpanded = detailsEl.open;
    });
  }

  contentEl.querySelectorAll("[data-box-detail]").forEach((infoEl) => {
    infoEl.addEventListener("click", () => {
      const target = findMergedLure(infoEl.dataset.boxDetail);
      if (target) openModal(target);
    });
  });

  contentEl.querySelectorAll(".step-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const delta = btn.dataset.action === "inc" ? 1 : -1;
      changeBoxItemQty(box.id, btn.dataset.lureId, delta);
    });
  });
}

function openBoxAddModal(box) {
  if (!box) return;
  activeBoxId = box.id;
  boxAddSearchQuery = "";
  boxAddMakerFilter = "ALL";
  boxAddGenreFilter = "ALL";
  boxAddShowUnavailable = false;

  document.getElementById("box-add-modal-title").textContent = `${box.name} にルアーを入れる`;
  document.getElementById("box-add-search").value = "";
  document.getElementById("box-add-show-unavailable").checked = false;

  const owned = getMergedLures().filter((l) => l.stock > 0);
  const makerSet = new Set();
  owned.forEach((l) => (l.makers || []).forEach((m) => makerSet.add(m)));
  const makers = [...makerSet].sort((a, b) => a.localeCompare(b, "ja"));
  document.getElementById("box-add-maker").innerHTML =
    `<option value="ALL">全メーカー (${makers.length})</option>` +
    makers.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");

  const genres = getAllGenres();
  document.getElementById("box-add-genre").innerHTML =
    `<option value="ALL">全ジャンル</option>` +
    genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");

  renderBoxAddPicker();
  document.getElementById("box-add-modal").classList.remove("hidden");
}

function closeBoxAddModal() {
  document.getElementById("box-add-modal").classList.add("hidden");
}

function renderBoxAddPicker() {
  const modal = document.getElementById("box-add-modal");
  const listEl = document.getElementById("box-add-picker-list");
  const infoEl = document.getElementById("box-add-slots-info");
  const box = userData.boxes.find((b) => b.id === activeBoxId);
  if (!box || !listEl || !infoEl) return;

  const used = getBoxUsedSlots(box);
  const rem = Math.max(0, box.maxSlots - used);
  infoEl.textContent = `使用枠：${used} / ${box.maxSlots}（残り ${rem}枠） ・ 上限サイズ ${box.maxSizeMm}mm`;

  const candidates = getMergedLures()
    .filter((l) => l.stock > 0)
    .filter((l) => lureMatchesMaker(l, boxAddMakerFilter))
    .filter((l) => boxAddGenreFilter === "ALL" || l.genre === boxAddGenreFilter)
    .filter((l) => {
      if (!boxAddSearchQuery) return true;
      const t = `${l.name} ${l.seriesName} ${l.modelLabel} ${l.maker} ${l.genre}`.toLowerCase();
      return t.includes(boxAddSearchQuery);
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));

  const rows = [];
  candidates.forEach((l) => {
    const otherBox = findOtherBoxForLure(l.id, box.id);
    const inThisBox = (box.items || []).find((i) => i.lureId === l.id);
    const qtyInBox = inThisBox ? inThisBox.qty : 0;
    const overSize = isValidNumber(l.sizeMm) && l.sizeMm > box.maxSizeMm;

    let statusNote = "";
    let unavailable = false;
    if (overSize) {
      statusNote = `サイズ超過(${l.sizeMm}mm)`;
      unavailable = true;
    } else if (otherBox) {
      statusNote = `${otherBox.name}に編成中`;
      unavailable = true;
    }

    if (unavailable && !boxAddShowUnavailable) return;

    const canAdd = !unavailable && rem > 0 && qtyInBox < l.stock;
    const typeInfo = getTypeShort(l.type);

    rows.push(`
      <div class="picker-item${unavailable ? " disabled" : ""}">
        <div class="picker-item-main">
          <div class="picker-item-name">
            <span class="type-tag ${typeInfo.cls}">${escapeHtml(typeInfo.label)}</span>
            <span>${escapeHtml(l.name)}</span>
          </div>
          <div class="picker-item-sub">
            ${escapeHtml(l.maker)} ・ ${escapeHtml(formatSizeWeight(l))}${statusNote ? ` ・ ${escapeHtml(statusNote)}` : ` ・ 所持${l.stock}${qtyInBox > 0 ? `（投入済${qtyInBox}）` : ""}`}
          </div>
        </div>
        <div class="picker-item-action">
          ${
            unavailable
              ? ""
              : qtyInBox > 0
              ? `
                <div class="variant-stepper">
                  <button type="button" class="v-step-btn" data-box-pick-dec="${escapeHtml(l.id)}">－</button>
                  <span class="v-step-qty">${qtyInBox}</span>
                  <button type="button" class="v-step-btn" data-box-pick-inc="${escapeHtml(l.id)}" ${canAdd ? "" : "disabled"}>＋</button>
                </div>
              `
              : `<button type="button" class="pick-btn" data-box-pick-add="${escapeHtml(l.id)}" ${canAdd ? "" : "disabled"}>＋ 入れる</button>`
          }
        </div>
      </div>
    `);
  });

  if (rows.length === 0) {
    listEl.innerHTML = `<div class="empty-text" style="text-align:center;">投入できる所持ルアーが見つかりません</div>`;
    return;
  }

  listEl.innerHTML = rows.join("");
  listEl.querySelectorAll("[data-box-pick-add], [data-box-pick-inc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.boxPickAdd || btn.dataset.boxPickInc;
      if (changeBoxItemQty(box.id, id, 1)) {
        if (!modal.classList.contains("hidden")) renderBoxAddPicker();
      }
    });
  });
  listEl.querySelectorAll("[data-box-pick-dec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      changeBoxItemQty(box.id, btn.dataset.boxPickDec, -1);
      if (!modal.classList.contains("hidden")) renderBoxAddPicker();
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
  document.getElementById("box-maxsize-input").value = box ? box.maxSizeMm : 120;

  const manageEl = document.getElementById("box-manage-actions");
  if (box) {
    manageEl.classList.remove("hidden");
    syncBoxModalManageButtons(box.id);
  } else {
    manageEl.classList.add("hidden");
  }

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

function clearBox(box) {
  if (!confirm(`ボックス「${box.name}」のルアーをすべて外して空にしますか？（所持在庫は減りません）`)) return;
  box.items = [];
  saveUserData();
  syncBoxModalManageButtons(box.id);
  renderBoxes();
  showToast(`${box.name} を空にしました`);
}

function deleteBox(box) {
  if (!confirm(`ボックス「${box.name}」を削除しますか？（中のルアーは所持在庫に戻ります）`)) return;
  userData.boxes = userData.boxes.filter((b) => b.id !== box.id);
  activeBoxId = userData.boxes.length > 0 ? userData.boxes[0].id : null;
  saveUserData();
  closeBoxModal();
  renderBoxes();
  showToast(`${box.name} を削除しました`);
}

/* ===== 小物在庫管理（フック / スナップ / スプリットリング / ライン） ===== */
function compareTackleItems(a, b) {
  const rA = parseTackleSizeRank(a.size, a.category);
  const rB = parseTackleSizeRank(b.size, b.category);
  if (rA !== rB) return rA - rB;
  return String(a.size || "").localeCompare(String(b.size || ""), "ja") ||
    String(a.name || "").localeCompare(String(b.name || ""), "ja");
}

function renderTackleCardHtml(item) {
  const qty = Number(item.qty) || 0;
  const unit = item.unit || TACKLE_DEFAULT_UNIT[item.category] || "個";
  const packSize = Number(item.packSize) || 0;
  const typeTags = [];
  if (item.category === "hook" && item.hookType) {
    typeTags.push(`<span class="type-tag s">${escapeHtml(item.hookType)}</span>`);
  }
  if (item.category === "line" && item.lineMaterial) {
    typeTags.push(`<span class="type-tag sp">${escapeHtml(item.lineMaterial)}</span>`);
  }
  const memoHtml = item.memo ? `<div class="tackle-meta">${escapeHtml(item.memo)}</div>` : "";
  const packBtnHtml =
    packSize > 0
      ? `<button type="button" class="pack-add-btn" data-tkl-pack="${escapeHtml(item.id)}" aria-label="${packSize}${escapeHtml(unit)}追加">＋${packSize}</button>`
      : "";

  return `
    <div class="tackle-card${qty <= 0 ? " out-stock" : ""}">
      <div class="tackle-info" data-tackle-edit="${escapeHtml(item.id)}">
        <div class="tackle-title-row">
          ${typeTags.join("")}
          <span class="tackle-size-tag">${escapeHtml(item.size)}</span>
          ${item.name ? `<span class="tackle-name">${escapeHtml(item.name)}</span>` : ""}
        </div>
        ${memoHtml}
      </div>
      <div class="tackle-controls">
        ${packBtnHtml}
        <div class="qty-stepper">
          <button type="button" class="step-btn" data-tkl-dec="${escapeHtml(item.id)}" ${qty <= 0 ? "disabled" : ""}>－</button>
          <span class="step-qty-unit">${qty}<span class="unit-txt">${escapeHtml(unit)}</span></span>
          <button type="button" class="step-btn" data-tkl-inc="${escapeHtml(item.id)}">＋</button>
        </div>
      </div>
    </div>
  `;
}

function renderTackle() {
  const countEl = document.getElementById("tackle-count-bar");
  const listEl = document.getElementById("tackle-list");
  if (!listEl || !countEl) return;

  const allItems = Array.isArray(userData.tackleItems) ? userData.tackleItems : [];
  const filtered = allItems
    .filter((item) => item.category === tackleCategory)
    .sort(compareTackleItems);

  countEl.textContent = `${TACKLE_CAT_LABELS[tackleCategory]}：${filtered.length}件（サイズ順）`;

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-guide">
        ${TACKLE_CAT_LABELS[tackleCategory]}はまだ登録されていません。<br>
        右上の「<strong>＋ 小物を登録</strong>」から追加できます。
      </div>
    `;
    return;
  }

  if (tackleCategory === "line") {
    const mains = filtered.filter((i) => (i.lineRole || "メイン") === "メイン");
    const leaders = filtered.filter((i) => i.lineRole === "リーダー");
    let html = "";
    if (mains.length > 0) {
      html += `<div class="tackle-group-heading">メインライン（${mains.length}件）</div>`;
      html += mains.map(renderTackleCardHtml).join("");
    }
    if (leaders.length > 0) {
      html += `<div class="tackle-group-heading">リーダー（${leaders.length}件）</div>`;
      html += leaders.map(renderTackleCardHtml).join("");
    }
    listEl.innerHTML = html;
  } else {
    listEl.innerHTML = filtered.map(renderTackleCardHtml).join("");
  }

  listEl.querySelectorAll("[data-tackle-edit]").forEach((el) => {
    el.addEventListener("click", () => {
      const target = (userData.tackleItems || []).find((i) => i.id === el.dataset.tackleEdit);
      if (target) openTackleModal(target);
    });
  });

  listEl.querySelectorAll("[data-tkl-inc]").forEach((btn) => {
    btn.addEventListener("click", () => adjustTackleQty(btn.dataset.tklInc, 1));
  });

  listEl.querySelectorAll("[data-tkl-dec]").forEach((btn) => {
    btn.addEventListener("click", () => adjustTackleQty(btn.dataset.tklDec, -1));
  });

  listEl.querySelectorAll("[data-tkl-pack]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = (userData.tackleItems || []).find((i) => i.id === btn.dataset.tklPack);
      if (!target) return;
      const p = Number(target.packSize) || 0;
      if (p > 0) adjustTackleQty(target.id, p);
    });
  });
}

function adjustTackleQty(id, delta) {
  const item = (userData.tackleItems || []).find((i) => i.id === id);
  if (!item) return;
  item.qty = Math.max(0, (Number(item.qty) || 0) + delta);
  saveUserData();
  renderTackle();
  renderBackupStatus();
}

function renderTackleSizePresetChips(cat) {
  const chipsEl = document.getElementById("tackle-size-chips");
  const sizeInput = document.getElementById("tackle-size");
  if (!chipsEl || !sizeInput) return;
  const presets = TACKLE_SIZE_PRESETS[cat] || [];
  chipsEl.innerHTML = presets
    .map((p) => `<button type="button" class="size-preset-chip" data-size-preset="${escapeHtml(p)}">${escapeHtml(p)}</button>`)
    .join("");
  chipsEl.querySelectorAll("[data-size-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sizeInput.value = btn.dataset.sizePreset;
      chipsEl.querySelectorAll(".size-preset-chip").forEach((c) => {
        c.classList.toggle("active", c === btn);
      });
    });
  });
}

function updateTackleModalFields(cat, setDefaultUnit = false) {
  const hookFields = document.getElementById("tackle-fields-hook");
  const lineFields = document.getElementById("tackle-fields-line");
  const sizeInput = document.getElementById("tackle-size");
  const sizeLabel = document.getElementById("tackle-size-label");
  const nameInput = document.getElementById("tackle-name");
  const unitInput = document.getElementById("tackle-unit");

  hookFields.classList.toggle("hidden", cat !== "hook");
  lineFields.classList.toggle("hidden", cat !== "line");

  if (cat === "hook") {
    sizeLabel.innerHTML = 'サイズ <span class="req">*</span>';
    sizeInput.placeholder = "例：#6 / #4 / 1/0";
    nameInput.placeholder = "例：SPMH / ST-46";
  } else if (cat === "snap") {
    sizeLabel.innerHTML = 'サイズ <span class="req">*</span>';
    sizeInput.placeholder = "例：#0 / #1 / #2";
    nameInput.placeholder = "例：クイックスナップ";
  } else if (cat === "ring") {
    sizeLabel.innerHTML = 'サイズ <span class="req">*</span>';
    sizeInput.placeholder = "例：#2 / #3 / #4";
    nameInput.placeholder = "例：ハイパーワイヤー";
  } else if (cat === "line") {
    sizeLabel.innerHTML = '太さ・号数 <span class="req">*</span>';
    sizeInput.placeholder = "例：0.8号 / 16lb";
    nameInput.placeholder = "例：ピットブル8 / シーガー";
  }

  if (setDefaultUnit) {
    unitInput.value = TACKLE_DEFAULT_UNIT[cat] || "個";
  }

  renderTackleSizePresetChips(cat);
}

function openTackleModal(item) {
  const cat = item ? item.category : tackleCategory;
  document.getElementById("tackle-edit-id").value = item ? item.id : "";
  document.getElementById("tackle-modal-title").textContent = item ? "小物を編集" : "小物を登録";
  document.getElementById("tackle-cat-select").value = cat;
  document.getElementById("tackle-hook-type").value = item && item.hookType ? item.hookType : "トレブル";
  document.getElementById("tackle-line-role").value = item && item.lineRole ? item.lineRole : "メイン";
  document.getElementById("tackle-line-material").value = item && item.lineMaterial ? item.lineMaterial : "PE";
  document.getElementById("tackle-size").value = item ? item.size || "" : "";
  document.getElementById("tackle-name").value = item ? item.name || "" : "";
  document.getElementById("tackle-qty").value = item ? Number(item.qty) || 0 : 1;
  document.getElementById("tackle-unit").value = item ? item.unit || TACKLE_DEFAULT_UNIT[cat] : TACKLE_DEFAULT_UNIT[cat];
  document.getElementById("tackle-pack-size").value =
    item && item.packSize ? item.packSize : "";
  document.getElementById("tackle-memo").value = item ? item.memo || "" : "";

  document.getElementById("btn-delete-tackle").classList.toggle("hidden", !item);
  updateTackleModalFields(cat, false);
  document.getElementById("tackle-modal").classList.remove("hidden");
}

function closeTackleModal() {
  document.getElementById("tackle-modal").classList.add("hidden");
}

function handleTackleFormSubmit(e) {
  e.preventDefault();
  const editId = document.getElementById("tackle-edit-id").value;
  const category = document.getElementById("tackle-cat-select").value;
  const size = document.getElementById("tackle-size").value.trim();
  if (!size) return;

  const name = document.getElementById("tackle-name").value.trim();
  const qty = Math.max(0, parseInt(document.getElementById("tackle-qty").value, 10) || 0);
  const unit = document.getElementById("tackle-unit").value.trim() || TACKLE_DEFAULT_UNIT[category] || "個";
  const packRaw = document.getElementById("tackle-pack-size").value.trim();
  const packSize = packRaw !== "" ? Math.max(1, parseInt(packRaw, 10) || 0) : null;
  const memo = document.getElementById("tackle-memo").value.trim();

  const payload = {
    id: editId || `tkl_${Date.now().toString(36)}`,
    category,
    size,
    name,
    qty,
    unit,
    packSize: packSize && packSize > 0 ? packSize : null,
    memo,
  };
  if (category === "hook") {
    payload.hookType = document.getElementById("tackle-hook-type").value;
  } else if (category === "line") {
    payload.lineRole = document.getElementById("tackle-line-role").value;
    payload.lineMaterial = document.getElementById("tackle-line-material").value;
  }

  userData.tackleItems = Array.isArray(userData.tackleItems) ? userData.tackleItems : [];
  if (editId) {
    const idx = userData.tackleItems.findIndex((i) => i.id === editId);
    if (idx >= 0) userData.tackleItems[idx] = payload;
    showToast(`${size} を更新しました`);
  } else {
    userData.tackleItems.unshift(payload);
    tackleCategory = category;
    document.querySelectorAll("#tackle-cat-tabs .sub-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tcat === tackleCategory);
    });
    showToast(`${TACKLE_CAT_LABELS[category]}（${size}）を登録しました`);
  }

  saveUserData();
  closeTackleModal();
  renderTackle();
}

function handleDeleteTackle() {
  const editId = document.getElementById("tackle-edit-id").value;
  if (!editId) return;
  const target = (userData.tackleItems || []).find((i) => i.id === editId);
  if (!target) return;
  if (!confirm(`小物「${target.size}${target.name ? " " + target.name : ""}」を削除しますか？`)) return;
  userData.tackleItems = userData.tackleItems.filter((i) => i.id !== editId);
  saveUserData();
  closeTackleModal();
  renderTackle();
  showToast("小物を削除しました");
}

function findMatchingTackleItems(category, specStr) {
  const items = Array.isArray(userData.tackleItems) ? userData.tackleItems : [];
  if (items.length === 0) return [];
  const sizes = extractHashSizes(specStr);
  if (sizes.length === 0) return [];
  return items.filter((i) => {
    if (i.category !== category) return false;
    const itemNorm = String(i.size || "").replace(/\s+/g, "");
    return sizes.includes(itemNorm);
  });
}

function renderStockHintHtml(category, specStr, includeSwapBtn = false, lastChangedDate = "") {
  const matched = findMatchingTackleItems(category, specStr);
  const maintHtml = lastChangedDate
    ? `<div class="maint-date-note">前回交換：${escapeHtml(lastChangedDate)}</div>`
    : "";
  if (matched.length === 0) return maintHtml;

  const totalQty = matched.reduce((sum, i) => sum + (Number(i.qty) || 0), 0);
  const unit = matched[0].unit || TACKLE_DEFAULT_UNIT[category] || "個";
  const isOut = totalQty <= 0;
  const swapHtml =
    includeSwapBtn && !isOut
      ? `<button type="button" class="tackle-swap-btn" data-swap-cat="${escapeHtml(category)}">交換 -1</button>`
      : "";
  return `<div class="stock-hint-row"><span class="stock-hint-pill ${isOut ? "out" : "ok"}">${isOut ? "在庫なし" : "在庫あり"}（${totalQty}${escapeHtml(unit)}）</span>${swapHtml}</div>${maintHtml}`;
}

function replaceTackleForLure(lure, category) {
  const specStr = category === "hook" ? lure.hookSize : lure.ringSize;
  const matched = findMatchingTackleItems(category, specStr).filter((i) => (Number(i.qty) || 0) > 0);
  if (matched.length === 0) {
    showToast("交換に使える在庫がありません");
    return;
  }
  const target = matched[0];
  const prevQty = Number(target.qty) || 0;
  const prevEntry = userData.ownedLures[lure.id] ? { ...userData.ownedLures[lure.id] } : null;
  const dateField = category === "hook" ? "lastHookChangeDate" : "lastRingChangeDate";
  const today = getTodayStr();
  const label = category === "hook" ? "フック" : "リング";

  target.qty = Math.max(0, prevQty - 1);
  if (userData.ownedLures[lure.id]) {
    userData.ownedLures[lure.id][dateField] = today;
  }
  saveUserData();
  renderTackle();
  renderBackupStatus();
  openModal(findMergedLure(lure.id), null);

  showToast(
    `${label}（${target.size || target.name}）を1減算しました`,
    "元に戻す",
    () => {
      target.qty = prevQty;
      if (prevEntry) {
        userData.ownedLures[lure.id] = prevEntry;
      }
      saveUserData();
      renderTackle();
      const modal = document.getElementById("detail-modal");
      if (modal && !modal.classList.contains("hidden")) {
        openModal(findMergedLure(lure.id), null);
      }
    }
  );
}

function formatSpecTextHtml(val) {
  const s = String(val || "個別確認");
  if (s.startsWith("推定:") || s.startsWith("推定：")) {
    return `<span class="spec-estimated">${escapeHtml(s)}</span>`;
  }
  return escapeHtml(s);
}

/* ===== 詳細モーダル（購入・ロスト登録もここで完結） ===== */
function openModal(lure, inlineMode = null) {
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

  let inlineFormHtml = "";
  if (inlineMode === "buy") {
    inlineFormHtml = `
      <form id="modal-buy-form" class="modal-inline-form">
        <h4>購入を登録（在庫を増やす）</h4>
        <div class="form-row-3">
          <div class="form-group">
            <label for="modal-buy-date">購入日</label>
            <input type="date" id="modal-buy-date" value="${getTodayStr()}" required />
          </div>
          <div class="form-group">
            <label for="modal-buy-qty">個数</label>
            <input type="number" id="modal-buy-qty" min="1" value="1" required />
          </div>
          <div class="form-group">
            <label for="modal-buy-price">単価(円)</label>
            <input type="number" id="modal-buy-price" min="0" placeholder="2200" />
          </div>
        </div>
        <div class="form-group">
          <label for="modal-buy-memo">メモ（カラー・店舗など）</label>
          <input type="text" id="modal-buy-memo" placeholder="例：マットチャート" />
        </div>
        <div class="modal-inline-actions">
          <button type="button" class="btn btn-secondary" id="modal-inline-cancel">キャンセル</button>
          <button type="submit" class="btn btn-primary">購入を保存</button>
        </div>
      </form>
    `;
  } else if (inlineMode === "lost") {
    inlineFormHtml = `
      <form id="modal-lost-form" class="modal-inline-form danger">
        <h4>ロストを登録（在庫を1減らす）</h4>
        <div class="form-group">
          <label for="modal-lost-date">ロスト日</label>
          <input type="date" id="modal-lost-date" value="${getTodayStr()}" required />
        </div>
        <div class="form-group">
          <label for="modal-lost-memo">メモ（場所・状況など）</label>
          <input type="text" id="modal-lost-memo" placeholder="例：橋脚の明暗で根掛かり" />
        </div>
        <div class="modal-inline-actions">
          <button type="button" class="btn btn-secondary" id="modal-inline-cancel">キャンセル</button>
          <button type="submit" class="btn btn-danger">ロストを確定</button>
        </div>
      </form>
    `;
  }

  document.getElementById("modal-title").textContent = lure.name;
  document.getElementById("modal-body").innerHTML = `
    ${seriesSubHtml}
    <div style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:8px;">
      ${lure.stock === 0 ? `<button type="button" class="btn btn-primary btn-sm" id="modal-btn-pick">＋ 所持ルアーに追加</button>` : ""}
      <button type="button" class="btn btn-secondary btn-sm" id="modal-btn-edit-spec">✏️ スペックを編集</button>
    </div>
    <div class="spec-grid">
      <div class="spec-item"><div class="spec-label">メーカー</div><div class="spec-value">${escapeHtml(lure.maker)}</div></div>
      <div class="spec-item"><div class="spec-label">所持数 / 編成先</div><div class="spec-value">${lure.stock} 個 (${escapeHtml(boxText)})</div></div>
      <div class="spec-item"><div class="spec-label">ジャンル</div><div class="spec-value">${escapeHtml(lure.genre)}</div></div>
      <div class="spec-item"><div class="spec-label">タイプ（浮力）</div><div class="spec-value">${escapeHtml(lure.type)}</div></div>
      <div class="spec-item"><div class="spec-label">サイズ / 重量</div><div class="spec-value">${escapeHtml(formatSizeWeight(lure))}</div></div>
      <div class="spec-item"><div class="spec-label">レンジ</div><div class="spec-value">${formatSpecTextHtml(lure.range)}</div></div>
      <div class="spec-item"><div class="spec-label">フックサイズ</div><div class="spec-value">${formatSpecTextHtml(lure.hookSize)}</div>${renderStockHintHtml("hook", lure.hookSize, true, (userData.ownedLures[lure.id] || {}).lastHookChangeDate || "")}</div>
      <div class="spec-item"><div class="spec-label">リングサイズ</div><div class="spec-value">${formatSpecTextHtml(lure.ringSize)}</div>${renderStockHintHtml("ring", lure.ringSize, true, (userData.ownedLures[lure.id] || {}).lastRingChangeDate || "")}</div>
    </div>
    <div class="memo-box">${escapeHtml(lure.memo || "メモなし")}</div>
    ${officialUrlHtml}
    ${catchLogsHtml}
    ${boxAssignHtml}
    <div class="modal-actions">
      <button type="button" class="btn btn-catch" id="modal-btn-catch" ${lure.stock <= 0 ? "disabled" : ""}>🎣 釣果記録</button>
      <button type="button" class="btn btn-primary" id="modal-btn-buy">＋ 購入</button>
      <button type="button" class="btn btn-danger" id="modal-btn-lost" ${lure.stock <= 0 ? "disabled" : ""}>－ ロスト</button>
    </div>
    ${inlineFormHtml}
  `;

  document.getElementById("modal-body").querySelectorAll("[data-swap-cat]").forEach((btn) => {
    btn.addEventListener("click", () => replaceTackleForLure(lure, btn.dataset.swapCat));
  });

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
    if (lure.stock <= 0) return;
    selectedCatchLureId = lure.id;
    closeModal();
    switchTab("stock");
    switchSubTab("catch");
  });

  document.getElementById("modal-btn-buy").addEventListener("click", () => {
    openModal(findMergedLure(lure.id), inlineMode === "buy" ? null : "buy");
  });

  document.getElementById("modal-btn-lost").addEventListener("click", () => {
    if (lure.stock <= 0) return;
    openModal(findMergedLure(lure.id), inlineMode === "lost" ? null : "lost");
  });

  const cancelBtn = document.getElementById("modal-inline-cancel");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => openModal(findMergedLure(lure.id), null));
  }

  const buyForm = document.getElementById("modal-buy-form");
  if (buyForm) {
    buyForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const date = document.getElementById("modal-buy-date").value;
      const qty = document.getElementById("modal-buy-qty").value;
      const price = document.getElementById("modal-buy-price").value;
      const memo = document.getElementById("modal-buy-memo").value.trim();
      if (recordPurchase(lure.id, date, qty, price, memo)) {
        openModal(findMergedLure(lure.id), null);
      }
    });
  }

  const lostForm = document.getElementById("modal-lost-form");
  if (lostForm) {
    lostForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const date = document.getElementById("modal-lost-date").value;
      const memo = document.getElementById("modal-lost-memo").value.trim();
      if (recordLost(lure.id, date, memo)) {
        openModal(findMergedLure(lure.id), null);
      }
    });
  }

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

function showToast(msg, undoLabel = "", onUndo = null) {
  const el = document.getElementById("toast");
  if (!el) return;
  if (undoLabel && typeof onUndo === "function") {
    el.innerHTML = `<span class="toast-msg">${escapeHtml(msg)}</span><button type="button" class="toast-undo-btn">${escapeHtml(undoLabel)}</button>`;
    const btn = el.querySelector(".toast-undo-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        clearTimeout(showToast._timer);
        el.classList.add("hidden");
        onUndo();
      });
    }
  } else {
    el.textContent = msg;
  }
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), undoLabel ? 3600 : 2600);
}

function renderBackupStatus() {
  const status = getBackupStatus(userData);
  const statusEl = document.getElementById("backup-status-text");
  if (statusEl) statusEl.textContent = status.label;
  const bannerEl = document.getElementById("backup-reminder-banner");
  if (bannerEl) bannerEl.classList.toggle("hidden", !status.needsReminder);
  const dotEl = document.getElementById("settings-dot");
  if (dotEl) dotEl.classList.toggle("hidden", !status.needsReminder);
  const profileEl = document.getElementById("profile-name-input");
  if (profileEl && document.activeElement !== profileEl) {
    profileEl.value = userData && userData.profileName ? userData.profileName : "";
  }
}

function exportJson() {
  userData.lastBackupAt = new Date().toISOString();
  saveUserData();
  renderBackupStatus();
  const blob = new Blob([JSON.stringify(userData, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = buildBackupFilename(userData, "json");
  a.click();
  URL.revokeObjectURL(url);
  showToast("バックアップJSONを保存しました");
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
  showToast("所持ルアーCSVを出力しました");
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
          tripLogs: Array.isArray(parsed.tripLogs) ? parsed.tripLogs : [],
          boxes: Array.isArray(parsed.boxes) ? parsed.boxes : [],
          tackleItems: Array.isArray(parsed.tackleItems) ? parsed.tackleItems : [],
          profileName: typeof parsed.profileName === "string" ? parsed.profileName : "",
          lastBackupAt: typeof parsed.lastBackupAt === "string" ? parsed.lastBackupAt : "",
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
  if (!confirm("あなたの所持数・ボックス・小物・釣行・履歴をすべて空（所持0個）にリセットしますか？")) return;
  localStorage.removeItem(USER_STORAGE_KEY);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  userData = createDefaultUserData();
  saveUserData();
  activeBoxId = userData.boxes[0].id;
  selectedCatchLureId = "";
  renderAll();
  switchTab("list");
  showToast("個人データを空にリセットしました");
}


let currentWeatherData = null;

function renderColorSelectOptions() {
  const optsHtml =
    `<option value="">指定なし</option>` +
    COLOR_OPTIONS.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  ["catch-color", "catch-edit-color"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.options && el.options.length > 1) return;
    const prev = el.value;
    el.innerHTML = optsHtml;
    if (prev) el.value = prev;
  });
}

function renderWeatherWidget() {
  if (!currentWeatherData) {
    currentWeatherData = loadCachedWeather();
  }
  const mainEl = document.getElementById("weather-widget-main");
  const updatedEl = document.getElementById("weather-updated-text");
  const applyBtn = document.getElementById("btn-apply-weather");
  if (!mainEl || !updatedEl || !applyBtn) return;

  if (!currentWeatherData) {
    updatedEl.textContent = "未取得";
    applyBtn.disabled = true;
    return;
  }

  const w = currentWeatherData;
  const tempHtml = w.tempC !== null ? `<span class="weather-metric"><span class="weather-metric-val">${escapeHtml(w.tempC.toFixed(1))}</span><span class="weather-metric-sub">℃</span></span>` : "";
  const windHtml = w.windText ? `<span class="weather-metric"><span class="weather-metric-val">💨 ${escapeHtml(w.windText)}</span><span class="weather-metric-sub">/s</span></span>` : "";
  mainEl.innerHTML = `
    <span class="weather-metric"><span class="weather-metric-val">${escapeHtml(w.icon)} ${escapeHtml(w.label)}</span></span>
    ${tempHtml}
    ${windHtml}
  `;

  if (w.fetchedAt) {
    const dt = new Date(w.fetchedAt);
    if (!Number.isNaN(dt.getTime())) {
      const hh = String(dt.getHours()).padStart(2, "0");
      const mm = String(dt.getMinutes()).padStart(2, "0");
      updatedEl.textContent = `${dt.getMonth() + 1}/${dt.getDate()} ${hh}:${mm} 更新`;
    }
  }
  applyBtn.disabled = false;
}

function refreshWeatherByGeo() {
  const btn = document.getElementById("btn-refresh-weather");
  const updatedEl = document.getElementById("weather-updated-text");
  if (!navigator.geolocation) {
    showToast("この端末では位置情報を取得できません");
    return;
  }
  if (btn) btn.disabled = true;
  if (updatedEl) updatedEl.textContent = "取得中...";

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      try {
        const data = await fetchCurrentWeather(pos.coords.latitude, pos.coords.longitude, 4000);
        currentWeatherData = data;
        renderWeatherWidget();
        showToast(`天気・風を更新しました（${data.windText}/s）`);
      } catch (err) {
        if (updatedEl) updatedEl.textContent = "取得失敗（オフライン等）";
        showToast("天気の取得に失敗しました（電波状況を確認してください）");
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    () => {
      if (btn) btn.disabled = false;
      renderWeatherWidget();
      showToast("位置情報の許可が取得できませんでした");
    },
    { enableHighAccuracy: false, timeout: 5000, maximumAge: 300000 }
  );
}

function applyWeatherToTripForm() {
  if (!currentWeatherData) return;
  const w = currentWeatherData;
  const weatherInput = document.getElementById("trip-weather");
  if (weatherInput && w.tripWeather) {
    weatherInput.value = w.tripWeather;
    document.querySelectorAll(".weather-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.weather === w.tripWeather);
    });
  }
  const windInput = document.getElementById("trip-wind");
  if (windInput && w.windText) {
    windInput.value = w.windText;
  }
  showToast("天気と風を釣行フォームに反映しました");
}


let currentTideData = null;
const tideOfficialRequested = new Set();
let selectedTideDate = new Date();
let calendarCursorYear = selectedTideDate.getFullYear();
let calendarCursorMonth = selectedTideDate.getMonth();

function isSameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function buildChronologicalTideEvents(data) {
  const events = [];
  for (const h of data.highs || []) {
    events.push({ kind: "high", label: "満潮", time: h.time, min: h.min, height: `${h.height}cm` });
  }
  for (const l of data.lows || []) {
    events.push({ kind: "low", label: "干潮", time: l.time, min: l.min, height: `${l.height}cm` });
  }
  for (const s of data.slacks || []) {
    events.push({ kind: "slack", label: `${s.kind}目安`, time: s.time, min: s.min, height: "" });
  }
  events.sort((a, b) => a.min - b.min);
  return events;
}

function renderTideWidget() {
  const dateEl = document.getElementById("tide-selected-date");
  const badgeEl = document.getElementById("today-tide-badge");
  const ageEl = document.getElementById("today-moon-age");
  const selEl = document.getElementById("tide-station-select");
  const nextEl = document.getElementById("tide-next-event");
  const wrapEl = document.getElementById("tide-graph-wrap");
  const tlSummary = document.getElementById("tide-timeline-summary");
  const tlList = document.getElementById("tide-timeline-list");
  const noteEl = document.getElementById("tide-note-text");
  const linkEl = document.getElementById("tide-official-link");
  if (!badgeEl || !wrapEl) return;

  let stationId = "oarai";
  try {
    const saved = localStorage.getItem(TIDE_STATION_STORAGE_KEY);
    if (["oarai", "hinumagawa", "hinuma", "tokyo"].includes(saved)) stationId = saved;
  } catch {}
  if (selEl) selEl.value = stationId;

  const now = new Date();
  const isToday = isSameDay(selectedTideDate, now);
  const data = buildDailyTideSeries(stationId, selectedTideDate);
  currentTideData = data;

  const reqKey = `${selectedTideDate.getFullYear()}_${data.station.code}`;
  if (!tideOfficialRequested.has(reqKey)) {
    tideOfficialRequested.add(reqKey);
    loadOfficialJmaTideYear(selectedTideDate.getFullYear(), data.station.code).then((loaded) => {
      if (loaded) renderTideWidget();
    });
  }

  if (dateEl) {
    const wd = ["日", "月", "火", "水", "木", "金", "土"][selectedTideDate.getDay()];
    dateEl.textContent = isToday
      ? `今日（${selectedTideDate.getMonth() + 1}/${selectedTideDate.getDate()} ${wd}）`
      : `${selectedTideDate.getMonth() + 1}/${selectedTideDate.getDate()}（${wd}）`;
  }

  badgeEl.textContent = data.tideName;
  badgeEl.className = "tide-name-badge";
  if (data.tideName === "大潮") badgeEl.classList.add("spring");
  else if (data.tideName === "小潮" || data.tideName === "長潮") badgeEl.classList.add("neap");
  if (ageEl) ageEl.textContent = `月齢 ${data.moonAge.toFixed(1)}`;

  wrapEl.innerHTML = renderTideSvg(data, now, isToday);

  const events = buildChronologicalTideEvents(data);

  // 次の節目1行サマリー（案A）
  if (nextEl) {
    if (events.length === 0) {
      nextEl.textContent = "本日の満干データなし";
    } else if (isToday) {
      const nowMin = now.getHours() * 60 + now.getMinutes();
      const next = events.find((e) => e.min >= nowMin) || events[0];
      const prefix = next.min >= nowMin ? "次は" : "次の節目（翌日以降）";
      nextEl.innerHTML = `<span class="tide-tl-dot ${escapeHtml(next.kind)}"></span><span>${prefix} ${escapeHtml(next.label)} ${escapeHtml(next.time)}${next.height ? `（${escapeHtml(next.height)}）` : ""}</span>`;
    } else {
      const first = events[0];
      nextEl.innerHTML = `<span class="tide-tl-dot ${escapeHtml(first.kind)}"></span><span>最初の節目 ${escapeHtml(first.label)} ${escapeHtml(first.time)}${first.height ? `（${escapeHtml(first.height)}）` : ""}</span>`;
    }
  }

  // 時系列リスト（案C・折りたたみ）
  if (tlSummary) {
    tlSummary.textContent = `時刻一覧を見る（${events.length}件・時系列）`;
  }
  if (tlList) {
    tlList.innerHTML = events
      .map(
        (e) => `
        <div class="tide-tl-row">
          <span class="tide-tl-dot ${escapeHtml(e.kind)}"></span>
          <span class="tide-tl-time">${escapeHtml(e.time)}</span>
          <span class="tide-tl-label">${escapeHtml(e.label)}</span>
          <span class="tide-tl-height">${escapeHtml(e.height)}</span>
        </div>`
      )
      .join("");
  }

  if (noteEl) {
    const srcLabel = data.source === "jma_official" ? "気象庁公式txt使用中" : "4分潮調和定数目安";
    noteEl.textContent = data.station.slackMode
      ? `※ ${srcLabel}＋大洗からの遅れ・干満差・潮止まり補正（平水時）`
      : `※ ${srcLabel}（通信不要）`;
  }
  if (linkEl) {
    if (stationId === "tokyo") {
      linkEl.href = "https://www.data.jma.go.jp/kaiyou/db/tide/suisan/suisan.php?stn=TK";
      linkEl.textContent = "気象庁公式（東京） ↗";
    } else {
      linkEl.href = "https://www.data.jma.go.jp/kaiyou/db/tide/suisan/suisan.php?stn=D3";
      linkEl.textContent = "気象庁公式（大洗） ↗";
    }
  }
}

function shiftCalendarMonth(delta) {
  const dt = new Date(calendarCursorYear, calendarCursorMonth + delta, 1);
  calendarCursorYear = dt.getFullYear();
  calendarCursorMonth = dt.getMonth();
  renderTideCalendar();
}

function selectCalendarToday() {
  const now = new Date();
  selectedTideDate = now;
  calendarCursorYear = now.getFullYear();
  calendarCursorMonth = now.getMonth();
  renderTideWidget();
  renderTideCalendar();
}

function renderTideCalendar() {
  const titleEl = document.getElementById("tide-cal-title");
  const gridEl = document.getElementById("tide-cal-grid");
  if (!titleEl || !gridEl) return;

  const cal = buildMonthTideCalendar(calendarCursorYear, calendarCursorMonth);
  titleEl.textContent = `${cal.year}年${cal.month + 1}月`;

  const today = new Date();
  const cells = [];
  for (let i = 0; i < cal.firstWeekday; i++) {
    cells.push(`<div class="tide-cal-cell empty" aria-hidden="true"></div>`);
  }
  for (const d of cal.days) {
    const cellDate = new Date(d.year, d.month, d.day);
    const isToday = isSameDay(cellDate, today);
    const isSelected = isSameDay(cellDate, selectedTideDate);
    const cls = ["tide-cal-cell"];
    if (d.tideName === "大潮") cls.push("spring");
    else if (d.tideName === "中潮") cls.push("medium");
    if (isToday) cls.push("today");
    if (isSelected) cls.push("selected");
    const shortTide = d.tideName.replace("潮", "");
    cells.push(`
      <button type="button" class="${cls.join(" ")}" data-cal-day="${d.day}">
        <span class="cal-day-num">${d.day}</span>
        <span class="cal-day-tide">${escapeHtml(shortTide)}</span>
      </button>
    `);
  }
  gridEl.innerHTML = cells.join("");

  gridEl.querySelectorAll("[data-cal-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const day = parseInt(btn.dataset.calDay, 10);
      selectedTideDate = new Date(calendarCursorYear, calendarCursorMonth, day);
      renderTideWidget();
      renderTideCalendar();
    });
  });
}

function applyTideToTripForm() {
  if (!currentTideData) return;
  const tideSel = document.getElementById("trip-tide");
  if (tideSel && currentTideData.tideName) {
    tideSel.value = currentTideData.tideName;
  }
  showToast(`潮回り（${currentTideData.tideName}）を釣行フォームに反映しました`);
}

initApp();
