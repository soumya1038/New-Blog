const User = require('../models/User');
const DeviceSession = require('../models/DeviceSession');
const { isAccessTokenCurrent } = require('../middleware/auth');
const { logWarn } = require('../utils/safeErrorLog');

const SOCKET_AUTH_RECHECK_MS = 30000;
const SOCKET_AUTH_BATCH_SIZE = 250;
const socketAuthVersionRoom = (userId, version) => `auth-version:${userId}:${version}`;

const isSocketSessionFresh = (socket, now = Date.now()) => {
  const checkedAt = socket.deviceIdHash
    ? Math.min(socket.authCheckedAt, socket.deviceCheckedAt)
    : socket.authCheckedAt;
  return now < socket.authExpiresAt && performance.now() - checkedAt < 2 * SOCKET_AUTH_RECHECK_MS;
};

const revalidateAccounts = async (byAccount, maxTimeMs) => {
  const ids = [...byAccount.keys()];
  for (let start = 0; start < ids.length; start += SOCKET_AUTH_BATCH_SIZE) {
    const batch = ids.slice(start, start + SOCKET_AUTH_BATCH_SIZE);
    const checkedAt = performance.now();
    const accounts = await User.find({ _id: { $in: batch } })
      .select('_id authVersion isActive suspendedUntil isGuest guestExpiresAt')
      .read('primary').lean().maxTimeMS(maxTimeMs);
    const byId = new Map(accounts.map(user => [String(user._id), user]));
    const now = Date.now();
    for (const id of batch) {
      const account = byId.get(id);
      for (const socket of byAccount.get(id)) {
        if (!socket.connected) continue;
        if (!isSocketSessionFresh(socket, now) || !account?.isActive || account.suspendedUntil > now
          || (account.isGuest && account.guestExpiresAt && account.guestExpiresAt <= now)
          || !isAccessTokenCurrent({ authVersion: socket.authVersion }, account)) {
          socket.disconnect(true);
        } else {
          socket.authCheckedAt = checkedAt;
        }
      }
    }
  }
};

const deviceKey = (user, hash) => `${user}:${hash}`;

const revalidateDevices = async (byDevice, maxTimeMs) => {
  const devices = [...byDevice.values()];
  for (let start = 0; start < devices.length; start += SOCKET_AUTH_BATCH_SIZE) {
    const batch = devices.slice(start, start + SOCKET_AUTH_BATCH_SIZE);
    const checkedAt = performance.now();
    const revoked = await DeviceSession.find({
      $or: batch.map(({ identity }) => identity), revokedAt: { $ne: null },
    }).select({ user: 1, deviceIdHash: 1, _id: 0 }).read('primary').lean().maxTimeMS(maxTimeMs);
    const revokedKeys = new Set(revoked.map(row => deviceKey(row.user, row.deviceIdHash)));
    for (const { identity, sockets } of batch) {
      const blocked = revokedKeys.has(deviceKey(identity.user, identity.deviceIdHash));
      for (const socket of sockets) {
        if (!socket.connected) continue;
        if (blocked || !isSocketSessionFresh(socket)) socket.disconnect(true);
        else socket.deviceCheckedAt = checkedAt;
      }
    }
  }
};

const revalidateSocketSessions = async (io, maxTimeMs) => {
  const byAccount = new Map();
  const byDevice = new Map();
  for (const socket of io.sockets.sockets.values()) {
    if (!isSocketSessionFresh(socket)) {
      socket.disconnect(true);
      continue;
    }
    if (!byAccount.has(socket.userId)) byAccount.set(socket.userId, []);
    byAccount.get(socket.userId).push(socket);
    if (socket.deviceIdHash) {
      const key = deviceKey(socket.userId, socket.deviceIdHash);
      if (!byDevice.has(key)) {
        byDevice.set(key, { identity: { user: socket.userId, deviceIdHash: socket.deviceIdHash }, sockets: [] });
      }
      byDevice.get(key).sockets.push(socket);
    }
  }
  const checks = await Promise.allSettled([revalidateAccounts(byAccount, maxTimeMs), revalidateDevices(byDevice, maxTimeMs)]);
  const failure = checks.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
};

const changeAccountPassword = async ({ userId, passwordHash, io }) => {
  const account = await User.findByIdAndUpdate(userId, {
    $set: { password: passwordHash, mustChangePasswordAfterGoogle: false },
    $inc: { authVersion: 1 },
  }, { returnDocument: 'after' }).select('authVersion').lean();
  if (!account) throw new Error('Password change account unavailable');
  try {
    io?.local.in(socketAuthVersionRoom(userId, account.authVersion - 1)).disconnectSockets(true);
  } catch {
    logWarn('[chat-auth]', 'Local disconnect failed after password change');
  }
};

module.exports = { changeAccountPassword, isSocketSessionFresh, revalidateSocketSessions, socketAuthVersionRoom, SOCKET_AUTH_RECHECK_MS };
