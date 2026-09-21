import React from 'react';
import { FaUpload } from 'react-icons/fa';
import { inputCls, sectionCls, uploadCls } from '../../constants';
import { FieldError, InputField } from '../../components/FormPrimitives';

const DigitalDetailsStep = ({ form, set, digitalFile, digitalRef, onDigitalFile, fieldErrors }) => (
  <div className={sectionCls}>
    <h2 className="font-bold text-[var(--text-primary)]">Digital File</h2>
    <InputField label="Upload File" required hint="PDF, ZIP, MP4, EPUB, etc. Buyers download after payment.">
      <div onClick={() => digitalRef.current?.click()} className={`${uploadCls} p-6 text-center cursor-pointer`}>
        {digitalFile ? (
          <div className="text-sm text-[var(--text-primary)]">
            <p className="font-medium">{digitalFile.name}</p>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">{(digitalFile.size / 1024 / 1024).toFixed(1)} MB</p>
          </div>
        ) : (
          <div>
            <FaUpload size={24} className="mx-auto mb-2 opacity-50" />
            <p className="text-sm">Click to select file</p>
          </div>
        )}
      </div>
      <input ref={digitalRef} type="file" onChange={onDigitalFile} className="hidden" />
      <FieldError message={fieldErrors?.digitalFile} />
    </InputField>
    <InputField label="Download Limit per Buyer">
      <input type="number" min="1" max="100" value={form.maxDownloads} onChange={(event) => set('maxDownloads', event.target.value)} className={`${inputCls} w-32`} />
    </InputField>
  </div>
);

export default DigitalDetailsStep;