const normalizeSearchTerm = (value = '') =>
  String(value).trim().replace(/\s+/g, ' ').toLowerCase();

const prepareSearch = search => {
  const term = normalizeSearchTerm(search);
  return { term, tokens: term.split(' ').filter(Boolean) };
};

const prepareProduct = product => ({
  title: normalizeSearchTerm(product.title),
  slug: normalizeSearchTerm(product.slug),
  description: normalizeSearchTerm(product.description),
  tags: (product.tags || []).map(normalizeSearchTerm),
  categories: (product.category || []).map(normalizeSearchTerm),
});

const preparedRank = ({ title, slug, description, tags, categories }, { term, tokens }) => {
  if (!term) return 0;

  if (title === term || slug === term) return 100;
  if (title.startsWith(term) || slug.startsWith(term)) return 90;
  if (tokens.length && tokens.every(token => title.includes(token))) return 75;
  if (title.includes(term) || slug.includes(term)) return 65;
  if (tags.some(tag => tag === term || tag.includes(term))) return 55;
  if (categories.some(category => category === term || category.includes(term))) return 45;
  if (description.includes(term)) return 35;
  if (tokens.length && tokens.some(token => title.includes(token) || tags.some(tag => tag.includes(token)))) return 25;
  return 0;
};

const productSearchRank = (product, search) => {
  const query = prepareSearch(search);
  return query.term ? preparedRank(prepareProduct(product), query) : 0;
};

module.exports = { normalizeSearchTerm, productSearchRank, prepareProduct, prepareSearch, preparedRank };
