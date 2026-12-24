// 気象庁「潮位表掲載地点一覧表（2026年）」主要4分潮（M2/S2/K1/O1）調和定数
// 出典: https://www.data.jma.go.jp/kaiyou/db/tide/suisan/station.php
// 涸沼・涸沼川の遅れ・干満差・潮止まり補正値:
// 国土交通省 水文水質データベース（湊大橋・涸沼橋・下石崎）と大洗推算潮位の2026年10月比較値に基づく目安
export const TIDE_STATIONS = [
  {
    id: "oarai",
    baseId: "oarai",
    code: "D3",
    name: "茨城・大洗",
    z0: 87.0,
    delayHighMin: 0,
    delayLowMin: 0,
    ampScale: 1.0,
    slackMode: false,
    note: "気象庁2026年 4分潮調和定数による目安（D3.txt配置で公式値切替）",
    constituents: {
      M2: { amp: 30.16, kappa: 123.91 },
      S2: { amp: 14.47, kappa: 156.92 },
      K1: { amp: 22.89, kappa: 169.73 },
      O1: { amp: 17.66, kappa: 151.54 },
    },
  },
  {
    id: "hinumagawa",
    baseId: "oarai",
    code: "D3",
    name: "涸沼川（涸沼橋目安）",
    z0: 87.0,
    delayHighMin: 141,
    delayLowMin: 192,
    ampScale: 0.45,
    slackMode: true,
    slackAfterOaraiHighMin: 130, // 約2時間10分後（上げ止め目安）
    slackAfterOaraiLowMin: 190,  // 約3時間10分後（下げ止め目安）
    note: "大洗基準の遅れ＋減衰＋潮止まり目安（平水時参考・雨後は要実測確認）",
    constituents: {
      M2: { amp: 30.16, kappa: 123.91 },
      S2: { amp: 14.47, kappa: 156.92 },
      K1: { amp: 22.89, kappa: 169.73 },
      O1: { amp: 17.66, kappa: 151.54 },
    },
  },
  {
    id: "hinuma",
    baseId: "oarai",
    code: "D3",
    name: "涸沼（下石崎目安）",
    z0: 87.0,
    delayHighMin: 180,
    delayLowMin: 198,
    ampScale: 0.33,
    slackMode: true,
    slackAfterOaraiHighMin: 130, // 約2時間10分後（上げ止め目安）
    slackAfterOaraiLowMin: 190,  // 約3時間10分後（下げ止め目安）
    note: "大洗基準 約3時間〜3時間半遅れ・干満差約1/3（平水時参考）",
    constituents: {
      M2: { amp: 30.16, kappa: 123.91 },
      S2: { amp: 14.47, kappa: 156.92 },
      K1: { amp: 22.89, kappa: 169.73 },
      O1: { amp: 17.66, kappa: 151.54 },
    },
  },
  {
    id: "tokyo",
    baseId: "tokyo",
    code: "TK",
    name: "東京湾奥（東京）",
    z0: 120.0,
    delayHighMin: 0,
    delayLowMin: 0,
    ampScale: 1.0,
    slackMode: false,
    note: "気象庁2026年 4分潮調和定数による目安（TK.txt配置で公式値切替）",
    constituents: {
      M2: { amp: 47.73, kappa: 153.73 },
      S2: { amp: 23.64, kappa: 181.77 },
      K1: { amp: 25.07, kappa: 178.91 },
      O1: { amp: 19.57, kappa: 160.28 },
    },
  },
];

export const TIDE_STATION_STORAGE_KEY = "seabass_tide_station_v1";

const SYNODIC_MONTH = 29.530588853;
const REF_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
const J2000_UTC_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
const DEG = Math.PI / 180;

// 任意配置の気象庁公式テキストデータキャッシュ: { "2027_D3": Map("YYYY-MM-DD", { hourly, highs, lows }) }
const officialJmaCache = new Map();

function mod360(deg) {
  return ((deg % 360) + 360) % 360;
}

function fmtDateKey(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function fmtTimeMin(min) {
  const norm = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(norm / 60)).padStart(2, "0")}:${String(norm % 60).padStart(2, "0")}`;
}

export function getMoonAge(date = new Date()) {
  const days = (date.getTime() - REF_NEW_MOON_MS) / 86400000;
  return ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
}

export function getTideNameFromMoonAge(moonAge) {
  const a = Math.round(((moonAge % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH);
  if (a <= 1 || a >= 29 || (a >= 14 && a <= 16)) return "大潮";
  if ((a >= 2 && a <= 5) || (a >= 11 && a <= 13) || (a >= 17 && a <= 20) || (a >= 26 && a <= 28)) {
    return "中潮";
  }
  if ((a >= 6 && a <= 8) || (a >= 21 && a <= 23)) return "小潮";
  if (a === 9 || a === 24) return "長潮";
  return "若潮";
}

export function getStationById(stationId) {
  return TIDE_STATIONS.find((s) => s.id === stationId) || TIDE_STATIONS[0];
}

/**
 * 気象庁 suisan/txt/YYYY/STN.txt（固定長136文字）をパース
 */
export function parseJmaTideText(text) {
  const map = new Map();
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    if (line.length < 136) continue;
    const yy = parseInt(line.slice(72, 74).trim(), 10);
    const mm = parseInt(line.slice(74, 76).trim(), 10);
    const dd = parseInt(line.slice(76, 78).trim(), 10);
    if (!Number.isFinite(yy) || !Number.isFinite(mm) || !Number.isFinite(dd)) continue;
    const year = yy >= 70 ? 1900 + yy : 2000 + yy;

    const hourly = [];
    for (let h = 0; h < 24; h++) {
      const val = parseInt(line.slice(h * 3, h * 3 + 3).trim(), 10);
      hourly.push(Number.isFinite(val) ? val : 0);
    }

    const parseExt = (offset) => {
      const out = [];
      for (let i = 0; i < 4; i++) {
        const chunk = line.slice(offset + i * 7, offset + (i + 1) * 7);
        if (chunk === "9999999" || chunk.trim() === "") continue;
        const hh = parseInt(chunk.slice(0, 2).trim(), 10);
        const mi = parseInt(chunk.slice(2, 4).trim(), 10);
        const ht = parseInt(chunk.slice(4, 7).trim(), 10);
        if (!Number.isFinite(hh) || !Number.isFinite(mi) || !Number.isFinite(ht)) continue;
        if (hh >= 24 || mi >= 60) continue;
        const min = hh * 60 + mi;
        out.push({ time: fmtTimeMin(min), min, height: ht });
      }
      return out;
    };

    const key = fmtDateKey(year, mm - 1, dd);
    map.set(key, {
      hourly,
      highs: parseExt(80),
      lows: parseExt(108),
    });
  }
  return map;
}

/**
 * 任意配置の data/tide_YYYY_STN.txt を非同期読込（無ければ何もしない）
 */
export async function loadOfficialJmaTideYear(year, code) {
  const key = `${year}_${code}`;
  if (officialJmaCache.has(key)) return officialJmaCache.get(key) !== null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`./data/tide_${year}_${code}.txt`, { signal: controller.signal });
    if (!res.ok) {
      officialJmaCache.set(key, null);
      return false;
    }
    const text = await res.text();
    const map = parseJmaTideText(text);
    if (map.size > 0) {
      officialJmaCache.set(key, map);
      return true;
    }
    officialJmaCache.set(key, null);
    return false;
  } catch {
    officialJmaCache.set(key, null);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function getOfficialDay(year, month, day, code) {
  const map = officialJmaCache.get(`${year}_${code}`);
  if (!map) return null;
  return map.get(fmtDateKey(year, month, day)) || null;
}

function calcAstronomicalPhase(utcMs) {
  const d = (utcMs - J2000_UTC_MS) / 86400000;
  const T = d / 36525;

  const s = mod360(218.3164477 + 481267.88123421 * T);
  const h = mod360(280.46646 + 36000.76983 * T);
  const N = mod360(125.04452 - 1934.136261 * T);

  const dt = new Date(utcMs);
  const utcHours = dt.getUTCHours() + dt.getUTCMinutes() / 60 + dt.getUTCSeconds() / 3600;
  const jstHourDeg = mod360(utcHours * 15 + 135);

  const V_M2 = mod360(2 * jstHourDeg + 2 * h - 2 * s);
  const V_S2 = mod360(2 * jstHourDeg);
  const V_K1 = mod360(jstHourDeg + h + 90);
  const V_O1 = mod360(jstHourDeg + h - 2 * s - 90);

  const cosN = Math.cos(N * DEG);
  const sinN = Math.sin(N * DEG);

  return {
    M2: { f: 1.0 - 0.037 * cosN, vu: V_M2 - 2.1 * sinN },
    S2: { f: 1.0, vu: V_S2 },
    K1: { f: 1.006 + 0.115 * cosN, vu: V_K1 - 8.9 * sinN },
    O1: { f: 1.009 + 0.187 * cosN, vu: V_O1 + 10.8 * sinN },
  };
}

export function predictBaseHeightCm(station, dateObj) {
  const args = calcAstronomicalPhase(dateObj.getTime());
  let h = station.z0;
  for (const key of ["M2", "S2", "K1", "O1"]) {
    const c = station.constituents[key];
    const a = args[key];
    h += a.f * c.amp * Math.cos((a.vu - c.kappa) * DEG);
  }
  return h;
}

function getBaseSeriesAndExtrema(station, y, m, d) {
  const official = getOfficialDay(y, m, d, station.code);
  const stepMin = 10;

  if (official) {
    // 気象庁公式の毎時潮位を線形補間＋翌0時は最終値近傍で滑らかにつなぐ
    const nextDt = new Date(y, m, d + 1);
    const nextOff = getOfficialDay(nextDt.getFullYear(), nextDt.getMonth(), nextDt.getDate(), station.code);
    const endH = nextOff ? nextOff.hourly[0] : official.hourly[23];
    const series = [];
    for (let min = 0; min <= 1440; min += stepMin) {
      const hr = Math.floor(min / 60);
      const frac = (min % 60) / 60;
      const h0 = hr >= 24 ? endH : official.hourly[hr];
      const h1 = hr + 1 >= 24 ? endH : official.hourly[hr + 1];
      series.push({ min, height: h0 + (h1 - h0) * frac });
    }
    return {
      source: "jma_official",
      series,
      highs: official.highs,
      lows: official.lows,
    };
  }

  // フォールバック: 4分潮ローカル調和計算
  const points = [];
  for (let min = -stepMin; min <= 1440 + stepMin; min += stepMin) {
    const dt = new Date(Date.UTC(y, m, d, 0, min) - 9 * 3600000);
    points.push({ min, height: predictBaseHeightCm(station, dt) });
  }
  const series = points.slice(1, -1);
  const highs = [];
  const lows = [];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1].height;
    const curr = points[i].height;
    const next = points[i + 1].height;
    const min = points[i].min;
    if (min < 0 || min >= 1440) continue;
    const item = { time: fmtTimeMin(min), min, height: Math.round(curr) };
    if (curr > prev && curr >= next) highs.push(item);
    else if (curr < prev && curr <= next) lows.push(item);
  }
  return { source: "harmonic_4", series, highs, lows };
}

/**
 * 指定日（JST）の24時間タイドデータ（遅れ・減衰・潮止まり目安込み）を構築
 */
export function buildDailyTideSeries(stationId, baseDate = new Date()) {
  const station = getStationById(stationId);
  const y = baseDate.getFullYear();
  const m = baseDate.getMonth();
  const d = baseDate.getDate();

  const moonAge = getMoonAge(new Date(Date.UTC(y, m, d, 12, 0) - 9 * 3600000));
  const tideName = getTideNameFromMoonAge(moonAge);

  const avgDelay = Math.round((station.delayHighMin + station.delayLowMin) / 2);
  const baseToday = getBaseSeriesAndExtrema(station, y, m, d);

  if (avgDelay === 0 && station.ampScale === 1.0 && !station.slackMode) {
    return {
      station,
      source: baseToday.source,
      dateStr: `${y}/${m + 1}/${d}`,
      moonAge,
      tideName,
      series: baseToday.series,
      highs: baseToday.highs,
      lows: baseToday.lows,
      slacks: [],
    };
  }

  // 遅れ・減衰あり（涸沼・涸沼川）: 前日分と当日分のベース値を合成してシフト
  const prevDate = new Date(y, m, d - 1);
  const basePrev = getBaseSeriesAndExtrema(station, prevDate.getFullYear(), prevDate.getMonth(), prevDate.getDate());
  const sampleBase = (absMin) => {
    const src = absMin < 0 ? basePrev.series : baseToday.series;
    const localMin = Math.max(0, Math.min(1440, absMin < 0 ? absMin + 1440 : absMin));
    const idx = Math.round(localMin / 10);
    return src[Math.min(src.length - 1, Math.max(0, idx))].height;
  };

  const series = [];
  for (let min = 0; min <= 1440; min += 10) {
    const hBase = sampleBase(min - avgDelay);
    const scaled = station.z0 + (hBase - station.z0) * station.ampScale;
    series.push({ min, height: scaled });
  }

  const highs = [];
  const lows = [];
  for (const srcDay of [{ offset: -1440, data: basePrev }, { offset: 0, data: baseToday }]) {
    for (const e of srcDay.data.highs) {
      const mShifted = srcDay.offset + e.min + station.delayHighMin;
      if (mShifted >= 0 && mShifted < 1440) {
        highs.push({
          time: fmtTimeMin(mShifted),
          min: mShifted,
          height: Math.round(station.z0 + (e.height - station.z0) * station.ampScale),
        });
      }
    }
    for (const e of srcDay.data.lows) {
      const mShifted = srcDay.offset + e.min + station.delayLowMin;
      if (mShifted >= 0 && mShifted < 1440) {
        lows.push({
          time: fmtTimeMin(mShifted),
          min: mShifted,
          height: Math.round(station.z0 + (e.height - station.z0) * station.ampScale),
        });
      }
    }
  }
  highs.sort((a, b) => a.min - b.min);
  lows.sort((a, b) => a.min - b.min);

  const slacks = [];
  if (station.slackMode) {
    for (const srcDay of [{ offset: -1440, data: basePrev }, { offset: 0, data: baseToday }]) {
      for (const e of srcDay.data.highs) {
        const sm = srcDay.offset + e.min + station.slackAfterOaraiHighMin;
        if (sm >= 0 && sm < 1440) {
          slacks.push({ kind: "上げ止", time: fmtTimeMin(sm), min: sm });
        }
      }
      for (const e of srcDay.data.lows) {
        const sm = srcDay.offset + e.min + station.slackAfterOaraiLowMin;
        if (sm >= 0 && sm < 1440) {
          slacks.push({ kind: "下げ止", time: fmtTimeMin(sm), min: sm });
        }
      }
    }
    slacks.sort((a, b) => a.min - b.min);
  }

  return {
    station,
    source: baseToday.source,
    dateStr: `${y}/${m + 1}/${d}`,
    moonAge,
    tideName,
    series,
    highs,
    lows,
    slacks,
  };
}

export function renderTideSvg(dailyData, nowDate = new Date(), showNowLine = true) {
  const { series, highs, lows, slacks = [], station } = dailyData;
  const w = 320;
  const h = 114;
  const padL = 8;
  const padR = 8;
  const padT = 18;
  const padB = 20;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of series) {
    if (p.height < minY) minY = p.height;
    if (p.height > maxY) maxY = p.height;
  }
  const margin = Math.max(10, (maxY - minY) * 0.18);
  minY -= margin;
  maxY += margin;
  const spanY = Math.max(1, maxY - minY);

  const toX = (min) => padL + (min / 1440) * innerW;
  const toY = (val) => padT + innerH - ((val - minY) / spanY) * innerH;

  const linePts = series.map((p) => `${toX(p.min).toFixed(1)},${toY(p.height).toFixed(1)}`).join(" ");
  const areaPts = `${toX(0).toFixed(1)},${(padT + innerH).toFixed(1)} ${linePts} ${toX(1440).toFixed(1)},${(padT + innerH).toFixed(1)}`;

  const z0Y = toY(station.z0);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowX = toX(nowMin);
  const nowPt = series[Math.min(series.length - 1, Math.round(nowMin / 10))];
  const nowY = toY(nowPt ? nowPt.height : station.z0);

  const gridHours = [0, 6, 12, 18, 24];
  const gridHtml = gridHours
    .map((hr) => {
      const x = toX(hr * 60).toFixed(1);
      return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + innerH}" stroke="rgba(148,163,184,0.18)" stroke-width="1" />
        <text x="${x}" y="${h - 4}" text-anchor="${hr === 0 ? "start" : hr === 24 ? "end" : "middle"}" fill="#94a3b8" font-size="9.5">${hr}</text>`;
    })
    .join("");

  const slackHtml = slacks
    .map((s) => {
      const x = toX(s.min).toFixed(1);
      return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + innerH}" stroke="#34d399" stroke-opacity="0.55" stroke-width="1.2" stroke-dasharray="2,2" />`;
    })
    .join("");

  const extMarks = [
    ...highs.map((e) => ({ ...e, color: "#38bdf8", dy: -5 })),
    ...lows.map((e) => ({ ...e, color: "#fbbf24", dy: 11 })),
  ]
    .map((e) => {
      const x = toX(e.min);
      const y = toY(e.height);
      const anchor = e.min < 120 ? "start" : e.min > 1320 ? "end" : "middle";
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="${e.color}" />
        <text x="${x.toFixed(1)}" y="${Math.max(10, Math.min(padT + innerH - 2, y + e.dy)).toFixed(1)}" text-anchor="${anchor}" fill="${e.color}" font-size="9" font-weight="700">${e.time}</text>`;
    })
    .join("");

  return `<svg class="tide-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${station.name} 24時間タイドグラフ">
    ${gridHtml}
    ${slackHtml}
    <line x1="${padL}" y1="${z0Y.toFixed(1)}" x2="${w - padR}" y2="${z0Y.toFixed(1)}" stroke="rgba(148,163,184,0.3)" stroke-dasharray="3,3" stroke-width="1" />
    <polygon points="${areaPts}" fill="rgba(56,189,248,0.16)" />
    <polyline points="${linePts}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    ${extMarks}
    ${showNowLine ? `<line x1="${nowX.toFixed(1)}" y1="${padT}" x2="${nowX.toFixed(1)}" y2="${padT + innerH}" stroke="#f8fafc" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="2,2" /><circle cx="${nowX.toFixed(1)}" cy="${nowY.toFixed(1)}" r="3.5" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2" />` : ""}
  </svg>`;
}

/**
 * 指定年月の各日の潮回り情報を生成（大潮ハイライトカレンダー用）
 */
export function buildMonthTideCalendar(year, monthIndex) {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const firstWeekday = new Date(year, monthIndex, 1).getDay(); // 0=日
  const days = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const noonUtc = new Date(Date.UTC(year, monthIndex, d, 12, 0) - 9 * 3600000);
    const moonAge = getMoonAge(noonUtc);
    const tideName = getTideNameFromMoonAge(moonAge);
    days.push({
      year,
      month: monthIndex,
      day: d,
      moonAge,
      tideName,
      isSpring: tideName === "大潮",
    });
  }
  return { year, month: monthIndex, firstWeekday, daysInMonth, days };
}
