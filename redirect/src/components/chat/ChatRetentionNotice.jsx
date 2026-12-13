import React from 'react';
import { FiAlertCircle, FiX } from 'react-icons/fi';

const ChatRetentionNotice = ({ t, onDismiss, onReviewPolicy }) => (
  <div className="bg-yellow-500/10 border-b border-yellow-500/30 px-4 py-3 flex items-start justify-between gap-3">
    <div className="flex items-start gap-2 text-yellow-700 dark:text-yellow-300">
      <FiAlertCircle className="text-lg flex-shrink-0 mt-0.5" />
      <div className="text-sm">
        <p>
          <strong>{t('Important')}:</strong>{' '}
          {t('Migrated cloud chats keep their history unless you use an available deletion or auto-delete control. Legacy chats may still use the documented 30-day fallback while migration is verified.')}
        </p>
        <button
          onClick={onReviewPolicy}
          className="mt-1 underline underline-offset-2 font-medium hover:text-yellow-900 dark:hover:text-yellow-100"
        >
          {t('Review messaging and cloud history')}
        </button>
      </div>
    </div>
    <button
      onClick={onDismiss}
      className="text-yellow-600 dark:text-yellow-400 hover:text-yellow-800 dark:hover:text-yellow-200 flex-shrink-0"
      title={t('Dismiss')}
      aria-label={t('Dismiss retention notice')}
    >
      <FiX className="text-lg" />
    </button>
  </div>
);

export default ChatRetentionNotice;
