// Drives factory.js second by second, without real time.
// Routes added later are async, so call() returns a promise for them.
let tick;
let clock = 1_000_000;
globalThis.setInterval = (fn) => { tick = fn; return 0; };
Date.now = () => clock;

const { default: factory } = await import('../factory.js');
const { memoryStore } = await import('../store/memory.js');

export function start(options) {
  const routes = {};
  const add = (method) => (path, ...handlers) => { routes[`${method} ${path}`] = handlers.at(-1); };
  const app = { get: add('GET'), post: add('POST') };
  const store = options?.store ?? memoryStore();
  const api = factory(app, { ...options, store });
  const myTick = tick;
  const call = (route, { body, params = {}, query = {} } = {}) => {
    const reply = { code: 200, body: undefined };
    const res = { json: (data) => { reply.body = JSON.parse(JSON.stringify(data)); }, status(code) { reply.code = code; return res; } };
    const done = routes[route]({ body, params, query }, res);
    return done?.then ? done.then(() => reply) : reply;
  };
  return {
    api,
    store,
    call,
    state: () => call('GET /api/factory').body,
    run(seconds) { for (let i = 0; i < seconds; i++) { clock += 1000; myTick(); } },
    // run until the check passes; returns how many seconds it took, or -1
    until(check, limit = 300) {
      for (let i = 0; i <= limit; i++) {
        if (check(this.state())) return i;
        this.run(1);
      }
      return -1;
    },
  };
}