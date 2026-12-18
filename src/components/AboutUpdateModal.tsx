import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  APP_NAME,
  APP_VERSION,
  DEFAULT_GITHUB_REPO,
  detectRuntimeCarrier,
  getRuntimeCarrierLabel,
} from '../constants/version';
import { formatBytes } from '../utils/filterParser';
import { isAllowedGitHubUrl, ReleaseCheckResult } from '../utils/updater';
import { TinyDiskLogo } from './TinyDiskLogo';

interface AboutUpdateModalProps {
  isOpen: boolean;
  isChecking: boolean;
  result: ReleaseCheckResult | null;
  error: string | null;
  onClose: () => void;
  onCheckUpdate: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-slate-100 dark:bg-[#232836] font-mono text-[11px] text-slate-800 dark:text-slate-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function SafeMarkdownNotes({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const nodes: React.ReactNode[] = [];
  let inCodeFence = false;
  let codeLines: string[] = [];

  const flushCode = (key: string) => {
    if (codeLines.length === 0) return;
    nodes.push(
      <pre
        key={key}
        className="my-2 p-2.5 rounded-md bg-slate-900 dark:bg-[#0D1017] text-slate-100 font-mono text-[11px] overflow-x-auto leading-relaxed select-text"
      >
        <code>{codeLines.join('\n')}</code>
      </pre>
    );
    codeLines = [];
  };

  lines.forEach((rawLine, index) => {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      if (inCodeFence) {
        flushCode(`code-${index}`);
        inCodeFence = false;
      } else {
        inCodeFence = true;
      }
      return;
    }

    if (inCodeFence) {
      codeLines.push(rawLine);
      return;
    }

    if (!trimmed) return;

    if (trimmed.startsWith('### ')) {
      nodes.push(
        <h4
          key={`h4-${index}`}
          className="mt-2.5 mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100"
        >
          {renderInlineMarkdown(trimmed.slice(4))}
        </h4>
      );
      return;
    }

    if (trimmed.startsWith('## ')) {
      nodes.push(
        <h3
          key={`h3-${index}`}
          className="mt-3 mb-1 text-xs font-bold text-slate-900 dark:text-white"
        >
          {renderInlineMarkdown(trimmed.slice(3))}
        </h3>
      );
      return;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      nodes.push(
        <div key={`li-${index}`} className="flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <span className="text-slate-400 dark:text-slate-500 mt-0.5 select-none">•</span>
          <span className="min-w-0 flex-1">{renderInlineMarkdown(trimmed.slice(2))}</span>
        </div>
      );
      return;
    }

    nodes.push(
      <p key={`p-${index}`} className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        {renderInlineMarkdown(trimmed)}
      </p>
    );
  });

  if (inCodeFence) {
    flushCode('code-end');
  }

  return <div className="space-y-1">{nodes}</div>;
}

export const AboutUpdateModal: React.FC<AboutUpdateModalProps> = ({
  isOpen,
  isChecking,
  result,
  error,
  onClose,
  onCheckUpdate,
}) => {
  const [copiedHash, setCopiedHash] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    setCopiedHash(false);
  }, [result?.asset?.sha256, isOpen]);

  if (!isOpen) return null;

  const carrier = detectRuntimeCarrier();
  const carrierLabel = getRuntimeCarrierLabel(carrier);
  const releasesPageUrl = `https://github.com/${DEFAULT_GITHUB_REPO}/releases`;
  const safeReleaseUrl =
    result?.releaseUrl && isAllowedGitHubUrl(result.releaseUrl)
      ? result.releaseUrl
      : releasesPageUrl;
  const safeDownloadUrl =
    result?.asset?.downloadUrl && isAllowedGitHubUrl(result.asset.downloadUrl)
      ? result.asset.downloadUrl
      : null;

  const handleCopySha = async () => {
    if (!result?.asset?.sha256) return;
    try {
      await navigator.clipboard.writeText(result.asset.sha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      // Clipboard unavailable in restricted sandbox
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        data-testid="about-update-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-slate-200/90 dark:border-[#2A3142] bg-white dark:bg-[#171A22] shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-[#242936] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <TinyDiskLogo size={24} />
            <div className="min-w-0">
              <h2
                id="about-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                关于 {APP_NAME} 与版本更新
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                跨平台超轻量极速磁盘空间分析工具
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭关于弹窗"
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#232836] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Runtime & Version Info Grid */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-[#F7F9FC] dark:bg-[#12151C] border border-slate-200/80 dark:border-[#232834]">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">当前版本</div>
              <div
                data-testid="about-current-version"
                className="mt-0.5 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white"
              >
                v{APP_VERSION}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">运行载体</div>
              <div
                data-testid="about-runtime-carrier"
                className="mt-0.5 text-xs font-semibold text-slate-800 dark:text-slate-200 truncate"
              >
                {carrierLabel}
              </div>
            </div>
          </div>

          {/* Primary Action Row */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onCheckUpdate}
              disabled={isChecking}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 disabled:opacity-55 transition-colors cursor-pointer"
            >
              {isChecking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isChecking ? '正在检查更新…' : '检查更新'}</span>
            </button>

            <a
              href={releasesPageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222735] transition-colors"
            >
              <span>GitHub Releases</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            </a>
          </div>

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50/80 dark:bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300"
            >
              检查更新失败：{error}
            </div>
          )}

          {/* Release Status Card */}
          {result && !error && (
            <div className="rounded-lg border border-slate-200/90 dark:border-[#282F40] bg-white dark:bg-[#14171F] p-4 space-y-3">
              {result.status === 'update-available' ? (
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        发现新版本 {result.tagName}
                      </div>
                      {result.publishedAt && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          发布于 {new Date(result.publishedAt).toLocaleDateString('zh-CN')}
                        </div>
                      )}
                    </div>
                  </div>
                  <a
                    href={safeReleaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                  >
                    查看发布页 →
                  </a>
                </div>
              ) : result.status === 'up-to-date' ? (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>当前已是最新版本 (v{result.currentVersion})</span>
                </div>
              ) : (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  仓库暂未发布正式 Release，当前本地版本为 v{result.currentVersion}。
                </div>
              )}

              {/* Matched OS Installer Download */}
              {result.status === 'update-available' && (
                <div className="space-y-2 pt-1">
                  {safeDownloadUrl && result.asset ? (
                    <>
                      <a
                        href={safeDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 h-9 px-3.5 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="truncate">
                          下载 {result.asset.name}
                          {result.asset.size > 0 ? ` (${formatBytes(result.asset.size)})` : ''}
                        </span>
                      </a>

                      {result.asset.sha256 && (
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-50 dark:bg-[#1A1F2B] border border-slate-200/75 dark:border-[#272E3F] text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                            <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                            <span className="truncate">SHA256: {result.asset.sha256}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopySha()}
                            aria-label="复制 SHA256 校验值"
                            className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shrink-0 cursor-pointer"
                          >
                            {copiedHash ? (
                              <Check className="w-3 h-3 text-emerald-500" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span>{copiedHash ? '已复制' : '复制'}</span>
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <a
                      href={safeReleaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                    >
                      <span>前往 Release 页面下载安装包</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}

              {/* Release Notes Markdown */}
              {result.releaseNotes && (
                <div className="pt-2.5 border-t border-slate-100 dark:border-[#232834] max-h-56 overflow-y-auto pr-1">
                  <SafeMarkdownNotes content={result.releaseNotes} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
