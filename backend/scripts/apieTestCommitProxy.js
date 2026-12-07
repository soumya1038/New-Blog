const { createServer, createConnection } = require('node:net');
const { once } = require('node:events');
const { mongo: { BSON } } = require('mongoose');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');

// Fixture-only TCP fault. Forward traffic unchanged until one successful commit reply is discarded.
async function dropOneCommitAcknowledgement(uri) {
  if (!isCatalogRehearsalUri(uri) || process.env.NODE_ENV !== 'test') throw new Error('Use the disposable loopback replica set.');
  const target = new URL(uri);
  const mongoPort = Number(target.port);
  const connections = new Set();
  let armed = false, dropped = 0;
  const commandKey = Buffer.from('commitTransaction\0');
  const messageBody = frame => frame.length >= 26 && frame.readInt32LE(12) === 2013 && frame[20] === 0
    ? frame.subarray(21, 21 + frame.readInt32LE(21)) : null;
  const server = createServer(downstream => {
    const upstream = createConnection({ host: '127.0.0.1', port: mongoPort });
    connections.add(downstream);
    connections.add(upstream);
    const close = () => { downstream.destroy(); upstream.destroy(); };
    let commitId;
    for (const socket of [downstream, upstream]) {
      socket.on('error', close);
      socket.on('close', () => { connections.delete(socket); close(); });
    }
    const forward = (from, to, inspect) => {
      let pending = Buffer.alloc(0);
      from.on('data', chunk => {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        while (pending.length >= 4) {
          const length = pending.readInt32LE(0);
          if (length < 16 || length > 64 * 1024 * 1024) return close();
          if (pending.length < length) return;
          const frame = pending.subarray(0, length);
          pending = pending.subarray(length);
          if (inspect(frame)) return close();
          if (!to.write(frame)) {
            from.pause();
            to.once('drain', () => from.resume());
          }
        }
      });
    };
    forward(downstream, upstream, frame => {
      const body = armed ? messageBody(frame) : null;
      if (body?.includes(commandKey) && BSON.deserialize(body).commitTransaction === 1) commitId = frame.readInt32LE(4);
      return false;
    });
    forward(upstream, downstream, frame => {
      if (!armed || frame.readInt32LE(8) !== commitId) return false;
      const body = messageBody(frame);
      if (!body) return false;
      const reply = BSON.deserialize(body);
      if (reply.ok !== 1 || reply.writeConcernError) return false;
      armed = false;
      dropped++;
      return true;
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  target.port = String(server.address().port);
  return {
    uri: target.toString(),
    arm() { armed = true; },
    dropped: () => dropped,
    close: () => {
      for (const socket of connections) socket.destroy();
      return new Promise(resolve => server.close(resolve));
    },
  };
}

module.exports = { dropOneCommitAcknowledgement };
