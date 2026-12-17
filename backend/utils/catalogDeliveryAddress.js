const { OFFER_PINCODE } = require('./catalogQcPolicy');
const { deliveryStates, normalizeDistrict, resolveDeliveryRegion } = require('./catalogPostalDirectory');

const invalid = (field, message) => { throw Object.assign(new Error(message), { statusCode: 400, field }); };

const text = (value, field, label, limit, required = true) => {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > limit || /[\p{Cc}]/u.test(value)) {
    invalid(field, `Enter a valid ${label}.`);
  }
  const clean = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (required && !clean) invalid(field, `Enter your ${label}.`);
  return clean;
};

const normalizeDeliveryAddress = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    invalid('deliveryAddress', 'Enter your complete delivery address.');
  }
  if (body.country !== 'IN') invalid('country', 'Enter a delivery address in India.');
  const name = text(body.name, 'name', 'recipient name', 120);
  const rawPhone = text(body.phone, 'phone', 'mobile number', 32);
  if (!/^(?:\+91[ -]?)?[6-9][0-9 -]+$/.test(rawPhone)) invalid('phone', 'Enter a valid Indian mobile number.');
  const phone = rawPhone.replace(/[ -]/g, '').replace(/^\+91/, '');
  if (!/^[6-9][0-9]{9}$/.test(phone)) invalid('phone', 'Enter a valid 10-digit Indian mobile number.');
  const addressLine1 = text(body.addressLine1, 'addressLine1', 'street address', 220);
  const addressLine2 = text(body.addressLine2, 'addressLine2', 'address line', 220, false);
  const city = text(body.city, 'city', 'town or city', 100);
  const requestedState = text(body.state, 'state', 'delivery state or union territory', 100).toLowerCase();
  const state = deliveryStates.find(value => value.toLowerCase() === requestedState);
  if (!state) invalid('state', 'Select a state or union territory in India.');
  const pincode = text(body.pincode, 'pincode', 'PIN code', 6);
  if (!OFFER_PINCODE.test(pincode)) invalid('pincode', 'Enter a six-digit Indian PIN code.');
  const district = normalizeDistrict(body.district);
  return { name, phone: `+91${phone}`, addressLine1, addressLine2, city, state, pincode, district, country: 'IN' };
};

const verifyDeliveryAddress = (address) => {
  const region = resolveDeliveryRegion(address.pincode, address.district);
  if (region.state !== address.state) invalid('state', 'The state on your delivery address does not match that PIN code and district.');
  return region;
};

module.exports = { normalizeDeliveryAddress, verifyDeliveryAddress };
