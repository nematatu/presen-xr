import * as THREE from 'three';
import type { RoomConfig, Seat, SeatLayout } from '../core/layout';
import { SEATED_EYE_HEIGHT, STANDING_EYE_HEIGHT } from '../core/layout';
import { personLook } from '../core/occupancy';
import { fitSlide, type SlideAlign, type Vec3 } from '../core/optics';
import {
  clampFov,
  clampPitch,
  FOV_RANGE,
  wrapAngle,
  yawPitchTowards,
} from './camera';

const PEOPLE_SEED = 7;

function disposeTree(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => disposeMaterial(m));
    else if (mat) disposeMaterial(mat);
  });
}

function disposeMaterial(m: THREE.Material) {
  for (const v of Object.values(m)) {
    if (v instanceof THREE.Texture) v.dispose();
  }
  m.dispose();
}

function noiseTexture(base: [number, number, number], amp: number, size = 256, stripes = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const y = Math.floor(i / size);
    const n = (Math.random() - 0.5) * amp + (stripes && y % 32 < 1 ? -10 : 0);
    img.data[i * 4] = base[0] + n;
    img.data[i * 4 + 1] = base[1] + n;
    img.data[i * 4 + 2] = base[2] + n;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Collects instance transforms for one part, then builds a single InstancedMesh. */
class InstanceBatch {
  matrices: THREE.Matrix4[] = [];
  colors: THREE.Color[] = [];
  constructor(
    private geometry: THREE.BufferGeometry,
    private material: THREE.Material,
  ) {}
  add(m: THREE.Matrix4, color?: number) {
    this.matrices.push(m.clone());
    if (color !== undefined) this.colors.push(new THREE.Color(color));
  }
  build(name: string): THREE.InstancedMesh | null {
    if (this.matrices.length === 0) {
      this.geometry.dispose();
      this.material.dispose();
      return null;
    }
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, this.matrices.length);
    mesh.name = name;
    this.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    if (this.colors.length === this.matrices.length) {
      this.colors.forEach((c, i) => mesh.setColorAt(i, c));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();

function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  tmpE.set(rx, ry, rz, 'YXZ');
  tmpQ.setFromEuler(tmpE);
  tmpV.set(x, y, z);
  tmpS.set(sx, sy, sz);
  return new THREE.Matrix4().compose(tmpV, tmpQ, tmpS);
}

export interface WorldStats {
  people: number;
  chairs: number;
  desks: number;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private roomGroup = new THREE.Group();
  private peopleGroup = new THREE.Group();
  private presenter = new THREE.Group();
  private slideMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private slideTexture: THREE.Texture | null = null;
  private room: RoomConfig | null = null;
  private slideAspect = 16 / 9;
  private slideAlign: SlideAlign = 'top';

  yaw = 0;
  pitch = 0;
  fov: number = FOV_RANGE.default;
  eye = new THREE.Vector3(0, SEATED_EYE_HEIGHT, 8);
  stats: WorldStats = { people: 0, chairs: 0, desks: 0 };
  frames = 0;

  private dirty = true;
  private raf = 0;
  onRender: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.scene.background = new THREE.Color(0x2a2d33);

    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.05, 300);
    this.camera.rotation.order = 'YXZ';

    const hemi = new THREE.HemisphereLight(0xfdfcf8, 0x4a4640, 1.6);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(2, 10, 6);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdfe7ff, 0.35);
    fill.position.set(-4, 3, -2);
    this.scene.add(fill);

    const slideMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.slideMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), slideMat);
    this.slideMesh.name = 'slide';

    this.scene.add(this.roomGroup, this.peopleGroup, this.presenter, this.slideMesh);
    this.buildPresenter();
    this.resize();
    this.loop();
  }

  // ------------------------------------------------------------------ lifecycle

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.dirty) {
      this.dirty = false;
      this.renderNow();
    }
  };

  renderNow() {
    this.camera.fov = this.fov;
    this.camera.position.copy(this.eye);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    this.onRender?.();
  }

  requestRender() {
    this.dirty = true;
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = parent?.clientWidth || window.innerWidth;
    const h = parent?.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.requestRender();
  }

  get viewportHeight(): number {
    return this.canvas.clientHeight || this.canvas.height;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    disposeTree(this.scene);
    this.renderer.dispose();
  }

  /** Read back a small block of pixels from the centre (for tests / diagnostics). */
  sampleCentre(size = 32): { mean: number; variance: number } {
    this.renderNow();
    const gl = this.renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const s = Math.min(size, w, h);
    const buf = new Uint8Array(s * s * 4);
    gl.readPixels(Math.floor((w - s) / 2), Math.floor((h - s) / 2), s, s, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let sum = 0;
    let sum2 = 0;
    const n = s * s;
    for (let i = 0; i < n; i++) {
      const l = (buf[i * 4] + buf[i * 4 + 1] + buf[i * 4 + 2]) / 3;
      sum += l;
      sum2 += l * l;
    }
    const mean = sum / n;
    return { mean, variance: sum2 / n - mean * mean };
  }

  // ------------------------------------------------------------------ camera

  setEye(p: Vec3) {
    this.eye.set(p.x, p.y, p.z);
    this.requestRender();
  }

  lookAt(target: Vec3) {
    const { yaw, pitch } = yawPitchTowards(this.eye, target);
    this.yaw = yaw;
    this.pitch = clampPitch(pitch);
    this.requestRender();
  }

  rotate(dYaw: number, dPitch: number) {
    this.yaw = wrapAngle(this.yaw + dYaw);
    this.pitch = clampPitch(this.pitch + dPitch);
    this.requestRender();
  }

  setFov(fov: number) {
    this.fov = clampFov(fov);
    this.requestRender();
  }

  // ------------------------------------------------------------------ slide

  slideCentre(): Vec3 {
    const room = this.room;
    if (!room) return { x: 0, y: 2, z: 0 };
    const fit = fitSlide(room.screenWidth, room.screenHeight, this.slideAspect, this.slideAlign);
    return { x: 0, y: room.screenBottom + room.screenHeight / 2 + fit.offsetY, z: 0.03 };
  }

  slideHeight(): number {
    const room = this.room;
    if (!room) return 1;
    return fitSlide(room.screenWidth, room.screenHeight, this.slideAspect, this.slideAlign).height;
  }

  slideWidth(): number {
    const room = this.room;
    if (!room) return 1;
    return fitSlide(room.screenWidth, room.screenHeight, this.slideAspect, this.slideAlign).width;
  }

  setSlide(canvas: HTMLCanvasElement | null, aspect: number, align: SlideAlign) {
    this.slideAspect = aspect > 0 ? aspect : 16 / 9;
    this.slideAlign = align;
    if (canvas) {
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      this.slideTexture?.dispose();
      this.slideTexture = tex;
      this.slideMesh.material.map = tex;
      this.slideMesh.material.needsUpdate = true;
    }
    this.layoutSlide();
  }

  setSlideAlign(align: SlideAlign) {
    this.slideAlign = align;
    this.layoutSlide();
  }

  private layoutSlide() {
    const room = this.room;
    if (!room) return;
    const fit = fitSlide(room.screenWidth, room.screenHeight, this.slideAspect, this.slideAlign);
    const c = this.slideCentre();
    this.slideMesh.scale.set(fit.width, fit.height, 1);
    this.slideMesh.position.set(c.x, c.y, c.z);
    this.requestRender();
  }

  // ------------------------------------------------------------------ room

  presenterSpot(): { lectern: Vec3; eye: Vec3 } {
    const room = this.room!;
    const x = Math.max(-room.width / 2 + 0.6, -room.screenWidth / 2 - 0.9);
    return {
      lectern: { x, y: 0, z: 1.3 },
      eye: { x, y: STANDING_EYE_HEIGHT, z: 0.85 },
    };
  }

  setPresenterVisible(v: boolean) {
    this.presenter.visible = v;
    this.requestRender();
  }

  setRoom(room: RoomConfig, layout: SeatLayout) {
    this.room = room;
    disposeTree(this.roomGroup);
    this.roomGroup.clear();
    const g = this.roomGroup;
    const { width: W, depth: D, height: H } = room;

    // shell
    const floorTex = noiseTexture([92, 96, 104], 26);
    floorTex.repeat.set(W / 2, D / 2);
    const wallTex = noiseTexture([226, 226, 222], 6, 128, true);
    wallTex.repeat.set(W / 3, H / 3);
    const ceilTex = noiseTexture([236, 236, 234], 8, 128);
    ceilTex.repeat.set(W / 1.2, D / 1.2);
    const wall = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.92, side: THREE.BackSide });
    const front = new THREE.MeshStandardMaterial({ color: 0xd8d8d4, roughness: 0.95, side: THREE.BackSide });
    const mats = [
      wall,
      wall,
      // the ceiling only receives bounce light in reality; fake it with a little emission
      new THREE.MeshStandardMaterial({
        map: ceilTex,
        roughness: 1,
        side: THREE.BackSide,
        emissive: 0xffffff,
        emissiveMap: ceilTex,
        emissiveIntensity: 0.55,
      }),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 1, side: THREE.BackSide }),
      wall,
      front,
    ];
    const shell = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), mats);
    shell.position.set(0, H / 2, D / 2);
    shell.name = 'shell';
    g.add(shell);

    // skirting board
    const skirtMat = new THREE.MeshStandardMaterial({ color: 0x5b5f66, roughness: 0.8 });
    const skirtSides = new InstanceBatch(new THREE.BoxGeometry(1, 1, 1), skirtMat);
    skirtSides.add(trs(-W / 2 + 0.01, 0.05, D / 2, 0, 0, 0, 0.02, 0.1, D));
    skirtSides.add(trs(W / 2 - 0.01, 0.05, D / 2, 0, 0, 0, 0.02, 0.1, D));
    skirtSides.add(trs(0, 0.05, D - 0.01, 0, 0, 0, W, 0.1, 0.02));
    skirtSides.add(trs(0, 0.05, 0.01, 0, 0, 0, W, 0.1, 0.02));
    const skirt = skirtSides.build('skirting');
    if (skirt) g.add(skirt);

    // ceiling light panels
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.4 });
    const lights = new InstanceBatch(new THREE.BoxGeometry(0.16, 0.04, 2.4), lightMat);
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x303236, roughness: 0.6 });
    const housings = new InstanceBatch(new THREE.BoxGeometry(0.24, 0.05, 2.5), housingMat);
    const cols = Math.max(1, Math.round(W / 3.2));
    const rows = Math.max(1, Math.round(D / 3.4));
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const x = -W / 2 + (i + 0.5) * (W / cols);
        const z = (j + 0.5) * (D / rows);
        housings.add(trs(x, H - 0.025, z, 0, 0.0, 0));
        lights.add(trs(x, H - 0.055, z));
      }
    }
    for (const [b, n] of [[housings, 'light-housings'], [lights, 'lights']] as const) {
      const m = b.build(n);
      if (m) g.add(m);
    }

    // double door on the right wall, near the back
    const doorMat = new THREE.MeshStandardMaterial({ color: 0xbfc3c8, roughness: 0.5, metalness: 0.2 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x6b7079, roughness: 0.5, metalness: 0.3 });
    const doorZ = Math.max(1.5, D - 2.2);
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.24, 1.9), frameMat);
    doorFrame.position.set(W / 2 - 0.03, 1.12, doorZ);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.12, 1.78), doorMat);
    door.position.set(W / 2 - 0.035, 1.06, doorZ);
    const doorGap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.0, 0.015), frameMat);
    doorGap.position.set(W / 2 - 0.04, 1.06, doorZ);
    g.add(doorFrame, door, doorGap);
    // second door at the front on the left wall (common in meeting rooms)
    const door2 = door.clone();
    door2.position.set(-W / 2 + 0.035, 1.06, Math.min(D - 1, 2.0));
    const frame2 = doorFrame.clone();
    frame2.position.set(-W / 2 + 0.03, 1.12, Math.min(D - 1, 2.0));
    g.add(frame2, door2);

    // projection screen
    const sw = room.screenWidth;
    const sh = room.screenHeight;
    const sb = room.screenBottom;
    const border = new THREE.Mesh(
      new THREE.BoxGeometry(sw + 0.08, sh + 0.08, 0.015),
      new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }),
    );
    border.position.set(0, sb + sh / 2, 0.012);
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(sw, sh),
      new THREE.MeshBasicMaterial({ color: 0xbdbdbd, toneMapped: false }),
    );
    surface.position.set(0, sb + sh / 2, 0.022);
    surface.name = 'screen';
    const caseTop = Math.min(H - 0.1, sb + sh + 0.12);
    const casing = new THREE.Mesh(
      new THREE.BoxGeometry(sw + 0.4, 0.14, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xe5e5e5, roughness: 0.6 }),
    );
    casing.position.set(0, caseTop, 0.09);
    g.add(border, surface, casing);

    // lectern
    const spot = this.presenterSpot();
    const lectern = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 1.05, 0.45),
      new THREE.MeshStandardMaterial({ color: 0x3d3a36, roughness: 0.7 }),
    );
    lectern.position.set(spot.lectern.x, 0.525, spot.lectern.z);
    const lecternTop = new THREE.Mesh(
      new THREE.BoxGeometry(0.66, 0.04, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x2a2826, roughness: 0.6 }),
    );
    lecternTop.position.set(spot.lectern.x, 1.07, spot.lectern.z - 0.02);
    lecternTop.rotation.x = -0.18;
    const laptop = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.22, 0.01),
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.6, roughness: 0.3 }),
    );
    laptop.position.set(spot.lectern.x, 1.2, spot.lectern.z + 0.08);
    laptop.rotation.x = -0.3;
    g.add(lectern, lecternTop, laptop);
    this.presenter.position.set(spot.eye.x, 0, spot.eye.z);

    // furniture
    this.buildFurniture(room, layout);
    this.layoutSlide();
  }

  private buildFurniture(room: RoomConfig, layout: SeatLayout) {
    const g = this.roomGroup;
    const theater = room.layout === 'theater';
    const chairMat = new THREE.MeshStandardMaterial({ color: theater ? 0x7a2b33 : 0x334155, roughness: 0.85 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.35, metalness: 0.7 });

    const seat = new InstanceBatch(new THREE.BoxGeometry(0.46, 0.07, 0.44), chairMat);
    const back = new InstanceBatch(new THREE.BoxGeometry(0.44, theater ? 0.6 : 0.36, 0.05), chairMat.clone());
    const legs = new InstanceBatch(new THREE.CylinderGeometry(0.012, 0.012, 0.44, 6), metal);
    const arms = new InstanceBatch(new THREE.BoxGeometry(0.05, 0.05, 0.42), metal.clone());

    for (const s of layout.seats) {
      seat.add(trs(s.x, 0.45, s.z));
      back.add(trs(s.x, theater ? 0.82 : 0.71, s.z + 0.22, -0.12));
      if (theater) {
        arms.add(trs(s.x - 0.25, 0.64, s.z));
      } else {
        for (const [lx, lz] of [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]]) {
          legs.add(trs(s.x + lx, 0.22, s.z + lz));
        }
      }
    }
    const pieces: Array<[InstanceBatch, string]> = [
      [seat, 'chair-seats'],
      [back, 'chair-backs'],
      [legs, 'chair-legs'],
      [arms, 'chair-arms'],
    ];

    const deskTopMat = new THREE.MeshStandardMaterial({ color: 0xeeece6, roughness: 0.55 });
    const deskSideMat = new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.6, metalness: 0.3 });
    const deskTops = new InstanceBatch(new THREE.BoxGeometry(1, 0.03, 0.45), deskTopMat);
    const deskSides = new InstanceBatch(new THREE.BoxGeometry(0.035, 0.7, 0.4), deskSideMat);
    const deskPanels = new InstanceBatch(new THREE.BoxGeometry(1, 0.28, 0.015), deskSideMat.clone());
    for (const d of layout.desks) {
      deskTops.add(trs(d.x, 0.715, d.z, 0, 0, 0, d.width, 1, 1));
      deskSides.add(trs(d.x - d.width / 2 + 0.04, 0.35, d.z));
      deskSides.add(trs(d.x + d.width / 2 - 0.04, 0.35, d.z));
      deskPanels.add(trs(d.x, 0.52, d.z - 0.18, 0, 0, 0, d.width - 0.1, 1, 1));
    }
    pieces.push([deskTops, 'desk-tops'], [deskSides, 'desk-sides'], [deskPanels, 'desk-panels']);

    for (const [b, n] of pieces) {
      const m = b.build(n);
      if (m) g.add(m);
    }
    this.stats.chairs = layout.seats.length;
    this.stats.desks = layout.desks.length;
  }

  // ------------------------------------------------------------------ people

  setPeople(seats: readonly Seat[], occupied: ReadonlySet<string>) {
    disposeTree(this.peopleGroup);
    this.peopleGroup.clear();
    const std = (roughness = 0.9) => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness });
    const torso = new InstanceBatch(new THREE.CapsuleGeometry(0.16, 0.32, 6, 14), std());
    const pants = new InstanceBatch(new THREE.BoxGeometry(0.15, 0.13, 0.44), std());
    const arm = new InstanceBatch(new THREE.CapsuleGeometry(0.048, 0.3, 4, 8), std());
    const neck = new InstanceBatch(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 10), std(0.7));
    const head = new InstanceBatch(new THREE.SphereGeometry(0.095, 20, 16), std(0.7));
    const hair = new InstanceBatch(new THREE.SphereGeometry(0.103, 20, 16), std(0.75));
    const hairLong = new InstanceBatch(new THREE.CapsuleGeometry(0.085, 0.16, 4, 12), std(0.75));

    const base = new THREE.Matrix4();
    const upper = new THREE.Matrix4();
    const headM = new THREE.Matrix4();
    let count = 0;
    for (const s of seats) {
      if (!occupied.has(s.id)) continue;
      count++;
      const look = personLook(s.id, PEOPLE_SEED);
      const k = look.scale;
      base.copy(trs(s.x, 0, s.z + 0.02, 0, 0, 0, k, k, k));
      // upper body pivots at the hips (y = 0.5)
      upper.copy(base).multiply(trs(0, 0.5, 0, 0, 0, look.lean)).multiply(trs(0, -0.5, 0));
      headM.copy(upper).multiply(trs(0, 1.18, 0, 0, look.headYaw, 0));

      torso.add(tmpM.copy(upper).multiply(trs(0, 0.8, 0.02, 0.06, 0, 0, 1.22, 1, 0.72)), look.clothes);
      pants.add(tmpM.copy(base).multiply(trs(-0.09, 0.53, -0.18)), 0x2d3038);
      pants.add(tmpM.copy(base).multiply(trs(0.09, 0.53, -0.18)), 0x2d3038);
      arm.add(tmpM.copy(upper).multiply(trs(-0.22, 0.83, -0.05, 0.55, 0, 0.08)), look.clothes);
      arm.add(tmpM.copy(upper).multiply(trs(0.22, 0.83, -0.05, 0.55, 0, -0.08)), look.clothes);
      neck.add(tmpM.copy(upper).multiply(trs(0, 1.1, 0.01)), look.skin);
      head.add(tmpM.copy(headM).multiply(trs(0, 0, 0, 0, 0, 0, 0.95, 1.1, 1)), look.skin);
      hair.add(tmpM.copy(headM).multiply(trs(0, 0.022, 0.02, 0, 0, 0, 1.0, 1.05, 1.0)), look.hair);
      if (look.longHair) {
        hairLong.add(tmpM.copy(headM).multiply(trs(0, -0.1, 0.055, 0.15, 0, 0, 1.15, 1, 0.55)), look.hair);
      }
    }
    const parts: Array<[InstanceBatch, string]> = [
      [torso, 'torsos'],
      [pants, 'legs'],
      [arm, 'arms'],
      [neck, 'necks'],
      [head, 'heads'],
      [hair, 'hair'],
      [hairLong, 'hair-long'],
    ];
    for (const [b, n] of parts) {
      const m = b.build(n);
      if (m) this.peopleGroup.add(m);
    }
    this.stats.people = count;
    this.requestRender();
  }

  private buildPresenter() {
    const g = this.presenter;
    const mat = (c: number, r = 0.85) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const legs = mat(0x1f2937);
    for (const x of [-0.09, 0.09]) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.72, 4, 10), legs);
      leg.position.set(x, 0.43, 0);
      g.add(leg);
    }
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 6, 14), mat(0x111827));
    body.position.set(0, 1.12, 0);
    body.scale.set(1.2, 1, 0.7);
    const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.02), mat(0xf8fafc));
    shirt.position.set(0, 1.25, 0.12);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), mat(0xe8bd9c, 0.7));
    head.scale.set(0.95, 1.1, 1);
    head.position.set(0, 1.62, 0);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.106, 20, 16), mat(0x1f1a17, 0.75));
    hair.position.set(0, 1.645, -0.02);
    for (const x of [-0.24, 0.24]) {
      const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.5, 4, 8), mat(0x111827));
      a.position.set(x, 1.1, 0.05);
      a.rotation.x = -0.25;
      g.add(a);
    }
    g.add(body, shirt, head, hair);
    // presenter faces the audience (+z): the hair offset above is at -z (back of head)
  }
}
