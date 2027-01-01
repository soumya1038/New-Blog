import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { motion, useAnimation } from 'framer-motion';

const SHARED_PIVOT = {
  transformBox: 'view-box',
  transformOrigin: '50% 87.5%',
};

const DOOR_BOUNCE_STYLE = {
  transformBox: 'fill-box',
  transformOrigin: '50% 100%',
};

const StoreIcon = forwardRef(
  ({ onMouseEnter, onMouseLeave, className = '', size = 28, strokeWidth = 2, ...props }, ref) => {
    const home = useAnimation();
    const leftPillar = useAnimation();
    const rightPillar = useAnimation();
    const doorFlight = useAnimation();
    const doorBounce = useAnimation();
    const roof = useAnimation();
    const homeDraw = useAnimation();
    const doorDraw = useAnimation();
    const roofDraw = useAnimation();

    const runRef = useRef(0);
    const isControlledRef = useRef(false);

    const startAnimation = useCallback(async () => {
      const run = ++runRef.current;

      const controls = [
        home,
        leftPillar,
        rightPillar,
        doorFlight,
        doorBounce,
        roof,
        homeDraw,
        doorDraw,
        roofDraw,
      ];

      controls.forEach((control) => control.stop());

      home.set({ y: 0, rotate: 0, scaleX: 1, scaleY: 1 });
      leftPillar.set({ scaleX: 1, rotate: 0 });
      rightPillar.set({ scaleX: 1, rotate: 0 });
      doorFlight.set({ y: 0, rotate: 0 });
      doorBounce.set({ scaleX: 1, scaleY: 1 });
      roof.set({ y: 0, scaleX: 1, scaleY: 1 });
      homeDraw.set({ pathLength: 0 });
      doorDraw.set({ pathLength: 0 });
      roofDraw.set({ pathLength: 0 });

      const launchTransition = {
        duration: 0.68,
        times: [0, 0.55, 1],
        ease: 'easeOut',
      };

      await Promise.all([
        home.start({
          y: [0, -3.1, -2.9],
          rotate: [0, 7, 7],
          scaleX: [1, 1, 1],
          scaleY: [1, 1.02, 1],
          transition: launchTransition,
        }),
        doorFlight.start({
          y: [0, -6.2, -5.8],
          rotate: [0, 7, 7],
          transition: launchTransition,
        }),
        homeDraw.start({
          pathLength: 1,
          transition: { duration: 0.68, ease: [0.65, 0, 0.35, 1] },
        }),
        doorDraw.start({
          pathLength: 1,
          transition: { duration: 0.68, ease: [0.65, 0, 0.35, 1] },
        }),
        roof.start({
          y: [0, -5.8, -7.2],
          transition: { duration: 0.68, ease: 'easeOut' },
        }),
        roofDraw.start({
          pathLength: 1,
          transition: { duration: 0.68, ease: [0.65, 0, 0.35, 1] },
        }),
      ]);

      if (run !== runRef.current) return;

      const landingTransition = {
        duration: 0.54,
        times: [0, 0.27, 0.36, 0.46, 0.58, 0.74, 1],
        ease: 'easeOut',
      };

      const homeLanding = home.start({
        y: [-2.9, 0.55, -0.13, 0, 0.3, -0.07, 0],
        rotate: [7, 0, 0, 0, 0, 0, 0],
        scaleX: [1, 1.07, 0.98, 1, 1.04, 0.99, 1],
        scaleY: [1, 0.77, 1.07, 1, 0.89, 1.05, 1],
        transition: landingTransition,
      });

      const leftLanding = leftPillar.start({
        scaleX: [1, 1.17, 0.97, 1, 1.2, 0.97, 1],
        rotate: [0, -6, 1, 0, -5, 1, 0],
        transition: landingTransition,
      });

      const rightLanding = rightPillar.start({
        scaleX: [1, 1.17, 0.97, 1, 1.2, 0.97, 1],
        rotate: [0, 6, -1, 0, 5, -1, 0],
        transition: landingTransition,
      });

      const doorLanding = doorFlight.start({
        y: [-5.8, 0.3, -0.06, 0],
        rotate: [7, 0, 0, 0],
        transition: {
          delay: 0.14,
          duration: 0.38,
          times: [0, 0.64, 0.85, 1],
          ease: 'easeOut',
        },
      });

      const doorImpact = doorBounce.start({
        scaleY: [1, 0.9, 1.035, 1],
        scaleX: [1, 1.02, 0.995, 1],
        transition: {
          delay: 0.14,
          duration: 0.38,
          times: [0, 0.64, 0.85, 1],
          ease: 'easeOut',
        },
      });

      const roofLanding = roof.start({
        y: [-7.2, -6.3, -2.8, 0, 0.45, -0.1, 0],
        scaleX: [1, 1, 1, 1.05, 0.97, 1.02, 1],
        scaleY: [1, 1, 1, 0.84, 1.1, 0.98, 1],
        transition: {
          duration: 0.42,
          times: [0, 0.12, 0.38, 0.76, 0.84, 0.93, 1],
          ease: 'easeOut',
        },
      });

      await Promise.all([
        homeLanding,
        leftLanding,
        rightLanding,
        doorLanding,
        doorImpact,
        roofLanding,
      ]);
    }, [home, leftPillar, rightPillar, doorFlight, doorBounce, roof, homeDraw, doorDraw, roofDraw]);

    const stopAnimation = useCallback(() => {
      runRef.current++;

      const controls = [
        home,
        leftPillar,
        rightPillar,
        doorFlight,
        doorBounce,
        roof,
        homeDraw,
        doorDraw,
        roofDraw,
      ];

      controls.forEach((control) => control.stop());

      home.set({ y: 0, rotate: 0, scaleX: 1, scaleY: 1 });
      leftPillar.set({ scaleX: 1, rotate: 0 });
      rightPillar.set({ scaleX: 1, rotate: 0 });
      doorFlight.set({ y: 0, rotate: 0 });
      doorBounce.set({ scaleX: 1, scaleY: 1 });
      roof.set({ y: 0, scaleX: 1, scaleY: 1 });
      homeDraw.set({ pathLength: 1 });
      doorDraw.set({ pathLength: 1 });
      roofDraw.set({ pathLength: 1 });
    }, [home, leftPillar, rightPillar, doorFlight, doorBounce, roof, homeDraw, doorDraw, roofDraw]);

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
          <motion.g animate={home} style={SHARED_PIVOT}>
            <motion.path animate={homeDraw} d="M4 10.95V19a2 2 0 0 0 2 2" />
            <motion.path animate={homeDraw} d="M6 21H18" />
            <motion.path animate={homeDraw} d="M18 21a2 2 0 0 0 2-2v-8.05" />
          </motion.g>

          <motion.g animate={doorFlight} style={SHARED_PIVOT}>
            <motion.path
              animate={doorDraw}
              d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"
              style={DOOR_BOUNCE_STYLE}
            />
          </motion.g>

          <motion.g animate={roof}>
            <motion.path
              animate={roofDraw}
              d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"
            />
          </motion.g>
        </svg>
      </div>
    );
  }
);

StoreIcon.displayName = 'StoreIcon';

export { StoreIcon };
export default StoreIcon;
