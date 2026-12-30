// MongoDB storage. Telemetry expires after a configurable time; events and work orders never do.
import mongoose from 'mongoose';
import { checkMachine } from '../core/machines.js';

const { Schema } = mongoose;
const Mixed = Schema.Types?.Mixed ?? Object;
const DAY = 86_400;
const model = (name, schema, collection) => mongoose.models?.[name] || mongoose.model(name, schema, collection);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// the database is away for now, so the same write can work later
const isTemporary = (err) => /^Mongo(ose)?(Network|NetworkTimeout|ServerSelection|NotConnected)Error$/.test(err.name) || /buffering timed out/.test(err.message);

export function mongoStore({ retention }, { retryMs = [1000, 5000, 15000, 30000] } = {}) {
  const plain = { versionKey: false, minimize: false };

  const Telemetry = model('MotorTelemetry', new Schema({
    timestamp: Date, meta: { motorId: Number, motor: String },
    temperature: Number, vibration: Number, rpm: Number, current: Number, status: String, health: Number, running: Boolean,
  }, { ...plain, timeseries: { timeField: 'timestamp', metaField: 'meta', granularity: 'seconds' }, expireAfterSeconds: retention.rawDays * DAY }), 'motor_telemetry');

  const summaryModel = (name, collection, days) => {
    const schema = new Schema({ motorId: Number, motor: String, start: Date, count: Number, runningCount: Number, stats: Mixed }, plain);
    schema.index?.({ start: 1 }, { expireAfterSeconds: days * DAY });
    schema.index?.({ motorId: 1, start: 1 }, { unique: true });
    return model(name, schema, collection);
  };
  const Minute = summaryModel('MinuteSummary', 'summaries_minute', retention.minuteDays);
  const Hour = summaryModel('HourSummary', 'summaries_hour', retention.hourDays);

  const orderSchema = new Schema({
    orderId: { type: String, unique: true }, eventId: String, motorId: Number, motor: String, severity: String, status: String,
    assignee: Mixed, simulatedFault: String, attempts: Number, needsAttention: Boolean, settings: Mixed,
    createdAt: Number, updatedAt: Number, closedAt: Number, verification: Mixed, history: [Mixed],
  }, plain);
  orderSchema.index?.({ status: 1, updatedAt: -1 });
  const Order = model('WorkOrder', orderSchema, 'work_orders');

  const eventSchema = new Schema({
    eventId: { type: String, unique: true }, orderId: String, motorId: Number, motor: String, type: { type: String },
    severity: String, readings: Mixed, at: Number,
  }, plain);
  eventSchema.index?.({ motorId: 1, at: -1 });
  const Event = model('MaintenanceEvent', eventSchema, 'maintenance_events');

  const Window = model('EventWindow', new Schema({ eventId: { type: String, unique: true }, motorId: Number, at: Number, samples: [Mixed] }, plain), 'event_windows');
  const Config = model('MachineConfig', new Schema({ id: { type: Number, unique: true }, name: String, limits: Mixed, nominal: Mixed, healthy: Mixed, debounceSeconds: Number, verifySeconds: Number, verifyTimeoutSeconds: Number }, plain), 'machine_configs');
  const Setting = model('Setting', new Schema({ key: { type: String, unique: true }, value: Mixed }, plain), 'settings');
  // same model name and fields as before, so old alerts stay visible
  const Alert = model('FactoryAlert', new Schema({ motor: String, severity: String, message: String, time: Number }));

  // writes run one after another, so an older copy can never overwrite a newer one
  let queue = Promise.resolve();
  // keep: records that must not be lost are tried again until the database is back
  const write = (job, { keep = false } = {}) => {
    queue = queue.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await job();
        } catch (err) {
          if (err.code === 11000 && attempt > 0) return; // the earlier try had already saved it
          if (!keep || !isTemporary(err)) return console.error('Database write failed:', err.message);
          if (attempt === 0) console.error('Database unreachable, will retry:', err.message);
          await sleep(retryMs[Math.min(attempt, retryMs.length - 1)]);
        }
      }
    });
  };
  const connected = () => mongoose.connection.readyState === 1;

  // apply a changed retention setting to collections that already exist
  async function applyRetention() {
    const db = mongoose.connection.db;
    await db.command({ collMod: 'motor_telemetry', expireAfterSeconds: retention.rawDays * DAY });
    for (const [name, days] of [['summaries_minute', retention.minuteDays], ['summaries_hour', retention.hourDays]]) {
      await db.command({ collMod: name, index: { keyPattern: { start: 1 }, expireAfterSeconds: days * DAY } });
    }
  }

  return {
    async load(defaultMachines) {
      // a changed retention value makes init() complain about the old index; applyRetention then fixes it
      await Promise.all([Telemetry, Minute, Hour, Order, Event, Window, Config, Setting].map((m) => m.init().catch((err) => console.error(err.message))));
      await applyRetention().catch((err) => console.error('Could not update retention:', err.message));

      const machines = [];
      for (const fallback of defaultMachines) {
        let saved = await Config.findOne({ id: fallback.id }, { _id: 0 }).lean();
        if (!saved) await Config.create(fallback);
        const errors = saved ? checkMachine(saved) : [];
        if (errors.length) console.error(`Settings of ${fallback.name} are not valid, using defaults: ${errors.join('; ')}`);
        machines.push(saved && !errors.length ? saved : fallback);
      }
      const unfinished = await Order.find({ status: { $ne: 'Closed' } }, { _id: 0 }).lean();
      const done = await Order.find({ status: 'Closed' }, { _id: 0 }).sort({ updatedAt: -1 }).limit(10).lean();
      const alerts = await Alert.find().sort({ time: -1 }).limit(20).lean();
      return { machines, mode: (await Setting.findOne({ key: 'mode' }).lean())?.value, alerts, orders: [...unfinished, ...done] };
    },
    saveOrder: (order) => write(() => Order.replaceOne({ orderId: order.orderId }, order, { upsert: true }), { keep: true }),
    saveEvent: (event) => write(() => Event.create(event), { keep: true }),
    saveAlert: (alert) => write(() => Alert.create(alert), { keep: true }),
    saveMode: (value) => write(() => Setting.updateOne({ key: 'mode' }, { value }, { upsert: true }), { keep: true }),
    // readings are skipped while the database is away, instead of piling up in memory
    saveReadings: (samples) => {
      if (connected()) write(() => Telemetry.insertMany(samples.map(({ motorId, motor, ...s }) => ({ ...s, meta: { motorId, motor } }))));
    },
    saveWindow: (w) => write(() => Window.create(w), { keep: true }),
    appendWindow: (eventId, sample) => {
      if (connected()) write(() => Window.updateOne({ eventId }, { $push: { samples: sample } }));
    },
    addSummary: (level, b) => {
      if (!connected()) return;
      const inc = { count: b.count, runningCount: b.runningCount };
      const min = {};
      const max = {};
      for (const [name, s] of Object.entries(b.stats)) {
        inc[`stats.${name}.sum`] = s.sum;
        min[`stats.${name}.min`] = s.min;
        max[`stats.${name}.max`] = s.max;
      }
      const Model = level === 'minute' ? Minute : Hour;
      write(() => Model.updateOne({ motorId: b.motorId, start: new Date(b.start) }, { $setOnInsert: { motor: b.motor }, $inc: inc, $min: min, $max: max }, { upsert: true }));
    },
    events: (motorId, limit) => Event.find(motorId ? { motorId } : {}, { _id: 0 }).sort({ at: -1 }).limit(limit).lean(),
    async summaries(level, motorId, since) {
      const Model = level === 'minute' ? Minute : Hour;
      const rows = await Model.find({ motorId, start: { $gte: new Date(since) } }, { _id: 0 }).sort({ start: 1 }).lean();
      return rows.map((r) => ({ ...r, start: r.start.getTime() }));
    },
  };
}