import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Header row of an `.ae-ui` product panel: icon tile, title, optional
 * one-line meta, and a slot on the right for a status pill, chip or toggle.
 */
export function PanelHead({
  icon: Icon,
  title,
  meta,
  children,
}: {
  icon: LucideIcon;
  title: string;
  meta?: string;
  children?: ReactNode;
}) {
  return (
    <div className="ae-ui-head">
      <span className="ae-ui-headline">
        <span className="ae-ui-icon" aria-hidden>
          <Icon size={14} strokeWidth={2} />
        </span>
        <span className="min-w-0">
          <span className="ae-ui-title truncate">{title}</span>
          {meta && <span className="ae-ui-meta truncate">{meta}</span>}
        </span>
      </span>
      {children}
    </div>
  );
}
