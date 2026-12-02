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

  const info = BRAND_MAP[brandId] || BRAND_MAP.nandi_red;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#F7F1E1';
  ctx.fillRect(0, 0, 256, 360);

  ctx.fillStyle = info.primary;
  ctx.fillRect(10, 10, 236, 340);

  ctx.fillStyle = info.secondary;
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(info.name.toUpperCase(), 128, 180);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  frontTextureCache.set(brandId, texture);

  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ctx.fillStyle = '#F7F1E1';
      ctx.fillRect(0, 0, 256, 360);
      const maxW = 240;
      const maxH = 344;
      const scale = Math.min(maxW / img.width, maxH / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const drawX = (256 - drawW) / 2;
      const drawY = (360 - drawH) / 2;
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      texture.needsUpdate = true;
    };
    img.src = info.image;
  }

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
