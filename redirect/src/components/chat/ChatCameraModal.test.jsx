import React, { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatCameraModal from './ChatCameraModal';

const props = { visible: true, videoRef: createRef(), canvasRef: createRef(), loading: false, hasFlash: true, flashEnabled: false, cameraCount: 2, onClose: vi.fn(), onToggleFlash: vi.fn(), onCapture: vi.fn(), onCycleCamera: vi.fn(), t: value => value };

describe('ChatCameraModal', () => {
  test('renders accessible capture, flash and camera-cycle controls', () => {
    const markup = renderToStaticMarkup(<ChatCameraModal {...props} />);
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain('Camera preview');
    expect(markup).toContain('Capture photo');
    expect(markup).toContain('Switch Camera');
    expect(markup).toContain('aria-pressed="false"');
  });

  test('renders loading state and suppresses optional hardware controls', () => {
    const markup = renderToStaticMarkup(<ChatCameraModal {...props} loading={true} hasFlash={false} cameraCount={1} />);
    expect(markup).toContain('Initializing camera...');
    expect(markup).not.toContain('title="Flash"');
    expect(markup).not.toContain('Switch Camera');
  });

  test('renders nothing while closed', () => {
    expect(renderToStaticMarkup(<ChatCameraModal {...props} visible={false} />)).toBe('');
  });
});
