const subcategories = require('./subcategories.json');

function getEditorFields(body, previous = {}) {
  const category = body.category || previous.category || 'General';
  const subheading = body.subheading === undefined ? previous.subheading ?? '' : body.subheading;
  const subcategory = body.subcategory === undefined
    ? (category === previous.category ? previous.subcategory ?? '' : '') : body.subcategory;
  if (typeof category !== 'string' || typeof subheading !== 'string' || subheading.length > 140 ||
      /[\u0000-\u001f\u007f]/.test(subheading)) {
    return { error: 'Enter a valid category and a single-line subheading of up to 140 characters.' };
  }
  const options = Object.hasOwn(subcategories, category) ? subcategories[category] : subcategories.default;
  if (typeof subcategory !== 'string' || (subcategory && !options.includes(subcategory))) {
    return { error: 'Choose a subcategory for the selected category.' };
  }
  let urls = body.videoUrls;
  if (urls === undefined) return { subheading: subheading.trim(), subcategory };
  if (typeof urls === 'string') {
    try { urls = JSON.parse(urls); } catch { return { error: 'Invalid video list.' }; }
  }
  if (!Array.isArray(urls) || urls.length > 5 || urls.some(url => typeof url !== 'string')) {
    return { error: 'Add up to five video links.' };
  }
  const videoUrls = [...new Set(urls.map(url => url.trim()).filter(Boolean))];
  for (const url of videoUrls) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && url.length <= 2048 &&
          !/[\u0000-\u0020\u007f"'<>\\]/.test(url)) continue;
    } catch { /* Return the same safe error for malformed URLs. */ }
    return { error: 'Use a valid HTTPS video link without credentials.' };
  }
  return { subheading: subheading.trim(), subcategory, videoUrls };
}
module.exports = { getEditorFields, subcategories };
