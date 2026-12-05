import React from 'react';
import { inputCls, sectionCls } from '../constants';
import { AiButton, InputField } from '../components/FormPrimitives';

const BasicInfoStep = ({ form, set, fieldErrors, aiLoading, runProductAi }) => {
  return (
    <div className={sectionCls}>
      <h2 className="font-bold text-[var(--text-primary)]">Product details</h2>

      <InputField id="listing-title" label="Product title" required error={fieldErrors.title}>
        <input
          id="listing-title"
          value={form.title}
          onChange={(event) => set('title', event.target.value)}
          placeholder="Give your product a clear, descriptive name"
          maxLength={200}
          className={inputCls}
        />
        <p className="text-xs text-[var(--text-muted)] text-right mt-0.5">{form.title.length}/200</p>
      </InputField>

      <InputField
        id="listing-description"
        label="Description"
        hint="AI can draft it, but review all facts before publishing."
        action={<AiButton loading={aiLoading === 'description'} onClick={() => runProductAi('description')}>Write with AI</AiButton>}
        error={fieldErrors.description}
      >
        <textarea
          id="listing-description"
          value={form.description}
          onChange={(event) => set('description', event.target.value)}
          rows={5}
          placeholder="What do buyers get? Who is it for? What problem does it solve?"
          className={`${inputCls} resize-none`}
        />
      </InputField>

    </div>
  );
};

export default BasicInfoStep;
