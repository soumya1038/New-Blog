import React from 'react';
import IncomingCallModal from '../IncomingCallModal';
import ActiveCallScreen from '../ActiveCallScreen';
import FloatingCallBanner from '../FloatingCallBanner';
import CallHistoryModal from '../CallHistoryModal';

const remoteUser = call => ({ fullName: call.userName, profileImage: call.userAvatar });

const ChatDirectCallOverlays = ({ activeCall, minimized, incomingCall, audioEnabled, videoEnabled, screenSharing, recording, callHistoryOpen, callLogs, currentUserId, onOpen, onEnd, onToggleAudio, onAccept, onReject, onToggleMinimize, onToggleVideo, onToggleScreenShare, onToggleRecording, onCloseHistory, onCallBack, getUserDisplayName, getUserAvatar, onDeleteLog }) => (
  <>
    {activeCall && minimized && <FloatingCallBanner remoteUser={remoteUser(activeCall)} callType={activeCall.callType} startTime={activeCall.startTime} remoteStream={activeCall.remoteStream} isAudioEnabled={audioEnabled} onOpen={onOpen} onEnd={onEnd} onToggleAudio={onToggleAudio} />}
    {incomingCall && <IncomingCallModal caller={incomingCall.caller} callType={incomingCall.callType} onAccept={onAccept} onReject={onReject} />}
    {activeCall && !minimized && <ActiveCallScreen key={activeCall.remoteStream ? 'with-stream' : 'no-stream'} remoteUser={remoteUser(activeCall)} callType={activeCall.callType} isMinimized={minimized} isAudioEnabled={audioEnabled} isVideoEnabled={videoEnabled} isScreenSharing={screenSharing} isRecording={recording} startTime={activeCall.startTime} callAccepted={activeCall.callAccepted} onToggleMinimize={onToggleMinimize} onToggleAudio={onToggleAudio} onToggleVideo={onToggleVideo} onToggleScreenShare={onToggleScreenShare} onStartRecording={onToggleRecording} onStopRecording={onToggleRecording} onEndCall={onEnd} localStream={activeCall.stream} remoteStream={activeCall.remoteStream} />}
    {callHistoryOpen && <CallHistoryModal callLogs={callLogs} onClose={onCloseHistory} onCallBack={onCallBack} getUserDisplayName={getUserDisplayName} getUserAvatar={getUserAvatar} currentUserId={currentUserId} onDeleteLog={onDeleteLog} />}
  </>
);

export default ChatDirectCallOverlays;
