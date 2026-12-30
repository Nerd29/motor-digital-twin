// Phase 1 validation: tries to break the rules on purpose.
import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './harness.js';
import { memoryStore } from '../store/memory.js';
import { DEFAULT_MACHINES, readSettings } from '../core/machines.js';
import { isRecovered } from '../core/health.js';

const settings = (env = {}) => readSettings(env);
const tech = () => start({ settings: settings({ MAINTENANCE_MODE: 'technician' }) });
const robot = () => start({ settings: settings() });
const fault = (p, id, kind = 'overheat') => p.call('POST /api/factory/fault', { body: { id, fault: kind } });
const orders = (p) => p.state().workOrders;
const orderOf = (p, id) => orders(p).find((o) => o.motorId === id);
const motor = (s, id) => s.motors.find((m) => m.id === id);
const act = (p, step, o, extra = {}) => p.call(`POST /api/workorders/:id/${step}`, { params: { id: o.orderId }, body: { technicianId: o.assignee?.id, ...extra } });
const toStatus = (p, id, status, limit = 300) => p.until(() => orderOf(p, id)?.status === status, limit);
const toInProgress = (p, id) => {
  fault(p, id);
  assert.ok(toStatus(p, id, 'Assigned') >= 0);
  act(p, 'accept', orderOf(p, id));
  act(p, 'start', orderOf(p, id));
};

test('1. repeated and changing faults make one work order per motor', () => {
  for (const p of [robot(), tech()]) {
    for (let i = 0; i < 60; i++) { fault(p, 1, Math.floor(i / 15) % 2 ? 'vibration' : 'overheat'); p.run(1); }
    assert.equal(orders(p).filter((o) => o.motorId === 1 && o.status !== 'Closed').length, 1);
    assert.equal(p.store.data.events.filter((e) => e.motorId === 1 && e.type === 'fault').length,
      orders(p).filter((o) => o.motorId === 1).length);
  }
});

test('2. a bad technician repair reopens the same order', () => {
  const p = tech();
  toInProgress(p, 1);
  const id = orderOf(p, 1).orderId;
  act(p, 'complete', orderOf(p, 1), { repairSucceeded: false });
  assert.ok(toStatus(p, 1, 'InProgress', 130) >= 0);
  assert.equal(orderOf(p, 1).orderId, id);
  assert.equal(orderOf(p, 1).attempts, 1);
});

for (const status of ['Assigned', 'Accepted', 'InProgress', 'Verifying']) {
  test(`3. restart while ${status}: order and events come back, then it can finish`, async () => {
    const store = memoryStore();
    const opts = { settings: settings({ MAINTENANCE_MODE: 'technician' }), store };
    const a = start(opts);
    fault(a, 1);
    toStatus(a, 1, 'Assigned');
    if (status !== 'Assigned') act(a, 'accept', orderOf(a, 1));
    if (['InProgress', 'Verifying'].includes(status)) act(a, 'start', orderOf(a, 1));
    if (status === 'Verifying') act(a, 'complete', orderOf(a, 1));
    const before = orderOf(a, 1);
    const events = store.data.events.length;

    const b = start(opts);
    await b.api.restore();
    assert.equal(orderOf(b, 1).orderId, before.orderId);
    assert.equal(orderOf(b, 1).status, status);
    assert.equal(store.data.events.length, events);
    b.run(10);
    assert.equal(orders(b).filter((o) => o.motorId === 1).length, 1);
    if (status === 'Assigned') act(b, 'accept', orderOf(b, 1));
    if (['Assigned', 'Accepted'].includes(status)) act(b, 'start', orderOf(b, 1));
    if (status !== 'Verifying') act(b, 'complete', orderOf(b, 1));
    assert.ok(toStatus(b, 1, 'Closed') >= 0);
  });
}

test('4. robot and technician never work on one order together', async () => {
  const p = tech();
  toInProgress(p, 1);
  const o = orderOf(p, 1);
  assert.equal((await act(p, 'assign', o, { type: 'robot' })).code, 409);
  assert.equal((await p.call('POST /api/factory/fault', { body: { id: 1, fault: null } })).code, 409);
  assert.ok(!p.state().robot.queue.includes(1));

  const q = robot();
  fault(q, 1);
  toStatus(q, 1, 'Accepted');
  const r = orderOf(q, 1);
  assert.equal((await act(q, 'assign', r, { type: 'technician', technicianId: 'tech-1' })).code, 409);
  assert.equal((await act(q, 'accept', r, { technicianId: 'tech-1' })).code, 409);
});

test('4c. "Send robot" cannot take a job a technician has accepted or is being verified', async () => {
  const p = tech();
  const sendRobot = () => p.call('POST /api/factory/fault', { body: { id: 1, fault: null } });
  fault(p, 1);
  toStatus(p, 1, 'Assigned');
  act(p, 'accept', orderOf(p, 1));
  assert.equal((await sendRobot()).code, 409);
  assert.equal(orderOf(p, 1).assignee.id, 'tech-1');

  act(p, 'start', orderOf(p, 1));
  act(p, 'complete', orderOf(p, 1), { repairSucceeded: false });
  assert.equal(orderOf(p, 1).status, 'Verifying');
  assert.equal((await sendRobot()).code, 409);
  assert.equal(orderOf(p, 1).assignee.id, 'tech-1');
  assert.deepEqual(p.state().robot.queue, []);
});

test('4b. moving a queued robot job to a technician removes it from the robot', () => {
  const p = robot();
  fault(p, 1);
  fault(p, 2);
  p.until(() => orders(p).some((o) => o.status === 'Assigned' && o.assignee.type === 'robot'), 60);
  const waiting = orders(p).find((o) => o.status === 'Assigned');
  act(p, 'assign', waiting, { type: 'technician', technicianId: 'tech-1' });
  for (let i = 0; i < 60; i++) {
    p.run(1);
    const { robot: r } = p.state();
    assert.ok(r.target !== waiting.motorId && !r.queue.includes(waiting.motorId));
  }
});

test('5. closes only after 30 healthy seconds in a row', () => {
  const p = tech();
  toInProgress(p, 1);
  act(p, 'complete', orderOf(p, 1));
  assert.ok(p.until(() => orderOf(p, 1).verification?.healthySeconds >= 10, 60) >= 0);
  fault(p, 1, 'vibration'); // interrupt the healthy period
  assert.ok(p.until(() => orderOf(p, 1).verification?.healthySeconds === 0, 30) >= 0, 'the count must start again');
  assert.equal(orderOf(p, 1).status, 'Verifying');
  fault(p, 1, null); // the robot may not take over a technician's job
  p.run(1);
  assert.notEqual(orderOf(p, 1).status, 'Closed');
});

test('5b. the order is still open at 29 healthy seconds and closes at 30', () => {
  const p = tech();
  toInProgress(p, 1);
  p.run(5);
  act(p, 'complete', orderOf(p, 1));
  const { healthy } = DEFAULT_MACHINES[0];
  let streak = 0;
  for (let i = 0; i < 119 && orderOf(p, 1).status === 'Verifying'; i++) {
    p.run(1);
    streak = isRecovered(motor(p.state(), 1), { healthy }) ? streak + 1 : 0;
    if (streak === 29) assert.equal(orderOf(p, 1).status, 'Verifying');
  }
  assert.equal(orderOf(p, 1).status, 'Closed');
  assert.equal(streak, 30);
});

test('8. changing the assignment updates the assignee everywhere', async () => {
  const p = tech();
  fault(p, 1);
  toStatus(p, 1, 'Assigned');
  const { orderId } = orderOf(p, 1);
  const assign = (body) => p.call('POST /api/workorders/:id/assign', { params: { id: orderId }, body });
  const accept = (technicianId) => p.call('POST /api/workorders/:id/accept', { params: { id: orderId }, body: { technicianId } });
  const owner = () => [orderOf(p, 1).assignee.id, p.store.data.orders.get(orderId).assignee.id];
  assert.deepEqual(owner(), ['tech-1', 'tech-1']);

  assert.equal((await assign({ type: 'technician', technicianId: 'tech-2' })).code, 200);
  assert.deepEqual(owner(), ['tech-2', 'tech-2']);
  assert.equal((await accept('tech-1')).code, 403, 'the old owner has lost the job');

  assert.equal((await assign({ type: 'robot' })).code, 200);
  assert.deepEqual(owner(), ['robot-1', 'robot-1']);
  assert.equal((await accept('tech-2')).code, 409);

  assert.equal((await assign({ type: 'technician', technicianId: 'tech-1' })).code, 200);
  assert.deepEqual(owner(), ['tech-1', 'tech-1']);
  assert.deepEqual(p.state().robot.queue, []);
  assert.equal((await accept('tech-1')).code, 200);
});

test('10. a technician never holds two jobs, also while the first one is being verified', async () => {
  const p = tech();
  for (const id of [1, 2]) fault(p, id);
  assert.ok(p.until(() => [1, 2].every((id) => orderOf(p, id)?.status === 'Assigned'), 60) >= 0);
  const [first, second] = [orderOf(p, 1), orderOf(p, 2)];
  const give = () => p.call('POST /api/workorders/:id/assign', { params: { id: second.orderId }, body: { type: 'technician', technicianId: first.assignee.id } });
  const refused = async () => {
    const reply = await give();
    assert.equal(reply.code, 409);
    assert.match(reply.body.error, /is busy with Pump/);
    assert.equal(orderOf(p, 2).assignee.id, second.assignee.id);
  };
  await refused();
  act(p, 'accept', orderOf(p, 1));
  act(p, 'start', orderOf(p, 1));
  act(p, 'complete', orderOf(p, 1));
  await refused(); // Verifying
  assert.ok(toStatus(p, 1, 'Closed') >= 0);
  assert.equal((await give()).code, 200); // free again
});

test('9. readings that stay bad for minutes add no duplicate events', () => {
  const p = tech(); // nobody accepts the job
  fault(p, 1);
  for (let i = 0; i < 300; i++) { fault(p, 1); p.run(1); }
  const events = p.store.data.events.filter((e) => e.motorId === 1).map((e) => e.type);
  assert.deepEqual(events, ['fault', 'escalation']);
  assert.equal(p.store.data.orders.size, 1);
});

test('6. a problem that gets worse during verification raises the order severity', () => {
  const p = tech();
  fault(p, 1, 'vibration');
  toStatus(p, 1, 'Assigned');
  act(p, 'accept', orderOf(p, 1));
  act(p, 'start', orderOf(p, 1));
  assert.equal(orderOf(p, 1).severity, 'Warning');
  act(p, 'complete', orderOf(p, 1));
  fault(p, 1, 'overheat');
  assert.ok(p.until((s) => motor(s, 1).status === 'Critical', 60) >= 0);
  assert.equal(orderOf(p, 1).severity, 'Critical');
});

test('7. four motors run for 30 minutes of auto faults', () => {
  const p = robot();
  p.call('POST /api/factory/auto');
  p.run(1800);
  const s = p.state();
  assert.equal(s.motors.length, 4);
  for (const m of s.motors) assert.ok([m.temperature, m.vibration, m.rpm, m.current, m.health].every(Number.isFinite));
  assert.ok(s.workOrders.some((o) => o.status === 'Closed'));
  assert.ok(!s.workOrders.some((o) => o.needsAttention));
});