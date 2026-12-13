import React from 'react';

const safePreviewUrl = value => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch (_) {
    return '';
  }
};

const ChatLinkPreview = ({ preview, isOwn }) => {
  const href = safePreviewUrl(preview?.url);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`block mt-2 rounded-xl border-l-4 p-2 text-left max-w-sm ${isOwn ? 'border-white/70 bg-white/10' : 'border-blue-500 bg-[var(--background-secondary)]'}`}>
      <span className={`block text-[0.68rem] font-medium truncate ${isOwn ? 'text-white/75' : 'text-blue-600'}`}>{preview.host}</span>
      {preview.title && <span className="block text-sm font-semibold break-words">{preview.title}</span>}
      {preview.description && <span className={`block text-xs mt-0.5 line-clamp-3 ${isOwn ? 'text-white/80' : 'text-[var(--text-secondary)]'}`}>{preview.description}</span>}
    </a>
  );
};

export default ChatLinkPreview;
