import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../CreateGroupModal', () => ({ default: () => <div>create-group</div> }));
vi.mock('../GroupInfoPanel', () => ({ default: () => <div>group-info</div> }));
vi.mock('../GroupCallInvitationModal', () => ({ default: () => <div>group-invitation</div> }));
vi.mock('../GroupCallRoom', () => ({ default: () => <div>group-room</div> }));
vi.mock('../MinimizedGroupCall', () => ({ default: () => <div>minimized-group-call</div> }));
import ChatGroupOverlays from './ChatGroupOverlays';

const handlers = { onCloseCreate: vi.fn(), onGroupCreated: vi.fn(), onCloseInfo: vi.fn(), onUpdateGroup: vi.fn(), onLeaveGroup: vi.fn(), onAcceptInvitation: vi.fn(), onDeclineInvitation: vi.fn(), onEndCall: vi.fn(), onToggleMinimize: vi.fn() };

describe('ChatGroupOverlays', () => {
  test('renders management, invitation and expanded call surfaces', () => {
    const markup = renderToStaticMarkup(<ChatGroupOverlays {...handlers} createOpen={true} groupInfoOpen={true} selectedChat={{ _id: 'group-1', isGroup: true }} currentUser={{ _id: 'me', fullName: 'Me' }} invitation={{ groupName: 'Team' }} groupCall={{ roomName: 'Team' }} minimized={false} />);
    expect(markup).toContain('create-group');
    expect(markup).toContain('group-info');
    expect(markup).toContain('group-invitation');
    expect(markup).toContain('group-room');
    expect(markup).not.toContain('minimized-group-call');
  });

  test('renders only the minimized call variant when minimized', () => {
    const markup = renderToStaticMarkup(<ChatGroupOverlays {...handlers} createOpen={false} groupInfoOpen={false} selectedChat={null} currentUser={{ _id: 'me', fullName: 'Me' }} invitation={null} groupCall={{ roomName: 'Team' }} minimized={true} />);
    expect(markup).toContain('minimized-group-call');
    expect(markup).not.toContain('group-room');
  });
});
