import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { motion, useAnimation } from 'framer-motion';

const PACKAGE_STYLE = {
  transformBox: 'view-box',
  transformOrigin: '50% 91.7%',
};

const PackageIcon = forwardRef(
  ({ onMouseEnter, onMouseLeave, className = '', size = 28, strokeWidth = 2, ...props }, ref) => {
    const packageMotion = useAnimation();
    const outlineDraw = useAnimation();
    const centerDraw = useAnimation();
    const leftFoldDraw = useAnimation();
    const topFoldDraw = useAnimation();

    const runRef = useRef(0);
    const isControlledRef = useRef(false);

    const startAnimation = useCallback(async () => {
      const run = ++runRef.current;

      const controls = [packageMotion, outlineDraw, centerDraw, leftFoldDraw, topFoldDraw];
      controls.forEach((control) => control.stop());

      packageMotion.set({ y: 0, rotate: 0, scaleX: 1, scaleY: 1 });
      outlineDraw.set({ pathLength: 0 });
      centerDraw.set({ pathLength: 0 });
      leftFoldDraw.set({ pathLength: 0 });
      topFoldDraw.set({ pathLength: 0 });

      const movement = packageMotion.start({
        y: [0, 0.4, -4.4, -3.8, 0.45, -0.12, 0],
        rotate: [0, 0, 5, 5, 0, 0, 0],
        scaleX: [1, 1.01, 0.99, 1, 1.055, 0.975, 1],
        scaleY: [1, 0.94, 1.03, 1, 0.88, 1.045, 1],
        transition: {
          duration: 1.15,
          times: [0, 0.12, 0.35, 0.58, 0.78, 0.9, 1],
          ease: 'easeInOut',
        },
      });

      const outline = outlineDraw.start({
        pathLength: 1,
        transition: { duration: 0.62, ease: [0.65, 0, 0.35, 1] },
      });

      const center = centerDraw.start({
        pathLength: 1,
        transition: { delay: 0.25, duration: 0.38, ease: [0.65, 0, 0.35, 1] },
      });

      const leftFold = leftFoldDraw.start({
        pathLength: 1,
        transition: { delay: 0.36, duration: 0.4, ease: [0.65, 0, 0.35, 1] },
      });

      const topFold = topFoldDraw.start({
        pathLength: 1,
        transition: { delay: 0.45, duration: 0.42, ease: [0.65, 0, 0.35, 1] },
      });

      await Promise.all([movement, outline, center, leftFold, topFold]);
      if (run !== runRef.current) return;
    }, [packageMotion, outlineDraw, centerDraw, leftFoldDraw, topFoldDraw]);

    const stopAnimation = useCallback(() => {
      runRef.current++;

      const controls = [packageMotion, outlineDraw, centerDraw, leftFoldDraw, topFoldDraw];
      controls.forEach((control) => control.stop());

      packageMotion.set({ y: 0, rotate: 0, scaleX: 1, scaleY: 1 });
      outlineDraw.set({ pathLength: 1 });
      centerDraw.set({ pathLength: 1 });
      leftFoldDraw.set({ pathLength: 1 });
      topFoldDraw.set({ pathLength: 1 });
    }, [packageMotion, outlineDraw, centerDraw, leftFoldDraw, topFoldDraw]);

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
        <motion.svg
          animate={packageMotion}
          initial={false}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          xmlns="http://www.w3.org/2000/svg"
          style={PACKAGE_STYLE}
        >
          <motion.path
            animate={outlineDraw}
            d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"
          />
          <motion.path animate={centerDraw} d="M12 22V12" />
          <motion.path animate={leftFoldDraw} d="m7.5 4.27 9 5.15" />
          <motion.polyline animate={topFoldDraw} points="3.29 7 12 12 20.71 7" />
        </motion.svg>
      </div>
    );
  }
);

PackageIcon.displayName = 'PackageIcon';

export { PackageIcon };
export default PackageIcon;
