// Called only from the disposable moderation replica. Never import hosted credentials.
const assert = require('node:assert/strict');
const Product = require('../models/Product');
const { ModerationFlag: Flag } = require('../models/marketplaceModeration');
const { CatalogQcDecision } = require('../models/catalogFoundation');
const { stage, blocks } = require('../services/moderationListing');
const { check } = require('../services/moderationCheckout');
const { categoryPlan, rules, matchesRule } = require('../utils/marketplaceCategoryQc');

module.exports = async ({ seller, admin, original, request, http, verify, action, approve, address }) => {
  assert.equal(process.env.NODE_ENV, 'test');
  for (const labels of [['Other'], ['Technology'], ['Clothing', 'Electronics'], ['Home decor', 'Other']])
    assert.equal(categoryPlan(labels), null);
  assert.equal(categoryPlan(['Other'], true), null);
  assert.equal(categoryPlan(['Technology', 'Clothing'], true), null);
  const cases = {
    Electronics: { model: 'Local wired mouse M100', power: 'USB 5 V', compatibility: 'USB desktop',
      safety: 'Wired only, no battery or radio', warranty: 'Manufacturer one year' },
    Clothing: { material: 'Cotton', fit: 'Medium, chest 100 cm', care: 'Cold wash', label: 'Local cotton shirt S10' },
    Footwear: { material: 'Canvas', sole: 'Rubber', fit: 'UK size 7', label: 'Local canvas shoes F20' },
  };
  for (const [category, details] of Object.entries(cases)) {
    const conversion = category === 'Electronics';
    const doc = original();
    doc.title = 'Local sample ' + category;
    doc.description = 'Local sample for ' + category + ' category verification with a complete labelled gallery.';
    doc.physical.sku = 'case-' + category;
    doc.category = conversion ? ['Other', 'Technology'] : [category];
    const submission = request();
    const d = submission.declarations;
    d.templateKey = '';
    d.contents = doc.title;
    if (conversion) {
      doc.qcManaged = undefined;
      doc.status = 'active';
      doc.countryOfOrigin = '';
      doc.price = 1499;
      d.rows[0].floor = 1299;
      doc.searchKeywords = undefined;
      doc.physical.returnWindowDays = undefined;
      doc.specifications = [{ key: 'Finish', value: 'Matte' }, { key: 'Button count', value: '5' }];
      await doc.save();
      const path = 'moderation/seller/legacy/' + doc.id;
      const state = await http.call(seller, path);
      assert.equal(state.category, category);
      assert.equal(state.reclassify, true);
      const mouse = state.templates.find(t => t.key === 'gaming-mouse-v1');
      assert.deepEqual(mouse.savedValues, { buttonCount: '5' });
      assert.equal(state.product.templateKey, '');
      assert.ok(state.templates.every(t => t.primary === 'Electronics'));
      assert.ok(state.templates.some(t => t.key === 'charging-module-v1'));
      assert.ok(state.templates.some(t => t.key === 'motor-controller-v1'));
      assert.ok(state.templates.some(t => t.key === 'rechargeable-torch-v1'));
      await http.call(seller, 'marketplace/seller/products/' + doc.id, {
        category: ['Electronics'], templateKey: 'gaming-mouse-v1',
        specifications: [{ key: 'Connection', value: 'Wireless' }],
      }, 409, false, 'PUT');
      assert.deepEqual(state.corrections, ['countryOfOrigin', 'searchKeywords', 'returnWindowDays']);
      const body = { version: state.version, revision: 0, requestKey: submission.requestKey, declarations: d, confirmed: true };
      await http.call(seller, path, body, 409);
      body.corrections = { countryOfOrigin: 'India', searchKeywords: ['mouse'], returnWindowDays: 7 };
      await http.call(seller, path, { ...body, corrections: { ...body.corrections, price: 1 } }, 400);
      await http.call(seller, path, { ...body, corrections: { ...body.corrections, returnWindowDays: 2 } }, 400);
      await http.call(seller, path, body, 400);
      d.confirmElectronics = true;
      await http.call(seller, path, body, 400);
      d.rows[0].categoryDetails = { ...details, power: 'unknown' };
      await http.call(seller, path, body, 400);
      d.rows[0].categoryDetails = { ...details, compatibility: 'Not specified' };
      await http.call(seller, path, body, 400);
      d.rows[0].categoryDetails = details;
      await http.call(seller, path, { ...body, catalogueAttributes: { connection: 'Wired' } }, 400);
      d.templateKey = 'gaming-mouse-v1';
      for (const catalogueAttributes of [{}, { connection: 'Invalid' }, { connection: ['Wired'] },
        { connection: 'Wired', price: '1' }, { connection: 'Wired', buttonCount: '500' }])
        await http.call(seller, path, { ...body, catalogueAttributes }, 400);
      body.catalogueAttributes = { connection: 'Wired', buttonCount: '6' };
      await http.call(seller, path, { ...body, declarations: { ...d, templateKey: 'shirt-v1' } }, 400);
      await http.call(seller, path, { ...body, declarations: { ...d, confirmElectronics: false } }, 400);
      await http.call(seller, path, { ...body, version: 'stale' }, 409);
      const results = await Promise.all([http.call(seller, path, body), http.call(seller, path, body)]);
      assert.equal(results.filter(res => res.replay).length, 1);
      assert.equal(await Flag.countDocuments({ productId: doc._id }), 1);
      await http.call(seller, path, { ...body, catalogueAttributes: { connection: 'Wireless' } }, 409);
      const pending = await Product.findById(doc.id);
      assert.equal(pending.catalogue, undefined);
      assert.equal(pending.specifications[1].value, '5');
      assert.ok(!(await http.call(null, 'marketplace?category=Gaming%20mouse')).products.some(p => p._id === doc.id));
      assert.deepEqual([...(await Product.findById(doc.id)).category], ['Other', 'Technology']);
      assert.equal((await Product.findById(doc.id)).countryOfOrigin, '');
    } else {
      d.rows[0].categoryDetails = details;
      if (category === 'Clothing') {
        d.templateKey = 'shirt-v1';
        doc.specifications = [{ key: 'Main fabric', value: 'Cotton' }, { key: 'Sleeve length', value: 'Long' }];
        doc.variantListings = ['Blue', 'Green'].map((color, i) => ({
          id: color, sku: 'shirt-' + color, active: true, price: 200 + i, stock: 5,
          values: { Color: color }, images: ['https://example.invalid/shirt-' + color],
        }));
        d.rows = doc.variantListings.map(v => ({ ...d.rows[0], id: v.id, alt: [v.id + ' shirt'] }));
      }
      if (category === 'Footwear') {
        doc.qcManaged = undefined;
        doc.status = 'active';
        doc.specifications = [{ key: 'Fastening', value: 'Strap' }];
        doc.catalogue = require('../utils/marketplaceTaxonomy').classify(doc.category, 'sandals-v1', doc.specifications);
        await doc.save();
        assert.ok(!(await http.call(null, 'marketplace?category=Sandals')).products.some(p => p._id === doc.id));
        const path = 'moderation/seller/legacy/' + doc.id;
        const { version } = await http.call(seller, path);
        const body = { version, revision: 0, requestKey: submission.requestKey, confirmed: true };
        await http.call(seller, path, { ...body, declarations: { ...d, templateKey: 'sneakers-v1' } }, 400);
        await http.call(seller, path, { ...body, declarations: d }, 200);
      } else await stage(doc, submission, true);
    }
    const flag = await Flag.findOne({ productId: doc._id });
    const offers = flag.snapshot.compilation.listing.offers;
    assert.equal(flag.snapshot.categoryRule.version, rules[category].version);
    assert.deepEqual(blocks(flag.snapshot), []);
    assert.ok(blocks({ ...flag.snapshot, categoryRule: undefined }).length);
    const variants = offers.map(o => o.variantId);
    const proof = { ...verify, variants, offers: variants.map(variantId => ({ variantId, result: 'verified',
      ruleVersion: rules[category].version, categoryConfirmed: true, packPhoto: 0,
      categoryReference: 'Local review ' + category + ' ' + variantId })) };
    for (const patch of [{ result: 'inapplicable' }, { categoryReference: '' },
      { ruleVersion: 'old' }, { categoryConfirmed: false }, { categoryReference: 'Not specified' }]) {
      const invalid = structuredClone(proof);
      Object.assign(invalid.offers.at(-1), patch);
      await assert.rejects(action(admin, invalid, flag), /category/);
    }
    await action(admin, proof, flag);
    await action(admin, approve, flag);
    const approved = await Product.findById(doc.id);
    if (conversion) {
      assert.equal(approved.catalogue.templateKey, 'gaming-mouse-v1');
      const { audit, assessment } = require('./auditMarketplaceHierarchy');
      const report = await audit(Product.db);
      assert.ok(report.states.linked >= 1);
      const current = approved.toObject();
      const record = await Flag.findById(flag._id).lean();
      const state = (p, f = record, open = false) => assessment(p, f, open, new Date()).state;
      assert.equal(state(current), 'linked');
      assert.equal(state(current, record, true), 'reviewOpen');
      assert.equal(state(current, { ...record, fingerprint: 'stale' }), 'checkRecord');
      assert.equal(state({ ...current, catalogue: undefined }), 'needsProjectionReview');
      assert.equal(state({ ...current, qcValidUntil: new Date(0) }), 'hold');
      assert.equal(state({ ...current, status: 'paused' }), 'inactive');
      assert.equal(state({ ...current, qcBlocked: true }), 'hold');
      assert.equal(state({ ...current, catalogue: { ...current.catalogue, department: 'Incorrect' } }), 'checkRecord');
      assert.deepEqual(approved.catalogue.attributes, { connection: 'Wired', buttonCount: 6 });
      assert.equal(approved.specifications.find(s => s.key === 'Finish').value, 'Matte');
      assert.deepEqual(flag.snapshot.originalCategories, ['Other', 'Technology']);
      assert.ok((await http.call(null, 'marketplace?category=Gaming%20mouse')).products.some(p => p._id === doc.id));
      assert.ok((await http.call(null, 'marketplace/catalogue/sections')).products.some(p => p._id === doc.id));
    }
    assert.deepEqual([...approved.category], [category]);
    if (category === 'Clothing') assert.equal(approved.catalogue.attributes.sleeveLength, 'Long');
    if (category === 'Footwear') assert.equal(approved.catalogue.templateKey, 'sandals-v1');
    assert.equal(approved.countryOfOrigin, 'India');
    assert.equal(approved.physical.returnWindowDays, 7);
    const decision = await CatalogQcDecision.findOne({ subjectId: doc._id, outcome: 'approved' }).lean();
    assert.ok(matchesRule(flag.snapshot, decision.marketplaceReview));
    assert.equal(decision.marketplaceReview.verifiedOffers.length, variants.length);
    for (const variant of variants) {
      const binding = await check(approved, variant === 'default' ? null : variant, address, null);
      assert.ok(binding.qcOfferId);
      if (conversion) await require('./smokeSellerProductJourney')({ http, seller, admin, address, approved, binding });
    }
    if (conversion) {
      // A revoked publication stays off sale until another verified revision.
      const path = 'marketplace/seller/products/' + doc.id;
      const { review } = await http.call(seller, path);
      const templateKey = 'gaming-mouse-v1';
      const next = { ...request(), revision: review.revision, baseStock: JSON.stringify(review.baseStock),
        templateKey, declarations: { ...d, templateKey }, catalogue: { department: 'Forged' },
        specifications: [{ key: 'Connection', value: 'Wired' }, { key: 'Maximum sensitivity (DPI)', value: '7200' }] };
      for (const patch of [{ templateKey: 'shirt-v1' }, { specifications: [] },
        { specifications: [{ key: 'Connection', value: 'Unlisted' }] }]) {
        await http.call(seller, path, { ...next, ...patch }, 400, false, 'PUT');
      }
      await http.call(seller, path, next, 200, false, 'PUT');
      const revision = await Flag.findOne({ productId: doc._id, revision: review.revision + 1 });
      assert.equal(revision.snapshot.product.catalogue.department, 'Tech');
      assert.equal(revision.snapshot.attrs.maxDpi, 7200);
      const changed = structuredClone(revision.snapshot);
      changed.product.catalogue.subcategory = 'Audio';
      assert.ok(blocks(changed).length);
      assert.ok(blocks({ ...revision.snapshot, attrs: { maxDpi: 1 } }).length);
      const navigate = async label => http.call(null, 'marketplace?includeCategories=true&category=' + encodeURIComponent(label));
      const listed = async label => (await navigate(label))
        .products.some(p => p._id === doc.id);
      assert.equal(await listed('Gaming mouse'), false);
      const beforeCount = (await navigate('Tech')).navigation.categories
        .find(c => c.label === 'Computer accessories')?.count || 0;
      const decide = 'moderation/cases/' + revision.id + '/decide';
      await http.call(null, 'marketplace/' + approved.slug, null, 404);
      assert.ok(!(await http.call(null, 'marketplace/catalogue/sections')).products.some(p => p._id === doc.id));
      await http.call(admin, decide, { ...proof, version: 0 }, 200, true);
      await http.call(admin, decide, { ...approve, version: 1 }, 200, true);
      await http.call(admin, 'moderation/cases/' + flag.id + '/revoke',
        { confirmRevoke: true, message: 'Stale case' }, 409, true);
      const restored = await http.call(null, 'marketplace/' + approved.slug);
      assert.equal(restored.product._id, doc.id);
      assert.equal(restored.product.catalogue.attributes.maxDpi, 7200);
      for (const label of ['Tech', 'Electronics', 'Computer accessories', 'Gaming mouse'])
        assert.equal(await listed(label), true, label);
      assert.equal(await listed('Fashion'), false);
      const pathLabels = ['Tech', 'Computer accessories', 'Gaming mouse'];
      for (let i = 0; i < pathLabels.length; i++) {
        const parent = await navigate(pathLabels[i - 1] || '');
        const link = parent.navigation.categories.find(c => c.label === pathLabels[i]);
        const child = await navigate(pathLabels[i]);
        assert.equal(link.count, child.total);
        assert.deepEqual(child.navigation.trail, pathLabels.slice(0, i + 1));
        if (i === 1) assert.equal(link.count, beforeCount + 1);
      }
      const intersection = await http.call(null, 'marketplace?category=Fashion&search=mouse');
      assert.ok(!intersection.products.some(p => p._id === doc.id));
      const typedSearch = await http.call(null, 'marketplace?search=computer%20accessories');
      assert.ok(typedSearch.products.some(p => p._id === doc.id && p.searchKeywords === undefined));
      if (process.env.CATALOGUE_FILTER_LOAD === 'true') {
        // Local fixture only. Vary the filter to exercise distinct query shapes as well as coalescing.
        const labels = ['Tech', 'Electronics', 'Computer accessories', 'Gaming mouse', 'Fashion'];
        for (const concurrency of [1, 8, 32]) {
          const durations = [];
          const before = performance.now();
          const cpu = process.cpuUsage();
          await Promise.all(Array.from({ length: concurrency }, async (_, client) => {
            for (let i = client; i < 160; i += concurrency) {
              const start = performance.now();
              const label = labels[i % labels.length];
              assert.equal(await listed(label), label !== 'Fashion');
              durations.push(performance.now() - start);
            }
          }));
          const used = process.cpuUsage(cpu);
          durations.sort((a, b) => a - b);
          console.log('Catalogue filters', { concurrency, requests: durations.length,
            rps: Math.round(160000 / (performance.now() - before)),
            p95ms: Math.ceil(durations[Math.ceil(0.95 * durations.length) - 1]),
            cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576) });
        }
      }
      assert.equal((await Product.findById(doc.id)).qcBlocked, false);
      const history = (await http.call(seller, 'moderation/seller')).items.filter(f => f.productId === doc.id);
      assert.equal(history.find(f => f._id === flag.id).paused, true);
      assert.equal(history.find(f => f._id === revision.id).paused, false);
      const cases = (await http.call(admin, 'moderation/cases?view=history&q=' + doc.id)).items;
      assert.equal(cases.find(f => f._id === flag.id).revoked, true);
      assert.equal(cases.find(f => f._id === revision.id).revoked, false);
      console.log('PASS fresh seller revision and admin verification restore the same product URL');
    }
    decision.marketplaceReview.verifiedOffers[0].ruleVersion = 'old';
    assert.equal(matchesRule(flag.snapshot, decision.marketplaceReview), false);
    console.log('PASS marketplace category evidence, publication and checkout', category, variants.length);
  }
};
