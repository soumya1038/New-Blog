import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { motion, useAnimation } from 'framer-motion';

// Initial antigravity and final landing bounce
const CART_VARIANTS = {
  normal: {
    y: 0,
    rotate: 0,
    scaleX: 1,
    scaleY: 1,
  },
  animate: {
    y: [0, 0.7, -1.8, -1.2, 0.8, -0.45, 0],
    rotate: [0, 0, 0, 9, 0, 0, 0],
    scaleX: [1, 1.015, 0.99, 1, 1.02, 0.995, 1],
    scaleY: [1, 0.97, 1.025, 1.01, 0.975, 1.008, 1],
    transition: {
      duration: 1.8,
      times: [0, 0.1, 0.24, 0.62, 0.76, 0.88, 1],
      ease: 'easeInOut',
    },
  },
};

// Progressive cart drawing
const DRAW_GROUP_VARIANTS = {
  normal: {},
  animate: {
    transition: {
      delayChildren: 0.05,
      staggerChildren: 0.19,
    },
  },
};

const DRAW_VARIANTS = {
  normal: {
    pathLength: 1,
    opacity: 1,
  },
  animate: {
    pathLength: [0, 1],
    opacity: [0, 1],
    transition: {
      pathLength: {
        duration: 0.55,
        ease: [0.65, 0, 0.35, 1],
      },
      opacity: {
        duration: 0.1,
      },
    },
  },
};

// Wheels appear one after another
const WHEELS_GROUP_VARIANTS = {
  normal: {},
  animate: {
    transition: {
      delayChildren: 0.55,
      staggerChildren: 0.14,
    },
  },
};

const WHEEL_VARIANTS = {
  normal: {
    scale: 1,
    opacity: 1,
    rotate: 0,
  },
  animate: {
    scale: [0, 1],
    opacity: [0, 1],
    rotate: [-20, 0],
    transition: {
      scale: {
        type: 'spring',
        stiffness: 300,
        damping: 10,
      },
      opacity: {
        duration: 0.12,
      },
      rotate: {
        type: 'spring',
        stiffness: 260,
        damping: 12,
      },
    },
  },
};

const CENTER_STYLE = {
  transformBox: 'fill-box',
  transformOrigin: 'center',
};

const CartIcon = forwardRef(
  ({ onMouseEnter, onMouseLeave, className = '', size = 28, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation();
    const isControlledRef = useRef(false);

    const startAnimation = useCallback(() => {
      void controls.start('animate');
    }, [controls]);

    const stopAnimation = useCallback(() => {
      void controls.start('normal');
    }, [controls]);

    useImperativeHandle(
      ref,
      () => {
        isControlledRef.current = true;

        return {
          startAnimation,
          stopAnimation,
        };
      },
      [startAnimation, stopAnimation]
    );

    const handleMouseEnter = useCallback(
      (e) => {
        if (isControlledRef.current) {
          onMouseEnter?.(e);
        } else {
          startAnimation();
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
          height={size}
          width={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Antigravity and landing movement */}
          <motion.g
            animate={controls}
            initial="normal"
            variants={CART_VARIANTS}
            style={CENTER_STYLE}
          >
            {/* Basket and handle drawing */}
            <motion.g
              animate={controls}
              initial="normal"
              variants={DRAW_GROUP_VARIANTS}
            >
              {/* Basket */}
              <motion.path
                d="M6.29977 5H21L19 12H7.37671"
                variants={DRAW_VARIANTS}
              />

              {/* Handle and lower frame */}
              <motion.path
                d="M20 16H8L6 3H3"
                variants={DRAW_VARIANTS}
              />
            </motion.g>

            {/* Wheels with spring entrance */}
            <motion.g
              animate={controls}
              initial="normal"
              variants={WHEELS_GROUP_VARIANTS}
            >
              <motion.circle
                cx="8"
                cy="20"
                r="1"
                style={CENTER_STYLE}
                variants={WHEEL_VARIANTS}
              />

              <motion.circle
                cx="19"
                cy="20"
                r="1"
                style={CENTER_STYLE}
                variants={WHEEL_VARIANTS}
              />
            </motion.g>
          </motion.g>
        </motion.svg>
      </div>
    );
  }
);

CartIcon.displayName = 'CartIcon';

export { CartIcon };
export default CartIcon;
