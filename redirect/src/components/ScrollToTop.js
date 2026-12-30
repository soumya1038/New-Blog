import React, { useState, useEffect } from 'react';
import { IoIosArrowUp } from 'react-icons/io';
import { ArrowUp } from 'lucide-react';

const ScrollToTop = ({ variant = 'default' }) => {
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 300);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!showScrollTop) return null;

  if (variant === 'seller') {
    return (
      <button
        type="button"
        onClick={scrollToTop}
        aria-label="Scroll to top"
        title="Scroll to top"
        className="sd-home-scroll-top"
      >
        <ArrowUp size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      onClick={scrollToTop}
      className="fixed bottom-6 right-6 bg-blue-600 text-white p-3 rounded-full shadow-lg hover:bg-blue-700 transition-all z-30"
    >
      <IoIosArrowUp size={24} />
    </button>
  );
};

export default ScrollToTop;
