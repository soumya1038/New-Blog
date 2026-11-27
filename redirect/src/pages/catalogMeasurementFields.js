export const measurementGroups = [
  ['itemMeasurements', 'Item'],
  ['packageMeasurements', 'Package'],
];

export const measurements = [
  { id: 'weightGrams', label: 'weight', unit: 'kg', places: 3, example: '0.3' },
  { id: 'lengthMm', label: 'length', unit: 'cm', places: 1, example: '25.5' },
  { id: 'widthMm', label: 'width', unit: 'cm', places: 1, example: '15' },
  { id: 'heightMm', label: 'height', unit: 'cm', places: 1, example: '4.2' },
];

export const measurementName = (group, id, prefix = '') => `${prefix}${group}-${id}`;

const scaledValue = (value, places) => {
  const match = /^(?:([0-9]+)(?:\.([0-9]+))?|\.([0-9]+))$/.exec(value.trim());
  if (!match) return null;
  const fraction = match[2] || match[3] || '';
  if (fraction.length > places) return null;
  const integer = Number((match[1] || '0') + fraction.padEnd(places, '0'));
  return Number.isSafeInteger(integer) && integer > 0 ? integer : null;
};

export const measurementErrors = (values, required, prefix = '') => {
  const errors = {};
  for (const [group, name] of measurementGroups) {
    for (const { id, label, unit, places } of measurements) {
      const field = measurementName(group, id, prefix);
      const value = values[group]?.[id]?.trim() || '';
      if (!value) {
        if (required) errors[field] = `Enter the ${name.toLowerCase()} ${label} in ${unit}.`;
      } else if (scaledValue(value, places) === null) {
        errors[field] = `Enter a positive ${label} in ${unit} with up to ${places} decimal ${places === 1 ? 'place' : 'places'}.`;
      }
    }
  }
  return errors;
};

const displayAmount = (amount, places) => {
  const digits = String(amount).padStart(places + 1, '0');
  const fraction = digits.slice(-places).replace(/0+$/, '');
  return digits.slice(0, -places) + (fraction ? `.${fraction}` : '');
};

export const measurementsFromApi = offer => Object.fromEntries(measurementGroups.map(([group]) => [
  group, Object.fromEntries(measurements.filter(({ id }) => offer[group]?.[id] != null)
    .map(({ id, places }) => [id, displayAmount(offer[group][id], places)])),
]));

export const measurementsToApi = offer => Object.fromEntries(measurementGroups.map(([group]) => [
  group, Object.fromEntries(measurements.filter(({ id }) => offer[group]?.[id]?.trim())
    .map(({ id, places }) => [id, scaledValue(offer[group][id], places)])),
]));

export const measurementEntries = offer => measurementGroups.flatMap(([group, name]) =>
  measurements.map(({ id, label, unit }) => [`${name} ${label}`, offer[group]?.[id] ? `${offer[group][id]} ${unit}` : '']));

export const measurementGuidance = Object.fromEntries(measurementGroups.flatMap(([group, name]) =>
  measurements.map(({ id, label, unit, example }) => [
    measurementName(group, id), [
      `${name} ${label}`,
      `Enter the ${label} in ${unit} ${name === 'Item' ? 'for the item before packing' : 'for the packed shipment'}.`,
      `${example} ${unit}`,
    ],
  ])));
