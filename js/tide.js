// 気象庁「潮位表掲載地点一覧表（2026年）」主要4分潮（M2/S2/K1/O1）調和定数
// 出典: https://www.data.jma.go.jp/kaiyou/db/tide/suisan/station.php
export const TIDE_STATIONS = [
  {
    id: "oarai",
    code: "D3",
    name: "茨城・大洗",
    z0: 87.0,
    constituents: {
      M2: { amp: 30.16, kappa: 123.91 },
      S2: { amp: 14.47, kappa: 156.92 },
      K1: { amp: 22.89, kappa: 169.73 },
      O1: { amp: 17.66, kappa: 151.54 },
    },
  },
  {
    id: "tokyo",
    code: "TK",
    name: "東京湾奥（東京）",
    z0: 120.0,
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
// 基準新月（J2000付近 2000-01-06 18:14 UTC）
const REF_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
// 2000-01-01 00:00:00 UTC からの日数（J2000.0）
const J2000_UTC_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

const DEG = Math.PI / 180;
function mod360(deg) {
  return ((deg % 360) + 360) % 360;
}

export function getMoonAge(date = new Date()) {
  const days = (date.getTime() - REF_NEW_MOON_MS) / 86400000;
  return ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
}

/**
 * 月齢から日本の一般的な潮回り目安を返す
 */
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

export function getTodayTideInfo(date = new Date()) {
  const moonAge = getMoonAge(date);
  const tideName = getTideNameFromMoonAge(moonAge);
  return { moonAge, tideName };
}

/**
 * 日本標準時 (UTC+9) での調和解析天文引数を用いて潮位(cm)を推算
 * 参考: Meeus / Doodson の基本天文引数 (T = J2000.0 からのユリウス世紀)
 */
function calcAstronomicalPhase(utcMs) {
  const d = (utcMs - J2000_UTC_MS) / 86400000;
  const T = d / 36525;

  // 月の平均黄経 s, 太陽の平均黄経 h, 月の近地点 p, 月の昇交点 N
  const s = mod360(218.3164477 + 481267.88123421 * T);
  const h = mod360(280.46646 + 36000.76983 * T);
  const p = mod360(83.3532465 + 4069.0137287 * T);
  const N = mod360(125.04452 - 1934.136261 * T);

  // グリニッジ平均太陽時 (時角, deg)
  const dt = new Date(utcMs);
  const utcHours =
    dt.getUTCHours() + dt.getUTCMinutes() / 60 + dt.getUTCSeconds() / 3600;
  const tau0 = mod360(utcHours * 15);
  // 日本標準時(135°E)の地方遅角κを使うため、JST時角 = UTC時角 + 135°
  const jstHourDeg = mod360(tau0 + 135);

  // 分潮の天文引数 V(UTC+9, 135°E 基準)
  const V_M2 = mod360(2 * jstHourDeg + 2 * h - 2 * s);
  const V_S2 = mod360(2 * jstHourDeg);
  const V_K1 = mod360(jstHourDeg + h + 90);
  const V_O1 = mod360(jstHourDeg + h - 2 * s - 90);

  // 主要な節点補正係数 (f, u)
  const cosN = Math.cos(N * DEG);
  const sinN = Math.sin(N * DEG);
  const f_M2 = 1.0 - 0.037 * cosN;
  const u_M2 = -2.1 * sinN;
  const f_S2 = 1.0;
  const u_S2 = 0.0;
  const f_K1 = 1.006 + 0.115 * cosN;
  const u_K1 = -8.9 * sinN;
  const f_O1 = 1.009 + 0.187 * cosN;
  const u_O1 = 10.8 * sinN;

  // p is kept for completeness if extended later
  void p;

  return {
    M2: { f: f_M2, vu: V_M2 + u_M2 },
    S2: { f: f_S2, vu: V_S2 + u_S2 },
    K1: { f: f_K1, vu: V_K1 + u_K1 },
    O1: { f: f_O1, vu: V_O1 + u_O1 },
  };
}

export function getStationById(stationId) {
  return TIDE_STATIONS.find((s) => s.id === stationId) || TIDE_STATIONS[0];
}

export function predictTideHeightCm(station, dateObj) {
  const args = calcAstronomicalPhase(dateObj.getTime());
  let h = station.z0;
  for (const key of ["M2", "S2", "K1", "O1"]) {
    const c = station.constituents[key];
    const a = args[key];
    h += a.f * c.amp * Math.cos((a.vu - c.kappa) * DEG);
  }
  return h;
}

/**
 * 指定日（JSTローカル日付）の24時間タイドデータと満潮・干潮目安を算出
 */
export function buildDailyTideSeries(stationId, baseDate = new Date()) {
  const station = getStationById(stationId);
  const y = baseDate.getFullYear();
  const m = baseDate.getMonth();
  const d = baseDate.getDate();

  // 10分刻みで 0:00〜24:00 (145点) を算出（極値判定用に前後10分余分に計算）
  const stepMin = 10;
  const points = [];
  for (let min = -stepMin; min <= 1440 + stepMin; min += stepMin) {
    const dt = new Date(Date.UTC(y, m, d, 0, min) - 9 * 3600000);
    const height = predictTideHeightCm(station, dt);
    points.push({ min, height });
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
    const hh = String(Math.floor(min / 60)).padStart(2, "0");
    const mm = String(min % 60).padStart(2, "0");
    const item = { time: `${hh}:${mm}`, min, height: Math.round(curr) };
    if (curr > prev && curr >= next) highs.push(item);
    else if (curr < prev && curr <= next) lows.push(item);
  }

  const moonAge = getMoonAge(new Date(Date.UTC(y, m, d, 12, 0) - 9 * 3600000));
  const tideName = getTideNameFromMoonAge(moonAge);

  return {
    station,
    dateStr: `${y}/${m + 1}/${d}`,
    moonAge,
    tideName,
    series,
    highs,
    lows,
  };
}

export function renderTideSvg(dailyData, nowDate = new Date()) {
  const { series, highs, lows, station } = dailyData;
  const w = 320;
  const h = 110;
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
  const margin = Math.max(12, (maxY - minY) * 0.14);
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
    <line x1="${padL}" y1="${z0Y.toFixed(1)}" x2="${w - padR}" y2="${z0Y.toFixed(1)}" stroke="rgba(148,163,184,0.3)" stroke-dasharray="3,3" stroke-width="1" />
    <polygon points="${areaPts}" fill="rgba(56,189,248,0.16)" />
    <polyline points="${linePts}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    ${extMarks}
    <line x1="${nowX.toFixed(1)}" y1="${padT}" x2="${nowX.toFixed(1)}" y2="${padT + innerH}" stroke="#f8fafc" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="2,2" />
    <circle cx="${nowX.toFixed(1)}" cy="${nowY.toFixed(1)}" r="3.5" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2" />
  </svg>`;
}
