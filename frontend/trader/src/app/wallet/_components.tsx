'use client';

import React, { useState, useEffect, useRef } from 'react';
import { clsx } from 'clsx';
import { ChevronDown, CheckCircle2 } from 'lucide-react';

/**
 * Controlled-menu dropdown mirroring the FilterDropdown pattern in
 * accounts/page.tsx. Rendered as a styled button + popover (NOT a native
 * <select>) so the visual treatment matches the rest of the Funds form.
 */
export function FundsDropdown({
  value,
  options,
  onChange,
  placeholder,
  disabled,
}: {
  value: string | null;
  options: ReadonlyArray<{ id: string; label: string; sublabel?: string }>;
  onChange: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const selected = options.find((o) => o.id === value) ?? null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={clsx(
          'flex w-full items-center justify-between gap-2 rounded-xl bg-bg-input px-4 py-3.5 text-left text-sm outline-none transition-shadow',
          'focus:ring-2 focus:ring-[#E94E1B]/40',
          disabled && 'opacity-60 cursor-not-allowed',
        )}
      >
        {selected ? (
          <span className="flex flex-col min-w-0">
            <span className="text-text-primary font-medium truncate">{selected.label}</span>
            {selected.sublabel && (
              <span className="text-xs text-text-tertiary font-mono tabular-nums truncate">{selected.sublabel}</span>
            )}
          </span>
        ) : (
          <span className="text-text-tertiary">{placeholder}</span>
        )}
        <ChevronDown
          size={16}
          className={clsx('text-text-tertiary transition-transform shrink-0', open && 'rotate-180')}
        />
      </button>
      {open && !disabled && options.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-64 overflow-y-auto rounded-xl border border-border-primary bg-bg-card shadow-lg ring-1 ring-black/5"
        >
          {options.map((o) => {
            const sel = o.id === value;
            return (
              <li key={o.id} role="option" aria-selected={sel}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(o.id);
                    setOpen(false);
                  }}
                  className={clsx(
                    'flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-bg-input',
                    sel && 'bg-bg-input',
                  )}
                >
                  <span className="flex flex-col min-w-0">
                    <span className={clsx('truncate', sel ? 'font-semibold text-text-primary' : 'text-text-primary')}>
                      {o.label}
                    </span>
                    {o.sublabel && (
                      <span className="text-xs text-text-tertiary font-mono tabular-nums truncate">{o.sublabel}</span>
                    )}
                  </span>
                  {sel && <CheckCircle2 size={14} className="text-text-primary shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Black pill Continue button used at the bottom of every Funds form. */
export function ContinueButton({
  disabled,
  busy,
  onClick,
  label,
}: {
  disabled: boolean;
  busy: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={clsx(
        'w-full rounded-full py-3.5 text-sm font-semibold transition-colors',
        disabled
          ? 'bg-bg-active text-text-tertiary cursor-not-allowed'
          : 'bg-[#0A0A0A] text-white hover:bg-black active:scale-[0.99]',
      )}
    >
      {busy ? 'Processing…' : label}
    </button>
  );
}

/**
 * Right-column stepper. Vertical line connects the two icon squares;
 * the current step is a filled black square, upcoming steps are hollow.
 */
export function Stepper({
  steps,
}: {
  steps: ReadonlyArray<{
    icon: React.ReactNode;
    title: string;
    description: string;
    state: 'current' | 'upcoming' | 'done';
  }>;
}) {
  return (
    <div className="relative">
      <div className="absolute left-[15px] top-8 bottom-8 w-px bg-border-primary" aria-hidden />
      <ul className="space-y-7 relative">
        {steps.map((s, i) => {
          const filled = s.state === 'current' || s.state === 'done';
          return (
            <li key={i} className="flex items-start gap-3.5">
              <div
                className={clsx(
                  'shrink-0 w-8 h-8 rounded-md flex items-center justify-center border-2',
                  filled
                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                    : 'bg-bg-card text-text-tertiary border-border-primary',
                )}
              >
                {s.icon}
              </div>
              <div className="min-w-0 pt-0.5">
                <h4 className={clsx('text-sm font-bold', filled ? 'text-text-primary' : 'text-text-tertiary')}>
                  {s.title}
                </h4>
                <p className="mt-1 text-xs text-text-tertiary leading-relaxed">{s.description}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
