const { isDeepStrictEqual } = require('node:util');
const Blog = require('../models/Blog');
const Article = require('../models/Article');

// The runtime only verifies. A missing or incompatible index needs a reviewed
// migration, never a drop followed by a best-effort rebuild on a live reader.
function searchDefinition(model) {
  return model.schema.indexes().find(([keys]) => Object.values(keys).includes('text'));
}

function matchesSearchIndex(row, fields, options) {
  return row && row.name === options.name && !row.hidden && !row.partialFilterExpression &&
    !row.unique && row.expireAfterSeconds === undefined &&
    row.default_language === options.default_language &&
    (row.language_override ?? 'language') === (options.language_override ?? 'language') &&
    isDeepStrictEqual(row.weights, options.weights) &&
    (isDeepStrictEqual(row.key, { _fts: 'text', _ftsx: 1 }) || isDeepStrictEqual(row.key, fields));
}

async function verify(model) {
  const [fields, options] = searchDefinition(model);
  const indexes = await model.collection.indexes({ maxTimeMS: 3000 });
  const row = indexes.find(index => index.name === options.name);
  if (!matchesSearchIndex(row, fields, options)) {
    throw Object.assign(Error('Weighted search index unavailable'), { code: 'SEARCH_INDEX_MISMATCH' });
  }
}

async function ensureSearchIndexes() {
  const results = await Promise.allSettled([verify(Blog), verify(Article)]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

module.exports = { ensureSearchIndexes, searchDefinition, matchesSearchIndex };
