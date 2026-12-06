const crypto = require('crypto');

const DEVICE_ID_MAX_LENGTH = 200;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

const normalizeDeviceId = value => {
  const deviceId = String(value || '').trim();
  if (!deviceId || deviceId.length > DEVICE_ID_MAX_LENGTH || !DEVICE_ID_PATTERN.test(deviceId)) {
    const error = new Error('Invalid chat device ID');
    error.statusCode = 400;
    throw error;
  }
  return deviceId;
};

const hashDeviceId = value => {
  const deviceId = normalizeDeviceId(value);
  const secret = process.env.DEVICE_ID_HASH_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('A strong device identity hash secret is required');
  return crypto.createHmac('sha256', secret).update(deviceId, 'utf8').digest('hex');
};

module.exports = { DEVICE_ID_MAX_LENGTH, hashDeviceId, normalizeDeviceId };
