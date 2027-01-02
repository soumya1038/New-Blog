import { useCallback, useEffect, useState } from 'react';
import api from '../services/api';
import { getSafeImageUrl } from '../utils/safeMediaUrls';

const TIMEOUT_MS = 5000;
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const EMPTY = Object.freeze([]);
const IDLE = Object.freeze({ fetchKey: null, status: 'idle', product: null, options: EMPTY, selectedId: null, manual: null });
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasCtrl = (s) => [...s].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
const isExact = (v) => typeof v === 'string' && v.length > 0 && v === v.trim() && !hasCtrl(v);
const isObjectId = (v) => typeof v === 'string' && OBJECT_ID_RE.test(v);
const isSafeSlug = (v) => isExact(v) && v !== '.' && v !== '..' && !/[\s/?#\\]/.test(v);

function toPaise(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  const rounded = Math.round(v * 100);
  return Number.isSafeInteger(rounded) && Math.abs(v * 100 - rounded) <= 1e-4 ? rounded || 0 : null;
}

function sanitizeImages(rawImages) {
  if (!Array.isArray(rawImages)) return null;
  const seen = new Set();
  const safe = [];
  for (const entry of rawImages) {
    if (typeof entry !== 'string') return null;
    const trimmed = entry.trim();
    if (!trimmed || hasCtrl(trimmed)) continue;
    const url = getSafeImageUrl(trimmed);
    if (typeof url === 'string' && url.trim() && !hasCtrl(url) && !seen.has(url)) { seen.add(url); safe.push(url); }
  }
  return safe;
}

function parseResponse(res, id, slug, type) {
  const raw = isObj(res) && isObj(res.data) && res.data.success === true ? res.data.product : null;
  if (!isObj(raw) || raw._id !== id || raw.slug !== slug || raw.type !== type || raw.currency !== 'INR') return null;
  const baseTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
  const minQty = raw.minimumOrderQuantity;
  if (!baseTitle || !Number.isSafeInteger(minQty) || minQty < 1 || !Array.isArray(raw.options) || !raw.options.length) return null;
  const seen = new Set();
  const options = [];
  for (const opt of raw.options) {
    if (!isObj(opt) || typeof opt.variantId !== 'string') return null;
    if ((opt.variantId === '' ? raw.options.length > 1 : !isExact(opt.variantId)) || seen.has(opt.variantId)) return null;
    seen.add(opt.variantId);
    const title = typeof opt.title === 'string' ? opt.title.trim() : null;
    const pricePaise = toPaise(opt.price);
    const comparePaise = opt.compareAtPrice === null ? null : toPaise(opt.compareAtPrice);
    const images = sanitizeImages(opt.images);
    if (title === null || (opt.variantId !== '' && !title) || pricePaise === null || images === null) return null;
    if (opt.compareAtPrice !== null && (comparePaise === null || comparePaise <= pricePaise)) return null;
    if (typeof opt.available !== 'boolean' || !Number.isInteger(opt.maximumQuantity) || opt.maximumQuantity < 0 || opt.maximumQuantity > 99) return null;
    if (opt.available && opt.maximumQuantity < minQty) return null;
    options.push({
      variantId: opt.variantId, title: title || baseTitle, price: pricePaise / 100,
      compareAtPrice: comparePaise === null ? null : comparePaise / 100,
      images, available: opt.available, maximumQuantity: opt.maximumQuantity,
    });
  }
  return { product: { _id: raw._id, slug: raw.slug, title: baseTitle, currency: 'INR', type: raw.type, minimumOrderQuantity: minQty }, options };
}

function resolveSelectedId(options, requestedVariantId, hasInvalidVariant, manual) {
  if (manual) return manual.variantId !== null && options.some((o) => o.variantId === manual.variantId) ? manual.variantId : null;
  if (hasInvalidVariant) return null;
  const target = requestedVariantId ?? '';
  return options.some((o) => o.variantId === target) ? target : null;
}

export default function useMarketplacePreview(source) {
  const kind = source === null || source === undefined ? 'empty' : !isObj(source) ? 'invalid' : 'check';
  const id = kind === 'check' ? source._id : null;
  const slug = kind === 'check' ? source.slug : null;
  const type = kind === 'check' ? source.type : null;
  const rawVariant = kind === 'check' ? ((source.dealVariantId ?? '') !== '' ? source.dealVariantId : source.selectedVariantId) : undefined;
  const hasVariant = rawVariant !== undefined && rawVariant !== null && rawVariant !== '';
  const requestedVariantId = hasVariant && isExact(rawVariant) ? rawVariant : null;
  const hasInvalidVariant = hasVariant && !isExact(rawVariant);
  const validSource = kind === 'check' && isObjectId(id) && isSafeSlug(slug) && isExact(type);
  const sourceKey = validSource ? JSON.stringify([id, slug, type, requestedVariantId, hasInvalidVariant]) : null;
  const sourcePricePaise = validSource ? toPaise(source.price) : null;
  const [retryNonce, setRetryNonce] = useState(0);
  const [state, setState] = useState(IDLE);
  const fetchKey = sourceKey !== null ? `${sourceKey}::${retryNonce}` : null;

  useEffect(() => {
    if (!validSource || !sourceKey) { setState((prev) => (prev.fetchKey === null ? prev : IDLE)); return undefined; }
    const key = `${sourceKey}::${retryNonce}`;
    const controller = new AbortController();
    const keepManual = (prev) => (prev.manual?.sourceKey === sourceKey ? prev.manual : null);
    const settleError = (status) => {
      if (!controller.signal.aborted) setState((prev) => ({ fetchKey: key, status, product: null, options: EMPTY, selectedId: null, manual: keepManual(prev) }));
    };
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      let request;
      try { request = api.get('/marketplace/catalogue/preview/' + encodeURIComponent(id), { signal: controller.signal, timeout: TIMEOUT_MS }); }
      catch (err) { request = Promise.reject(err); }
      if (!request || typeof request.then !== 'function') return settleError('error');
      request.then(
        (res) => {
          if (controller.signal.aborted) return;
          if (typeof res?.status === 'number' && (res.status < 200 || res.status >= 300)) return settleError(res.status === 404 ? 'missing' : 'error');
          const parsed = parseResponse(res, id, slug, type);
          if (!parsed) return settleError('error');
          setState((prev) => {
            const manual = keepManual(prev);
            return { fetchKey: key, status: 'ready', ...parsed, selectedId: resolveSelectedId(parsed.options, requestedVariantId, hasInvalidVariant, manual), manual };
          });
        },
        (err) => settleError((err?.response?.status ?? err?.status) === 404 ? 'missing' : 'error')
      );
    });
    return () => controller.abort();
  }, [validSource, sourceKey, id, slug, type, requestedVariantId, hasInvalidVariant, retryNonce]);

  const select = useCallback((variantId) => {
    if (!fetchKey) return;
    setState((prev) => {
      if (prev.fetchKey !== fetchKey || prev.status !== 'ready') return prev;
      const nextId = typeof variantId === 'string' && prev.options.some((o) => o.variantId === variantId) ? variantId : null;
      if (prev.selectedId === nextId && prev.manual?.sourceKey === sourceKey && prev.manual.variantId === nextId) return prev;
      return { ...prev, selectedId: nextId, manual: { sourceKey, variantId: nextId } };
    });
  }, [fetchKey, sourceKey]);
  const retry = useCallback(() => { if (validSource) setRetryNonce((n) => n + 1); }, [validSource]);
  const current = validSource && state.fetchKey === fetchKey ? state : null;
  const status = kind === 'empty' ? 'idle' : !validSource ? 'error' : current ? current.status : 'loading';
  const selected = current?.status === 'ready' && current.selectedId !== null ? current.options.find((o) => o.variantId === current.selectedId) || null : null;
  const changed = Boolean(selected && !hasInvalidVariant && selected.variantId === (requestedVariantId ?? '') && sourcePricePaise !== null && toPaise(selected.price) !== sourcePricePaise);
  return { status, product: current?.product ?? null, options: current?.options ?? EMPTY, selected, select, retry, changed };
}
