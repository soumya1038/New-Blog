import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { motion, useAnimation } from 'framer-motion';

const LEAF_STYLE = {
  transformBox: 'fill-box',
  transformOrigin: 'bottom right',
};

const FOOD_STYLE = {
  transformBox: 'fill-box',
  transformOrigin: 'bottom left',
};

const BASKET_STYLE = {
  transformBox: 'fill-box',
  transformOrigin: 'bottom center',
};

const ORGANIC_EASE = [0.2, 0.8, 0.2, 1];

const GroceryIcon = forwardRef(
  ({ onMouseEnter, onMouseLeave, className = '', size = 28, strokeWidth = 2, ...props }, ref) => {
    const leafMotion = useAnimation();
    const foodMotion = useAnimation();
    const basketMotion = useAnimation();

    const runRef = useRef(0);
    const isControlledRef = useRef(false);

    const startAnimation = useCallback(async () => {
      const run = ++runRef.current;

      const controls = [leafMotion, foodMotion, basketMotion];
      controls.forEach((control) => control.stop());

      leafMotion.set({ scale: 0.3, rotate: 24, opacity: 0 });
      foodMotion.set({ scale: 0.3, rotate: -20, opacity: 0 });
      basketMotion.set({ scaleX: 1, scaleY: 1 });

      const leaf = leafMotion.start({
        scale: [0.3, 1.12, 0.97, 1],
        rotate: [24, -6, 2, 0],
        opacity: [0, 1, 1, 1],
        transition: { duration: 0.9, times: [0, 0.6, 0.8, 1], ease: ORGANIC_EASE },
      });

      const food = foodMotion.start({
        scale: [0.3, 1.12, 0.98, 1],
        rotate: [-20, 5, -2, 0],
        opacity: [0, 1, 1, 1],
        transition: { delay: 0.09, duration: 1, times: [0, 0.6, 0.8, 1], ease: ORGANIC_EASE },
      });

      const basket = basketMotion.start({
        scaleX: [1, 1.05, 0.97, 1],
        scaleY: [1, 0.88, 1.04, 1],
        transition: { duration: 1, times: [0, 0.35, 0.65, 1], ease: [0.25, 0.1, 0.25, 1] },
      });

      await Promise.all([leaf, food, basket]);
      if (run !== runRef.current) return;
    }, [leafMotion, foodMotion, basketMotion]);

    const stopAnimation = useCallback(() => {
      runRef.current++;

      const controls = [leafMotion, foodMotion, basketMotion];
      controls.forEach((control) => control.stop());

      leafMotion.set({ scale: 1, rotate: 0, opacity: 1 });
      foodMotion.set({ scale: 1, rotate: 0, opacity: 1 });
      basketMotion.set({ scaleX: 1, scaleY: 1 });
    }, [leafMotion, foodMotion, basketMotion]);

    useImperativeHandle(
      ref,
      () => {
        isControlledRef.current = true;
        return { startAnimation, stopAnimation };
      },
      [startAnimation, stopAnimation]
    );

    const handleMouseEnter = useCallback(
      (e) => {
        if (isControlledRef.current) {
          onMouseEnter?.(e);
        } else {
          void startAnimation();
        }
      },
      [startAnimation, onMouseEnter]
    );

    const handleMouseLeave = useCallback(
      (e) => {
        if (isControlledRef.current) {
          onMouseLeave?.(e);
        } else {
          stopAnimation();
        }
      },
      [stopAnimation, onMouseLeave]
    );

    return (
      <div
        className={`inline-flex items-center justify-center${className ? ` ${className}` : ''}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        {...props}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          xmlns="http://www.w3.org/2000/svg"
          style={{ overflow: 'visible' }}
        >
          <motion.path
            animate={foodMotion}
            initial={false}
            style={FOOD_STYLE}
            d="M19.424 11.095a2.5 2.5 0 0 0 .471-2.309 2 2 0 0 0 .424-3.286 2 2 0 0 0-2.143-3.322 2 2 0 0 0-.676.502 2 2 0 0 0-3.287.424 2.5 2.5 0 0 0-3.189 2.06A3 3 0 0 0 12 11l4-4"
          />
          <motion.path
            animate={leafMotion}
            initial={false}
            style={LEAF_STYLE}
            d="M7 11a4 4 0 0 1-4-4V5a1 1 0 0 1 1-1h2a4 4 0 0 1 3.584 2.222"
          />
          <motion.g animate={basketMotion} initial={false} style={BASKET_STYLE}>
            <path d="M4 12.006A1 1 0 0 1 4.994 11H19a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
            <path d="M10 15h4" />
          </motion.g>
        </svg>
      </div>
    );
  }
);

GroceryIcon.displayName = 'GroceryIcon';

export { GroceryIcon };
export default GroceryIcon;
