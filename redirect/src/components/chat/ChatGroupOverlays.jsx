import React from 'react';
import CreateGroupModal from '../CreateGroupModal';
import GroupInfoPanel from '../GroupInfoPanel';
import GroupCallInvitationModal from '../GroupCallInvitationModal';
import GroupCallRoom from '../GroupCallRoom';
import MinimizedGroupCall from '../MinimizedGroupCall';

const ChatGroupOverlays = ({ createOpen, groupInfoOpen, selectedChat, currentUser, invitation, groupCall, minimized, onCloseCreate, onGroupCreated, onCloseInfo, onUpdateGroup, onLeaveGroup, onAcceptInvitation, onDeclineInvitation, onEndCall, onToggleMinimize }) => (
  <>
    {createOpen && <CreateGroupModal onClose={onCloseCreate} onGroupCreated={onGroupCreated} />}
    {groupInfoOpen && selectedChat?.isGroup && <GroupInfoPanel group={selectedChat} currentUserId={currentUser._id} onClose={onCloseInfo} onUpdate={onUpdateGroup} onLeave={onLeaveGroup} />}
    {invitation && <GroupCallInvitationModal groupName={invitation.groupName} initiator={invitation.initiator} callType={invitation.callType} onAccept={onAcceptInvitation} onReject={onDeclineInvitation} hasActiveCall={invitation.hasActiveCall} />}
    {groupCall && !minimized && <GroupCallRoom roomName={groupCall.roomName} participantName={currentUser.fullName} groupId={groupCall.groupId} callType={groupCall.callType} token={groupCall.token} wsUrl={groupCall.wsUrl} onLeave={onEndCall} onMinimize={onToggleMinimize} />}
    {groupCall && minimized && <MinimizedGroupCall token={groupCall.token} wsUrl={groupCall.wsUrl} callType={groupCall.callType} onOpen={onToggleMinimize} onEnd={onEndCall} />}
  </>
);

export default ChatGroupOverlays;
