import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Folder } from 'lucide-react';
import { ColorMode, DiskNode, FileCategory, TreemapRect } from '../types/disk';
import { CATEGORY_META } from '../utils/categoryPalette';
import { formatBytes } from '../utils/filterParser';
import { computeSquarifiedTreemap } from '../utils/treemapEngine';
import { FileTypeIcon } from './FileTypeIcon';

interface TreemapCanvasViewProps {
  viewRoot: DiskNode;
  selectedNodeId: string | null;
  maxDepth: number;
  colorMode: ColorMode;
  onSelectNode: (node: DiskNode) => void;
  onDrillDown: (node: DiskNode) => void;
  onContextMenuNode: (e: React.MouseEvent, node: DiskNode) => void;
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

function getCollapsedDirStyle(node: DiskNode, colorMode: ColorMode, isSelected: boolean): string {
  const ring = isSelected
    ? 'ring-2 ring-indigo-600 dark:ring-indigo-400 shadow-xs z-20'
    : '';
  if (colorMode === 'classic') {
    return `bg-[#E6EAF4] hover:bg-[#DAE0EE] border-[#C5CEE2] text-[#283552] dark:bg-[#252B3D] dark:hover:bg-[#2D344A] dark:border-[#37415C] dark:text-[#DCE4F5] ${ring}`;
  }
  const meta = CATEGORY_META[node.category] ?? CATEGORY_META.other;
  return `${meta.tileClass} ${ring}`;
}

const FILE_STATIC_SURFACE: Record<FileCategory, string> = {
  media:
    'bg-[#EFF2FF] border-[#C7D2FE] text-[#272D6B] dark:bg-[#1D223A] dark:border-[#343C66] dark:text-[#E0E7FF]',
  archive:
    'bg-[#FFF8EB] border-[#FDE0A6] text-[#6B3B0A] dark:bg-[#2D2316] dark:border-[#574122] dark:text-[#FEF3C7]',
  code:
    'bg-[#ECFAFC] border-[#A5E5EE] text-[#114B59] dark:bg-[#152A30] dark:border-[#244E59] dark:text-[#CCFBF1]',
  system:
    'bg-[#F3F5F8] border-[#CBD5E1] text-[#334155] dark:bg-[#1F2430] dark:border-[#353E52] dark:text-[#E2E8F0]',
  document:
    'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A] dark:bg-[#18263C] dark:border-[#2A426B] dark:text-[#DBEAFE]',
  other:
    'bg-[#F8FAFC] border-[#D8E0EA] text-[#334155] dark:bg-[#1E232E] dark:border-[#323A4C] dark:text-[#E2E8F0]',
};

/**
 * Non-drillable leaf file tile surface (no clickable-button hover darkening so users
 * clearly see this is a terminal file rather than a folder they can click deeper into).
 */
function getLeafFileStyle(node: DiskNode, colorMode: ColorMode, isSelected: boolean): string {
  const ring = isSelected
    ? 'ring-2 ring-indigo-600 dark:ring-indigo-400 shadow-xs z-20'
    : '';
  if (colorMode === 'classic') {
    return `bg-[#EAF3FF] border-[#BDD6FA] text-[#193B7A] dark:bg-[#1A2D4A] dark:border-[#2C4B78] dark:text-[#DBEAFE] ${ring}`;
  }
  const base = FILE_STATIC_SURFACE[node.category] ?? FILE_STATIC_SURFACE.other;
  return `${base} ${ring}`;
}

export const TreemapCanvasView: React.FC<TreemapCanvasViewProps> = ({
  viewRoot,
  selectedNodeId,
  maxDepth,
  colorMode,
  onSelectNode,
  onDrillDown,
  onContextMenuNode,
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

  const handleContextMenu = (e: React.MouseEvent, node: DiskNode) => {
    e.preventDefault();
    e.stopPropagation();
    onSelectNode(node);
    onContextMenuNode(e, node);
  };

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
              onContextMenu={(e) => handleContextMenu(e, r.node)}
              data-node-kind="dir"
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
                  onContextMenu={(e) => handleContextMenu(e, r.node)}
                  title={`${r.node.path} (${formatBytes(r.node.size)}) — 双击下钻 · 右键打开`}
                  aria-label={`${r.node.name}，大小 ${formatBytes(r.node.size)}`}
                  className="flex-1 min-w-0 px-2 flex items-center justify-between gap-1.5 text-left hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    {width > 72 && (
                      <Folder
                        className="w-3 h-3 shrink-0 text-amber-500/90 dark:text-amber-400/90"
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
                    onContextMenu={(e) => handleContextMenu(e, r.node)}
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
            onContextMenu={(e) => handleContextMenu(e, r.node)}
            data-node-kind="dir"
            className={`group absolute border rounded-[4px] overflow-hidden transition-colors ${getCollapsedDirStyle(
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
              onContextMenu={(e) => handleContextMenu(e, r.node)}
              title={`${r.node.path} · ${formatBytes(r.node.size)} (${r.percentOfView.toFixed(1)}%) — 双击进入，右键打开`}
              aria-label={`${r.node.name}，文件夹，大小 ${formatBytes(r.node.size)}，双击进入继续透视`}
              className="w-full h-full px-2 py-1.5 flex flex-col justify-between text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {showTitle && (
                <div className={`w-full min-w-0 ${showDirDrillButton ? 'pr-5' : ''}`}>
                  <div className="flex items-center gap-1 min-w-0">
                    <Folder className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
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
                onContextMenu={(e) => handleContextMenu(e, r.node)}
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

      // Leaf File Tile (Non-directory): display rich multi-color file SVG directly,
      // with cursor-default and non-drillable visual affordance (right-click to open/reveal).
      const isSpaciousFile = width >= 116 && height >= 108;
      const isMediumFile = !isSpaciousFile && width >= 68 && height >= 42;
      const isCompactFile = !isSpaciousFile && !isMediumFile && width >= 44 && height >= 20;
      const isIconOnlyFile = !isSpaciousFile && !isMediumFile && !isCompactFile && width >= 18 && height >= 18;
      const heroIconSize =
        width >= 360 && height >= 260
          ? 68
          : width >= 220 && height >= 165
            ? 50
            : width >= 150 && height >= 128
              ? 40
              : 32;

      return (
        <div
          key={r.node.id}
          role="group"
          tabIndex={0}
          data-node-kind="file"
          data-file-name={r.node.name}
          onClick={(e) => {
            e.stopPropagation();
            onSelectNode(r.node);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectNode(r.node);
            }
          }}
          onContextMenu={(e) => handleContextMenu(e, r.node)}
          title={`${r.node.path} · ${formatBytes(r.node.size)} (${r.percentOfView.toFixed(1)}%) — 右键打开文件或所在目录`}
          aria-label={`${r.node.name}，文件，大小 ${formatBytes(r.node.size)}`}
          style={{ left, top, width, height }}
          className={`absolute border rounded-[4px] overflow-hidden cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${getLeafFileStyle(
            r.node,
            colorMode,
            isSelected
          )}`}
        >
          {isSpaciousFile ? (
            <div className="w-full h-full px-2.5 py-1.5 flex flex-col items-center justify-between text-center">
              <div className="w-full flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums opacity-65 shrink-0">
                <span className="truncate uppercase">{r.node.extension || 'FILE'}</span>
                <span className="shrink-0">{r.percentOfView.toFixed(1)}%</span>
              </div>

              <div className="flex flex-col items-center justify-center min-w-0 max-w-full my-auto">
                <FileTypeIcon
                  extension={r.node.extension}
                  category={r.node.category}
                  fileName={r.node.name}
                  size={heroIconSize}
                  className="shrink-0 drop-shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                />
                <div className="mt-1 text-[11px] font-semibold leading-snug truncate max-w-full px-1">
                  {r.node.name}
                </div>
                <div className="text-[10px] font-mono tabular-nums opacity-75 truncate">
                  {formatBytes(r.node.size)}
                </div>
              </div>

              {height >= 142 && (
                <div className="text-[10px] opacity-55 truncate max-w-full shrink-0">
                  右键打开文件 / 目录
                </div>
              )}
            </div>
          ) : isMediumFile ? (
            <div className="w-full h-full px-2 py-1.5 flex items-center gap-2 min-w-0">
              <FileTypeIcon
                extension={r.node.extension}
                category={r.node.category}
                fileName={r.node.name}
                size={height >= 64 ? 28 : 22}
                className="shrink-0"
              />
              <div className="min-w-0 flex-1 text-left">
                <div className="text-[11px] font-semibold leading-snug truncate">
                  {r.node.name}
                </div>
                <div className="text-[10px] font-mono tabular-nums opacity-75 truncate">
                  {formatBytes(r.node.size)}
                  {width >= 120 ? ` · ${r.percentOfView.toFixed(1)}%` : ''}
                </div>
              </div>
            </div>
          ) : isCompactFile ? (
            <div className="w-full h-full px-1.5 flex items-center gap-1 min-w-0">
              <FileTypeIcon
                extension={r.node.extension}
                category={r.node.category}
                fileName={r.node.name}
                size={15}
                className="shrink-0"
              />
              <span className="text-[10px] font-semibold truncate">{r.node.name}</span>
            </div>
          ) : isIconOnlyFile ? (
            <div className="w-full h-full flex items-center justify-center">
              <FileTypeIcon
                extension={r.node.extension}
                category={r.node.category}
                fileName={r.node.name}
                size={Math.min(18, Math.max(12, Math.min(width, height) - 4))}
                className="shrink-0"
              />
            </div>
          ) : null}
        </div>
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
