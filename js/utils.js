export function isValidNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getRoundedDateTimeLocalStr() {
  const d = new Date();
  d.setMinutes(Math.floor(d.getMinutes() / 15) * 15, 0, 0);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

export function splitMakers(makerStr) {
  if (!makerStr) return [];
  return String(makerStr)
    .split(/\s*[×x＆&／/]\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function formatSize(lure) {
  if (isValidNumber(lure.sizeMm)) return `${lure.sizeMm}mm`;
  return lure.sizeRaw || "個別確認";
}

export function formatWeight(lure) {
  if (isValidNumber(lure.weightG)) return `${lure.weightG}g`;
  return lure.weightRaw || "個別確認";
}

export function formatSizeWeight(lure) {
  return `${formatSize(lure)} / ${formatWeight(lure)}`;
}

export function getTypeShort(typeStr) {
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

export function weatherIcon(w) {
  if (w === "曇") return "☁️ 曇";
  if (w === "雨") return "☔ 雨";
  if (w === "風強") return "🌬️ 風強";
  return "☀️ 晴";
}

export function csvCell(val) {
  const s = String(val ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

export function extractHashSizes(specStr) {
  const s = String(specStr || "");
  if (!s || s === "個別確認" || s === "未公表") return [];
  const matches = [];
  const regex = /#\s*([0-9]+(?:\/0)?)/g;
  let m;
  while ((m = regex.exec(s)) !== null) {
    const norm = `#${m[1]}`;
    if (!matches.includes(norm)) matches.push(norm);
  }
  return matches;
}

export function parseMaxDepthCm(rangeStr) {
  const s = String(rangeStr || "")
    .replace(/^推定[:：]\s*/, "")
    .replace(/,/g, "")
    .trim();
  if (!s || s === "個別確認" || s === "未公表" || s.includes("任意レンジ")) return null;
  if (s.includes("ボトム") || s.includes("オールレンジ")) return 999;
  if (s.includes("トップ") || s.includes("水面直下") || s === "水面" || s === "0cm") return 0;

  let maxCm = -1;
  const cmRegex = /([0-9]+(?:\.[0-9]+)?)\s*cm/gi;
  let m;
  while ((m = cmRegex.exec(s)) !== null) {
    const val = parseFloat(m[1]);
    if (Number.isFinite(val)) maxCm = Math.max(maxCm, val);
  }
  const mRegex = /([0-9]+(?:\.[0-9]+)?)\s*m(?!m)/gi;
  while ((m = mRegex.exec(s)) !== null) {
    const val = parseFloat(m[1]) * 100;
    if (Number.isFinite(val)) maxCm = Math.max(maxCm, val);
  }
  return maxCm >= 0 ? maxCm : null;
}

export function classifyRange(rangeStr) {
  const s = String(rangeStr || "").trim();
  if (!s || s === "未公表" || s === "個別確認") return null;
  if (s.includes("任意レンジ") || s.includes("オールレンジ")) return "シンキング（任意レンジ）";
  const maxCm = parseMaxDepthCm(s);
  if (maxCm === null) {
    if (s.includes("水面") || s.includes("トップ")) return "水面・表層 (〜50cm)";
    return null;
  }
  if (maxCm > 150) return "ディープ (150cm〜)";
  if (maxCm > 80) return "ミドル (〜150cm)";
  if (maxCm > 50) return "シャロー (〜80cm)";
  return "水面・表層 (〜50cm)";
}

export function parseTackleSizeRank(sizeStr, category) {
  const s = String(sizeStr || "").trim();
  if (!s) return 9999;
  if (category === "hook") {
    const aught = s.match(/^([0-9]+)\/0$/);
    if (aught) return -Number(aught[1]); // 2/0 -> -2, 1/0 -> -1
    const hash = s.match(/^#?\s*([0-9]+)$/);
    if (hash) return Number(hash[1]); // #2 -> 2, #10 -> 10
  }
  if (category === "snap" || category === "ring") {
    if (s === "#00" || s === "00") return -2;
    if (s === "#0" || s === "0") return 0;
    const hash = s.match(/^#?\s*([0-9]+(?:\.[0-9]+)?)$/);
    if (hash) return Number(hash[1]);
  }
  if (category === "line") {
    const pe = s.match(/([0-9]+(?:\.[0-9]+)?)\s*号/);
    if (pe) return Number(pe[1]);
    const lb = s.match(/([0-9]+(?:\.[0-9]+)?)\s*lb/i);
    if (lb) return 100 + Number(lb[1]);
  }
  return 9999;
}

export function sanitizeProfileSlug(name) {
  const clean = String(name || "")
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean.slice(0, 24);
}
