const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prepareSearch, prepareProduct, preparedRank, productSearchRank } = require('./productSearchRank');

test('a product prepared for multiple auctions keeps each organic search score', () => {
  const product = { title: 'Blue   Tea Mug', slug: 'item-42', tags: ['Hand Made'],
    category: ['Kitchen'], description: 'Wheel thrown' };
  const snapshot = prepareProduct(product);
  for (const [query, score] of [
    ['  BLUE tea   mug ', 100], ['Item-42', 100], ['blU', 90], ['mug blue', 75],
    ['-42', 65], ['hand made', 55], ['kitchen', 45], ['thrown', 35],
    ['mug missing', 25], ['unrelated', 0], ['   ', 0],
  ]) {
    assert.equal(productSearchRank(product, query), score, query);
    assert.equal(preparedRank(snapshot, prepareSearch(query)), score, query);
  }
});

test('refreshing product evidence cannot reuse an old prepared title', () => {
  const product = { title: 'Mug' };
  const query = prepareSearch('mug');
  assert.equal(preparedRank(prepareProduct(product), query), 100);
  product.title = 'Spoon';
  assert.equal(preparedRank(prepareProduct(product), query), 0);
});
