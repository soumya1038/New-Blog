const { AsyncLocalStorage } = require('node:async_hooks');

const requestType = req => {
  if (req.path === '/api/catalog/v1/buyer/products') return 'discovery';
  if (req.path.startsWith('/api/catalog/v1/buyer/products/')) return 'details';
  if (req.path.endsWith('/checkout')) return 'checkout';
  return req.method === 'PATCH' ? 'edit' : 'draft_read';
};

const commandType = ({ command, commandName }) => {
  const collection = command[commandName];
  if (commandName === 'update' && collection === 'catalogschemafences') {
    return command.updates[0]?.q?._id === 'apie-sku-v1' ? 'sku_fence' : 'category_fence';
  }
  if (['listIndexes', 'listCollections'].includes(commandName) || collection === 'catalogskureadiness' ||
      collection === 'catalogschemafences') return 'storage_checks';
  if (collection === 'catalogoffers') return 'offer_' + commandName;
  return commandName;
};

const quantiles = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = fraction => Math.round(sorted[Math.ceil(sorted.length * fraction) - 1] || 0);
  return { p50Ms: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99) };
};

function createWorkloadTelemetry(client) {
  const context = new AsyncLocalStorage();
  const pending = new Map();
  let window;
  const key = event => event.address + ':' + event.connectionId + ':' + event.requestId;
  const started = event => {
    const sample = context.getStore();
    if (!sample) return;
    if (event.command.startTransaction) sample.transactions += 1;
    if (event.commandName === 'abortTransaction') sample.aborts += 1;
    pending.set(key(event), { sample, type: commandType(event) });
  };
  const ended = event => {
    const id = key(event);
    const data = pending.get(id);
    if (!data) return;
    pending.delete(id);
    const { sample, type } = data;
    const command = sample.commands[type] ??= { count: 0, ms: 0, conflicts: 0 };
    command.count += 1;
    command.ms += event.duration;
    if (event.failure?.code === 112) command.conflicts += 1;
    sample.mongoMs += event.duration;
  };
  client.on('commandStarted', started);
  client.on('commandSucceeded', ended);
  client.on('commandFailed', ended);

  function middleware(req, res, next) {
    const output = window;
    if (!output) return next();
    const sample = { type: requestType(req), transactions: 0, aborts: 0, commands: {}, mongoMs: 0 };
    const start = performance.now();
    res.once('finish', () => {
      sample.serverMs = performance.now() - start;
      output.push(sample);
    });
    context.run(sample, next);
  }

  function readWindow() {
    const rows = window;
    window = null;
    const output = {};
    const types = new Set(rows.map(row => row.type));
    for (const type of types) {
      const samples = rows.filter(row => row.type === type);
      const commands = {};
      for (const sample of samples) {
        for (const [name, row] of Object.entries(sample.commands)) {
          const total = commands[name] ??= { count: 0, totalMs: 0, conflicts: 0 };
          total.count += row.count;
          total.totalMs += row.ms;
          total.conflicts += row.conflicts;
        }
      }
      for (const command of Object.values(commands)) command.totalMs = Math.round(command.totalMs);
      output[type] = { requests: samples.length, server: quantiles(samples.map(row => row.serverMs)),
        mongoRoundTrips: quantiles(samples.map(row => row.mongoMs)),
        outsideMongoCommands: quantiles(samples.map(row => Math.max(0, row.serverMs - row.mongoMs))),
        transactionStarts: samples.reduce((sum, row) => sum + row.transactions, 0),
        abortCommands: samples.reduce((sum, row) => sum + row.aborts, 0), commands };
    }
    return output;
  }

  return { middleware, beginWindow: () => { window = []; }, readWindow,
    close: () => {
      client.off('commandStarted', started);
      client.off('commandSucceeded', ended);
      client.off('commandFailed', ended);
    } };
}

module.exports = { createWorkloadTelemetry, quantiles };
