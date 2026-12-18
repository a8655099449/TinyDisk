import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ColorMode, DiskNode, FileCategory, TreemapRect } from '../types/disk';
import { formatBytes } from '../utils/filterParser';
import { computeSquarifiedTreemap } from '../utils/treemapEngine';

interface TreemapCanvasViewProps {
  viewRoot: DiskNode;
  selectedNodeId: string | null;
  maxDepth: number;
  colorMode: ColorMode;
  onSelectNode: (node: DiskNode) => void;
  onDrillDown: (node: DiskNode) => void;
  onResetFilter?: () => void;
}

const CATEGORY_STYLES: Record<FileCategory, { bg: string; border: string }> = {
  media: {
    bg: 'bg-indigo-600/85 hover:bg-indigo-500/90 dark:bg-indigo-900/85 dark:hover:bg-indigo-800/90',
    border: 'border-indigo-400/50 dark:border-indigo-500/45',
  },
  archive: {
    bg: 'bg-amber-600/85 hover:bg-amber-500/90 dark:bg-amber-800/85 dark:hover:bg-amber-700/90',
    border: 'border-amber-300/60 dark:border-amber-500/50',
  },
  code: {
    bg: 'bg-teal-700/85 hover:bg-teal-600/90 dark:bg-teal-900/85 dark:hover:bg-teal-800/90',
    border: 'border-teal-400/50 dark:border-teal-500/45',
  },
  system: {
    bg: 'bg-rose-700/85 hover:bg-rose-600/90 dark:bg-rose-900/85 dark:hover:bg-rose-800/90',
    border: 'border-rose-400/50 dark:border-rose-500/45',
  },
  document: {
    bg: 'bg-emerald-700/85 hover:bg-emerald-600/90 dark:bg-emerald-900/85 dark:hover:bg-emerald-800/90',
    border: 'border-emerald-400/50 dark:border-emerald-500/45',
  },
  other: {
    bg: 'bg-slate-600/85 hover:bg-slate-500/90 dark:bg-slate-800/85 dark:hover:bg-slate-700/90',
    border: 'border-slate-400/40 dark:border-slate-600/50',
  },
};

function getDirectoryContainerStyle(depth: number, isSelected: boolean): string {
  const depthColors = [
    'bg-amber-100/90 dark:bg-amber-950/55 border-amber-400/80 dark:border-amber-600/60',
    'bg-amber-200/80 dark:bg-amber-900/45 border-amber-500/75 dark:border-amber-500/50',
    'bg-orange-100/80 dark:bg-stone-900/80 border-amber-600/65 dark:border-amber-500/40',
    'bg-stone-200/85 dark:bg-slate-900/90 border-stone-400 dark:border-slate-600',
  ];
  const base = depthColors[(depth - 1) % depthColors.length];
  return `${base} ${isSelected ? 'ring-2 ring-amber-400 z-20' : ''}`;
}

function getLeafStyle(node: DiskNode, colorMode: ColorMode, isSelected: boolean): string {
  if (colorMode === 'classic') {
    const base = node.isDir
      ? 'bg-amber-600/85 hover:bg-amber-500/90 dark:bg-amber-800/75 dark:hover:bg-amber-700/85 border-amber-300/60 dark:border-amber-500/50 text-white'
      : 'bg-sky-700/85 hover:bg-sky-600/90 dark:bg-sky-900/85 dark:hover:bg-sky-800/90 border-sky-300/50 dark:border-sky-500/45 text-white';
    return `${base} ${isSelected ? 'ring-2 ring-amber-300 z-20' : ''}`;
  }

  const cat = CATEGORY_STYLES[node.category] ?? CATEGORY_STYLES.other;
  return `${cat.bg} ${cat.border} text-white ${isSelected ? 'ring-2 ring-amber-300 z-20' : ''}`;
}

export const TreemapCanvasView: React.FC<TreemapCanvasViewProps> = ({
  viewRoot,
  selectedNodeId,
  maxDepth,
  colorMode,
  onSelectNode,
  onDrillDown,
  onResetFilter,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 960, h: 600 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        setSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rects = useMemo(() => {
    return computeSquarifiedTreemap(viewRoot, size.w, size.h, {
      maxDepth,
      minRectSizePx: 8,
    });
  }, [viewRoot, size.w, size.h, maxDepth]);

  const renderRectTree = (items: TreemapRect[]): React.ReactNode => {
    return items.map((r) => {
      const isSelected = selectedNodeId === r.node.id;
      const hasExpandedChildren = r.childrenRects.length > 0;
      const padInset = 1;
      const left = Math.round(r.x) + padInset;
      const top = Math.round(r.y) + padInset;
      const width = Math.max(2, Math.round(r.w) - padInset * 2);
      const height = Math.max(2, Math.round(r.h) - padInset * 2);

      if (hasExpandedChildren) {
        const headerH = r.depth === 1 ? 21 : 18;
        return (
          <React.Fragment key={r.node.id}>
            <div
              style={{ left, top, width, height }}
              className={`absolute border overflow-hidden ${getDirectoryContainerStyle(
                r.depth,
                isSelected
              )}`}
            >
              <div
                style={{ height: headerH }}
                className="w-full flex items-stretch bg-amber-500/25 dark:bg-amber-500/20 text-slate-900 dark:text-amber-100"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNode(r.node);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onDrillDown(r.node);
                  }}
                  title={`${r.node.path} (${formatBytes(r.node.size)}) — 双击进入`}
                  aria-label={`目录 ${r.node.name}，大小 ${formatBytes(r.node.size)}`}
                  className="flex-1 min-w-0 px-1.5 flex items-center justify-between gap-1 text-left hover:bg-amber-500/35 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400"
                >
                  <span className="text-[11px] font-semibold truncate">{r.node.name}</span>
                  {width > 115 && (
                    <span className="text-[10px] font-mono tabular-nums opacity-90 shrink-0">
                      {formatBytes(r.node.size)}
                    </span>
                  )}
                </button>
                {width > 175 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDrillDown(r.node);
                    }}
                    aria-label={`进入目录 ${r.node.name}`}
                    title={`进入 ${r.node.name}`}
                    className="px-1.5 text-[10px] font-semibold border-l border-amber-500/30 hover:bg-amber-500/45 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400"
                  >
                    进入
                  </button>
                )}
              </div>
            </div>
            {renderRectTree(r.childrenRects)}
          </React.Fragment>
        );
      }

      const showTitle = width >= 46 && height >= 20;
      const showSize = width >= 64 && height >= 38;
      const showPercent = width >= 110 && height >= 56;

      return (
        <button
          key={r.node.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectNode(r.node);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (r.node.isDir) {
              onDrillDown(r.node);
            }
          }}
          title={`${r.node.path} · ${formatBytes(r.node.size)} (${r.percentOfView.toFixed(1)}%)`}
          aria-label={`${r.node.isDir ? '目录' : '文件'} ${r.node.name}，大小 ${formatBytes(
            r.node.size
          )}`}
          style={{ left, top, width, height }}
          className={`absolute border p-1.5 flex flex-col justify-between text-left overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${getLeafStyle(
            r.node,
            colorMode,
            isSelected
          )}`}
        >
          {showTitle && (
            <div className="w-full min-w-0">
              <div className="text-[11px] font-semibold leading-tight truncate">
                {r.node.isDir ? `[目录] ${r.node.name}` : r.node.name}
              </div>
              {showSize && (
                <div className="text-[10px] font-mono tabular-nums opacity-90 truncate mt-0.5">
                  {formatBytes(r.node.size)}
                </div>
              )}
            </div>
          )}
          {showPercent && (
            <div className="text-[10px] font-mono tabular-nums opacity-80">
              {r.percentOfView.toFixed(1)}%
            </div>
          )}
        </button>
      );
    });
  };

  return (
    <div
      ref={containerRef}
      data-testid="treemap-viewport"
      className="relative flex-1 w-full min-h-[380px] bg-slate-100 dark:bg-slate-950 overflow-hidden select-none"
    >
      {viewRoot.size === 0 || rects.length === 0 ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            没有匹配当前过滤条件的文件
          </p>
          {onResetFilter && (
            <button
              type="button"
              onClick={onResetFilter}
              className="mt-3 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 cursor-pointer"
            >
              清除过滤条件
            </button>
          )}
        </div>
      ) : (
        renderRectTree(rects)
      )}
    </div>
  );
};
