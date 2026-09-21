import React from 'react';
import { CONDITION_OPTIONS, COUNTRY_OPTIONS, IDENTIFIER_TYPES, MAX_BULLET_POINTS, WARRANTY_PRESETS, inputCls, sectionCls } from '../constants';
import { AiButton, BulletListEditor, InputField, PresetSelect } from '../components/FormPrimitives';

const AttributesStep = ({ form, set, fieldErrors, aiLoading, runProductAi }) => {
  const identifierRequired = form.identifierType !== 'None';

  return (
    <div className={sectionCls}>
      <div>
        <h2 className="font-bold text-[var(--text-primary)]">Item Attributes</h2>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">
          Structured details buyers and search filters rely on — the same fields a marketplace listing like Amazon asks for.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <InputField label="Brand" hint="Leave blank for unbranded / generic items">
          <input value={form.brand} onChange={(event) => set('brand', event.target.value)} placeholder="Your brand or store name" className={inputCls} />
        </InputField>
        <InputField label="Manufacturer" hint="Optional, if different from brand">
          <input value={form.manufacturer} onChange={(event) => set('manufacturer', event.target.value)} className={inputCls} />
        </InputField>
        <InputField label="Model / Part Number">
          <input value={form.modelNumber} onChange={(event) => set('modelNumber', event.target.value)} className={inputCls} />
        </InputField>
        <InputField label="Condition" required>
          <select value={form.condition} onChange={(event) => set('condition', event.target.value)} className={inputCls}>
            {CONDITION_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </InputField>
      </div>

      <InputField
        label="About This Item (Bullet Points)"
        hint={`Up to ${MAX_BULLET_POINTS} short, benefit-focused lines. Shown prominently above the fold.`}
        action={<AiButton loading={aiLoading === 'bulletPoints'} onClick={() => runProductAi('bulletPoints')}>Generate bullets</AiButton>}
        error={fieldErrors.bulletPoints}
      >
        <BulletListEditor values={form.bulletPoints} onChange={(next) => set('bulletPoints', next)} max={MAX_BULLET_POINTS} placeholder="Premium stitched cotton canvas, hand-finished" />
      </InputField>

      <div className="grid sm:grid-cols-[160px_1fr] gap-4">
        <InputField label="Identifier Type">
          <select value={form.identifierType} onChange={(event) => set('identifierType', event.target.value)} className={inputCls}>
            {IDENTIFIER_TYPES.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </InputField>
        <InputField label="Identifier Value" required={identifierRequired} hint="Barcode / product identifier" error={fieldErrors.identifierValue}>
          <input
            value={form.identifierValue}
            onChange={(event) => set('identifierValue', event.target.value)}
            disabled={!identifierRequired}
            className={`${inputCls} disabled:opacity-50`}
          />
        </InputField>
      </div>

      <InputField
        label="Search Keywords"
        hint="Comma-separated backend search terms. Not shown to buyers — helps marketplace search find this listing."
        action={<AiButton loading={aiLoading === 'tags'} onClick={() => runProductAi('tags')}>Suggest keywords</AiButton>}
        error={fieldErrors.searchKeywords}
      >
        <input value={form.searchKeywords} onChange={(event) => set('searchKeywords', event.target.value)} placeholder="gift for her, handmade, festive" className={inputCls} />
      </InputField>

      <div className="grid sm:grid-cols-2 gap-4">
        <InputField label="Country of Origin" required>
          <PresetSelect value={form.countryOfOrigin} onChange={(value) => set('countryOfOrigin', value)} options={COUNTRY_OPTIONS} customPlaceholder="Type a country" />
        </InputField>
        <InputField
          label="Warranty"
          hint="Keep accurate — review any AI draft before publishing."
          action={<AiButton loading={aiLoading === 'warranty'} onClick={() => runProductAi('warranty')}>Draft warranty</AiButton>}
          error={fieldErrors.warranty}
        >
          <PresetSelect value={form.warranty} onChange={(value) => set('warranty', value)} options={WARRANTY_PRESETS} customPlaceholder="Describe the warranty" />
        </InputField>
      </div>

      <InputField label="Safety Warning" hint="Optional. Required by some marketplaces for certain categories (small parts, batteries, chemicals).">
        <textarea value={form.safetyWarning} onChange={(event) => set('safetyWarning', event.target.value)} rows={2} placeholder="Choking hazard — small parts. Not suitable for children under 3." className={`${inputCls} resize-none`} />
      </InputField>
    </div>
  );
};

export default AttributesStep;