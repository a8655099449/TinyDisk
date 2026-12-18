import React from 'react';
import { Loader2, Square } from 'lucide-react';
import { ScanProgressPayload } from '../types/disk';
import { formatBytes } from '../utils/filterParser';
import { computeScanProgressPercent } from '../utils/scanProgress';

interface ScanProgressBarProps {
  progress: ScanProgressPayload | null;
  variant?: 'banner' | 'card';
  onCancel?: () => void;
}

export const ScanProgressBar: React.FC<ScanProgressBarProps> = ({
  progress,
  variant = 'banner',
  onCancel,
}) => {
  const filesScanned = progress?.filesScanned ?? 0;
  const bytesScanned = progress?.bytesScanned ?? 0;
  const estimatedTotal = progress?.estimatedTotalBytes ?? 0;
  const skippedDirs = progress?.skippedDirs ?? 0;
  const permissionDeniedDirs = progress?.permissionDeniedDirs ?? 0;
  const currentPath = progress?.currentPath ?? '';

  const percent =
    progress?.progressPercent !== undefined
      ? Math.min(100, Math.max(0, Math.round(progress.progressPercent)))
      : computeScanProgressPercent(bytesScanned, estimatedTotal);

  const isDeterminate = percent !== null;

  if (variant === 'card') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6">
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-md rounded-xl border border-slate-200/90 dark:border-[#262C3A] bg-white dark:bg-[#171A22] p-5 shadow-xs"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2
                className="w-4 h-4 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0"
                aria-hidden="true"
              />
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                正在检索磁盘空间…
              </span>
            </div>
            <span className="text-xs font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
              {isDeterminate ? `${percent}%` : '检索中'}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="磁盘检索进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={isDeterminate ? percent : undefined}
            className="mt-3 h-2 w-full rounded-full bg-slate-100 dark:bg-[#232836] overflow-hidden relative"
          >
            {isDeterminate ? (
              <div
                style={{ width: `${Math.max(2, percent)}%` }}
                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 dark:from-blue-400 dark:to-indigo-400 transition-[width] duration-200 ease-out"
              />
            ) : (
              <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-blue-500 animate-scan-indeterminate" />
            )}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span>已检索 {filesScanned.toLocaleString()} 个文件</span>
            <span>
              {formatBytes(bytesScanned)}
              {estimatedTotal > 0 ? ` / ${formatBytes(estimatedTotal)}` : ''}
            </span>
          </div>

          {currentPath && (
            <div
              title={currentPath}
              className="mt-2 px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-[#111319] border border-slate-200/75 dark:border-[#232834] font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate"
            >
              {currentPath}
            </div>
          )}

          {onCancel && (
            <div className="mt-3.5 flex justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                <span>停止检索</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="scan-progress-banner"
      className="relative bg-blue-50/95 dark:bg-[#161D2E] border-b border-blue-200/80 dark:border-blue-500/25 shrink-0 select-none"
    >
      <div className="min-h-10 px-3.5 py-1.5 flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Loader2
            className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0">
            正在检索
          </span>

          {/* Inline Determinate / Indeterminate Progress Track */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="progressbar"
              aria-label="磁盘检索进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isDeterminate ? percent : undefined}
              className="w-32 sm:w-44 h-2 rounded-full bg-slate-200/90 dark:bg-slate-800 overflow-hidden relative"
            >
              {isDeterminate ? (
                <div
                  style={{ width: `${Math.max(2, percent)}%` }}
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 dark:from-blue-400 dark:to-indigo-400 transition-[width] duration-150 ease-out"
                />
              ) : (
                <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-blue-500 animate-scan-indeterminate" />
              )}
            </div>
            <span className="font-mono font-semibold tabular-nums text-indigo-700 dark:text-indigo-300 w-9 text-right shrink-0">
              {isDeterminate ? `${percent}%` : '...'}
            </span>
          </div>

          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0">
            {filesScanned.toLocaleString()} 文件 · {formatBytes(bytesScanned)}
            {estimatedTotal > 0 ? ` / ${formatBytes(estimatedTotal)}` : ''}
            {skippedDirs > 0 ? ` · 跳过 ${skippedDirs.toLocaleString()} 缓存` : ''}
            {permissionDeniedDirs > 0 ? ` · ${permissionDeniedDirs.toLocaleString()} 无权限` : ''}
          </span>

          {currentPath && (
            <>
              <span className="hidden md:inline text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true">
                ·
              </span>
              <span
                title={currentPath}
                className="hidden md:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate"
              >
                {currentPath}
              </span>
            </>
          )}
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 h-6 px-2.5 text-xs font-semibold rounded bg-rose-600 hover:bg-rose-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
            <span>停止</span>
          </button>
        )}
      </div>

      {/* Full-Width Bottom Hairline Progress Indicator */}
      <div className="h-[2.5px] w-full bg-blue-200/50 dark:bg-blue-950/80 overflow-hidden">
        {isDeterminate ? (
          <div
            style={{ width: `${Math.max(2, percent)}%` }}
            className="h-full bg-gradient-to-r from-blue-500 to-indigo-600 dark:from-blue-400 dark:to-indigo-400 transition-[width] duration-150 ease-out"
          />
        ) : (
          <div className="h-full w-1/3 bg-gradient-to-r from-blue-500 via-indigo-500 to-blue-500 animate-scan-indeterminate" />
        )}
      </div>
    </div>
  );
};
