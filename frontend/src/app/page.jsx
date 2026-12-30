'use client';
import { useEffect, useRef, useState } from 'react';
import WorkOrders from './WorkOrders';

const API = 'http://localhost:5000/api/factory';
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 14, marginTop: 14 });
const COLORS = { Healthy: '#22c55e', Warning: '#f59e0b', Critical: '#ef4444' };
const panel = { background: '#111a2e', border: '1px solid #22304d', borderRadius: 16, padding: 16 };
// Where each motor stands on the factory floor: [x, z]
const SPOTS = [[-3.4, -2.4], [3.4, -2.4], [-3.4, 2.4], [3.4, 2.4]];

/* ---------- small 3D engine: points are [x, y, z], y is up ---------- */

// A solid is a list of faces; every face is a list of corner points
function box(x, y, z, w, h, d, color) {
  const p = (i, j, k) => [x + (i * w) / 2, y + (j * h) / 2, z + (k * d) / 2];
  const faces = [
    [p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1)],
    [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)],
    [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)],
    [p(1, -1, -1), p(1, -1, 1), p(1, 1, 1), p(1, 1, -1)],
    [p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1)],
    [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)],
  ];
  return faces.map((pts) => ({ pts, color, center: [x, y, z] }));
}

// Cylinder lying along the x axis, from x1 to x2
function cylinder(x1, x2, y, z, r, color, sides = 18) {
  const ring = (x) => Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    return [x, y + Math.sin(a) * r, z + Math.cos(a) * r];
  });
  const a = ring(x1);
  const b = ring(x2);
  const center = [(x1 + x2) / 2, y, z];
  const faces = a.map((_, i) => [a[i], a[(i + 1) % sides], b[(i + 1) % sides], b[i]]);
  return [...faces, a, b].map((pts) => ({ pts, color, center }));
}

function motorFaces(m, [x, z], time) {
  const shaky = m.limits.vibration;
  const shake = m.vibration > shaky.warning ? Math.sin(time * 70) * (m.vibration > shaky.critical ? 0.07 : 0.035) : 0;
  const body = COLORS[m.status];
  const ox = x + shake;
  const base = box(x, 0.1, z, 3.6, 0.2, 2, '#334155');
  const parts = [
    ...box(ox - 0.8, 0.42, z, 0.35, 0.44, 1.3, '#475569'),
    ...box(ox + 0.7, 0.42, z, 0.35, 0.44, 1.3, '#475569'),
    ...cylinder(ox - 1.55, ox - 1.15, 1.3, z, 0.62, '#64748b'),
    // body: thick and thin slices make the cooling fins
    ...Array.from({ length: 11 }, (_, i) => cylinder(ox - 1.15 + i * 0.2, ox - 0.95 + i * 0.2, 1.3, z, i % 2 ? 0.8 : 0.7, body)).flat(),
    ...cylinder(ox + 1.05, ox + 1.25, 1.3, z, 0.55, '#64748b'),
    ...cylinder(ox + 1.25, ox + 1.75, 1.3, z, 0.16, '#cbd5e1'),
    ...box(ox - 0.35, 2.22, z, 0.75, 0.34, 0.7, '#64748b'),
    // warning lamp: blinks when something is wrong
    ...box(ox + 0.55, 2.25, z, 0.26, 0.3, 0.26, m.status !== 'Healthy' && Math.sin(time * 9) > 0 ? '#ffffff' : body),
  ];
  // two crossed blades turn around the shaft
  for (let k = 0; k < 4; k++) {
    const a = time * 9 + (k * Math.PI) / 2;
    const s = [Math.sin(a), Math.cos(a)];
    const side = [Math.cos(a) * 0.12, -Math.sin(a) * 0.12];
    const at = (r, n) => [ox + 1.66, 1.3 + s[0] * r + side[0] * n, z + s[1] * r + side[1] * n];
    parts.push({ pts: [at(0.1, -1), at(0.62, -1), at(0.62, 1), at(0.1, 1)], color: '#94a3b8' });
  }
  return { base, parts };
}

// The repair robot, standing at [x, z]
function robotFaces(x, z, time, phase) {
  const moving = phase === 'going' || phase === 'returning';
  const bob = moving ? Math.abs(Math.sin(time * 10)) * 0.08 : 0;
  const arm = phase === 'working' ? Math.sin(time * 14) * 0.25 : 0;
  return [
    ...box(x - 0.22, 0.3 + (moving ? Math.max(0, Math.sin(time * 10)) * 0.12 : 0), z, 0.26, 0.6, 0.34, '#475569'),
    ...box(x + 0.22, 0.3 + (moving ? Math.max(0, -Math.sin(time * 10)) * 0.12 : 0), z, 0.26, 0.6, 0.34, '#475569'),
    ...box(x, 1.05 + bob, z, 0.85, 0.85, 0.55, '#38bdf8'),
    ...box(x, 1.8 + bob, z, 0.55, 0.45, 0.5, '#e2e8f0'),
    ...box(x, 1.83 + bob, z + 0.27, 0.36, 0.1, 0.06, '#0f172a'),
    ...box(x, 2.1 + bob, z, 0.62, 0.16, 0.58, '#facc15'), // safety helmet
    ...box(x - 0.55, 1.1 + bob + arm, z, 0.2, 0.7, 0.22, '#0ea5e9'),
    ...box(x + 0.55, 1.1 + bob - arm, z, 0.2, 0.7, 0.22, '#0ea5e9'),
  ];
}

// Where the robot should be right now: home is the middle of the floor
function robotGoal(robot, motors) {
  if (!robot.target) return [0, 0];
  const [x, z] = SPOTS[motors.findIndex((m) => m.id === robot.target)];
  const stand = [x * 0.33, z]; // beside the motor
  const p = robot.phase === 'working' ? 1 : robot.phase === 'returning' ? 1 - robot.progress : robot.progress;
  return [stand[0] * p, stand[1] * p];
}

function shade(hex, light) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.min(255, Math.round(v * light));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

function draw(canvas, motors, view, selected, time, robot) {
  const ratio = window.devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * ratio)) {
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const [cy, sy, cp, sp] = [Math.cos(view.yaw), Math.sin(view.yaw), Math.cos(view.pitch), Math.sin(view.pitch)];
  // glide towards the motor we want to look at
  view.target = view.target.map((v, k) => v + (view.goal[k] - v) * 0.08);
  if (view.goalDist) {
    view.dist += (view.goalDist - view.dist) * 0.08;
    if (Math.abs(view.goalDist - view.dist) < 0.05) view.goalDist = null;
  }

  // world point -> camera point [right, up, distance]
  const camera = ([x, y, z]) => {
    const [dx, dz] = [x - view.target[0], z - view.target[1]];
    const rx = dx * cy - dz * sy;
    const rz = dx * sy + dz * cy;
    const yy = y - 0.8;
    return [rx, yy * cp + rz * sp, view.dist + rz * cp - yy * sp];
  };
  const focal = Math.min(W * 1.15, H * 1.7);
  const screen = ([x, y, d]) => [W / 2 + (x * focal) / d, H * 0.56 - (y * focal) / d];
  const project = (p) => screen(camera(p));
  const path = (points) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };

  // floor grid
  ctx.strokeStyle = '#1e2b4a';
  ctx.lineWidth = 1;
  for (let i = -7; i <= 7; i++) {
    for (const [a, b] of [[[i, 0, -5], [i, 0, 5]], [[-7, 0, (i * 5) / 7], [7, 0, (i * 5) / 7]]]) {
      ctx.beginPath();
      ctx.moveTo(...project(a));
      ctx.lineTo(...project(b));
      ctx.stroke();
    }
  }

  const paint = (faces) => {
    const ready = faces.map((f) => {
      const c = f.pts.map(camera);
      const mid = [0, 1, 2].map((k) => c.reduce((s, p) => s + p[k], 0) / c.length);
      const u = c[1].map((v, k) => v - c[0][k]);
      const w = c[2].map((v, k) => v - c[0][k]);
      let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...n) || 1;
      n = n.map((v) => v / len);
      // make the normal point away from the solid
      if (f.center) {
        const o = camera(f.center);
        if (n.reduce((s, v, k) => s + v * (mid[k] - o[k]), 0) < 0) n = n.map((v) => -v);
      }
      // cz < 0 means the face looks towards the camera (camera distance grows away from us)
      const facing = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2];
      const light = 0.55 + 0.55 * Math.max(0, -0.35 * n[0] + 0.75 * n[1] - 0.55 * n[2]);
      return { f, c, depth: Math.hypot(...mid), light, hidden: f.center && facing > 0 };
    });
    ready.filter((r) => !r.hidden).sort((a, b) => b.depth - a.depth).forEach(({ f, c, light }) => {
      path(c.map(screen));
      ctx.fillStyle = ctx.strokeStyle = shade(f.color, light);
      ctx.fill();
      ctx.stroke();
    });
  };

  // far motors first, so near ones cover them
  const goal = robotGoal(robot, motors);
  view.robot = view.robot.map((v, k) => v + (goal[k] - v) * 0.06); // smooth walking
  const far = ([x, z]) => camera([x, 1, z])[2];
  const order = [...motors.map((m, i) => i), 'robot'].sort((a, b) => far(b === 'robot' ? view.robot : SPOTS[b]) - far(a === 'robot' ? view.robot : SPOTS[a]));
  for (const i of order) {
    if (i === 'robot') {
      paint(robotFaces(view.robot[0], view.robot[1], time, robot.phase));
      continue;
    }
    const m = motors[i];
    const [x, z] = SPOTS[i];
    // a switched-off motor stands still
    const { base, parts } = motorFaces(m, SPOTS[i], m.off ? 0 : time + i);
    paint(base);
    if (m.id === selected) {
      path([[x - 2.1, 0, z - 1.3], [x + 2.1, 0, z - 1.3], [x + 2.1, 0, z + 1.3], [x - 2.1, 0, z + 1.3]].map(project));
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    paint(parts);
    // smoke
    const puffs = m.temperature > m.limits.temperature.critical ? 14 : m.temperature > m.limits.temperature.warning ? 6 : 0;
    for (let k = 0; k < puffs; k++) {
      const age = (time * 0.45 + k / puffs) % 1;
      const p = camera([x - 0.9 + ((k * 7) % 10) * 0.2 + age * 0.5, 2.2 + age * 2, z]);
      ctx.fillStyle = `rgba(203,213,225,${0.5 * (1 - age)})`;
      ctx.beginPath();
      ctx.arc(...screen(p), ((0.14 + age * 0.35) * focal) / p[2], 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // sparks and a progress bar while the robot is repairing
  if (robot.phase === 'working') {
    const [x, z] = SPOTS[motors.findIndex((m) => m.id === robot.target)];
    const side = x > 0 ? -1 : 1; // the side of the motor facing the robot
    const [px, py] = project([x + side * 1.3, 1.3, z]);
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2;
    for (let k = 0; k < 9; k++) {
      const a = k * 0.7 + time * 13;
      const r = 8 + ((k * 7 + time * 60) % 22);
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(a) * r, py + Math.sin(a) * r);
      ctx.lineTo(px + Math.cos(a) * (r + 7), py + Math.sin(a) * (r + 7));
      ctx.stroke();
    }
    const [bx, by] = project([view.robot[0], 2.7, view.robot[1]]);
    ctx.fillStyle = 'rgba(10,16,32,0.9)';
    ctx.fillRect(bx - 55, by - 26, 110, 30);
    ctx.fillStyle = '#e8eefc';
    ctx.textAlign = 'center';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText(`Repairing ${Math.round(robot.progress * 100)}%`, bx, by - 12);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(bx - 45, by - 6, 90 * robot.progress, 5);
  }

  // name tags, remembered so that clicks can find them
  view.hits = motors.map((m, i) => {
    const [x, z] = SPOTS[i];
    const [px, py] = project([x, 3.4, z]);
    ctx.fillStyle = 'rgba(10,16,32,0.9)';
    ctx.strokeStyle = COLORS[m.status];
    ctx.lineWidth = m.status === 'Healthy' ? 1 : 3;
    ctx.beginPath();
    ctx.roundRect(px - 66, py - 40, 132, 42, 8);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8eefc';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(`${m.status === 'Healthy' ? '' : '⚠ '}${m.name}`, px, py - 23);
    ctx.fillStyle = COLORS[m.status];
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(`${m.temperature}°C · ${m.vibration} mm/s`, px, py - 7);
    return { id: m.id, points: [[px, py - 20], project([x, 1.3, z])] };
  });
}

/* ---------- gauges, charts, calculations ---------- */
const level = (v, { warning, critical }) => (v > critical ? COLORS.Critical : v > warning ? COLORS.Warning : COLORS.Healthy);

function Gauge({ name, value, unit, max, color }) {
  const percent = Math.max(0, Math.min(value / max, 1)) * 100;
  const arc = 'M 20 100 A 80 80 0 0 1 180 100';
  return (
    <div style={{ ...panel, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <p style={{ color: '#8fa3c7', fontSize: 14 }}>{name}</p>
      <svg viewBox="0 0 200 120" style={{ width: '100%', maxWidth: 220 }}>
        <path d={arc} fill="none" stroke="#22304d" strokeWidth="16" />
        <path d={arc} fill="none" stroke={color} strokeWidth="16" pathLength="100"
          strokeDasharray={`${percent} 100`} style={{ transition: 'stroke-dasharray 0.8s' }} />
        <text x="100" y="95" textAnchor="middle" fill={color} fontSize="30" fontWeight="700">{value}</text>
        <text x="100" y="115" textAnchor="middle" fill="#8fa3c7" fontSize="12">{unit}</text>
      </svg>
    </div>
  );
}

function Chart({ title, values, max, limit, color }) {
  const x = (i) => (values.length > 1 ? (i * 600) / (values.length - 1) : 0);
  const y = (v) => 200 - (Math.min(v, max) / max) * 200;
  const line = values.map((v, i) => `${x(i)},${y(v)}`).join(' ');

  return (
    <div style={panel}>
      <p style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
        <b>{title}</b>
        {limit && <span style={{ color: '#8fa3c7' }}>Danger: {limit}</span>}
      </p>
      <svg viewBox="0 0 600 200" style={{ width: '100%', display: 'block' }}>
        {[50, 100, 150].map((g) => <line key={g} x1="0" x2="600" y1={g} y2={g} stroke="#22304d" />)}
        <polygon points={`0,200 ${line} ${x(values.length - 1)},200`} fill={color} opacity="0.18" />
        <polyline points={line} fill="none" stroke={color} strokeWidth="3" />
        {limit && <line x1="0" x2="600" y1={y(limit)} y2={y(limit)} stroke={COLORS.Critical} strokeWidth="2" strokeDasharray="8" />}
      </svg>
      <p style={{ display: 'flex', justifyContent: 'space-between', color: '#8fa3c7', fontSize: 12 }}>
        <span>30 sec ago</span><span>Now</span>
      </p>
    </div>
  );
}

/* ---------- sounds ---------- */
// Builds a buzzing motor sound and returns a function that stops it
function startBuzz(ctx, strong) {
  const tone = ctx.createOscillator(); // the hum
  tone.type = 'sawtooth';
  tone.frequency.value = strong ? 120 : 90;

  const volume = ctx.createGain();
  volume.gain.value = strong ? 0.2 : 0.1;

  const wobble = ctx.createOscillator(); // makes the volume go up and down
  wobble.type = 'square';
  wobble.frequency.value = strong ? 22 : 12;
  const depth = ctx.createGain();
  depth.gain.value = volume.gain.value * 0.8;
  wobble.connect(depth).connect(volume.gain);

  tone.connect(volume).connect(ctx.destination);
  tone.start();
  wobble.start();
  return () => {
    tone.stop();
    wobble.stop();
    volume.disconnect();
  };
}


function startAlarm(ctx) {
  const tone = ctx.createOscillator();
  tone.type = 'square';
  tone.frequency.value = 650;
  const sweep = ctx.createOscillator();
  sweep.type = 'sawtooth';
  sweep.frequency.value = 1.5;
  const range = ctx.createGain();
  range.gain.value = 250;
  sweep.connect(range).connect(tone.frequency);
  const volume = ctx.createGain();
  volume.gain.value = 0.12;
  tone.connect(volume).connect(ctx.destination);
  tone.start();
  sweep.start();
  return () => {
    tone.stop();
    sweep.stop();
    volume.disconnect();
  };
}

/* ---------- the page ---------- */
export default function Factory() {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(1);
  const [soundOn, setSoundOn] = useState(false);
  const [silenced, setSilenced] = useState([]); // motors whose alarm was acknowledged
  const canvas = useRef(null);
  const audio = useRef(null);
  const view = useRef({ yaw: -0.5, pitch: 0.55, dist: 15.5, target: [0, 0], goal: [0, 0], goalDist: null, robot: [0, 0], hits: [] });
  const live = useRef({});
  useEffect(() => {
    live.current = { motors: data?.motors, selected, robot: data?.robot };
  });
  const [message, setMessage] = useState(''); // result of the last button press
  useEffect(() => {
    const hide = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(hide);
  }, [message]);

  const update = (d) => {
    setData(d);
    // once a motor is no longer critical, its alarm may ring again
    setSilenced((s) => s.filter((id) => d.motors.find((m) => m.id === id)?.status === 'Critical'));
  };
  const [offline, setOffline] = useState(false);
  const polling = useRef(false);
  const load = () => {
    if (polling.current) return; // never let an older answer arrive after a newer one
    polling.current = true;
    fetch(API)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`error ${r.status}`))))
      .then((d) => { update(d); setOffline(false); })
      .catch(() => setOffline(true))
      .finally(() => { polling.current = false; });
  };
  // Send a command for a work order or the maintenance mode, then read the new state
  const command = async (path, body) => {
    try {
      const res = await fetch(`${API.replace('/factory', '')}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const reply = await res.json();
      setMessage(res.ok ? 'Done.' : reply.error || `Backend refused the command (error ${res.status})`);
      load();
    } catch (err) {
      setMessage(`Could not reach the backend: ${err.message}`);
    }
  };

  // Send a command and write on the screen what happened
  const send = async (path, body) => {
    setMessage('Sending...');
    try {
      const res = await fetch(`${API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const reply = await res.json();
      if (!res.ok) return setMessage(reply.error || `Backend refused the command (error ${res.status})`);
      update(reply);
      setMessage(body.fault === null ? 'Robot called.' : 'Done. Watch for a few seconds.');
    } catch (err) {
      setMessage(`Could not reach the backend: ${err.message}`);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 1000);
    return () => clearInterval(timer);
  }, []);

  // redraw the 3D view about 60 times a second
  useEffect(() => {
    let frame;
    const loop = (ms) => {
      const { motors, selected: sel, robot } = live.current;
      if (canvas.current && motors && robot) draw(canvas.current, motors, view.current, sel, ms / 1000, robot);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  const alarm = !!data?.motors.some((m) => m.status === 'Critical' && !silenced.includes(m.id));
  useEffect(() => {
    if (!soundOn || !alarm) return;
    return startAlarm(audio.current);
  }, [soundOn, alarm]);

  // motor buzz follows the worst vibration in the factory
  const buzz = data?.motors.some((m) => m.vibration > m.limits.vibration.critical) ? 2
    : data?.motors.some((m) => m.vibration > m.limits.vibration.warning) ? 1 : 0;
  useEffect(() => {
    if (!soundOn || buzz === 0) return;
    return startBuzz(audio.current, buzz === 2);
  }, [soundOn, buzz]);

  const toggleSound = () => {
    if (!audio.current) audio.current = new AudioContext();
    audio.current.resume();
    setSoundOn(!soundOn);
  };

  // drag = rotate, click = select a motor
  const down = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    view.current.drag = { x: e.clientX, y: e.clientY, moved: 0 };
  };
  const move = (e) => {
    const v = view.current;
    if (!v.drag) return;
    const dx = e.clientX - v.drag.x;
    const dy = e.clientY - v.drag.y;
    v.yaw += dx * 0.008;
    v.pitch = Math.max(0.2, Math.min(1.3, v.pitch + dy * 0.006));
    v.drag = { x: e.clientX, y: e.clientY, moved: v.drag.moved + Math.abs(dx) + Math.abs(dy) };
  };
  const up = (e) => {
    const v = view.current;
    if (v.drag && v.drag.moved < 5) {
      const r = e.currentTarget.getBoundingClientRect();
      const [mx, my] = [e.clientX - r.left, e.clientY - r.top];
      const near = v.hits
        .map((h) => ({ id: h.id, d: Math.min(...h.points.map(([x, y]) => Math.hypot(x - mx, y - my))) }))
        .sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 80) setSelected(near.id);
    }
    v.drag = null;
  };
  const zoom = (step) => {
    view.current.goalDist = null;
    view.current.dist = Math.max(8, Math.min(24, view.current.dist + step));
  };
  // move the camera close to one motor
  const focus = (id) => {
    setSelected(id);
    view.current.goal = SPOTS[data.motors.findIndex((m) => m.id === id)];
    view.current.goalDist = 10.5;
    canvas.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const showAll = () => {
    view.current.goal = [0, 0];
    view.current.goalDist = 15.5;
  };

  const page = { minHeight: '100vh', background: '#0a1020', color: '#e8eefc', fontFamily: 'system-ui, sans-serif', padding: 20 };
  const btn = (bg) => ({ background: bg, color: 'white', border: 'none', borderRadius: 10, padding: '10px 16px', fontWeight: 600, cursor: 'pointer' });
  if (!data) return <main style={page}>{offline ? 'Data not available. Is the backend running?' : 'Loading...'}</main>;

  const motor = data.motors.find((m) => m.id === selected);
  const problems = data.motors.filter((m) => m.status !== 'Healthy');
  const critical = data.motors.find((m) => m.status === 'Critical' && !silenced.includes(m.id));
  const booked = (id) => data.robot.queue.includes(id) || (data.robot.target === id && data.robot.phase !== 'returning');
  const series = (key) => motor.history.map((h) => h[key]);
  const { health, limits, predictions } = motor; // all calculated by the backend
  const { robot } = data;
  const nameOf = (id) => data.motors.find((m) => m.id === id)?.name;
  const robotText = {
    idle: 'waiting for a job',
    going: `walking to ${nameOf(robot.target)}`,
    working: `repairing ${nameOf(robot.target)} (${Math.round(robot.progress * 100)}%)`,
    returning: 'coming back',
  }[robot.phase];

  return (
    <main style={page}>
      {critical && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 10 }}>
          <div role="alertdialog" style={{ ...panel, border: `3px solid ${COLORS.Critical}`, textAlign: 'center', maxWidth: 480 }}>
            <h2 style={{ fontSize: 32, color: COLORS.Critical }}>⚠ WARNING: {critical.name}</h2>
            {critical.temperature > critical.limits.temperature.critical && <p style={{ fontSize: 20 }}>Overheating: {critical.temperature} °C</p>}
            {critical.vibration > critical.limits.vibration.critical && <p style={{ fontSize: 20 }}>Abnormal vibration: {critical.vibration} mm/s</p>}
            <p style={{ color: COLORS.Warning, fontWeight: 700, margin: '12px 0 20px' }}>MAINTENANCE REQUIRED</p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              {!booked(critical.id) && (
                <button style={btn('#16a34a')} onClick={() => { setSilenced([...silenced, critical.id]); focus(critical.id); send('fault', { id: critical.id, fault: null }); }}>🔧 Send robot</button>
              )}
              <button style={btn('#dc2626')} onClick={() => setSilenced([...silenced, critical.id])}>Acknowledge</button>
            </div>
          </div>
        </div>
      )}
      {message && (
        <div role="status" style={{ ...panel, position: 'fixed', right: 20, bottom: 20, zIndex: 20, maxWidth: 340, borderColor: '#38bdf8' }}>🔔 {message}</div>
      )}
      <div style={{ maxWidth: 1300, margin: '0 auto' }}>
        {offline && <div role="alert" style={{ ...panel, marginBottom: 10, borderColor: COLORS.Warning, color: COLORS.Warning }}>⚠ Connection to the backend lost. Showing the last values.</div>}
        <header style={{ ...panel, display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h1 style={{ fontSize: 24 }}>Motor Digital Twin · Smart Factory Monitor</h1>
            <p style={{ color: '#8fa3c7' }}>Simulated data. Drag to rotate, click a motor to control it.</p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button style={btn(data.auto ? '#2563eb' : '#334155')} onClick={() => send('auto', {})}>Auto faults: {data.auto ? 'on' : 'off'}</button>
            <button style={btn('#475569')} onClick={toggleSound}>{soundOn ? '🔊 Sound on' : '🔇 Sound off'}</button>
          </div>
        </header>

        {problems.map((m) => (
          <div key={m.id} role="alert" style={{ ...panel, marginTop: 10, borderColor: COLORS[m.status], display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <b style={{ color: COLORS[m.status] }}>⚠ {m.name}: {m.status}</b>
            <span style={{ flex: 1 }}>
              {m.issues.join('. ')}
            </span>
            <button style={btn('#334155')} onClick={() => focus(m.id)}>View</button>
          </div>
        ))}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 14 }}>
          <div style={{ ...panel, flex: '3 1 560px', padding: 0, position: 'relative' }}>
            <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up}
              style={{ width: '100%', height: 540, display: 'block', cursor: 'grab', touchAction: 'none' }} />
            <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 8 }}>
              <button style={btn('#334155')} onClick={showAll}>Show all</button>
              <button aria-label="Zoom in" style={btn('#334155')} onClick={() => zoom(-2)}>＋</button>
              <button aria-label="Zoom out" style={btn('#334155')} onClick={() => zoom(2)}>－</button>
            </div>
          </div>

          <aside style={{ ...panel, flex: '1 1 260px' }}>
            <h2 style={{ fontSize: 20 }}>{motor.name}</h2>
            <p style={{ color: COLORS[motor.status], fontWeight: 700 }}>● {motor.status}</p>
            <Gauge name="Machine health" value={health} unit="out of 100" max={100} color={health > 60 ? COLORS.Healthy : health > 30 ? COLORS.Warning : COLORS.Critical} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              <button style={btn('#dc2626')} onClick={() => send('fault', { id: motor.id, fault: 'overheat' })}>Overheat</button>
              <button style={btn('#d97706')} onClick={() => send('fault', { id: motor.id, fault: 'vibration' })}>Vibration</button>
              <button style={btn('#16a34a')} onClick={() => send('fault', { id: motor.id, fault: null })}>🔧 Send robot to repair</button>
            </div>
            <p style={{ color: '#8fa3c7', fontSize: 13 }}>Command running on this motor: <b style={{ color: '#e8eefc' }}>{motor.fault || 'none'}</b></p>
            <p style={{ color: '#38bdf8', marginTop: 12, fontWeight: 600 }}>🤖 Robot: {robotText}</p>
            {robot.queue.length > 0 && <p style={{ color: '#8fa3c7', fontSize: 13 }}>Waiting: {robot.queue.map(nameOf).join(', ')}</p>}
          </aside>
        </div>

        <h2 style={{ fontSize: 20, marginTop: 24 }}>{motor.name}: live dashboard</h2>
        {predictions.map(({ metric: name, seconds: sec }) => (
          <div key={name} style={{ ...panel, marginTop: 10, borderColor: COLORS.Warning, color: COLORS.Warning }}>
            ⚠ {motor.name} {name} will reach critical level in approximately {sec} seconds
          </div>
        ))}
        <section style={grid(220)}>
          <Gauge name="Temperature" value={motor.temperature} unit="°C" max={110} color={level(motor.temperature, limits.temperature)} />
          <Gauge name="Vibration" value={motor.vibration} unit="mm/s" max={10} color={level(motor.vibration, limits.vibration)} />
          <Gauge name="Speed" value={motor.rpm} unit="RPM" max={2000} color="#38bdf8" />
          <Gauge name="Current" value={motor.current} unit="A" max={10} color="#a78bfa" />
        </section>
        <section style={grid(340)}>
          <Chart title="Temperature (°C)" values={series('temperature')} max={110} limit={limits.temperature.critical} color="#fb923c" />
          <Chart title="Vibration (mm/s)" values={series('vibration')} max={10} limit={limits.vibration.critical} color="#38bdf8" />
          <Chart title="Current (A)" values={series('current')} max={10} color="#a78bfa" />
        </section>

        <WorkOrders data={data} command={command} panel={panel} btn={btn} colors={COLORS} />

        <section style={{ ...panel, marginTop: 14 }}>
          <b>Recent alerts</b>
          {data.alerts.length === 0 && <p style={{ color: '#8fa3c7' }}>No alerts yet</p>}
          {data.alerts.slice(0, 6).map((a) => (
            <p key={a.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 14, padding: '8px 0', borderBottom: '1px solid #22304d' }}>
              <b style={{ color: COLORS[a.severity], width: 70 }}>{a.severity}</b>
              <b style={{ width: 100 }}>{a.motor}</b>
              <span style={{ flex: 1 }}>{a.message}</span>
              <span style={{ color: '#8fa3c7' }}>{new Date(a.time).toLocaleTimeString()}</span>
            </p>
          ))}
        </section>
      </div>
    </main>
  );
}