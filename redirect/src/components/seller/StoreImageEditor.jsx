import React, { useEffect, useRef, useState } from 'react';
import { Camera, Image as ImageIcon } from 'lucide-react';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';

function ImagePicker({ banner = false, settings, setSettings, accountImage }) {
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const input = useRef(null);
  const [label, fileKey, urlKey, flag] = banner
    ? ['banner', 'bannerFile', 'bannerImage', 'removeBanner']
    : ['store photo', 'photoFile', 'storeImage', 'removeStoreImage'];
  const file = settings[fileKey];
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const saved = getSafeImageUrl(settings[urlKey]);
  const src = (file ? preview : !settings[flag] && saved) || (!banner && getSafeImageUrl(accountImage));
  const choose = event => {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type) || selected.size > 5242880 || !selected.size) {
      setError('Choose a JPG, PNG or WebP up to 5 MB.');
      return;
    }
    setError('');
    setSettings(previous => ({ ...previous, [fileKey]: selected, [flag]: false }));
  };
  const Icon = banner ? ImageIcon : Camera;
  return <div className={'ss-image-picker' + (banner ? ' is-banner' : '')}>
    <div className="ss-image-frame">{src ? <img src={src} alt={banner ? 'Banner preview' : 'Store photo preview'} /> : <Icon size={24} aria-hidden />}</div>
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label={label} onChange={choose} />
    <div className="ss-image-controls">
      <button type="button" className="sd-btn-secondary" onClick={() => input.current.click()}>
        <Icon size={16} aria-hidden />{src ? 'Change' : 'Add'} {label}
      </button>
      {(file || saved) && <button type="button" className="ss-text-action" onClick={() => {
        setError('');
        setSettings(previous => ({ ...previous, [fileKey]: null, [flag]: !file && !previous[flag] }));
      }}>{file || settings[flag] ? 'Undo' : 'Remove'}</button>}
    </div>
    {settings[flag] && <p role="status">{banner ? 'Banner will be removed.' : 'Your account photo will be used.'}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function StoreImageEditor(props) {
  return <div>
    <div className="ss-media">
      <ImagePicker {...props} />
      <ImagePicker {...props} banner />
    </div>
    <details className="ss-image-guide">
      <summary>Store banner guide</summary>
      <p>Use a 1400 × 420 banner. Keep important details in the centre. Use a square photo for your store. Upload JPG, PNG or WebP files up to 5 MB each.</p>
    </details>
    <p>A store photo won’t change your account photo. Without one, shoppers see your account photo.</p>
  </div>;
}
