// Keeps data in memory only. Used by the tests; same functions as store/mongo.js.
export function memoryStore() {
  const data = { orders: new Map(), events: [], readings: [], summaries: new Map(), windows: new Map(), alerts: [], mode: undefined };
  return {
    data,
    async load(defaultMachines) {
      return { machines: defaultMachines, mode: data.mode, alerts: data.alerts.slice(-20).reverse(), orders: structuredClone([...data.orders.values()].reverse()) };
    },
    saveOrder(order) { data.orders.set(order.orderId, order); },
    saveEvent(event) { data.events.push(event); },
    saveAlert(alert) { data.alerts.push(alert); },
    saveMode(mode) { data.mode = mode; },
    saveReadings(samples) { data.readings.push(...samples); },
    saveWindow(w) { data.windows.set(w.eventId, structuredClone(w)); },
    appendWindow(eventId, sample) { data.windows.get(eventId)?.samples.push(sample); },
    addSummary(level, b) {
      const key = `${level}:${b.motorId}:${b.start}`;
      const old = data.summaries.get(key);
      if (!old) return data.summaries.set(key, { level, ...structuredClone(b) });
      old.count += b.count;
      old.runningCount += b.runningCount;
      for (const [name, s] of Object.entries(b.stats)) {
        old.stats[name].min = Math.min(old.stats[name].min, s.min);
        old.stats[name].max = Math.max(old.stats[name].max, s.max);
        old.stats[name].sum += s.sum;
      }
    },
    async events(motorId, limit) { return data.events.filter((e) => !motorId || e.motorId === motorId).slice(-limit).reverse(); },
    async summaries(level, motorId, since) {
      return [...data.summaries.values()].filter((s) => s.level === level && s.motorId === motorId && s.start >= since).sort((a, b) => a.start - b.start);
    },
  };
}