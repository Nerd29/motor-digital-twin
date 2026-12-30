// Events and work orders. Every work order has at most one owner: the robot or one technician.
//
//   Open -> Assigned -> Accepted -> InProgress -> Verifying -> Closed
//
// If the sensors do not confirm the repair in time, a technician's order goes back to InProgress
// and a robot's order goes back to Assigned (the robot walks over again).
import { randomUUID } from 'node:crypto';
import { isRecovered } from './health.js';
import { MODES } from './machines.js';

export class Refused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const RANK = { Healthy: 0, Warning: 1, Critical: 2 };
// a technician with such an order is busy; Verifying counts, because a failed check sends the job back to them
const HAS_JOB = ['Assigned', 'Accepted', 'InProgress', 'Verifying'];

export function createMaintenance(deps) {
  const { motors, technicians, settings, store, robot, onVerified, onFault } = deps;
  let mode = settings.mode;
  const active = new Map(); // motorId -> work order that is not Closed
  let closed = []; // the newest closed orders, for the dashboard
  const badSeconds = new Map(); // motorId -> how long the problem has lasted

  const motorOf = (id) => motors.find((m) => m.id === id);
  const configOf = (id) => deps.configs.find((c) => c.id === id);
  const orders = () => [...active.values(), ...closed];
  const save = (order) => store.saveOrder(structuredClone(order));

  function move(order, status, by, note) {
    order.status = status;
    order.updatedAt = Date.now();
    order.history.push({ status, at: order.updatedAt, by, ...(note && { note }) });
    save(order);
  }

  function addEvent(motor, type, severity, extra = {}) {
    const { temperature, vibration, current, rpm } = motor;
    const event = { eventId: randomUUID(), motorId: motor.id, motor: motor.name, type, severity, readings: { temperature, vibration, current, rpm }, at: Date.now(), ...extra };
    store.saveEvent(event);
    return event;
  }

  function open(motor, severity) {
    const event = addEvent(motor, 'fault', severity);
    const order = {
      orderId: randomUUID(), eventId: event.eventId, motorId: motor.id, motor: motor.name, severity,
      status: 'Open', assignee: null, simulatedFault: motor.fault, attempts: 0, needsAttention: false,
      settings: structuredClone(configOf(motor.id)), // limits in force when the order was created
      createdAt: event.at, updatedAt: event.at, closedAt: null,
      verification: null, history: [{ status: 'Open', at: event.at, by: 'system' }],
    };
    active.set(motor.id, order);
    save(order);
    onFault?.(event);
    return order;
  }

  function assignRobot(order, by) {
    order.assignee = { type: 'robot', id: 'robot-1', name: 'Repair robot' };
    order.needsAttention = false;
    move(order, 'Assigned', by);
    robot.call(order.motorId);
  }

  function assignTechnician(order, technician, by) {
    order.assignee = { type: 'technician', id: technician.id, name: technician.name };
    order.needsAttention = false;
    move(order, 'Assigned', by);
  }

  const jobOf = (technicianId) => [...active.values()].find((o) => o.assignee?.id === technicianId && HAS_JOB.includes(o.status));
  const freeTechnician = () => technicians.find((t) => !jobOf(t.id));

  function dispatch(order) {
    if (order.status !== 'Open' || order.needsAttention) return;
    if (mode === 'robot') {
      if (RANK[order.severity] >= RANK[settings.robotDispatchAt]) assignRobot(order, 'system');
    } else {
      const technician = freeTechnician();
      if (technician) assignTechnician(order, technician, 'system');
    }
  }

  function close(order) {
    order.closedAt = Date.now();
    move(order, 'Closed', 'system', 'Recovery confirmed by sensors');
    active.delete(order.motorId);
    closed = [order, ...closed].slice(0, 10);
    addEvent(motorOf(order.motorId), 'recovered', 'Healthy', { orderId: order.orderId });
    onVerified?.(order);
  }

  function failVerification(order) {
    order.attempts += 1;
    order.verification = null;
    const note = 'Readings did not stay healthy in time';
    addEvent(motorOf(order.motorId), 'verification_failed', order.severity, { orderId: order.orderId });
    if (order.assignee.type === 'technician') return move(order, 'InProgress', 'system', note);
    if (order.attempts < settings.robotMaxAttempts) {
      move(order, 'Assigned', 'system', note);
      return robot.call(order.motorId);
    }
    order.assignee = null;
    order.needsAttention = true; // a person has to decide what happens next
    return move(order, 'Open', 'system', `Robot failed ${order.attempts} times`);
  }

  function find(orderId) {
    const order = orders().find((o) => o.orderId === orderId);
    if (!order) throw new Refused(404, 'Unknown work order');
    return order;
  }

  function technicianOrder(orderId, technicianId, expected) {
    const order = find(orderId);
    if (order.assignee?.type !== 'technician') throw new Refused(409, 'This work order does not belong to a technician');
    if (order.assignee.id !== technicianId) throw new Refused(403, 'This work order belongs to another technician');
    if (order.status !== expected) throw new Refused(409, `The order is ${order.status}; it must be ${expected}`);
    return order;
  }

  return {
    get mode() { return mode; },
    setMode(next) {
      if (!MODES.includes(next)) throw new Refused(400, `mode must be one of: ${MODES.join(', ')}`);
      mode = next; // orders that already have an owner keep it
      store.saveMode(mode);
      active.forEach(dispatch);
    },
    orders,
    activeFor: (motorId) => active.get(motorId),
    find,

    // true while a technician is working on this motor (the motor is switched off)
    technicianWorking(motorId) {
      const order = active.get(motorId);
      return order?.status === 'InProgress' && order.assignee?.type === 'technician';
    },

    // called once a second, after the sensor values have been updated
    tick() {
      for (const motor of motors) {
        const config = configOf(motor.id);
        let order = active.get(motor.id);
        const bad = motor.status === 'Healthy' ? 0 : (badSeconds.get(motor.id) || 0) + 1;
        badSeconds.set(motor.id, bad);

        if (!order && bad >= config.debounceSeconds) order = open(motor, motor.status);
        if (!order) continue;

        if (RANK[motor.status] > RANK[order.severity]) {
          order.severity = motor.status;
          addEvent(motor, 'escalation', motor.status, { orderId: order.orderId });
          save(order);
        }
        if (order.simulatedFault !== motor.fault) {
          order.simulatedFault = motor.fault;
          save(order);
        }
        if (order.status === 'Verifying') {
          const v = order.verification;
          v.seconds += 1;
          v.healthySeconds = isRecovered(motor, order.settings) ? v.healthySeconds + 1 : 0;
          if (v.healthySeconds >= order.settings.verifySeconds) close(order);
          else if (v.seconds >= order.settings.verifyTimeoutSeconds) failVerification(order);
        }
        if (active.has(motor.id)) dispatch(order);
      }
    },

    // the "Send robot to repair" button on the dashboard
    requestRobot(motorId) {
      const order = active.get(motorId) || open(motorOf(motorId), motorOf(motorId).status === 'Healthy' ? 'Warning' : motorOf(motorId).status);
      const technicianOwns = order.assignee?.type === 'technician' && order.status !== 'Assigned';
      if (technicianOwns) throw new Refused(409, `${order.assignee.name} already owns this job`);
      order.attempts = 0;
      order.verification = null;
      assignRobot(order, 'dashboard');
    },

    assign(orderId, { type, technicianId } = {}) {
      const order = find(orderId);
      if (!['Open', 'Assigned'].includes(order.status)) throw new Refused(409, `The order is ${order.status}; it can no longer be reassigned`);
      let technician;
      if (type === 'technician') {
        technician = technicians.find((t) => t.id === technicianId);
        if (!technician) throw new Refused(400, 'Unknown technician');
        const other = jobOf(technician.id);
        if (other && other !== order) throw new Refused(409, `${technician.name} is busy with ${other.motor}`);
      } else if (type !== 'robot') throw new Refused(400, 'type must be robot or technician');
      if (order.assignee?.type === 'robot') robot.cancel(order.motorId); // never two owners
      order.attempts = 0;
      if (technician) assignTechnician(order, technician, 'dashboard');
      else assignRobot(order, 'dashboard');
      return order;
    },

    // ----- technician actions -----
    accept(orderId, technicianId) {
      const order = technicianOrder(orderId, technicianId, 'Assigned');
      move(order, 'Accepted', technicianId);
      return order;
    },
    start(orderId, technicianId) {
      const order = technicianOrder(orderId, technicianId, 'Accepted');
      move(order, 'InProgress', technicianId);
      return order;
    },
    complete(orderId, technicianId, { repairSucceeded = true, note } = {}) {
      const order = technicianOrder(orderId, technicianId, 'InProgress');
      // the simulator applies the repair; repairSucceeded=false is there to test a bad repair
      if (repairSucceeded !== false) motorOf(order.motorId).fault = null;
      order.simulatedFault = motorOf(order.motorId).fault;
      order.verification = { seconds: 0, healthySeconds: 0 };
      move(order, 'Verifying', technicianId, note && String(note).slice(0, 500));
      return order;
    },

    // ----- reports from the simulated robot -----
    robotAccepted(motorId) {
      const order = active.get(motorId);
      if (order?.assignee?.type === 'robot') move(order, 'Accepted', 'robot-1');
    },
    robotStarted(motorId) {
      const order = active.get(motorId);
      if (order?.assignee?.type === 'robot') move(order, 'InProgress', 'robot-1');
    },
    robotFinished(motorId) {
      const order = active.get(motorId);
      if (order?.assignee?.type !== 'robot') return;
      order.simulatedFault = null;
      order.verification = { seconds: 0, healthySeconds: 0 };
      move(order, 'Verifying', 'robot-1');
    },

    // after a restart: put unfinished work back
    restore(saved = [], savedMode) {
      if (MODES.includes(savedMode)) mode = savedMode;
      for (const order of saved) {
        if (order.status === 'Closed') {
          closed = [...closed, order].slice(0, 10);
          continue;
        }
        const motor = motorOf(order.motorId);
        if (!motor || active.has(motor.id)) continue;
        active.set(motor.id, order);
        motor.fault = order.simulatedFault ?? null;
        if (order.status === 'Verifying') order.verification = { seconds: 0, healthySeconds: 0 };
        else if (order.assignee?.type === 'robot') {
          order.status = 'Assigned';
          robot.call(order.motorId);
        }
      }
    },
  };
}