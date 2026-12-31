// One queue per endpoint. Authenticate first and key every input, including
// the principal for private reads. Only share immutable, read-only responses.
module.exports = function groupPendingReads() {
  const pending = new Map();
  return function group(key, read, input) {
    const entry = pending.get(key);
    if (entry) {
      entry.inputs.push(input);
      // Release a full batch now. The next caller can start a new bounded
      // batch instead of overflowing into one database read per request.
      if (entry.inputs.length === 64) entry.flush();
      return entry.promise;
    }
    if (pending.size >= 64) return read([input]);

    const task = Promise.withResolvers();
    const inputs = [input];
    function flush() {
      clearTimeout(timer);
      // Never let a new request join a snapshot that has already started.
      pending.delete(key);
      task.resolve(Promise.resolve().then(() => read(inputs)));
    }
    const timer = setTimeout(flush, 6);
    pending.set(key, { promise: task.promise, inputs, flush });
    return task.promise;
  };
};
