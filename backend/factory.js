// Factory view: 4 virtual motors, kept in memory (they reset when the server restarts)
import express from 'express';
import mongoose from 'mongoose';

// Saved in MongoDB. Readings are deleted after 1 day so the free database does not fill up
const Reading = mongoose.model('FactoryReading', new mongoose.Schema({
  motor: String, temperature: Number, vibration: Number, rpm: Number, current: Number, status: String,
  timestamp: { type: Date, default: Date.now, expires: 86400 },
}));
const Alert = mongoose.model('FactoryAlert', new mongoose.Schema({
  motor: String, severity: String, message: String, time: Number,
}));
const save = (promise) => promise.catch((err) => console.error(err.message));
const connected = () => mongoose.connection.readyState === 1;

const motors = ['Pump', 'Conveyor', 'Compressor', 'Fan'].map((name, i) => ({
  id: i + 1, name, fault: null, temperature: 55, vibration: 1.5, rpm: 1500, current: 5.2, status: 'Healthy', history: [],
}));
let alerts = [];
let auto = false;
let ticks = 0;

// The repair robot: idle -> going -> working -> returning -> idle
const DURATION = { going: 4, working: 6, returning: 4 }; // seconds
const robot = { phase: 'idle', target: null, progress: 0, queue: [] };
let seconds = 0; // time spent in the current phase

const isBooked = (id) => robot.queue.includes(id) || (robot.target === id && robot.phase !== 'returning');
function callRobot(id) {
  if (!isBooked(id)) robot.queue.push(id);
}
function addAlert(m, severity, message) {
  const alert = { motor: m.name, severity, message, time: Date.now() };
  alerts.unshift({ id: `${m.id}-${alert.time}`, ...alert });
  if (connected()) save(Alert.create(alert));
  alerts = alerts.slice(0, 20);
}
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
    return;
  }
  seconds += 1;
  robot.progress = Math.min(1, seconds / DURATION[robot.phase]);
  if (robot.progress < 1) return;
  if (robot.phase === 'going') goTo('working');
  else if (robot.phase === 'working') {
    const m = motors.find((x) => x.id === robot.target);
    m.fault = null; // the fault is fixed only now
    addAlert(m, 'Healthy', 'Repaired by the technician robot');
    goTo('returning');
  } else {
    robot.target = null;
    goTo('idle');
  }
}

const noise = (n) => (Math.random() - 0.5) * n;
// Move a value towards its target by at most "step"
const approach = (v, target, step) => v + Math.max(-step, Math.min(step, target - v));
const getStatus = (t, v) => (t > 90 || v > 6 ? 'Critical' : t > 75 || v > 4 ? 'Warning' : 'Healthy');

// Auto mode: now and then one motor gets a fault, later it is repaired
function autoStep() {
  if (ticks % 25 !== 0) return;
  const broken = motors.find((m) => m.fault);
  if (broken) { callRobot(broken.id); return; }
  const m = motors[Math.floor(Math.random() * motors.length)];
  m.fault = Math.random() < 0.5 ? 'overheat' : 'vibration';
}

function tick() {
  ticks += 1;
  if (auto) autoStep();
  robotStep();
  for (const m of motors) {
    // the motor is switched off while the robot works on it
    m.off = robot.phase === 'working' && robot.target === m.id;
    const hot = m.fault === 'overheat' && !m.off;
    const shaky = m.fault === 'vibration' && !m.off;
    m.temperature = +(approach(m.temperature, hot ? 98 : 55, hot ? 1.6 : 2.5) + noise(0.6)).toFixed(1);
    m.vibration = +Math.max(0.5, approach(m.vibration, shaky ? 7.5 : 1.5, shaky ? 0.25 : 0.5) + noise(0.2)).toFixed(2);
    const status = getStatus(m.temperature, m.vibration);
    if (status !== m.status && status !== 'Healthy') {
      addAlert(m, status, `Temp ${m.temperature} C, vibration ${m.vibration} mm/s`);
    }
    m.status = status;
    m.rpm = m.off ? 0 : Math.round(1500 + noise(40));
    m.current = m.off ? 0 : +(5.2 + (hot ? 1.2 : 0) + (shaky ? 0.6 : 0) + noise(0.3)).toFixed(2);
    m.history = [...m.history, { temperature: m.temperature, vibration: m.vibration, current: m.current }].slice(-30);
  }
  // store one reading per motor every 5 seconds
  if (ticks % 5 === 0 && connected()) {
    save(Reading.insertMany(motors.map(({ name, temperature, vibration, rpm, current, status }) => ({ motor: name, temperature, vibration, rpm, current, status }))));
  }
}

export default function factory(app) {
  const state = () => ({ motors, alerts, auto, robot });
  app.get('/api/factory', (req, res) => res.json(state()));
  // express.json() here lets this route read the data wherever server.js calls factory(app)
  app.post('/api/factory/fault', express.json(), (req, res) => {
    const { id, fault } = req.body || {};
    const m = motors.find((x) => x.id === id);
    if (!m || ![null, 'overheat', 'vibration'].includes(fault)) return res.status(400).json({ error: 'Unknown motor or fault' });
    if (isBooked(id)) return res.status(409).json({ error: 'The robot is already on the way to this motor' });
    auto = false;
    if (fault === null) {
      if (!m.fault) return res.status(409).json({ error: 'This motor has no fault to repair' });
      callRobot(id);
    } else {
      m.fault = fault;
    }
    res.json(state());
  });
  app.post('/api/factory/auto', (req, res) => {
    auto = !auto;
    res.json(state());
  });
  setInterval(tick, 1000);
}