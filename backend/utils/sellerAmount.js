// Reject fractional paise, coercible objects and values that cannot round-trip.
function exactAmount(value) {
  if (!['string', 'number'].includes(typeof value)) return NaN;
  const text = String(value).trim();
  if (!/^\d{1,14}(?:\.\d{1,2})?$/.test(text)) return NaN;
  const [whole, fraction = ''] = text.split('.');
  const paise = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && Math.round((paise / 100) * 100) === paise ? paise / 100 : NaN;
}

module.exports = { exactAmount };
