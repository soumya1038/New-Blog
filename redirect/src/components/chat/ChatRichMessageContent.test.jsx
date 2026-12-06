import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import ChatRichMessageContent from './ChatRichMessageContent';

const t = value => value;
describe('ChatRichMessageContent', () => {
  test('renders a contact with a sanitized telephone action', () => { const markup = renderToStaticMarkup(<ChatRichMessageContent t={t} message={{ type: 'contact', richPayload: { displayName: 'Alex', phoneNumber: '+91 987-654' } }} />); expect(markup).toContain('Alex'); expect(markup).toContain('tel:+91987654'); });
  test('renders coordinates without loading a third-party map', () => { const markup = renderToStaticMarkup(<ChatRichMessageContent t={t} message={{ type: 'location', richPayload: { latitude: 22.5726, longitude: 88.3639, label: 'Meeting point' } }} />); expect(markup).toContain('22.57260'); expect(markup).not.toContain('iframe'); });
  test('renders an explicit stop control only for an owned active live location', () => { const markup = renderToStaticMarkup(<ChatRichMessageContent t={t} isOwn onStopLiveLocation={() => {}} message={{ type: 'location', richPayload: { latitude: 22.5726, longitude: 88.3639, livePeriodSeconds: 900 }, liveLocationExpiresAt: new Date(Date.now() + 60000).toISOString() }} />); expect(markup).toContain('Live location is active'); expect(markup).toContain('Stop sharing'); });
  test('renders synchronized poll options and vote totals', () => { const markup = renderToStaticMarkup(<ChatRichMessageContent t={t} onVote={() => {}} message={{ type: 'poll', richPayload: { question: 'Choose', options: ['A', 'B'], anonymous: true }, pollState: { counts: [2, 1], totalVoters: 3, myOptionIndexes: [0] } }} />); expect(markup).toContain('Choose'); expect(markup).toContain('67%'); expect(markup).toContain('3 votes'); });
});
