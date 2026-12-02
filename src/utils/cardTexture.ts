import * as THREE from 'three';
import { BRAND_MAP, MatchboxBrandId } from '../shared/matchbox';

const frontTextureCache = new Map<MatchboxBrandId, THREE.CanvasTexture>();
let backTextureCache: THREE.CanvasTexture | null = null;

export function getMatchboxFrontTexture(
  brandId: MatchboxBrandId,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const existing = frontTextureCache.get(brandId);
  if (existing) return existing;

  const info = BRAND_MAP[brandId];
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#F7F1E1';
  ctx.fillRect(0, 0, 256, 360);

  ctx.fillStyle = info.primary;
  ctx.fillRect(14, 14, 228, 332);

  ctx.fillStyle = info.secondary;
  ctx.fillRect(24, 24, 208, 56);

  ctx.fillStyle = info.primary === '#EA580C' ? '#18181B' : info.primary;
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(info.name, 128, 54);

  ctx.beginPath();
  ctx.arc(128, 180, 68, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(128, 180, 56, 0, Math.PI * 2);
  ctx.fillStyle = info.secondary;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = info.accent;
  ctx.stroke();

  ctx.fillStyle = info.primary;
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(info.label.toUpperCase(), 128, 182);

  ctx.fillStyle = info.secondary;
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(info.tagline, 128, 294);

  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('MATCHBOX CARD', 128, 322);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  frontTextureCache.set(brandId, texture);
  return texture;
}

export function getMatchboxBackTexture(maxAnisotropy: number): THREE.CanvasTexture {
  if (backTextureCache) return backTextureCache;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#EAE0CA';
  ctx.fillRect(0, 0, 256, 360);

  for (let i = 0; i < 650; i++) {
    const x = (i * 73) % 256;
    const y = (i * 137) % 360;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(110,90,60,0.14)' : 'rgba(255,255,255,0.25)';
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.strokeStyle = 'rgba(130, 110, 80, 0.55)';
  ctx.lineWidth = 4;
  ctx.setLineDash([10, 8]);
  ctx.strokeRect(18, 18, 220, 324);

  ctx.fillStyle = '#6E5D42';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MATCHBOX DECK', 128, 180);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  backTextureCache = texture;
  return texture;
}
