import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatMessageActionModals from './ChatMessageActionModals';

const handlers = { onPinDurationChange: vi.fn(), onCancelPin: vi.fn(), onConfirmPin: vi.fn(), onDeleteForMe: vi.fn(), onDeleteForEveryone: vi.fn(), onCancelDelete: vi.fn(), onCloseModal: vi.fn(), onConfirmModal: vi.fn(), t: value => value };
describe('ChatMessageActionModals', () => {
  test('renders pin durations and delete-for-everyone eligibility', () => {
    const markup = renderToStaticMarkup(<ChatMessageActionModals {...handlers} pinOpen={true} pinMessage={{}} pinDuration={168} deleteOpen={true} deletingMessage={{}} canDeleteForEveryone={true} modal={{ show: false }} />);
    expect(markup).toContain('24 hours'); expect(markup).toContain('7 days'); expect(markup).toContain('30 days'); expect(markup).toContain('Delete for everyone');
  });
  test('renders a confirmation modal and suppresses ineligible global deletion', () => {
    const markup = renderToStaticMarkup(<ChatMessageActionModals {...handlers} pinOpen={false} deleteOpen={true} deletingMessage={{}} canDeleteForEveryone={false} modal={{ show: true, type: 'confirm', title: 'Confirm action', message: 'Continue?' }} />);
    expect(markup).toContain('Confirm action'); expect(markup).toContain('Continue?'); expect(markup).toContain('Confirm'); expect(markup).not.toContain('Delete for everyone');
  });
});
