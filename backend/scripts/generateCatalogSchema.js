const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const models = { ...require('../models/catalogFoundation'), ...require('../models/marketplaceModeration') };
const { POLICY_VERSION, PILOT_POLICY_VERSION, ROLLOUT_CATEGORIES } = require('../utils/catalogQcPolicy');
const { rules, missingCategoryValue } = require('../utils/marketplaceCategoryQc');

const target = resolve(__dirname, '../../docs/catalog-schema.generated.json');
const schema = {
  generatedBy: 'node backend/scripts/generateCatalogSchema.js',
  policyVersion: POLICY_VERSION,
  physicalPilotPolicyVersion: PILOT_POLICY_VERSION,
  marketplacePolicyVersion: require('../services/moderationListing').policy,
  marketplaceProductExpiryIndex: {key:require('../services/moderationStorage').productIndex,partialFilterExpression:{qcManaged:true}},
  physicalRolloutCategories: ROLLOUT_CATEGORIES,
  marketplaceCategoryRules: rules,
  marketplaceProductTypes: require('../utils/marketplaceTaxonomy').templates,
  marketplaceMissingCategoryValue: { pattern: missingCategoryValue.source, flags: missingCategoryValue.flags },
  models: Object.fromEntries(Object.entries(models).map(([name, model]) => [name, {
    collection: model.collection.name,
    bsonSchema: model.schema.toJSONSchema({ useBsonType: true }),
    indexes: model.schema.indexes(),
  }])),
};
const generated = `${JSON.stringify(schema, null, 2)}\n`;

if (process.argv.includes('--check')) {
  if (!existsSync(target) || readFileSync(target, 'utf8').replace(/\r\n/g, '\n') !== generated) {
    console.error('Catalog schema is out of date. Run node backend/scripts/generateCatalogSchema.js');
    process.exitCode = 1;
  } else console.log(`Catalog schema is current (${Object.keys(models).length} models).`);
} else {
  writeFileSync(target, generated);
  console.log(`Generated docs/catalog-schema.generated.json (${Object.keys(models).length} models).`);
}
