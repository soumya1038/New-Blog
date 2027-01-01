import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { motion, useAnimation, useReducedMotion } from 'framer-motion';

const LayoutDashboardIcon = forwardRef(
  (
    {
      onMouseEnter,
      onMouseLeave,
      className = '',
      size = 24,
      strokeWidth = 2,
      duration = 1,
      isAnimated = true,
      color,
      ...props
    },
    ref
  ) => {
    const controls = useAnimation();
    const reduced = useReducedMotion();
    const isControlled = useRef(false);

    useImperativeHandle(ref, () => {
      isControlled.current = true;
      return {
        startAnimation: () => (reduced ? controls.start('normal') : controls.start('animate')),
        stopAnimation: () => controls.start('normal'),
      };
    });

    const handleEnter = useCallback(
      (e) => {
        if (!isAnimated || reduced) return;
        if (!isControlled.current) controls.start('animate');
        else onMouseEnter?.(e);
      },
      [controls, reduced, isAnimated, onMouseEnter]
    );

    const handleLeave = useCallback(
      (e) => {
        if (!isControlled.current) controls.start('normal');
        else onMouseLeave?.(e);
      },
      [controls, onMouseLeave]
    );

    const tileVariants = {
      normal: { scale: 1 },
      animate: (i) => ({
        scale: [1, 0.78, 1.1, 1],
        transition: {
          duration: 0.51 * duration,
          ease: 'easeInOut',
          times: [0, 0.35, 0.75, 1],
          delay: i * 0.048 * duration,
        },
      }),
    };

    return (
      <div
        className={`inline-flex items-center justify-center${className ? ` ${className}` : ''}`}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        {...props}
        style={{ color, ...props.style }}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          initial="normal"
        >
          <motion.rect
            width="7"
            height="9"
            x="3"
            y="3"
            rx="1"
            variants={tileVariants}
            custom={0}
            style={{ transformBox: 'fill-box', originX: '50%', originY: '50%' }}
          />
          <motion.rect
            width="7"
            height="5"
            x="14"
            y="3"
            rx="1"
            variants={tileVariants}
            custom={1}
            style={{ transformBox: 'fill-box', originX: '50%', originY: '50%' }}
          />
          <motion.rect
            width="7"
            height="9"
            x="14"
            y="12"
            rx="1"
            variants={tileVariants}
            custom={2}
            style={{ transformBox: 'fill-box', originX: '50%', originY: '50%' }}
          />
          <motion.rect
            width="7"
            height="5"
            x="3"
            y="16"
            rx="1"
            variants={tileVariants}
            custom={3}
            style={{ transformBox: 'fill-box', originX: '50%', originY: '50%' }}
          />
        </motion.svg>
      </div>
    );
  }
);

LayoutDashboardIcon.displayName = 'LayoutDashboardIcon';

export { LayoutDashboardIcon };
export default LayoutDashboardIcon;
