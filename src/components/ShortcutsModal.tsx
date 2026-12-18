import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; desc: string }>;
}> = [
  {
    title: '目录导航',
    items: [
      { keys: ['Alt', '←'], desc: '后退到上一个浏览目录（亦支持鼠标后退侧键）' },
      { keys: ['Alt', '→'], desc: '前进到下一个浏览目录（亦支持鼠标前进侧键）' },
      { keys: ['Backspace'], desc: '返回上一级目录' },
      { keys: ['Enter'], desc: '进入当前选中的文件夹（继续向下透视 5 层）' },
    ],
  },
  {
    title: '检索与多选',
    items: [
      { keys: ['Ctrl / ⌘', 'F'], desc: '快速聚焦过滤输入框（支持 >1GB *.mp4 >90days）' },
      { keys: ['Ctrl / ⌘', '单击'], desc: '在树图中多选多个色块并呼出批量清理栏' },
      { keys: ['右键'], desc: '打开文件/目录、定位所在目录、压缩归档或清理' },
      { keys: ['Esc'], desc: '依次关闭弹窗、清空多选/选中或重置过滤条件' },
    ],
  },
  {
    title: '效率操作',
    items: [
      { keys: ['拖拽文件夹'], desc: '直接将文件夹拖入窗口即可立即开扫' },
      { keys: ['双击分隔条'], desc: '将右侧详情栏宽度重置为默认尺寸' },
      { keys: ['?'], desc: '随时呼出或关闭此快捷键速查面板' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="快捷键与交互速查"
      data-testid="shortcuts-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/65 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-[#2C3344] bg-white dark:bg-[#171B24] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-[#242B3A] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Keyboard className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                快捷键与桌面交互速查
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                高频键盘操作、树图多选与鼠标侧键支持
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭快捷键面板"
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#232938] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.desc}
                    className="flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-lg bg-slate-50/80 dark:bg-[#1D2230]/80 border border-slate-100 dark:border-[#262D3E]"
                  >
                    <span className="text-xs text-slate-700 dark:text-slate-200">
                      {item.desc}
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded border border-slate-300/90 dark:border-[#39435A] bg-white dark:bg-[#14171F] text-slate-700 dark:text-slate-200 shadow-2xs"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
