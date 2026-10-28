'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center animate-fade-in p-4 overflow-y-auto">
      <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" onClick={onClose} />
      <div
        className={cn(
          'relative bg-bg-secondary border border-border-primary rounded-md shadow-modal p-5 animate-slide-down w-full my-auto',
          'max-h-[calc(100vh-2rem)] overflow-y-auto',
          wide ? 'max-w-xl' : 'max-w-md',
        )}
      >
        <div className="flex items-center justify-between mb-4 sticky top-0 bg-bg-secondary -mx-5 -mt-5 px-5 pt-5 pb-2 z-10">
          <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-bg-hover transition-fast text-text-tertiary hover:text-text-primary"><X size={14} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function TableSkeleton({ cols }: { cols: number }) {
  return (
    <div className="animate-pulse">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3 border-b border-border-primary/30">
          {Array.from({ length: cols }).map((_, j) => (
            <div key={j} className="h-3 bg-bg-hover rounded" style={{ width: `${60 + Math.random() * 40}px` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

export const Pagination = ({ page, pages: totalPages, total, onPageChange }: { page: number; pages: number; total: number; onPageChange: (p: number) => void }) => {
    if (totalPages <= 1) return null;
    return (
      <div className="flex items-center justify-between px-4 py-3 border-t border-border-primary">
        <p className="text-xxs text-text-tertiary">Page {page} of {totalPages} &middot; {total} records</p>
        <div className="flex items-center gap-1">
          <button disabled={page <= 1} onClick={() => onPageChange(page - 1)} className={cn('p-1.5 rounded-md border border-border-primary text-text-secondary transition-fast', page <= 1 ? 'opacity-40 cursor-not-allowed' : 'hover:bg-bg-hover')}>
            <ChevronLeft size={14} />
          </button>
          {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
            let p: number;
            if (totalPages <= 5) p = i + 1;
            else if (page <= 3) p = i + 1;
            else if (page >= totalPages - 2) p = totalPages - 4 + i;
            else p = page - 2 + i;
            return (
              <button key={p} onClick={() => onPageChange(p)} className={cn('min-w-[28px] h-7 px-1 rounded-md text-xs font-medium transition-fast', page === p ? 'bg-buy/15 text-buy border border-buy/30' : 'text-text-secondary hover:bg-bg-hover')}>
                {p}
              </button>
            );
          })}
          <button disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} className={cn('p-1.5 rounded-md border border-border-primary text-text-secondary transition-fast', page >= totalPages ? 'opacity-40 cursor-not-allowed' : 'hover:bg-bg-hover')}>
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    );
  };

