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
      await doc.save();
      const path = 'moderation/seller/legacy/' + doc.id;
      const state = await http.call(seller, path);
      assert.equal(state.category, category);
      assert.equal(state.reclassify, true);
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
      await http.call(seller, path, body);
      assert.deepEqual([...(await Product.findById(doc.id)).category], ['Other', 'Technology']);
      assert.equal((await Product.findById(doc.id)).countryOfOrigin, '');
    } else {
      d.rows[0].categoryDetails = details;
      if (category === 'Clothing') {
        doc.variantListings = ['Blue', 'Green'].map((color, i) => ({
          id: color, sku: 'shirt-' + color, active: true, price: 200 + i, stock: 5,
          values: { Color: color }, images: ['https://example.invalid/shirt-' + color],
        }));
        d.rows = doc.variantListings.map(v => ({ ...d.rows[0], id: v.id, alt: [v.id + ' shirt'] }));
      }
      await stage(doc, submission, true);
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
    assert.deepEqual([...approved.category], [category]);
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
      const next = { ...request(), revision: review.revision, baseStock: JSON.stringify(review.baseStock), declarations: d };
      await http.call(seller, path, next, 200, false, 'PUT');
      const revision = await Flag.findOne({ productId: doc._id, revision: review.revision + 1 });
      const decide = 'moderation/cases/' + revision.id + '/decide';
      await http.call(null, 'marketplace/' + approved.slug, null, 404);
      await http.call(admin, decide, { ...proof, version: 0 }, 200, true);
      await http.call(admin, decide, { ...approve, version: 1 }, 200, true);
      await http.call(admin, 'moderation/cases/' + flag.id + '/revoke',
        { confirmRevoke: true, message: 'Stale case' }, 409, true);
      const restored = await http.call(null, 'marketplace/' + approved.slug);
      assert.equal(restored.product._id, doc.id);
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
