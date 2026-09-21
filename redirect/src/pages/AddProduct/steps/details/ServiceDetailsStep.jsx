import React from 'react';
import { inputCls, sectionCls } from '../../constants';
import { InputField } from '../../components/FormPrimitives';

const ServiceDetailsStep = ({ form, set }) => (
  <div className={sectionCls}>
    <h2 className="font-bold text-[var(--text-primary)]">Service Details</h2>
    <div className="grid grid-cols-2 gap-4">
      <InputField label="Delivery Time (days)" required>
        <input type="number" min="1" value={form.deliveryDays} onChange={(event) => set('deliveryDays', event.target.value)} className={inputCls} />
      </InputField>
      <InputField label="Revisions Included">
        <input type="number" min="0" value={form.revisions} onChange={(event) => set('revisions', event.target.value)} className={inputCls} />
      </InputField>
    </div>
    <InputField label="What's Included" hint="One item per line">
      <textarea rows={3} value={form.includes} onChange={(event) => set('includes', event.target.value)} placeholder={'Full article (1000 words)\nSEO optimization\n2 revisions'} className={`${inputCls} resize-none`} />
    </InputField>
    <InputField label="What's NOT Included" hint="One item per line">
      <textarea rows={2} value={form.excludes} onChange={(event) => set('excludes', event.target.value)} placeholder={'Rush delivery\nImages or graphics'} className={`${inputCls} resize-none`} />
    </InputField>
  </div>
);

export default ServiceDetailsStep;