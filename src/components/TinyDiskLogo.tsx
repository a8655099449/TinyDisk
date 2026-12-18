import React from 'react';

interface TinyDiskLogoProps {
  size?: number;
  className?: string;
}

export const TinyDiskLogo: React.FC<TinyDiskLogoProps> = ({
  size = 18,
  className = 'shrink-0',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#151C2C" />
      <rect x="2.5" y="2.5" width="59" height="59" rx="13.5" stroke="#2D3852" strokeOpacity="0.8" />
      {/* Indigo primary block */}
      <rect x="10" y="10" width="24.5" height="26.5" rx="4.5" fill="#6D72F6" />
      <rect x="10" y="10" width="24.5" height="6" rx="3" fill="#8B94FB" fillOpacity="0.45" />
      {/* Sky top-right block */}
      <rect x="37.5" y="10" width="16.5" height="17" rx="4" fill="#4C95FA" />
      <rect x="37.5" y="10" width="16.5" height="4.5" rx="2.5" fill="#7AB5FC" fillOpacity="0.45" />
      {/* Teal bottom-right block */}
      <rect x="37.5" y="30" width="16.5" height="24" rx="4" fill="#1BB8A6" />
      <rect x="37.5" y="30" width="16.5" height="5" rx="2.5" fill="#5EEAD4" fillOpacity="0.38" />
      {/* Cool slate bottom-left block */}
      <rect x="10" y="39.5" width="24.5" height="14.5" rx="4" fill="#CED8E6" />
      <rect x="10" y="39.5" width="24.5" height="4" rx="2.5" fill="#FFFFFF" fillOpacity="0.45" />
    </svg>
  );
};
