// Real MongoDB check: starts server.js, kills it in the middle of a job, starts it again.
// Uses its own database "motor_twin_validation" and deletes only that one. Never prints the connection string.
//   npm run test:db      (takes about 2 minutes)
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const DB = 'motor_twin_validation';
const PORT = 5055;
const API = `http://localhost:${PORT}/api`;

const parts = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/([^?]*))?(?:\?(.*))?$/.exec(process.env.MONGO_URI || '');
if (!parts) {
  console.log('FAIL MONGO_URI is missing or not a MongoDB address (check backend/.env)');
  process.exit(1);
}
const [, host, oldDb, query = ''] = parts;
const options = new URLSearchParams(query);
// keep logging in against the same database as before
if (host.startsWith('mongodb://') && host.includes('@') && oldDb && !options.has('authSource')) options.set('authSource', oldDb);
const uri = `${host}/${DB}${options.size ? `?${options}` : ''}`;
const hide = (text) => String(text).replace(/mongodb(\+srv)?:\/\/\S+/g, '<connection string hidden>');

let server;
let failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, extra = '') => {
  if (!ok) failed += 1;
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};
const get = async (path) => (await fetch(`${API}/${path}`)).json();
const post = async (path, body) => (await fetch(`${API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, MONGO_URI: uri, PORT: String(PORT), MAINTENANCE_MODE: 'technician' },
  });
  server.stderr.on('data', (d) => process.stdout.write(`  [server] ${hide(d)}`));
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw new Error('The server stopped while starting (see [server] lines)');
    try { await get('factory'); return; } catch { await sleep(500); }
  }
  throw new Error('The server did not start within 60 seconds');
}
async function killServer() {
  if (!server || server.exitCode !== null) return;
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGKILL'); // like pulling the plug
  await gone;
}
async function waitFor(status, seconds) {
  for (let i = 0; i < seconds; i++) {
    const order = (await get('workorders'))[0];
    if (order?.status === status) return order;
    await sleep(1000);
  }
  throw new Error(`No work order reached ${status} within ${seconds} seconds`);
}

try {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase(); // only ever the validation database
  await startServer();

  await post('factory/fault', { id: 1, fault: 'overheat' });
  let order = await waitFor('Assigned', 90);
  const body = { technicianId: order.assignee.id };
  await post(`workorders/${order.orderId}/accept`, body);
  await post(`workorders/${order.orderId}/start`, body);
  await sleep(8000);
  const eventsBefore = (await get('events')).length;
  await killServer();
  await startServer();

  let orders = await get('workorders');
  check('work order survives a killed backend', orders.length === 1 && orders[0].orderId === order.orderId && orders[0].status === 'InProgress', `(${orders[0]?.status})`);
  check('events survive a killed backend', eventsBefore >= 1 && (await get('events')).length >= eventsBefore, `(${eventsBefore} before)`);

  await post(`workorders/${order.orderId}/complete`, body);
  order = await waitFor('Closed', 150);
  await sleep(2000);
  await killServer();
  await startServer();

  orders = await get('workorders');
  const events = await get('events');
  check('closed order stays closed after another restart', orders.length === 1 && orders[0].status === 'Closed');
  check('fault and recovery events are stored', events.filter((e) => e.type === 'fault').length === 1 && events.some((e) => e.type === 'recovered'));

  const db = mongoose.connection.db;
  const [telemetry] = await db.listCollections({ name: 'motor_telemetry' }).toArray();
  check('telemetry is a time series collection with expiry', telemetry?.type === 'timeseries' && telemetry.options.expireAfterSeconds > 0);
  check('telemetry is being written', (await db.collection('motor_telemetry').countDocuments()) > 0);
  const indexes = await db.collection('work_orders').indexes();
  check('order ids are unique and orders never expire', indexes.some((i) => i.key.orderId && i.unique) && !indexes.some((i) => i.expireAfterSeconds !== undefined));
} catch (err) {
  check(hide(err.message), false);
} finally {
  await killServer();
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll database checks passed');
  process.exitCode = failed ? 1 : 0;
}