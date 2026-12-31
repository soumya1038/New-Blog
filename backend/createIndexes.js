const mongoose = require('mongoose');
require('dotenv').config();
const {
  messageRetentionIndexes,
  findRetentionIndex,
  assertNoMessageTtlIndexes,
  assertMessageRetentionIndexes,
} = require('./utils/messageRetentionIndexes');

const ensureWeightedTextIndex = async (collection, { name, keys, options }) => {
  const indexes = await collection.indexes();
  const textIndexes = indexes.filter((idx) =>
    Object.values(idx.key || {}).some((value) => value === 'text')
  );

  for (const idx of textIndexes) {
    if (idx.name !== name) {
      await collection.dropIndex(idx.name);
    }
  }

  await collection.createIndex(keys, { name, ...options });
};

const createIndexes = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('Connected to MongoDB');

    const db = mongoose.connection.db;
    const messages = db.collection('messages');
    const existingMessageIndexes = await messages.indexes().catch(error => {
      if (error.code === 26) return [];
      throw error;
    });
    assertNoMessageTtlIndexes(existingMessageIndexes);
    for (const index of messageRetentionIndexes) {
      if (!findRetentionIndex(existingMessageIndexes, index)) {
        await messages.createIndex(index.key, index.options);
      }
    }
    assertMessageRetentionIndexes(await messages.indexes());

    // Blog indexes
    await db.collection('blogs').createIndex({ author: 1, createdAt: -1 });
    await db.collection('blogs').createIndex({ tags: 1 });
    await db.collection('blogs').createIndex({ isDraft: 1, createdAt: -1 });
    await db.collection('blogs').createIndex({ createdAt: -1, _id: -1 });
    await db.collection('blogs').createIndex({ slug: 1 });
    await ensureWeightedTextIndex(db.collection('blogs'), {
      name: 'blog_weighted_text_search',
      keys: { title: 'text', content: 'text', tags: 'text', category: 'text', metaDescription: 'text' },
      options: {
        weights: { title: 12, tags: 7, metaDescription: 6, category: 4, content: 2 },
        default_language: 'english'
      }
    });
    console.log('Blog indexes created');

    // Article indexes
    await db.collection('articles').createIndex({ author: 1, createdAt: -1 });
    await db.collection('articles').createIndex({ tags: 1 });
    await db.collection('articles').createIndex({ isDraft: 1, createdAt: -1 });
    await db.collection('articles').createIndex({ createdAt: -1, _id: -1 });
    await db.collection('articles').createIndex({ slug: 1 });
    await ensureWeightedTextIndex(db.collection('articles'), {
      name: 'article_weighted_text_search',
      keys: { title: 'text', content: 'text', tags: 'text', category: 'text', metaDescription: 'text' },
      options: {
        weights: { title: 14, tags: 8, metaDescription: 7, category: 4, content: 2 },
        default_language: 'english'
      }
    });
    console.log('Article indexes created');

    // User indexes
    await db.collection('users').createIndex({ username: 1 }, { unique: true });
    await db.collection('users').createIndex({ email: 1 }, { sparse: true });
    await db.collection('users').createIndex({ lastActive: -1 });
    await db.collection('users').createIndex({ isGuest: 1, createdAt: -1, _id: -1 });
    await db.collection('users').createIndex({ isGuest: 1, suspendedUntil: 1 });
    await db.collection('users').createIndex(
      { 'statuses.expiresAt': 1, statusCleanupStartedAt: 1, _id: 1 },
      { name: 'status_cleanup_due_idx' }
    );
    await db.collection('users').createIndex(
      { 'statuses._id': 1 },
      { name: 'status_media_lookup_idx' }
    );
    console.log('User indexes created');

    // Seller application verification history. These indexes support the bounded
    // admin queue and owner-scoped evidence reads without exposing raw documents.
    await db.collection('sellerapplications').createIndex(
      { status: 1, createdAt: -1 },
      { name: 'seller_application_review_queue_idx' }
    );
    await db.collection('sellerchangerequests').createIndex({ userId: 1 }, { unique: true });
    await db.collection('sellerchangerequests').createIndex({ status: 1, createdAt: -1 });
    await db.collection('sellerverificationdocuments').createIndex(
      { applicationId: 1, attemptNumber: 1, docType: 1, createdAt: -1 },
      { name: 'seller_verification_document_attempt_idx' }
    );
    await db.collection('sellerapplicationreviewevents').createIndex(
      { applicationId: 1, attemptNumber: 1, createdAt: -1 },
      { name: 'seller_application_review_event_timeline_idx' }
    );
    await db.collection('sellerapplicationreviewevents').createIndex(
      { eventKey: 1 },
      { unique: true, name: 'seller_application_review_event_key_unique' }
    );
    console.log('Seller application verification indexes created');

    // Status view receipts live outside User documents to avoid unbounded arrays.
    await db.collection('statusviews').createIndex(
      { statusOwnerId: 1, statusId: 1, viewerId: 1 },
      { unique: true, name: 'status_view_unique' }
    );
    await db.collection('statusviews').createIndex({ statusOwnerId: 1, statusId: 1, seenAt: -1 });
    await db.collection('statusviews').createIndex({ viewerId: 1, seenAt: -1 });
    await db.collection('statusviews').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    console.log('Status view indexes created');

    // Comment indexes
    await db.collection('comments').createIndex({ blog: 1, createdAt: -1 });
    await db.collection('comments').createIndex({ article: 1, createdAt: -1 });
    await db.collection('comments').createIndex({ short: 1, createdAt: -1 });
    await db.collection('comments').createIndex({ blog: 1, parentComment: 1, createdAt: -1 });
    await db.collection('comments').createIndex({ article: 1, parentComment: 1, createdAt: -1 });
    await db.collection('comments').createIndex({ short: 1, parentComment: 1, createdAt: -1 });
    await db.collection('comments').createIndex({ parentComment: 1, createdAt: 1, _id: 1 });
    await db.collection('comments').createIndex({ createdAt: -1 });
    await db.collection('comments').createIndex({ author: 1 });
    console.log('Comment indexes created');

    // Short indexes
    await db.collection('shorts').createIndex({ author: 1, createdAt: -1 });
    await db.collection('shorts').createIndex({ tags: 1 });
    await db.collection('shorts').createIndex({ isDraft: 1, createdAt: -1 });
    await db.collection('shorts').createIndex({ createdAt: -1, _id: -1 });
    console.log('Short indexes created');

    // Guest analytics indexes
    await db.collection('guestanalytics').createIndex({ createdAt: -1, ipHash: 1 });
    await db.collection('guestanalytics').createIndex({ 'pages.timestamp': 1 });
    await db.collection('guestanalytics').createIndex({ sessionId: 1, ipHash: 1 });
    console.log('Guest analytics indexes created');

    // Notification indexes
    await db.collection('notifications').createIndex({ recipient: 1, createdAt: -1, _id: -1 });
    await db.collection('notifications').createIndex({ recipient: 1, isRead: 1, createdAt: -1 });
    await db.collection('notifications').createIndex({ recipient: 1, sender: 1, type: 1 });
    await db.collection('notifications').createIndex({ createdAt: 1, _id: 1 });
    await db.collection('notifications').createIndex({ blog: 1, createdAt: -1 }, { sparse: true });
    await db.collection('notifications').createIndex({ article: 1, createdAt: -1 }, { sparse: true });
    await db.collection('notifications').createIndex({ short: 1, createdAt: -1 }, { sparse: true });
    await db.collection('backinstockalerts').createIndex({ recipient: 1, productId: 1, variantId: 1 }, { unique: true });
    await db.collection('backinstockalerts').createIndex({ nextCheckAt: 1, _id: 1 });
    console.log('Notification indexes created');

    // Chat history and normalized mutation indexes
    await db.collection('messages').createIndex(
      { sender: 1, receiver: 1, createdAt: -1, _id: -1 }
    );
    await db.collection('messages').createIndex(
      { group: 1, createdAt: -1, _id: -1 }
    );
    await db.collection('messagerevisions').createIndex(
      { message: 1, version: 1 },
      { unique: true, name: 'message_revision_version_unique' }
    );
    await db.collection('messagereactions').createIndex(
      { message: 1, user: 1 },
      { unique: true, name: 'message_reaction_user_unique' }
    );
    await db.collection('conversationpins').createIndex(
      { conversation: 1, message: 1, pinnedBy: 1 },
      { unique: true, name: 'conversation_pin_user_unique' }
    );
    await db.collection('conversationpins').createIndex(
      { conversation: 1, message: 1, scope: 1 },
      {
        unique: true,
        name: 'conversation_pin_shared_message_unique',
        partialFilterExpression: { scope: 'conversation' }
      }
    );
    await db.collection('channelpostmetrics').createIndex(
      { message: 1 },
      { unique: true, name: 'channel_post_metric_message_unique' }
    );
    await db.collection('channelpostmetrics').createIndex(
      { channel: 1, postNumber: 1 },
      { unique: true, name: 'channel_post_metric_number_unique' }
    );
    await db.collection('channelpostviews').createIndex(
      { message: 1, viewer: 1 },
      { unique: true, name: 'channel_post_view_unique' }
    );
    await db.collection('channelpostviews').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_post_view_retention_review_idx' }
    );
    await db.collection('channelpostreactionaggregates').createIndex(
      { message: 1, emoji: 1 },
      { unique: true, name: 'channel_post_reaction_aggregate_unique' }
    );
    await db.collection('channelpolloptionaggregates').createIndex(
      { message: 1, optionIndex: 1 },
      { unique: true, name: 'channel_poll_option_aggregate_unique' }
    );
    await db.collection('channelpolloptionaggregates').createIndex(
      { channel: 1, message: 1, optionIndex: 1 },
      { name: 'channel_poll_option_channel_idx' }
    );
    await db.collection('channelpostforwards').createIndex(
      { sourceMessage: 1, destinationMessage: 1 },
      { unique: true, name: 'channel_post_forward_destination_unique' }
    );
    await db.collection('channelpostforwards').createIndex(
      { channel: 1, createdAt: -1, _id: -1 },
      { name: 'channel_post_forward_analytics_idx' }
    );
    await db.collection('channelpostforwards').createIndex(
      { forwardedBy: 1, createdAt: -1, _id: -1 },
      { name: 'channel_post_forward_actor_idx' }
    );
    await db.collection('channelpostforwards').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_post_forward_retention_review_idx' }
    );
    await db.collection('messagepollvotes').createIndex(
      { message: 1, user: 1 },
      { unique: true, name: 'message_poll_vote_user_unique' }
    );
    await db.collection('messagepollvotes').createIndex(
      { conversation: 1, message: 1, updatedAt: -1 },
      { name: 'message_poll_vote_results' }
    );
    await db.collection('channeljoinrequests').createIndex(
      { channel: 1, user: 1 },
      {
        unique: true,
        name: 'channel_join_request_pending_unique',
        partialFilterExpression: { status: 'pending' },
      }
    );
    await db.collection('channeljoinrequests').createIndex(
      { channel: 1, status: 1, requestedAt: 1, _id: 1 },
      { name: 'channel_join_request_admin_queue_idx' }
    );
    await db.collection('channeljoinrequests').createIndex(
      { user: 1, status: 1, requestedAt: -1, _id: -1 },
      { name: 'channel_join_request_user_idx' }
    );
    await db.collection('channeljoinrequests').createIndex(
      { status: 1, requestExpiresAt: 1, _id: 1 },
      { name: 'channel_join_request_expiry_idx' }
    );
    await db.collection('channeldiscussionlinks').createIndex(
      { channel: 1, status: 1 },
      {
        unique: true,
        name: 'channel_active_discussion_unique',
        partialFilterExpression: { status: 'active' },
      }
    );
    await db.collection('channeldiscussionlinks').createIndex(
      { group: 1, status: 1 },
      {
        unique: true,
        name: 'group_active_channel_discussion_unique',
        partialFilterExpression: { status: 'active' },
      }
    );
    await db.collection('channeldiscussionlinks').createIndex(
      { channelConversation: 1, createdAt: -1, _id: -1 },
      { name: 'channel_discussion_link_history_idx' }
    );
    await db.collection('channeldiscussionlinks').createIndex(
      { groupConversation: 1, createdAt: -1, _id: -1 },
      { name: 'group_discussion_link_history_idx' }
    );
    await db.collection('channelpostdiscussionthreads').createIndex(
      { key: 1 },
      { unique: true, name: 'channel_discussion_thread_key_unique' }
    );
    await db.collection('channelpostdiscussionthreads').createIndex(
      { sourceMessage: 1 },
      { unique: true, name: 'channel_post_discussion_thread_unique' }
    );
    await db.collection('channelpostdiscussionthreads').createIndex(
      { channel: 1, postNumber: 1 },
      { unique: true, name: 'channel_post_discussion_number_unique' }
    );
    await db.collection('channelpostdiscussionthreads').createIndex(
      { group: 1, lastCommentAt: -1, _id: -1 },
      { name: 'channel_discussion_group_activity_idx' }
    );
    await db.collection('channeldiscussioncomments').createIndex(
      { thread: 1, threadSequence: 1 },
      { unique: true, name: 'channel_discussion_comment_sequence_unique' }
    );
    await db.collection('channeldiscussioncomments').createIndex(
      { thread: 1, threadSequence: -1, _id: -1 },
      { name: 'channel_discussion_comment_timeline_idx' }
    );
    await db.collection('channeldiscussioncomments').createIndex(
      { groupConversation: 1, groupSequence: 1 },
      { unique: true, name: 'channel_discussion_comment_group_sequence_unique' }
    );
    await db.collection('channeldiscussioncomments').createIndex(
      { author: 1, createdAt: -1, _id: -1 },
      { name: 'channel_discussion_comment_author_idx' }
    );
    await db.collection('channeldiscussioncomments').createIndex(
      { replyTo: 1, createdAt: 1, _id: 1 },
      {
        partialFilterExpression: { replyTo: { $type: 'objectId' } },
        name: 'channel_discussion_comment_replies_idx',
      }
    );
    await db.collection('channeldiscussioncommentrevisions').createIndex(
      { comment: 1, version: 1 },
      { unique: true, name: 'channel_discussion_comment_revision_unique' }
    );
    await db.collection('channeldiscussioncommentrevisions').createIndex(
      { thread: 1, createdAt: -1, _id: -1 },
      { name: 'channel_discussion_revision_thread_idx' }
    );
    await db.collection('channelanalyticsdailybuckets').createIndex(
      { channel: 1, day: 1 },
      { unique: true, name: 'channel_analytics_daily_unique' }
    );
    await db.collection('channelanalyticsdailybuckets').createIndex(
      { conversation: 1, day: -1, _id: -1 },
      { name: 'channel_analytics_conversation_timeline_idx' }
    );
    await db.collection('channelanalyticsdailybuckets').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_analytics_retention_review_idx' }
    );
    await db.collection('channelmoderationcases').createIndex(
      { caseKey: 1 },
      { unique: true, name: 'channel_moderation_case_key_unique' }
    );
    await db.collection('channelmoderationcases').createIndex(
      { submitter: 1, dedupeKey: 1 },
      {
        unique: true,
        partialFilterExpression: { submitter: { $type: 'objectId' } },
        name: 'channel_moderation_case_dedupe_unique',
      }
    );
    await db.collection('channelmoderationcases').createIndex(
      { kind: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'channel_moderation_case_review_queue_idx' }
    );
    await db.collection('channelmoderationcases').createIndex(
      { channel: 1, subjectMessage: 1, createdAt: -1, _id: -1 },
      { name: 'channel_moderation_case_subject_idx' }
    );
    await db.collection('channelmoderationcases').createIndex(
      { submitter: 1, createdAt: -1, _id: -1 },
      { name: 'channel_moderation_case_submitter_idx' }
    );
    await db.collection('channelmoderationcases').createIndex(
      { legalHold: 1, retentionReviewAt: 1, _id: 1 },
      { name: 'channel_moderation_case_retention_idx' }
    );
    await db.collection('channelmoderationactions').createIndex(
      { actionId: 1 },
      { unique: true, name: 'channel_moderation_action_id_unique' }
    );
    await db.collection('channelmoderationactions').createIndex(
      { moderationCase: 1, occurredAt: -1, _id: -1 },
      { name: 'channel_moderation_action_case_timeline_idx' }
    );
    await db.collection('channelmoderationactions').createIndex(
      { channel: 1, occurredAt: -1, _id: -1 },
      { name: 'channel_moderation_action_channel_timeline_idx' }
    );
    await db.collection('channelmoderationactions').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_moderation_action_retention_idx' }
    );
    await db.collection('channelmoderationappeals').createIndex(
      { appealKey: 1 },
      { unique: true, name: 'channel_moderation_appeal_key_unique' }
    );
    await db.collection('channelmoderationappeals').createIndex(
      { enforcementAction: 1, status: 1 },
      {
        unique: true,
        partialFilterExpression: { status: { $in: ['open', 'reviewing'] } },
        name: 'channel_moderation_active_appeal_unique',
      }
    );
    await db.collection('channelmoderationappeals').createIndex(
      { status: 1, createdAt: 1, _id: 1 },
      { name: 'channel_moderation_appeal_review_queue_idx' }
    );
    await db.collection('channelmoderationappeals').createIndex(
      { channel: 1, createdAt: -1, _id: -1 },
      { name: 'channel_moderation_appeal_channel_idx' }
    );
    await db.collection('channelmoderationappeals').createIndex(
      { legalHold: 1, retentionReviewAt: 1, _id: 1 },
      { name: 'channel_moderation_appeal_retention_idx' }
    );
    await db.collection('scheduledchannelposts').createIndex(
      { channel: 1, createdBy: 1, clientMessageId: 1 },
      { unique: true, name: 'scheduled_channel_post_idempotency_unique' }
    );
    await db.collection('scheduledchannelposts').createIndex(
      { status: 1, scheduledAt: 1, nextAttemptAt: 1, _id: 1 },
      { name: 'scheduled_channel_post_due_idx' }
    );
    await db.collection('scheduledchannelposts').createIndex(
      { channel: 1, status: 1, scheduledAt: 1, _id: 1 },
      { name: 'scheduled_channel_post_list_idx' }
    );
    await db.collection('scheduledchannelposts').createIndex(
      { createdBy: 1, status: 1, scheduledAt: 1, _id: 1 },
      { name: 'scheduled_channel_post_creator_idx' }
    );
    await db.collection('scheduledchannelposts').createIndex(
      { status: 1, retentionReviewAt: 1, _id: 1 },
      { name: 'scheduled_channel_post_retention_review_idx' }
    );
    await db.collection('conversationpins').createIndex(
      { conversation: 1, scope: 1, createdAt: -1, _id: -1 },
      { name: 'conversation_pin_timeline' }
    );
    await db.collection('conversationattentions').createIndex(
      { conversation: 1, message: 1, user: 1, kind: 1 },
      { unique: true, name: 'conversation_attention_message_user_kind_unique' }
    );
    await db.collection('conversationattentions').createIndex(
      { conversation: 1, user: 1, kind: 1, sequence: 1, _id: 1 },
      { name: 'conversation_attention_unread_counter_idx' }
    );
    await db.collection('conversationattentions').createIndex(
      { user: 1, createdAt: -1, _id: -1 },
      { name: 'conversation_attention_user_timeline_idx' }
    );
    await db.collection('messages').createIndex(
      { conversation: 1, type: 1, sequence: -1, _id: -1 },
      { name: 'message_group_shared_media_idx' }
    );
    await db.collection('messages').createIndex(
      { botSender: 1, createdAt: -1, _id: -1 },
      {
        name: 'message_bot_sender_timeline_idx',
        partialFilterExpression: {
          botSender: { $type: 'objectId' },
          senderType: 'bot'
        }
      }
    );
    await db.collection('messages').createIndex(
      { viaBot: 1, createdAt: -1, _id: -1 },
      {
        name: 'message_via_bot_timeline_idx',
        partialFilterExpression: {
          viaBot: { $type: 'objectId' },
          inlineResultId: { $type: 'string' }
        }
      }
    );
    await db.collection('messages').createIndex(
      { conversation: 1, topic: 1, topicSequence: 1 },
      {
        unique: true,
        name: 'message_topic_sequence_unique',
        partialFilterExpression: {
          topic: { $type: 'objectId' },
          topicSequence: { $type: 'number' }
        }
      }
    );
    await db.collection('chatdrafts').createIndex(
      { owner: 1, conversation: 1 },
      { unique: true, name: 'chat_draft_owner_conversation_unique' }
    );
    await db.collection('scheduledchatmessages').createIndex(
      { sender: 1, conversation: 1, clientMessageId: 1 },
      { unique: true, name: 'scheduled_chat_idempotency_unique' }
    );
    await db.collection('chatconversationpreferences').createIndex(
      { user: 1, conversation: 1 },
      { unique: true, name: 'chat_conversation_preference_unique' }
    );
    await db.collection('chatfolders').createIndex(
      { owner: 1, key: 1 },
      { unique: true, name: 'chat_folder_owner_key_unique' }
    );
    await db.collection('chatmessagesearchindexes').createIndex(
      { message: 1 },
      { unique: true, name: 'chat_search_message_unique' }
    );
    await db.collection('chatmessagesearchindexes').createIndex(
      { conversation: 1, topicKey: 1, tokenHashes: 1, messageCreatedAt: -1, message: -1 },
      { name: 'chat_search_topic_token_timeline' }
    );
    await db.collection('chatmediaviewreceipts').createIndex(
      { message: 1, viewer: 1 },
      { unique: true, name: 'chat_media_view_once_unique' }
    );
    await db.collection('chatmediaviewreceipts').createIndex({ viewer: 1, consumedAt: -1, _id: -1 });
    await db.collection('chatmediaassets').createIndex(
      { message: 1 },
      {
        unique: true,
        name: 'chat_media_message_unique',
        partialFilterExpression: { message: { $type: 'objectId' } },
      }
    );
    await db.collection('chatmediaassets').createIndex(
      { status: 1, deletedAt: 1, updatedAt: 1, _id: 1 },
      { name: 'chat_media_cleanup_queue' }
    );
    await db.collection('devicesessions').createIndex(
      { pushProvider: 1, pushTokenHash: 1 },
      { unique: true, name: 'device_push_token_unique', partialFilterExpression: { pushTokenHash: { $type: 'string' } } }
    );
    await db.collection('directcallsessions').createIndex(
      { callId: 1 },
      { unique: true, name: 'direct_call_id_unique' }
    );
    await db.collection('directcallsessions').createIndex(
      { caller: 1, clientCallId: 1 },
      { unique: true, name: 'direct_call_caller_client_id_unique' }
    );
    await db.collection('directcallsessions').createIndex(
      { conversation: 1, createdAt: -1, _id: -1 },
      { name: 'direct_call_conversation_timeline_idx' }
    );
    await db.collection('directcallsessions').createIndex(
      { caller: 1, createdAt: -1, _id: -1 },
      { name: 'direct_call_caller_timeline_idx' }
    );
    await db.collection('directcallsessions').createIndex(
      { receiver: 1, createdAt: -1, _id: -1 },
      { name: 'direct_call_receiver_timeline_idx' }
    );
    await db.collection('directcallsessions').createIndex(
      { status: 1, ringExpiresAt: 1, _id: 1 },
      { name: 'direct_call_ringing_expiry_idx' }
    );
    await db.collection('directcallsessions').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'direct_call_retention_review_idx' }
    );
    await db.collection('directcalllegs').createIndex(
      { legId: 1 },
      { unique: true, name: 'direct_call_leg_id_unique' }
    );
    await db.collection('directcalllegs').createIndex(
      { callSession: 1, user: 1, deviceIdHash: 1 },
      { unique: true, name: 'direct_call_leg_device_unique' }
    );
    await db.collection('directcalllegs').createIndex(
      { callSession: 1, state: 1, createdAt: 1, _id: 1 },
      { name: 'direct_call_leg_session_state_idx' }
    );
    await db.collection('directcalllegs').createIndex(
      { user: 1, state: 1, updatedAt: -1, _id: -1 },
      { name: 'direct_call_leg_user_state_idx' }
    );
    await db.collection('directcalllegs').createIndex(
      { callSession: 1, role: 1, state: 1 },
      {
        unique: true,
        name: 'direct_call_single_accepted_receiver_leg_unique',
        partialFilterExpression: { role: 'receiver', state: 'accepted' },
      }
    );
    await db.collection('directcallparticipantleases').createIndex(
      { user: 1 },
      { unique: true, name: 'direct_call_participant_lease_unique' }
    );
    await db.collection('directcallparticipantleases').createIndex(
      { callSession: 1, user: 1 },
      { unique: true, name: 'direct_call_session_participant_lease_unique' }
    );
    await db.collection('directcallparticipantleases').createIndex(
      { expiresAt: 1, _id: 1 },
      { name: 'direct_call_participant_lease_expiry_idx' }
    );
    await db.collection('directcalltransitions').createIndex(
      { transitionId: 1 },
      { unique: true, name: 'direct_call_transition_id_unique' }
    );
    await db.collection('directcalltransitions').createIndex(
      { callSession: 1, sequence: 1 },
      { unique: true, name: 'direct_call_transition_sequence_unique' }
    );
    await db.collection('directcalltransitions').createIndex(
      { callSession: 1, occurredAt: 1, _id: 1 },
      { name: 'direct_call_transition_timeline_idx' }
    );
    await db.collection('directcallreports').createIndex(
      { reportId: 1 },
      { unique: true, name: 'direct_call_report_id_unique' }
    );
    await db.collection('directcallreports').createIndex(
      { reporter: 1, clientReportId: 1 },
      { unique: true, name: 'direct_call_report_client_id_unique' }
    );
    await db.collection('directcallreports').createIndex(
      { reporter: 1, callSession: 1 },
      { unique: true, name: 'direct_call_reporter_session_unique' }
    );
    await db.collection('directcallreports').createIndex(
      { status: 1, createdAt: 1, _id: 1 },
      { name: 'direct_call_report_review_queue_idx' }
    );
    await db.collection('directcallreports').createIndex(
      { callSession: 1, createdAt: -1, _id: -1 },
      { name: 'direct_call_report_session_idx' }
    );
    await db.collection('directcallreports').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'direct_call_report_retention_idx' }
    );
    await db.collection('directcalldiagnosticsubmissions').createIndex(
      { submissionId: 1 },
      { unique: true, name: 'direct_call_diagnostic_id_unique' }
    );
    await db.collection('directcalldiagnosticsubmissions').createIndex(
      { submittedBy: 1, clientSubmissionId: 1 },
      { unique: true, name: 'direct_call_diagnostic_client_id_unique' }
    );
    await db.collection('directcalldiagnosticsubmissions').createIndex(
      { callSession: 1, submittedBy: 1 },
      { unique: true, name: 'direct_call_diagnostic_participant_unique' }
    );
    await db.collection('directcalldiagnosticsubmissions').createIndex(
      { createdAt: -1, _id: -1 },
      { name: 'direct_call_diagnostic_timeline_idx' }
    );
    await db.collection('directcalldiagnosticsubmissions').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'direct_call_diagnostic_retention_idx' }
    );
    await db.collection('groupcallrooms').createIndex(
      { callId: 1 },
      { unique: true, name: 'group_call_room_id_unique' }
    );
    await db.collection('groupcallrooms').createIndex(
      { providerRoomName: 1 },
      { unique: true, name: 'group_call_provider_room_unique' }
    );
    await db.collection('groupcallrooms').createIndex(
      { group: 1, activeSlot: 1 },
      {
        unique: true,
        name: 'group_call_active_slot_unique',
        partialFilterExpression: { activeSlot: 'active' },
      }
    );
    await db.collection('groupcallrooms').createIndex(
      { group: 1, startedAt: -1, _id: -1 },
      { name: 'group_call_room_history_idx' }
    );
    await db.collection('groupcallrooms').createIndex(
      { status: 1, scheduledAt: 1, _id: 1 },
      { name: 'group_call_room_schedule_idx' }
    );
    await db.collection('groupcallrooms').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_room_retention_idx' }
    );
    await db.collection('groupcallparticipants').createIndex(
      { participantId: 1 },
      { unique: true, name: 'group_call_participant_id_unique' }
    );
    await db.collection('groupcallparticipants').createIndex(
      { providerIdentity: 1 },
      { unique: true, name: 'group_call_provider_identity_unique' }
    );
    await db.collection('groupcallparticipants').createIndex(
      { callRoom: 1, user: 1, deviceIdHash: 1 },
      { unique: true, name: 'group_call_participant_device_unique' }
    );
    await db.collection('groupcallparticipants').createIndex(
      { callRoom: 1, state: 1, role: 1, joinedAt: 1, _id: 1 },
      { name: 'group_call_participant_roster_idx' }
    );
    await db.collection('groupcallparticipants').createIndex(
      { callRoom: 1, user: 1, state: 1 },
      {
        unique: true,
        name: 'group_call_single_active_user_unique',
        partialFilterExpression: { state: 'active' },
      }
    );
    await db.collection('groupcallparticipants').createIndex(
      { user: 1, state: 1, updatedAt: -1, _id: -1 },
      { name: 'group_call_participant_user_state_idx' }
    );
    await db.collection('groupcallaccessgrants').createIndex(
      { grantId: 1 },
      { unique: true, name: 'group_call_grant_id_unique' }
    );
    await db.collection('groupcallaccessgrants').createIndex(
      { tokenHash: 1 },
      { unique: true, name: 'group_call_grant_token_hash_unique' }
    );
    await db.collection('groupcallaccessgrants').createIndex(
      { callRoom: 1, participant: 1, issuedAt: -1, _id: -1 },
      { name: 'group_call_grant_participant_idx' }
    );
    await db.collection('groupcallaccessgrants').createIndex(
      { expiresAt: 1, revokedAt: 1, _id: 1 },
      { name: 'group_call_grant_expiry_idx' }
    );
    await db.collection('groupcallproviderevents').createIndex(
      { eventId: 1 },
      { unique: true, name: 'group_call_provider_event_id_unique' }
    );
    await db.collection('groupcallproviderevents').createIndex(
      { callRoom: 1, providerEventAt: 1, _id: 1 },
      { name: 'group_call_provider_event_room_timeline_idx' }
    );
    await db.collection('groupcallproviderevents').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_provider_event_retention_idx' }
    );
    await db.collection('groupcallprovidercommands').createIndex(
      { commandId: 1 },
      { unique: true, name: 'group_call_provider_command_id_unique' }
    );
    await db.collection('groupcallprovidercommands').createIndex(
      { dedupeKey: 1 },
      { unique: true, name: 'group_call_provider_command_dedupe_unique' }
    );
    await db.collection('groupcallprovidercommands').createIndex(
      { status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1 },
      { name: 'group_call_provider_command_due_idx' }
    );
    await db.collection('groupcallprovidercommands').createIndex(
      { callRoom: 1, createdAt: 1, _id: 1 },
      { name: 'group_call_provider_command_room_timeline_idx' }
    );
    await db.collection('groupcallprovidercommands').createIndex(
      {
        providerRoomName: 1,
        providerIdentity: 1,
        targetVersion: -1,
        status: 1,
      },
      { name: 'group_call_provider_command_target_version_idx' }
    );
    await db.collection('groupcallprovidercommands').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_provider_command_retention_idx' }
    );
    await db.collection('groupcallmoderationactions').createIndex(
      { actionId: 1 },
      { unique: true, name: 'group_call_moderation_action_id_unique' }
    );
    await db.collection('groupcallmoderationactions').createIndex(
      { callRoom: 1, occurredAt: -1, _id: -1 },
      { name: 'group_call_moderation_action_room_timeline_idx' }
    );
    await db.collection('groupcallmoderationactions').createIndex(
      { targetUser: 1, occurredAt: -1, _id: -1 },
      { name: 'group_call_moderation_action_target_idx' }
    );
    await db.collection('groupcallmoderationactions').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_moderation_action_retention_idx' }
    );
    await db.collection('groupcallinvitations').createIndex(
      { invitationId: 1 },
      { unique: true, name: 'group_call_invitation_id_unique' }
    );
    await db.collection('groupcallinvitations').createIndex(
      { callRoom: 1, invitee: 1 },
      { unique: true, name: 'group_call_invitation_invitee_unique' }
    );
    await db.collection('groupcallinvitations').createIndex(
      { invitee: 1, status: 1, reminderAt: 1, _id: 1 },
      { name: 'group_call_invitation_user_upcoming_idx' }
    );
    await db.collection('groupcallinvitations').createIndex(
      {
        reminderStatus: 1,
        reminderNextAttemptAt: 1,
        reminderLeaseUntil: 1,
        _id: 1,
      },
      { name: 'group_call_invitation_reminder_due_idx' }
    );
    await db.collection('groupcallinvitations').createIndex(
      { callRoom: 1, status: 1, invitedAt: 1, _id: 1 },
      { name: 'group_call_invitation_room_status_idx' }
    );
    await db.collection('groupcallinvitations').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_invitation_retention_idx' }
    );
    await db.collection('groupcallreconciliationstates').createIndex(
      { reconciliationKey: 1 },
      { unique: true, name: 'group_call_reconciliation_key_unique' }
    );
    await db.collection('groupcallreconciliationstates').createIndex(
      { status: 1, leaseUntil: 1, _id: 1 },
      { name: 'group_call_reconciliation_lease_idx' }
    );
    await db.collection('groupcallreconciliationstates').createIndex(
      { lastCompletedAt: -1, _id: -1 },
      { name: 'group_call_reconciliation_completed_idx' }
    );
    await db.collection('groupcallreconciliationstates').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_reconciliation_retention_idx' }
    );
    await db.collection('groupcallrecordings').createIndex(
      { recordingId: 1 },
      { unique: true, name: 'group_call_recording_id_unique' }
    );
    await db.collection('groupcallrecordings').createIndex(
      { callRoom: 1, activeSlot: 1 },
      {
        unique: true,
        name: 'group_call_recording_active_unique',
        partialFilterExpression: { activeSlot: 'active' },
      }
    );
    await db.collection('groupcallrecordings').createIndex(
      { callRoom: 1, requestedAt: -1, _id: -1 },
      { name: 'group_call_recording_room_history_idx' }
    );
    await db.collection('groupcallrecordings').createIndex(
      {
        status: 1,
        operationNextAttemptAt: 1,
        operationLeaseUntil: 1,
        _id: 1,
      },
      { name: 'group_call_recording_operation_due_idx' }
    );
    await db.collection('groupcallrecordings').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_recording_retention_idx' }
    );
    await db.collection('groupcallrecordingconsents').createIndex(
      { consentId: 1 },
      { unique: true, name: 'group_call_recording_consent_id_unique' }
    );
    await db.collection('groupcallrecordingconsents').createIndex(
      { recording: 1, user: 1 },
      {
        unique: true,
        name: 'group_call_recording_consent_user_unique',
        partialFilterExpression: { user: { $type: 'objectId' } },
      }
    );
    await db.collection('groupcallrecordingconsents').createIndex(
      { user: 1, status: 1, createdAt: -1, _id: -1 },
      {
        name: 'group_call_recording_consent_user_history_idx',
        partialFilterExpression: { user: { $type: 'objectId' } },
      }
    );
    await db.collection('groupcallrecordingconsents').createIndex(
      { recording: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'group_call_recording_consent_status_idx' }
    );
    await db.collection('groupcallrecordingconsents').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_call_recording_consent_retention_idx' }
    );
    await db.collection('channellivestreams').createIndex(
      { streamId: 1 },
      { unique: true, name: 'channel_live_stream_id_unique' }
    );
    await db.collection('channellivestreams').createIndex(
      { providerRoomName: 1 },
      { unique: true, name: 'channel_live_stream_provider_room_unique' }
    );
    await db.collection('channellivestreams').createIndex(
      { channel: 1, activeSlot: 1 },
      {
        unique: true,
        name: 'channel_live_stream_active_slot_unique',
        partialFilterExpression: { activeSlot: 'active' },
      }
    );
    await db.collection('channellivestreams').createIndex(
      { channel: 1, scheduledAt: 1, _id: 1 },
      { name: 'channel_live_stream_schedule_idx' }
    );
    await db.collection('channellivestreams').createIndex(
      { channel: 1, startedAt: -1, _id: -1 },
      { name: 'channel_live_stream_history_idx' }
    );
    await db.collection('channellivestreams').createIndex(
      {
        hlsStatus: 1,
        operationNextAttemptAt: 1,
        operationLeaseUntil: 1,
        _id: 1,
      },
      { name: 'channel_live_stream_hls_operation_due_idx' }
    );
    await db.collection('channellivestreams').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_live_stream_retention_idx' }
    );
    await db.collection('channellivestreamparticipants').createIndex(
      { participantId: 1 },
      { unique: true, name: 'channel_live_stream_participant_id_unique' }
    );
    await db.collection('channellivestreamparticipants').createIndex(
      { providerIdentity: 1 },
      { unique: true, name: 'channel_live_stream_provider_identity_unique' }
    );
    await db.collection('channellivestreamparticipants').createIndex(
      { liveStream: 1, user: 1, deviceIdHash: 1 },
      { unique: true, name: 'channel_live_stream_participant_device_unique' }
    );
    await db.collection('channellivestreamparticipants').createIndex(
      { liveStream: 1, state: 1, role: 1, joinedAt: 1, _id: 1 },
      { name: 'channel_live_stream_participant_roster_idx' }
    );
    await db.collection('channellivestreamparticipants').createIndex(
      { user: 1, state: 1, updatedAt: -1, _id: -1 },
      { name: 'channel_live_stream_participant_user_idx' }
    );
    await db.collection('channellivestreamaccessgrants').createIndex(
      { grantId: 1 },
      { unique: true, name: 'channel_live_stream_grant_id_unique' }
    );
    await db.collection('channellivestreamaccessgrants').createIndex(
      { tokenHash: 1 },
      { unique: true, name: 'channel_live_stream_grant_token_hash_unique' }
    );
    await db.collection('channellivestreamaccessgrants').createIndex(
      { liveStream: 1, participant: 1, issuedAt: -1, _id: -1 },
      { name: 'channel_live_stream_grant_participant_idx' }
    );
    await db.collection('channellivestreamaccessgrants').createIndex(
      { expiresAt: 1, revokedAt: 1, _id: 1 },
      { name: 'channel_live_stream_grant_expiry_idx' }
    );
    await db.collection('channellivestreamproviderevents').createIndex(
      { eventId: 1 },
      { unique: true, name: 'channel_live_stream_provider_event_id_unique' }
    );
    await db.collection('channellivestreamproviderevents').createIndex(
      { liveStream: 1, providerEventAt: 1, _id: 1 },
      { name: 'channel_live_stream_provider_event_timeline_idx' }
    );
    await db.collection('channellivestreamproviderevents').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_live_stream_provider_event_retention_idx' }
    );
    await db.collection('channellivestreamprovidercommands').createIndex(
      { commandId: 1 },
      { unique: true, name: 'channel_live_stream_provider_command_id_unique' }
    );
    await db.collection('channellivestreamprovidercommands').createIndex(
      { dedupeKey: 1 },
      { unique: true, name: 'channel_live_stream_provider_command_dedupe_unique' }
    );
    await db.collection('channellivestreamprovidercommands').createIndex(
      { status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1 },
      { name: 'channel_live_stream_provider_command_due_idx' }
    );
    await db.collection('channellivestreamprovidercommands').createIndex(
      { liveStream: 1, createdAt: 1, _id: 1 },
      { name: 'channel_live_stream_provider_command_timeline_idx' }
    );
    await db.collection('channellivestreamprovidercommands').createIndex(
      {
        providerRoomName: 1,
        providerIdentity: 1,
        targetVersion: -1,
        status: 1,
      },
      { name: 'channel_live_stream_provider_command_target_version_idx' }
    );
    await db.collection('channellivestreamprovidercommands').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'channel_live_stream_provider_command_retention_idx' }
    );
    await db.collection('chatpushdeliveries').createIndex(
      { sourceOutboxEvent: 1, device: 1 },
      { unique: true, name: 'chat_push_delivery_unique' }
    );
    await db.collection('chatoutboxevents').createIndex(
      { audienceType: 1, conversation: 1, syncCursor: 1 },
      {
        name: 'chat_outbox_shared_sync_idx',
        partialFilterExpression: {
          audienceType: 'active_conversation_members',
          syncCursor: { $type: 'number' }
        }
      }
    );
    await db.collection('chatpushdeliveries').createIndex(
      { status: 1, nextAttemptAt: 1, createdAt: 1, _id: 1 },
      { name: 'chat_push_due_queue' }
    );
    await db.collection('chatmessagesearchindexes').createIndex(
      { tokenHashes: 1, messageCreatedAt: -1, message: -1 },
      { name: 'chat_search_token_timeline' }
    );
    await db.collection('chatmessagesearchindexes').createIndex(
      { sender: 1, messageType: 1, messageCreatedAt: -1, message: -1 },
      { name: 'chat_search_facets_timeline' }
    );
    await db.collection('chatmessagesearchindexes').createIndex(
      { botSender: 1, messageType: 1, messageCreatedAt: -1, message: -1 },
      {
        name: 'chat_search_bot_facets_timeline',
        partialFilterExpression: {
          botSender: { $type: 'objectId' },
          senderType: 'bot'
        }
      }
    );
    await db.collection('chatfolders').createIndex(
      { owner: 1, position: 1, _id: 1 },
      { unique: true, name: 'chat_folder_owner_position_unique' }
    );
    await db.collection('scheduledchatmessages').createIndex(
      { status: 1, scheduledAt: 1, nextAttemptAt: 1, _id: 1 },
      { name: 'scheduled_chat_due_queue' }
    );
    await db.collection('notifications').createIndex(
      { recipient: 1, sourceMessage: 1 },
      { unique: true, name: 'notification_message_source_unique', partialFilterExpression: { sourceMessage: { $type: 'objectId' } } }
    );
    await db.collection('chatdrafts').createIndex(
      { owner: 1, updatedAt: -1, _id: -1 },
      { name: 'chat_draft_owner_updated' }
    );
    await db.collection('groups').createIndex({ owner: 1 }, { name: 'group_owner_idx' });
    await db.collection('conversations').createIndex(
      { owner: 1, type: 1, status: 1 },
      { name: 'conversation_owner_type_status_idx' }
    );
    await db.collection('conversationmembers').createIndex(
      { conversation: 1, status: 1, restrictedUntil: 1, mutedUntil: 1, banUntil: 1 },
      { name: 'conversation_member_moderation_expiry_idx' }
    );
    await db.collection('conversationmembers').createIndex(
      { conversation: 1, status: 1, _id: 1 },
      { name: 'conversation_member_realtime_fanout_idx' }
    );
    await db.collection('channels').createIndex(
      { key: 1 },
      { unique: true, name: 'channel_key_unique' }
    );
    await db.collection('channels').createIndex(
      { conversation: 1 },
      { unique: true, name: 'channel_conversation_unique' }
    );
    await db.collection('channels').createIndex(
      { owner: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'channel_owner_status_idx' }
    );
    await db.collection('channeladministrators').createIndex(
      { channel: 1, user: 1 },
      { unique: true, name: 'channel_administrator_unique' }
    );
    await db.collection('channeladministrators').createIndex(
      { channel: 1, status: 1, role: 1, createdAt: 1, _id: 1 },
      { name: 'channel_administrator_list_idx' }
    );
    await db.collection('channeladministrators').createIndex(
      { channel: 1, role: 1, status: 1 },
      {
        unique: true,
        name: 'channel_active_owner_unique',
        partialFilterExpression: { role: 'owner', status: 'active' }
      }
    );
    await db.collection('messages').createIndex(
      { channel: 1, channelPostNumber: 1 },
      {
        unique: true,
        name: 'message_channel_post_number_unique',
        partialFilterExpression: {
          channel: { $type: 'objectId' },
          channelPostNumber: { $type: 'number' }
        }
      }
    );
    await db.collection('conversationadmintemplates').createIndex(
      { conversation: 1, key: 1 },
      { unique: true, name: 'conversation_admin_template_unique' }
    );
    await db.collection('conversationadmintemplates').createIndex(
      { conversation: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'conversation_admin_template_list_idx' }
    );
    await db.collection('conversationinvitelinks').createIndex(
      { tokenHash: 1 },
      { unique: true, name: 'conversation_invite_token_hash_unique' }
    );
    await db.collection('conversationinvitelinks').createIndex(
      { conversation: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'conversation_invite_admin_list_idx' }
    );
    await db.collection('conversationinvitelinks').createIndex(
      { conversation: 1, createdBy: 1, createdAt: -1, _id: -1 },
      { name: 'conversation_invite_creator_list_idx' }
    );
    await db.collection('conversationinvitelinks').createIndex(
      { status: 1, expiresAt: 1, _id: 1 },
      { name: 'conversation_invite_expiry_idx' }
    );
    await db.collection('groupjoinrequests').createIndex(
      { conversation: 1, user: 1 },
      {
        unique: true,
        name: 'group_join_request_pending_unique',
        partialFilterExpression: { status: 'pending' }
      }
    );
    await db.collection('groupjoinrequests').createIndex(
      { conversation: 1, status: 1, requestedAt: 1, _id: 1 },
      { name: 'group_join_request_admin_queue_idx' }
    );
    await db.collection('groupjoinrequests').createIndex(
      { user: 1, status: 1, requestedAt: -1, _id: -1 },
      { name: 'group_join_request_user_list_idx' }
    );
    await db.collection('groupjoinrequests').createIndex(
      { status: 1, requestExpiresAt: 1, _id: 1 },
      { name: 'group_join_request_expiry_idx' }
    );
    await db.collection('conversationpublicidentities').createIndex(
      { username: 1 },
      { unique: true, name: 'conversation_public_username_unique' }
    );
    await db.collection('conversationpublicidentities').createIndex(
      { skeleton: 1 },
      { unique: true, name: 'conversation_public_username_skeleton_unique' }
    );
    await db.collection('conversationpublicidentities').createIndex(
      { conversation: 1, status: 1 },
      {
        unique: true,
        name: 'conversation_public_active_identity_unique',
        partialFilterExpression: { status: 'active' }
      }
    );
    await db.collection('conversationpublicidentities').createIndex(
      { conversation: 1, status: 1, redirectDisabled: 1 },
      {
        name: 'conversation_public_alias_retirement_idx',
        partialFilterExpression: { status: 'redirect' }
      }
    );
    await db.collection('conversationpublicidentities').createIndex(
      { status: 1, expiresAt: 1, _id: 1 },
      { name: 'conversation_public_redirect_expiry_idx' }
    );
    await db.collection('conversations').createIndex(
      { visibility: 1, type: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'conversation_public_discovery_idx' }
    );
    await db.collection('conversations').createIndex(
      { publicUsername: 1 },
      {
        unique: true,
        name: 'conversation_public_username_projection_unique',
        partialFilterExpression: { publicUsername: { $type: 'string' } }
      }
    );
    await db.collection('groups').createIndex(
      { visibility: 1, publicUsername: 1 },
      {
        unique: true,
        name: 'group_public_username_projection_unique',
        partialFilterExpression: { publicUsername: { $type: 'string' } }
      }
    );
    await db.collection('groupadminactions').createIndex(
      { actionId: 1 },
      { unique: true, name: 'group_admin_action_id_unique' }
    );
    await db.collection('groupadminactions').createIndex(
      { conversation: 1, occurredAt: -1, _id: -1 },
      { name: 'group_admin_action_timeline_idx' }
    );
    await db.collection('groupadminactions').createIndex(
      { conversation: 1, targetUser: 1, occurredAt: -1, _id: -1 },
      { name: 'group_admin_action_target_timeline_idx' }
    );
    await db.collection('groupadminactions').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_admin_action_retention_review_idx' }
    );
    await db.collection('groupserviceevents').createIndex(
      { eventId: 1 },
      { unique: true, name: 'group_service_event_id_unique' }
    );
    await db.collection('groupserviceevents').createIndex(
      { sourceAction: 1 },
      { unique: true, name: 'group_service_event_action_unique' }
    );
    await db.collection('groupserviceevents').createIndex(
      { conversation: 1, occurredAt: -1, _id: -1 },
      { name: 'group_service_event_timeline_idx' }
    );
    await db.collection('groupcontentreports').createIndex(
      { reporter: 1, dedupeKey: 1 },
      { unique: true, name: 'group_report_window_dedupe_unique' }
    );
    await db.collection('groupcontentreports').createIndex(
      { conversation: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'group_report_review_queue_idx' }
    );
    await db.collection('groupcontentreports').createIndex(
      { reporter: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'group_report_reporter_timeline_idx' }
    );
    await db.collection('groupcontentreports').createIndex(
      { reporter: 1, legacyGroup: 1, createdAt: -1, _id: -1 },
      { name: 'group_report_own_group_timeline_idx' }
    );
    await db.collection('groupcontentreports').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_report_retention_review_idx' }
    );
    await db.collection('groupmoderatornotes').createIndex(
      { conversation: 1, subjectUser: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'group_moderator_note_subject_timeline_idx' }
    );
    await db.collection('groupmoderatornotes').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_moderator_note_retention_review_idx' }
    );
    await db.collection('conversationgrouppolicies').createIndex(
      { conversation: 1 },
      { unique: true, name: 'conversation_group_policy_unique' }
    );
    await db.collection('conversationgrouppolicies').createIndex(
      { legacyGroup: 1 },
      { unique: true, name: 'conversation_group_policy_legacy_group_unique' }
    );
    await db.collection('groupcontentpolicyrules').createIndex(
      { conversation: 1, kind: 1, valueHash: 1 },
      {
        unique: true,
        name: 'group_content_policy_rule_active_unique',
        partialFilterExpression: { status: 'active' }
      }
    );
    await db.collection('groupcontentpolicyrules').createIndex(
      { conversation: 1, status: 1, kind: 1, createdAt: 1, _id: 1 },
      { name: 'group_content_policy_rule_list_idx' }
    );
    await db.collection('groupmembersendstates').createIndex(
      { conversation: 1, user: 1 },
      { unique: true, name: 'group_member_send_state_unique' }
    );
    await db.collection('groupmembersendstates').createIndex(
      { conversation: 1, updatedAt: -1, _id: -1 },
      { name: 'group_member_send_state_activity_idx' }
    );
    await db.collection('grouppolicyincidents').createIndex(
      { message: 1 },
      { unique: true, name: 'group_policy_incident_message_unique' }
    );
    await db.collection('grouppolicyincidents').createIndex(
      { conversation: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'group_policy_incident_review_queue_idx' }
    );
    await db.collection('grouppolicyincidents').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'group_policy_incident_retention_review_idx' }
    );
    await db.collection('conversationtopics').createIndex(
      { conversation: 1, key: 1 },
      { unique: true, name: 'conversation_topic_key_unique' }
    );
    await db.collection('conversationtopics').createIndex(
      { conversation: 1, createdBy: 1, creationRequestId: 1 },
      { unique: true, name: 'conversation_topic_create_request_unique', partialFilterExpression: { creationRequestId: { $type: 'string' } } }
    );
    await db.collection('conversationtopics').createIndex(
      { conversation: 1, status: 1, lastMessageAt: -1, createdAt: -1, _id: -1 },
      { name: 'conversation_topic_list_idx' }
    );
    await db.collection('conversationtopics').createIndex(
      { conversation: 1, lastMessageAt: -1, createdAt: -1, _id: -1 },
      { name: 'conversation_topic_activity_idx' }
    );
    await db.collection('conversationtopicpins').createIndex(
      { topic: 1, message: 1 },
      { unique: true, name: 'conversation_topic_pin_message_unique' }
    );
    await db.collection('conversationtopicpins').createIndex(
      { topic: 1, createdAt: -1, _id: -1 },
      { name: 'conversation_topic_pin_list_idx' }
    );
    await db.collection('conversationtopicpreferences').createIndex(
      { topic: 1, user: 1 },
      { unique: true, name: 'conversation_topic_preference_unique' }
    );
    await db.collection('conversationtopicpreferences').createIndex(
      { user: 1, updatedAt: -1, _id: -1 },
      { name: 'conversation_topic_preference_user_idx' }
    );
    await db.collection('conversationtopicdrafts').createIndex(
      { topic: 1, owner: 1 },
      { unique: true, name: 'conversation_topic_draft_unique' }
    );
    await db.collection('conversationtopicdrafts').createIndex(
      { owner: 1, updatedAt: -1, _id: -1 },
      { name: 'conversation_topic_draft_owner_idx' }
    );
    await db.collection('readcursors').createIndex(
      { conversation: 1, user: 1, topicKey: 1 },
      { unique: true, name: 'read_cursor_unique' }
    );
    await db.collection('botaccounts').createIndex(
      { botId: 1 },
      { unique: true, name: 'bot_account_id_unique' }
    );
    await db.collection('botaccounts').createIndex(
      { username: 1 },
      { unique: true, name: 'bot_account_username_unique' }
    );
    await db.collection('botaccounts').createIndex(
      { owner: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'bot_account_owner_list_idx' }
    );
    await db.collection('botaccounts').createIndex(
      { status: 1, environment: 1, createdAt: -1, _id: -1 },
      { name: 'bot_account_status_environment_idx' }
    );
    await db.collection('botaccounts').createIndex(
      { environment: 1, reviewStatus: 1, createdAt: 1, _id: 1 },
      { name: 'bot_account_review_queue_idx' }
    );
    await db.collection('botaccounts').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_account_retention_review_idx' }
    );
    await db.collection('botteammembers').createIndex(
      { membershipId: 1 },
      { unique: true, name: 'bot_team_membership_id_unique' }
    );
    await db.collection('botteammembers').createIndex(
      { bot: 1, user: 1 },
      { unique: true, name: 'bot_team_member_unique' }
    );
    await db.collection('botteammembers').createIndex(
      { bot: 1, status: 1, role: 1, createdAt: 1, _id: 1 },
      { name: 'bot_team_member_list_idx' }
    );
    await db.collection('botteammembers').createIndex(
      { bot: 1, role: 1, status: 1 },
      {
        unique: true,
        name: 'bot_team_active_owner_unique',
        partialFilterExpression: { role: 'owner', status: 'active' },
      }
    );
    await db.collection('botteammembers').createIndex(
      { user: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_team_member_user_idx' }
    );
    await db.collection('botteammembers').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_team_member_retention_review_idx' }
    );
    await db.collection('bottokencredentials').createIndex(
      { tokenId: 1 },
      { unique: true, name: 'bot_token_id_unique' }
    );
    await db.collection('bottokencredentials').createIndex(
      { tokenHash: 1 },
      { unique: true, name: 'bot_token_hash_unique' }
    );
    await db.collection('bottokencredentials').createIndex(
      { bot: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'bot_token_list_idx' }
    );
    await db.collection('bottokencredentials').createIndex(
      { status: 1, expiresAt: 1, _id: 1 },
      { name: 'bot_token_expiry_idx' }
    );
    await db.collection('bottokencredentials').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_token_retention_review_idx' }
    );
    await db.collection('botauditevents').createIndex(
      { eventId: 1 },
      { unique: true, name: 'bot_audit_event_id_unique' }
    );
    await db.collection('botauditevents').createIndex(
      { bot: 1, createdAt: -1, _id: -1 },
      { name: 'bot_audit_timeline_idx' }
    );
    await db.collection('botauditevents').createIndex(
      { tokenId: 1, createdAt: -1, _id: -1 },
      {
        name: 'bot_audit_token_trace_idx',
        partialFilterExpression: { tokenId: { $type: 'string' } },
      }
    );
    await db.collection('botauditevents').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_audit_retention_review_idx' }
    );
    await db.collection('botwebhookendpoints').createIndex(
      { webhookId: 1 },
      { unique: true, name: 'bot_webhook_id_unique' }
    );
    await db.collection('botwebhookendpoints').createIndex(
      { bot: 1 },
      { unique: true, name: 'bot_webhook_bot_unique' }
    );
    await db.collection('botwebhookendpoints').createIndex(
      { status: 1, nextDeliveryAt: 1, leaseUntil: 1, _id: 1 },
      { name: 'bot_webhook_delivery_claim_idx' }
    );
    await db.collection('botwebhookendpoints').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_webhook_retention_review_idx' }
    );
    await db.collection('botupdatesequencecounters').createIndex(
      { bot: 1 },
      { unique: true, name: 'bot_update_sequence_counter_unique' }
    );
    await db.collection('botupdates').createIndex(
      { updateId: 1 },
      { unique: true, name: 'bot_update_id_unique' }
    );
    await db.collection('botupdates').createIndex(
      { bot: 1, sequence: 1 },
      { unique: true, name: 'bot_update_sequence_unique' }
    );
    await db.collection('botupdates').createIndex(
      { bot: 1, sourceEventId: 1 },
      { unique: true, name: 'bot_update_source_event_unique' }
    );
    await db.collection('botupdates').createIndex(
      { sourceConversation: 1, bot: 1, sequence: 1, _id: 1 },
      {
        name: 'bot_update_source_conversation_idx',
        partialFilterExpression: {
          sourceConversation: { $type: 'objectId' }
        }
      }
    );
    await db.collection('botupdates').createIndex(
      { bot: 1, status: 1, sequence: 1, _id: 1 },
      { name: 'bot_update_delivery_order_idx' }
    );
    await db.collection('botupdates').createIndex(
      { status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1 },
      { name: 'bot_update_retry_idx' }
    );
    await db.collection('botupdates').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_update_retention_review_idx' }
    );
    await db.collection('botwebhookdeliverylogs').createIndex(
      { attemptId: 1 },
      { unique: true, name: 'bot_webhook_attempt_id_unique' }
    );
    await db.collection('botwebhookdeliverylogs').createIndex(
      { bot: 1, createdAt: -1, _id: -1 },
      { name: 'bot_webhook_log_bot_timeline_idx' }
    );
    await db.collection('botwebhookdeliverylogs').createIndex(
      { update: 1, attemptNumber: 1 },
      { unique: true, name: 'bot_webhook_log_update_attempt_unique' }
    );
    await db.collection('botwebhookdeliverylogs').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_webhook_log_retention_review_idx' }
    );
    await db.collection('botinstallations').createIndex(
      { installationId: 1 },
      { unique: true, name: 'bot_installation_id_unique' }
    );
    await db.collection('botinstallations').createIndex(
      { bot: 1, conversation: 1 },
      { unique: true, name: 'bot_installation_conversation_unique' }
    );
    await db.collection('botinstallations').createIndex(
      { conversation: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'bot_installation_conversation_list_idx' }
    );
    await db.collection('botinstallations').createIndex(
      { bot: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_installation_bot_list_idx' }
    );
    await db.collection('botinstallations').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_installation_retention_review_idx' }
    );
    await db.collection('botcommandsets').createIndex(
      { commandSetId: 1 },
      { unique: true, name: 'bot_command_set_id_unique' }
    );
    await db.collection('botcommandsets').createIndex(
      { bot: 1, scopeKey: 1 },
      { unique: true, name: 'bot_command_set_scope_unique' }
    );
    await db.collection('botcommandsets').createIndex(
      { bot: 1, scopeType: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_command_set_list_idx' }
    );
    await db.collection('botcommandsets').createIndex(
      { conversation: 1, scopeType: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_command_set_conversation_idx' }
    );
    await db.collection('botcommandsets').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_command_set_retention_review_idx' }
    );
    await db.collection('botdirectchats').createIndex(
      { chatId: 1 },
      { unique: true, name: 'bot_direct_chat_id_unique' }
    );
    await db.collection('botdirectchats').createIndex(
      { bot: 1, user: 1 },
      { unique: true, name: 'bot_direct_chat_bot_user_unique' }
    );
    await db.collection('botdirectchats').createIndex(
      { conversation: 1 },
      { unique: true, name: 'bot_direct_chat_conversation_unique' }
    );
    await db.collection('botdirectchats').createIndex(
      { user: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_direct_chat_user_list_idx' }
    );
    await db.collection('botdirectchats').createIndex(
      { bot: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_direct_chat_bot_list_idx' }
    );
    await db.collection('botdirectchats').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_direct_chat_retention_review_idx' }
    );
    await db.collection('botcallbackqueries').createIndex(
      { callbackQueryId: 1 },
      { unique: true, name: 'bot_callback_query_id_unique' }
    );
    await db.collection('botcallbackqueries').createIndex(
      { actorUser: 1, message: 1, clientInteractionHash: 1 },
      { unique: true, name: 'bot_callback_query_interaction_unique' }
    );
    await db.collection('botcallbackqueries').createIndex(
      { bot: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'bot_callback_query_bot_status_idx' }
    );
    await db.collection('botcallbackqueries').createIndex(
      { conversation: 1, createdAt: -1, _id: -1 },
      { name: 'bot_callback_query_conversation_idx' }
    );
    await db.collection('botcallbackqueries').createIndex(
      { expiresAt: 1, status: 1, _id: 1 },
      { name: 'bot_callback_query_expiry_idx' }
    );
    await db.collection('botcallbackqueries').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_callback_query_retention_review_idx' }
    );
    await db.collection('botinlinequeries').createIndex(
      { inlineQueryId: 1 },
      { unique: true, name: 'bot_inline_query_id_unique' }
    );
    await db.collection('botinlinequeries').createIndex(
      { bot: 1, actorUser: 1, clientInteractionHash: 1 },
      { unique: true, name: 'bot_inline_query_interaction_unique' }
    );
    await db.collection('botinlinequeries').createIndex(
      { actorUser: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'bot_inline_query_user_status_idx' }
    );
    await db.collection('botinlinequeries').createIndex(
      { bot: 1, status: 1, createdAt: 1, _id: 1 },
      { name: 'bot_inline_query_bot_status_idx' }
    );
    await db.collection('botinlinequeries').createIndex(
      { contextConversation: 1, createdAt: -1, _id: -1 },
      { name: 'bot_inline_query_conversation_idx' }
    );
    await db.collection('botinlinequeries').createIndex(
      { expiresAt: 1, status: 1, _id: 1 },
      { name: 'bot_inline_query_expiry_idx' }
    );
    await db.collection('botinlinequeries').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_inline_query_retention_review_idx' }
    );
    await db.collection('botapiidempotencyrecords').createIndex(
      { recordId: 1 },
      { unique: true, name: 'bot_api_idempotency_record_id_unique' }
    );
    await db.collection('botapiidempotencyrecords').createIndex(
      { bot: 1, method: 1, idempotencyKeyHash: 1 },
      { unique: true, name: 'bot_api_idempotency_key_unique' }
    );
    await db.collection('botapiidempotencyrecords').createIndex(
      { resource: 1, resourceType: 1 },
      { unique: true, name: 'bot_api_idempotency_resource_unique' }
    );
    await db.collection('botapiidempotencyrecords').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_api_idempotency_retention_review_idx' }
    );
    await db.collection('chatmediaassets').createIndex(
      { botOwner: 1, status: 1, createdAt: -1, _id: -1 },
      {
        name: 'chat_media_bot_owner_status',
        partialFilterExpression: { botOwner: { $type: 'objectId' } },
      }
    );
    await db.collection('botmediagroups').createIndex(
      { actionId: 1 },
      { unique: true, name: 'bot_media_group_action_id_unique' }
    );
    await db.collection('botmediagroups').createIndex(
      { bot: 1, idempotencyKeyHash: 1 },
      { unique: true, name: 'bot_media_group_idempotency_unique' }
    );
    await db.collection('botmediagroups').createIndex(
      { conversation: 1, createdAt: -1, _id: -1 },
      { name: 'bot_media_group_conversation_idx' }
    );
    await db.collection('botmediagroups').createIndex(
      { bot: 1, createdAt: -1, _id: -1 },
      { name: 'bot_media_group_bot_idx' }
    );
    await db.collection('botmediagroups').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_media_group_retention_review_idx' }
    );
    await db.collection('botmessagedrafts').createIndex(
      { draftId: 1 },
      { unique: true, name: 'bot_message_draft_id_unique' }
    );
    await db.collection('botmessagedrafts').createIndex(
      { bot: 1, conversation: 1, developerKeyHash: 1 },
      { unique: true, name: 'bot_message_draft_developer_key_unique' }
    );
    await db.collection('botmessagedrafts').createIndex(
      { audienceUser: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_message_draft_user_status_idx' }
    );
    await db.collection('botmessagedrafts').createIndex(
      { conversation: 1, status: 1, updatedAt: -1, _id: -1 },
      { name: 'bot_message_draft_conversation_idx' }
    );
    await db.collection('botmessagedrafts').createIndex(
      { status: 1, expiresAt: 1, _id: 1 },
      { name: 'bot_message_draft_expiry_idx' }
    );
    await db.collection('botmessagedrafts').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_message_draft_retention_review_idx' }
    );
    await db.collection('botdraftmutations').createIndex(
      { mutationId: 1 },
      { unique: true, name: 'bot_draft_mutation_id_unique' }
    );
    await db.collection('botdraftmutations').createIndex(
      { bot: 1, idempotencyKeyHash: 1 },
      { unique: true, name: 'bot_draft_mutation_idempotency_unique' }
    );
    await db.collection('botdraftmutations').createIndex(
      { draft: 1, resultVersion: 1 },
      { unique: true, name: 'bot_draft_mutation_version_unique' }
    );
    await db.collection('botdraftmutations').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_draft_mutation_retention_review_idx' }
    );
    await db.collection('botsandboxgrants').createIndex(
      { grantId: 1 },
      { unique: true, name: 'bot_sandbox_grant_id_unique' }
    );
    await db.collection('botsandboxgrants').createIndex(
      { bot: 1, targetUser: 1 },
      {
        unique: true,
        name: 'bot_sandbox_user_grant_unique',
        partialFilterExpression: { targetUser: { $type: 'objectId' } },
      }
    );
    await db.collection('botsandboxgrants').createIndex(
      { bot: 1, targetConversation: 1 },
      {
        unique: true,
        name: 'bot_sandbox_conversation_grant_unique',
        partialFilterExpression: {
          targetConversation: { $type: 'objectId' },
        },
      }
    );
    await db.collection('botsandboxgrants').createIndex(
      { bot: 1, status: 1, expiresAt: 1, createdAt: -1, _id: -1 },
      { name: 'bot_sandbox_grant_bot_list_idx' }
    );
    await db.collection('botsandboxgrants').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_sandbox_grant_retention_review_idx' }
    );
    await db.collection('botreports').createIndex(
      { reportId: 1 },
      { unique: true, name: 'bot_report_id_unique' }
    );
    await db.collection('botreports').createIndex(
      { reporter: 1, dedupeKey: 1 },
      { unique: true, name: 'bot_report_window_dedupe_unique' }
    );
    await db.collection('botreports').createIndex(
      { status: 1, createdAt: 1, _id: 1 },
      { name: 'bot_report_review_queue_idx' }
    );
    await db.collection('botreports').createIndex(
      { bot: 1, status: 1, createdAt: -1, _id: -1 },
      { name: 'bot_report_bot_timeline_idx' }
    );
    await db.collection('botreports').createIndex(
      { retentionReviewAt: 1, _id: 1 },
      { name: 'bot_report_retention_review_idx' }
    );
    console.log('Chat timeline and normalized mutation indexes created');

    // Marketplace indexes
    await db.collection('products').createIndex({ sellerId: 1 });
    await db.collection('products').createIndex({ sellerId: 1, status: 1, type: 1, _id: 1 });
    await db.collection('products').createIndex({ sellerId: 1, status: 1, 'stats.sales': -1, createdAt: -1 });
    await db.collection('products').createIndex({ status: 1, type: 1 });
    console.log('Product indexes created');
    await db.collection('pricechangerequests').createIndex(
      { productId: 1, sellerId: 1, status: 1, currency: 1, appliedAt: -1, _id: -1 }
    );

    // Payment order and idempotency indexes
    await db.collection('orders').createIndex({ buyerId: 1, status: 1, createdAt: -1 });
    await db.collection('orders').createIndex({ 'items.sellerId': 1, createdAt: -1, _id: -1 });
    await db.collection('orders').createIndex({ 'items.sellerId': 1, status: 1, createdAt: -1, _id: -1 });
    await db.collection('orders').createIndex({ 'items.productId': 1, createdAt: -1 });
    await db.collection('orders').createIndex({ status: 1, 'payment.reservationExpiresAt': 1, 'payment.expiryCheckStartedAt': 1, _id: 1 });
    await db.collection('orders').createIndex(
      { buyerId: 1, checkoutKeyHash: 1 },
      {
        unique: true,
        partialFilterExpression: { checkoutKeyHash: { $type: 'string' } },
      }
    );
    await db.collection('idempotencykeys').createIndex({ key: 1 }, { unique: true });
    await db.collection('idempotencykeys').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    console.log('Payment order and idempotency indexes created');

    // Seller earnings and payout indexes
    await db.collection('sellerearnings').createIndex({ sellerId: 1, status: 1 });
    await db.collection('sellerearnings').createIndex({ sellerId: 1, status: 1, createdAt: -1, _id: 1 });
    await db.collection('sellerearnings').createIndex({ orderId: 1, sellerId: 1 }, { unique: true });
    await db.collection('sellerearnings').createIndex({ status: 1, holdUntil: 1, _id: 1 });
    await db.collection('sellerearnings').createIndex({ payoutId: 1, status: 1 });
    await db.collection('payouts').createIndex({ sellerId: 1, status: 1 });
    await db.collection('payouts').createIndex({ status: 1, createdAt: -1 });
    console.log('Seller earning and payout indexes created');

    // Support request indexes
    await db.collection('orderreturns').createIndex({ sellerId: 1, _id: -1 });
    await db.collection('supportrequests').createIndex({ referenceNumber: 1 }, { unique: true });
    await db.collection('supportrequests').createIndex({ userId: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ status: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ type: 1, status: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ type: 1, status: 1, priority: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ priority: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ status: 1, priority: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ status: 1, assignedTo: 1, createdAt: -1 });
    await db.collection('supportrequests').createIndex({ createdAt: -1 });
    await db.collection('supportrequests').createIndex({ email: 1, createdAt: -1 });
    console.log('Support request indexes created');

    console.log('\nAll indexes created successfully');
    process.exit(0);
  } catch (error) {
    console.error('Error creating indexes:', error);
    process.exit(1);
  }
};

createIndexes();
