import React from 'react';
import { BRAND_MAP, MatchboxBrandId } from '../shared/matchbox';

interface MatchboxCardProps {
  brand: MatchboxBrandId;
  faceDown?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
  highlighted?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
}

const SIZE_CLASSES: Record<NonNullable<MatchboxCardProps['size']>, string> = {
  xs: 'w-11 h-14 rounded-sm',
  sm: 'w-14 h-20 rounded-md',
  md: 'w-20 h-28 rounded-md',
  lg: 'w-24 h-34 rounded-lg',
};

function BrandEmblem({
  brandId,
  accent,
  secondary,
}: {
  brandId: MatchboxBrandId;
  accent: string;
  secondary: string;
}) {
  switch (brandId) {
    case 'soni':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <circle cx="24" cy="24" r="18" fill={secondary} stroke={accent} strokeWidth="2.5" />
          <polygon
            points="24,10 28,20 38,20 30,26 33,36 24,30 15,36 18,26 10,20 20,20"
            fill={accent}
          />
        </svg>
      );
    case 'chabi':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <circle cx="16" cy="24" r="8" fill="none" stroke={secondary} strokeWidth="4" />
          <circle cx="16" cy="24" r="3" fill={secondary} />
          <rect x="23" y="22" width="17" height="4" rx="1.5" fill={secondary} />
          <rect x="31" y="25" width="3.5" height="6" fill={secondary} />
          <rect x="36.5" y="25" width="3.5" height="5" fill={secondary} />
        </svg>
      );
    case 'ship':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <path d="M8 29 L40 29 L35 38 L13 38 Z" fill={accent} stroke={secondary} strokeWidth="1.5" />
          <rect x="22" y="10" width="3" height="19" fill={secondary} />
          <polygon points="25,11 38,26 25,26" fill={secondary} />
          <polygon points="21,14 11,26 21,26" fill={secondary} opacity="0.85" />
        </svg>
      );
    case 'cycle':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <circle cx="13" cy="31" r="7.5" fill="none" stroke={secondary} strokeWidth="2.5" />
          <circle cx="35" cy="31" r="7.5" fill="none" stroke={secondary} strokeWidth="2.5" />
          <path
            d="M13 31 L22 19 L31 19 L35 31 M22 19 L25 31 L13 31"
            fill="none"
            stroke={secondary}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path d="M29 15 L34 15" stroke={accent} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'sher':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <circle cx="24" cy="24" r="15" fill={secondary} />
          <circle cx="24" cy="24" r="10.5" fill={accent} />
          <circle cx="20" cy="22" r="1.8" fill={secondary} />
          <circle cx="28" cy="22" r="1.8" fill={secondary} />
          <polygon points="24,25 21,28 27,28" fill={secondary} />
          <path
            d="M19 31 Q24 34 29 31"
            fill="none"
            stroke={secondary}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'rocket':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <path d="M24 7 L31 20 L31 33 L17 33 L17 20 Z" fill={secondary} />
          <polygon points="17,26 10,34 17,33" fill={accent} />
          <polygon points="31,26 38,34 31,33" fill={accent} />
          <circle cx="24" cy="21" r="3" fill={accent} />
          <polygon points="21,34 24,42 27,34" fill="#FDE047" />
        </svg>
      );
    case 'patang':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <polygon points="24,7 39,22 24,37 9,22" fill={secondary} stroke={accent} strokeWidth="2" />
          <line x1="24" y1="7" x2="24" y2="37" stroke={accent} strokeWidth="1.8" />
          <path d="M9 22 Q24 15 39 22" fill="none" stroke={accent} strokeWidth="1.8" />
          <polygon points="24,37 20,43 28,43" fill={accent} />
        </svg>
      );
    case 'taj':
      return (
        <svg viewBox="0 0 48 48" className="w-7 h-7" aria-hidden="true">
          <path
            d="M8 33 L11 16 L18 24 L24 12 L30 24 L37 16 L40 33 Z"
            fill={secondary}
            stroke={accent}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <rect x="9" y="34" width="30" height="4" rx="1" fill={secondary} />
          <circle cx="24" cy="26" r="2.2" fill="#DC2626" />
        </svg>
      );
  }
}

export const MatchboxCard: React.FC<MatchboxCardProps> = ({
  brand,
  faceDown = false,
  size = 'md',
  className = '',
  highlighted = false,
  onClick,
  style,
}) => {
  const info = BRAND_MAP[brand];
  const sizeCls = SIZE_CLASSES[size];

  if (faceDown) {
    return (
      <div
        onClick={onClick}
        style={style}
        className={`${sizeCls} cardboard-back border border-[#C6B89D] shadow-[0_4px_12px_rgba(0,0,0,0.28)] relative select-none overflow-hidden flex items-center justify-center ${
          onClick ? 'cursor-pointer' : ''
        } ${className}`}
      >
        <div className="w-[82%] h-[84%] border border-dashed border-[#A69476]/80 rounded-xs flex flex-col items-center justify-center">
          <span className="text-[8px] font-bold tracking-widest text-[#6E5D42] uppercase">
            DECK
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      style={style}
      className={`${sizeCls} bg-[#F7F1E1] p-[3px] shadow-[0_6px_16px_rgba(0,0,0,0.32)] border ${
        highlighted
          ? 'border-[#F59E0B] ring-2 ring-[#F59E0B]'
          : 'border-[#D5C9AE]'
      } relative select-none overflow-hidden flex flex-col ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      <div
        className="w-full h-full rounded-[3px] flex flex-col items-center justify-between py-1 px-1 relative overflow-hidden"
        style={{ backgroundColor: info.primary }}
      >
        <div
          className="w-full text-center py-[1px] rounded-[2px] border border-black/15"
          style={{ backgroundColor: info.secondary }}
        >
          <span
            className="block font-display font-extrabold leading-none tracking-wider truncate px-0.5"
            style={{
              color: info.primary === '#EA580C' ? '#FACC15' : info.primary,
              fontSize: size === 'xs' ? '6.5px' : size === 'sm' ? '8px' : '10px',
            }}
          >
            {info.name}
          </span>
        </div>

        <div className="flex-1 flex items-center justify-center my-0.5">
          <div className="rounded-full p-0.5 bg-black/15 flex items-center justify-center">
            <BrandEmblem brandId={info.id} accent={info.accent} secondary={info.secondary} />
          </div>
        </div>

        <div className="w-full text-center">
          <div
            className="font-bold leading-none truncate"
            style={{
              color: info.secondary,
              fontSize: size === 'xs' ? '6.5px' : size === 'sm' ? '7.5px' : '9px',
            }}
          >
            {info.label}
          </div>
          {size !== 'xs' && (
            <div className="text-[6px] tracking-widest text-white/80 uppercase truncate mt-0.5">
              {info.tagline}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
