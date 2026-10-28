'use client';

import { cn } from '@/lib/utils';
import { ChevronRight, ChevronDown, GitBranch } from 'lucide-react';
import { IBTreeNode } from './_shared';

export function IBTreeNodeRow({
  node,
  depth,
  expanded,
  onToggle,
  selected,
  onSelect,
  onTransfer,
}: {
  node: IBTreeNode;
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  selected?: string;
  onSelect: (node: IBTreeNode) => void;
  onTransfer: (userId: string, userName: string) => void;
}) {
  const isExpanded = expanded.has(node.id);
  const isSelected = selected === node.id;
  const hasChildren = node.children && node.children.length > 0;

  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-1 px-3 py-2 border-b border-border-primary/40 cursor-pointer transition-fast group',
          isSelected ? 'bg-primary/10 border-l-2 border-l-primary' : 'hover:bg-bg-hover',
        )}
        style={{ paddingLeft: `${12 + depth * 18}px` }}
        onClick={() => onSelect(node)}
      >
        {/* Expand/collapse toggle */}
        <button
          onClick={(e) => { e.stopPropagation(); if (hasChildren) onToggle(node.id); }}
          className={cn('shrink-0 p-0.5 rounded transition-fast', hasChildren ? 'text-text-tertiary hover:text-text-primary' : 'opacity-0 pointer-events-none')}
        >
          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        <GitBranch size={12} className={cn('shrink-0', isSelected ? 'text-primary' : 'text-text-tertiary')} />

        <div className="flex-1 min-w-0">
          <p className={cn('text-xs truncate font-medium', isSelected ? 'text-primary' : 'text-text-primary')}>
            {node.name || node.email}
          </p>
          <p className="text-xxs text-text-tertiary truncate">{node.email}</p>
        </div>

        <div className="flex items-center gap-2 ml-2 shrink-0">
          <span className="text-xxs text-text-tertiary font-mono">{node.referral_code}</span>
          <span className="text-xxs px-1.5 py-0.5 rounded-sm bg-bg-tertiary border border-border-primary text-text-tertiary">
            L{node.level}
          </span>
          {node.referral_count > 0 && (
            <span className="text-xxs px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary border border-primary/20">
              {node.referral_count} user{node.referral_count !== 1 ? 's' : ''}
            </span>
          )}
          {hasChildren && (
            <span className="text-xxs px-1.5 py-0.5 rounded-sm bg-buy/10 text-buy border border-buy/20">
              {node.children.length} sub-IB{node.children.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      </div>

      {/* Children */}
      {isExpanded && hasChildren && (
        <div className="border-l border-border-primary/30 ml-6">
          {node.children.map((child) => (
            <IBTreeNodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
              selected={selected}
              onSelect={onSelect}
              onTransfer={onTransfer}
            />
          ))}
        </div>
      )}
    </div>
  );
}
