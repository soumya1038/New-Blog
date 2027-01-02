const { templates } = require('../utils/marketplaceTaxonomy');

// The primary category is also a legacy filter. Keep it as a direct entry
// alongside reviewed departments so older inventory never inherits a path.
const paths = templates.map(t => ({
  key: t.key, labels: [t.department, t.subcategory, t.label],
}));
const reserved = [...new Set(paths.flatMap(t => t.labels))];
const cap = 48;

function trailFor(category) {
  if (!category) return [];
  const path = paths.find(t => t.labels.includes(category));
  return path ? path.labels.slice(0, path.labels.indexOf(category) + 1) : [category];
}

// Build this expression only for clients requesting navigation. Use the same
// versioned keys and review gate as the controller's category predicate.
function labelsFor({ category, reviewed, maxLength }) {
  const children = new Map();
  for (const { key, labels } of paths) {
    const step = category ? labels.indexOf(category) + 1 : 0;
    if ((category && !step) || !labels[step]) continue;
    if (!children.has(labels[step])) children.set(labels[step], []);
    children.get(labels[step]).push(key);
  }
  const typed = children.size ? { $cond: [
    { $and: [{ $eq: ['$type', 'physical'] }, ...(reviewed ? [{ $eq: ['$qcManaged', true] }] : [])] },
    { $switch: { branches: [...children].map(([label, keys]) => ({
      case: { $in: ['$catalogue.templateKey', keys] }, then: [label],
    })), default: [] } }, [],
  ] } : [];
  if (category) return typed;
  const flat = { $filter: {
    input: { $ifNull: ['$category', []] },
    cond: { $cond: [{ $eq: [{ $type: '$$this' }, 'string'] }, { $and: [
      { $regexMatch: { input: '$$this', regex: /^[^\s,\x00-\x1f\x7f](?:[^,\x00-\x1f\x7f]*[^\s,\x00-\x1f\x7f])?$/ } },
      { $lte: [{ $strLenCP: '$$this' }, maxLength] },
      { $or: [{ $ne: ['$type', 'physical'] }, { $not: [{ $in: ['$$this', reserved] }] }] },
    ] }, false] },
  } };
  return { $setUnion: [flat, typed] };
}

const categoryCounts = [
  { $unwind: '$labels' },
  { $group: { _id: '$labels', count: { $sum: 1 } } },
  { $sort: { count: -1, _id: 1 } },
  { $limit: cap },
  { $project: { _id: 0, label: '$_id', count: 1 } },
];

module.exports = { labelsFor, categoryCounts, trailFor };
