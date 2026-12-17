import React from 'react';
import { EXTERNAL_PLATFORMS, inputCls, sectionCls } from '../../constants';
import { InputField } from '../../components/FormPrimitives';

const ExternalDetailsStep = ({ form, set, fieldErrors }) => (
  <div className={sectionCls}>
    <div>
      <h2 className="sd-display text-lg font-semibold">External Link</h2>
      <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
        Link buyers directly to your storefront or partner marketplace page.
      </p>
    </div>
    <InputField label="Product URL" required error={fieldErrors.externalUrl}>
      <input value={form.externalUrl} onChange={(event) => set('externalUrl', event.target.value)} placeholder="https://amazon.in/dp/XXXXXXXXXX" className={inputCls} />
    </InputField>
    <InputField label="Platform">
      <select value={form.externalPlatform} onChange={(event) => set('externalPlatform', event.target.value)} className={inputCls}>
        {EXTERNAL_PLATFORMS.map((platform) => <option key={platform} value={platform}>{platform}</option>)}
      </select>
    </InputField>
  </div>
);

export default ExternalDetailsStep;