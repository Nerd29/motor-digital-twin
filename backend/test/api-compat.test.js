// Behaviour the dashboard already relies on. Written against the original factory.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import './setup.js';
const { start } = await import('./harness.js');

// the module keeps its state, so these tests run in order on one factory
const f = start();

test('GET /api/factory returns four healthy motors, alerts, auto and robot', () => {
  const s = f.state();
  assert.deepEqual(s.motors.map((m) => m.name), ['Pump', 'Conveyor', 'Compressor', 'Fan']);
  assert.ok(s.motors.every((m) => m.status === 'Healthy'));
  for (const key of ['id', 'name', 'fault', 'temperature', 'vibration', 'rpm', 'current', 'status', 'history']) assert.ok(key in s.motors[0], key);
  assert.equal(s.auto, false);
  assert.equal(s.robot.phase, 'idle');
  assert.ok(Array.isArray(s.alerts));
});

test('bad fault requests are refused', () => {
  assert.equal(f.call('POST /api/factory/fault', { body: { id: 9, fault: 'overheat' } }).code, 400);
  assert.equal(f.call('POST /api/factory/fault', { body: { id: 1, fault: 'fire' } }).code, 400);
  assert.equal(f.call('POST /api/factory/fault', { body: { id: 1, fault: null } }).code, 409);
});

test('an overheat fault turns the motor Warning, then Critical', () => {
  assert.equal(f.call('POST /api/factory/fault', { body: { id: 1, fault: 'overheat' } }).code, 200);
  assert.notEqual(f.until((s) => s.motors[0].status === 'Warning'), -1);
  assert.notEqual(f.until((s) => s.motors[0].status === 'Critical'), -1);
});

test('the robot repairs the motor and ends up idle with a healthy motor', () => {
  // the original needs this request; in robot mode the robot may already be on its way
  const reply = f.call('POST /api/factory/fault', { body: { id: 1, fault: null } });
  assert.ok([200, 409].includes(reply.code));
  assert.notEqual(f.until((s) => s.robot.phase === 'working'), -1);
  assert.equal(f.state().motors[0].rpm, 0);
  assert.notEqual(f.until((s) => s.robot.phase === 'idle' && s.motors[0].status === 'Healthy' && !s.motors[0].fault), -1);
});

test('the auto switch toggles', () => {
  assert.equal(f.call('POST /api/factory/auto', { body: {} }).body.auto, true);
  assert.equal(f.call('POST /api/factory/auto', { body: {} }).body.auto, false);
});