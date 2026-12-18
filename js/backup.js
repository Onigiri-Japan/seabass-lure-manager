import { BACKUP_REMIND_DAYS } from "./constants.js";
import { getTodayStr, sanitizeProfileSlug } from "./utils.js";

export function hasSubstantialUserData(userData) {
  if (!userData) return false;
  const ownedCount = Object.values(userData.ownedLures || {}).filter(
    (entry) => entry && (Number(entry.stock) > 0 || entry.personalMemo)
  ).length;
  return (
    ownedCount > 0 ||
    (userData.customLures || []).length > 0 ||
    (userData.tripLogs || []).length > 0 ||
    (userData.catchLogs || []).length > 0 ||
    (userData.tackleItems || []).length > 0
  );
}

export function getBackupStatus(userData, nowDate = new Date()) {
  const lastBackupAt = userData && userData.lastBackupAt ? String(userData.lastBackupAt) : "";
  const hasData = hasSubstantialUserData(userData);

  if (!lastBackupAt) {
    return {
      needsReminder: hasData,
      daysAgo: null,
      lastBackupDateStr: "",
      label: hasData
        ? "未バックアップ（データ保護のため定期保存をおすすめします）"
        : "未バックアップ（まだデータはありません）",
    };
  }

  const parsed = new Date(lastBackupAt);
  if (Number.isNaN(parsed.getTime())) {
    return {
      needsReminder: hasData,
      daysAgo: null,
      lastBackupDateStr: "",
      label: "未バックアップ",
    };
  }

  const diffMs = Math.max(0, nowDate.getTime() - parsed.getTime());
  const daysAgo = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  const dateStr = `${y}-${m}-${d}`;
  const needsReminder = hasData && daysAgo >= BACKUP_REMIND_DAYS;

  return {
    needsReminder,
    daysAgo,
    lastBackupDateStr: dateStr,
    label:
      daysAgo === 0
        ? `最終バックアップ：${dateStr}（今日）`
        : `最終バックアップ：${dateStr}（${daysAgo}日前）`,
  };
}

export function buildBackupFilename(userData, ext = "json") {
  const slug = sanitizeProfileSlug(userData && userData.profileName);
  const today = getTodayStr();
  return slug ? `seabass-my-data-${slug}-${today}.${ext}` : `seabass-my-data-${today}.${ext}`;
}
