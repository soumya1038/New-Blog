const crypto = require('crypto');
const {
  SegmentedFileProtocol,
} = require('livekit-server-sdk');

const hlsError = (message, code) => Object.assign(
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
const hmacHex = (secret, value) => crypto
  .createHmac('sha256', secret)
  .update(value)
  .digest('hex');
const safeStreamId = value => {
  const streamId = String(value || '').trim().toLowerCase();
  if (!/^[a-f0-9-]{36}$/.test(streamId)) {
    throw hlsError(
      'Invalid live-stream HLS identity',
      'CHANNEL_LIVE_STREAM_HLS_KEY_INVALID'
    );
  }
  return streamId;
};
const safePlaylistKey = value => {
  const key = String(value || '').trim();
  if (
    !/^channel-live-streams\/[a-f0-9-]{36}\/(?:index|live)\.m3u8$/.test(key)
  ) {
    throw hlsError(
      'Invalid live-stream HLS playlist key',
      'CHANNEL_LIVE_STREAM_HLS_KEY_INVALID'
    );
  }
  return key;
};
const safeSegmentPrefix = value => {
  const prefix = String(value || '').trim();
  if (
    !/^channel-live-streams\/[a-f0-9-]{36}\/segments\/segment$/.test(prefix)
  ) {
    throw hlsError(
      'Invalid live-stream HLS segment prefix',
      'CHANNEL_LIVE_STREAM_HLS_KEY_INVALID'
    );
  }
  return prefix;
};
const parseHttpsOrigin = value => {
  try {
    const url = new URL(String(value || '').trim());
    if (
      url.protocol !== 'https:'
      || url.username
      || url.password
      || url.search
      || url.hash
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
};

const getLiveStreamHlsConfiguration = () => {
  const bucket = String(process.env.CHAT_LIVE_STREAM_HLS_S3_BUCKET || '').trim();
  const region = String(process.env.CHAT_LIVE_STREAM_HLS_S3_REGION || '').trim();
  const accessKey = String(
    process.env.CHAT_LIVE_STREAM_HLS_S3_ACCESS_KEY || ''
  ).trim();
  const secretKey = String(
    process.env.CHAT_LIVE_STREAM_HLS_S3_SECRET_KEY || ''
  ).trim();
  const sessionToken = String(
    process.env.CHAT_LIVE_STREAM_HLS_S3_SESSION_TOKEN || ''
  ).trim();
  const endpoint = parseHttpsOrigin(
    process.env.CHAT_LIVE_STREAM_HLS_S3_ENDPOINT
      || (region ? `https://s3.${region}.amazonaws.com` : '')
  );
  const cdnBaseUrl = parseHttpsOrigin(
    process.env.CHAT_LIVE_STREAM_HLS_CDN_BASE_URL
  );
  const cdnSigningSecret = String(
    process.env.CHAT_LIVE_STREAM_HLS_CDN_SIGNING_SECRET || ''
  );
  const evidenceId = String(
    process.env.CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID || ''
  ).trim();
  const verifiedViewerLimit = boundedInteger(
    process.env.CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY,
    0,
    0,
    500000
  );
  if (
    !bucket
    || !/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/.test(bucket)
    || !region
    || !/^[a-z0-9-]{2,40}$/.test(region)
    || !accessKey
    || !secretKey
    || !endpoint
    || !cdnBaseUrl
    || cdnSigningSecret.length < 32
    || process.env.CHAT_LIVE_STREAM_HLS_PRIVATE_BUCKET_CONFIRMED !== 'true'
    || process.env.CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED !== 'true'
    || verifiedViewerLimit < 1
    || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,159}$/.test(evidenceId)
  ) {
    throw hlsError(
      'Live-stream HLS delivery is not configured and capacity-verified',
      'CHANNEL_LIVE_STREAM_HLS_NOT_READY'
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
      process.env.CHAT_LIVE_STREAM_HLS_S3_FORCE_PATH_STYLE === 'true',
    cdnBaseUrl,
    cdnSigningSecret,
    evidenceId,
    verifiedViewerLimit,
  };
};

const liveStreamHlsObjectPaths = ({ streamId }) => {
  const safeId = safeStreamId(streamId);
  return {
    playlistObjectKey: `channel-live-streams/${safeId}/index.m3u8`,
    livePlaylistObjectKey: `channel-live-streams/${safeId}/live.m3u8`,
    segmentPrefix: `channel-live-streams/${safeId}/segments/segment`,
  };
};

const buildLiveStreamHlsEgressOutput = ({
  playlistObjectKey,
  livePlaylistObjectKey,
  segmentPrefix,
  audioOnly = false,
}) => {
  const config = getLiveStreamHlsConfiguration();
  const safePlaylist = safePlaylistKey(playlistObjectKey);
  const safeLivePlaylist = safePlaylistKey(livePlaylistObjectKey);
  const safePrefix = safeSegmentPrefix(segmentPrefix);
  return {
    output: {
      segments: {
        protocol: SegmentedFileProtocol.HLS_PROTOCOL,
        filenamePrefix: safePrefix,
        playlistName: safePlaylist,
        livePlaylistName: safeLivePlaylist,
        segmentDuration: boundedInteger(
          process.env.CHAT_LIVE_STREAM_HLS_SEGMENT_SECONDS,
          4,
          2,
          10
        ),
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
            contentDisposition: 'inline',
          },
        },
      },
    },
    options: {
      audioOnly,
      videoOnly: false,
      layout: audioOnly ? '' : 'speaker',
    },
  };
};

const createLiveStreamManifestUrl = ({
  streamId,
  userId,
  playlistObjectKey,
  now = new Date(),
  expiresSeconds = boundedInteger(
    process.env.CHAT_LIVE_STREAM_HLS_MANIFEST_TOKEN_TTL_SECONDS,
    90,
    30,
    300
  ),
}) => {
  const config = getLiveStreamHlsConfiguration();
  const safeId = safeStreamId(streamId);
  const safePlaylist = safePlaylistKey(playlistObjectKey);
  const userKey = String(userId?._id || userId || '').trim();
  if (!/^[a-f0-9]{24}$/i.test(userKey)) {
    throw hlsError(
      'Invalid live-stream viewer identity',
      'CHANNEL_LIVE_STREAM_HLS_VIEWER_INVALID'
    );
  }
  const expiresAt = new Date(now.getTime() + expiresSeconds * 1000);
  const expires = Math.floor(expiresAt.getTime() / 1000);
  const viewer = hmacHex(
    config.cdnSigningSecret,
    `viewer:${safeId}:${userKey}`
  ).slice(0, 32);
  const basePath = config.cdnBaseUrl.pathname.replace(/\/+$/, '');
  const pathname = `${basePath}/${safePlaylist}`.replace(/\/+/g, '/');
  const signature = hmacHex(
    config.cdnSigningSecret,
    `GET\n${pathname}\n${expires}\n${viewer}`
  );
  const query = [
    `expires=${encodeRfc3986(expires)}`,
    `viewer=${encodeRfc3986(viewer)}`,
    `signature=${encodeRfc3986(signature)}`,
  ].join('&');
  return {
    url: `${config.cdnBaseUrl.origin}${pathname}?${query}`,
    expiresAt,
  };
};

module.exports = {
  buildLiveStreamHlsEgressOutput,
  createLiveStreamManifestUrl,
  getLiveStreamHlsConfiguration,
  liveStreamHlsObjectPaths,
};
