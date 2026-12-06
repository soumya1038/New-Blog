import { afterEach, expect, test, vi } from 'vitest';
import * as Sentry from '@sentry/react';
import { initSentry } from './sentry';

vi.mock('@sentry/react', () => ({ init: vi.fn() }));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('drops topic paths from error reporting without removing unrelated events', () => {
  vi.stubEnv('REACT_APP_SENTRY_DSN', 'synthetic-fixture');
  const topic = '/groups/aaaaaaaaaaaaaaaaaaaaaaaa/topics/topic?message=12';
  const history = 'https://example.test/api' + topic;
  const outside = { category: 'navigation', data: { from: '/home', to: '/chat' } };
  expect(initSentry()).toBe(true);
  const { beforeBreadcrumb, beforeSend, beforeSendTransaction } = Sentry.init.mock.calls[0][0];
  expect(beforeBreadcrumb({ ...outside, data: { from: topic, to: '/chat' } })).toBeNull();
  expect(beforeBreadcrumb({ category: 'xhr', data: { url: history } })).toBeNull();
  expect(beforeBreadcrumb(outside)).toBe(outside);
  expect(beforeSend({ request: { url: history } })).toBeNull();
  expect(beforeSendTransaction({ transaction: topic })).toBeNull();
  vi.stubGlobal('location', { pathname: topic });
  expect(beforeSend({ message: 'Sample error' })).toBeNull();
  vi.stubGlobal('location', { pathname: '/chat' });
  const unrelated = { message: 'Sample error' };
  expect(beforeSend(unrelated)).toBe(unrelated);
});
