'use client';
import { useEffect, useRef, useState } from 'react';

const API = 'http://localhost:5000/api';
const COLORS = { Healthy: '#22c55e', Warning: '#f59e0b', Critical: '#ef4444' };
const panel = { background: '#111a2e', border: '1px solid #22304d', borderRadius: 16, padding: 20 };
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 16, marginTop: 16 });
const level = (v, warn, crit) => (v > crit ? COLORS.Critical : v > warn ? COLORS.Warning : COLORS.Healthy);

const css = `
@keyframes smoke {
  0% { opacity: 0; transform: translateY(0) scale(0.4); }
  20% { opacity: 0.8; }
  100% { opacity: 0; transform: translate(30px,-90px) scale(2); }
}
@keyframes slide { from { opacity: 0; transform: translateX(40px); } }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes shake { 0%,100% { transform: translate(0,0); } 25% { transform: translate(-4px,2px); } 75% { transform: translate(4px,-2px); } }
@keyframes pulse { 50% { box-shadow: 0 0 60px #ef4444; } }
`;

// One entry per mode: button label, color and notification text
const MODES = {
  overheat: { label: 'Overheat', color: '#dc2626', note: 'The motor is now running in OVERHEAT mode' },
  vibration: { label: 'Vibration', color: '#d97706', note: 'The motor is now running in HIGH VIBRATION mode' },
  normal: { label: 'Repair', color: '#16a34a', note: 'The motor is now running in NORMAL (repaired) mode' },
  auto: { label: 'Auto Demo', color: '#2563eb', note: 'AUTO DEMO is running: faults change automatically' },
};

function secondsToLimit(values, limit, minRise) {
  const last = values.slice(-6);
  const n = last.length;
  const midX = (n - 1) / 2;
  const midY = last.reduce((a, b) => a + b, 0) / n;
  const top = last.reduce((s, v, i) => s + (i - midX) * (v - midY), 0);
  const bottom = last.reduce((s, _, i) => s + (i - midX) ** 2, 0);
  const rise = top / bottom;
  const now = values.at(-1);
  if (now >= limit || !(rise > minRise)) return null;
  return Math.ceil((limit - now) / rise) * 2;
}

// Converts a sensor value to a 0-100 score using [value, score] points
function score(v, points) {
  if (v <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    if (v <= x2) return y1 + ((v - x1) / (x2 - x1)) * (y2 - y1);
  }
  return points.at(-1)[1];
}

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

// Ship-style "whoop whoop" alarm, returns a function that stops it
function startAlarm(ctx) {
  const tone = ctx.createOscillator();
  tone.type = 'square';
  tone.frequency.value = 650;

  const sweep = ctx.createOscillator(); // moves the pitch up again and again
  sweep.type = 'sawtooth';
  sweep.frequency.value = 1.5; // whoops per second
  const range = ctx.createGain();
  range.gain.value = 250; // pitch goes from 400 to 900 Hz
  sweep.connect(range).connect(tone.frequency);

  const volume = ctx.createGain();
  volume.gain.value = 0.15;
  tone.connect(volume).connect(ctx.destination);
  tone.start();
  sweep.start();
  return () => {
    tone.stop();
    sweep.stop();
    volume.disconnect();
  };
}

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

function Motor({ temperature, vibration, rpm }) {
  const body = level(temperature, 75, 90);
  const shaking = vibration > 4 ? `shake ${vibration > 6 ? 0.12 : 0.25}s linear infinite` : 'none';
  const puffs = temperature > 90 ? 12 : temperature > 75 ? 5 : 0; // hotter = more smoke
  return (
    <div style={panel}>
      <b>Live motor twin</b>
      <svg viewBox="0 -60 420 300" style={{ width: '100%', display: 'block' }}>
        <rect x="60" y="205" width="300" height="14" rx="4" fill="#334155" />
        <g style={{ animation: shaking }}>
          <rect x="120" y="180" width="30" height="28" fill="#475569" />
          <rect x="250" y="180" width="30" height="28" fill="#475569" />
          <rect x="90" y="60" width="220" height="125" rx="18" fill={body} style={{ transition: 'fill 1s' }} />
          {[115, 140, 165, 190, 215, 240, 265].map((x) => <rect key={x} x={x} y="68" width="8" height="109" rx="4" fill="#000" opacity="0.25" />)}
          <rect x="165" y="35" width="70" height="28" rx="6" fill="#64748b" />
          <rect x="310" y="112" width="42" height="22" fill="#cbd5e1" />
          <g style={{ animation: rpm > 0 ? 'spin 0.8s linear infinite' : 'none', transformOrigin: '372px 123px' }}>
            <circle cx="372" cy="123" r="30" fill="#94a3b8" />
            <path d="M372 93 V153 M342 123 H402" stroke="#0a1020" strokeWidth="7" />
          </g>
          <rect x="62" y="75" width="30" height="96" rx="8" fill="#64748b" />
        </g>
        {Array.from({ length: puffs }, (_, i) => (
          <circle key={i} cx={120 + ((i * 67) % 170)} cy="55" r="14" fill="#cbd5e1" opacity="0"
            style={{ animation: `smoke 2.4s ease-out ${(i * 2.4) / puffs}s infinite`, transformBox: 'fill-box', transformOrigin: 'center' }} />
        ))}
      </svg>
      <p style={{ color: '#8fa3c7', fontSize: 13 }}>Body color shows temperature. Smoke means overheating. The motor shakes when vibration is high.</p>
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
        <span>1 min ago</span><span>Now</span>
      </p>
    </div>
  );
}

export default function Home() {
  const [data, setData] = useState(null);
  const [closed, setClosed] = useState(false); // has the user closed the popup?

  useEffect(() => {
    const load = () =>
      fetch(`${API}/dashboard`)
        .then((res) => res.json())
        .then((d) => {
          setData(d);
          if (d.readings.at(-1)?.status !== 'Critical') setClosed(false);
        })
        .catch(() => setData(null));
    load();
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, []);

  // The backend tells which mode is running
  const mode = data ? (data.auto ? 'auto' : data.machine.fault || 'normal') : null;
  const [toast, setToast] = useState(null); // the toast on screen, null = none

  // Every new toast hides itself after 4 seconds
  useEffect(() => {
    if (!toast) return;
    const hide = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(hide);
  }, [toast]);

  const audio = useRef(null);
  const [soundOn, setSoundOn] = useState(false);
  const shake = data?.readings.at(-1)?.vibration ?? 0;
  const buzz = shake > 6 ? 2 : shake > 4 ? 1 : 0; // same limits as the motor animation

  // Start or stop the sound when the vibration level changes
  useEffect(() => {
    if (!soundOn || buzz === 0) return;
    return startBuzz(audio.current, buzz === 2);
  }, [soundOn, buzz]);

  // The alarm plays while the WARNING popup is on screen
  const alarm = data?.readings.at(-1)?.status === 'Critical' && !closed;
  useEffect(() => {
    if (!soundOn || !alarm) return;
    return startAlarm(audio.current);
  }, [soundOn, alarm]);

  // Browsers only allow sound after a click
  const toggleSound = () => {
    if (!audio.current) audio.current = new AudioContext();
    audio.current.resume();
    setSoundOn(!soundOn);
  };

  const send = (path, body) =>
    fetch(`${API}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const page = { minHeight: '100vh', background: '#0a1020', color: '#e8eefc', fontFamily: 'system-ui, sans-serif', padding: 24 };
  const latest = data?.readings.at(-1);
  if (!latest) return <main style={page}>Data not available...</main>;

  const { temperature, vibration, rpm, current, status } = latest;
  const color = COLORS[status];
  const series = (key) => data.readings.map((r) => r[key]);
  const btn = (bg) => ({ background: bg, color: 'white', border: 'none', borderRadius: 10, padding: '12px 24px', fontWeight: 600, cursor: 'pointer' });
  // Send the command, then show a toast if the backend accepted it
  const choose = async (key) => {
    const res = key === 'auto' ? await send('auto', {}) : await send('fault', { fault: key === 'normal' ? null : key });
    if (res.ok) setToast({ key }); // a new object restarts the 4 second timer
  };
  const predictions = [
    ['Temperature', secondsToLimit(series('temperature'), 90, 0.4)],
    ['Vibration', secondsToLimit(series('vibration'), 6, 0.15)],
  ].filter(([, sec]) => sec !== null);

  // The worst sensor decides the health score
  const health = Math.round(Math.min(
    score(temperature, [[55, 100], [75, 60], [90, 30], [100, 0]]),
    score(vibration, [[2, 100], [4, 60], [6, 30], [8, 0]]),
  ));

  return (
    <main style={page}>
      <style>{css}</style>

      {toast && (
        <div role="status" style={{ ...panel, position: 'fixed', top: 20, margin: '0 auto', maxWidth: 360, zIndex: 20, display: 'flex', alignItems: 'center', gap: 12,
          border: `2px solid ${MODES[toast.key].color}`, boxShadow: '0 10px 30px rgba(0,0,0,0.5)', animation: 'slide 0.4s ease' }}>
          <span style={{ fontWeight: 600 }}>🔔 {MODES[toast.key].note}</span>
          <button aria-label="Close" onClick={() => setToast(null)}
            style={{ background: 'none', border: 'none', color: '#8fa3c7', fontSize: 22, cursor: 'pointer' }}>×</button>
        </div>
      )}

      {alarm && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 10 }}>
          <div style={{ ...panel, border: `3px solid ${COLORS.Critical}`, textAlign: 'center', maxWidth: 480, animation: 'pulse 1s infinite' }}>
            <h2 style={{ fontSize: 34, color: COLORS.Critical }}>⚠ WARNING</h2>
            {temperature > 90 && <p style={{ fontSize: 20 }}>Overheating detected: {temperature} °C</p>}
            {vibration > 6 && <p style={{ fontSize: 20 }}>Abnormal vibration detected: {vibration} mm/s</p>}
            <p style={{ color: COLORS.Warning, fontWeight: 700, margin: '12px 0 20px' }}>MAINTENANCE REQUIRED</p>
            <button style={btn('#dc2626')} onClick={() => setClosed(true)}>Acknowledge</button>
          </div>
        </div>
      )}

      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        <header style={{ ...panel, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 26 }}>Motor Digital Twin</h1>
            <p style={{ color: '#8fa3c7' }}>Simulated fault monitor, live every 2 seconds</p>
          </div>
          <span style={{ border: `2px solid ${color}`, color, borderRadius: 999, padding: '8px 22px', fontWeight: 700, fontSize: 18 }}>
            ● {status}
          </span>
        </header>

        {predictions.map(([name, sec]) => (
          <div key={name} style={{ ...panel, marginTop: 16, borderColor: COLORS.Warning, color: COLORS.Warning }}>
            ⚠ {name} will reach critical level in approximately {sec} seconds
          </div>
        ))}

        <section style={grid(360)}>
          <Motor temperature={temperature} vibration={vibration} rpm={rpm} />
          <Gauge name="Machine health" value={health} unit="out of 100" max={100} color={health > 60 ? COLORS.Healthy : health > 30 ? COLORS.Warning : COLORS.Critical} />
        </section>

        <section style={grid(220)}>
          <Gauge name="Temperature" value={temperature} unit="°C" max={110} color={level(temperature, 75, 90)} />
          <Gauge name="Vibration" value={vibration} unit="mm/s" max={10} color={level(vibration, 4, 6)} />
          <Gauge name="Speed" value={rpm} unit="RPM" max={2000} color="#38bdf8" />
          <Gauge name="Current" value={current} unit="A" max={10} color="#a78bfa" />
        </section>

        <section style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
          {Object.entries(MODES).map(([key, m]) => (
            <button key={key} onClick={() => choose(key)}
              style={{ ...btn(m.color), opacity: mode === key ? 1 : 0.35, outline: mode === key ? '3px solid white' : 'none' }}>
              {mode === key ? '● ' : ''}{m.label}
            </button>
          ))}
          <button style={btn('#475569')} onClick={toggleSound}>{soundOn ? '🔊 Sound on' : '🔇 Sound off'}</button>
        </section>

        <section style={grid(340)}>
          <Chart title="Temperature (°C)" values={series('temperature')} max={110} limit={90} color="#fb923c" />
          <Chart title="Vibration (mm/s)" values={series('vibration')} max={10} limit={6} color="#38bdf8" />
          <Chart title="Current (A)" values={series('current')} max={10} color="#a78bfa" />
        </section>

        <section style={{ ...panel, marginTop: 16 }}>
          <b>Recent alerts</b>
          {data.alerts.length === 0 && <p style={{ color: '#8fa3c7' }}>No alerts yet</p>}
          {data.alerts.slice(0, 5).map((a) => (
            <p key={a._id} style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: '10px 0', borderBottom: '1px solid #22304d' }}>
              <b style={{ color: COLORS[a.severity], width: 80 }}>{a.severity}</b>
              <span style={{ flex: 1 }}>{a.message}</span>
              <span style={{ color: '#8fa3c7' }}>{new Date(a.createdAt).toLocaleString()}</span>
            </p>
          ))}
        </section>
      </div>
    </main>
  );
}