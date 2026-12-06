import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../FloatingCallBanner', () => ({ default: () => <div>floating-call</div> }));
vi.mock('../IncomingCallModal', () => ({ default: () => <div>incoming-call</div> }));
vi.mock('../ActiveCallScreen', () => ({ default: () => <div>active-call</div> }));
vi.mock('../CallHistoryModal', () => ({ default: () => <div>call-history</div> }));
import ChatDirectCallOverlays from './ChatDirectCallOverlays';

const handlers = { onOpen: vi.fn(), onEnd: vi.fn(), onToggleAudio: vi.fn(), onAccept: vi.fn(), onReject: vi.fn(), onToggleMinimize: vi.fn(), onToggleVideo: vi.fn(), onToggleScreenShare: vi.fn(), onToggleRecording: vi.fn(), onCloseHistory: vi.fn(), onCallBack: vi.fn(), getUserDisplayName: vi.fn(), getUserAvatar: vi.fn(), onDeleteLog: vi.fn() };

describe('ChatDirectCallOverlays', () => {
  test('renders minimized, incoming and history surfaces', () => {
    const markup = renderToStaticMarkup(<ChatDirectCallOverlays {...handlers} activeCall={{ userName: 'Alex' }} minimized={true} incomingCall={{ caller: {}, callType: 'audio' }} callHistoryOpen={true} callLogs={[]} />);
    expect(markup).toContain('floating-call');
    expect(markup).toContain('incoming-call');
    expect(markup).toContain('call-history');
    expect(markup).not.toContain('active-call');
  });

  test('renders the expanded active-call surface', () => {
    const markup = renderToStaticMarkup(<ChatDirectCallOverlays {...handlers} activeCall={{ userName: 'Alex' }} minimized={false} incomingCall={null} callHistoryOpen={false} callLogs={[]} />);
    expect(markup).toContain('active-call');
    expect(markup).not.toContain('floating-call');
  });
});
