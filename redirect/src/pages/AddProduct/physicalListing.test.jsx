import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CategoryStep } from './steps/CategoryStep';
import BasicInfoStep, { Specifications } from './steps/BasicInfoStep';
import AttributesStep from './steps/AttributesStep';
import MarketingStep from './steps/MarketingStep';
import { createDefaultForm, cleanSpecifications, getStepSignatures, templateNumberError } from './productFormUtils';
import { fieldStepsFor, getWizardSteps } from './wizardSteps';
import { Facts, Offers } from '../ApieListing/ListingFields';
import { stepForField } from '../ApieListing/GuidedProduct';
import { newOffer } from '../ApieListing/listingForm';

const form = { ...createDefaultForm(), type: 'physical', category: ['Books and stationery'] };
const template = { key: 'notebook-v1', label: 'Notebook', category: 'books and stationery',
  fields: [{ key: 'pageCount', label: 'Page count', type: 'number', min: 1, max: 100000 }] };
const catalog = { categories: [{ categoryKey: 'handmade-bookmark', label: 'Handmade bookmark' },
  { categoryKey: 'notebook', label: 'Notebook' }] };

describe('Physical Add Product', () => {
  it('keeps the nonphysical steps and tag validation separate', () => {
    for (const type of ['digital', 'external', 'service']) {
      expect(getWizardSteps(type).map(row => row.id)).toEqual(['basic','attributes','images','details','pricing','marketing','aplus','review']);
      expect(fieldStepsFor(type).searchKeywords).toBe('attributes');
    }
    expect(getWizardSteps('physical').map(row => row.id)).toEqual(['category','basic','attributes','variants','pricing','details','images','aplus','marketing','review']);
    expect(fieldStepsFor('physical').searchKeywords).toBe('marketing');
  });
  it('offers only server-authorized guided types and keeps general categories available', () => {
    const view = catalog => renderToStaticMarkup(<CategoryStep form={form} templates={[]} catalog={catalog} />);
    expect(view(null)).not.toContain('Guided listings');
    expect(view(catalog)).toContain('Handmade bookmark');
    expect(view(catalog)).toContain('Notebook');
    expect(view(catalog)).toContain('Home decor');
    expect(view({ categories: catalog.categories.slice(1) })).not.toContain('Handmade bookmark');
  });
  it('limits regular templates to their category and keeps saved values in the existing product format', () => {
    const view = form => renderToStaticMarkup(<CategoryStep form={form} templates={[template]} />);
    expect(view(form)).toContain('Notebook');
    expect(view({ ...form, category: ['Clothing'] })).not.toContain('value="notebook-v1"');
    const values = { ...form, templateKey: template.key, specifications: [
      { key: 'Page count', templateField: 'pageCount', value: '96' }, { key: 'Notes', value: 'Recycled' },
    ] };
    const result = renderToStaticMarkup(<Specifications form={values} fieldErrors={{}} template={template} />);
    expect(result).toContain('template-pageCount');
    expect(result).toContain('Recycled');
    expect(cleanSpecifications(values.specifications)).toEqual([{ key:'Page count', value:'96' }, { key:'Notes', value:'Recycled' }]);
    expect(getStepSignatures(values).attributes).not.toEqual(getStepSignatures(form).attributes);
  });
  it('marks the offending template number and allows blank optional values', () => {
    const [field] = template.fields;
    for (const value of ['', '1', '100000']) expect(templateNumberError(field, value)).toBe('');
    for (const value of ['0', '1.5', '100001']) {
      const message = templateNumberError(field, value);
      expect(message).toContain('Page count');
      const values = { ...form, specifications: [{ key: field.label, templateField: field.key, value }] };
      const html = renderToStaticMarkup(<Specifications form={values} template={template}
        fieldErrors={{ specifications: message }} />);
      expect(html).toContain('aria-describedby="template-pageCount-error"');
      expect(html).toContain('aria-invalid="true"');
    }
  });
  it('keeps exactly one Search Tags field and a separate details step', () => {
    const props = { form, fieldErrors: {} };
    const info = renderToStaticMarkup(<><BasicInfoStep {...props} /><AttributesStep {...props} /></>);
    expect(info).not.toContain('add-product-search-tags');
    expect(renderToStaticMarkup(<MarketingStep {...props} />).match(/id="add-product-search-tags"/g)).toHaveLength(1);
  });
  it('separates guided details, specs, pricing and stock without creating other offers', () => {
    const props = { schema: { fields: [{ key:'title', label:'Title' }, ...template.fields], axes: [] },
      form: { facts: {}, axes: [], offers: [newOffer(7, 'single')] }, errors: {}, limits: {} };
    const basics = renderToStaticMarkup(<Facts {...props} step="basic" />);
    expect(basics).toContain('Title');
    expect(basics).not.toContain('Page count');
    expect(renderToStaticMarkup(<Facts {...props} step="attributes" />)).toContain('Page count');
    const pricing = renderToStaticMarkup(<Offers {...props} step="pricing" />);
    expect(pricing).toContain('Selling price');
    expect(pricing).not.toContain('Stock quantity');
    const stock = renderToStaticMarkup(<Offers {...props} step="details" />);
    expect(stock).toContain('Stock quantity');
    expect(stock).toContain('Packed measurements');
    expect(stock).not.toContain('Selling price');
    expect(stepForField('pageCount')).toBe('attributes');
    expect(stepForField('packageMeasurements')).toBe('details');
    expect(stepForField('variantGalleries')).toBe('images');
    expect(stepForField('searchKeywords')).toBe('marketing');
  });
});
