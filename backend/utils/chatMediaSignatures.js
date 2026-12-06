const fs = require('fs');

const readHeader = async (filePath, length = 16) => {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const getAudioVideoSignatureError = async file => {
  const header = await readHeader(file.path);
  const mime = String(file.mimetype || '').toLowerCase();
  const ascii = header.toString('ascii');
  const isIsoMedia = header.length >= 12 && ascii.slice(4, 8) === 'ftyp';
  const isWebm = header.length >= 4 && header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  const isOgg = ascii.startsWith('OggS');
  const isWave = ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WAVE';
  const isMp3 = ascii.startsWith('ID3') || (header.length >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0);
  if (mime.startsWith('video/') && !(isIsoMedia || isWebm)) return 'Video file content does not match its declared type';
  if (mime.startsWith('audio/') && !(isIsoMedia || isWebm || isOgg || isWave || isMp3)) return 'Audio file content does not match its declared type';
  return null;
};

module.exports = { getAudioVideoSignatureError };
