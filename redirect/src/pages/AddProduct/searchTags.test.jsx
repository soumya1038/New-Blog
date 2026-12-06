import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import BasicInfoStep from './steps/BasicInfoStep';
import AttributesStep from './steps/AttributesStep';
import { createDefaultForm } from './productFormUtils';

test('the listing wizard offers one manual Search Tags field', () => {
  const props = {
    form: { ...createDefaultForm(), searchKeywords: 'কলা, केला' },
    fieldErrors: {},
  };
  const markup = renderToStaticMarkup(<><BasicInfoStep {...props} /><AttributesStep {...props} /></>);
  expect(markup.match(/id="add-product-search-tags"/g)).toHaveLength(1);
  expect(markup).toContain('>Search Tags ');
  expect(markup).toContain('কলা, केला');
  expect(markup).not.toMatch(/>Tags(?:<|\s)|Generate tags|Suggest keywords/);
});
