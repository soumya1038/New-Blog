import { fieldKey } from './listingForm';

export const schemaHint = field => {
  if (field.type === 'text' && field.minLength > 1) return 'Minimum ' + field.minLength + ' characters.';
  if (field.type === 'number' && Number.isSafeInteger(field.min) && Number.isSafeInteger(field.max)) {
    return 'Enter a whole number from ' + field.min + ' to ' + field.max + '.';
  }
  return undefined;
};

// Present additional guidance without changing the compiler's frozen diagnostic.
export function listingDiagnostic(diagnostic, schema, savedFacts) {
  if (diagnostic.code !== 'INVALID_VALUE') return diagnostic.explanation;
  const field = schema.fields.find(item => item.key === diagnostic.field);
  const value = savedFacts?.[fieldKey(diagnostic.field, diagnostic.variantId)];
  if (!field || typeof value !== 'string') return diagnostic.explanation;
  if (field.type === 'text') {
    // The compiler trims before counting JavaScript UTF-16 code units.
    const length = value.trim().length;
    if (length < field.minLength) return 'Enter at least ' + field.minLength + ' characters. The saved value has ' + length + '.';
    if (length > field.maxLength) return 'Enter at most ' + field.maxLength + ' characters. The saved value has ' + length + '.';
  }
  if (field.type === 'number' && (!Number.isSafeInteger(Number(value)) || Number(value) < field.min || Number(value) > field.max)) {
    return schemaHint(field) || diagnostic.explanation;
  }
  if (field.type === 'enum' && !field.values.includes(value)) return 'Choose one of the listed values.';
  return diagnostic.explanation;
}
