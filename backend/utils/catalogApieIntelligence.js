const { canonicalHash, orderedFields, qualityIssue, validClaimValue } = require('./catalogSchemaRules');

const ENGINE = 'catalog-rules-2';
const SOURCE_LIMIT = 5000;
const MAX_SUGGESTIONS = 16;
const unresolvedLabel = /^(?:t\.?\s*b\.?\s*c\.?|undecided|not applicable|coming soon)$/iu;
const ordinals = ['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'];
const labelKey = value => value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
const normalized = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const typed = (field, raw) => {
  const value = raw.trim();
  if (field.type === 'boolean') return /^(yes|true)$/i.test(value) ? true : /^(no|false)$/i.test(value) ? false : undefined;
  if (field.type === 'number') {
    const number = field.unit && value.endsWith(' ' + field.unit) ? value.slice(0, -field.unit.length - 1) : value;
    return /^-?\d+$/.test(number) ? Number(number) : undefined;
  }
  if (field.type === 'enum') return field.values.find(item => item.toLowerCase() === value.toLowerCase());
  return field.presets?.find(item => item.toLowerCase() === value.toLowerCase()) ?? value;
};

// These clauses are deliberately anchored. A fragment in long, uncertain prose supplies no fact.
const clauses = [
  ['pageCount', /^(?:this|the) notebook has (\d+) pages?[.]?$/i],
  ['coverType', /^(?:the|this) (?:notebook )?cover is (softcover|hardcover)[.]?$/i],
  ['material', /^(?:this|the) bookmark is made from ([\p{L}][\p{L} -]{0,64})[.]?$/iu],
];

const extractSuggestions = (schema, sources) => {
  const fields = orderedFields(schema.payload).filter(field => field.scope === 'product' && !field.evidenceRequired);
  const labels = new Map();
  for (const field of fields) for (const name of [field.key, field.label]) {
    const key = labelKey(name);
    labels.set(key, !labels.has(key) || labels.get(key) === field ? field : null);
  }
  const candidates = new Map();
  const add = (field, raw, source, lineNo, excerpt, prose) => {
    const value = typed(field, raw);
    const issue = qualityIssue(field, value ?? raw);
    const valid = value !== undefined && !unresolvedLabel.test(raw.trim()) && !issue &&
      validClaimValue(schema.categoryKey, field, value);
    const method = source.method === 'notes' ? prose ? 'constrained_prose' : 'explicit_label' : source.method;
    const provenance = { method, sourceHash: source.hash, sourceVersion: source.version, extractorVersion: ENGINE,
      location: source.method === 'document_ocr' ? 'Page 1, line ' + lineNo : 'Line ' + lineNo, excerpt: excerpt.slice(0, 240) };
    if (!candidates.has(field.key)) candidates.set(field.key, []);
    candidates.get(field.key).push({ value, valid, issue, provenance });
  };
  for (const source of sources) {
    source.text.split(/\r?\n/).forEach((line, index) => {
      const match = /^\s*([^:=]{1,80})\s*[:=]\s*(.*?)\s*$/u.exec(line);
      const field = match && labels.get(labelKey(match[1]));
      if (field) return add(field, match[2], source, index + 1, line, false);
      for (const [key, clause] of clauses) {
        const field = fields.find(item => item.key === key);
        const match = field && clause.exec(line.trim());
        if (match) add(field, match[1], source, index + 1, line, true);
      }
    });
  }
  const suggestions = [], issues = [];
  for (const field of fields) {
    const rows = candidates.get(field.key);
    if (!rows) continue;
    const values = new Set(rows.filter(row => row.valid).map(row => canonicalHash(row.value)));
    if (values.size !== 1 || rows.some(row => !row.valid)) {
      const ambiguous = rows.find(row => row.issue === 'AMBIGUOUS_VALUE');
      issues.push({ field: field.key, label: field.label, code: values.size > 1 ? 'CONFLICT' : 'UNCERTAIN_SOURCE',
        ...(ambiguous && { reason: ambiguous.issue, provenance: ambiguous.provenance }),
      });
      continue;
    }
    if (suggestions.length >= MAX_SUGGESTIONS) continue;
    const row = rows[0];
    const explicit = row.provenance.method === 'explicit_label';
    suggestions.push({ id: field.key, field: field.key, label: field.label, type: field.type, value: row.value,
      uncertainty: explicit ? 'stated' : 'check_transcription',
      explanation: explicit ? 'The seller notes explicitly name this field.' :
        row.provenance.method === 'constrained_prose' ? 'Read from a short, supported statement. Check the wording.' :
          'Read from text recognized by local OCR. Compare it with the original.',
      provenance: row.provenance });
  }
  return { suggestions, issues };
};

const gtin = raw => {
  const digits = typeof raw === 'string' ? raw.replace(/[ -]/g, '') : '';
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits) || /^0+$/.test(digits)) return null;
  const sum = [...digits].reverse().reduce((count, digit, index) => count + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0 ? digits.padStart(14,'0') : null;
};
const identity = ({ title = '', categoryKey, attributes = {}, notes = '' }) => {
  const original = title.slice(0, 200);
  const canonical = normalized(original
    .replace(/\b(\d+)(?:st|nd|rd|th) edition\b/gi, 'edition $1')
    .replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) edition\b/gi,
      (_, word) => 'edition ' + (ordinals.indexOf(word.toLowerCase()) + 1))
    .replace(/\bpack of (\d+)\b/gi, 'pack $1')
    .replace(/\b(\d+)[ -]+pack\b/gi, 'pack $1'));
  const labeled = new Map();
  for (const [, label, raw] of notes.matchAll(/^\s*(GTIN|Brand|Model|Edition|Pack|Colour|Color|Size)\s*[:=]\s*([^\r\n]{1,80})$/gim)) {
    const key = label.toLowerCase().replace(/^color$/, 'colour');
    if (!labeled.has(key)) labeled.set(key, new Set());
    labeled.get(key).add(key === 'gtin' ? gtin(raw.trim()) :
      qualityIssue({ key:'identity' }, raw.trim()) ? null : normalized(raw));
  }
  const conflicted = [...labeled.values()].some(values => values.size > 1);
  const labels = Object.fromEntries([...labeled].map(([key, values]) => [key, [...values][0]]));
  const markers = Object.fromEntries(['edition','pack','model','brand','size','colour'].flatMap(key => {
    const value = labels[key] ||
      new RegExp('(?:^| )' + key + ' ([a-z0-9]+)(?: |$)').exec(canonical)?.[1];
    return value ? [[key, normalized(value)]] : [];
  }));
  const model = /\bmodel\s+([a-z0-9][a-z0-9/-]{0,30})/i.exec(original)?.[1];
  if (model) markers.model = model.toLowerCase();
  const pages = /\b(\d+) pages?\b/.exec(canonical)?.[1];
  if (pages) markers.pageCount = Number(pages);
  for (const key of ['pageCount','coverType','pageLayout','material','widthMm','heightMm','lengthMm']) {
    if (attributes[key] != null) markers[key] = typeof attributes[key] === 'string' ? normalized(attributes[key]) : attributes[key];
  }
  return { original, categoryKey, markers, canonical, conflicted, gtin: gtin(labels.gtin || /\bgtin\s*[:=]\s*(\d{8,14})\b/i.exec(original)?.[1]) };
};
const rankMatches = (subject, candidates) => {
  if (subject.conflicted || (!subject.canonical && !subject.gtin)) return [];
  const tokens = new Set(subject.canonical.split(' ').filter(Boolean));
  return candidates.flatMap(candidate => {
    const { id, ...row } = candidate;
    if (row.conflicted || subject.categoryKey !== row.categoryKey || (subject.gtin && row.gtin && subject.gtin !== row.gtin) ||
      Object.keys(subject.markers).some(key => row.markers[key] !== undefined && row.markers[key] !== subject.markers[key])) return [];
    const other = new Set(row.canonical.split(' ').filter(Boolean));
    const shared = [...tokens].filter(word => other.has(word)).length;
    const similarity = shared / Math.max(1, new Set([...tokens, ...other]).size);
    const barcode = subject.gtin && subject.gtin === row.gtin;
    if (!barcode && (shared < 2 || similarity < 0.8)) return [];
    return [{ id, title: row.original, score: barcode ? 1 : similarity,
      reason: barcode ? 'Matching declared GTIN with a valid checksum. Registry verification is unavailable.' :
        similarity === 1 ? 'Same normalized title and no conflicting reported identity details.' :
          'High title overlap and no conflicting reported identity details.' }];
  }).sort((a,b) => b.score - a.score || String(a.id).localeCompare(String(b.id))).slice(0, 5);
};

const questionCost = field => field.key === 'description' ? 5 : field.type === 'text' ? 3 : 2;
const planQuestions = (schema, compilation, suggestions = []) => {
  const fields = orderedFields(schema.payload);
  const facts = new Set(compilation.resolvedFacts.filter(fact => !fact.variantId).map(fact => fact.field));
  const unresolved = new Set(compilation.applicability.filter(row => row.state === 'unresolved').map(row => row.field));
  const waiting = key => fields.filter(field => field.required && field.condition?.field === key && unresolved.has(field.key)).length;
  const singles = compilation.questions.map(question => {
    const field = fields.find(row => row.key === question.field);
    const unblocks = waiting(field.key);
    const cost = questionCost(field);
    const evidence = Boolean(field.evidenceRequired);
    return { field: field.key, variantId: question.variantId, label: question.label, cost, unblocks,
      priority: ((field.required ? 2 : 1) + unblocks * 2) / cost, evidence };
  }).sort((a,b) => b.priority - a.priority);
  const proposed = new Map(suggestions.map(item => [item.field,item.provenance.sourceHash]));
  const groups = new Map();
  for (const item of singles) {
    const source = proposed.get(item.field);
    if (item.variantId || item.evidence || facts.has(item.field) || !source) continue;
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(item);
  }
  // A source is already observed. Charge once to inspect it and once per explicit choice.
  const bundles = [...groups.values()].filter(items => items.length > 1).map(items => {
    const manualCost = items.reduce((sum,item) => sum + item.cost,0);
    const reviewCost = 1 + items.length;
    return { fields:items.map(item => item.field), manualCost, reviewCost, estimatedSavings:manualCost-reviewCost };
  }).filter(item => item.estimatedSavings > 0).sort((a,b) => b.estimatedSavings - a.estimatedSavings);
  return { next:singles[0] || null, bundle:bundles[0] || null };
};

module.exports = { ENGINE, SOURCE_LIMIT, MAX_SUGGESTIONS, extractSuggestions, gtin, identity, rankMatches, planQuestions };
