import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Clock } from 'lucide-react';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pad2 = (n) => String(n).padStart(2, '0');

const toIsoDate = (date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

const parseIsoDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return null;
  return date;
};

const formatDateLabel = (value) => {
  const parsed = parseIsoDate(value);
  if (!parsed) return '';
  return parsed.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
};

const parseTimeValue = (value) => {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return { hour12: 9, minute: 0, period: 'AM', hasValue: false };
  const h24 = Number(match[1]);
  const minute = Number(match[2]);
  return {
    hour12: h24 % 12 === 0 ? 12 : h24 % 12,
    minute,
    period: h24 >= 12 ? 'PM' : 'AM',
    hasValue: true,
  };
};

const toTimeValue = (hour12, minute, period) => {
  let h24 = hour12 % 12;
  if (period === 'PM') h24 += 12;
  return `${pad2(h24)}:${pad2(minute)}`;
};

const formatTimeLabel = (value) => {
  const parsed = parseTimeValue(value);
  if (!parsed.hasValue) return '';
  return `${pad2(parsed.hour12)}:${pad2(parsed.minute)} ${parsed.period}`;
};

export function SellerDatePicker({ id, value = '', min, onChange, placeholder = 'Select date', ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const todayIso = useMemo(() => toIsoDate(new Date()), []);
  const minIso = min || todayIso;

  const selectedDate = parseIsoDate(value);
  const [viewYear, setViewYear] = useState(() => (selectedDate || new Date()).getFullYear());
  const [viewMonth, setViewMonth] = useState(() => (selectedDate || new Date()).getMonth());

  useEffect(() => {
    if (!open) return undefined;
    const base = parseIsoDate(value) || new Date();
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());

    const handleOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, value]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    setOpenUp(window.innerHeight - rect.bottom < 305 && rect.top > 250);
  }, [open]);

  const calendarDays = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = `${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}`;
      cells.push({ day, iso, disabled: Boolean(minIso && iso < minIso) });
    }
    return cells;
  }, [viewYear, viewMonth, minIso]);

  const shiftMonth = (delta) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div ref={rootRef} className="sd-picker">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel || placeholder}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`sd-select-trigger sd-select-trigger--md${open ? ' is-open' : ''}`}
      >
        <span className="sd-select-trigger__label" style={{ color: value ? 'var(--sd-text-primary)' : 'var(--sd-text-muted)' }}>
          {value ? formatDateLabel(value) : placeholder}
        </span>
        <CalendarIcon size={14} strokeWidth={1.8} className="sd-select-trigger__chevron" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose publish date"
          className={`sd-picker-popover${openUp ? ' sd-picker-popover--up' : ''}`}
        >
          <div className="sd-calendar-head">
            <button type="button" className="sd-calendar-nav" onClick={() => shiftMonth(-1)} aria-label="Previous month">
              <ChevronLeft size={14} strokeWidth={2} />
            </button>
            <span className="sd-calendar-title">{MONTHS[viewMonth]} {viewYear}</span>
            <button type="button" className="sd-calendar-nav" onClick={() => shiftMonth(1)} aria-label="Next month">
              <ChevronRight size={14} strokeWidth={2} />
            </button>
          </div>

          <div className="sd-calendar-weekdays" aria-hidden="true">
            {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
          </div>

          <div className="sd-calendar-grid">
            {calendarDays.map((cell, index) => {
              if (!cell) return <span key={`empty-${index}`} />;
              const isSelected = cell.iso === value;
              const isToday = cell.iso === todayIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={cell.disabled}
                  onClick={() => {
                    onChange?.(cell.iso);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  aria-label={cell.iso}
                  aria-pressed={isSelected}
                  className={`sd-calendar-day${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="sd-picker-footer">
            <button
              type="button"
              className="sd-home-btn-ghost sd-home-btn-xs"
              onClick={() => {
                onChange?.('');
                setOpen(false);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="sd-home-btn-secondary sd-home-btn-xs"
              onClick={() => {
                if (!minIso || todayIso >= minIso) onChange?.(todayIso);
                setOpen(false);
              }}
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES_STEP = Array.from({ length: 12 }, (_, idx) => idx * 5);

export function SellerTimePicker({ id, value = '', onChange, placeholder = 'Select time', ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const parsed = useMemo(() => parseTimeValue(value), [value]);

  const [draftHour, setDraftHour] = useState(parsed.hour12);
  const [draftMinute, setDraftMinute] = useState(parsed.minute);
  const [draftPeriod, setDraftPeriod] = useState(parsed.period);

  useEffect(() => {
    if (!open) return undefined;
    const current = parseTimeValue(value);
    setDraftHour(current.hour12);
    setDraftMinute(current.minute);
    setDraftPeriod(current.period);

    const handleOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, value]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    setOpenUp(window.innerHeight - rect.bottom < 270 && rect.top > 240);
  }, [open]);

  const commit = (nextH, nextM, nextP) => {
    setDraftHour(nextH);
    setDraftMinute(nextM);
    setDraftPeriod(nextP);
    onChange?.(toTimeValue(nextH, nextM, nextP));
  };

  return (
    <div ref={rootRef} className="sd-picker">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel || placeholder}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`sd-select-trigger sd-select-trigger--md${open ? ' is-open' : ''}`}
      >
        <span className="sd-select-trigger__label" style={{ color: value ? 'var(--sd-text-primary)' : 'var(--sd-text-muted)' }}>
          {value ? formatTimeLabel(value) : placeholder}
        </span>
        <Clock size={14} strokeWidth={1.8} className="sd-select-trigger__chevron" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose publish time"
          className={`sd-picker-popover sd-picker-popover--time${openUp ? ' sd-picker-popover--up' : ''}`}
        >
          <div className="sd-time-header">
            <span className="sd-time-readout">{pad2(draftHour)}:{pad2(draftMinute)} {draftPeriod}</span>
            <div className="sd-create-seg" role="group" aria-label="AM or PM">
              {['AM', 'PM'].map((period) => (
                <button
                  key={period}
                  type="button"
                  onClick={() => commit(draftHour, draftMinute, period)}
                  className={`sd-create-seg__btn${draftPeriod === period ? ' is-active' : ''}`}
                  style={{ height: 24, padding: '0 9px', fontSize: '0.7rem' }}
                >
                  {period}
                </button>
              ))}
            </div>
          </div>

          <div className="sd-time-cols">
            <div>
              <span className="sd-time-col-label">Hour</span>
              <div className="sd-time-list">
                {HOURS_12.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => commit(h, draftMinute, draftPeriod)}
                    className={`sd-time-item${draftHour === h ? ' is-selected' : ''}`}
                  >
                    {pad2(h)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="sd-time-col-label">Min</span>
              <div className="sd-time-list">
                {MINUTES_STEP.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => commit(draftHour, m, draftPeriod)}
                    className={`sd-time-item${draftMinute === m ? ' is-selected' : ''}`}
                  >
                    {pad2(m)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="sd-picker-footer">
            <button
              type="button"
              className="sd-home-btn-ghost sd-home-btn-xs"
              onClick={() => {
                onChange?.('');
                setOpen(false);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="sd-home-btn-primary sd-home-btn-xs"
              onClick={() => {
                commit(draftHour, draftMinute, draftPeriod);
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
