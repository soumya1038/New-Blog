// Standalone Docker builds need a copy in each package. The parity test checks both files.
// PAN-based domestic GST registrations. State codes from docs.ewaybillgst.gov.in/apidocs/state-code.html.
export const gstStates = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur', 15: 'Mizoram',
  16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha',
  22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra and Nagar Haveli and Daman and Diu',
  27: 'Maharashtra', 29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu',
  34: 'Puducherry', 35: 'Andaman and Nicobar Islands', 36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh',
};

const key = name => String(name || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
export function registrationState(value) {
  const aliases = { newdelhi: '07', nctofdelhi: '07', orissa: '21', pondicherry: '34', andamanandnicobar: '35',
    uttaranchal: '05', chattisgarh: '22', damananddiu: '26', dadraandnagarhaveli: '26' };
  const code = aliases[key(value)] || Object.keys(gstStates).find(id => key(gstStates[id]) === key(value));
  return gstStates[code] || '';
}

export function panError(value) {
  return /^[A-Z]{3}[ABCFGHJLPT][A-Z](?!0000)[0-9]{4}[A-Z]$/.test(value)
    ? '' : 'Check your PAN. Use five letters, four digits and a final letter. Check the fourth letter against your card.';
}

// GSTIN base-36 check digit, not an ownership or registration lookup.
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function gstError(value, state, pan) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value) || panError(value.slice(2, 12))) {
    return 'Enter the 15 characters of your GSTIN, including the state code and PAN.';
  }
  const expected = Object.keys(gstStates).find(id => gstStates[id] === registrationState(state));
  if (!expected) return 'Select the state on your GST registration.';
  if (value.slice(0, 2) !== expected) return 'For ' + gstStates[expected] + ', the GSTIN must start with ' + expected + '.';
  if (pan && value.slice(2, 12) !== pan) return 'The PAN inside this GSTIN must match your PAN.';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = alphabet.indexOf(value[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + n % 36;
  }
  return value[14] === alphabet[(36 - sum % 36) % 36] ? '' : 'GSTIN check digit does not match. Check the number on your certificate.';
}
