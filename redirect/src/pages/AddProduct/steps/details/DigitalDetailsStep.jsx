import React from 'react';
import { Upload } from 'lucide-react';
import { inputCls, sectionCls, uploadCls } from '../../constants';
import { FieldError, InputField } from '../../components/FormPrimitives';

const DigitalDetailsStep = ({ form, set, digitalFile, digitalRef, onDigitalFile, fieldErrors }) => (
  <div className={sectionCls}>
    <div>
      <h2 className="sd-display text-lg font-semibold">Digital File</h2>
      <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
        Upload the file buyers will unlock immediately after checkout.
      </p>
    </div>
    <InputField label="Upload File" required hint="PDF, ZIP, MP4, EPUB, etc. Buyers download after payment.">
      <div onClick={() => digitalRef.current?.click()} className={`${uploadCls} cursor-pointer p-7 text-center`}>
        {digitalFile ? (
          <div className="text-sm" style={{ color: 'var(--sd-text-primary)' }}>
            <p className="font-semibold">{digitalFile.name}</p>
            <p className="sd-tabular mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              {(digitalFile.size / 1024 / 1024).toFixed(1)} MB
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <Upload size={22} className="mx-auto opacity-60" />
            <p className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>Click to select file</p>
          </div>
        )}
      </div>
      <input ref={digitalRef} type="file" onChange={onDigitalFile} className="hidden" />
      <FieldError message={fieldErrors?.digitalFile} />
    </InputField>
    <InputField label="Download Limit per Buyer">
      <input type="number" min="1" max="100" value={form.maxDownloads} onChange={(event) => set('maxDownloads', event.target.value)} className={`${inputCls} sd-tabular w-32`} />
    </InputField>
  </div>
);

export default DigitalDetailsStep;