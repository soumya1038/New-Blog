import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatMediaViewers from './ChatMediaViewers';

const handlers = { onCloseStatus: vi.fn(), onPreviousStatus: vi.fn(), onNextStatus: vi.fn(), onCloseProfile: vi.fn() };
describe('ChatMediaViewers', () => {
  test('renders status progress, safe image and navigation controls', () => {
    const markup = renderToStaticMarkup(<ChatMediaViewers {...handlers} statuses={[{ _id: 'one', image: '/one.jpg' }, { _id: 'two', image: '/two.jpg' }]} statusOpen={true} statusIndex={1} statusProgress={35} getStatusImage={status => status.image} profileOpen={false} getUserAvatar={() => ''} getUserDisplayName={() => ''} t={value => value} />);
    expect(markup).toContain('/two.jpg');
    expect(markup).toContain('width:35%');
    expect(markup).toContain('Previous status');
    expect(markup).toContain('Next status');
  });
  test('renders the selected profile image independently', () => {
    const markup = renderToStaticMarkup(<ChatMediaViewers {...handlers} statuses={[]} statusOpen={false} statusIndex={0} statusProgress={0} getStatusImage={() => null} profileOpen={true} profileUser={{ fullName: 'Alex', avatar: '/alex.jpg' }} getUserAvatar={user => user.avatar} getUserDisplayName={user => user.fullName} t={value => value} />);
    expect(markup).toContain('/alex.jpg');
    expect(markup).toContain('Alex');
    expect(markup).toContain('Close profile image');
  });
});
