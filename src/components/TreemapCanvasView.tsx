import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Folder, Flame, Trash2, TrendingUp } from 'lucide-react';
import { ColorMode, DiskNode, FileCategory, TreemapRect } from '../types/disk';
import { CATEGORY_META } from '../utils/categoryPalette';
import { isProtectedSystemPathClient } from '../utils/devCacheHelpers';
import { formatBytes } from '../utils/filterParser';
import { computeSquarifiedTreemap } from '../utils/treemapEngine';
import { FileTypeIcon } from './FileTypeIcon';

interface TreemapCanvasViewProps {
  viewRoot: DiskNode;
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  locatedNodeId: string | null;
  maxDepth: number;
  colorMode: ColorMode;
  isNativeTauri?: boolean;
  multiSelectedPaths: Set<string>;
  multiSelectedNodes: DiskNode[];
  deltaByPath?: Record<string, number> | null;
  onSelectNode: (node: DiskNode) => void;
  onHoverNode: (node: DiskNode | null) => void;
  onDrillDown: (node: DiskNode) => void;
  onContextMenuNode: (e: React.MouseEvent, node: DiskNode) => void;
  onToggleMultiSelect: (node: DiskNode) => void;
  onClearMultiSelect: () => void;
  onBatchMoveToTrash: (nodes: DiskNode[]) => Promise<void>;
  onBatchPermanentDelete?: (nodes: DiskNode[]) => Promise<void>;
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

function getTileRingClass(
  isSelected: boolean,
  isMultiSelected: boolean,
  isHovered: boolean,
  isLocated: boolean
): string {
  if (isLocated) {
    return 'animate-locate-pulse ring-2 ring-indigo-600 dark:ring-indigo-400 z-30';
  }
  if (isMultiSelected) {
    return 'ring-2 ring-indigo-600 dark:ring-indigo-400 shadow-xs z-20';
  }
  if (isSelected) {
    return 'ring-2 ring-indigo-600 dark:ring-indigo-400 shadow-xs z-20';
  }
  if (isHovered) {
    return 'ring-2 ring-sky-500/80 dark:ring-sky-400/80 z-20';
  }
  return '';
}

function getCollapsedDirStyle(
  node: DiskNode,
  colorMode: ColorMode,
  ring: string
): string {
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

function getLeafFileStyle(
  node: DiskNode,
  colorMode: ColorMode,
  ring: string
): string {
  if (colorMode === 'classic') {
    return `bg-[#EAF3FF] border-[#BDD6FA] text-[#193B7A] dark:bg-[#1A2D4A] dark:border-[#2C4B78] dark:text-[#DBEAFE] ${ring}`;
  }
  const base = FILE_STATIC_SURFACE[node.category] ?? FILE_STATIC_SURFACE.other;
  return `${base} ${ring}`;
}

interface TreemapTileProps {
  rect: TreemapRect;
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  locatedNodeId: string | null;
  multiSelectedPaths: Set<string>;
  deltaByPath?: Record<string, number> | null;
  maxDepth: number;
  colorMode: ColorMode;
  onSelectOrToggle: (e: React.MouseEvent, node: DiskNode) => void;
  onHoverEnter: (e: React.MouseEvent, rect: TreemapRect) => void;
  onHoverMove: (e: React.MouseEvent) => void;
  onHoverLeave: () => void;
  onDrillDown: (node: DiskNode) => void;
  onContextMenu: (e: React.MouseEvent, node: DiskNode) => void;
}

function containsNodeId(rect: TreemapRect, targetId: string | null): boolean {
  if (!targetId) return false;
  if (rect.node.id === targetId) return true;
  for (const child of rect.childrenRects) {
    if (containsNodeId(child, targetId)) return true;
  }
  return false;
}

const TreemapTile: React.FC<TreemapTileProps> = React.memo(
  ({
    rect: r,
    selectedNodeId,
    hoveredNodeId,
    locatedNodeId,
    multiSelectedPaths,
    deltaByPath,
    maxDepth,
    colorMode,
    onSelectOrToggle,
    onHoverEnter,
    onHoverMove,
    onHoverLeave,
    onDrillDown,
    onContextMenu,
  }) => {
    const isSelected = selectedNodeId === r.node.id;
    const isHovered = hoveredNodeId === r.node.id;
    const isLocated = locatedNodeId === r.node.id;
    const isMultiSelected = multiSelectedPaths.has(r.node.path);
    const deltaBytes = deltaByPath?.[r.node.path] ?? 0;
    const showGrowthBadge = deltaBytes >= 100 * 1024 * 1024;
    const hasExpandedChildren = r.childrenRects.length > 0;
    const padInset = r.depth === 1 ? 2 : 1;
    const left = Math.round(r.x) + padInset;
    const top = Math.round(r.y) + padInset;
    const width = Math.max(2, Math.round(r.w) - padInset * 2);
    const height = Math.max(2, Math.round(r.h) - padInset * 2);

    const ringClass = getTileRingClass(isSelected, isMultiSelected, isHovered, isLocated);

    if (hasExpandedChildren) {
      const headerH = r.depth === 1 ? 22 : r.depth === 2 ? 20 : 18;
      const containerStyle = getDirectoryContainerStyle(r.depth);
      const radiusClass = r.depth === 1 ? 'rounded-[6px]' : 'rounded-[4px]';

      return (
        <>
          <div
            style={{ left, top, width, height }}
            onClick={(e) => onSelectOrToggle(e, r.node)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onDrillDown(r.node);
            }}
            onContextMenu={(e) => onContextMenu(e, r.node)}
            data-node-kind="dir"
            data-node-path={r.node.path}
            className={`absolute border overflow-hidden ${containerStyle.frame}`}
          >
            <div
              style={{ height: headerH }}
              onMouseEnter={(e) => onHoverEnter(e, r)}
              onMouseMove={onHoverMove}
              onMouseLeave={onHoverLeave}
              className={`group w-full flex items-stretch ${containerStyle.header}`}
            >
              <button
                type="button"
                onClick={(e) => onSelectOrToggle(e, r.node)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onDrillDown(r.node);
                }}
                onContextMenu={(e) => onContextMenu(e, r.node)}
                aria-label={`${r.node.name}，大小 ${formatBytes(r.node.size)}`}
                className="flex-1 min-w-0 px-2 flex items-center justify-between gap-1.5 text-left hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {isMultiSelected && (
                    <span className="w-3.5 h-3.5 rounded bg-indigo-600 text-white flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5" aria-hidden="true" />
                    </span>
                  )}
                  {!isMultiSelected && width > 72 && (
                    <Folder
                      className="w-3 h-3 shrink-0 text-amber-500/90 dark:text-amber-400/90"
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-[11px] font-semibold tracking-[-0.01em] truncate">
                    {r.node.name}
                  </span>
                  {showGrowthBadge && width > 180 && (
                    <span className="inline-flex items-center gap-0.5 px-1 py-px rounded text-[9px] font-mono font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400 shrink-0">
                      <TrendingUp className="w-2.5 h-2.5" aria-hidden="true" />
                      +{formatBytes(deltaBytes, 0)}
                    </span>
                  )}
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
                  onContextMenu={(e) => onContextMenu(e, r.node)}
                  aria-label={`进入 ${r.node.name}`}
                  title={`进入 ${r.node.name}，继续向下透视 ${maxDepth} 层`}
                  className="px-1.5 flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
                >
                  <ChevronRight className="w-3 h-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          {r.childrenRects.map((childRect) => (
            <TreemapTile
              key={childRect.node.id}
              rect={childRect}
              selectedNodeId={selectedNodeId}
              hoveredNodeId={hoveredNodeId}
              locatedNodeId={locatedNodeId}
              multiSelectedPaths={multiSelectedPaths}
              deltaByPath={deltaByPath}
              maxDepth={maxDepth}
              colorMode={colorMode}
              onSelectOrToggle={onSelectOrToggle}
              onHoverEnter={onHoverEnter}
              onHoverMove={onHoverMove}
              onHoverLeave={onHoverLeave}
              onDrillDown={onDrillDown}
              onContextMenu={onContextMenu}
            />
          ))}
          {(isSelected || isMultiSelected || isHovered || isLocated) && (
            <div
              style={{ left, top, width, height }}
              aria-hidden="true"
              className={`absolute pointer-events-none ${radiusClass} ${ringClass}`}
            />
          )}
        </>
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
          style={{ left, top, width, height }}
          onContextMenu={(e) => onContextMenu(e, r.node)}
          onMouseEnter={(e) => onHoverEnter(e, r)}
          onMouseMove={onHoverMove}
          onMouseLeave={onHoverLeave}
          data-node-kind="dir"
          data-node-path={r.node.path}
          className={`group absolute border rounded-[4px] overflow-hidden transition-colors ${getCollapsedDirStyle(
            r.node,
            colorMode,
            ringClass
          )}`}
        >
          <button
            type="button"
            onClick={(e) => onSelectOrToggle(e, r.node)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onDrillDown(r.node);
            }}
            onContextMenu={(e) => onContextMenu(e, r.node)}
            aria-label={`${r.node.name}，文件夹，大小 ${formatBytes(r.node.size)}，双击进入继续透视`}
            className="w-full h-full px-2 py-1.5 flex flex-col justify-between text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {showTitle && (
              <div className={`w-full min-w-0 ${showDirDrillButton ? 'pr-5' : ''}`}>
                <div className="flex items-center gap-1 min-w-0">
                  {isMultiSelected ? (
                    <span className="w-3.5 h-3.5 rounded bg-indigo-600 text-white flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5" aria-hidden="true" />
                    </span>
                  ) : (
                    <Folder className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
                  )}
                  <span className="text-[11px] font-semibold leading-snug truncate">
                    {r.node.name}
                  </span>
                </div>
                {showSize && (
                  <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums opacity-75 truncate mt-0.5">
                    <span>{formatBytes(r.node.size)}</span>
                    {showGrowthBadge && (
                      <span className="text-rose-600 dark:text-rose-400 font-semibold">
                        +{formatBytes(deltaBytes, 0)}
                      </span>
                    )}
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
              onContextMenu={(e) => onContextMenu(e, r.node)}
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

    const isSpaciousFile = width >= 116 && height >= 108;
    const isMediumFile = !isSpaciousFile && width >= 68 && height >= 42;
    const isCompactFile = !isSpaciousFile && !isMediumFile && width >= 44 && height >= 20;
    const isIconOnlyFile =
      !isSpaciousFile && !isMediumFile && !isCompactFile && width >= 18 && height >= 18;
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
        role="group"
        tabIndex={0}
        data-node-kind="file"
        data-node-path={r.node.path}
        data-file-name={r.node.name}
        onClick={(e) => onSelectOrToggle(e, r.node)}
        onMouseEnter={(e) => onHoverEnter(e, r)}
        onMouseMove={onHoverMove}
        onMouseLeave={onHoverLeave}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectOrToggle(e as unknown as React.MouseEvent, r.node);
          }
        }}
        onContextMenu={(e) => onContextMenu(e, r.node)}
        aria-label={`${r.node.name}，文件，大小 ${formatBytes(r.node.size)}`}
        style={{ left, top, width, height }}
        className={`absolute border rounded-[4px] overflow-hidden cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${getLeafFileStyle(
          r.node,
          colorMode,
          ringClass
        )}`}
      >
        {isMultiSelected && width >= 24 && height >= 24 && (
          <span
            aria-hidden="true"
            className="absolute top-1 left-1 w-4 h-4 rounded bg-indigo-600 text-white flex items-center justify-center shadow-xs z-10"
          >
            <Check className="w-2.5 h-2.5" />
          </span>
        )}

        {isSpaciousFile ? (
          <div className="w-full h-full px-2.5 py-1.5 flex flex-col items-center justify-between text-center">
            <div className="w-full flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums opacity-65 shrink-0">
              <span className={`truncate uppercase ${isMultiSelected ? 'pl-5' : ''}`}>
                {r.node.extension || 'FILE'}
              </span>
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
                Ctrl/Cmd+点击多选 · 右键打开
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
  },
  (prev, next) => {
    if (
      prev.rect !== next.rect ||
      prev.colorMode !== next.colorMode ||
      prev.maxDepth !== next.maxDepth ||
      prev.multiSelectedPaths !== next.multiSelectedPaths ||
      prev.deltaByPath !== next.deltaByPath ||
      prev.onSelectOrToggle !== next.onSelectOrToggle ||
      prev.onHoverEnter !== next.onHoverEnter ||
      prev.onHoverMove !== next.onHoverMove ||
      prev.onHoverLeave !== next.onHoverLeave ||
      prev.onDrillDown !== next.onDrillDown ||
      prev.onContextMenu !== next.onContextMenu
    ) {
      return false;
    }

    const selChanged =
      prev.selectedNodeId !== next.selectedNodeId &&
      (containsNodeId(prev.rect, prev.selectedNodeId) ||
        containsNodeId(next.rect, next.selectedNodeId));
    const hovChanged =
      prev.hoveredNodeId !== next.hoveredNodeId &&
      (containsNodeId(prev.rect, prev.hoveredNodeId) ||
        containsNodeId(next.rect, next.hoveredNodeId));
    const locChanged =
      prev.locatedNodeId !== next.locatedNodeId &&
      (containsNodeId(prev.rect, prev.locatedNodeId) ||
        containsNodeId(next.rect, next.locatedNodeId));

    return !selChanged && !hovChanged && !locChanged;
  }
);

export const TreemapCanvasView: React.FC<TreemapCanvasViewProps> = ({
  viewRoot,
  selectedNodeId,
  hoveredNodeId,
  locatedNodeId,
  maxDepth,
  colorMode,
  isNativeTauri = false,
  multiSelectedPaths,
  multiSelectedNodes,
  deltaByPath,
  onSelectNode,
  onHoverNode,
  onDrillDown,
  onContextMenuNode,
  onToggleMultiSelect,
  onClearMultiSelect,
  onBatchMoveToTrash,
  onBatchPermanentDelete,
  onResetFilter,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 960, h: 600 });
  const [tooltip, setTooltip] = useState<{
    rect: TreemapRect;
    x: number;
    y: number;
  } | null>(null);
  const [confirmMode, setConfirmMode] = useState<'trash' | 'permanent' | null>(null);

  useEffect(() => {
    setConfirmMode(null);
  }, [multiSelectedPaths]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.floor(rect.width);
      const nextH = Math.floor(rect.height);
      if (nextW > 20 && nextH > 20) {
        setSize((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
      }
    };

    const scheduleMeasure = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        measure();
      });
    };

    measure();
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const rects = useMemo(() => {
    return computeSquarifiedTreemap(viewRoot, size.w, size.h, {
      maxDepth,
      minRectSizePx: 8,
    });
  }, [viewRoot, size.w, size.h, maxDepth]);

  const handleSelectOrToggle = useCallback(
    (e: React.MouseEvent, node: DiskNode) => {
      e.stopPropagation();
      if ((e.ctrlKey || e.metaKey) && !node.id.startsWith('agg-') && !isProtectedSystemPathClient(node.path)) {
        onToggleMultiSelect(node);
        onSelectNode(node);
        return;
      }
      onSelectNode(node);
    },
    [onSelectNode, onToggleMultiSelect]
  );

  const handleHoverEnter = useCallback(
    (e: React.MouseEvent, rect: TreemapRect) => {
      e.stopPropagation();
      onHoverNode(rect.node);
      setTooltip({ rect, x: e.clientX, y: e.clientY });
    },
    [onHoverNode]
  );

  const handleHoverMove = useCallback((e: React.MouseEvent) => {
    setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
  }, []);

  const handleHoverLeave = useCallback(() => {
    onHoverNode(null);
    setTooltip(null);
  }, [onHoverNode]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, node: DiskNode) => {
      e.preventDefault();
      e.stopPropagation();
      setTooltip(null);
      onSelectNode(node);
      onContextMenuNode(e, node);
    },
    [onContextMenuNode, onSelectNode]
  );

  const multiTotalBytes = useMemo(
    () => multiSelectedNodes.reduce((sum, n) => sum + n.size, 0),
    [multiSelectedNodes]
  );

  // Clamp tooltip inside viewport
  const tooltipPos = useMemo(() => {
    if (!tooltip) return null;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const tipW = 290;
    const tipH = 112;
    const x = tooltip.x + 16 + tipW > vw ? Math.max(12, tooltip.x - tipW - 14) : tooltip.x + 16;
    const y = tooltip.y + 18 + tipH > vh ? Math.max(12, tooltip.y - tipH - 12) : tooltip.y + 18;
    return { x, y };
  }, [tooltip]);

  return (
    <div
      data-testid="treemap-viewport"
      className="relative flex-1 w-full min-h-[380px] bg-[#E9EDF3] dark:bg-[#111319] overflow-hidden select-none flex flex-col"
    >
      <div className="flex-1 w-full p-2 overflow-hidden flex">
        <div
          key={viewRoot.path}
          ref={stageRef}
          onMouseLeave={handleHoverLeave}
          className="relative flex-1 w-full h-full overflow-hidden animate-treemap-enter"
        >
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
            rects.map((rect) => (
              <TreemapTile
                key={rect.node.id}
                rect={rect}
                selectedNodeId={selectedNodeId}
                hoveredNodeId={hoveredNodeId}
                locatedNodeId={locatedNodeId}
                multiSelectedPaths={multiSelectedPaths}
                deltaByPath={deltaByPath}
                maxDepth={maxDepth}
                colorMode={colorMode}
                onSelectOrToggle={handleSelectOrToggle}
                onHoverEnter={handleHoverEnter}
                onHoverMove={handleHoverMove}
                onHoverLeave={handleHoverLeave}
                onDrillDown={onDrillDown}
                onContextMenu={handleContextMenu}
              />
            ))
          )}
        </div>
      </div>

      {/* Floating Multi-Select Batch Action Bar for Treemap Ctrl/Cmd+Click */}
      {multiSelectedNodes.length > 0 && (
        <div
          data-testid="treemap-batch-bar"
          className="px-4 py-2 border-t border-slate-200/90 dark:border-[#2A3142] bg-white/95 dark:bg-[#191E2A]/95 backdrop-blur-xs flex items-center justify-between gap-3 text-xs shrink-0"
        >
          <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
            树图已多选 <strong>{multiSelectedNodes.length}</strong> 项 · 预计释放{' '}
            <strong className="text-indigo-600 dark:text-indigo-400">
              {formatBytes(multiTotalBytes)}
            </strong>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClearMultiSelect}
              className="h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#323A4C] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252C3D] cursor-pointer"
            >
              取消选择
            </button>

            {confirmMode === 'trash' ? (
              <button
                type="button"
                onClick={async () => {
                  await onBatchMoveToTrash(multiSelectedNodes);
                  setConfirmMode(null);
                  onClearMultiSelect();
                }}
                className="h-7 px-3 text-xs font-semibold rounded-md bg-rose-700 hover:bg-rose-600 text-white cursor-pointer"
              >
                确认释放 {formatBytes(multiTotalBytes)}
              </button>
            ) : confirmMode === 'permanent' && onBatchPermanentDelete ? (
              <button
                type="button"
                onClick={async () => {
                  await onBatchPermanentDelete(multiSelectedNodes);
                  setConfirmMode(null);
                  onClearMultiSelect();
                }}
                className="h-7 px-3 text-xs font-semibold rounded-md bg-red-800 hover:bg-red-700 text-white cursor-pointer"
              >
                确认彻底删除（不可恢复）
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmMode('trash')}
                  className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isNativeTauri ? '批量移入回收站' : '批量移除 (预览模拟)'}</span>
                </button>
                {onBatchPermanentDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmMode('permanent')}
                    title="绕过回收站直接永久删除，适合超大镜像或外接移动硬盘"
                    className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium rounded-md border border-rose-200 dark:border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>永久删除</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Cursor-Following Floating Info Tooltip */}
      {tooltip && tooltipPos && (
        <div
          data-testid="treemap-tooltip"
          style={{ left: tooltipPos.x, top: tooltipPos.y }}
          className="fixed z-50 pointer-events-none w-[285px] rounded-lg border border-slate-200/90 dark:border-[#323B4F] bg-white/96 dark:bg-[#1A1F2B]/96 backdrop-blur-md shadow-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold truncate">{tooltip.rect.node.name}</span>
            <span className="font-mono font-bold tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
              {formatBytes(tooltip.rect.node.size)}
            </span>
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
            {tooltip.rect.node.path}
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-[#272F40] flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-[2px] ${
                  (CATEGORY_META[tooltip.rect.node.category] ?? CATEGORY_META.other).swatchClass
                }`}
              />
              <span>
                {tooltip.rect.node.isDir
                  ? `文件夹 · ${tooltip.rect.node.fileCount.toLocaleString()} 文件`
                  : `${(CATEGORY_META[tooltip.rect.node.category] ?? CATEGORY_META.other).shortLabel} · ${
                      tooltip.rect.node.modifiedDaysAgo === 0
                        ? '今日'
                        : `${tooltip.rect.node.modifiedDaysAgo}天前`
                    }`}
              </span>
            </span>
            <span>占比 {tooltip.rect.percentOfView.toFixed(1)}%</span>
          </div>
          {(deltaByPath?.[tooltip.rect.node.path] ?? 0) >= 100 * 1024 * 1024 && (
            <div className="mt-1 text-[10px] font-mono font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
              <TrendingUp className="w-3 h-3" aria-hidden="true" />
              <span>较基线增长 +{formatBytes(deltaByPath![tooltip.rect.node.path])}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
