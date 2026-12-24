// The schema owner provisions these keys before the first worker starts.
// Do not race migrations or consume work with missing uniqueness guarantees.
function fulfillmentKeys() {
  return [
    [require('../models/IdempotencyKey'), { key: 1 }],
    [require('../models/Shipment'), { orderId: 1, sellerId: 1, provider: 1 }],
    [require('../models/SellerEarning'), { orderId: 1, sellerId: 1 }],
  ];
}

async function verifyFulfillmentIndexes() {
  for (const [model, key] of fulfillmentKeys()) {
    const indexes = await model.collection.indexes({ maxTimeMS: 10000 });
    const matches = indexes.some(index => index.unique && !index.sparse && !index.hidden &&
      !index.partialFilterExpression && !index.collation && index.expireAfterSeconds === undefined &&
      JSON.stringify(index.key) === JSON.stringify(key));
    if (!matches) throw Error('Missing required unique index for ' + model.modelName);
  }
}

function schemaOptions(env = process.env) {
  const mode = env.MONGODB_SCHEMA_MODE || 'automatic';
  if (mode === 'automatic') return {};
  if (mode !== 'provisioned') throw Error('Invalid MONGODB_SCHEMA_MODE');
  return { autoIndex: false, autoCreate: false };
}

module.exports = { schemaOptions, verifyFulfillmentIndexes, fulfillmentKeys };
