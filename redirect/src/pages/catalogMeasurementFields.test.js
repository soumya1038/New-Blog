import { describe, expect, it } from 'vitest';
import { measurementErrors, measurementsFromApi, measurementsToApi } from './catalogMeasurementFields';

describe('Physical listing measurements', () => {
  it('converts centimetres and kilograms to exact integers and back', () => {
    const form = {
      itemMeasurements: { weightGrams: '0.237', lengthMm: '25.5' },
      packageMeasurements: { weightGrams: '0.300', lengthMm: '28' },
    };
    const api = measurementsToApi(form);
    expect(api).toEqual({
      itemMeasurements: { weightGrams: 237, lengthMm: 255 },
      packageMeasurements: { weightGrams: 300, lengthMm: 280 },
    });
    expect(measurementsToApi(measurementsFromApi(api))).toEqual(api);
    const large = { itemMeasurements: { weightGrams: Number.MAX_SAFE_INTEGER }, packageMeasurements: {} };
    expect(measurementsToApi(measurementsFromApi(large))).toEqual(large);
  });

  it('allows blank draft fields and requires each measurement before submitting', () => {
    expect(measurementErrors({}, false)).toEqual({});
    const errors = measurementErrors({}, true, 'offer-2-');
    expect(Object.keys(errors)).toHaveLength(8);
    expect(errors['offer-2-packageMeasurements-weightGrams']).toBe('Enter the package weight in kg.');
  });

  it('rejects zero, excess precision and exponent notation', () => {
    const errors = measurementErrors({
      itemMeasurements: { weightGrams: '0', lengthMm: '2.55', heightMm: '1e3' },
      packageMeasurements: { weightGrams: '.3' },
    }, false);
    expect(Object.keys(errors)).toEqual(['itemMeasurements-weightGrams', 'itemMeasurements-lengthMm', 'itemMeasurements-heightMm']);
  });
});
