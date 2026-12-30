import test from 'node:test';
import assert from 'node:assert/strict';
import './setup.js';
const { start } = await import('./harness.js');
const { memoryStore } = await import('../store/memory.js');
const { DEFAULT_MACHINES, readSettings } = await import('../core/machines.js');

const technicianPlant = () => start({ settings: readSettings({ MAINTENANCE_MODE: 'technician' }) });
const fault = (f, id, kind) => f.call('POST /api/factory/fault', { body: { id, fault: kind } });
const orderOf = (f, motorId = 1) => f.state().workOrders.find((o) => o.motorId === motorId);
const act = (f, action, orderId, technicianId, extra = {}) =>
  f.call(`POST /api/workorders/:id/${action}`, { params: { id: orderId }, body: { technicianId, ...extra } });
const waitStatus = (f, status, motorId = 1, limit = 300) => f.until(() => orderOf(f, motorId)?.status === status, limit);
const steps = (f, orderId) => f.store.data.orders.get(orderId).history.map((h) => h.status);

test('robot mode: one order, every state in turn, closed only after verification', () => {
  const f = start();
  fault(f, 1, 'overheat');
  assert.notEqual(waitStatus(f, 'Verifying'), -1);
  assert.equal(f.state().alerts.some((a) => a.severity === 'Healthy'), false, 'must not say repaired yet');
  const alertsBefore = f.state().alerts.length;
  const took = waitStatus(f, 'Closed');
  assert.ok(took >= 30, `verification took only ${took} s`);
  const order = orderOf(f);
  assert.deepEqual(steps(f, order.orderId), ['Open', 'Assigned', 'Accepted', 'InProgress', 'Verifying', 'Closed']);
  assert.equal(order.assignee.type, 'robot');
  assert.equal(f.state().workOrders.length, 1);
  // no new warnings while cooling down, then one confirmation
  assert.equal(f.state().alerts.length, alertsBefore + 1);
  assert.match(f.state().alerts[0].message, /confirmed by sensors/);
});

test('technician mode: accept, start, complete, verify; the robot stays idle', async () => {
  const f = technicianPlant();
  fault(f, 1, 'vibration');
  assert.notEqual(waitStatus(f, 'Assigned'), -1);
  const { orderId, assignee } = orderOf(f);
  assert.equal(assignee.id, 'tech-1');
  f.run(20);
  assert.equal(f.state().robot.phase, 'idle');
  assert.equal(f.state().robot.queue.length, 0);

  assert.equal((await act(f, 'start', orderId, 'tech-1')).code, 409, 'cannot start before accepting');
  assert.equal((await act(f, 'accept', orderId, 'tech-2')).code, 403);
  assert.equal((await act(f, 'accept', orderId, 'tech-1')).code, 200);
  assert.equal((await act(f, 'start', orderId, 'tech-1')).code, 200);
  f.run(1);
  assert.equal(f.state().motors[0].off, true);
  assert.equal(fault(f, 1, null).code, 409, 'the robot cannot take over a running job');
  assert.equal((await act(f, 'complete', orderId, 'tech-1')).code, 200);
  assert.notEqual(waitStatus(f, 'Closed'), -1);
  assert.equal(f.state().robot.phase, 'idle');
});

test('a bad repair goes back to InProgress', async () => {
  const f = technicianPlant();
  fault(f, 1, 'overheat');
  waitStatus(f, 'Assigned');
  const { orderId } = orderOf(f);
  await act(f, 'accept', orderId, 'tech-1');
  await act(f, 'start', orderId, 'tech-1');
  f.run(10);
  await act(f, 'complete', orderId, 'tech-1', { repairSucceeded: false });
  assert.notEqual(waitStatus(f, 'InProgress', 1, 130), -1);
  assert.equal(orderOf(f).attempts, 1);
  await act(f, 'complete', orderId, 'tech-1');
  assert.notEqual(waitStatus(f, 'Closed'), -1);
});

test('only one owner: reassigning removes the robot from the job', async () => {
  const f = start();
  fault(f, 1, 'overheat');
  fault(f, 2, 'overheat');
  fault(f, 1, null); // "Send robot" for both: it takes motor 1, motor 2 waits in the queue
  fault(f, 2, null);
  f.run(1);
  assert.deepEqual(f.state().robot.queue, [2]);
  const second = orderOf(f, 2);
  const reply = await f.call('POST /api/workorders/:id/assign', { params: { id: second.orderId }, body: { type: 'technician', technicianId: 'tech-2' } });
  assert.equal(reply.code, 200);
  assert.deepEqual(f.state().robot.queue, []);
  f.run(60);
  assert.equal(f.state().motors[1].fault, 'overheat', 'the robot must not repair it');
  const first = orderOf(f, 1);
  const late = await f.call('POST /api/workorders/:id/assign', { params: { id: first.orderId }, body: { type: 'technician', technicianId: 'tech-1' } });
  assert.equal(late.code, 409);
});

test('a busy technician gets no second job; the order waits', () => {
  const f = technicianPlant();
  for (const id of [1, 2, 3]) fault(f, id, 'overheat');
  f.run(60);
  // which motor gets hot first is random, so compare the whole group
  const orders = [1, 2, 3].map((id) => orderOf(f, id));
  assert.deepEqual(orders.map((o) => o.assignee?.id ?? 'none').sort(), ['none', 'tech-1', 'tech-2']);
  assert.equal(orders.find((o) => !o.assignee).status, 'Open');
});

test('switching the mode hands over open orders only', async () => {
  const f = start();
  assert.equal((await f.call('POST /api/maintenance/mode', { body: { mode: 'both' } })).code, 400);
  fault(f, 1, 'overheat');
  assert.notEqual(waitStatus(f, 'Open'), -1); // Warning: the robot waits for Critical
  await f.call('POST /api/maintenance/mode', { body: { mode: 'technician' } });
  assert.equal(orderOf(f).assignee.type, 'technician');
  assert.equal(f.state().mode, 'technician');
});

test('a robot that cannot get the readings healthy gives up and asks for a person', () => {
  const machines = structuredClone(DEFAULT_MACHINES);
  machines[0].healthy.current = [1, 2]; // impossible, so verification must fail
  const store = memoryStore();
  store.load = async () => ({ machines, alerts: [], orders: [] });
  const f = start({ store });
  return f.api.restore().then(() => {
    fault(f, 1, 'overheat');
    assert.notEqual(f.until(() => orderOf(f)?.needsAttention, 600), -1);
    assert.equal(orderOf(f).status, 'Open');
    assert.equal(orderOf(f).assignee, null);
    assert.equal(orderOf(f).attempts, 3);
    f.run(60);
    assert.equal(orderOf(f).status, 'Open');
  });
});

test('unfinished work and alerts survive a restart', async () => {
  const store = memoryStore();
  const before = start({ settings: readSettings({ MAINTENANCE_MODE: 'technician' }), store });
  fault(before, 1, 'vibration');
  waitStatus(before, 'Assigned');
  const { orderId } = orderOf(before);
  await act(before, 'accept', orderId, 'tech-1');

  const after = start({ store });
  await after.api.restore();
  assert.equal(orderOf(after).orderId, orderId);
  assert.equal(orderOf(after).status, 'Accepted');
  assert.equal(after.state().motors[0].fault, 'vibration');
  assert.ok(after.state().alerts.length > 0);
  after.run(30);
  assert.equal(after.state().workOrders.length, 1, 'no duplicate order');
});

test('history: samples, summaries, the readings around an event, and trends', async () => {
  const f = start();
  f.run(60);
  fault(f, 1, 'overheat');
  f.run(180);
  const { data } = f.store;
  assert.equal(data.readings.length, 4 * 48);
  const [window] = data.windows.values();
  assert.ok(window.samples.length > 30);
  const trend = await f.call('GET /api/machines/:id/trends', { params: { id: '1' }, query: {} });
  assert.ok(trend.body.points.length >= 3);
  assert.ok(trend.body.points[0].temperature.avg > 50);
  assert.match(trend.body.note, /not a remaining-useful-life/);
  const events = await f.call('GET /api/events', { query: { motorId: '1' } });
  assert.deepEqual(events.body.map((e) => e.type).reverse(), ['fault', 'escalation', 'recovered']);
  assert.equal((await f.call('GET /api/machines/:id/trends', { params: { id: '9' }, query: {} })).code, 404);
});