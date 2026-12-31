import React, { useEffect, useId, useState } from 'react';
import { Camera, UploadCloud, X } from 'lucide-react';
import './VerificationUpload.css';

export const labels = {
  pan: 'PAN document', id_proof: 'Identity proof', bank_proof: 'Payout proof',
  gst_certificate: 'GST certificate', selfie: 'Fresh selfie',
};
const images = ['image/jpeg', 'image/png', 'image/webp'];

function LocalPreview({ file }) {
  const [source, setSource] = useState(null);
  const pdf = file.type === 'application/pdf';
  useEffect(() => {
    let url;
    let active = true;
    async function preview() {
      if (!URL.createObjectURL) return;
      if (pdf && !/^%PDF-/.test(await file.slice(0, 5).text())) return;
      if (!active) return;
      url = URL.createObjectURL(file);
      setSource({ file, url });
    }
    preview().catch(() => setSource(null));
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file, pdf]);
  if (!source || source.file !== file) return null;
  return pdf
    ? <object type="application/pdf" aria-label="Selected PDF preview" data={source.url}>
      <a href={source.url} download={file.name}>Save a copy to view this PDF</a>
    </object>
    : <img src={source.url} alt="Selected document preview" />;
}

export default function VerificationUpload({ type, title = labels[type], file, onSelect, error }) {
  const id = useId();
  const [problem, setProblem] = useState('');
  const camera = type === 'selfie';
  const accepted = camera ? images : [...images, 'application/pdf'];
  const Icon = camera ? Camera : UploadCloud;
  const message = problem || error;
  function choose(event) {
    const input = event.currentTarget;
    const next = input.files?.[0];
    if (!next) return;
    input.value = '';
    const issue = !next.size || next.size > 3 * 1024 * 1024 ? 'Choose a non-empty file up to 3 MB.'
      : !accepted.includes(next.type) ? 'Select a supported ' + (camera ? 'image.' : 'image or PDF.') : '';
    setProblem(issue);
    onSelect(issue ? null : next);
  }
  return <div className="ss-proof ss-upload" data-invalid={Boolean(message)}>
    <strong>{title}</strong>
    {file && <LocalPreview file={file} />}
    {file && <div className="ss-file-line">
      <span>{file.name} · {Math.ceil(file.size / 1024)} KB</span>
      <button type="button" aria-label={'Remove ' + title} onClick={() => onSelect(null)}><X size={18} /></button>
    </div>}
    <label className="ss-choose">
      <Icon size={19} aria-hidden />
      {file ? 'Replace' : camera ? 'Take a photo' : 'Choose file'}
      <input aria-label={title} type="file" name={type} required={!file} accept={accepted.join(',')}
        capture={camera ? 'user' : undefined} onChange={choose} aria-invalid={Boolean(message)} aria-describedby={id} />
    </label>
    <small id={id}>JPG, PNG, WebP{!camera && ' or PDF'} · Up to 3 MB</small>
    {message && <small className="ss-problem" role="alert">{message}</small>}
  </div>;
}
