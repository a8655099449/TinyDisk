import React from 'react';
import { FileCategory } from '../types/disk';
import {
  FileIconKind,
  getFileBadgeText,
  resolveFileIconKind,
} from '../utils/fileIconResolver';

interface FileTypeIconProps {
  extension?: string;
  category: FileCategory;
  fileName?: string;
  size?: number;
  className?: string;
}

interface IconPalette {
  paperBg: string;
  paperStroke: string;
  foldBg: string;
  accent: string;
  accentLight: string;
  badgeBg: string;
}

const KIND_PALETTE: Record<FileIconKind, IconPalette> = {
  video: {
    paperBg: '#EEF2FF',
    paperStroke: '#A5B4FC',
    foldBg: '#C7D2FE',
    accent: '#4F46E5',
    accentLight: '#818CF8',
    badgeBg: '#4338CA',
  },
  audio: {
    paperBg: '#FDF2F8',
    paperStroke: '#F9A8D4',
    foldBg: '#FBCFE8',
    accent: '#DB2777',
    accentLight: '#F472B6',
    badgeBg: '#BE185D',
  },
  image: {
    paperBg: '#F5F3FF',
    paperStroke: '#C4B5FD',
    foldBg: '#DDD6FE',
    accent: '#7C3AED',
    accentLight: '#A78BFA',
    badgeBg: '#6D28D9',
  },
  archive: {
    paperBg: '#FFFBEB',
    paperStroke: '#FCD34D',
    foldBg: '#FDE68A',
    accent: '#D97706',
    accentLight: '#F59E0B',
    badgeBg: '#B45309',
  },
  diskImage: {
    paperBg: '#FFF7ED',
    paperStroke: '#FDBA74',
    foldBg: '#FED7AA',
    accent: '#EA580C',
    accentLight: '#FB923C',
    badgeBg: '#C2410C',
  },
  code: {
    paperBg: '#ECFEFF',
    paperStroke: '#67E8F9',
    foldBg: '#A5F3FC',
    accent: '#0891B2',
    accentLight: '#22D3EE',
    badgeBg: '#0E7490',
  },
  pdf: {
    paperBg: '#FEF2F2',
    paperStroke: '#FCA5A5',
    foldBg: '#FECACA',
    accent: '#DC2626',
    accentLight: '#F87171',
    badgeBg: '#B91C1C',
  },
  document: {
    paperBg: '#EFF6FF',
    paperStroke: '#93C5FD',
    foldBg: '#BFDBFE',
    accent: '#2563EB',
    accentLight: '#60A5FA',
    badgeBg: '#1D4ED8',
  },
  spreadsheet: {
    paperBg: '#ECFDF5',
    paperStroke: '#6EE7B7',
    foldBg: '#A7F3D0',
    accent: '#059669',
    accentLight: '#34D399',
    badgeBg: '#047857',
  },
  presentation: {
    paperBg: '#FFF1F2',
    paperStroke: '#FDA4AF',
    foldBg: '#FECDD3',
    accent: '#E11D48',
    accentLight: '#FB7185',
    badgeBg: '#BE123C',
  },
  database: {
    paperBg: '#F0FDFA',
    paperStroke: '#5EEAD4',
    foldBg: '#99F6E4',
    accent: '#0D9488',
    accentLight: '#2DD4BF',
    badgeBg: '#0F766E',
  },
  executable: {
    paperBg: '#F0F9FF',
    paperStroke: '#7DD3FC',
    foldBg: '#BAE6FD',
    accent: '#0284C7',
    accentLight: '#38BDF8',
    badgeBg: '#0369A1',
  },
  system: {
    paperBg: '#F1F5F9',
    paperStroke: '#94A3B8',
    foldBg: '#CBD5E1',
    accent: '#475569',
    accentLight: '#64748B',
    badgeBg: '#334155',
  },
  other: {
    paperBg: '#F8FAFC',
    paperStroke: '#CBD5E1',
    foldBg: '#E2E8F0',
    accent: '#64748B',
    accentLight: '#94A3B8',
    badgeBg: '#475569',
  },
};

function renderGlyph(kind: FileIconKind, p: IconPalette) {
  switch (kind) {
    case 'video':
      return (
        <>
          <circle cx="24" cy="21.5" r="7.5" fill={p.accentLight} fillOpacity="0.28" />
          <path d="M21.2 17.5L29.2 21.5L21.2 25.5V17.5Z" fill={p.accent} />
        </>
      );
    case 'audio':
      return (
        <>
          <rect x="16" y="20" width="2.6" height="6" rx="1.3" fill={p.accentLight} />
          <rect x="20.4" y="16" width="2.6" height="11" rx="1.3" fill={p.accent} />
          <rect x="24.8" y="18" width="2.6" height="9" rx="1.3" fill={p.accentLight} />
          <rect x="29.2" y="15" width="2.6" height="12" rx="1.3" fill={p.accent} />
        </>
      );
    case 'image':
      return (
        <>
          <rect x="15" y="15.5" width="18" height="12.5" rx="2.2" fill="#FFFFFF" stroke={p.accentLight} strokeWidth="1.4" />
          <circle cx="20" cy="19.5" r="1.8" fill="#F59E0B" />
          <path d="M16.5 26.5L21.2 21.8L24.5 24.8L27.5 21.2L31.5 26.5H16.5Z" fill={p.accent} />
        </>
      );
    case 'archive':
      return (
        <>
          <rect x="21.5" y="12" width="5" height="16" rx="1.2" fill={p.accentLight} fillOpacity="0.35" />
          <rect x="22.4" y="13.5" width="1.6" height="2" rx="0.5" fill={p.accent} />
          <rect x="24" y="16" width="1.6" height="2" rx="0.5" fill={p.accent} />
          <rect x="22.4" y="18.5" width="1.6" height="2" rx="0.5" fill={p.accent} />
          <rect x="24" y="21" width="1.6" height="2" rx="0.5" fill={p.accent} />
          <rect x="21.2" y="23.5" width="5.6" height="4.2" rx="1.3" fill={p.accent} />
        </>
      );
    case 'diskImage':
      return (
        <>
          <circle cx="24" cy="21.5" r="7.4" fill={p.accentLight} fillOpacity="0.25" stroke={p.accent} strokeWidth="1.7" />
          <path d="M24 14.1A7.4 7.4 0 0 1 31.4 21.5H26.4A2.4 2.4 0 0 0 24 19.1V14.1Z" fill={p.accentLight} />
          <circle cx="24" cy="21.5" r="2.3" fill="#FFFFFF" stroke={p.accent} strokeWidth="1.5" />
        </>
      );
    case 'code':
      return (
        <>
          <path
            d="M19.8 18L15.8 21.5L19.8 25"
            stroke={p.accent}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M28.2 18L32.2 21.5L28.2 25"
            stroke={p.accent}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M25.4 16.5L22.6 26.5"
            stroke={p.accentLight}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      );
    case 'pdf':
      return (
        <>
          <path
            d="M17.5 25.5C20.2 23.5 23.8 16.5 24 16.5C24.2 16.5 26 22.8 30.5 24.5C27.2 24.6 21.8 25.2 17.5 25.5Z"
            fill={p.accentLight}
            fillOpacity="0.35"
            stroke={p.accent}
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
        </>
      );
    case 'spreadsheet':
      return (
        <>
          <rect x="16" y="16" width="16" height="11" rx="1.6" fill="#FFFFFF" stroke={p.accent} strokeWidth="1.5" />
          <path d="M16 20H32M16 23.5H32M21.5 16V27" stroke={p.accentLight} strokeWidth="1.4" />
        </>
      );
    case 'presentation':
      return (
        <>
          <rect x="15.5" y="16" width="17" height="10.5" rx="1.8" fill="#FFFFFF" stroke={p.accent} strokeWidth="1.5" />
          <circle cx="21" cy="21.2" r="2.7" fill={p.accentLight} />
          <path d="M21 21.2V18.5A2.7 2.7 0 0 1 23.7 21.2H21Z" fill={p.accent} />
          <rect x="25.5" y="19.2" width="4.5" height="1.5" rx="0.7" fill={p.accent} />
          <rect x="25.5" y="22" width="3.5" height="1.5" rx="0.7" fill={p.accentLight} />
        </>
      );
    case 'database':
      return (
        <>
          <ellipse cx="24" cy="17" rx="7" ry="2.6" fill={p.accentLight} stroke={p.accent} strokeWidth="1.4" />
          <path d="M17 17V25C17 26.4 20.1 27.6 24 27.6C27.9 27.6 31 26.4 31 25V17" stroke={p.accent} strokeWidth="1.4" fill={p.accentLight} fillOpacity="0.22" />
          <path d="M17 21C17 22.4 20.1 23.6 24 23.6C27.9 23.6 31 22.4 31 21" stroke={p.accent} strokeWidth="1.3" />
        </>
      );
    case 'executable':
      return (
        <>
          <rect x="15.5" y="16" width="17" height="11.5" rx="2" fill="#FFFFFF" stroke={p.accent} strokeWidth="1.5" />
          <path d="M15.5 19.5H32.5" stroke={p.accentLight} strokeWidth="1.4" />
          <circle cx="18" cy="17.8" r="0.8" fill="#F43F5E" />
          <circle cx="20.4" cy="17.8" r="0.8" fill="#F59E0B" />
          <circle cx="22.8" cy="17.8" r="0.8" fill="#10B981" />
          <path d="M21.5 22L25.8 24L21.5 26V22Z" fill={p.accent} />
        </>
      );
    case 'system':
      return (
        <>
          <circle cx="24" cy="21.5" r="4.6" stroke={p.accent} strokeWidth="2.1" fill={p.accentLight} fillOpacity="0.22" />
          <circle cx="24" cy="21.5" r="1.7" fill={p.accent} />
          <path
            d="M24 14.8V16.6M24 26.4V28.2M17.3 21.5H19.1M28.9 21.5H30.7M19.3 16.8L20.6 18.1M27.4 24.9L28.7 26.2M28.7 16.8L27.4 18.1M20.6 24.9L19.3 26.2"
            stroke={p.accent}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      );
    case 'document':
      return (
        <>
          <rect x="16" y="16.5" width="11" height="2.2" rx="1.1" fill={p.accent} />
          <rect x="16" y="20.7" width="16" height="2" rx="1" fill={p.accentLight} />
          <rect x="16" y="24.5" width="13.5" height="2" rx="1" fill={p.accentLight} />
        </>
      );
    default:
      return (
        <>
          <rect x="16.5" y="17.5" width="15" height="2.2" rx="1.1" fill={p.accent} />
          <rect x="16.5" y="22" width="11" height="2.2" rx="1.1" fill={p.accentLight} />
        </>
      );
  }
}

export const FileTypeIcon: React.FC<FileTypeIconProps> = ({
  extension = '',
  category,
  fileName,
  size = 24,
  className = 'shrink-0',
}) => {
  const kind = resolveFileIconKind(extension, category, fileName);
  const palette = KIND_PALETTE[kind];
  const badgeText = getFileBadgeText(extension, kind, fileName);
  const showBadge = size >= 22;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      data-file-icon-kind={kind}
      className={className}
    >
      {/* Folded file paper base */}
      <path
        d="M11 6.5C11 4.84315 12.3431 3.5 14 3.5H28.8C29.5956 3.5 30.3587 3.81607 30.9213 4.37868L37.6213 11.0787C38.1839 11.6413 38.5 12.4044 38.5 13.2V41.5C38.5 43.1569 37.1569 44.5 35.5 44.5H14C12.3431 44.5 11 43.1569 11 41.5V6.5Z"
        fill={palette.paperBg}
        stroke={palette.paperStroke}
        strokeWidth="1.8"
      />
      {/* Top-right folded corner */}
      <path
        d="M29.2 4.2V10.5C29.2 11.8807 30.3193 13 31.7 13H37.8L29.2 4.2Z"
        fill={palette.foldBg}
      />
      <path
        d="M29.2 4.2V10.5C29.2 11.8807 30.3193 13 31.7 13H37.8"
        stroke={palette.paperStroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />

      {/* File type symbolic graphic */}
      {renderGlyph(kind, palette)}

      {/* Multi-color extension footer badge */}
      {showBadge ? (
        <>
          <rect x="8" y="30.5" width="32" height="10.5" rx="3.2" fill={palette.badgeBg} />
          <text
            x="24"
            y="38.2"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize={badgeText.length >= 4 ? '6.6' : '7.4'}
            fontWeight="700"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            letterSpacing="0.3"
          >
            {badgeText}
          </text>
        </>
      ) : (
        <rect x="15" y="33" width="18" height="4.5" rx="2" fill={palette.badgeBg} />
      )}
    </svg>
  );
};
