import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Folder } from 'lucide-react';
import { ColorMode, DiskNode, TreemapRect } from '../types/disk';
import { CATEGORY_META } from '../utils/categoryPalette';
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

function getDirectoryContainerStyle(depth: number): {
  frame: string;
  header: string;
} {
  const depthStyles = [
    {
      frame:
        'bg-white dark:bg-[#181C25] border-[#CBD5E1] dark:border-[#2C3446] rounded-[6px] shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
      header:
        'bg-[#F3F6FA] dark:bg-[#202634] text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-[#2B3244]',
    },
    {
      frame:
        'bg-[#F9FBFD] dark:bg-[#161A22] border-[#D5DEE9] dark:border-[#272E3E] rounded-[4px]',
      header:
        'bg-[#EDF2F7] dark:bg-[#1D222E] text-slate-700 dark:text-slate-300 border-b border-[#E1E7F0] dark:border-[#262D3D]',
    },
    {
      frame:
        'bg-white/95 dark:bg-[#191E28] border-[#DCE4EE] dark:border-[#293042] rounded-[4px]',
      header:
        'bg-[#F4F7FA] dark:bg-[#212736] text-slate-600 dark:text-slate-300 border-b border-[#E5EAF2] dark:border-[#293042]',
    },
  ];
  return depthStyles[(depth - 1) % depthStyles.length];
}

function getLeafStyle(node: DiskNode, colorMode: ColorMode, isSelected: boolean): string {
  const ring = isSelected
    ? 'ring-2 ring-indigo-600 dark:ring-indigo-400 shadow-xs z-20'
    : '';
  if (colorMode === 'classic') {
    const base = node.isDir
      ? 'bg-[#E6EAF4] hover:bg-[#DAE0EE] border-[#C5CEE2] text-[#283552] dark:bg-[#252B3D] dark:hover:bg-[#2D344A] dark:border-[#37415C] dark:text-[#DCE4F5]'
      : 'bg-[#DFECFF] hover:bg-[#CFE2FF] border-[#B8D2FA] text-[#193B7A] dark:bg-[#1C3152] dark:hover:bg-[#223B63] dark:border-[#2E4D7D] dark:text-[#DBEAFE]';
    return `${base} ${ring}`;
  }

  const meta = CATEGORY_META[node.category] ?? CATEGORY_META.other;
  return `${meta.tileClass} ${ring}`;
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
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 960, h: 600 });

  useEffect(() => {
    const el = stageRef.current;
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
      const padInset = r.depth === 1 ? 2 : 1;
      const left = Math.round(r.x) + padInset;
      const top = Math.round(r.y) + padInset;
      const width = Math.max(2, Math.round(r.w) - padInset * 2);
      const height = Math.max(2, Math.round(r.h) - padInset * 2);

      if (hasExpandedChildren) {
        const headerH = r.depth === 1 ? 22 : r.depth === 2 ? 20 : 18;
        const containerStyle = getDirectoryContainerStyle(r.depth);
        const radiusClass = r.depth === 1 ? 'rounded-[6px]' : 'rounded-[4px]';

        return (
          <React.Fragment key={r.node.id}>
            <div
              style={{ left, top, width, height }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectNode(r.node);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onDrillDown(r.node);
              }}
              className={`absolute border overflow-hidden ${containerStyle.frame}`}
            >
              <div
                style={{ height: headerH }}
                className={`group w-full flex items-stretch ${containerStyle.header}`}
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
                  title={`${r.node.path} (${formatBytes(r.node.size)}) — 双击下钻`}
                  aria-label={`${r.node.name}，大小 ${formatBytes(r.node.size)}`}
                  className="flex-1 min-w-0 px-2 flex items-center justify-between gap-1.5 text-left hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    {width > 72 && (
                      <Folder
                        className="w-3 h-3 shrink-0 text-slate-400 dark:text-slate-400"
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-[11px] font-semibold tracking-[-0.01em] truncate">
                      {r.node.name}
                    </span>
                  </span>
                  {width > 130 && (
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {formatBytes(r.node.size)}
                    </span>
                  )}
                </button>
                {width > 110 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDrillDown(r.node);
                    }}
                    aria-label={`进入 ${r.node.name}`}
                    title={`进入 ${r.node.name}，继续向下透视 ${maxDepth} 层`}
                    className="px-1.5 flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
                  >
                    <ChevronRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            {renderRectTree(r.childrenRects)}
            {isSelected && (
              <div
                style={{ left, top, width, height }}
                aria-hidden="true"
                className={`absolute pointer-events-none ${radiusClass} ring-2 ring-indigo-600 dark:ring-indigo-400 z-30`}
              />
            )}
          </React.Fragment>
        );
      }

      const showTitle = width >= 46 && height >= 20;
      const showSize = width >= 66 && height >= 38;
      const showPercent = width >= 120 && height >= 58;
      const canDrillCollapsedDir =
        r.node.isDir &&
        (Boolean(r.node.hasMoreChildren) ||
          (r.node.children?.length ?? 0) > 0 ||
          r.node.size > 0);
      const showDirDrillButton = canDrillCollapsedDir && width >= 74 && height >= 26;

      if (canDrillCollapsedDir) {
        return (
          <div
            key={r.node.id}
            style={{ left, top, width, height }}
            className={`group absolute border rounded-[4px] overflow-hidden transition-colors ${getLeafStyle(
              r.node,
              colorMode,
              isSelected
            )}`}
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
              title={`${r.node.path} · ${formatBytes(r.node.size)} (${r.percentOfView.toFixed(1)}%) — 双击进入，继续透视下 ${maxDepth} 层`}
              aria-label={`${r.node.name}，文件夹，大小 ${formatBytes(r.node.size)}，双击进入继续透视`}
              className="w-full h-full px-2 py-1.5 flex flex-col justify-between text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {showTitle && (
                <div className={`w-full min-w-0 ${showDirDrillButton ? 'pr-5' : ''}`}>
                  <div className="flex items-center gap-1 min-w-0">
                    <Folder className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                    <span className="text-[11px] font-semibold leading-snug truncate">
                      {r.node.name}
                    </span>
                  </div>
                  {showSize && (
                    <div className="text-[10px] font-mono tabular-nums opacity-75 truncate mt-0.5">
                      {formatBytes(r.node.size)}
                    </div>
                  )}
                </div>
              )}
              {showPercent && (
                <div className="w-full flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums opacity-70">
                  <span className="truncate">继续透视 +{maxDepth} 层</span>
                  <span className="shrink-0">{r.percentOfView.toFixed(1)}%</span>
                </div>
              )}
            </button>

            {showDirDrillButton && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDrillDown(r.node);
                }}
                aria-label={`进入 ${r.node.name}`}
                title={`进入 ${r.node.name}，继续向下透视 ${maxDepth} 层`}
                className="absolute top-1 right-1 w-5 h-5 rounded flex items-center justify-center bg-black/[0.06] hover:bg-black/[0.14] dark:bg-white/[0.1] dark:hover:bg-white/[0.2] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
              >
                <ChevronRight className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
        );
      }

      return (
        <button
          key={r.node.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectNode(r.node);
          }}
          title={`${r.node.path} · ${formatBytes(r.node.size)} (${r.percentOfView.toFixed(1)}%)`}
          aria-label={`${r.node.name}，大小 ${formatBytes(r.node.size)}`}
          style={{ left, top, width, height }}
          className={`absolute border rounded-[4px] px-2 py-1.5 flex flex-col justify-between text-left overflow-hidden transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${getLeafStyle(
            r.node,
            colorMode,
            isSelected
          )}`}
        >
          {showTitle && (
            <div className="w-full min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-[11px] font-semibold leading-snug truncate">
                  {r.node.name}
                </span>
              </div>
              {showSize && (
                <div className="text-[10px] font-mono tabular-nums opacity-75 truncate mt-0.5">
                  {formatBytes(r.node.size)}
                </div>
              )}
            </div>
          )}
          {showPercent && (
            <div className="self-end text-[10px] font-mono tabular-nums opacity-65">
              {r.percentOfView.toFixed(1)}%
            </div>
          )}
        </button>
      );
    });
  };

  return (
    <div
      data-testid="treemap-viewport"
      className="flex-1 w-full min-h-[380px] p-2 bg-[#E9EDF3] dark:bg-[#111319] overflow-hidden select-none flex"
    >
      <div ref={stageRef} className="relative flex-1 w-full h-full overflow-hidden">
        {viewRoot.size === 0 || rects.length === 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center rounded-lg bg-white/80 dark:bg-[#181C25] border border-slate-200/80 dark:border-[#262C3A]">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              没有匹配当前过滤条件的文件
            </p>
            {onResetFilter && (
              <button
                type="button"
                onClick={onResetFilter}
                className="mt-3 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 transition-opacity cursor-pointer"
              >
                清除过滤条件
              </button>
            )}
          </div>
        ) : (
          renderRectTree(rects)
        )}
      </div>
    </div>
  );
};
