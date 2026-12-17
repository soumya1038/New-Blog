import React, { useLayoutEffect, useRef } from 'react';
import { computeNotchedCardGeometry } from '../../utils/notchedCardGeometry';

const supportsNativeBorderShape = () =>
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('border-shape', 'circle(50%)');

export default function NotchedListingCard({
  statusKey = 'draft',
  statusLabel = 'Draft',
  badgeIcon,
  className = '',
  children,
}) {
  const cardRef = useRef(null);
  const badgeRef = useRef(null);
  const svgRef = useRef(null);
  const pathRef = useRef(null);
  const useNativeShape = supportsNativeBorderShape();

  useLayoutEffect(() => {
    if (useNativeShape) return undefined;
    const card = cardRef.current;
    const badge = badgeRef.current;
    const svg = svgRef.current;
    const pathEl = pathRef.current;
    if (!card || !badge || !svg || !pathEl) return undefined;

    const draw = () => {
      const style = getComputedStyle(card);
      const b = parseFloat(style.borderTopWidth) || 2;
      const gap = parseFloat(style.getPropertyValue('--gap')) || 5;
      const badgeSize = badge.offsetWidth || parseFloat(style.getPropertyValue('--check')) || 26;

      const geom = computeNotchedCardGeometry({
        width: card.offsetWidth,
        height: card.offsetHeight,
        borderWidth: b,
        badgeSize,
        gap,
      });
      if (!geom) return;

      svg.style.left = `${-geom.borderWidth / 2}px`;
      svg.style.top = `${-geom.borderWidth / 2}px`;
      svg.style.strokeWidth = `${geom.borderWidth}px`;
      svg.setAttribute('width', String(geom.width));
      svg.setAttribute('height', String(geom.height));
      pathEl.setAttribute('d', geom.path);
    };

    draw();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(draw);
      observer.observe(card);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [useNativeShape, statusKey]);

  const toneClass = `sd-tone--${statusKey || 'draft'}`;

  return (
    <article
      data-status={statusKey}
      className={`sd-notched-wrap ${toneClass}${className ? ` ${className}` : ''}`}
    >
      <div ref={cardRef} className="sd-notched-card">
        {!useNativeShape && (
          <svg ref={svgRef} className="sd-notched-shape" aria-hidden="true">
            <path ref={pathRef} />
          </svg>
        )}
        {children}
      </div>

      <span
        ref={badgeRef}
        className="sd-notched-check"
        role="img"
        aria-label={statusLabel}
        title={statusLabel}
      >
        {badgeIcon}
      </span>
    </article>
  );
}
