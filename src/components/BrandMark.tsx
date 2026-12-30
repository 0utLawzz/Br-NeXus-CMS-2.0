import { useState } from 'react';

interface BrandMarkProps {
  dark?: boolean;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'banner' | 'clean' | 'compact';
  showWordmark?: boolean;
  showTagline?: boolean;
}

const BANNER_LOGO = '/branding/brandex-logo-b.png';
const CLEAN_LOGO = '/branding/brandex-logo-a.png';
const ICON_LOGO = '/branding/brandex-logo-12.png';

export function BrandMark({
  dark = false,
  size = 'md',
  variant = 'banner',
  showWordmark = true,
  showTagline = false,
}: BrandMarkProps) {
  const [imgError, setImgError] = useState(false);

  // Collapsed square monogram
  if (!showWordmark || variant === 'compact') {
    const dim = size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-12 h-12' : 'w-10 h-10';
    return (
      <div
        className={`${dim} rounded-xl overflow-hidden shrink-0 flex items-center justify-center border transition-transform duration-200 hover:scale-105 ${
          dark ? 'border-[#C5A568]/35 bg-[#20132E]' : 'border-[#351354]/20 bg-white'
        }`}
      >
        {!imgError ? (
          <img
            src={ICON_LOGO}
            alt="Brandex Nexus monogram"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <svg viewBox="0 0 36 36" className="w-6 h-6" aria-hidden="true">
            <path d="M18 3L31 18L18 33L5 18L18 3Z" fill={dark ? '#FFFFFF' : '#351354'} />
            <path d="M18 9L25 18L18 27L11 18L18 9Z" fill="#FF6418" />
          </svg>
        )}
      </div>
    );
  }

  const heightCls = size === 'sm' ? 'h-9' : size === 'lg' ? 'h-14' : 'h-11';

  return (
    <div className="flex flex-col items-start min-w-0">
      <div className="group relative inline-flex items-center shrink-0">
        {!imgError ? (
          <img
            src={variant === 'clean' ? CLEAN_LOGO : BANNER_LOGO}
            alt="BRANDEX — Get Legal"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className={`${heightCls} w-auto object-contain rounded-lg transition-transform duration-200 group-hover:scale-[1.02] drop-shadow-sm`}
          />
        ) : (
          <span
            className={`font-display font-bold tracking-tight ${
              size === 'lg' ? 'text-xl' : 'text-base'
            } ${dark ? 'text-white' : 'text-[#351354]'}`}
          >
            BRANDEX NEXUS
          </span>
        )}
      </div>
      {showTagline && (
        <div
          className={`text-[11px] font-medium tracking-wide mt-1.5 truncate ${
            dark ? 'text-[#C5A568]' : 'text-[#5C4F6B]'
          }`}
        >
          Every Case. Every Stage. One System.
        </div>
      )}
    </div>
  );
}
