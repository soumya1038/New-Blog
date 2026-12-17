import React from 'react';
import { Camera, Image as ImageIcon, X } from 'lucide-react';
import { MAX_PRODUCT_IMAGES, sectionCls, uploadCls } from '../constants';
import { FieldError } from '../components/FormPrimitives';

const ImagesStep = ({ images, fieldErrors, fileInputRef, cameraFileInputRef, onImageSelect, onImageDrop, onRemoveImage, onOpenCamera }) => (
  <div className={sectionCls}>
    <div>
      <h2 className="sd-display text-lg font-semibold">
        Product Images <span style={{ color: 'var(--sd-danger)' }}>*</span>
      </h2>
      <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
        At least 1 image required, up to {MAX_PRODUCT_IMAGES}, max 4MB each. First image is the cover thumbnail.
      </p>
    </div>
    <FieldError message={fieldErrors.images} />

    {images.length > 0 && (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {images.map((image, index) => (
          <div
            key={index}
            className="group relative aspect-square overflow-hidden rounded-xl border"
            style={{ borderColor: 'var(--sd-border)' }}
          >
            <img src={image.preview} alt="" className="h-full w-full object-cover" />
            {index === 0 && (
              <span
                className="absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                style={{ background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)' }}
              >
                Cover
              </span>
            )}
            <button
              type="button"
              onClick={() => onRemoveImage(index)}
              className="absolute right-1.5 top-1.5 rounded-full p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
              style={{ background: 'var(--sd-danger)' }}
              aria-label="Remove image"
            >
              <X size={11} />
            </button>
          </div>
        ))}
      </div>
    )}

    {images.length < MAX_PRODUCT_IMAGES && (
      <div
        className={`${uploadCls} flex flex-wrap items-center gap-3 p-5`}
        onDragOver={event => event.preventDefault()}
        onDrop={event => {
          event.preventDefault();
          onImageDrop(event.dataTransfer.files);
        }}
      >
        <button type="button" onClick={() => fileInputRef.current?.click()} className="sd-btn-secondary">
          <ImageIcon size={15} aria-hidden="true" /> Upload photos
        </button>
        <button type="button" onClick={onOpenCamera} className="sd-btn-secondary">
          <Camera size={15} aria-hidden="true" /> Take a photo
        </button>
        <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          Or drop image files here.
        </span>
      </div>
    )}
    <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={onImageSelect} className="hidden" />
    <input ref={cameraFileInputRef} type="file" accept="image/*" capture="environment" onChange={onImageSelect} className="hidden" />
  </div>
);

export default ImagesStep;