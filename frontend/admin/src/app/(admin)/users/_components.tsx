'use client';

import React from 'react';
import { X } from 'lucide-react';

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center animate-fade-in">
      <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-bg-secondary border border-border-primary rounded-t-xl sm:rounded-xl shadow-modal w-full sm:max-w-lg sm:mx-4 p-6 animate-slide-down">
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-base font-bold text-text-primary">{title}</h3>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-bg-hover transition-fast text-text-tertiary hover:text-text-primary">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function TableSkeleton() {
  return (
    <div className="animate-pulse">
      {Array.from({ length: 10 }).map((_, i) => (
        <div key={i} className="flex items-center gap-5 px-5 py-5 border-b border-border-primary/30">
          <div className="h-4 w-20 bg-bg-hover rounded" />
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-bg-hover rounded-full" />
            <div className="h-4 w-28 bg-bg-hover rounded" />
          </div>
          <div className="h-4 w-40 bg-bg-hover rounded" />
          <div className="h-4 w-24 bg-bg-hover rounded ml-auto" />
          <div className="h-4 w-24 bg-bg-hover rounded" />
          <div className="h-4 w-14 bg-bg-hover rounded" />
          <div className="h-6 w-16 bg-bg-hover rounded" />
          <div className="h-6 w-16 bg-bg-hover rounded" />
          <div className="h-9 w-9 bg-bg-hover rounded-lg" />
        </div>
      ))}
    </div>
  );
}

