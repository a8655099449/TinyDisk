import React from 'react';
import { ArrowRight, FolderOpen, HardDrive, PackageX, Zap } from 'lucide-react';
import { formatBytes } from '../utils/filterParser';

export interface OverviewDiskItem {
  id: string;
  name: string;
  mountPoint: string;
  subtitle: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  isScanned: boolean;
  excludeFromTotal?: boolean;
}

interface DiskOverviewViewProps {
  disks: OverviewDiskItem[];
  selectedDiskId: string | null;
  showInspector: boolean;
  skipDevCaches: boolean;
  isLoadingVolumes?: boolean;
  onSelectDisk: (diskId: string) => void;
  onEnterDisk: (diskId: string) => void;
  onPickFolder: () => void;
  onOpenUninstaller?: () => void;
}

const DRIVE_SEGMENT_COLORS = [
  'bg-[#4B83F2] dark:bg-[#5B8FF9]',
  'bg-[#6E6AF6] dark:bg-[#818CF8]',
  'bg-[#18A999] dark:bg-[#2DD4BF]',
  'bg-[#64748B] dark:bg-[#94A3B8]',
];

export const DiskOverviewView: React.FC<DiskOverviewViewProps> = ({
  disks,
  selectedDiskId,
  showInspector,
  skipDevCaches,
  isLoadingVolumes = false,
  onSelectDisk,
  onEnterDisk,
  onPickFolder,
  onOpenUninstaller,
}) => {
  const activeDisk =
    disks.find((d) => d.id === selectedDiskId) ?? (disks.length > 0 ? disks[0] : null);

  const countableDisks = disks.filter((d) => !d.excludeFromTotal);
  const summaryDisks = countableDisks.length > 0 ? countableDisks : disks;
  const totalAllBytes = summaryDisks.reduce((acc, d) => acc + d.totalBytes, 0);
  const usedAllBytes = summaryDisks.reduce((acc, d) => acc + d.usedBytes, 0);
  const freeAllBytes = summaryDisks.reduce((acc, d) => acc + d.freeBytes, 0);

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Main Disks & Drives Canvas */}
      <div
        data-testid="disk-overview-viewport"
        className="flex-1 overflow-y-auto bg-[#EEF1F6] dark:bg-[#111319] px-6 py-7 select-none"
      >
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Top Machine Storage Summary Strip */}
          <div className="flex flex-col gap-3 pb-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  存储设备 ({disks.length})
                </h1>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  单击选中分区查看详情，双击任意磁盘进入空间透视图
                </p>
              </div>
              {totalAllBytes > 0 && (
                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  总计已用 <strong className="font-semibold text-slate-900 dark:text-white">{formatBytes(usedAllBytes)}</strong>
                  <span className="text-slate-400 dark:text-slate-500"> · </span>
                  可用 {formatBytes(freeAllBytes)} / {formatBytes(totalAllBytes)}
                </div>
              )}
            </div>

            {/* Sleek Multi-Disk Stacked Allocation Bar */}
            {disks.length > 0 && totalAllBytes > 0 && (
              <div className="p-3.5 rounded-xl bg-white dark:bg-[#171A22] border border-slate-200/85 dark:border-[#242936] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="h-2.5 w-full rounded-full overflow-hidden flex gap-[2px] bg-slate-100 dark:bg-[#232834]">
                  {summaryDisks.map((disk, idx) => {
                    const share = (disk.usedBytes / totalAllBytes) * 100;
                    const color = DRIVE_SEGMENT_COLORS[idx % DRIVE_SEGMENT_COLORS.length];
                    return (
                      <div
                        key={`seg-${disk.id}`}
                        style={{ width: `${Math.max(2, share)}%` }}
                        title={`${disk.name} 已用 ${formatBytes(disk.usedBytes)}`}
                        className={`h-full ${color} transition-all`}
                      />
                    );
                  })}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                  {summaryDisks.map((disk, idx) => {
                    const color = DRIVE_SEGMENT_COLORS[idx % DRIVE_SEGMENT_COLORS.length];
                    return (
                      <span key={`key-${disk.id}`} className="inline-flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-[2px] ${color}`} aria-hidden="true" />
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {disk.name}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          已用 {formatBytes(disk.usedBytes, 0)}
                        </span>
                      </span>
                    );
                  })}
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-[2px] bg-slate-200 dark:bg-[#2C3344]"
                      aria-hidden="true"
                    />
                    <span>未占用 {formatBytes(freeAllBytes, 0)}</span>
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 2-Column Drive Cards Grid (Zero Truncation, Tactile Desktop Proportions) */}
          {isLoadingVolumes && disks.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              正在读取系统磁盘分区…
            </div>
          ) : (
            <div
              role="listbox"
              aria-label="磁盘列表（双击进入磁盘）"
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
            >
              {disks.map((disk, idx) => {
                const isSelected = activeDisk?.id === disk.id;
                const usedPct =
                  disk.totalBytes > 0
                    ? Math.min(100, (disk.usedBytes / disk.totalBytes) * 100)
                    : 0;
                const isHighUsage = usedPct >= 88;
                const barColor = isHighUsage
                  ? 'bg-rose-500 dark:bg-rose-400'
                  : DRIVE_SEGMENT_COLORS[idx % DRIVE_SEGMENT_COLORS.length];

                return (
                  <button
                    key={disk.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-testid={`disk-card-${disk.id}`}
                    onClick={() => onSelectDisk(disk.id)}
                    onDoubleClick={() => onEnterDisk(disk.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        onEnterDisk(disk.id);
                      }
                    }}
                    title={`${disk.name} (${disk.mountPoint}) — 双击进入磁盘`}
                    className={`group p-5 rounded-xl border text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected
                        ? 'border-slate-900/35 dark:border-indigo-400/65 ring-2 ring-slate-900/[0.06] dark:ring-indigo-400/15 bg-white dark:bg-[#1B1F2A] shadow-xs'
                        : 'border-slate-200/85 dark:border-[#242936] bg-white dark:bg-[#171A22] hover:border-slate-300 dark:hover:border-[#343C50] shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                            isSelected
                              ? 'bg-slate-900 text-white border-slate-900 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-400/40'
                              : 'bg-[#F4F6F9] dark:bg-[#212633] border-slate-200/80 dark:border-[#2D3446] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <HardDrive className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {disk.name}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {disk.subtitle}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatBytes(disk.freeBytes, 0)} 可用
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                          共 {formatBytes(disk.totalBytes, 0)}
                        </div>
                      </div>
                    </div>

                    {/* Capacity Bar */}
                    <div className="mt-4 h-2 w-full bg-slate-100 dark:bg-[#242936] rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.max(2, usedPct)}%` }}
                        className={`h-full rounded-full transition-all ${barColor}`}
                      />
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        已用 {formatBytes(disk.usedBytes, 1)} ({usedPct.toFixed(1)}%)
                      </span>
                      <span className="font-medium text-slate-400 dark:text-slate-500 group-hover:text-slate-900 dark:group-hover:text-slate-200 transition-colors whitespace-nowrap">
                        双击进入 →
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Clean 2-Column Quick Actions Row (Scan Specific Folder + App Uninstaller) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={onPickFolder}
              className="w-full px-4 py-3.5 rounded-xl border border-dashed border-slate-300/90 dark:border-[#2E3546] bg-white/70 dark:bg-[#171A22]/70 hover:bg-white dark:hover:bg-[#1B1F2A] hover:border-slate-400 dark:hover:border-[#3E475E] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#222734] flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                  <FolderOpen className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    单独扫描指定文件夹
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    直接选取任意项目或个人目录快速分析
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
                浏览目录 →
              </span>
            </button>

            {onOpenUninstaller && (
              <button
                type="button"
                data-testid="overview-open-uninstaller-btn"
                onClick={onOpenUninstaller}
                className="w-full px-4 py-3.5 rounded-xl border border-slate-200/90 dark:border-[#2A3042] bg-white/85 dark:bg-[#171A22]/85 hover:bg-white dark:hover:bg-[#1B1F2A] hover:border-rose-300 dark:hover:border-rose-500/45 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200/70 dark:border-rose-500/25 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                    <PackageX className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      应用卸载与残留清理
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      原生卸载并深度清理残留目录、注册表与自启项
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0">
                  管理应用 →
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Right 3-Section Disk Inspector Sidebar (Matches w-80 InspectorSidebar!) */}
      {showInspector && activeDisk && (
        <aside
          aria-label="磁盘详情面板"
          className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] flex flex-col shrink-0 select-none"
        >
          {/* Section 1: Selected Volume Hero */}
          <div className="p-4 border-b border-slate-200/80 dark:border-[#242936]">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg border border-slate-200/90 dark:border-[#2E3546] bg-slate-100 dark:bg-[#222734] text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                <HardDrive className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {activeDisk.name}
                </h2>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {activeDisk.subtitle}
                </div>
              </div>
            </div>

            <div className="mt-3 px-2.5 py-1.5 rounded-md bg-[#F6F8FA] dark:bg-[#111319] border border-slate-200/75 dark:border-[#232834] font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
              挂载路径: {activeDisk.mountPoint}
            </div>

            {(() => {
              const pct =
                activeDisk.totalBytes > 0
                  ? Math.min(100, (activeDisk.usedBytes / activeDisk.totalBytes) * 100)
                  : 0;
              return (
                <div className="mt-3.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white">
                      {formatBytes(activeDisk.usedBytes)}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      已使用{' '}
                      <strong className="font-semibold text-slate-800 dark:text-slate-200">
                        {pct.toFixed(1)}%
                      </strong>
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full bg-slate-100 dark:bg-[#242936] rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(2, pct)}%` }}
                      className="h-full bg-slate-800 dark:bg-indigo-400 rounded-full transition-all"
                    />
                  </div>
                </div>
              );
            })()}

            <div className="mt-3 grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-100 dark:border-[#222733] text-xs">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">总容量</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                  {formatBytes(activeDisk.totalBytes)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">剩余可用</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                  {formatBytes(activeDisk.freeBytes)}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onEnterDisk(activeDisk.id)}
              className="mt-3.5 w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>进入磁盘空间分析</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Section 2: All Drives Quick Comparison */}
          <div className="flex-1 px-3 py-3 overflow-y-auto min-h-0 border-b border-slate-200/80 dark:border-[#242936]">
            <div className="px-1.5 pb-2 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                分区占用对比
              </span>
              <span className="text-slate-400 dark:text-slate-500">双击切换进入</span>
            </div>

            <div className="space-y-1">
              {disks.map((d, idx) => {
                const isSelected = d.id === activeDisk.id;
                const pct =
                  d.totalBytes > 0 ? Math.min(100, (d.usedBytes / d.totalBytes) * 100) : 0;
                const barColor = DRIVE_SEGMENT_COLORS[idx % DRIVE_SEGMENT_COLORS.length];

                return (
                  <button
                    key={`side-${d.id}`}
                    type="button"
                    onClick={() => onSelectDisk(d.id)}
                    onDoubleClick={() => onEnterDisk(d.id)}
                    className={`w-full text-left rounded-md px-2.5 py-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-slate-100 dark:bg-[#242A38]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#1E222E]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {d.name}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                        {formatBytes(d.usedBytes, 0)} / {formatBytes(d.totalBytes, 0)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 h-1 bg-slate-200/80 dark:bg-[#232834] rounded-full overflow-hidden">
                        <div
                          style={{ width: `${Math.max(2, pct)}%` }}
                          className={`h-full rounded-full ${barColor}`}
                        />
                      </div>
                      <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 w-8 text-right">
                        {pct.toFixed(0)}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 3: Active Scan Engine Summary */}
          <div className="p-3.5 bg-[#FAFBFD] dark:bg-[#14171F] text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
              <Zap className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>
                {skipDevCaches ? '极速扫描已开启' : '全量深度扫描模式'} · 逐级 5 层透视
              </span>
            </div>
            <p className="leading-relaxed">
              {skipDevCaches
                ? '扫描时自动跳过 node_modules、pnpm-store、.git 等海量碎片目录，可在右上角随时切换。'
                : '当前将遍历包括开发包缓存在内的全部子目录。'}
            </p>
          </div>
        </aside>
      )}
    </div>
  );
};
