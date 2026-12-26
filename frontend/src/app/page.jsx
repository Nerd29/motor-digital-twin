'use client';
import { useEffect, useState } from 'react';

const API = 'http://localhost:5000/api';
const COLORS = { Healthy: '#22c55e', Warning: '#f59e0b', Critical: '#ef4444' };
const panel = { background: '#111a2e', border: '1px solid #22304d', borderRadius: 16, padding: 20 };
const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 16, marginTop: 16 });

// প্রতিটা sensor এর নিজের রং
const level = (v, warn, crit) => (v > crit ? COLORS.Critical : v > warn ? COLORS.Warning : COLORS.Healthy);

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

function Card({ name, value, unit, color }) {
  return (
    <div style={{ ...panel, borderTop: `4px solid ${color}` }}>
      <p style={{ color: '#8fa3c7', fontSize: 14 }}>{name}</p>
      <p style={{ fontSize: 38, fontWeight: 700, color }}>
        {value} <span style={{ fontSize: 16, color: '#8fa3c7' }}>{unit}</span>
      </p>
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
        <span style={{ color: '#8fa3c7' }}>Danger: {limit}</span>
      </p>
      <svg viewBox="0 0 600 200" style={{ width: '100%', display: 'block' }}>
        {[50, 100, 150].map((g) => <line key={g} x1="0" x2="600" y1={g} y2={g} stroke="#22304d" />)}
        <polygon points={`0,200 ${line} ${x(values.length - 1)},200`} fill={color} opacity="0.18" />
        <polyline points={line} fill="none" stroke={color} strokeWidth="3" />
        <line x1="0" x2="600" y1={y(limit)} y2={y(limit)} stroke={COLORS.Critical} strokeWidth="2" strokeDasharray="8" />
      </svg>
      <p style={{ display: 'flex', justifyContent: 'space-between', color: '#8fa3c7', fontSize: 12 }}>
        <span>1 min ago</span><span>Now</span>
      </p>
    </div>
  );
}

export default function Home() {
  const [data, setData] = useState(null);

  useEffect(() => {
    const load = () =>
      fetch(`${API}/dashboard`)
        .then((res) => res.json())
        .then(setData)
        .catch(() => setData(null));
    load();
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, []);

  const send = (path, body) =>
    fetch(`${API}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const page = { minHeight: '100vh', background: '#0a1020', color: '#e8eefc', fontFamily: 'system-ui, sans-serif', padding: 24 };
  const latest = data?.readings.at(-1);
  if (!latest) return <main style={page}>Data not available...</main>;

  const color = COLORS[latest.status];
  const series = (key) => data.readings.map((r) => r[key]);
  const btn = (bg) => ({ background: bg, color: 'white', border: 'none', borderRadius: 10, padding: '12px 24px', fontWeight: 600, cursor: 'pointer' });
    const predictions = [
    ['Temperature', secondsToLimit(series('temperature'), 90, 0.4)],
    ['Vibration', secondsToLimit(series('vibration'), 6, 0.15)],
  ].filter(([, sec]) => sec !== null);

  return (
    <main style={page}>
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        <header style={{ ...panel, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 26 }}>Motor Digital Twin</h1>
            <p style={{ color: '#8fa3c7' }}>Simulated fault monitor, live every 2 seconds</p>
          </div>
          <span style={{ border: `2px solid ${color}`, color, borderRadius: 999, padding: '8px 22px', fontWeight: 700, fontSize: 18 }}>
            ● {latest.status}
          </span>
        </header>


                {predictions.map(([name, sec]) => (
          <div key={name} style={{ ...panel, marginTop: 16, borderColor: COLORS.Warning, color: COLORS.Warning }}>
            ⚠ {name} will reach critical level in approximately {sec} seconds
          </div>
        ))}

        <section style={grid(220)}>
          <Card name="Temperature" value={latest.temperature} unit="°C" color={level(latest.temperature, 75, 90)} />
          <Card name="Vibration" value={latest.vibration} unit="mm/s" color={level(latest.vibration, 4, 6)} />
          <Card name="Speed" value={latest.rpm} unit="RPM" color="#38bdf8" />
          <Card name="Current" value={latest.current} unit="A" color="#a78bfa" />
        </section>

        <section style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
          <button style={btn('#dc2626')} onClick={() => send('fault', { fault: 'overheat' })}>Overheat</button>
          <button style={btn('#d97706')} onClick={() => send('fault', { fault: 'vibration' })}>Vibration</button>
          <button style={btn('#16a34a')} onClick={() => send('fault', { fault: null })}>Repair</button>
          <button style={btn('#2563eb')} onClick={() => send('auto', {})}>Auto Demo</button>
        </section>

        <section style={grid(360)}>
          <Chart title="Temperature (°C)" values={series('temperature')} max={110} limit={90} color="#fb923c" />
          <Chart title="Vibration (mm/s)" values={series('vibration')} max={10} limit={6} color="#38bdf8" />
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