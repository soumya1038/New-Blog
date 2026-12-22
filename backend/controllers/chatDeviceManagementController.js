const DeviceSession = require('../models/DeviceSession');
const { isChatDeviceManagementEnabled } = require('../utils/chatFeatureFlags');
const { buildDescendingCursorFilter, decodeCursor, encodeCursor } = require('../utils/cursorPagination');
const { buildTwoFactorStatus, verifySensitiveActionToken, verifyTwoFactorActionToken } = require('../utils/twoFactor');

const action = 'revoke_chat_device';
const pageSize = 50;
const maxTimeMs = Math.max(500, Number(process.env.CHAT_SYNC_QUERY_MAX_TIME_MS) || 5000);
const isActionToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

exports.requireChatDeviceManagement = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!isChatDeviceManagementEnabled()) return res.status(404).json({ message: 'Chat device management is unavailable' });
  return next();
};

exports.listChatDevices = async (req, res) => {
  const rawCursor = req.query.cursor;
  const cursor = typeof rawCursor === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(rawCursor) ? decodeCursor(rawCursor) : null;
  if (rawCursor !== undefined && !cursor) return res.status(400).json({ message: 'Invalid device cursor' });
  try {
    const rows = await DeviceSession.find({
      user: req.user._id, revokedAt: null, ...buildDescendingCursorFilter(cursor, 'lastActiveAt'),
    }).sort({ lastActiveAt: -1, _id: -1 }).limit(pageSize + 1)
      .select('_id platform displayName lastActiveAt createdAt').read('primary').lean().maxTimeMS(maxTimeMs);
    const devices = rows.slice(0, pageSize);
    const last = devices.at(-1);
    return res.json({ devices, nextCursor: rows.length > pageSize ? encodeCursor({ createdAt: last.lastActiveAt, id: last._id }) : null });
  } catch {
    console.warn('[chat-device] Device list unavailable');
    return res.status(503).json({ message: 'Unable to list chat devices' });
  }
};

exports.revokeChatDevice = async (req, res) => {
  const { registrationId } = req.params;
  if (!/^[a-f0-9]{24}$/i.test(registrationId)) return res.status(400).json({ message: 'Invalid device registration' });
  const passwordToken = req.get('X-Sensitive-Action-Token');
  const factorToken = req.get('X-Two-Factor-Token');
  const needsFactor = buildTwoFactorStatus(req.user).enabled;
  const passwordRequired = () => res.status(403).json({ action, requiresPassword: true, message: 'Account password verification required' });
  const factorRequired = () => res.status(403).json({ action, requiresTwoFactor: true, message: 'Two-factor verification required' });
  if (!isActionToken(passwordToken)) return passwordRequired();
  if (needsFactor && !isActionToken(factorToken)) return factorRequired();
  try {
    const userId = req.user._id;
    if (!(await verifySensitiveActionToken({ userId, action, token: passwordToken }))) return passwordRequired();
    if (needsFactor && !(await verifyTwoFactorActionToken({ userId, action, token: factorToken }))) return factorRequired();
    const revoked = await DeviceSession.findOneAndUpdate({ _id: registrationId, user: userId, revokedAt: null }, {
      $set: {
        revokedAt: new Date(), revokeReason: 'account_owner', pushProvider: 'none',
        pushTokenEncrypted: null, pushTokenHash: null, pushEnabledAt: null, pushFailureCount: 0,
      },
    }, { returnDocument: 'after', writeConcern: { w: 'majority' } })
      .select({ deviceIdHash: 1, _id: 0 }).lean().maxTimeMS(maxTimeMs);
    if (revoked) {
      try {
        req.app.get('io')?.local.in(`device:${userId}:${revoked.deviceIdHash}`).disconnectSockets(true);
      } catch {
        console.warn('[chat-device] Local socket disconnect deferred to revalidation');
      }
    }
    // A missing, foreign, or already revoked registration has the same response.
    return res.status(204).end();
  } catch {
    console.warn('[chat-device] Revocation unavailable');
    return res.status(503).json({ message: 'Unable to confirm chat device revocation' });
  }
};
