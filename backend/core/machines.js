// Settings for every machine. With MongoDB these are only the first values:
// they are copied into the `machine_configs` collection, and the database copy is used after that.
const base = {
  // above these values the status becomes Warning or Critical
  limits: { temperature: { warning: 75, critical: 90 }, vibration: { warning: 4, critical: 6 } },
  // normal values, used for the health score
  nominal: { temperature: 55, vibration: 2 },
  // a repair counts only when every reading stays inside these ranges
  healthy: { temperature: [30, 70], vibration: [0, 3.5], current: [4.5, 6.0], rpm: [1450, 1550] },
  debounceSeconds: 3, // a problem must last this long before a work order is opened
  verifySeconds: 30, // readings must stay healthy this long
  verifyTimeoutSeconds: 120, // after this the repair counts as failed
};

export const DEFAULT_MACHINES = ['Pump', 'Conveyor', 'Compressor', 'Fan'].map((name, i) => ({ id: i + 1, name, ...structuredClone(base) }));

export const TECHNICIANS = [{ id: 'tech-1', name: 'Technician 1' }, { id: 'tech-2', name: 'Technician 2' }];

export const MODES = ['robot', 'technician'];
export const SEVERITIES = ['Warning', 'Critical'];

const days = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

export function readSettings(env = process.env) {
  return {
    mode: MODES.includes(env.MAINTENANCE_MODE) ? env.MAINTENANCE_MODE : 'robot',
    // the robot sets off by itself once a problem is at least this serious
    robotDispatchAt: SEVERITIES.includes(env.ROBOT_DISPATCH_AT) ? env.ROBOT_DISPATCH_AT : 'Critical',
    robotMaxAttempts: days(env.ROBOT_MAX_ATTEMPTS, 3),
    retention: {
      rawDays: days(env.RAW_RETENTION_DAYS, 7),
      minuteDays: days(env.MINUTE_RETENTION_DAYS, 90),
      hourDays: days(env.HOUR_RETENTION_DAYS, 1825),
    },
  };
}

// Returns a list of mistakes; an empty list means the settings can be used
export function checkMachine(c) {
  const errors = [];
  const number = (v) => Number.isFinite(v);
  for (const key of ['temperature', 'vibration']) {
    const limit = c?.limits?.[key];
    if (!number(limit?.warning) || !number(limit?.critical) || limit.warning >= limit.critical) errors.push(`${key}: warning must be below critical`);
    if (!number(c?.nominal?.[key]) || c.nominal[key] >= limit?.warning) errors.push(`${key}: nominal must be below warning`);
    if (!(c?.healthy?.[key]?.[1] < limit?.warning)) errors.push(`${key}: healthy maximum must be below warning`);
  }
  for (const key of ['temperature', 'vibration', 'current', 'rpm']) {
    const range = c?.healthy?.[key];
    if (!Array.isArray(range) || !number(range[0]) || !number(range[1]) || range[0] >= range[1]) errors.push(`${key}: healthy range is not valid`);
  }
  if (!(c?.debounceSeconds >= 1)) errors.push('debounceSeconds must be at least 1');
  if (!(c?.verifySeconds >= 15)) errors.push('verifySeconds must be at least 15, or a failed repair can pass');
  if (!(c?.verifyTimeoutSeconds > c?.verifySeconds)) errors.push('verifyTimeoutSeconds must be longer than verifySeconds');
  return errors;
}