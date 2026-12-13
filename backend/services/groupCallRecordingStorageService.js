const crypto = require('crypto');
const { EncodedFileType } = require('@livekit/protocol');

const storageError = (message, code) => Object.assign(
  new Error(message),
  { statusCode: 503, code }
);
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const encodeRfc3986 = value => encodeURIComponent(String(value))
  .replace(/[!'()*]/g, character => (
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  ));
const canonicalObjectPath = key => String(key)
  .split('/')
  .map(encodeRfc3986)
  .join('/');
const hmac = (key, value, encoding = undefined) => crypto
  .createHmac('sha256', key)
  .update(value)
  .digest(encoding);
const sha256 = value => crypto
  .createHash('sha256')
  .update(value)
  .digest('hex');
const amzTimestamp = date => date
  .toISOString()
  .replace(/[:-]|\.\d{3}/g, '');
const safeObjectKey = value => {
  const key = String(value || '').trim();
  if (
    !/^group-call-recordings\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(?:mp4|ogg)$/.test(key)
  ) {
    throw storageError(
      'Invalid recording object key',
      'GROUP_CALL_RECORDING_STORAGE_KEY_INVALID'
    );
  }
  return key;
};

const getRecordingStorageConfiguration = () => {
  const bucket = String(
    process.env.CHAT_GROUP_CALL_RECORDING_S3_BUCKET || ''
  ).trim();
  const region = String(
    process.env.CHAT_GROUP_CALL_RECORDING_S3_REGION || ''
  ).trim();
  const accessKey = String(
    process.env.CHAT_GROUP_CALL_RECORDING_S3_ACCESS_KEY || ''
  ).trim();
  const secretKey = String(
    process.env.CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY || ''
  ).trim();
  const sessionToken = String(
    process.env.CHAT_GROUP_CALL_RECORDING_S3_SESSION_TOKEN || ''
  ).trim();
  const endpointValue = String(
    process.env.CHAT_GROUP_CALL_RECORDING_S3_ENDPOINT
      || (region ? `https://s3.${region}.amazonaws.com` : '')
  ).trim();
  let endpoint;
  try {
    endpoint = new URL(endpointValue);
  } catch {
    endpoint = null;
  }
  if (
    !bucket
    || !/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/.test(bucket)
    || !region
    || !/^[a-z0-9-]{2,40}$/.test(region)
    || !accessKey
    || !secretKey
    || !endpoint
    || endpoint.protocol !== 'https:'
    || endpoint.username
    || endpoint.password
    || endpoint.search
    || endpoint.hash
    || process.env.CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED !== 'true'
  ) {
    throw storageError(
      'Private recording storage is not configured',
      'GROUP_CALL_RECORDING_STORAGE_NOT_CONFIGURED'
    );
  }
  return {
    bucket,
    region,
    accessKey,
    secretKey,
    sessionToken,
    endpoint,
    forcePathStyle:
      process.env.CHAT_GROUP_CALL_RECORDING_S3_FORCE_PATH_STYLE === 'true',
  };
};

const recordingObjectKey = ({ callId, recordingId, callType }) => {
  const safeCallId = String(callId || '').trim().toLowerCase();
  const safeRecordingId = String(recordingId || '').trim().toLowerCase();
  if (
    !/^[a-f0-9-]{36}$/.test(safeCallId)
    || !/^[a-f0-9-]{36}$/.test(safeRecordingId)
  ) {
    throw storageError(
      'Invalid recording storage identity',
      'GROUP_CALL_RECORDING_STORAGE_KEY_INVALID'
    );
  }
  return `group-call-recordings/${safeCallId}/${safeRecordingId}.${
    callType === 'audio' ? 'ogg' : 'mp4'
  }`;
};

const buildRecordingEgressOutput = ({
  objectKey,
  audioOnly = false,
}) => {
  const config = getRecordingStorageConfiguration();
  return {
    output: {
      file: {
        fileType: audioOnly ? EncodedFileType.OGG : EncodedFileType.MP4,
        filepath: safeObjectKey(objectKey),
        disableManifest: false,
        output: {
          case: 's3',
          value: {
            accessKey: config.accessKey,
            secret: config.secretKey,
            sessionToken: config.sessionToken,
            region: config.region,
            endpoint: config.endpoint.origin,
            bucket: config.bucket,
            forcePathStyle: config.forcePathStyle,
            metadata: {},
            tagging: '',
            contentDisposition: 'attachment',
          },
        },
      },
    },
    options: {
      audioOnly,
      videoOnly: false,
      layout: audioOnly ? '' : 'grid',
    },
  };
};

const buildStorageTarget = ({ config, objectKey }) => {
  const keyPath = canonicalObjectPath(safeObjectKey(objectKey));
  const basePath = config.endpoint.pathname.replace(/\/+$/, '');
  if (config.forcePathStyle) {
    return {
      host: config.endpoint.host,
      pathname: `${basePath}/${encodeRfc3986(config.bucket)}/${keyPath}`
        .replace(/\/+/g, '/'),
    };
  }
  return {
    host: `${config.bucket}.${config.endpoint.host}`,
    pathname: `${basePath}/${keyPath}`.replace(/\/+/g, '/'),
  };
};

const createPresignedRecordingObjectUrl = ({
  method = 'GET',
  objectKey,
  now = new Date(),
  expiresSeconds = boundedInteger(
    process.env.CHAT_GROUP_CALL_RECORDING_URL_TTL_SECONDS,
    300,
    60,
    900
  ),
}) => {
  const safeMethod = String(method || '').trim().toUpperCase();
  if (!['GET', 'DELETE'].includes(safeMethod)) {
    throw storageError(
      'Invalid recording storage operation',
      'GROUP_CALL_RECORDING_STORAGE_METHOD_INVALID'
    );
  }
  const config = getRecordingStorageConfiguration();
  const target = buildStorageTarget({ config, objectKey });
  const timestamp = amzTimestamp(now);
  const dateStamp = timestamp.slice(0, 8);
  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const query = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKey}/${credentialScope}`,
    'X-Amz-Date': timestamp,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
    ...(config.sessionToken
      ? { 'X-Amz-Security-Token': config.sessionToken }
      : {}),
  };
  const canonicalQuery = Object.entries(query)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${encodeRfc3986(key)}=${encodeRfc3986(value)}`)
    .join('&');
  const canonicalHeaders = `host:${target.host.toLowerCase()}\n`;
  const canonicalRequest = [
    safeMethod,
    target.pathname,
    canonicalQuery,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    timestamp,
    credentialScope,
    sha256(canonicalRequest),
  ].join('\n');
  const dateKey = hmac(`AWS4${config.secretKey}`, dateStamp);
  const regionKey = hmac(dateKey, config.region);
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = hmac(signingKey, stringToSign, 'hex');
  return `https://${target.host}${target.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
};

const deleteRecordingObject = async ({
  objectKey,
  fetchImpl = global.fetch,
  now = new Date(),
}) => {
  if (typeof fetchImpl !== 'function') {
    throw storageError(
      'Recording storage client is unavailable',
      'GROUP_CALL_RECORDING_STORAGE_CLIENT_UNAVAILABLE'
    );
  }
  const url = createPresignedRecordingObjectUrl({
    method: 'DELETE',
    objectKey,
    now,
    expiresSeconds: 60,
  });
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    boundedInteger(
      process.env.CHAT_GROUP_CALL_RECORDING_STORAGE_TIMEOUT_MS,
      10000,
      1000,
      60000
    )
  );
  try {
    const response = await fetchImpl(url, {
      method: 'DELETE',
      redirect: 'error',
      signal: controller.signal,
    });
    if (response.status === 404) return { deleted: true, alreadyMissing: true };
    if (!response.ok) {
      throw storageError(
        'Recording storage deletion failed',
        `GROUP_CALL_RECORDING_STORAGE_DELETE_${response.status}`
      );
    }
    return { deleted: true, alreadyMissing: false };
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = {
  buildRecordingEgressOutput,
  createPresignedRecordingObjectUrl,
  deleteRecordingObject,
  getRecordingStorageConfiguration,
  recordingObjectKey,
};
