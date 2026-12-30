'use client';

// Work orders and the maintenance mode. The technician buttons here are for local testing:
// the phone app with login comes in Phase 2.
const NEXT = {
  Assigned: ['accept', '✔ Accept'],
  Accepted: ['start', '▶ Start repair'],
  InProgress: ['complete', '✅ Complete repair'],
};

export default function WorkOrders({ data, command, panel, btn, colors }) {
  const { workOrders, mode, technicians, motors } = data;
  const small = (bg) => ({ ...btn(bg), padding: '6px 10px', fontSize: 13 });
  const muted = { color: '#8fa3c7', fontSize: 13 };

  return (
    <section style={{ ...panel, marginTop: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <b style={{ flex: 1 }}>Work orders</b>
        <span style={muted}>Repairs go to:</span>
        {['robot', 'technician'].map((m) => (
          <button key={m} style={small(mode === m ? '#2563eb' : '#334155')} aria-pressed={mode === m} onClick={() => command('maintenance/mode', { mode: m })}>
            {m === 'robot' ? '🤖 Robot' : '👷 Technician'}
          </button>
        ))}
      </div>
      {workOrders.length === 0 && <p style={muted}>No work orders yet</p>}
      {workOrders.slice(0, 8).map((o) => {
        const person = o.assignee?.type === 'technician';
        const step = person && NEXT[o.status];
        const now = motors.find((m) => m.id === o.motorId)?.status; // the motor right now
        return (
          <div key={o.orderId} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '10px 0', borderBottom: '1px solid #22304d' }}>
            <b style={{ width: 100 }}>{o.motor}</b>
            {/* severity of the order = the worst it has been; the motor may have cooled down since */}
            <span style={{ width: 110 }}>
              <span style={{ color: colors[o.severity] }}>Peak: {o.severity}</span>
              {o.status !== 'Closed' && <span style={{ display: 'block', fontSize: 12, color: colors[now] }}>now: {now}</span>}
            </span>
            <b style={{ width: 90, color: o.status === 'Closed' ? colors.Healthy : '#38bdf8' }}>{o.status}</b>
            <span style={{ flex: 1, ...muted }}>
              {o.assignee ? o.assignee.name : o.needsAttention ? 'Robot could not fix it. Assign again.' : 'Waiting for an owner'}
              {o.status === 'Verifying' && o.verification && ` · healthy for ${o.verification.healthySeconds} of ${o.verifySeconds} s`}
              {o.attempts > 0 && ` · failed checks: ${o.attempts}`}
            </span>
            {step && <button style={small('#16a34a')} onClick={() => command(`workorders/${o.orderId}/${step[0]}`, { technicianId: o.assignee.id })}>{step[1]}</button>}
            {person && o.status === 'InProgress' && (
              <button style={small('#475569')} onClick={() => command(`workorders/${o.orderId}/complete`, { technicianId: o.assignee.id, repairSucceeded: false })}>Test a bad repair</button>
            )}
            {(o.status === 'Open' || o.status === 'Assigned') && (
              <select
                aria-label={`Assign ${o.motor} work order`}
                value=""
                onChange={(e) => command(`workorders/${o.orderId}/assign`, e.target.value === 'robot' ? { type: 'robot' } : { type: 'technician', technicianId: e.target.value })}
                style={{ background: '#1e2b4a', color: 'white', borderRadius: 8, padding: 6 }}
              >
                <option value="" disabled>Assign to…</option>
                <option value="robot">Repair robot</option>
                {technicians.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            )}
          </div>
        );
      })}
    </section>
  );
}