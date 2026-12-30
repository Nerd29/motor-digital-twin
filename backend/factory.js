// Factory view: 4 virtual motors and the repair robot. Sensor values live in memory;
// work orders, events and history are saved through the store.
import express from 'express';
import { getHealthScore, getIssues, getPredictions, getStatus } from './core/health.js';
import { createHistory } from './core/history.js';
import { DEFAULT_MACHINES, TECHNICIANS, readSettings } from './core/machines.js';
import { createMaintenance, Refused } from './core/maintenance.js';
import { maintenanceRoutes } from './routes.js';
import { mongoStore } from './store/mongo.js';

const RANK = { Healthy: 0, Warning: 1, Critical: 2 };
// The repair robot: idle -> going -> working -> returning -> idle
const DURATION = { going: 4, working: 6, returning: 4 }; // seconds
const noise = (n) => (Math.random() - 0.5) * n;
// Move a value towards its target by at most "step"
const approach = (v, target, step) => v + Math.max(-step, Math.min(step, target - v));

export default function factory(app, options = {}) {
  const settings = options.settings ?? readSettings();
  const store = options.store ?? mongoStore(settings);
  let configs = structuredClone(DEFAULT_MACHINES);
  const configOf = (id) => configs.find((c) => c.id === id);

  const motors = configs.map(({ id, name }) => ({
    id, name, fault: null, temperature: 55, vibration: 1.5, rpm: 1500, current: 5.2,
    status: 'Healthy', off: false, health: 100, issues: [], predictions: [], history: [],
  }));
  let alerts = [];
  let auto = false;
  let ticks = 0;

  const robot = { phase: 'idle', target: null, progress: 0, queue: [] };
  let seconds = 0; // time spent in the current phase
  const isBooked = (id) => robot.queue.includes(id) || (robot.target === id && robot.phase !== 'returning');

  function addAlert(m, severity, message) {
    const alert = { motor: m.name, severity, message, time: Date.now() };
    alerts.unshift({ id: `${m.id}-${alert.time}-${severity}`, ...alert });
    alerts = alerts.slice(0, 20);
    store.saveAlert(alert);
  }

  const history = createHistory(store);
  const maintenance = createMaintenance({
    motors,
    get configs() { return configs; },
    technicians: TECHNICIANS,
    onFault: history.onEvent, // keep the readings around every new fault
    settings,
    store,
    robot: {
      call: (id) => { if (!isBooked(id)) robot.queue.push(id); },
      cancel: (id) => { robot.queue = robot.queue.filter((x) => x !== id); },
    },
    // "repaired" is announced only when the sensors have confirmed it
    onVerified: (order) => addAlert(motors.find((m) => m.id === order.motorId), 'Healthy', `Repair by ${order.assignee.name} confirmed by sensors`),
  });

  function goTo(phase) {
    robot.phase = phase;
    robot.progress = 0;
    seconds = 0;
  }
  function robotStep() {
    if (robot.phase === 'idle') {
      if (!robot.queue.length) return;
      robot.target = robot.queue.shift(); // take the next job
      goTo('going');
      maintenance.robotAccepted(robot.target);
      return;
    }
    seconds += 1;
    robot.progress = Math.min(1, seconds / DURATION[robot.phase]);
    if (robot.progress < 1) return;
    if (robot.phase === 'going') {
      goTo('working');
      maintenance.robotStarted(robot.target);
    } else if (robot.phase === 'working') {
      motors.find((x) => x.id === robot.target).fault = null;
      maintenance.robotFinished(robot.target);
      goTo('returning');
    } else {
      robot.target = null;
      goTo('idle');
    }
  }

  // Auto mode: when every motor is fine, one of them gets a fault now and then
  function autoStep() {
    if (ticks % 25 !== 0) return;
    if (motors.some((m) => m.fault || maintenance.activeFor(m.id))) return;
    const m = motors[Math.floor(Math.random() * motors.length)];
    m.fault = Math.random() < 0.5 ? 'overheat' : 'vibration';
  }

  function tick() {
    ticks += 1;
    if (auto) autoStep();
    robotStep();
    for (const m of motors) {
      const config = configOf(m.id);
      // the motor is switched off while somebody works on it
      m.off = (robot.phase === 'working' && robot.target === m.id) || maintenance.technicianWorking(m.id);
      const hot = m.fault === 'overheat' && !m.off;
      const shaky = m.fault === 'vibration' && !m.off;
      m.temperature = +(approach(m.temperature, hot ? 98 : 55, hot ? 1.6 : 2.5) + noise(0.6)).toFixed(1);
      m.vibration = +Math.max(0.5, approach(m.vibration, shaky ? 7.5 : 1.5, shaky ? 0.25 : 0.5) + noise(0.2)).toFixed(2);
      m.rpm = m.off ? 0 : Math.round(1500 + noise(40));
      m.current = m.off ? 0 : +(5.2 + (hot ? 1.2 : 0) + (shaky ? 0.6 : 0) + noise(0.3)).toFixed(2);

      const status = getStatus(m, config);
      // alert only when things get worse, not while a motor is cooling down
      if (RANK[status] > RANK[m.status]) addAlert(m, status, `Temp ${m.temperature} C, vibration ${m.vibration} mm/s`);
      m.status = status;
      m.history = [...m.history, { temperature: m.temperature, vibration: m.vibration, current: m.current }].slice(-30);
      m.health = getHealthScore(m, config);
      m.issues = getIssues(m, config);
      m.predictions = getPredictions(m, config);
    }
    maintenance.tick();
    history.tick(motors);
  }

  const state = () => ({
    motors: motors.map((m) => ({ ...m, limits: configOf(m.id).limits })),
    alerts, auto, robot,
    mode: maintenance.mode,
    technicians: TECHNICIANS,
    workOrders: maintenance.orders().map(({ settings: used, history: log, ...order }) => ({ ...order, verifySeconds: used.verifySeconds })),
  });

  app.get('/api/factory', (req, res) => res.json(state()));
  // express.json() here lets this route read the data wherever server.js calls factory(app)
  app.post('/api/factory/fault', express.json(), (req, res) => {
    const { id, fault } = req.body || {};
    const m = motors.find((x) => x.id === id);
    if (!m || ![null, 'overheat', 'vibration'].includes(fault)) return res.status(400).json({ error: 'Unknown motor or fault' });
    if (isBooked(id)) return res.status(409).json({ error: 'The robot is already on the way to this motor' });
    if (maintenance.technicianWorking(id)) return res.status(409).json({ error: 'A technician is working on this motor' });
    auto = false;
    if (fault === null) {
      if (!m.fault) return res.status(409).json({ error: 'This motor has no fault to repair' });
      try {
        maintenance.requestRobot(id);
      } catch (err) {
        if (!(err instanceof Refused)) throw err;
        return res.status(err.code).json({ error: err.message });
      }
    } else {
      m.fault = fault;
    }
    res.json(state());
  });
  app.post('/api/factory/auto', (req, res) => {
    auto = !auto;
    res.json(state());
  });
  maintenanceRoutes(app, { maintenance, store, configs: () => configs, technicians: TECHNICIANS });
  setInterval(tick, 1000);

  return {
    // call once after the database is connected
    async restore() {
      const saved = await store.load(DEFAULT_MACHINES);
      configs = saved.machines;
      alerts = saved.alerts.map((a) => ({ id: `${a.motor}-${a.time}-${a.severity}`, motor: a.motor, severity: a.severity, message: a.message, time: a.time }));
      maintenance.restore(saved.orders, saved.mode);
    },
  };
}