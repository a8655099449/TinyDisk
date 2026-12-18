import { DiskNode, FileCategory } from '../types/disk';

export interface CategoryVisualMeta {
  label: string;
  shortLabel: string;
  tileClass: string;
  swatchClass: string;
  iconBoxClass: string;
}

export const CATEGORY_META: Record<FileCategory, CategoryVisualMeta> = {
  media: {
    label: '音视频 / 图像',
    shortLabel: '音视频',
    tileClass:
      'bg-[#DFECFF] hover:bg-[#CFE2FF] border-[#B8D2FA] text-[#193B7A] dark:bg-[#1C3152] dark:hover:bg-[#223B63] dark:border-[#2E4D7D] dark:text-[#DBEAFE]',
    swatchClass: 'bg-[#4B83F2] dark:bg-[#5B8FF9]',
    iconBoxClass:
      'bg-[#EBF2FF] text-[#2554B0] border-[#C9DCFC] dark:bg-[#1E3252] dark:text-[#93C5FD] dark:border-[#2E4B78]',
  },
  archive: {
    label: '压缩包 / 虚拟镜像',
    shortLabel: '压缩/镜像',
    tileClass:
      'bg-[#EAE7FF] hover:bg-[#DDD8FE] border-[#C9C2FA] text-[#312E81] dark:bg-[#28264F] dark:hover:bg-[#312E5F] dark:border-[#3F3C78] dark:text-[#E0E7FF]',
    swatchClass: 'bg-[#6E6AF6] dark:bg-[#818CF8]',
    iconBoxClass:
      'bg-[#F1EFFF] text-[#4338CA] border-[#D6D1FC] dark:bg-[#29274F] dark:text-[#C7D2FE] dark:border-[#3E3B75]',
  },
  code: {
    label: '代码 / 构建产物',
    shortLabel: '代码/构建',
    tileClass:
      'bg-[#DBF3EE] hover:bg-[#C9EBE4] border-[#A6DDD3] text-[#115E59] dark:bg-[#193937] dark:hover:bg-[#1F4543] dark:border-[#2A5A57] dark:text-[#CCFBF1]',
    swatchClass: 'bg-[#18A999] dark:bg-[#2DD4BF]',
    iconBoxClass:
      'bg-[#E6F7F3] text-[#0F766E] border-[#BCE8DF] dark:bg-[#1A3836] dark:text-[#99F6E4] dark:border-[#295754]',
  },
  system: {
    label: '系统 / 缓存文件',
    shortLabel: '系统/缓存',
    tileClass:
      'bg-[#E3E8F1] hover:bg-[#D6DFEC] border-[#C0CCDD] text-[#27364B] dark:bg-[#242B3A] dark:hover:bg-[#2C3547] dark:border-[#38435A] dark:text-[#E2E8F0]',
    swatchClass: 'bg-[#64748B] dark:bg-[#94A3B8]',
    iconBoxClass:
      'bg-[#EDF1F7] text-[#334155] border-[#CFD8E6] dark:bg-[#252C3B] dark:text-[#CBD5E1] dark:border-[#374258]',
  },
  document: {
    label: '文档 / 表格',
    shortLabel: '文档',
    tileClass:
      'bg-[#E1F4E7] hover:bg-[#D1ECD9] border-[#B1DFC0] text-[#165B33] dark:bg-[#1C3829] dark:hover:bg-[#224432] dark:border-[#2E5841] dark:text-[#DCFCE7]',
    swatchClass: 'bg-[#28A763] dark:bg-[#4ADE80]',
    iconBoxClass:
      'bg-[#EAF8EE] text-[#15803D] border-[#C2E9CE] dark:bg-[#1D3829] dark:text-[#86EFAC] dark:border-[#2D5640]',
  },
  other: {
    label: '其他数据',
    shortLabel: '其他',
    tileClass:
      'bg-[#EFECE6] hover:bg-[#E5E0D7] border-[#D5CFC3] text-[#44403C] dark:bg-[#2B2927] dark:hover:bg-[#35322F] dark:border-[#45413D] dark:text-[#E7E5E4]',
    swatchClass: 'bg-[#9CA3AF] dark:bg-[#78716C]',
    iconBoxClass:
      'bg-[#F4F2EE] text-[#57534E] border-[#DDD8CE] dark:bg-[#2C2A28] dark:text-[#D6D3D1] dark:border-[#44403C]',
  },
};

export interface CategoryBreakdownItem {
  category: FileCategory;
  label: string;
  shortLabel: string;
  bytes: number;
  percent: number;
  swatchClass: string;
}

const ALL_CATEGORIES: FileCategory[] = [
  'media',
  'archive',
  'code',
  'system',
  'document',
  'other',
];

export function computeCategoryBreakdown(targetNode: DiskNode): CategoryBreakdownItem[] {
  if (targetNode.size <= 0) return [];

  const totals: Record<FileCategory, number> = {
    media: 0,
    archive: 0,
    code: 0,
    system: 0,
    document: 0,
    other: 0,
  };

  function accumulate(node: DiskNode) {
    if (!node.isDir || !node.children || node.children.length === 0) {
      const cat = CATEGORY_META[node.category] ? node.category : 'other';
      totals[cat] += Math.max(0, node.size);
      return;
    }

    let childrenSum = 0;
    for (const child of node.children) {
      childrenSum += Math.max(0, child.size);
      accumulate(child);
    }

    if (node.size > childrenSum) {
      totals.other += node.size - childrenSum;
    }
  }

  accumulate(targetNode);

  const denom = ALL_CATEGORIES.reduce((acc, c) => acc + totals[c], 0);
  if (denom <= 0) return [];

  return ALL_CATEGORIES.filter((c) => totals[c] > 0)
    .map((category) => ({
      category,
      label: CATEGORY_META[category].label,
      shortLabel: CATEGORY_META[category].shortLabel,
      bytes: totals[category],
      percent: (totals[category] / denom) * 100,
      swatchClass: CATEGORY_META[category].swatchClass,
    }))
    .sort((a, b) => b.bytes - a.bytes);
}
