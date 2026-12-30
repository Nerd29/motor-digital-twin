// Replaces express and mongoose with tiny fakes, so the tests run without a database or a server
import { registerHooks } from 'node:module';

const fakes = {
  express: 'export default { json: () => (req, res, next) => next && next() };',
  mongoose: `
    class Schema { constructor() {} index() {} }
    const model = () => ({ create: async () => {}, insertMany: async () => {} });
    export default { connection: { readyState: 0 }, Schema, model, models: {} };
  `,
};
registerHooks({
  resolve(specifier, context, next) {
    if (fakes[specifier]) return { url: 'data:text/javascript,' + encodeURIComponent(fakes[specifier]), shortCircuit: true };
    return next(specifier, context);
  },
});