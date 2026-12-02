import * as THREE from 'three';

export interface ColliderTriangle {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  nx: number;
  ny: number;
  nz: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface WalkableBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  spawnX: number;
  spawnY: number;
  spawnZ: number;
}

export interface ColliderOptions {
  preferredSpawns?: Array<[number, number]>;
  spawnScanMaxY?: number;
  spawnMinY?: number;
  spawnMaxY?: number;
  perimeterBounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  spotBounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  spotMinY?: number;
  spotMaxY?: number;
  spotSpacing?: number;
  shouldIncludeMesh?: (mesh: THREE.Mesh) => boolean;
}

const CELL_SIZE = 3.0;
const FLOOR_NORMAL_MIN_Y = 0.62;

// Zero-GC scratch vectors for triangle closest-point & ray intersection
const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();
const _ap = new THREE.Vector3();
const _bp = new THREE.Vector3();
const _cp = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _edge1 = new THREE.Vector3();
const _edge2 = new THREE.Vector3();
const _pvec = new THREE.Vector3();
const _tvec = new THREE.Vector3();
const _qvec = new THREE.Vector3();
const _rayDir = new THREE.Vector3();

function closestPointOnTriangle(
  px: number,
  py: number,
  pz: number,
  tri: ColliderTriangle,
  out: THREE.Vector3,
): THREE.Vector3 {
  _ab.set(tri.bx - tri.ax, tri.by - tri.ay, tri.bz - tri.az);
  _ac.set(tri.cx - tri.ax, tri.cy - tri.ay, tri.cz - tri.az);
  _ap.set(px - tri.ax, py - tri.ay, pz - tri.az);

  const d1 = _ab.dot(_ap);
  const d2 = _ac.dot(_ap);
  if (d1 <= 0 && d2 <= 0) return out.set(tri.ax, tri.ay, tri.az);

  _bp.set(px - tri.bx, py - tri.by, pz - tri.bz);
  const d3 = _ab.dot(_bp);
  const d4 = _ac.dot(_bp);
  if (d3 >= 0 && d4 <= d3) return out.set(tri.bx, tri.by, tri.bz);

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return out.set(tri.ax + _ab.x * v, tri.ay + _ab.y * v, tri.az + _ab.z * v);
  }

  _cp.set(px - tri.cx, py - tri.cy, pz - tri.cz);
  const d5 = _ab.dot(_cp);
  const d6 = _ac.dot(_cp);
  if (d6 >= 0 && d5 <= d6) return out.set(tri.cx, tri.cy, tri.cz);

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return out.set(tri.ax + _ac.x * w, tri.ay + _ac.y * w, tri.az + _ac.z * w);
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return out.set(
      tri.bx + (tri.cx - tri.bx) * w,
      tri.by + (tri.cy - tri.by) * w,
      tri.bz + (tri.cz - tri.bz) * w,
    );
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return out.set(
    tri.ax + _ab.x * v + _ac.x * w,
    tri.ay + _ab.y * v + _ac.y * w,
    tri.az + _ab.z * v + _ac.z * w,
  );
}

function rayIntersectsTriangle(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  tri: ColliderTriangle,
): number {
  _edge1.set(tri.bx - tri.ax, tri.by - tri.ay, tri.bz - tri.az);
  _edge2.set(tri.cx - tri.ax, tri.cy - tri.ay, tri.cz - tri.az);
  _rayDir.set(dx, dy, dz);
  _pvec.crossVectors(_rayDir, _edge2);
  const det = _edge1.dot(_pvec);
  if (Math.abs(det) < 1e-6) return -1;

  const invDet = 1 / det;
  _tvec.set(ox - tri.ax, oy - tri.ay, oz - tri.az);
  const u = _tvec.dot(_pvec) * invDet;
  if (u < 0 || u > 1) return -1;

  _qvec.crossVectors(_tvec, _edge1);
  const v = _rayDir.dot(_qvec) * invDet;
  if (v < 0 || u + v > 1) return -1;

  const t = _edge2.dot(_qvec) * invDet;
  if (t > 0.05 && t < maxDist) return t;
  return -1;
}

export class SpatialMeshCollider {
  private floorCells = new Map<string, ColliderTriangle[]>();
  private wallCells = new Map<string, ColliderTriangle[]>();
  private seenIds = new Set<ColliderTriangle>();
  private options: ColliderOptions;
  public readonly bounds: WalkableBounds;

  constructor(root: THREE.Object3D, options: ColliderOptions = {}) {
    this.options = options;
    root.updateMatrixWorld(true);

    let worldMinX = Infinity;
    let worldMaxX = -Infinity;
    let worldMinY = Infinity;
    let worldMaxY = -Infinity;
    let worldMinZ = Infinity;
    let worldMaxZ = -Infinity;

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
      if (options.shouldIncludeMesh && !options.shouldIncludeMesh(obj)) return;
      const geo = obj.geometry as THREE.BufferGeometry;
      const posAttr = geo.attributes.position;
      if (!posAttr) return;

      const mat = obj.matrixWorld;
      const index = geo.index;
      const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);

      for (let i = 0; i < triCount; i++) {
        const i0 = index ? index.getX(i * 3) : i * 3;
        const i1 = index ? index.getX(i * 3 + 1) : i * 3 + 1;
        const i2 = index ? index.getX(i * 3 + 2) : i * 3 + 2;

        _va.fromBufferAttribute(posAttr, i0).applyMatrix4(mat);
        _vb.fromBufferAttribute(posAttr, i1).applyMatrix4(mat);
        _vc.fromBufferAttribute(posAttr, i2).applyMatrix4(mat);

        _edge1.subVectors(_vb, _va);
        _edge2.subVectors(_vc, _va);
        _pvec.crossVectors(_edge1, _edge2);
        const len = _pvec.length();
        if (len < 1e-5) continue;
        _pvec.divideScalar(len);

        const minX = Math.min(_va.x, _vb.x, _vc.x);
        const maxX = Math.max(_va.x, _vb.x, _vc.x);
        const minY = Math.min(_va.y, _vb.y, _vc.y);
        const maxY = Math.max(_va.y, _vb.y, _vc.y);
        const minZ = Math.min(_va.z, _vb.z, _vc.z);
        const maxZ = Math.max(_va.z, _vb.z, _vc.z);

        if (minX < worldMinX) worldMinX = minX;
        if (maxX > worldMaxX) worldMaxX = maxX;
        if (minY < worldMinY) worldMinY = minY;
        if (maxY > worldMaxY) worldMaxY = maxY;
        if (minZ < worldMinZ) worldMinZ = minZ;
        if (maxZ > worldMaxZ) worldMaxZ = maxZ;

        const tri: ColliderTriangle = {
          ax: _va.x,
          ay: _va.y,
          az: _va.z,
          bx: _vb.x,
          by: _vb.y,
          bz: _vb.z,
          cx: _vc.x,
          cy: _vc.y,
          cz: _vc.z,
          nx: _pvec.x,
          ny: _pvec.y,
          nz: _pvec.z,
          minX,
          maxX,
          minY,
          maxY,
          minZ,
          maxZ,
        };

        const targetMap =
          Math.abs(tri.ny) >= FLOOR_NORMAL_MIN_Y ? this.floorCells : this.wallCells;

        const gx0 = Math.floor(minX / CELL_SIZE);
        const gx1 = Math.floor(maxX / CELL_SIZE);
        const gz0 = Math.floor(minZ / CELL_SIZE);
        const gz1 = Math.floor(maxZ / CELL_SIZE);

        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gz = gz0; gz <= gz1; gz++) {
            const key = `${gx},${gz}`;
            let bucket = targetMap.get(key);
            if (!bucket) {
              bucket = [];
              targetMap.set(key, bucket);
            }
            bucket.push(tri);
          }
        }
      }
    });

    // Determine best open spawn point
    const spawnCandidates: Array<[number, number]> = options.preferredSpawns ?? [
      [4, 0],
      [8, -6],
      [0, -10],
      [6, -16],
      [0, 6],
      [-4, -14],
    ];
    const safeMinY = Number.isFinite(worldMinY) ? worldMinY : 0;
    const safeMaxY = Number.isFinite(worldMaxY) ? worldMaxY : 20;
    const scanTopY = options.spawnScanMaxY ?? 9.5;
    const spawnMinY = options.spawnMinY ?? 4.5;
    const spawnMaxY = options.spawnMaxY ?? 9.5;

    let spawnX = spawnCandidates[0]?.[0] ?? 0;
    let spawnZ = spawnCandidates[0]?.[1] ?? 0;
    let spawnY = spawnMinY + 1.5;
    let foundSpawn = false;

    for (const [cx, cz] of spawnCandidates) {
      const hitY = this.sampleFloorY(cx, cz, scanTopY, 2.0);
      if (
        hitY !== null &&
        hitY >= spawnMinY &&
        hitY <= spawnMaxY &&
        !this.hasWallNear(cx, hitY, cz, 1.3)
      ) {
        spawnX = cx;
        spawnZ = cz;
        spawnY = hitY;
        foundSpawn = true;
        break;
      }
    }

    if (!foundSpawn) {
      const fallbackHit = this.sampleFloorY(spawnX, spawnZ, safeMaxY + 2, 2.0);
      if (fallbackHit !== null) {
        spawnY = fallbackHit;
      }
    }

    const pad = 4;
    const perimeter = options.perimeterBounds;
    this.bounds = {
      minX: perimeter ? perimeter.minX : Number.isFinite(worldMinX) ? worldMinX + pad : -45,
      maxX: perimeter ? perimeter.maxX : Number.isFinite(worldMaxX) ? worldMaxX - pad : 45,
      minY: safeMinY,
      maxY: safeMaxY,
      minZ: perimeter ? perimeter.minZ : Number.isFinite(worldMinZ) ? worldMinZ + pad : -60,
      maxZ: perimeter ? perimeter.maxZ : Number.isFinite(worldMaxZ) ? worldMaxZ - pad : 60,
      spawnX,
      spawnY,
      spawnZ,
    };
  }

  public sampleFloorY(
    x: number,
    z: number,
    currentFootY: number,
    maxStepUp = 0.72,
  ): number | null {
    const gx = Math.floor(x / CELL_SIZE);
    const gz = Math.floor(z / CELL_SIZE);
    const bucket = this.floorCells.get(`${gx},${gz}`);
    if (!bucket) return null;

    const maxAllowedY = currentFootY + maxStepUp;
    let bestY = -Infinity;

    for (let i = 0; i < bucket.length; i++) {
      const tri = bucket[i];
      if (x < tri.minX || x > tri.maxX || z < tri.minZ || z > tri.maxZ) continue;
      if (tri.minY > maxAllowedY) continue;

      const dX = x - tri.cx;
      const dZ = z - tri.cz;
      const dX21 = tri.cx - tri.bx;
      const dZ12 = tri.bz - tri.cz;
      const denom = dZ12 * (tri.ax - tri.cx) + dX21 * (tri.az - tri.cz);
      if (Math.abs(denom) < 1e-6) continue;

      const s = (dZ12 * dX + dX21 * dZ) / denom;
      const t = ((tri.cz - tri.az) * dX + (tri.ax - tri.cx) * dZ) / denom;
      const u = 1 - s - t;

      if (s >= -0.002 && t >= -0.002 && u >= -0.002) {
        const hitY = s * tri.ay + t * tri.by + u * tri.cy;
        if (hitY <= maxAllowedY && hitY > bestY) {
          bestY = hitY;
        }
      }
    }

    return bestY > -Infinity ? bestY : null;
  }

  public hasWallNear(x: number, footY: number, z: number, radius: number): boolean {
    const gx0 = Math.floor((x - radius) / CELL_SIZE);
    const gx1 = Math.floor((x + radius) / CELL_SIZE);
    const gz0 = Math.floor((z - radius) / CELL_SIZE);
    const gz1 = Math.floor((z + radius) / CELL_SIZE);

    const lowY = footY + 0.65;
    const highY = footY + 1.75;
    const probeY = footY + 1.05;
    const rSq = radius * radius;

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const bucket = this.wallCells.get(`${gx},${gz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const tri = bucket[i];
          if (tri.maxY < lowY || tri.minY > highY) continue;
          if (
            tri.maxX < x - radius ||
            tri.minX > x + radius ||
            tri.maxZ < z - radius ||
            tri.minZ > z + radius
          ) {
            continue;
          }
          closestPointOnTriangle(x, probeY, z, tri, _closest);
          const dx = x - _closest.x;
          const dz = z - _closest.z;
          if (dx * dx + dz * dz < rSq) return true;
        }
      }
    }
    return false;
  }

  public resolveWallCollisions(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    radius: number,
    height: number,
    stepHeight: number,
  ): void {
    const gx0 = Math.floor((pos.x - radius) / CELL_SIZE);
    const gx1 = Math.floor((pos.x + radius) / CELL_SIZE);
    const gz0 = Math.floor((pos.z - radius) / CELL_SIZE);
    const gz1 = Math.floor((pos.z + radius) / CELL_SIZE);

    const lowY = pos.y + stepHeight;
    const highY = pos.y + height;
    const rSq = radius * radius;

    this.seenIds.clear();

    // Two sample heights inside capsule torso (lower waist + upper chest)
    const sampleOffsets = [stepHeight + 0.25, Math.min(height - 0.22, stepHeight + 0.72)];

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const bucket = this.wallCells.get(`${gx},${gz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const tri = bucket[i];
          if (this.seenIds.has(tri)) continue;
          if (tri.maxY < lowY || tri.minY > highY) continue;
          if (
            tri.maxX < pos.x - radius ||
            tri.minX > pos.x + radius ||
            tri.maxZ < pos.z - radius ||
            tri.minZ > pos.z + radius
          ) {
            continue;
          }
          this.seenIds.add(tri);

          for (let s = 0; s < sampleOffsets.length; s++) {
            const probeY = pos.y + sampleOffsets[s];
            closestPointOnTriangle(pos.x, probeY, pos.z, tri, _closest);
            const dx = pos.x - _closest.x;
            const dz = pos.z - _closest.z;
            const distSq = dx * dx + dz * dz;
            if (distSq < rSq && distSq > 1e-8) {
              const dist = Math.sqrt(distSq);
              const push = radius - dist;
              const nx = dx / dist;
              const nz = dz / dist;
              pos.x += nx * push;
              pos.z += nz * push;

              const vn = vel.x * nx + vel.z * nz;
              if (vn < 0) {
                vel.x -= vn * nx;
                vel.z -= vn * nz;
              }
            }
          }
        }
      }
    }
  }

  public clipCameraPosition(
    origin: THREE.Vector3,
    desired: THREE.Vector3,
    out: THREE.Vector3,
    minClearance = 0.55,
  ): THREE.Vector3 {
    const dx = desired.x - origin.x;
    const dy = desired.y - origin.y;
    const dz = desired.z - origin.z;
    const maxDist = Math.hypot(dx, dy, dz);
    if (maxDist < 0.2) return out.copy(desired);

    const invD = 1 / maxDist;
    const ndx = dx * invD;
    const ndy = dy * invD;
    const ndz = dz * invD;

    const minX = Math.min(origin.x, desired.x);
    const maxX = Math.max(origin.x, desired.x);
    const minZ = Math.min(origin.z, desired.z);
    const maxZ = Math.max(origin.z, desired.z);

    const gx0 = Math.floor(minX / CELL_SIZE);
    const gx1 = Math.floor(maxX / CELL_SIZE);
    const gz0 = Math.floor(minZ / CELL_SIZE);
    const gz1 = Math.floor(maxZ / CELL_SIZE);

    let closestHit = maxDist;
    this.seenIds.clear();

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const walls = this.wallCells.get(`${gx},${gz}`);
        if (walls) {
          for (let i = 0; i < walls.length; i++) {
            const tri = walls[i];
            if (this.seenIds.has(tri)) continue;
            this.seenIds.add(tri);
            const t = rayIntersectsTriangle(
              origin.x,
              origin.y,
              origin.z,
              ndx,
              ndy,
              ndz,
              closestHit,
              tri,
            );
            if (t > 0 && t < closestHit) closestHit = t;
          }
        }
        const floors = this.floorCells.get(`${gx},${gz}`);
        if (floors) {
          for (let i = 0; i < floors.length; i++) {
            const tri = floors[i];
            if (this.seenIds.has(tri)) continue;
            this.seenIds.add(tri);
            const t = rayIntersectsTriangle(
              origin.x,
              origin.y,
              origin.z,
              ndx,
              ndy,
              ndz,
              closestHit,
              tri,
            );
            if (t > 0 && t < closestHit) closestHit = t;
          }
        }
      }
    }

    const safeDist = Math.max(1.8, closestHit - minClearance);
    if (safeDist < maxDist) {
      return out.set(
        origin.x + ndx * safeDist,
        origin.y + ndy * safeDist,
        origin.z + ndz * safeDist,
      );
    }
    return out.copy(desired);
  }

  public findWalkableSpots(count: number): Array<{ x: number; y: number; z: number }> {
    const spots: Array<{ x: number; y: number; z: number }> = [];
    const minSpacing = this.options.spotSpacing ?? 6.2;
    const minSpacingSq = minSpacing * minSpacing;

    const spotBounds = this.options.spotBounds ?? {
      minX: -42,
      maxX: 42,
      minZ: -54,
      maxZ: 54,
    };
    const spotMinY = this.options.spotMinY ?? 4.8;
    const spotMaxY = this.options.spotMaxY ?? 8.2;
    const spanX = Math.max(10, spotBounds.maxX - spotBounds.minX);
    const spanZ = Math.max(10, spotBounds.maxZ - spotBounds.minZ);
    const step = Math.max(5, Math.round(Math.max(spanX, spanZ) / 22));

    // Deterministic candidate grid over town plaza, hills, streets & beaches
    const candidates: Array<[number, number]> = [];
    for (let z = spotBounds.minZ; z <= spotBounds.maxZ; z += step) {
      for (let x = spotBounds.minX; x <= spotBounds.maxX; x += step) {
        candidates.push([x, z]);
      }
    }

    // Golden-ratio shuffle so spots spread organically across the active village
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = (i * 37 + 13) % (i + 1);
      const tmp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = tmp;
    }

    for (const [cx, cz] of candidates) {
      if (spots.length >= count) break;
      const distSpawnSq =
        (cx - this.bounds.spawnX) ** 2 + (cz - this.bounds.spawnZ) ** 2;
      if (distSpawnSq < 16) continue;

      const floorY = this.sampleFloorY(cx, cz, spotMaxY, 2.2);
      if (floorY === null || floorY < spotMinY || floorY > spotMaxY) continue;

      // Ensure nearby ground is flat enough and clear of walls
      const n1 = this.sampleFloorY(cx + 0.9, cz, floorY + 0.5, 0.8);
      const n2 = this.sampleFloorY(cx - 0.9, cz, floorY + 0.5, 0.8);
      if (n1 === null || n2 === null) continue;
      if (Math.abs(n1 - floorY) > 0.75 || Math.abs(n2 - floorY) > 0.75) continue;
      if (this.hasWallNear(cx, floorY, cz, 1.15)) continue;

      let tooClose = false;
      for (const existing of spots) {
        const dx = existing.x - cx;
        const dz = existing.z - cz;
        if (dx * dx + dz * dz < minSpacingSq) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        spots.push({ x: cx, y: floorY, z: cz });
      }
    }

    // Fallback ring near spawn if fewer spots found
    let fallbackIdx = 0;
    while (spots.length < Math.min(count, 10) && fallbackIdx < 16) {
      const ang = (fallbackIdx / 16) * Math.PI * 2;
      const fx = this.bounds.spawnX + Math.cos(ang) * 7.5;
      const fz = this.bounds.spawnZ + Math.sin(ang) * 7.5;
      const fy = this.sampleFloorY(fx, fz, this.bounds.spawnY + 1.2, 1.5);
      if (fy !== null) {
        spots.push({ x: fx, y: fy, z: fz });
      }
      fallbackIdx++;
    }

    return spots;
  }
}
