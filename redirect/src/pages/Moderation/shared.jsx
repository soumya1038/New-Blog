import React, { useEffect, useState } from 'react';
import api from '../../services/api';
import SensitiveActionAuthModal from '../../components/SensitiveActionAuthModal';
import TwoFactorVerificationModal from '../../components/TwoFactorVerificationModal';
import {
  buildSensitiveActionHeaders,
  getSensitiveActionRequirement,
  getTwoFactorRequirement,
  requestAuthenticatedTwoFactorChallenge,
  verifyAuthenticatedTwoFactorChallenge,
} from '../../utils/twoFactorFlow';
import './workspace.css';
export const time = (value) =>
  value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
export const labels = {
  pending: 'Submitted',
  in_review: 'Under review',
  escalated: 'Senior review',
  hold: 'Compliance hold',
  awaiting_seller: 'Information requested',
  approve: 'Approved',
  reject: 'Rejected',
  changes: 'Changes requested',
  resolved: 'Resolved',
};
export const status = (f) => f.revoked ? 'Approval revoked' : labels[f.outcome || f.status];
export const root = '/moderation';
export function useResource(path) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState({});
  const reload = () => setVersion((n) => n + 1);
  useEffect(() => {
    const controller = new AbortController();
    api
      .get(root + path, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setState({ data, path, version });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({ error: error.response?.data?.message || 'Unable to load this view.', path, version });
      });
    return () => controller.abort();
  }, [path, version]);
  const active = state.path === path && state.version === version;
  return {
    data: active && state.data,
    reload,
    placeholder:
      active && state.error ? (
        <div role="alert">
          {state.error} <button onClick={reload}>Retry</button>
        </div>
      ) : (
        <p role="status">Loading…</p>
      ),
  };
}
export function useAction(reload) {
  const [prompt, setPrompt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = async (path, data, method = 'post', tokens = {}) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.request({ url: root + path, data, method, headers: buildSensitiveActionHeaders(tokens) });
      setNotice('Saved.');
      reload();
    } catch (e) {
      const password = getSensitiveActionRequirement(e);
      const second = getTwoFactorRequirement(e);
      if (password || second) {
        const retry = (extra) => run(path, data, method, { ...tokens, ...extra });
        const askSecond = (requirement, auth = {}) =>
          setPrompt({
            second: true,
            ...requirement,
            done: (twoFactorToken) => retry({ ...auth, twoFactorToken }),
          });
        if (password)
          setPrompt({
            ...password,
            done: (result) => {
              const auth = { sensitiveActionToken: result.sensitiveActionToken };
              if (result.requiresTwoFactor) askSecond({ ...password, ...result }, auth);
              else retry(auth);
            },
          });
        else askSecond(second);
      } else setError(e.response?.data?.message || 'Could not confirm this action. Refresh before retrying.');
    } finally {
      setBusy(false);
    }
  };
  const props = {
    open: !!prompt,
    action: prompt?.action,
    actionLabel: prompt?.actionLabel,
    onClose: () => setPrompt(null),
    onVerified: (value) => {
      setPrompt(null);
      return prompt.done(value);
    },
  };
  const feedback = (
    <>
      {error && (
        <p role="alert" className="notice">
          {error} <button onClick={reload}>Reload</button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {prompt &&
        (prompt.second ? (
          <TwoFactorVerificationModal
            {...props}
            twoFactor={prompt.twoFactor}
            requestChallenge={requestAuthenticatedTwoFactorChallenge}
            verifyChallenge={verifyAuthenticatedTwoFactorChallenge}
          />
        ) : (
          <SensitiveActionAuthModal
            {...props}
            title="Confirm review action"
            description="Verify your account to apply this change."
            onForgotPassword={() => window.location.assign('/profile?forgotPassword=1')}
          />
        ))}
    </>
  );
  return { run, busy: busy || !!prompt, feedback };
}
