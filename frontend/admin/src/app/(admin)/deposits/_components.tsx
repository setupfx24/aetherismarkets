'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react';

export function AuthImage({ src, token, alt, className }: { src: string; token: string | null; alt: string; className?: string }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(src, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok || cancelled) return;
        const blob = await res.blob();
        if (cancelled) return;
        setBlobUrl(URL.createObjectURL(blob));
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [src, token]);

  if (!blobUrl) return <span className="text-xxs text-text-tertiary">Loading...</span>;

  return (
    <>
      <img
        src={blobUrl}
        alt={alt}
        className={cn('cursor-pointer rounded border border-border-primary bg-white object-contain hover:opacity-80 transition-fast', className || 'w-10 h-10')}
        onClick={() => setExpanded(true)}
      />
      {expanded && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-bg-base/80 backdrop-blur-sm" onClick={() => setExpanded(false)}>
          <div className="relative max-w-[90vw] max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setExpanded(false)} className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full bg-bg-secondary border border-border-primary flex items-center justify-center text-text-primary hover:bg-sell/20 hover:text-sell">
              <X size={16} />
            </button>
            <img src={blobUrl} alt={alt} className="max-w-[85vw] max-h-[85vh] rounded-lg border border-border-primary shadow-modal object-contain bg-white" />
          </div>
        </div>
      )}
    </>
  );
}

