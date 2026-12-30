// Database write errors, with a fake mongoose whose writes can be made to fail
import { registerHooks } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const fake = `
  class Schema { constructor() {} index() {} }
  export const db = { failures: 0, errorName: 'MongoNetworkError', saved: [] };
  const write = (name) => async (a, b) => {
    if (db.failures > 0) { db.failures -= 1; const e = new Error('connection lost'); e.name = db.errorName; throw e; }
    db.saved.push({ name, doc: b ?? a });
  };
  const model = (name) => ({ create: write(name), replaceOne: write(name), updateOne: write(name), insertMany: write(name) });
  export default { connection: { readyState: 1 }, Schema, model, models: {}, fake: db };
`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'mongoose'
    ? { url: 'data:text/javascript,' + encodeURIComponent(fake), shortCircuit: true }
    : next(specifier, context)),
});
const { default: mongoose } = await import('mongoose');
const { mongoStore } = await import('../store/mongo.js');
const { readSettings } = await import('../core/machines.js');

const db = mongoose.fake;
const wait = () => new Promise((r) => setTimeout(r, 100));
const run = async (failures, errorName, job) => {
  Object.assign(db, { failures, errorName, saved: [] });
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  job(mongoStore(readSettings({}), { retryMs: [5] }));
  await wait();
  console.error = original;
  return { saved: db.saved.map((s) => s.name), logged };
};

test('a work order and its event are not lost when the database drops for a moment', async () => {
  const { saved, logged } = await run(3, 'MongoNetworkError', (store) => {
    store.saveOrder({ orderId: 'a', status: 'Closed' });
    store.saveEvent({ eventId: 'b' });
  });
  assert.deepEqual(saved, ['WorkOrder', 'MaintenanceEvent']);
  assert.ok(logged.length >= 1);
});

test('a permanently bad write is reported once and does not block the next one', async () => {
  const { saved, logged } = await run(1, 'ValidationError', (store) => {
    store.saveOrder({ orderId: 'a' });
    store.saveOrder({ orderId: 'b' });
  });
  assert.deepEqual(saved, ['WorkOrder']);
  assert.equal(logged.length, 1);
});