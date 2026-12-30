import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

/**
 * Seller Console dropdown menu (dot-free frosted surface, hairline borders, keyboard accessible).
 * Replaces native <select> popups on /create so every dropdown matches the theme cleanly.
 */
export default function SellerSelect({
  id,
  value = '',
  onChange,
  options = [],
  placeholder = 'Select...',
  disabled = false,
  ariaLabel,
  size = 'md',
  align = 'left',
  resetLabelOnSelect = false,
  className = '',
  triggerClassName = '',
  menuMinWidth,
}) {
  const autoId = useId();
  const triggerId = id || `seller-select-${autoId}`;
  const listboxId = `${triggerId}-listbox`;
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);

  const normalizedOptions = useMemo(
    () =>
      options.map((opt) =>
        typeof opt === 'string' ? { value: opt, label: opt } : opt
      ),
    [options]
  );

  const selectedIndex = normalizedOptions.findIndex(
    (opt) => String(opt.value) === String(value)
  );
  const selectedOption = selectedIndex >= 0 ? normalizedOptions[selectedIndex] : null;
  const displayLabel =
    !resetLabelOnSelect && selectedOption ? selectedOption.label : placeholder;
  const isPlaceholder = resetLabelOnSelect || !selectedOption;

  useEffect(() => {
    if (!open) return undefined;

    const handleOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleGlobalKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleGlobalKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleGlobalKey);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estimatedMenuHeight = Math.min(260, normalizedOptions.length * 34 + 12);
    setOpenUp(spaceBelow < estimatedMenuHeight && rect.top > estimatedMenuHeight * 0.65);
  }, [open, normalizedOptions.length]);

  useEffect(() => {
    if (!open) return;
    const startIndex = selectedIndex >= 0 ? selectedIndex : 0;
    setActiveIndex(startIndex);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open || activeIndex < 0 || !listRef.current) return;
    const activeEl = listRef.current.querySelector(`[data-option-index="${activeIndex}"]`);
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex]);

  const selectOption = (opt) => {
    if (!opt || opt.disabled) return;
    onChange?.(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event) => {
    if (disabled) return;

    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, normalizedOptions.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) =>
        (prev - 1 + normalizedOptions.length) % Math.max(1, normalizedOptions.length)
      );
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(normalizedOptions.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (activeIndex >= 0) selectOption(normalizedOptions[activeIndex]);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  const sizeClass =
    size === 'pill'
      ? 'sd-select-trigger--pill'
      : size === 'sm'
        ? 'sd-select-trigger--sm'
        : 'sd-select-trigger--md';

  return (
    <div
      ref={rootRef}
      className={`sd-select${size === 'pill' || size === 'sm' ? ' sd-select--auto' : ''}${className ? ` ${className}` : ''}`}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`sd-select-trigger ${sizeClass}${open ? ' is-open' : ''}${isPlaceholder ? ' is-placeholder' : ''}${triggerClassName ? ` ${triggerClassName}` : ''}`}
      >
        <span className="sd-select-trigger__label">{displayLabel}</span>
        <ChevronDown
          size={size === 'pill' ? 13 : 14}
          strokeWidth={1.85}
          aria-hidden="true"
          className={`sd-select-trigger__chevron${open ? ' is-open' : ''}`}
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel || placeholder}
          className={`sd-select-menu${openUp ? ' sd-select-menu--up' : ''}${align === 'right' ? ' sd-select-menu--right' : ''}`}
          style={menuMinWidth ? { minWidth: menuMinWidth } : undefined}
        >
          {normalizedOptions.map((opt, index) => {
            const isSelected = !resetLabelOnSelect && String(opt.value) === String(value);
            const isActive = index === activeIndex;
            return (
              <li
                key={String(opt.value)}
                data-option-index={index}
                role="option"
                aria-selected={isSelected}
                aria-disabled={opt.disabled || undefined}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectOption(opt);
                }}
                className={`sd-select-option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}${opt.disabled ? ' is-disabled' : ''}`}
              >
                <span className="sd-select-option__label">{opt.label}</span>
                {isSelected && (
                  <Check
                    size={13}
                    strokeWidth={2.2}
                    aria-hidden="true"
                    className="sd-select-option__check"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
