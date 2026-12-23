export const WEATHER_CACHE_KEY = "seabass_weather_cache_v1";

const DIRS_8 = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"];

export function degToJapaneseDir(deg) {
  if (typeof deg !== "number" || !Number.isFinite(deg)) return "";
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 45) % 8;
  return DIRS_8[idx];
}

export function wmoToWeatherInfo(code, windSpeedMs = 0) {
  const c = Number(code);
  let icon = "☀️";
  let label = "晴";
  let tripWeather = "晴";

  if (c === 0 || c === 1) {
    icon = "☀️";
    label = c === 0 ? "快晴" : "晴れ";
    tripWeather = "晴";
  } else if (c === 2) {
    icon = "🌤️";
    label = "薄曇り";
    tripWeather = "晴";
  } else if (c === 3 || c === 45 || c === 48) {
    icon = "☁️";
    label = c === 3 ? "曇り" : "霧";
    tripWeather = "曇";
  } else if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || (c >= 95 && c <= 99)) {
    icon = "☔";
    label = c >= 95 ? "雷雨" : "雨";
    tripWeather = "雨";
  } else if ((c >= 71 && c <= 77) || c === 85 || c === 86) {
    icon = "🌨️";
    label = "雪";
    tripWeather = "雨";
  }

  if (Number.isFinite(windSpeedMs) && windSpeedMs >= 7) {
    tripWeather = "風強";
  }
  return { icon, label, tripWeather };
}

export function formatWindText(dirLabel, windSpeedMs) {
  if (!Number.isFinite(windSpeedMs)) return dirLabel || "";
  const sp = `${windSpeedMs.toFixed(1)}m`;
  return dirLabel ? `${dirLabel} ${sp}` : sp;
}

export function loadCachedWeather() {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCachedWeather(data) {
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export async function fetchCurrentWeather(lat, lon, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}` +
      `&longitude=${encodeURIComponent(lon)}` +
      `&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m` +
      `&wind_speed_unit=ms&timezone=Asia%2FTokyo`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const cur = json && json.current;
    if (!cur) throw new Error("No current weather data");

    const windSpeedMs = Number(cur.wind_speed_10m);
    const windDirDeg = Number(cur.wind_direction_10m);
    const tempC = Number(cur.temperature_2m);
    const windDir = degToJapaneseDir(windDirDeg);
    const info = wmoToWeatherInfo(cur.weather_code, windSpeedMs);

    const payload = {
      lat: Number(lat),
      lon: Number(lon),
      tempC: Number.isFinite(tempC) ? tempC : null,
      windSpeedMs: Number.isFinite(windSpeedMs) ? windSpeedMs : null,
      windDirDeg: Number.isFinite(windDirDeg) ? windDirDeg : null,
      windDir,
      windText: formatWindText(windDir, windSpeedMs),
      weatherCode: Number(cur.weather_code),
      icon: info.icon,
      label: info.label,
      tripWeather: info.tripWeather,
      fetchedAt: new Date().toISOString(),
    };
    saveCachedWeather(payload);
    return payload;
  } finally {
    clearTimeout(timer);
  }
}
