// Keeps sensor history: raw samples, 1-minute and 1-hour summaries, and the readings around each event
const SAMPLE_EVERY = 5; // seconds
const WINDOW = 120; // samples: 10 minutes

export function createHistory(store) {
  const recent = new Map(); // motorId -> last 10 minutes of samples
  const minute = new Map(); // motorId -> running totals for the current minute
  let following = []; // events that still collect the readings after them
  let ticks = 0;

  const add = (stats, key, value) => {
    stats[key] ||= { min: value, max: value, sum: 0 };
    stats[key].min = Math.min(stats[key].min, value);
    stats[key].max = Math.max(stats[key].max, value);
    stats[key].sum += value;
  };

  function flush(motorId) {
    const bucket = minute.get(motorId);
    if (!bucket) return;
    const hour = new Date(bucket.start);
    hour.setUTCMinutes(0, 0, 0);
    store.addSummary('minute', bucket);
    store.addSummary('hour', { ...bucket, start: hour.getTime() });
    minute.delete(motorId);
  }

  return {
    // called once a second
    tick(motors) {
      ticks += 1;
      if (ticks % SAMPLE_EVERY !== 0) return;
      const now = Date.now();
      const start = now - (now % 60_000);
      const samples = motors.map((m) => ({
        timestamp: now, motorId: m.id, motor: m.name, temperature: m.temperature, vibration: m.vibration,
        rpm: m.rpm, current: m.current, status: m.status, health: m.health, running: !m.off,
      }));
      store.saveReadings(samples);
      for (const s of samples) {
        recent.set(s.motorId, [...(recent.get(s.motorId) || []), s].slice(-WINDOW));
        if (minute.get(s.motorId) && minute.get(s.motorId).start !== start) flush(s.motorId);
        const bucket = minute.get(s.motorId) || { motorId: s.motorId, motor: s.motor, start, count: 0, runningCount: 0, stats: {} };
        bucket.count += 1;
        bucket.runningCount += s.running ? 1 : 0;
        for (const key of ['temperature', 'vibration', 'current', 'health']) add(bucket.stats, key, s[key]);
        minute.set(s.motorId, bucket);
      }
      following = following.filter((f) => {
        store.appendWindow(f.eventId, samples.find((s) => s.motorId === f.motorId));
        f.left -= 1;
        return f.left > 0;
      });
    },

    // keep the 10 minutes before and after a new fault
    onEvent(event) {
      store.saveWindow({ eventId: event.eventId, motorId: event.motorId, at: event.at, samples: recent.get(event.motorId) || [] });
      following.push({ eventId: event.eventId, motorId: event.motorId, left: WINDOW });
    },
  };
}

// Straight-line change per day over a list of summaries. Null unless they cover at least one day:
// a few minutes of data cannot say anything about days.
export function changePerDay(points, key) {
  if (points.length < 10 || points.at(-1).start - points[0].start < 86_400_000) return null;
  const xs = points.map((p) => p.start / 86_400_000);
  const ys = points.map((p) => p[key].avg);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const bottom = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  if (!bottom) return null;
  return +(xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / bottom).toFixed(3);
}

export function toTrend(summaries) {
  const points = summaries.map(({ start, count, runningCount, stats }) => ({
    start,
    runningShare: +(runningCount / count).toFixed(2),
    ...Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, { min: v.min, max: v.max, avg: +(v.sum / count).toFixed(2) }])),
  }));
  return {
    points,
    changePerDay: Object.fromEntries(['temperature', 'vibration', 'health'].map((k) => [k, changePerDay(points, k)])),
    note: 'Linear trend of past readings. It is not a remaining-useful-life estimate.',
  };
}