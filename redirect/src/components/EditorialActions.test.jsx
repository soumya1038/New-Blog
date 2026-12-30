// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../services/api';
import WritingScan, { applyCorrections } from './WritingScan';
import BlogFeedback from './BlogFeedback';
import PostVideos from './PostVideos';
import { notificationTarget } from '../utils/notificationTarget';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
let root;
const find = selector => document.querySelector(selector);
const click = text => act(async () => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text)).click());
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="app"></div>';
  root = createRoot(find('#app'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.resetAllMocks();
});
const edit = { start:0, end:3, original:'Teh', replacement:'The', kind:'spelling', why:'Typo' };

it('scans only current prose, requires opt-in edits and keeps Markdown unchanged', async () => {
  const onChange = vi.fn();
  const content = 'Teh **blue** sky.';
  api.post.mockResolvedValue({ data: { style:'uncertain', explanation:'Short excerpt', suggestions:[edit], tokens:33 } });
  await act(async () => root.render(<WritingScan content={content} onChange={onChange} />));
  await click('Scan');
  expect(api.post).not.toHaveBeenCalled();
  await click('Start scan');
  expect(api.post).toHaveBeenCalledWith('/ai/scan', {content}, expect.anything());
  expect(onChange).not.toHaveBeenCalled();
  expect(find('dialog').textContent).toContain('33 tokens');
  expect(find('.sd-home-btn-primary').disabled).toBe(true);
  await act(async () => find('input').click());
  await click('Apply selected');
  expect(onChange).toHaveBeenCalledWith('The **blue** sky.');
  expect(applyCorrections('Tea time',[edit])).toBe('Tea time');
});

it('leaves the editor intact when the provider fails', async () => {
  const onChange = vi.fn();
  api.post.mockRejectedValue(new Error('offline'));
  await act(async () => root.render(<WritingScan content="A draft" onChange={onChange} />));
  await click('Scan');
  await click('Start scan');
  expect(find('[role="alert"]').textContent).toContain('unchanged');
  expect(onChange).not.toHaveBeenCalled();
});

it('opens a safe player on request, with visible external links and no untrusted embeds', async () => {
  await act(async () => root.render(<PostVideos title="Title" urls={['https://youtu.be/123456789ab','javascript:bad','https://example.org/movies/123']} />));
  expect(document.querySelectorAll('a')).toHaveLength(2);
  expect(find('iframe')).toBeNull();
  await click('Watch video');
  expect(find('iframe').src).toBe('https://www.youtube.com/embed/123456789ab');
});

it('uses an authenticated preference with a temporary default and working undo', async () => {
  const changed = vi.fn();
  const blog = { _id:'post1', title:'One', author:{username:'Writer'} };
  const item = { _id:'hidden1', label:'Writer', expiresAt:'2030-01-01' };
  api.get.mockResolvedValue({ data:{ reasons:['Other'],hidden:[] } });
  api.put.mockResolvedValue({ data:{ hidden:[item], saved:item } });
  api.delete.mockResolvedValue({});
  await act(async () => root.render(<BlogFeedback mode="author" blog={blog} onChanged={changed} />));
  const reason = document.querySelectorAll('select')[2];
  await act(async () => { reason.value = 'Other'; reason.dispatchEvent(new Event('change',{bubbles:true})); });
  await click('Save preference');
  expect(api.put).toHaveBeenCalledWith('/blogs/post1/preferences',{ scope:'author', duration:'24h', reason:'Other', detail:'' });
  await click('Undo');
  expect(api.delete).toHaveBeenCalledWith('/blogs/preferences/hidden1');
  expect(changed).toHaveBeenCalledTimes(2);
});

it('handles content targets and rejects arbitrary navigation', () => {
  expect(notificationTarget({article:{_id:'a-1'}}).path).toBe('/article/a-1');
  expect(notificationTarget({short:'s-2'}).path).toBe('/shorts/s-2');
  expect(notificationTarget({blog:'b-3'}).path).toBe('/blog/b-3');
  expect(notificationTarget({type:'moderation',moderationPath:'//untrusted.test'})).toBeNull();
  expect(notificationTarget({type:'message',sender:null})).toBeNull();
});
