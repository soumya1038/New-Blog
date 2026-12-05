import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import BasicInfoStep from './steps/BasicInfoStep';
import AttributesStep from './steps/AttributesStep';
import { SearchTagsStep } from './steps/ListingDetailsSteps';
import { createDefaultForm } from './productFormUtils';

test('the listing wizard offers one manual Search Tags field', () => {
  const props = {
    form: { ...createDefaultForm(), searchKeywords: 'কলা, केला' },
    fieldErrors: {},
  };
  const markup = renderToStaticMarkup(<><BasicInfoStep {...props} /><AttributesStep {...props} /></>);
  expect(markup).not.toContain('add-product-search-tags');
  const tagsMarkup = renderToStaticMarkup(<SearchTagsStep {...props} />);
  expect(tagsMarkup.match(/id="add-product-search-tags"/g)).toHaveLength(1);
  expect(tagsMarkup).toContain('>Search Tags ');
  expect(tagsMarkup).toContain('কলা, केला');
  expect(markup).not.toMatch(/>Tags(?:<|\s)|Generate tags|Suggest keywords/);
});
