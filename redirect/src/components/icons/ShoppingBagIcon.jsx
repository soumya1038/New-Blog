import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { motion, useAnimation, useReducedMotion } from 'framer-motion';

const ShoppingBagIcon = forwardRef(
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

    const bagVariants = {
      normal: { rotate: 0 },
      animate: {
        rotate: [0, -5, 4, -2, 0],
        transition: { duration: 0.8 * duration, ease: 'easeInOut' },
      },
    };

    const handleVariants = {
      normal: { y: 0 },
      animate: {
        y: [0, -1.5, 0.5, 0],
        transition: { duration: 0.6 * duration, ease: 'easeInOut', times: [0, 0.35, 0.7, 1] },
      },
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
          <motion.g
            variants={bagVariants}
            style={{ transformBox: 'view-box', originX: '12px', originY: '4px' }}
          >
            <path d="M3.103 6.034h17.794" />
            <path d="M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z" />
            <motion.path d="M16 10a4 4 0 0 1-8 0" variants={handleVariants} />
          </motion.g>
        </motion.svg>
      </div>
    );
  }
);

ShoppingBagIcon.displayName = 'ShoppingBagIcon';

export { ShoppingBagIcon };
export default ShoppingBagIcon;
