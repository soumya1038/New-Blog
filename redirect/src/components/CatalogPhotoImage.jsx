import React, { useEffect, useState } from 'react';
import api from '../services/api';

export default function CatalogPhotoImage({ path, revision, alt, file }) {
  const [image, setImage] = useState(null);

  useEffect(() => {
    const request = new AbortController();
    let url;
    setImage(null);
    if (file) {
      url = URL.createObjectURL(file);
      setImage({ url });
      return () => URL.revokeObjectURL(url);
    }
    api.get(path, { params: { revision }, responseType: 'blob', signal: request.signal })
      .then(({ data }) => {
        if (request.signal.aborted) return;
        url = URL.createObjectURL(data);
        setImage({ url });
      })
      .catch(() => { if (!request.signal.aborted) setImage({ unavailable: true }); });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, revision, file]);

  return (
    <div className="grid aspect-square min-w-0 place-items-center rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)]">
      {image?.url && !image.unavailable
        ? <img src={image.url} alt={alt} className="h-full w-full rounded-lg object-contain" onError={() => setImage({ unavailable: true })} />
        : <p role="status" className="px-2 text-center text-sm text-[var(--text-secondary)]">{image?.unavailable ? 'Photo unavailable' : 'Loading photo…'}</p>}
    </div>
  );
}
