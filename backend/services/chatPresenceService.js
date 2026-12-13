const User = require('../models/User');

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDay = milliseconds => Math.floor(milliseconds / DAY_MS);

const getChatLastSeenBucket = (lastSeen, now = Date.now()) => {
  if (!(lastSeen instanceof Date)) return null;
  const age = utcDay(now) - utcDay(lastSeen.getTime());
  if (!Number.isFinite(age) || age < 0) return null;
  if (age < 3) return 'recently';
  if (age < 7) return 'within_week';
  if (age < 30) return 'within_month';
  return 'long_ago';
};

const recordChatLastSeen = (userId, maxTimeMs) => User.updateOne(
  { _id: userId },
  { $max: { lastSeen: new Date(utcDay(Date.now()) * DAY_MS) } },
  { timestamps: false }
).maxTimeMS(maxTimeMs);

module.exports = { getChatLastSeenBucket, recordChatLastSeen };
