import React, { useState } from 'react';
import { getSafeVideoRenderInfo, SAFE_EMBED_IFRAME_ALLOW, SAFE_EMBED_IFRAME_SANDBOX,
  SAFE_EMBED_REFERRER_POLICY } from '../utils/safeMediaUrls';

export default function PostVideos({ urls, title }) {
  const [active, setActive] = useState('');
  const videos = [...new Set(Array.isArray(urls) ? urls : [])].slice(0, 5).flatMap(url => {
    if (typeof url !== 'string') return [];
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return [];
      return [{ href: parsed.href, host: parsed.hostname, player: getSafeVideoRenderInfo(parsed.href) }];
    } catch { return []; }
  });
  if (!videos.length) return null;
  return <section aria-label="Videos" className="my-4 text-sm">
    <h2 className="font-semibold">Videos</h2>
    {videos.map(({ href, host, player }, index) => (
      <div key={href} className="my-2">
        {player && <button type="button" aria-expanded={active === href}
          className="py-2 mr-3 font-semibold underline underline-offset-4"
          onClick={() => setActive(active === href ? '' : href)}>
          {active === href ? 'Close' : 'Watch'} video {index + 1}
        </button>}
        <a href={href} className="underline underline-offset-4 break-all" target="_blank" rel="noopener noreferrer nofollow ugc">
          Open on {host} ↗
        </a>
        {active === href && player && (player.type === 'embed'
          ? <iframe title={title + ' video ' + (index + 1)} className="block w-full aspect-video mt-2 rounded-xl"
              src={player.src} referrerPolicy={SAFE_EMBED_REFERRER_POLICY} sandbox={SAFE_EMBED_IFRAME_SANDBOX}
              allow={SAFE_EMBED_IFRAME_ALLOW} allowFullScreen />
          : <video controls playsInline preload="metadata" src={player.src} className="block w-full mt-2 rounded-xl" />)}
      </div>
    ))}
  </section>;
}
