const keywordError = (message) => Object.assign(new Error(message), { statusCode: 400, field: 'searchKeywords' });

const normalizeSearchKeywords = (value) => {
  if (value === undefined) return undefined;
  const invalid = () => keywordError('Enter Search Tags as a list of plain-text terms.');
  let aliases = value;
  if (typeof value === 'string') {
    try { aliases = JSON.parse(value); } catch { throw invalid(); }
  }
  if (!Array.isArray(aliases)) throw invalid();

  const keywords = new Map();
  let bytes = 0;
  for (const alias of aliases) {
    if (typeof alias !== 'string') throw invalid();
    const term = alias.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!term) continue;
    if (/[,\p{Cc}\p{Cs}]/u.test(term)) throw invalid();
    const key = term.toLowerCase();
    if (keywords.has(key)) continue;
    bytes += Buffer.byteLength(term, 'utf8');
    if (bytes > 250) throw keywordError('Search Tags exceed 250 bytes. Shorten or remove a few tags.');
    keywords.set(key, term);
  }
  return [...keywords.values()];
};

module.exports = { normalizeSearchKeywords };
