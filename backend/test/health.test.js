import test from 'node:test';
import assert from 'node:assert/strict';
import { getHealthScore, getPredictions, getStatus, isRecovered } from '../core/health.js';
import { DEFAULT_MACHINES, checkMachine, readSettings } from '../core/machines.js';

const pump = DEFAULT_MACHINES[0];
const good = { temperature: 55, vibration: 1.5, current: 5.2, rpm: 1500, off: false };

test('status uses the same limits as before (above, not equal)', () => {
  assert.equal(getStatus({ temperature: 75, vibration: 4 }, pump), 'Healthy');
  assert.equal(getStatus({ temperature: 75.1, vibration: 1 }, pump), 'Warning');
  assert.equal(getStatus({ temperature: 55, vibration: 6.1 }, pump), 'Critical');
});

test('health score gives the same numbers the dashboard calculated before', () => {
  for (const [temperature, score] of [[55, 100], [75, 60], [90, 30], [100, 0]]) assert.equal(getHealthScore({ temperature, vibration: 1 }, pump), score);
  for (const [vibration, score] of [[2, 100], [4, 60], [6, 30], [8, 0]]) assert.equal(getHealthScore({ temperature: 50, vibration }, pump), score);
});

test('each machine can have its own limits', () => {
  const sensitive = structuredClone(pump);
  sensitive.limits.temperature.warning = 72;
  assert.equal(getStatus({ temperature: 73, vibration: 1 }, sensitive), 'Warning');
  assert.equal(getStatus({ temperature: 73, vibration: 1 }, pump), 'Healthy');
});

test('time-to-limit only when the value is rising', () => {
  const rising = { off: false, history: [60, 62, 64, 66, 68, 70].map((temperature) => ({ temperature, vibration: 1.5 })) };
  assert.deepEqual(getPredictions(rising, pump), [{ metric: 'temperature', limit: 90, seconds: 10 }]);
  assert.deepEqual(getPredictions({ ...rising, off: true }, pump), []);
});

test('a stopped or out-of-range motor is not recovered', () => {
  assert.equal(isRecovered(good, pump), true);
  assert.equal(isRecovered({ ...good, off: true }, pump), false);
  assert.equal(isRecovered({ ...good, temperature: 70.1 }, pump), false);
  assert.equal(isRecovered({ ...good, current: undefined }, pump), false);
});

test('unsafe settings are reported', () => {
  assert.deepEqual(checkMachine(pump), []);
  const bad = structuredClone(pump);
  bad.healthy.temperature = [30, 80];
  bad.verifySeconds = 5;
  assert.equal(checkMachine(bad).length, 2);
  assert.equal(readSettings({}).mode, 'robot');
  assert.equal(readSettings({ MAINTENANCE_MODE: 'both' }).mode, 'robot');
});

test('a daily trend needs at least a day of data', async () => {
  const { changePerDay } = await import('../core/history.js');
  const points = (step) => Array.from({ length: 30 }, (_, i) => ({ start: i * step, temperature: { avg: 50 + i } }));
  assert.equal(changePerDay(points(60_000), 'temperature'), null);
  assert.equal(changePerDay(points(86_400_000), 'temperature'), 1);
});