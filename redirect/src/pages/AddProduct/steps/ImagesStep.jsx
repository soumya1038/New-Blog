import React, { useId, useRef } from 'react';
import { FaCamera, FaImage } from 'react-icons/fa';
import { MAX_PRODUCT_IMAGES, inputCls, sectionCls, uploadCls } from '../constants';
import { FieldError, InputField } from '../components/FormPrimitives';

export default function ImagesStep({
  title = 'Product images', images, maxImages = MAX_PRODUCT_IMAGES, error, onAdd, onRemove, onOpenCamera, onMove, onAltChange,
}) {
  const gallery = useId();
  const fileInput = useRef(null);
  return (
    <section className={sectionCls} aria-labelledby={`gallery-${gallery}`}>
      <h2 id={`gallery-${gallery}`} className="font-bold">{title}</h2>
      <p className="text-sm text-[var(--text-secondary)]">Upload up to {maxImages} photos. The first photo is the cover.</p>
      <FieldError message={error} />

      {images.map((image, index) => {
        const altId = `${gallery}-alt-${index}`;
        return (
          <div key={image.preview} className="grid gap-3 border-t border-[var(--border-color)] pt-3 sm:grid-cols-[5rem_1fr]">
            <img src={image.preview} alt={image.alt || ''} className="h-20 w-20 rounded-lg object-cover" />
            <div>
              <p className="mb-1 text-xs text-[var(--text-secondary)]">{index === 0 ? 'Cover photo' : `Photo ${index + 1}`}</p>
              <InputField id={altId} label="Alt text" required hint="Describe what the photo shows.">
                <input id={altId} className={inputCls} value={image.alt || ''} maxLength={250}
                  onChange={event => onAltChange(index, event.target.value)} />
              </InputField>
              <div className="mt-1 flex flex-wrap gap-x-3 text-sm">
                {index > 0 && <button type="button" className="min-h-9 underline" onClick={() => onMove(index, index - 1)}>Move earlier</button>}
                {index < images.length - 1 && <button type="button" className="min-h-9 underline" onClick={() => onMove(index, index + 1)}>Move later</button>}
                <button type="button" className="min-h-9 underline" onClick={() => onRemove(index)}>Remove photo</button>
              </div>
            </div>
          </div>
        );
      })}

      {images.length < maxImages && (
        <div className={`${uploadCls} flex flex-wrap items-center gap-3 p-4`}
          onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            onAdd(event.dataTransfer.files);
          }}>
          <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-[var(--bg-secondary)]">
            <FaImage aria-hidden="true" /> Upload photos
          </button>
          <button type="button" onClick={() => onOpenCamera(onAdd)} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-[var(--bg-secondary)]">
            <FaCamera aria-hidden="true" /> Take a photo
          </button>
          <span className="text-xs text-[var(--text-muted)]">Or drop image files here.</span>
        </div>
      )}
      <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={event => {
        onAdd(event.target.files);
        event.target.value = '';
      }} />
    </section>
  );
}
