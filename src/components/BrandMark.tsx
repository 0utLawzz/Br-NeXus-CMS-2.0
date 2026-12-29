import { useState } from 'react';

interface BrandMarkProps {
  dark?: boolean;
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  showTagline?: boolean;
}

const LIGHT_LOGO = '/src/assets/images/brandex_mark_light_1798568122636.jpg';
const DARK_LOGO = '/src/assets/images/brandex_mark_dark_1798568123392.jpg';

export function BrandMark({
  dark = false,
  size = 'md',
  showWordmark = true,
  showTagline = false,
}: BrandMarkProps) {
  const [imgError, setImgError] = useState(false);
  const dim = size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-11 h-11' : 'w-9 h-9';

  return (
    <div className="flex items-center gap-3 min-w-0">
      <div
        className={`${dim} rounded-lg overflow-hidden shrink-0 flex items-center justify-center border ${
          dark ? 'border-[#C5A568]/30 bg-[#20132E]' : 'border-[#351354]/15 bg-white'
        }`}
      >
        {!imgError ? (
          <img
            src={dark ? DARK_LOGO : LIGHT_LOGO}
            alt="Brandex Nexus monogram"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <svg viewBox="0 0 36 36" className="w-6 h-6" aria-hidden="true">
            <path d="M18 3L31 18L18 33L5 18L18 3Z" fill={dark ? '#FFFFFF' : '#351354'} />
            <path d="M18 9L25 18L18 27L11 18L18 9Z" fill="#FF6418" />
            <path d="M18 13L22 18L18 23L14 18L18 13Z" fill="#C5A568" />
          </svg>
        )}
      </div>

      {showWordmark && (
        <div className="min-w-0">
          <div
            className={`font-display font-bold tracking-tight whitespace-nowrap truncate ${
              size === 'lg' ? 'text-lg' : 'text-[15px]'
            } ${dark ? 'text-white' : 'text-[#351354]'}`}
          >
            BRANDEX NEXUS
          </div>
          {showTagline && (
            <div className={`text-xs truncate ${dark ? 'text-[#C5A568]' : 'text-[#5C4F6B]'}`}>
              Every Case. Every Stage. One System.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
