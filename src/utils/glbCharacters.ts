import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

export type CharacterId = 'hero' | 'suneo' | 'baby' | 'tobot';

export interface CharacterSpec {
  id: CharacterId;
  name: string;
  modelUrl: string;
  targetHeight: number;
  walkSpeed: number;
  sprintSpeed: number;
  jumpSpeed: number;
  capsuleRadius: number;
  accentColor: string;
}

export const CHARACTER_SPECS: CharacterSpec[] = [
  {
    id: 'hero',
    name: 'Hero',
    modelUrl: '/models/low_poly_cartoon_character_rigged_humanoid.glb',
    targetHeight: 1.74,
    walkSpeed: 8.2,
    sprintSpeed: 12.2,
    jumpSpeed: 9.4,
    capsuleRadius: 0.45,
    accentColor: '#D9381E',
  },
  {
    id: 'suneo',
    name: 'Suneo',
    modelUrl: '/models/suneo.glb',
    targetHeight: 1.48,
    walkSpeed: 8.0,
    sprintSpeed: 11.8,
    jumpSpeed: 9.2,
    capsuleRadius: 0.42,
    accentColor: '#0EA5E9',
  },
  {
    id: 'baby',
    name: 'Baby',
    modelUrl: '/models/african_young_baby_high_quality_3d_character.glb',
    targetHeight: 1.28,
    walkSpeed: 7.6,
    sprintSpeed: 11.4,
    jumpSpeed: 9.0,
    capsuleRadius: 0.38,
    accentColor: '#F59E0B',
  },
  {
    id: 'tobot',
    name: 'Tobot Z',
    modelUrl: '/models/tobot_z_rigged.glb',
    targetHeight: 2.08,
    walkSpeed: 9.0,
    sprintSpeed: 13.4,
    jumpSpeed: 10.4,
    capsuleRadius: 0.52,
    accentColor: '#EF4444',
  },
];

export const CHARACTER_MAP: Record<CharacterId, CharacterSpec> = {
  hero: CHARACTER_SPECS[0],
  suneo: CHARACTER_SPECS[1],
  baby: CHARACTER_SPECS[2],
  tobot: CHARACTER_SPECS[3],
};

interface BoneCtrl {
  bone: THREE.Object3D;
  restQuat: THREE.Quaternion;
  pitchAxis: THREE.Vector3;
  rollAxis: THREE.Vector3;
}

export interface MotionInput {
  dt: number;
  elapsed: number;
  speed: number;
  maxSpeed: number;
  turnRate: number;
  grounded: boolean;
  velY: number;
  landSquash: number;
}

// Zero-GC scratch objects
const _worldRight = new THREE.Vector3(1, 0, 0);
const _worldForward = new THREE.Vector3(0, 0, 1);
const _invWorldQuat = new THREE.Quaternion();
const _deltaQuat = new THREE.Quaternion();
const _deltaQuat2 = new THREE.Quaternion();
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

function findBone(root: THREE.Object3D, patterns: RegExp[]): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (found) return;
    if (!obj.name) return;
    for (const pat of patterns) {
      if (pat.test(obj.name)) {
        found = obj;
        return;
      }
    }
  });
  return found;
}

function makeBoneCtrl(bone: THREE.Object3D | null): BoneCtrl | null {
  if (!bone) return null;
  bone.getWorldQuaternion(_invWorldQuat).invert();
  const pitchAxis = _worldRight.clone().applyQuaternion(_invWorldQuat).normalize();
  const rollAxis = _worldForward.clone().applyQuaternion(_invWorldQuat).normalize();
  return {
    bone,
    restQuat: bone.quaternion.clone(),
    pitchAxis,
    rollAxis,
  };
}

function applyBoneRot(ctrl: BoneCtrl | null, pitchAngle: number, rollAngle = 0) {
  if (!ctrl) return;
  _deltaQuat.setFromAxisAngle(ctrl.pitchAxis, pitchAngle);
  if (Math.abs(rollAngle) > 0.0001) {
    _deltaQuat2.setFromAxisAngle(ctrl.rollAxis, rollAngle);
    _deltaQuat.multiply(_deltaQuat2);
  }
  ctrl.bone.quaternion.copy(ctrl.restQuat).multiply(_deltaQuat);
}

export class CharacterActor {
  public readonly spec: CharacterSpec;
  public readonly root: THREE.Group;
  public readonly bodyTilt: THREE.Group;
  public readonly shadow: THREE.Mesh;
  private model: THREE.Object3D;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: {
    idle?: THREE.AnimationAction;
    walk?: THREE.AnimationAction;
    run?: THREE.AnimationAction;
    jump?: THREE.AnimationAction;
  } = {};
  private activeState: 'idle' | 'walk' | 'run' | 'jump' = 'idle';
  private activeAction: THREE.AnimationAction | null = null;
  private suneoAnchor: THREE.Object3D | null = null;
  private suneoRestX = 0;
  private suneoRestZ = 0;

  private bones: {
    thighL: BoneCtrl | null;
    thighR: BoneCtrl | null;
    calfL: BoneCtrl | null;
    calfR: BoneCtrl | null;
    armL: BoneCtrl | null;
    armR: BoneCtrl | null;
    forearmL: BoneCtrl | null;
    forearmR: BoneCtrl | null;
    spine: BoneCtrl | null;
    head: BoneCtrl | null;
  };

  private stridePhase = 0;
  private hasSkinnedBones = false;

  constructor(spec: CharacterSpec, gltf: GLTF, shadowTex: THREE.CanvasTexture) {
    this.spec = spec;
    this.root = new THREE.Group();
    this.bodyTilt = new THREE.Group();
    this.root.add(this.bodyTilt);

    // Contact shadow
    const shadowSize = Math.max(1.0, spec.capsuleRadius * 2.8);
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(shadowSize, shadowSize),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.03;
    this.root.add(this.shadow);

    this.model = gltf.scene;
    this.model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false; // prevents skinned meshes popping during animation
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && 'envMapIntensity' in m) {
            (m as THREE.MeshStandardMaterial).envMapIntensity = 0.7;
          }
        }
      }
    });

    // Compute world bounds in neutral rest pose & normalize to feet at y=0 facing +Z
    this.model.updateMatrixWorld(true);
    _box.setFromObject(this.model);
    _box.getSize(_size);
    _box.getCenter(_center);

    const rawHeight = Math.max(_size.y, 0.001);
    const normScale = spec.targetHeight / rawHeight;
    this.model.scale.multiplyScalar(normScale);

    this.model.updateMatrixWorld(true);
    _box.setFromObject(this.model);
    _box.getCenter(_center);

    this.model.position.x -= _center.x;
    this.model.position.z -= _center.z;
    this.model.position.y -= _box.min.y;

    this.bodyTilt.add(this.model);
    this.bodyTilt.updateMatrixWorld(true);

    // Setup skeletal / animation playback
    if (gltf.animations && gltf.animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(this.model);
      const clips = gltf.animations;
      const idleClip = clips[14] || clips[15] || clips[0];
      const walkClip = clips[0] || clips[1];
      const runClip = clips[1] || clips[0];
      const jumpClip = clips[13] || clips[12] || runClip;

      this.actions.idle = this.mixer.clipAction(idleClip);
      this.actions.walk = this.mixer.clipAction(walkClip);
      this.actions.run = this.mixer.clipAction(runClip);
      this.actions.jump = this.mixer.clipAction(jumpClip);

      this.actions.idle.play();
      this.activeAction = this.actions.idle;
      this.activeState = 'idle';

      const part0 = this.model.getObjectByName('part_00_0');
      if (part0) {
        this.suneoAnchor = part0;
        this.suneoRestX = part0.position.x;
        this.suneoRestZ = part0.position.z;
      }
    }

    this.bones = {
      thighL: makeBoneCtrl(findBone(this.model, [/^thigh_l/i, /^Hip_L/i])),
      thighR: makeBoneCtrl(findBone(this.model, [/^thigh_r/i, /^Hip_R/i])),
      calfL: makeBoneCtrl(findBone(this.model, [/^calf_l/i, /^Knee_L/i])),
      calfR: makeBoneCtrl(findBone(this.model, [/^calf_r/i, /^Knee_R/i])),
      armL: makeBoneCtrl(findBone(this.model, [/^upperarm_l/i, /^Shoulder_L/i])),
      armR: makeBoneCtrl(findBone(this.model, [/^upperarm_r/i, /^Shoulder_R/i])),
      forearmL: makeBoneCtrl(findBone(this.model, [/^lowerarm_l/i, /^Elbow_L/i])),
      forearmR: makeBoneCtrl(findBone(this.model, [/^lowerarm_r/i, /^Elbow_R/i])),
      spine: makeBoneCtrl(findBone(this.model, [/^spine_02/i, /^spine_01/i, /^Spine1_M/i])),
      head: makeBoneCtrl(findBone(this.model, [/^head_0/i, /^Head_M/i])),
    };

    this.hasSkinnedBones = Boolean(this.bones.thighL && this.bones.thighR);
  }

  private transitionState(next: 'idle' | 'walk' | 'run' | 'jump') {
    if (!this.mixer || this.activeState === next) return;
    const nextAction = this.actions[next];
    if (!nextAction) return;

    nextAction.reset();
    nextAction.setEffectiveTimeScale(next === 'run' ? 1.15 : 1.0);
    nextAction.setEffectiveWeight(1);
    nextAction.play();

    if (this.activeAction && this.activeAction !== nextAction) {
      this.activeAction.crossFadeTo(nextAction, 0.16, true);
    }
    this.activeAction = nextAction;
    this.activeState = next;
  }

  public update(m: MotionInput, groundOffsetY: number) {
    const speedRatio = THREE.MathUtils.clamp(m.speed / Math.max(1, m.maxSpeed), 0, 1.3);

    // Shadow shrinks with height above ground
    const heightAboveFloor = Math.max(0, this.root.position.y - groundOffsetY);
    const shadowScale = Math.max(0.45, 1 - heightAboveFloor * 0.16);
    this.shadow.position.y = groundOffsetY - this.root.position.y + 0.03;
    this.shadow.scale.set(shadowScale, shadowScale, 1);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0.16,
      0.55 - heightAboveFloor * 0.08,
    );

    // Subtle body lean into motion & banking into turns + landing squash/stretch
    const targetForwardLean = m.grounded ? speedRatio * 0.14 : THREE.MathUtils.clamp(-m.velY * 0.018, -0.14, 0.16);
    const targetBank = THREE.MathUtils.clamp(m.turnRate * 0.035, -0.18, 0.18);
    this.bodyTilt.rotation.x = THREE.MathUtils.damp(this.bodyTilt.rotation.x, targetForwardLean, 12, m.dt);
    this.bodyTilt.rotation.z = THREE.MathUtils.damp(this.bodyTilt.rotation.z, targetBank, 12, m.dt);

    const squashY = 1 - m.landSquash * 0.14 + (m.grounded ? 0 : THREE.MathUtils.clamp(m.velY * 0.01, -0.05, 0.07));
    const squashXZ = 1 / Math.sqrt(Math.max(0.82, squashY));
    this.bodyTilt.scale.set(squashXZ, squashY, squashXZ);

    // 1. Baked AnimationMixer (Suneo)
    if (this.mixer) {
      if (!m.grounded) {
        this.transitionState('jump');
      } else if (m.speed > this.spec.walkSpeed * 1.05) {
        this.transitionState('run');
      } else if (m.speed > 0.65) {
        this.transitionState('walk');
      } else {
        this.transitionState('idle');
      }
      this.mixer.update(m.dt);
      if (this.suneoAnchor) {
        this.suneoAnchor.position.x = this.suneoRestX;
        this.suneoAnchor.position.z = this.suneoRestZ;
      }
      return;
    }

    // 2. Rigged Procedural Skeleton Animation (Hero & Baby)
    if (this.hasSkinnedBones) {
      if (m.grounded && m.speed > 0.5) {
        this.stridePhase += m.dt * (5.8 + m.speed * 0.85);
        const amp = Math.min(0.88, 0.25 + speedRatio * 0.62);
        const legL = Math.sin(this.stridePhase) * amp;
        const legR = -legL;

        // Knee bends positively when leg swings back/lifts
        const kneeL = Math.max(0, -Math.cos(this.stridePhase)) * amp * 0.95;
        const kneeR = Math.max(0, Math.cos(this.stridePhase)) * amp * 0.95;

        applyBoneRot(this.bones.thighL, legL);
        applyBoneRot(this.bones.thighR, legR);
        applyBoneRot(this.bones.calfL, -kneeL);
        applyBoneRot(this.bones.calfR, -kneeR);

        applyBoneRot(this.bones.armL, -legL * 0.72, 0.06);
        applyBoneRot(this.bones.armR, legL * 0.72, -0.06);
        applyBoneRot(this.bones.forearmL, 0.35 + Math.max(0, legL) * 0.35);
        applyBoneRot(this.bones.forearmR, 0.35 + Math.max(0, -legL) * 0.35);

        applyBoneRot(this.bones.spine, speedRatio * 0.12);
        applyBoneRot(this.bones.head, -speedRatio * 0.08);
        this.bodyTilt.position.y = Math.abs(Math.cos(this.stridePhase)) * 0.06 * speedRatio;
      } else if (!m.grounded) {
        // Mid-air jump tuck pose
        const airTuck = THREE.MathUtils.clamp(-m.velY * 0.05, -0.35, 0.45);
        applyBoneRot(this.bones.thighL, -0.45 + airTuck * 0.4);
        applyBoneRot(this.bones.thighR, 0.32);
        applyBoneRot(this.bones.calfL, -0.55);
        applyBoneRot(this.bones.calfR, -0.25);
        applyBoneRot(this.bones.armL, -0.85, 0.3);
        applyBoneRot(this.bones.armR, -0.85, -0.3);
        applyBoneRot(this.bones.spine, 0.14);
        this.bodyTilt.position.y = THREE.MathUtils.damp(this.bodyTilt.position.y, 0, 10, m.dt);
      } else {
        // Gentle idle breathing
        const breathe = Math.sin(m.elapsed * 2.4);
        applyBoneRot(this.bones.thighL, 0);
        applyBoneRot(this.bones.thighR, 0);
        applyBoneRot(this.bones.calfL, 0);
        applyBoneRot(this.bones.calfR, 0);
        applyBoneRot(this.bones.armL, breathe * 0.03, 0.05);
        applyBoneRot(this.bones.armR, -breathe * 0.03, -0.05);
        applyBoneRot(this.bones.forearmL, 0.18);
        applyBoneRot(this.bones.forearmR, 0.18);
        applyBoneRot(this.bones.spine, breathe * 0.025);
        applyBoneRot(this.bones.head, Math.sin(m.elapsed * 1.1) * 0.04);
        this.bodyTilt.position.y = THREE.MathUtils.damp(this.bodyTilt.position.y, 0, 10, m.dt);
      }
      return;
    }

    // 3. Tobot Z Mech Hover-Stride Animation
    if (m.grounded && m.speed > 0.5) {
      this.stridePhase += m.dt * (6 + m.speed * 0.7);
      this.bodyTilt.position.y = 0.06 + Math.abs(Math.sin(this.stridePhase)) * 0.08 * speedRatio;
      this.bodyTilt.rotation.y = Math.sin(this.stridePhase) * 0.05 * speedRatio;
    } else if (!m.grounded) {
      this.bodyTilt.position.y = THREE.MathUtils.damp(this.bodyTilt.position.y, 0.08, 10, m.dt);
    } else {
      this.bodyTilt.position.y = 0.04 + Math.sin(m.elapsed * 2.8) * 0.035;
      this.bodyTilt.rotation.y = THREE.MathUtils.damp(this.bodyTilt.rotation.y, 0, 10, m.dt);
    }
  }
}

export async function loadAllCharacterActors(
  loader: GLTFLoader,
  shadowTex: THREE.CanvasTexture,
  onProgress?: (loadedCount: number, total: number) => void,
): Promise<Record<CharacterId, CharacterActor>> {
  let done = 0;
  const entries = await Promise.all(
    CHARACTER_SPECS.map(async (spec) => {
      const gltf = await loader.loadAsync(spec.modelUrl);
      done += 1;
      onProgress?.(done, CHARACTER_SPECS.length);
      return [spec.id, new CharacterActor(spec, gltf, shadowTex)] as const;
    }),
  );

  return Object.fromEntries(entries) as Record<CharacterId, CharacterActor>;
}
