// The one place where machine health is calculated. The dashboard only shows these results.

// 1. Fault detection: is the machine Healthy, Warning or Critical right now?
export function getStatus({ temperature, vibration }, { limits }) {
  if (temperature > limits.temperature.critical || vibration > limits.vibration.critical) return 'Critical';
  if (temperature > limits.temperature.warning || vibration > limits.vibration.warning) return 'Warning';
  return 'Healthy';
}

export function getIssues({ temperature, vibration }, { limits }) {
  const issues = [];
  if (temperature > limits.temperature.warning) issues.push(`High temperature (${temperature} °C)`);
  if (vibration > limits.vibration.warning) issues.push(`High vibration (${vibration} mm/s)`);
  return issues;
}

// Turns a sensor value into a 0-100 score using [value, score] points
function scoreOf(value, points) {
  if (value <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    if (value <= x2) return y1 + ((value - x1) / (x2 - x1)) * (y2 - y1);
  }
  return points.at(-1)[1];
}

// 2. Current health: 0-100, decided by the worse of temperature and vibration
export function getHealthScore({ temperature, vibration }, { limits, nominal }) {
  const t = limits.temperature;
  const v = limits.vibration;
  return Math.round(Math.min(
    scoreOf(temperature, [[nominal.temperature, 100], [t.warning, 60], [t.critical, 30], [t.critical + 10, 0]]),
    scoreOf(vibration, [[nominal.vibration, 100], [v.warning, 60], [v.critical, 30], [v.critical + 2, 0]]),
  ));
}

// Seconds until the value reaches the limit if the last readings keep rising (1 reading per second)
export function secondsToLimit(values, limit, minRise) {
  const last = values.slice(-6);
  if (last.length < 2) return null;
  const midX = (last.length - 1) / 2;
  const midY = last.reduce((a, b) => a + b, 0) / last.length;
  const top = last.reduce((s, v, i) => s + (i - midX) * (v - midY), 0);
  const bottom = last.reduce((s, _, i) => s + (i - midX) ** 2, 0);
  const rise = top / bottom;
  const now = values.at(-1);
  if (now >= limit || !(rise > minRise)) return null;
  return Math.ceil((limit - now) / rise);
}

// 3. Estimated time to the Critical limit: a straight-line guess, not a remaining-useful-life model
export function getPredictions(motor, { limits }) {
  if (motor.off) return [];
  return [['temperature', 0.4], ['vibration', 0.1]]
    .map(([metric, minRise]) => ({
      metric,
      limit: limits[metric].critical,
      seconds: secondsToLimit(motor.history.map((h) => h[metric]), limits[metric].critical, minRise),
    }))
    .filter((p) => p.seconds !== null);
}

// Is every sensor inside its healthy range? Used to verify a repair.
export function isRecovered(motor, { healthy }) {
  if (motor.off) return false; // a stopped motor has no vibration, so it proves nothing
  return Object.entries(healthy).every(([key, [low, high]]) => Number.isFinite(motor[key]) && motor[key] >= low && motor[key] <= high);
}