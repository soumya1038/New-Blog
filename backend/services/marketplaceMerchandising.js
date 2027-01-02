// Editorial windows in India time. These collections never change a price,
// enrol a seller in a campaign, or claim an event discount.
const calendar = [
  [1, 3, 'new-year', 'New year essentials', ['Technology', 'Electronics', 'Writing', 'Books and stationery', 'Home decor']],
  [4, 5, 'summer', 'Summer picks', ['Clothing', 'Footwear', 'Kitchen', 'Lifestyle']],
  [6, 8, 'back-to-study', 'Back to study', ['Books and stationery', 'Writing', 'Education', 'Electronics', 'Technology']],
  [9, 11, 'festive', 'Festive finds', ['Handmade and local goods', 'Home decor', 'Clothing', 'Kitchen', 'Art']],
  [12, 12, 'year-end', 'Year-end gift ideas', ['Books and stationery', 'Handmade and local goods', 'Technology', 'Electronics', 'Music']],
];
const offset = 330 * 60000;

function seasonAt(now) {
  const local = new Date(now + offset);
  const month = local.getUTCMonth() + 1;
  const [first, last, slug, name, categories] = calendar.find(([a, b]) => a <= month && month <= b);
  const boundary = index => new Date(Date.UTC(local.getUTCFullYear(), index, 1) - offset).toISOString();
  return { id: 'season:' + slug, name, startsAt: boundary(first - 1), endsAt: boundary(last), categories };
}

// Reuse the hydrated public cards. A placement can only reference a member
// of its own ranked section, including the exact variant used for its price.
function merchandising(items, sections, season) {
  const pictured = key => {
    const p = items.get(key);
    return p?.type === 'physical' && p.thumbnail && p.price > 0;
  };
  const deals = sections.find(s => s.id === 'latest-deals')?.items || [];
  const featuredDealId = deals.find(key => pictured(key) && items.get(key).compareAtPrice > items.get(key).price);
  const promotion = featuredDealId ? { featuredDealId } : {};
  const group = sections.find(s => s.id === season.id);
  if (!group) return promotion;
  const keys = group.items.filter(pictured);
  const coverId = keys.find(k => !featuredDealId || String(items.get(k)._id) !== String(items.get(featuredDealId)._id));
  if (keys.length > 1 && coverId) {
    const { id, name, startsAt, endsAt } = season;
    sections.push({ id, name, startsAt, endsAt, coverId, items: keys });
  }
  sections.splice(sections.indexOf(group), 1);
  return promotion;
}

module.exports = { seasonAt, merchandising };
