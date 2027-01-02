const { test } = require('node:test');
const assert = require('node:assert/strict');
const { templates, classify, legacyTemplates, proposeLegacyType } = require('./marketplaceTaxonomy');
const { categoryPlan } = require('./marketplaceCategoryQc');
const { physicalTemplates } = require('./catalogCategoryAttributes');
const { categoryPayload, orderedFields } = require('./catalogSchemaRules');

const mouse = [
  { key: 'connection', value: 'Wired' },
  { key: 'Maximum sensitivity (DPI)', value: '7200' },
  { key: 'Left-handed mode', value: 'No' },
  { key: 'Finish', value: 'Matte' },
];
const classifyMouse = (rows, draft = false) => classify(['Electronics'], 'gaming-mouse-v1', rows, draft);

test('legacy proposals keep existing facts and accept only the selected type fields', () => {
  const p = { category: ['Electronics'], specifications: [
    { key: 'Type', value: 'Controller' }, { key: 'Maximum rated current (mA)', value: '5000' },
  ] };
  const choices = legacyTemplates('Electronics', p.specifications);
  const key = 'motor-controller-v1';
  assert.deepEqual(choices.find(t => t.key === key).savedValues, { maxCurrentMa: '5000' });
  for (const facts of [null, [], { motorType: 'DC' }, { chargeMethod: 'USB' }, { maxCurrentMa: '1e6' },
    { motorType: 'Brushed DC', stock: '9' }, JSON.parse('{"__proto__":"ignored"}')]) {
    assert.throws(() => proposeLegacyType(structuredClone(p), key, facts), { statusCode: 400 });
  }
  const duplicate = structuredClone(p);
  duplicate.specifications.push({ key: 'maxCurrentMa', value: '2000' });
  assert.throws(() => proposeLegacyType(duplicate, key, { motorType: 'AC', maxCurrentMa: '300' }), /duplicate/);
  proposeLegacyType(p, key, { motorType: 'Brushed DC' });
  assert.deepEqual(p.catalogue.attributes, { motorType: 'Brushed DC', maxCurrentMa: 5000 });
  assert.equal(p.specifications[0].value, 'Controller');
  assert.throws(() => proposeLegacyType(p, key, { motorType: 'AC' }, key), { statusCode: 400 });
  const torch = { category: ['Electronics'], specifications: [] };
  proposeLegacyType(torch, 'rechargeable-torch-v1', { chargeMethod: 'USB', replaceableBattery: 'No' });
  assert.equal(torch.catalogue.attributes.replaceableBattery, false);
});

test('each selectable type has a distinct complete route, a supported QC parent and a compilable schema', () => {
  const paths = new Set();
  assert.equal(templates.length, Object.keys(physicalTemplates).length);
  for (const t of templates) {
    assert.ok(t.department && t.category && t.subcategory && t.label);
    assert.ok(categoryPlan([t.category]));
    const path = [t.department, t.category, t.subcategory, t.label].join('/');
    assert.ok(!paths.has(path));
    paths.add(path);
    orderedFields(categoryPayload(physicalTemplates[t.key]));
    const specs = t.fields.filter(f => f.required).map(f => ({
      key: f.label, value: f.values?.[0] ?? String(f.min ?? 'Cotton'),
    }));
    assert.equal(classify([t.category], t.key, specs).templateKey, t.key);
  }
});

test('drafts can be incomplete, while typed submission requires valid canonical values', () => {
  assert.equal(classifyMouse([], true).subcategory, 'Computer accessories');
  assert.deepEqual(classifyMouse(mouse).attributes, { connection: 'Wired', maxDpi: 7200, leftHanded: false });
  for (const input of [[], [{ key: 'Connection', value: 'unknown' }],
    [...mouse, { key: 'CONNECTION', value: 'Wireless' }],
    [mouse[0], { key: 'maxDpi', value: '3.5' }], [mouse[0], { key: 'maxDpi', value: '1e3' }],
    [mouse[0], { key: 'leftHanded', value: 'maybe' }]]) {
    assert.throws(() => classifyMouse(input), { statusCode: 400, field: 'specifications' });
  }
  for (const category of [['Clothing'], [], ['Electronics', 'Other']]) {
    assert.throws(() => classify(category, 'gaming-mouse-v1', mouse), { statusCode: 400 });
  }
  assert.throws(() => classify(['Electronics'], '__proto__', mouse), { statusCode: 400 });
  assert.throws(() => classify(['Books and stationery', 'BOOKS AND STATIONERY'], 'notebook-v1', []), { statusCode: 400 });
  assert.equal(classify(['Books and stationery'], 'notebook-v1', [{ key: 'Page count', value: '96' }]).attributes.pageCount, 96);
});
