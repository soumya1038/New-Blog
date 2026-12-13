import React from 'react';
import FileMessage from '../FileMessage';

const ChatMediaAlbum = ({ messages, isOwn }) => <div className={`grid gap-1 ${messages.length === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>{messages.map(message => <div key={message._id} className="min-w-0 overflow-hidden rounded-lg"><FileMessage messageId={message._id} assetId={message.mediaAsset?._id || message.mediaAsset} messageType={message.type} fileName={message.fileName} fileSize={message.fileSize} mimeType={message.mimeType} caption={message.caption} isOwn={isOwn} /></div>)}</div>;

export default ChatMediaAlbum;
