import { TIDE_OPTIONS } from "./constants.js";

export function computeTripSessionStats(tripLogs = [], catchLogs = []) {
  const trips = Array.isArray(tripLogs) ? tripLogs : [];
  const catches = Array.isArray(catchLogs) ? catchLogs : [];

  const linkedMap = new Map();
  for (const c of catches) {
    if (!c || !c.tripId) continue;
    linkedMap.set(c.tripId, (linkedMap.get(c.tripId) || 0) + 1);
  }

  let totalTrips = trips.length;
  let hitTrips = 0;
  let skunkTrips = 0;
  let totalCatches = 0;

  const tideStats = {};
  for (const t of TIDE_OPTIONS) {
    tideStats[t] = { trips: 0, hits: 0, catches: 0 };
  }

  for (const trip of trips) {
    const count = Math.max(0, Number(trip.catchCount) || 0);
    const linkedCount = linkedMap.get(trip.id) || 0;
    const isHit = count > 0 || linkedCount > 0;
    const effectiveCatch = Math.max(count, linkedCount);

    if (isHit) hitTrips += 1;
    else skunkTrips += 1;
    totalCatches += effectiveCatch;

    const tide = TIDE_OPTIONS.includes(trip.tide) ? trip.tide : "不明";
    tideStats[tide].trips += 1;
    if (isHit) tideStats[tide].hits += 1;
    tideStats[tide].catches += effectiveCatch;
  }

  const hitRatePct = totalTrips > 0 ? Math.round((hitTrips / totalTrips) * 100) : 0;
  const activeTides = TIDE_OPTIONS.map((name) => ({
    name,
    ...tideStats[name],
    hitRatePct: tideStats[name].trips > 0 ? Math.round((tideStats[name].hits / tideStats[name].trips) * 100) : 0,
  })).filter((entry) => entry.trips > 0);

  return {
    totalTrips,
    hitTrips,
    skunkTrips,
    hitRatePct,
    totalCatches,
    activeTides,
  };
}
