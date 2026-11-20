const { createHash } = require('node:crypto');

const fixtureRules = new Map([
  ['handmade and local goods', 'fixture-handmade-local'],
  ['books and stationery', 'fixture-books-stationery'],
  ['home decor', 'fixture-home-decor'],
]);
const FIXTURE_RULE_VERSION = 'v1';
const complianceCategories = ({ category, packageContents }) => [
  category, ...(packageContents?.components || []).map(component => component.category),
];
const fixtureRuleFor = category => typeof category === 'string' && fixtureRules.get(category.trim().toLowerCase());

const categoryComplianceOutcome = (fields, checks, now) => {
  const categories = complianceCategories(fields);
  if (!Array.isArray(checks) || checks.length !== categories.length) return null;
  const resolved = categories.every((category, index) => {
    const check = checks[index];
    const ruleId = fixtureRuleFor(category);
    if (!ruleId || check?.category !== category || check.ruleId !== ruleId || check.ruleVersion !== FIXTURE_RULE_VERSION) return false;
    if (check.outcome === 'not_applicable') {
      return typeof check.rationale === 'string' && check.rationale.trim().length > 0 && check.rationale.length <= 500 &&
        check.evidenceRef == null && check.validUntil == null;
    }
    return check.outcome === 'passed' && typeof check.evidenceRef === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(check.evidenceRef) &&
      check.validUntil instanceof Date && check.validUntil > now && check.rationale == null;
  });
  if (!resolved) return null;
  return checks.some(check => check.outcome === 'passed') ? 'passed' : 'not_applicable';
};

const categoryComplianceVersion = ({ listingVersion, checks }) => createHash('sha256').update(JSON.stringify([
  listingVersion, checks.map(({ category, ruleId, ruleVersion, outcome, rationale, evidenceRef, validUntil }) => (
    [category, ruleId, ruleVersion, outcome, rationale, evidenceRef, validUntil]
  )),
])).digest('hex');

module.exports = { FIXTURE_RULE_VERSION, complianceCategories, fixtureRuleFor, categoryComplianceOutcome, categoryComplianceVersion };
