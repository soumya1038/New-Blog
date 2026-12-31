import React, { useEffect, useState } from 'react';
import api from '../services/api';

const BackInStockAlert = ({ productId, variantId, signedIn, onSignIn }) => {
  const [subscribed, setSubscribed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(signedIn);
  const [error, setError] = useState('');
  const url = `/marketplace/${productId}/stock-alert`;

  useEffect(() => {
    if (!signedIn) return undefined;
    setBusy(true);
    setError('');
    const request = new AbortController();
    api.get(url, { params: { variantId }, signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setSubscribed(data.subscribed);
      })
      .catch(() => {
        if (!request.signal.aborted) setError('Could not check your alert status. Try again.');
      })
      .finally(() => {
        if (!request.signal.aborted) setBusy(false);
      });
    return () => request.abort();
  }, [signedIn, url, variantId, retry]);

  const toggle = async () => {
    if (!signedIn) return onSignIn();
    if (busy) return;
    if (error) return setRetry(n => n + 1);
    setBusy(true);
    setError('');
    try {
      const { data } = subscribed
        ? await api.delete(url, { params: { variantId } })
        : await api.put(url, { variantId });
      setSubscribed(data.subscribed);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not update the stock alert. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id="stock-alert" className="scroll-mt-28 space-y-2">
      <button type="button" onClick={toggle} disabled={busy}
        className={`${subscribed ? 'pdp-cart-action border' : 'pdp-buy-action'} w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-60`}>
        {busy ? 'Please wait…' : error ? 'Check alert again' : subscribed ? 'Cancel stock alert' : 'Notify me'}
      </button>
      <p className="text-xs text-[var(--text-secondary)]" role="status">
        {subscribed ? 'Alert set for this selection. Check your Lekhon notifications when it is back in stock.' : 'Get a Lekhon notification when this selection is back in stock.'}
      </p>
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
};

export default BackInStockAlert;
