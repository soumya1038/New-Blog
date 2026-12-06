import React from 'react';
import { FaCamera, FaImage, FaTimes } from 'react-icons/fa';
import { MAX_PRODUCT_IMAGES, sectionCls, uploadCls } from '../constants';
import { FieldError } from '../components/FormPrimitives';

const ImagesStep = ({ images, fieldErrors, fileInputRef, cameraFileInputRef, onImageSelect, onImageDrop, onRemoveImage, onOpenCamera }) => (
  <div className={sectionCls}>
    <h2 className="font-bold text-[var(--text-primary)]">Product Images <span className="text-red-500">*</span></h2>
    <p className="text-xs text-[var(--text-muted)]">At least 1 image required, up to {MAX_PRODUCT_IMAGES}, max 4MB each. First image is the thumbnail.</p>
    <FieldError message={fieldErrors.images} />

    <div className="grid grid-cols-4 gap-3">
      {images.map((image, index) => (
        <div key={index} className="relative aspect-square rounded-2xl overflow-hidden border border-[var(--border-color)]/70 group">
          <img src={image.preview} alt="" className="w-full h-full object-cover" />
          {index === 0 && <span className="absolute top-1 left-1 text-[9px] bg-violet-600 text-white px-1.5 py-0.5 rounded font-semibold">Cover</span>}
          <button type="button" onClick={() => onRemoveImage(index)} className="absolute top-1 right-1 p-1 rounded-full bg-red-500 text-white opacity-0 group-hover:opacity-100 transition-opacity" aria-label="Remove image">
            <FaTimes size={8} />
          </button>
        </div>
      ))}
    </div>
    {images.length < MAX_PRODUCT_IMAGES && (
      <div className={`${uploadCls} flex flex-wrap items-center gap-3 p-4`}
        onDragOver={event => event.preventDefault()} onDrop={event => {
          event.preventDefault();
          onImageDrop(event.dataTransfer.files);
        }}>
        <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-[var(--bg-secondary)]">
          <FaImage aria-hidden="true" /> Upload photos
        </button>
        <button type="button" onClick={onOpenCamera} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-[var(--bg-secondary)]">
          <FaCamera aria-hidden="true" /> Take a photo
        </button>
        <span className="text-xs text-[var(--text-muted)]">Or drop image files here.</span>
      </div>
    )}
    <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={onImageSelect} className="hidden" />
    <input ref={cameraFileInputRef} type="file" accept="image/*" capture="environment" onChange={onImageSelect} className="hidden" />
  </div>
);

export default ImagesStep;