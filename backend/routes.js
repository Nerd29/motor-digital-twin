// Routes added in Phase 1. There is no login yet: use on your own computer only.
import express from 'express';
import { toTrend } from './core/history.js';
import { Refused } from './core/maintenance.js';

const DAY = 86_400_000;

export function maintenanceRoutes(app, { maintenance, store, configs, technicians }) {
  // turns "Refused" into the right HTTP status
  const handle = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (err instanceof Refused) return res.status(err.code).json({ error: err.message });
      console.error(err);
      return res.status(500).json({ error: 'Server error' });
    }
  };
  const machineId = (value) => {
    const id = Number(value);
    if (!configs().some((c) => c.id === id)) throw new Refused(404, 'Unknown machine');
    return id;
  };

  app.get('/api/maintenance/mode', handle(() => ({ mode: maintenance.mode })));
  app.post('/api/maintenance/mode', express.json(), handle((req) => {
    maintenance.setMode(req.body?.mode);
    return { mode: maintenance.mode };
  }));

  app.get('/api/workorders', handle((req) => maintenance.orders().filter((o) =>
    (!req.query.status || o.status === req.query.status) && (!req.query.motorId || o.motorId === Number(req.query.motorId)))));
  app.get('/api/workorders/:id', handle((req) => maintenance.find(req.params.id)));
  app.post('/api/workorders/:id/assign', express.json(), handle((req) => maintenance.assign(req.params.id, req.body)));
  app.post('/api/workorders/:id/accept', express.json(), handle((req) => maintenance.accept(req.params.id, req.body?.technicianId)));
  app.post('/api/workorders/:id/start', express.json(), handle((req) => maintenance.start(req.params.id, req.body?.technicianId)));
  app.post('/api/workorders/:id/complete', express.json(), handle((req) => maintenance.complete(req.params.id, req.body?.technicianId, req.body)));

  app.get('/api/technicians', handle(() => technicians));
  app.get('/api/machines', handle(() => configs()));
  app.get('/api/events', handle((req) => store.events(
    req.query.motorId ? machineId(req.query.motorId) : undefined,
    Math.min(Math.max(Number(req.query.limit) || 50, 1), 200),
  )));
  app.get('/api/machines/:id/trends', handle(async (req) => {
    const level = req.query.level === 'hour' ? 'hour' : 'minute';
    const days = Math.min(Math.max(Number(req.query.days) || 1, 0.01), level === 'hour' ? 365 : 7);
    return toTrend(await store.summaries(level, machineId(req.params.id), Date.now() - days * DAY));
  }));
}