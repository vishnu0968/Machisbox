import React, { useEffect, useState } from 'react';
import { BRAND_MAP, MATCHBOX_BRANDS, MatchboxBrandId } from '../shared/matchbox';

interface MatchboxCardProps {
  brand: MatchboxBrandId;
  faceDown?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'grid';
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
  grid: 'w-full aspect-[5/7] rounded-md',
};

const BRAND_BG_CLASS: Record<MatchboxBrandId, string> = {
  nandi_red: 'bg-[#B91C1C]',
  nandi_yellow: 'bg-[#CA8A04]',
  ice_cream_blue: 'bg-[#1E3A8A]',
  ice_cream_orange: 'bg-[#EA580C]',
  patang_kite: 'bg-[#B45309]',
  vijay_red: 'bg-[#DC2626]',
  vijay_white: 'bg-[#15803D]',
  ginni_murga: 'bg-[#CA8A04]',
  ginni_skier: 'bg-[#0284C7]',
  maa_safety: 'bg-[#18181B]',
  cycle_green: 'bg-[#15803D]',
  coolie_blue: 'bg-[#0284C7]',
  fortune_extra: 'bg-[#DC2626]',
  vijay_raj: 'bg-[#1D4ED8]',
  asvam_horses: 'bg-[#0369A1]',
  juice_berry: 'bg-[#2563EB]',
  coolie_yellow: 'bg-[#CA8A04]',
  special_flame: 'bg-[#CA8A04]',
  deep_diya: 'bg-[#B91C1C]',
  bilal_kitchen: 'bg-[#CA8A04]',
  mechanic_wrench: 'bg-[#166534]',
};

// Keep strong references to preloaded Image objects so browser/WebView never evicts decoded bitmaps
const preloadedImages = new Map<MatchboxBrandId, HTMLImageElement>();
const decodedBrands = new Set<MatchboxBrandId>();
let preloadStarted = false;

export function preloadAllMatchboxCards(): void {
  if (typeof window === 'undefined' || preloadStarted) return;
  preloadStarted = true;

  for (const brand of MATCHBOX_BRANDS) {
    const img = new window.Image();
    img.decoding = 'sync';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .catch(() => undefined)
          .finally(() => {
            decodedBrands.add(brand.id);
          });
      } else {
        decodedBrands.add(brand.id);
      }
    };
    img.src = brand.image;
    preloadedImages.set(brand.id, img);
    if (img.complete && img.naturalWidth > 0) {
      decodedBrands.add(brand.id);
    }
  }
}

preloadAllMatchboxCards();

export const MatchboxCard: React.FC<MatchboxCardProps> = ({
  brand,
  faceDown = false,
  size = 'md',
  className = '',
  highlighted = false,
  onClick,
  style,
}) => {
  const info = BRAND_MAP[brand] || BRAND_MAP.nandi_red;
  const sizeCls = SIZE_CLASSES[size];
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(() => decodedBrands.has(info.id));

  useEffect(() => {
    preloadAllMatchboxCards();
    setImgError(false);
    setImgLoaded(decodedBrands.has(info.id));
  }, [info.id]);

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

  const fallbackBg = BRAND_BG_CLASS[info.id] || 'bg-[#B91C1C]';

  return (
    <div
      onClick={onClick}
      style={style}
      className={`${sizeCls} relative select-none flex items-center justify-center ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {(!imgLoaded || imgError) && (
        <div
          aria-hidden="true"
          className={`w-full h-full rounded-[4px] ${fallbackBg} flex flex-col items-center justify-center px-1 text-center text-white shadow-[0_4px_12px_rgba(0,0,0,0.28)]`}
        >
          <span className="text-[10px] leading-tight font-display font-extrabold tracking-tight drop-shadow-xs line-clamp-2">
            {info.name}
          </span>
          <span className="text-[7px] leading-tight uppercase tracking-wider text-white/85 mt-0.5 line-clamp-1">
            {info.tagline}
          </span>
        </div>
      )}

      {!imgError && (
        <img
          src={info.image}
          alt={info.name}
          draggable={false}
          loading="eager"
          decoding="sync"
          fetchPriority="high"
          onLoad={() => {
            decodedBrands.add(info.id);
            setImgLoaded(true);
          }}
          onError={() => setImgError(true)}
          className={`max-w-full max-h-full w-auto h-auto object-contain rounded-[4px] shadow-[0_6px_14px_rgba(0,0,0,0.36)] block ${
            imgLoaded ? '' : 'hidden'
          } ${highlighted ? 'ring-2 ring-[#F59E0B]' : ''}`}
        />
      )}
    </div>
  );
};
