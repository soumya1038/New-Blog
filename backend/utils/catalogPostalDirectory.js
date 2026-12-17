const { source, states, districts } = require('../data/catalog-postal-directory.json');

const deliveryStates = Object.freeze(Object.keys(states));
const stateByPin = new Map();
for (const [state, pins] of Object.entries(states)) {
  for (const pin of pins) stateByPin.set(pin, state);
}

const postalError = (statusCode, field, message, details) => Object.assign(new Error(message), { statusCode, field, ...details });

const normalizeDistrict = (district) => {
  if (district === undefined) return '';
  if (typeof district !== 'string' || district.length > 100) {
    throw postalError(400, 'district', 'Choose a valid postal district.');
  }
  return district.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
};

const resolveDeliveryRegion = (pincode, district) => {
  const state = stateByPin.get(Number(pincode));
  const directoryVersion = source.sourceSha256;
  if (state) return { state, directoryVersion };

  const entries = Object.entries(districts[pincode] || {});
  if (!entries.length) throw postalError(409, 'pincode', 'This PIN code could not be verified for delivery. Check the postal address.');
  const selected = entries.find(([name]) => normalizeDistrict(name) === district);
  if (!selected) {
    throw postalError(400, 'district', 'Choose the district shown on your delivery address for this PIN code.', {
      districtOptions: entries.map(([name, optionState]) => ({ district: name, state: optionState })),
    });
  }
  const [name, optionState] = selected;
  return { district: name, state: optionState, directoryVersion };
};

module.exports = { deliveryStates, normalizeDistrict, resolveDeliveryRegion };
