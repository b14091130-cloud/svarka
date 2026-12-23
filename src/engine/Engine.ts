import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildWorkshop, BENCH, BENCH_TOP } from './workshop';
import type { WorkshopInfo } from './workshop';
import { buildTorch, buildSaw, buildGrinder, buildHammer } from './tools';
import type { ToolKind } from './tools';
import { RealHand, syntheticPose } from './hands';
import type { HandRenderer } from './hands';
import { HandTracker } from './tracking';
import type { Side, TrackedHand } from './tracking';
import { Sparks, Puffs, particleScale } from './particles';
import { Sound } from './sound';
import { World } from './world';
import type { Body, Part, Hit, BeadData } from './world';
import { clamp, damp, dampFactor, yawQuat, distToBox, lerp } from './utils';
import { glowTexture, shadowBlobTexture, ringTexture } from './textures';

export type Mode = 'intro' | 'mouse' | 'camera';
export type SpawnKind = 'plate' | 'bar' | 'strip' | 'plank' | 'beam';

export interface HandHud {
  visible: boolean;
  held: string | null;
  heldTool: ToolKind | null;
  hover: string | null;
  height: number | null;
  using: boolean;
  grabbing: boolean;
}

export interface HudState {
  mode: Mode;
  status: string;
  trackFps: number;
  hands: Record<Side, HandHud>;
  hint: string;
  helmet: boolean;
  arcOn: boolean;
  amps: number;
  speed: 'slow' | 'good' | 'fast' | null;
  cut: { progress: number; tool: string } | null;
  weldCm: number;
  joins: number;
  cuts: number;
  calibrated: boolean;
  autoHelmet: boolean;
  quality: 'high' | 'low';
  depthRange: number;
  invertDepth: boolean;
  muted: boolean;
  view: ViewKind;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'good' | 'warn' | 'info';
}

interface HandCtl {
  side: Side;
  view: HandRenderer;
  active: boolean;
  visible: boolean;
  wasVisible: boolean;
  ndc: THREE.Vector2;
  height: number;
  local: THREE.Vector3[];
  joints: THREE.Vector3[];
  grab: THREE.Vector3;
  prevGrab: THREE.Vector3;
  vel: THREE.Vector3;
  grabbing: boolean;
  grabT: number;
  pinchStart: number;
  lastIngest: number;
  openTime: number;
  hoverTime: number;
  lastHover: Body | null;
  yaw: number;
  held: Body | null;
  hover: Body | null;
  gripLocal: THREE.Vector3;
  grabYaw: number;
  baseQuat: THREE.Quaternion;
  gripToBottom: number;
  using: boolean;
  renderOffset: THREE.Vector3;
  cut: { part: Part; lastS: number | null } | null;
  cutLock: boolean;
  shadow: THREE.Mesh;
  marker: THREE.Mesh;
  lastBead: { part: Part; bead: BeadData; pos: THREE.Vector3 } | null;
  weldAccum: number;
  speedAvg: number;
  lastDecalPos: THREE.Vector3 | null;
  prevArc: THREE.Vector3 | null;
  prevTip: THREE.Vector3 | null;
  hammerCooldown: number;
  burnT: number;
}

const V = () => new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const WORK_CAM = { pos: new THREE.Vector3(0, 1.53, 0.55), target: new THREE.Vector3(0.03, 0.93, -0.33) };
// framing of the reference photo: whole bench, canopy, door on the right, floor
const PHOTO_CAM = { pos: new THREE.Vector3(0.3, 1.42, 2.3), target: new THREE.Vector3(0.22, 1.22, -0.45) };
const INTRO_CAM = PHOTO_CAM;
export type ViewKind = 'work' | 'photo';

export class Engine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private world: World;
  private workshop: WorkshopInfo;
  private sparks: Sparks;
  private smoke: Puffs;
  private dust: Puffs;
  sound = new Sound();
  private tracker: HandTracker | null = null;
  mode: Mode = 'intro';
  private hands: Record<Side, HandCtl>;
  private tools!: Record<ToolKind, Body>;
  private raycaster = new THREE.Raycaster();
  private raf = 0;
  private lastT = performance.now();
  private t0 = performance.now();
  private disposed = false;

  // camera animation
  private camPos = INTRO_CAM.pos.clone();
  private camTarget = INTRO_CAM.target.clone();
  private camAnim: { t: number; fromP: THREE.Vector3; fromT: THREE.Vector3; toP: THREE.Vector3; toT: THREE.Vector3; fromFov: number } | null = null;
  view: ViewKind = 'work';

  // welding
  private helmet = false;
  private autoHelmet = true;
  private helmetDark = 0;
  private flash = 0;
  amps = 120;
  private arcOn = false;
  private arcPoint = V();
  private arcNormal = new THREE.Vector3(0, 1, 0);
  private arcLight: THREE.PointLight;
  private arcGlow: THREE.Sprite;
  private arcCore: THREE.Sprite;
  private glowLight: THREE.PointLight;
  private cable: THREE.Mesh;
  private cableLast = V().set(99, 99, 99);
  private joinCount = new Map<string, number>();
  private panelState = '';
  private noHelmetTime = 0;

  // cutting / feedback
  private cutHud: { progress: number; tool: string } | null = null;
  private sawSpeed = 0;
  private sawDir = 0;
  private grinderOn = false;
  private grinderContact = 0;
  private burning = 0;
  private stats = { weld: 0, joins: 0, cuts: 0 };

  // input
  private mouse = { ndc: new THREE.Vector2(0, -0.3), inside: false, rmb: false };
  private keys = new Set<string>();
  private uiUse = false;
  private mouseYaw = 0;

  // depth calibration
  private calibDepth: number | null = null;
  private calibSamples: number[] = [];
  depthRange = 0.22;
  invertDepth = false;
  private quality: 'high' | 'low' = 'high';

  // hud
  private onHud: (s: HudState) => void;
  private onToast: (t: Toast) => void;
  private hudTimer = 0;
  private toastTimes = new Map<string, number>();
  private toastId = 1;
  private status = '';
  private landTimes = new WeakMap<Body, number>();

  constructor(container: HTMLElement, onHud: (s: HudState) => void, onToast: (t: Toast) => void) {
    this.container = container;
    this.onHud = onHud;
    this.onToast = onToast;
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';

    this.scene.background = new THREE.Color(0x26272a);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.32;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.02, 30);
    this.applyCamera();

    this.workshop = buildWorkshop(this.scene);
    this.world = new World(this.scene, this.workshop.staticBoxes);
    this.sparks = new Sparks(this.scene, 1100);
    this.smoke = new Puffs(this.scene, 260, false, 1.1);
    this.dust = new Puffs(this.scene, 500, false, 2.0);

    // arc visuals
    this.arcLight = new THREE.PointLight(0xcfe0ff, 0, 1.6, 2);
    this.scene.add(this.arcLight);
    this.glowLight = new THREE.PointLight(0xff7a2a, 0, 1.2, 2);
    this.scene.add(this.glowLight);
    const gt = glowTexture();
    this.arcGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: gt, color: new THREE.Color(5, 6, 9), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.arcCore = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: gt, color: new THREE.Color(30, 30, 34), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.arcGlow.visible = this.arcCore.visible = false;
    this.arcGlow.renderOrder = this.arcCore.renderOrder = 5;
    this.scene.add(this.arcGlow, this.arcCore);

    this.cable = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x151517, roughness: 0.6 }));
    this.cable.castShadow = true;
    this.cable.frustumCulled = false;
    this.scene.add(this.cable);

    // hands
    const blobTex = shadowBlobTexture();
    const ringTex = ringTexture();
    const mkHand = (side: Side): HandCtl => {
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.6 }),
      );
      shadow.renderOrder = 3;
      shadow.visible = false;
      this.scene.add(shadow);
      const marker = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, opacity: 0.85, color: 0xffffff }),
      );
      marker.renderOrder = 4;
      marker.visible = false;
      this.scene.add(marker);
      const view = new RealHand(this.scene, side);
      view.setVisible(false);
      return {
        side,
        view,
        active: false,
        visible: false,
        wasVisible: false,
        ndc: new THREE.Vector2(),
        height: 0.2,
        local: Array.from({ length: 21 }, V),
        joints: Array.from({ length: 21 }, V),
        grab: V(),
        prevGrab: V(),
        vel: V(),
        grabbing: false,
        grabT: 0,
        pinchStart: 0,
        lastIngest: 0,
        openTime: 0,
        hoverTime: 0,
        lastHover: null,
        yaw: 0,
        held: null,
        hover: null,
        gripLocal: V(),
        grabYaw: 0,
        baseQuat: new THREE.Quaternion(),
        gripToBottom: 0.02,
        using: false,
        renderOffset: V(),
        cut: null,
        cutLock: false,
        shadow,
        marker,
        lastBead: null,
        weldAccum: 0,
        speedAvg: 0,
        lastDecalPos: null,
        prevArc: null,
        prevTip: null,
        hammerCooldown: 0,
        burnT: 0,
      };
    };
    this.hands = { L: mkHand('L'), R: mkHand('R') };

    // post processing
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.55, 0.45, 1.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.resetScene();
    this.bindEvents();
    this.resize();
    // phones / tablets: lighter rendering by default (can be switched in settings)
    if (window.matchMedia?.('(pointer: coarse)').matches) this.setQuality('low');
    this.loop();
  }

  // =================================================================== public API
  start(mode: 'mouse' | 'camera') {
    this.sound.init();
    this.mode = mode;
    this.renderer.domElement.style.cursor = mode === 'mouse' ? 'crosshair' : 'default';
    this.animateView();
    this.status = mode === 'mouse' ? 'Керування мишкою' : this.status;
  }

  async enableCamera(onStatus: (s: string) => void) {
    this.sound.init();
    if (!this.tracker) this.tracker = new HandTracker();
    this.status = 'Запуск камери…';
    try {
      await this.tracker.start((s) => {
        this.status = s;
        onStatus(s);
      });
      this.calibDepth = null;
      this.calibSamples = [];
      this.releaseAll();
      this.mode = 'camera';
      this.renderer.domElement.style.cursor = 'default';
      if (!this.camAnim) this.animateView();
      this.status = 'Камера активна';
      return true;
    } catch (e) {
      console.error(e);
      this.tracker?.stop();
      this.tracker = null;
      const msg = e instanceof Error && e.name === 'NotAllowedError' ? 'Доступ до камери заборонено' : 'Не вдалося запустити камеру';
      this.status = msg;
      onStatus(msg);
      return false;
    }
  }

  useMouse() {
    this.releaseAll();
    this.tracker?.stop();
    this.tracker = null;
    this.mode = 'mouse';
    this.status = 'Керування мишкою';
    this.renderer.domElement.style.cursor = 'crosshair';
  }

  setPreviewCanvas(c: HTMLCanvasElement | null) {
    this.previewCanvas = c;
  }
  private previewCanvas: HTMLCanvasElement | null = null;

  private viewFov() {
    const a = this.camera.aspect;
    if (this.mode === 'intro' || this.view === 'photo') return a < 1 ? 80 : a < 1.4 ? 64 : 52;
    return a < 1 ? 74 : a < 1.4 ? 66 : 60;
  }

  private animateView() {
    const v = this.view === 'photo' ? PHOTO_CAM : WORK_CAM;
    this.camAnim = { t: 0, fromP: this.camPos.clone(), fromT: this.camTarget.clone(), toP: v.pos.clone(), toT: v.target.clone(), fromFov: this.camera.fov };
  }

  setView(v: ViewKind) {
    if (this.view === v && !this.camAnim) return;
    this.view = v;
    if (this.mode !== 'intro') this.animateView();
  }

  toggleView() {
    this.setView(this.view === 'work' ? 'photo' : 'work');
  }

  toggleHelmet() {
    this.setHelmet(!this.helmet);
  }

  setHelmet(v: boolean) {
    if (this.helmet === v) return;
    this.helmet = v;
    this.sound.click();
  }

  setAutoHelmet(v: boolean) {
    this.autoHelmet = v;
  }

  setAmps(a: number) {
    this.amps = clamp(a, 60, 200);
  }

  setQuality(q: 'high' | 'low') {
    this.quality = q;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio, 1.75) : 1);
    this.renderer.shadowMap.enabled = q === 'high';
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mm) => (mm.needsUpdate = true));
      }
    });
    this.resize();
  }

  setDepthRange(r: number) {
    this.depthRange = clamp(r, 0.1, 0.45);
  }

  setInvertDepth(v: boolean) {
    this.invertDepth = v;
  }

  setMuted(m: boolean) {
    this.sound.setMuted(m);
  }

  setUse(v: boolean) {
    this.uiUse = v;
  }

  calibrate() {
    if (!this.tracker) return;
    const now = performance.now();
    const ds: number[] = [];
    for (const s of ['L', 'R'] as Side[]) {
      const th = this.tracker.hand(s);
      if (now - th.seenAt < 200) ds.push(th.depth);
    }
    if (ds.length) {
      this.calibDepth = ds.reduce((a, b) => a + b, 0) / ds.length;
      this.toast('calib', 'Глибину відкалібровано ✔ — це положення = рука над верстаком', 'good', 0);
    } else {
      this.toast('calibfail', 'Покажи руку в камеру для калібрування', 'warn', 0);
    }
  }

  spawn(kind: SpawnKind) {
    const pos = new THREE.Vector3((Math.random() - 0.5) * 0.6, BENCH_TOP + 0.3, -0.22 - Math.random() * 0.12);
    const yaw = (Math.random() - 0.5) * 0.3;
    const sizes: Record<SpawnKind, [number, number, number]> = {
      plate: [0.15, 0.006, 0.1],
      bar: [0.3, 0.025, 0.025],
      strip: [0.3, 0.006, 0.04],
      plank: [0.5, 0.02, 0.1],
      beam: [0.35, 0.06, 0.06],
    };
    const s = sizes[kind];
    const mat = kind === 'plank' || kind === 'beam' ? 'wood' : 'steel';
    this.world.createMaterialBody(mat, new THREE.Vector3(...s), pos, yaw);
    this.sound.pickup();
  }

  resetScene() {
    this.releaseAll();
    for (const b of [...this.world.bodies]) {
      if (b.tool) {
        b.tool.group.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.geometry.dispose();
            (Array.isArray(m.material) ? m.material : [m.material]).forEach((mm) => mm.dispose());
          }
        });
      }
      this.world.removeBody(b, !b.tool);
    }
    this.world.joints = [];
    this.joinCount.clear();
    this.sparks.clear();
    this.smoke.clear();
    this.dust.clear();
    const y = BENCH_TOP + 0.04;
    const torch = buildTorch();
    const saw = buildSaw();
    const grinder = buildGrinder();
    const hammer = buildHammer();
    if (this.tools) {
      for (const t of Object.values(this.tools)) t.root.removeFromParent();
    }
    this.tools = {
      torch: this.world.createToolBody(torch, new THREE.Vector3(0.5, y + 0.02, -0.13), -0.35),
      saw: this.world.createToolBody(saw, new THREE.Vector3(-0.3, y, -0.09), Math.PI / 2),
      grinder: this.world.createToolBody(grinder, new THREE.Vector3(0.06, y + 0.06, -0.52), -1.2),
      hammer: this.world.createToolBody(hammer, new THREE.Vector3(0.62, y, -0.5), 0.25),
    };
    const W = this.world;
    W.createMaterialBody('steel', new THREE.Vector3(0.15, 0.006, 0.1), new THREE.Vector3(0.09, y, -0.2), 0);
    W.createMaterialBody('steel', new THREE.Vector3(0.15, 0.006, 0.1), new THREE.Vector3(0.242, y, -0.2), 0);
    W.createMaterialBody('steel', new THREE.Vector3(0.3, 0.025, 0.025), new THREE.Vector3(0.17, y, -0.34), 0.05);
    W.createMaterialBody('steel', new THREE.Vector3(0.3, 0.025, 0.025), new THREE.Vector3(0.12, y + 0.03, -0.42), Math.PI / 2 - 0.1);
    W.createMaterialBody('steel', new THREE.Vector3(0.3, 0.006, 0.04), new THREE.Vector3(0.22, y, -0.5), 0.02);
    W.createMaterialBody('wood', new THREE.Vector3(0.5, 0.02, 0.1), new THREE.Vector3(-0.34, y, -0.25), 0.02);
    W.createMaterialBody('wood', new THREE.Vector3(0.5, 0.02, 0.1), new THREE.Vector3(-0.36, y + 0.03, -0.27), -0.08);
    W.createMaterialBody('wood', new THREE.Vector3(0.35, 0.06, 0.06), new THREE.Vector3(-0.3, y, -0.5), 0.0);
    this.stats = { weld: 0, joins: 0, cuts: 0 };
    this.cableLast.set(99, 99, 99);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unbindEvents();
    this.tracker?.stop();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    void this.sound.ctx?.close();
  }

  // =================================================================== events
  private onResize = () => this.resize();
  private onPointerMove = (e: PointerEvent) => {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.mouse.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.mouse.inside = true;
  };
  private onPointerLeave = () => {
    this.mouse.inside = false;
  };
  private onPointerDown = (e: PointerEvent) => {
    this.onPointerMove(e);
    this.sound.init();
    if (this.mode !== 'mouse') return;
    const h = this.hands.R;
    if (e.button === 2) {
      this.mouse.rmb = true;
      return;
    }
    if (e.button !== 0) return;
    if (h.held) this.release(h);
    else {
      h.ndc.copy(this.mouse.ndc);
      this.updateMouseHover(h);
      if (h.hover) {
        // place the grab point at the click position right away (no lag at low frame rates)
        this.computeGrabPoint(h, h.grab);
        this.world.updateBox(h.hover);
        this.grab(h, h.hover);
      }
    }
  };
  private onPointerUp = (e: PointerEvent) => {
    if (e.button === 2) this.mouse.rmb = false;
  };
  private onWheel = (e: WheelEvent) => {
    const step = (e.deltaY > 0 ? 1 : -1) * 0.2;
    this.rotateHeld(step);
  };
  private onContext = (e: Event) => e.preventDefault();
  private onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === ' ') e.preventDefault();
    if (this.keys.has(k)) return;
    this.keys.add(k);
    if (k === 'm' || k === 'ь') this.toggleHelmet();
    if (k === 'q' || k === 'й') this.rotateHeld(-0.26);
    if (k === 'e' || k === 'у') this.rotateHeld(0.26);
    if (k === 'r' || k === 'к') this.tiltHeld(new THREE.Vector3(1, 0, 0));
    if (k === 'f' || k === 'а') this.tiltHeld(new THREE.Vector3(0, 0, 1));
    if (k === 'c' || k === 'с') this.calibrate();
    if (k === 'v' || k === 'м') this.toggleView();
    if (k === '1') this.spawn('plate');
    if (k === '2') this.spawn('bar');
    if (k === '3') this.spawn('plank');
    if (k === '4') this.spawn('beam');
    if (k === '5') this.spawn('strip');
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };
  private onBlur = () => {
    this.keys.clear();
    this.mouse.rmb = false;
  };

  private bindEvents() {
    const c = this.renderer.domElement;
    window.addEventListener('resize', this.onResize);
    c.addEventListener('pointermove', this.onPointerMove);
    c.addEventListener('pointerleave', this.onPointerLeave);
    c.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    c.addEventListener('wheel', this.onWheel, { passive: true });
    c.addEventListener('contextmenu', this.onContext);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  private unbindEvents() {
    const c = this.renderer.domElement;
    window.removeEventListener('resize', this.onResize);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerleave', this.onPointerLeave);
    c.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('contextmenu', this.onContext);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  private resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = this.viewFov();
    this.camera.updateProjectionMatrix();
    particleScale.value = (h * this.renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
  }

  private applyCamera() {
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    this.camera.updateMatrixWorld();
  }

  // =================================================================== helpers
  private toast(key: string, text: string, kind: Toast['kind'], minGap = 2500) {
    const now = performance.now();
    const last = this.toastTimes.get(key) ?? -1e9;
    if (now - last < minGap) return;
    this.toastTimes.set(key, now);
    this.onToast({ id: this.toastId++, text, kind });
  }

  private releaseAll() {
    for (const s of ['L', 'R'] as Side[]) {
      const h = this.hands[s];
      if (h.held) this.release(h);
      h.hover = null;
      h.active = false;
      h.visible = false;
      h.view.setVisible(false);
      h.shadow.visible = false;
      h.marker.visible = false;
    }
  }

  private rotateHeld(step: number) {
    for (const s of ['L', 'R'] as Side[]) {
      const h = this.hands[s];
      if (!h.held) continue;
      if (h.held.tool) {
        if (this.mode === 'mouse') this.mouseYaw = clamp(this.mouseYaw - step, -1.6, 1.6);
      } else {
        h.baseQuat.premultiply(yawQuat(-step));
      }
    }
  }

  private tiltHeld(axisWorld: THREE.Vector3) {
    for (const s of ['L', 'R'] as Side[]) {
      const h = this.hands[s];
      if (!h.held || h.held.tool) continue;
      h.baseQuat.premultiply(new THREE.Quaternion().setFromAxisAngle(axisWorld, Math.PI / 2));
      // keep grip point consistent: re-grab at current location
      this.sound.click();
    }
  }

  private setHighlight(b: Body, on: boolean) {
    if (b.highlighted === on) return;
    b.highlighted = on;
    b.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.noHighlight) return;
      const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[];
      for (const mat of mats) if (mat && mat.emissive && !mat.emissiveMap) mat.emissive.setHex(on ? 0x3d2e08 : 0x000000);
    });
  }

  // =================================================================== main loop
  private realDt = 0.016;

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    this.realDt = Math.min(0.25, Math.max(0.001, (now - this.lastT) / 1000));
    const dt = Math.min(0.05, this.realDt);
    this.lastT = now;
    this.update(dt, now);
    if (this.quality === 'high') this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number, now: number) {
    this.world.timeUniform.value = (now - this.t0) / 1000;
    this.updateCamera(dt, now);

    // ---------- inputs
    if (this.mode === 'camera' && this.tracker) {
      this.tracker.preview = this.previewCanvas;
      this.tracker.update(now);
      for (const s of ['L', 'R'] as Side[]) this.ingestTracked(this.hands[s], this.tracker.hand(s), now);
    } else if (this.mode === 'mouse') {
      this.ingestMouse(this.hands.R, dt);
      this.hands.L.active = false;
      this.hands.L.visible = false;
    }

    // ---------- per-frame resets
    this.arcOn = false;
    this.cutHud = null;
    this.grinderOn = false;
    this.grinderContact = 0;
    this.burning = Math.max(0, this.burning - dt * 4);
    this.sawSpeed = damp(this.sawSpeed, 0, 10, dt);

    for (const s of ['L', 'R'] as Side[]) {
      const h = this.hands[s];
      if (h.active && this.mode !== 'intro') this.updateHand(h, dt, now);
      else {
        h.view.setVisible(false);
        h.shadow.visible = false;
        h.marker.visible = false;
      }
      h.wasVisible = h.visible && h.active;
    }

    // highlights
    const hl = new Set<Body>();
    for (const s of ['L', 'R'] as Side[]) {
      const h = this.hands[s];
      if (h.active && h.visible && !h.held && h.hover) hl.add(h.hover);
    }
    for (const b of this.world.bodies) this.setHighlight(b, hl.has(b));

    // ---------- physics
    this.world.step(dt, (b, impact) => this.onLand(b, impact));
    this.floorRespawn(dt);

    // ---------- effects
    this.updateArcVisuals(dt);
    this.updateCable();
    this.sparks.update(dt);
    this.smoke.update(dt);
    this.dust.update(dt);
    if (this.tools.grinder.tool?.spinner) {
      const spin = this.grinderOn ? 90 : 0;
      this.tools.grinder.tool.spinner.rotation.y += spin * dt;
    }

    // helmet / exposure
    const target = this.helmet ? (this.arcOn ? 1 : 0.12) : 0;
    this.helmetDark = damp(this.helmetDark, target, this.arcOn ? 40 : 7, dt);
    this.renderer.toneMappingExposure = lerp(1.0, 0.03, this.helmetDark);
    // bloom happens before exposure: raise the threshold so only what is still bright through the lens glows
    this.bloom.threshold = lerp(1.0, 24, this.helmetDark);
    this.bloom.strength = lerp(0.55, 0.9, this.helmetDark);
    this.flash = damp(this.flash, this.arcOn && !this.helmet ? 1 : 0, this.arcOn ? 25 : 3, dt);
    if (this.arcOn && !this.helmet) {
      this.noHelmetTime += dt;
      if (this.noHelmetTime > 0.6) this.toast('helmet', '⚠️ Опусти маску (M)! Дуга палить очі', 'warn', 4000);
    } else this.noHelmetTime = Math.max(0, this.noHelmetTime - dt);

    this.sound.update({
      weld: this.arcOn ? clamp(this.amps / 140, 0.5, 1.3) : 0,
      saw: this.sawSpeed,
      sawDir: this.sawDir,
      grinderOn: this.grinderOn,
      grinderContact: this.grinderContact,
      burn: this.burning,
    });

    const panel = `${Math.round(this.amps)}|${this.arcOn}`;
    if (panel !== this.panelState) {
      this.panelState = panel;
      this.workshop.welderPanel.draw(this.amps, this.arcOn);
    }

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      this.emitHud();
    }
  }

  private updateCamera(dt: number, now: number) {
    if (this.camAnim) {
      this.camAnim.t = Math.min(1, this.camAnim.t + Math.max(dt, this.realDt) / 1.7);
      const t = this.camAnim.t;
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camPos.lerpVectors(this.camAnim.fromP, this.camAnim.toP, e);
      this.camTarget.lerpVectors(this.camAnim.fromT, this.camAnim.toT, e);
      const fov = lerp(this.camAnim.fromFov, this.viewFov(), e);
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
      if (t >= 1) this.camAnim = null;
    } else if (this.mode === 'intro') {
      const s = now / 1000;
      this.camPos.copy(INTRO_CAM.pos).add(new THREE.Vector3(Math.sin(s * 0.25) * 0.015, Math.sin(s * 0.33) * 0.008, 0));
      this.camTarget.copy(INTRO_CAM.target);
    }
    this.applyCamera();
  }

  // =================================================================== hand input
  private ingestTracked(h: HandCtl, th: TrackedHand, now: number) {
    const age = now - th.seenAt;
    if (age > 160) {
      h.visible = false;
      // keep holding through short tracking drop-outs
      if (h.active && age > 2200) {
        if (h.held) this.release(h);
        h.active = false;
      }
      return;
    }
    h.active = true;
    h.visible = true;
    const lm = th.lm;
    const gx = 0.35 * (lm[4].x + lm[8].x) + 0.3 * lm[5].x;
    const gy = 0.35 * (lm[4].y + lm[8].y) + 0.3 * lm[5].y;
    const M = 0.1;
    const sx = clamp((1 - gx - M) / (1 - 2 * M), 0, 1);
    const sy = clamp((gy - M * 0.8) / (1 - 2 * M * 0.8), 0, 1);
    h.ndc.set(sx * 2 - 1, -(sy * 2 - 1));

    // depth → height
    if (this.calibDepth === null) {
      this.calibSamples.push(th.depth);
      if (this.calibSamples.length >= 40) {
        const sorted = [...this.calibSamples].sort((a, b) => a - b);
        this.calibDepth = sorted[Math.floor(sorted.length / 2)];
        this.toast('autocal', 'Автокалібрування глибини ✔ (кнопка C — перекалібрувати)', 'info', 0);
      }
    }
    const calib = this.calibDepth ?? th.depth;
    let rel = (th.depth - calib) / this.depthRange;
    if (this.invertDepth) rel = -rel;
    h.height = clamp(0.26 + rel * 0.4, -0.02, 0.6);

    // grab gesture (pinch or fist) – forgiving to close, and it only "lets go"
    // after the hand has stayed clearly open for a moment (no accidental drops)
    const closed = th.pinch < 0.046 || th.curl > 0.55;
    const open = th.pinch > 0.068 && th.curl < 0.35;
    const frameDt = Math.min(0.1, Math.max(0.001, (now - h.lastIngest) / 1000));
    h.lastIngest = now;
    if (!h.grabbing) {
      if (closed) {
        h.grabbing = true;
        h.pinchStart = now;
        h.openTime = 0;
      }
    } else if (open) {
      h.openTime += frameDt;
      if (h.openTime > (h.held ? 0.42 : 0.12)) {
        h.grabbing = false;
        h.openTime = 0;
      }
    } else h.openTime = 0;

    // yaw from hand roll (mirrored image)
    const aspect = (this.tracker?.video.videoWidth || 640) / (this.tracker?.video.videoHeight || 480);
    const vx = (lm[0].x - lm[9].x) * aspect;
    const vy = lm[9].y - lm[0].y;
    const roll = Math.atan2(vx, -vy);
    h.yaw = -clamp(roll, -1.4, 1.4) * 0.9;

    // local joint offsets in camera frame
    const wl = th.wl;
    for (let i = 0; i < 21; i++) h.local[i].set(-wl[i].x, -wl[i].y, wl[i].z);
    const g = V()
      .addVectors(h.local[4], h.local[8])
      .multiplyScalar(0.35)
      .addScaledVector(h.local[5], 0.3);
    for (let i = 0; i < 21; i++) h.local[i].sub(g);
  }

  private tiltQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.05);
  private tmpNdc2 = new THREE.Vector2();
  private poseTmp = Array.from({ length: 21 }, V);

  private ingestMouse(h: HandCtl, dt: number) {
    h.active = true;
    h.visible = this.mouse.inside;
    h.ndc.copy(this.mouse.ndc);
    h.grabbing = !!h.held;
    h.grabT = damp(h.grabT, h.held ? 1 : 0, 14, dt);
    syntheticPose(h.grabT, this.poseTmp);
    for (let i = 0; i < 21; i++) h.local[i].set(-this.poseTmp[i].x, -this.poseTmp[i].y, this.poseTmp[i].z).applyQuaternion(this.tiltQ);
    const g = V()
      .addVectors(h.local[4], h.local[8])
      .multiplyScalar(0.35)
      .addScaledVector(h.local[5], 0.3);
    for (let i = 0; i < 21; i++) h.local[i].sub(g);
    h.yaw = this.mouseYaw;
  }

  /** Mouse mode: hover height of the controlled point above the surface under the cursor. */
  private mouseHover(h: HandCtl) {
    const b = h.held;
    if (!b) return 0.05;
    if (b.tool) {
      if (b.tool.kind !== 'hammer') return 0.03; // tool tip hovers 3 cm above the work
      const rq = yawQuat(h.yaw).multiply(b.tool.holdQuat);
      const drop = b.tool.grip.clone().sub(b.tool.tip).applyQuaternion(rq).y;
      return Math.max(0.0, drop + (h.using ? -0.006 : 0.07));
    }
    return h.gripToBottom + 0.02;
  }

  private computeGrabPoint(h: HandCtl, out: THREE.Vector3) {
    this.raycaster.setFromCamera(h.ndc, this.camera);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    let planeY: number;
    let tipOffset: THREE.Vector3 | null = null;
    if (this.mode === 'mouse') {
      const hover = this.mouseHover(h);
      const at = (y: number) => {
        const t = d.y < -0.02 ? (y - o.y) / d.y : 2;
        return { x: o.x + d.x * t, z: o.z + d.z * t };
      };
      // never drop to floor level (e.g. cursor just past the bench edge) – stay at bench height
      let p = at(BENCH_TOP + hover);
      let surf = Math.max(BENCH_TOP, this.world.surfaceBelow(p.x, p.z, 5, h.held));
      p = at(surf + hover);
      surf = Math.max(surf, this.world.surfaceBelow(p.x, p.z, 5, h.held));
      planeY = surf + hover;
      const tool = h.held?.tool;
      if (tool && tool.kind !== 'hammer') {
        // the cursor aims the working tip; the hand sits where the grip ends up
        const rq = yawQuat(h.yaw).multiply(tool.holdQuat);
        tipOffset = tool.grip.clone().sub(tool.tip).applyQuaternion(rq);
      }
    } else {
      planeY = BENCH_TOP + h.height;
    }
    if (tipOffset) {
      // exact surface point under the cursor → tool tip hovers straight above it (no parallax)
      const tb = d.y < -0.02 ? (BENCH_TOP - o.y) / d.y : 3;
      const ph = this.world.raycastParts(o, d, 6, h.held);
      const S = ph && ph.distance < tb + 0.002 ? ph.point.clone() : o.clone().addScaledVector(d, clamp(tb, 0.1, 4));
      if (!ph) {
        const sb = this.world.surfaceBelow(S.x, S.z, 5, h.held);
        if (sb > BENCH_TOP + 0.01 && d.y < -0.02) S.copy(o).addScaledVector(d, (sb - o.y) / d.y);
      }
      void planeY;
      out.copy(S).add(new THREE.Vector3(0, 0.03, 0)).add(tipOffset);
      out.x = clamp(out.x, -1.1, 1.25);
      out.z = clamp(out.z, BENCH.z0 - 0.1, 0.6);
      out.y = clamp(out.y, BENCH_TOP - 0.03, BENCH_TOP + 0.9);
      return;
    }
    let t = d.y < -0.02 ? (planeY - o.y) / d.y : 3;
    t = clamp(t, 0.1, 4);
    out.copy(o).addScaledVector(d, t);
    const zMin = BENCH.z0 + 0.07;
    if (out.z < zMin && Math.abs(d.z) > 1e-3) {
      const t2 = (zMin - o.z) / d.z;
      out.copy(o).addScaledVector(d, t2);
    }
    out.x = clamp(out.x, -1.05, 1.2);
    out.y = clamp(out.y, BENCH_TOP - 0.03, BENCH_TOP + 0.85);
    out.z = clamp(out.z, zMin, 0.5);
  }

  private updateMouseHover(h: HandCtl) {
    h.hover = this.pickScreen(h.ndc, h.side, 1);
  }

  private fatRay = [
    [0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7],
    [2, 0], [-2, 0], [0, 2], [0, -2], [1.4, 1.4], [-1.4, 1.4], [1.4, -1.4], [-1.4, -1.4],
  ];
  private tmpNdc = new THREE.Vector2();

  /** Forgiving "fat ray" pick around a screen point: whatever is (almost) under the hand/cursor. */
  private pickScreen(ndc: THREE.Vector2, side: Side, scale: number): Body | null {
    const aspect = this.camera.aspect;
    const r = 0.022 * scale;
    for (const [ox, oy] of this.fatRay) {
      this.tmpNdc.set(ndc.x + (ox * r) / aspect, ndc.y + oy * r);
      this.raycaster.setFromCamera(this.tmpNdc, this.camera);
      const pick = this.world.pickBody(this.raycaster.ray.origin, this.raycaster.ray.direction);
      if (pick && (!pick.body.heldBy || pick.body.heldBy === side)) return pick.body;
    }
    return null;
  }

  private findHoverNear(h: HandCtl) {
    const g = h.grab;
    let best: Body | null = null;
    let bestScore = Infinity;
    for (const b of this.world.bodies) {
      if (b.heldBy && b.heldBy !== h.side) continue;
      const box = b.box;
      const dx = Math.max(box.min.x - g.x, 0, g.x - box.max.x);
      const dz = Math.max(box.min.z - g.z, 0, g.z - box.max.z);
      const dh = Math.hypot(dx, dz);
      const dv = Math.max(g.y - box.max.y, box.min.y - g.y, 0);
      if (dh > 0.09 || dv > 0.3) continue;
      let score = dh + dv * 0.45;
      if (b.tool) {
        const gw = b.root.localToWorld(b.tool.grip.clone());
        score = Math.min(score, gw.distanceTo(g) * 0.6) - 0.005;
      }
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    return best;
  }

  // =================================================================== hand update & interaction
  private tmpA = V();

  private updateHand(h: HandCtl, dt: number, now: number) {
    const target = this.tmpA;
    this.computeGrabPoint(h, target);
    const justAppeared = !h.wasVisible;
    h.prevGrab.copy(h.grab);
    if (justAppeared) {
      h.grab.copy(target);
      h.prevGrab.copy(target);
      h.vel.set(0, 0, 0);
    } else {
      h.grab.lerp(target, this.mode === 'mouse' ? dampFactor(35, dt) : dampFactor(40, dt));
    }
    const inst = V().subVectors(h.grab, h.prevGrab).divideScalar(dt);
    h.vel.lerp(inst, dampFactor(12, dt));

    const camQ = this.camera.quaternion;
    for (let i = 0; i < 21; i++) h.joints[i].copy(h.local[i]).applyQuaternion(camQ).add(h.grab);

    if (!h.visible) {
      h.view.setVisible(false);
      h.shadow.visible = false;
      h.marker.visible = false;
      return;
    }

    // ---------- interaction
    if (!h.held) {
      if (this.mode === 'mouse') this.updateMouseHover(h);
      else {
        // what the user sees under their pinch on screen – depth doesn't matter
        const sp = h.grab.clone().project(this.camera);
        this.tmpNdc2.set(sp.x, sp.y);
        h.hover = this.pickScreen(this.tmpNdc2, h.side, 1.6) ?? this.findHoverNear(h);
      }
      if (h.hover !== h.lastHover) h.hoverTime = 0;
      h.hoverTime += dt;
      h.lastHover = h.hover;
      // grab right when the fingers close over an object, or when an already-closed hand rests on it
      if (this.mode === 'camera' && h.grabbing && h.hover && (now - h.pinchStart < 700 || h.hoverTime > 0.3)) this.grab(h, h.hover);
    } else {
      h.hover = null;
      if (this.mode === 'camera' && !h.grabbing) this.release(h);
      else this.updateHeld(h, dt, now);
    }

    // ---------- render hand (glued to held grip)
    const off = V();
    if (h.held) {
      const gw = h.held.tool ? h.held.root.localToWorld(h.held.tool.grip.clone()) : h.held.root.localToWorld(h.gripLocal.clone());
      off.subVectors(gw, h.grab);
      if (off.length() > 0.25) off.setLength(0.25);
    }
    h.renderOffset.lerp(off, dampFactor(16, dt));
    const pts = h.joints.map((p) => p.clone().add(h.renderOffset));
    h.view.update(pts);
    h.view.setVisible(true);
    h.view.setGrabTint(h.grabbing ? 1 : 0);

    // ---------- shadow blob under hand
    const gp = V().copy(h.grab).add(h.renderOffset);
    const sy = this.world.surfaceBelow(gp.x, gp.z, gp.y + 0.01, h.held);
    const height = gp.y - sy;
    h.shadow.visible = height > -0.01 && height < 0.7;
    h.shadow.position.set(gp.x, sy + 0.0015, gp.z);
    const sc = 0.07 + height * 0.18;
    h.shadow.scale.set(sc, 1, sc);
    (h.shadow.material as THREE.MeshBasicMaterial).opacity = 0.65 * clamp(1 - height / 0.6, 0.15, 1);
  }

  private grab(h: HandCtl, b: Body) {
    if (b.heldBy && b.heldBy !== h.side) {
      const other = this.hands[b.heldBy];
      other.held = null;
      other.using = false;
      other.cut = null;
    }
    b.heldBy = h.side;
    h.held = b;
    b.resting = false;
    b.vel.set(0, 0, 0);
    b.settleQuat = null;
    h.using = false;
    h.cut = null;
    h.lastBead = null;
    h.prevTip = null;
    this.world.updateBox(b);
    if (!b.tool) {
      const cp = b.box.clampPoint(h.grab, V());
      h.gripLocal = b.root.worldToLocal(cp.clone());
      h.grabYaw = h.yaw;
      h.baseQuat.copy(b.root.quaternion);
      h.gripToBottom = clamp(cp.y - b.box.min.y, 0, 0.3);
    } else {
      if (this.mode === 'mouse') this.mouseYaw = 0;
      if (b.tool.kind === 'torch' && this.autoHelmet) this.setHelmet(true);
    }
    this.sound.pickup();
  }

  private release(h: HandCtl) {
    const b = h.held;
    if (!b) return;
    b.heldBy = null;
    h.held = null;
    b.vel.copy(h.vel).clampLength(0, 2.5);
    b.resting = false;
    if (b.tool) {
      const frame = b.root.quaternion.clone().multiply(b.tool.holdQuat.clone().invert());
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(frame);
      const yaw = Math.atan2(-fwd.x, -fwd.z);
      b.settleQuat = yawQuat(yaw).multiply(b.tool.restQuat);
      if (b.tool.kind === 'torch' && this.autoHelmet) this.setHelmet(false);
    }
    h.using = false;
    h.cut = null;
    h.lastBead = null;
    h.marker.visible = false;
  }

  private updateHeld(h: HandCtl, dt: number, now: number) {
    const b = h.held!;
    if (b.tool) {
      this.updateHeldTool(h, b, dt, now);
      return;
    }
    h.marker.visible = false;
    const q = yawQuat(h.yaw - h.grabYaw).multiply(h.baseQuat);
    const target = h.grab.clone().sub(h.gripLocal.clone().applyQuaternion(q));
    b.root.quaternion.slerp(q, dampFactor(20, dt));
    b.root.position.lerp(target, dampFactor(26, dt));
    this.world.updateBox(b);
    const sup = this.world.supportHeight(b, b.box, 0.004);
    if (b.box.min.y < sup) {
      b.root.position.y += sup - b.box.min.y;
      this.world.updateBox(b);
    }
    if (b.box.min.z < BENCH.z0 + 0.005 && b.box.max.y > BENCH_TOP) {
      b.root.position.z += BENCH.z0 + 0.005 - b.box.min.z;
      this.world.updateBox(b);
    }
  }

  private updateHeldTool(h: HandCtl, b: Body, dt: number, now: number) {
    const tool = b.tool!;
    const frame = yawQuat(h.yaw);
    let rootQ = frame.clone().multiply(tool.holdQuat);
    let pos = h.grab.clone().sub(tool.grip.clone().applyQuaternion(rootQ));
    const tip = tool.tip.clone().applyQuaternion(rootQ).add(pos);
    const hit = tool.kind === 'torch' ? this.probeDown(tip) : this.world.raycastParts(tip.clone().addScaledVector(DOWN, -0.25), DOWN, 0.6);
    const surfY = hit ? hit.point.y : this.world.surfaceBelow(tip.x, tip.z, tip.y + 0.25, b);
    const tipH = tip.y - surfY;

    if (this.mode === 'camera') {
      // once a cut has started the tool stays locked in the kerf until the hand is clearly lifted
      const exitH = h.cut ? 0.15 : 0.08;
      if (!h.using && tipH < 0.045) h.using = true;
      else if (h.using && tipH > exitH) h.using = false;
      if (this.keys.has(' ') || this.uiUse) h.using = true;
    } else {
      h.using = this.keys.has(' ') || this.mouse.rmb || this.uiUse;
    }

    let snapped = false;
    if (tool.kind === 'torch') {
      if (h.using && hit && tipH < 0.13) {
        const steel = hit.part.kind === 'steel';
        const point = steel ? this.seamPoint(hit) : hit.point;
        const desired = point.clone().addScaledVector(hit.normal, steel ? 0.004 : 0.003);
        pos.add(desired.sub(tip));
        snapped = true;
        if (steel) this.doWeld(h, hit, point, dt);
        else this.doBurn(h, hit, dt);
      } else {
        h.lastBead = null;
        h.prevArc = null;
        if (tip.y < surfY + 0.004) pos.y += surfY + 0.004 - tip.y;
        if (h.using && !hit) this.toast('nometal', 'Тут нема металу — підведи пальник до сталевої деталі', 'info', 5000);
      }
    } else if (tool.kind === 'saw' || tool.kind === 'grinder') {
      if (tool.kind === 'grinder') this.grinderOn = true;
      const r = this.cutterLogic(h, b, frame, hit, tipH, dt);
      if (r) {
        rootQ = r.rootQ;
        pos = r.pos;
        snapped = true;
      } else {
        h.cut = null;
        if (tip.y < surfY + 0.004) pos.y += surfY + 0.004 - tip.y;
      }
    } else {
      // hammer
      h.hammerCooldown -= dt;
      const prev = h.prevTip;
      if (prev) {
        const vy = (tip.y - prev.y) / dt;
        if (tip.y < surfY + 0.012 && vy < -0.7 && h.hammerCooldown <= 0) {
          h.hammerCooldown = 0.3;
          const strength = clamp(-vy / 3, 0.2, 1);
          if (hit?.part.kind === 'steel') {
            this.sound.clank(strength, 1.15);
            this.sparks.emit(hit.point, new THREE.Vector3(0, 1, 0), 6, { speed: [0.5, 1.5], spread: 1, life: [0.1, 0.3] });
          } else if (hit?.part.kind === 'wood') this.sound.thunk(strength);
          else this.sound.thunk(strength * 0.8);
        }
      }
      if (tip.y < surfY + 0.004) pos.y += surfY + 0.004 - tip.y;
    }
    h.prevTip = tool.tip.clone().applyQuaternion(rootQ).add(pos);

    b.root.quaternion.slerp(rootQ, dampFactor(snapped ? 45 : 22, dt));
    b.root.position.lerp(pos, dampFactor(snapped ? 50 : 30, dt));
    this.world.updateBox(b);

    // tip marker
    const tipNow = b.root.localToWorld(tool.tip.clone());
    const ms = this.world.raycastParts(tipNow.clone().addScaledVector(DOWN, -0.2), DOWN, 0.6);
    const my = ms ? ms.point.y : this.world.surfaceBelow(tipNow.x, tipNow.z, tipNow.y + 0.2, b);
    const mh = tipNow.y - my;
    h.marker.visible = tool.kind !== 'hammer' && mh < 0.4 && !snapped;
    if (ms) h.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ms.normal);
    else h.marker.quaternion.identity();
    h.marker.position.set(tipNow.x, my + 0.0015, tipNow.z);
    const msc = 0.018 + mh * 0.05;
    h.marker.scale.set(msc, 1, msc);
    const okTarget = ms && ((tool.kind === 'saw' && ms.part.kind === 'wood') || (tool.kind !== 'saw' && ms.part.kind === 'steel'));
    (h.marker.material as THREE.MeshBasicMaterial).color.setHex(okTarget ? (mh < 0.05 ? 0x4dff7a : 0xffe066) : 0xffffff);
    void now;
  }

  // =================================================================== welding
  /** Downward probe with a small "magnetic" search so aiming into a seam gap still finds metal. */
  private probeDown(p: THREE.Vector3): Hit | null {
    const offs = [
      [0, 0],
      [0.004, 0],
      [-0.004, 0],
      [0, 0.004],
      [0, -0.004],
      [0.008, 0],
      [-0.008, 0],
      [0, 0.008],
      [0, -0.008],
    ];
    const o = new THREE.Vector3();
    for (const [ox, oz] of offs) {
      o.set(p.x + ox, p.y + 0.25, p.z + oz);
      const hit = this.world.raycastParts(o, DOWN, 0.6);
      if (hit) return hit;
    }
    return null;
  }

  /** Nearest point on another steel part (any body) within maxD. */
  private nearestSteel(part: Part, p: THREE.Vector3, maxD: number) {
    let best: { part: Part; point: THREE.Vector3; d: number } | null = null;
    const inv = new THREE.Matrix4();
    for (const b of this.world.bodies) {
      if (b.tool) continue;
      for (const q of b.parts) {
        if (q === part || q.kind !== 'steel') continue;
        q.mesh.updateWorldMatrix(true, false);
        inv.copy(q.mesh.matrixWorld).invert();
        const l = p.clone().applyMatrix4(inv);
        l.set(clamp(l.x, -q.size.x / 2, q.size.x / 2), clamp(l.y, -q.size.y / 2, q.size.y / 2), clamp(l.z, -q.size.z / 2, q.size.z / 2));
        const w = l.applyMatrix4(q.mesh.matrixWorld);
        const d = w.distanceTo(p);
        if (d < maxD && (!best || d < best.d)) best = { part: q, point: w, d };
      }
    }
    return best;
  }

  /** If the arc is next to another steel part, the puddle bridges the gap (butt / T / lap joints). */
  private seamPoint(hit: Hit) {
    const nb = this.nearestSteel(hit.part, hit.point, 0.01);
    if (!nb) return hit.point;
    const v = nb.point.clone().sub(hit.point);
    const lateral = v.clone().addScaledVector(hit.normal, -v.dot(hit.normal));
    if (lateral.length() < 0.001) return hit.point;
    return hit.point.clone().addScaledVector(v, 0.5);
  }

  private doWeld(h: HandCtl, hit: Hit, point: THREE.Vector3, dt: number) {
    this.arcOn = true;
    this.arcPoint.copy(point);
    this.arcNormal.copy(hit.normal);
    const t = this.world.timeUniform.value;
    const r0 = 0.0021 + ((this.amps - 60) / 140) * 0.0019;
    const spacing = r0 * 0.72;
    const idealSpeed = 0.025;
    const lb = h.lastBead;
    const dist = lb ? point.distanceTo(lb.pos) : Infinity;
    h.weldAccum += dt;
    const moved = h.prevArc ? Math.min(point.distanceTo(h.prevArc), 0.05) : 0;
    h.speedAvg = lerp(h.speedAvg, moved / Math.max(dt, 1e-3), dampFactor(4, dt));
    h.prevArc = point.clone();

    if (!lb || dist > 0.035) {
      this.placeBead(h, hit.part, point, hit.normal, null, r0, t);
      h.weldAccum = 0;
      return;
    }
    if (dist >= spacing) {
      const n = Math.min(14, Math.floor(dist / spacing));
      const dir = point.clone().sub(lb.pos).normalize();
      const per = h.weldAccum / n;
      const vf = per / (spacing / idealSpeed);
      const r = r0 * clamp(Math.cbrt(vf), 0.55, 1.5);
      const start = lb.pos.clone();
      for (let k = 1; k <= n; k++) {
        const p = start.clone().addScaledVector(dir, spacing * k);
        if (k === n) p.copy(point);
        this.placeBead(h, hit.part, p, hit.normal, dir, r, t);
      }
      h.weldAccum = 0;
    } else if (h.weldAccum > 0.1 && lb.part.beadMesh) {
      // dwelling → puddle grows
      const s = lb.bead.scale;
      const maxR = r0 * 2.1;
      if (s.z < maxR) {
        const g = 1 + dt * 0.9;
        s.multiplyScalar(g);
        this.world.updateBead(lb.part, lb.bead, t);
      }
    }
  }

  private placeBead(h: HandCtl, part: Part, p: THREE.Vector3, n: THREE.Vector3, dir: THREE.Vector3 | null, r: number, t: number) {
    const Y = n.clone().normalize();
    let X: THREE.Vector3;
    if (dir) X = dir.clone().addScaledVector(Y, -dir.dot(Y));
    else X = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).addScaledVector(Y, -0.0);
    if (X.lengthSq() < 1e-8) X = Math.abs(Y.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    X.addScaledVector(Y, -X.dot(Y)).normalize();
    const Z = new THREE.Vector3().crossVectors(X, Y);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    const pos = p.clone().addScaledVector(Y, r * 0.12);
    const scale = new THREE.Vector3(r * 1.25, r * 0.55, r);
    const bead = this.world.addBead(part, pos, q, scale, t);
    h.lastBead = { part, bead, pos: p.clone() };
    this.stats.weld += r * 0.72;

    if (!h.lastDecalPos || h.lastDecalPos.distanceTo(p) > r * 2.2) {
      this.world.addDecal(part, 'heat', p, Y, r * 7.5);
      h.lastDecalPos = p.clone();
    }
    if (Math.random() < 0.22) {
      const off = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).addScaledVector(Y, 0);
      off.addScaledVector(Y, -off.dot(Y)).setLength(0.006 + Math.random() * 0.016);
      const sp = p.clone().add(off).addScaledVector(Y, 0.0004);
      const sr = r * (0.12 + Math.random() * 0.15);
      this.world.addBead(part, sp, q, new THREE.Vector3(sr, sr * 0.7, sr), t - 2.5);
    }
    this.checkJoin(h, part, pos, r);
  }

  private checkJoin(h: HandCtl, part: Part, pos: THREE.Vector3, r: number) {
    const inv = new THREE.Matrix4();
    for (const b of [...this.world.bodies]) {
      if (b.tool) continue;
      for (const p of b.parts) {
        if (p === part || p.kind !== 'steel') continue;
        p.mesh.updateWorldMatrix(true, false);
        inv.copy(p.mesh.matrixWorld).invert();
        const local = pos.clone().applyMatrix4(inv);
        const d = distToBox(local, p.size);
        if (d > r + 0.0052) continue;
        if (p.body === part.body) {
          this.world.addJoint(part, p, pos);
          continue;
        }
        const key = part.id < p.id ? `${part.id}-${p.id}` : `${p.id}-${part.id}`;
        const c = (this.joinCount.get(key) ?? 0) + 1;
        this.joinCount.set(key, c);
        if (c >= 3) {
          const res = this.world.join(part, p, pos);
          if (res.gone && res.gone.heldBy) {
            const hh = this.hands[res.gone.heldBy];
            hh.held = null;
            res.gone.heldBy = null;
          }
          // if kept body is held, refresh grip so it doesn't jump
          if (res.keep.heldBy) {
            const hh = this.hands[res.keep.heldBy];
            if (!res.keep.tool) {
              hh.gripLocal = res.keep.root.worldToLocal(hh.grab.clone().add(hh.renderOffset));
              hh.baseQuat.copy(res.keep.root.quaternion);
              hh.grabYaw = hh.yaw;
            }
          }
          this.stats.joins++;
          this.sound.chime();
          this.toast('join' + key, '🔗 Зварено! Деталі тепер одне ціле', 'good', 0);
          void h;
          return;
        }
      }
    }
  }

  private doBurn(h: HandCtl, hit: Hit, dt: number) {
    h.lastBead = null;
    h.burnT += dt;
    this.burning = 1;
    if (h.burnT > 0.07) {
      h.burnT = 0;
      this.world.addDecal(hit.part, 'char', hit.point, hit.normal, 0.014 + Math.random() * 0.016);
    }
    for (let k = 0; k < 2; k++) {
      this.smoke.emit(hit.point.clone().addScaledVector(hit.normal, 0.01), new THREE.Vector3((Math.random() - 0.5) * 0.05, 0.12 + Math.random() * 0.1, (Math.random() - 0.5) * 0.05), {
        color: [0.22, 0.21, 0.2],
        size: 0.02,
        life: 2.4,
        grow: 5,
        alpha: 0.35,
        jitter: 0.01,
      });
    }
    if (Math.random() < 0.3) this.sparks.emit(hit.point, hit.normal, 1, { speed: [0.2, 0.6], spread: 0.6, life: [0.3, 0.7] });
    this.glowLight.position.copy(hit.point).addScaledVector(hit.normal, 0.02);
    this.glowLight.intensity = 0.08 + Math.random() * 0.1;
    this.toast('wood', '🔥 Дерево не зварюється — воно горить! Вари метал', 'warn', 6000);
  }

  // =================================================================== cutting (saw / grinder)
  private cutterLogic(h: HandCtl, b: Body, frame: THREE.Quaternion, hit: Hit | null, tipH: number, dt: number) {
    const tool = b.tool!;
    const isSaw = tool.kind === 'saw';
    if (!h.using) {
      h.cutLock = false;
      return null;
    }
    if (h.cutLock) return null;
    // stay locked on the part that is already being cut, even if the ray slips off it
    const eng = h.cut && h.cut.part.mesh.parent && h.cut.part.kerf && this.world.bodies.includes(h.cut.part.body) ? h.cut.part : null;
    let part: Part | null = eng;
    if (!part && hit && tipH < 0.13) part = hit.part;
    if (!part) return null;
    const okMat = isSaw ? part.kind === 'wood' : part.kind === 'steel';
    if (!okMat || (!eng && !hit)) {
      if (!hit) return null;
      if (isSaw) {
        this.toast('sawmetal', 'Ножівка по дереву не бере метал — візьми болгарку ⚙️', 'warn', 5000);
        if (Math.random() < 0.05) this.sound.screech();
      } else {
        this.toast('grinderwood', 'Болгарка тут для металу. Дерево пиляй ножівкою 🪚', 'warn', 5000);
        this.grinderContact = 0.4;
        if (Math.random() < 0.5)
          this.smoke.emit(hit.point, new THREE.Vector3(0, 0.15, 0), { color: [0.3, 0.28, 0.26], size: 0.02, life: 1.6, grow: 4, alpha: 0.3 });
        if (Math.random() < 0.08) this.world.addDecal(part, 'char', hit.point, hit.normal, 0.012);
      }
      return null;
    }
    part.mesh.updateWorldMatrix(true, false);
    const pq = part.mesh.getWorldQuaternion(new THREE.Quaternion());
    const ay = new THREE.Vector3(0, 1, 0).applyQuaternion(pq);
    const az = new THREE.Vector3(0, 0, 1).applyQuaternion(pq);
    const vertAxis: 'y' | 'z' = Math.abs(ay.y) >= Math.abs(az.y) ? 'y' : 'z';
    const vAxis = vertAxis === 'y' ? ay : az;
    const sign = Math.sign(vAxis.y) || 1;
    const up = vAxis.clone().multiplyScalar(sign);
    const strokeW = (vertAxis === 'y' ? az : ay).clone();
    const thick = vertAxis === 'y' ? part.size.y : part.size.z;
    const margin = 0.012;
    if (part.size.x < margin * 2 + 0.004) {
      this.toast('short', 'Цей шматок уже закороткий для різу', 'info', 4000);
      return null;
    }
    let kx: number;
    if (eng && part.kerf) kx = part.kerf.x; // locked: the cut never jumps
    else {
      const lh = part.mesh.worldToLocal(hit!.point.clone());
      kx = clamp(lh.x, -part.size.x / 2 + margin, part.size.x / 2 - margin);
      // resume an earlier unfinished kerf if we are close to it
      if (part.kerf && part.kerf.axis === vertAxis && Math.abs(part.kerf.x - lh.x) < 0.035) kx = part.kerf.x;
      else if (part.kerf) this.world.clearKerf(part);
    }
    if (!h.cut || h.cut.part !== part) h.cut = { part, lastS: null };
    const depth0 = part.kerf ? part.kerf.depth : 0;

    const curFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(frame);
    const F = strokeW.multiplyScalar(Math.sign(strokeW.dot(curFwd)) || 1);
    F.addScaledVector(up, -F.dot(up)).normalize();
    const Z = F.clone().negate();
    const X = new THREE.Vector3().crossVectors(up, Z).normalize();
    const frameQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, up, Z));
    const rootQ = frameQ.clone().multiply(tool.holdQuat);

    const lTop = vertAxis === 'y' ? new THREE.Vector3(kx, (sign * thick) / 2, 0) : new THREE.Vector3(kx, 0, (sign * thick) / 2);
    const topW = part.mesh.localToWorld(lTop);
    // natural stroke offset: compensate grip→tip distance
    const gt = tool.tip.clone().sub(tool.grip).applyQuaternion(tool.holdQuat);
    const reach = -gt.z;
    const maxS = isSaw ? 0.15 : 0.0;
    // hand offset from the kerf (horizontal), compensated for the grip→tip distance
    const v = h.grab.clone().sub(topW);
    v.addScaledVector(up, -v.dot(up)).addScaledVector(F, reach);
    if (v.length() > 0.24) {
      // hand moved far away from the cut → let go of the kerf
      h.cut = null;
      return null;
    }
    // any back-and-forth motion moves the blade (forward/back or left/right – both work)
    const s = clamp(v.dot(F) + v.dot(X) * 0.85, -maxS, maxS);
    const desiredTip = topW.clone().addScaledVector(up, -depth0).addScaledVector(F, s);
    const pos = desiredTip.clone().sub(tool.tip.clone().applyQuaternion(rootQ));

    let inc = 0;
    if (isSaw) {
      // progress from real hand travel (any horizontal direction), not only along one axis
      const mv = h.grab.clone().sub(h.prevGrab);
      mv.y = 0;
      const ds = Math.min(mv.length(), 0.05);
      if (h.cut.lastS !== null && Math.abs(s - h.cut.lastS) > 1e-4) this.sawDir = Math.sign(s - h.cut.lastS);
      h.cut.lastS = s;
      inc = ds * 0.028;
      this.sawSpeed = Math.max(this.sawSpeed, ds / Math.max(dt, 1e-3));
      const nDust = Math.floor(ds * 700 + Math.random());
      for (let k = 0; k < nDust; k++) {
        const pp = topW.clone().addScaledVector(F, (Math.random() - 0.5) * part.size.z);
        this.dust.emit(pp, new THREE.Vector3((Math.random() - 0.5) * 0.25, Math.random() * 0.15, (Math.random() - 0.5) * 0.25), {
          color: [0.82, 0.66, 0.44],
          size: 0.0032 + Math.random() * 0.002,
          life: 3,
          alpha: 0.95,
          gravity: 2.5,
        });
      }
    } else {
      inc = dt * Math.max(0.006, thick / 1.8);
      this.grinderContact = 1;
      const sdir = F.clone().negate().addScaledVector(up, 0.35).normalize();
      this.sparks.emit(desiredTip, sdir, 9, { speed: [1.6, 4.2], spread: 0.28, life: [0.25, 0.8] });
      this.glowLight.position.copy(desiredTip).addScaledVector(up, 0.01);
      this.glowLight.intensity = 0.1 + Math.random() * 0.08;
    }
    const depth = depth0 + inc;
    const kerfW = isSaw ? 0.0028 : 0.0022;
    this.world.setKerf(part, kx, depth, vertAxis, sign, kerfW);
    this.cutHud = { progress: clamp(depth / thick, 0, 1), tool: isSaw ? 'Розпил' : 'Різ' };
    if (depth >= thick) {
      this.finishCut(h, part, kx, kerfW, desiredTip);
      return { rootQ, pos };
    }
    return { rootQ, pos };
  }

  private finishCut(h: HandCtl, part: Part, kx: number, kerfW: number, at: THREE.Vector3) {
    const kind = part.kind;
    const holder = part.body.heldBy ? this.hands[part.body.heldBy] : null;
    const res = this.world.splitPart(part, kx, kerfW, holder ? holder.grab : undefined);
    h.cut = null;
    h.cutLock = true;
    this.stats.cuts++;
    if (holder && holder.held && !holder.held.tool && res[0]) {
      holder.held = res[0];
    }
    if (kind === 'wood') {
      this.sound.crack();
      for (let k = 0; k < 40; k++)
        this.dust.emit(at, new THREE.Vector3((Math.random() - 0.5) * 0.5, Math.random() * 0.4, (Math.random() - 0.5) * 0.5), {
          color: [0.84, 0.68, 0.46],
          size: 0.0035,
          life: 3,
          alpha: 1,
          gravity: 2.5,
        });
      this.toast('cut' + this.stats.cuts, '🪚 Розпиляно!', 'good', 0);
    } else {
      this.sound.metalSnap();
      this.sparks.emit(at, new THREE.Vector3(0, 1, 0), 40, { speed: [0.8, 2.5], spread: 1, life: [0.3, 0.9] });
      this.toast('cut' + this.stats.cuts, '⚙️ Відрізано!', 'good', 0);
    }
  }

  // =================================================================== effects
  private updateArcVisuals(dt: number) {
    if (this.arcOn) {
      const n = this.arcNormal;
      const p = this.arcPoint.clone().addScaledVector(n, 0.006);
      const k = this.amps / 120;
      this.arcLight.position.copy(p).addScaledVector(n, 0.02);
      this.arcLight.intensity = (1.6 + Math.random() * 1.6) * k;
      this.arcGlow.visible = this.arcCore.visible = true;
      this.arcGlow.position.copy(p);
      this.arcCore.position.copy(p);
      const gs = (0.05 + Math.random() * 0.035) * Math.sqrt(k);
      this.arcGlow.scale.set(gs, gs, 1);
      const cs = 0.011 + Math.random() * 0.006;
      this.arcCore.scale.set(cs, cs, 1);
      const count = Math.floor(3 + Math.random() * 4 + this.amps / 45);
      this.sparks.emit(this.arcPoint, n, count, { speed: [0.5, 2.2], spread: 0.95, life: [0.25, 1.0] });
      if (Math.random() < 0.6)
        this.smoke.emit(p, new THREE.Vector3((Math.random() - 0.5) * 0.04, 0.1 + Math.random() * 0.08, (Math.random() - 0.5) * 0.04), {
          color: [0.6, 0.6, 0.62],
          size: 0.018,
          life: 2.6,
          grow: 5,
          alpha: 0.16,
          jitter: 0.01,
        });
      this.glowLight.position.copy(p).addScaledVector(n, 0.015);
      this.glowLight.intensity = 0.07;
    } else {
      this.arcLight.intensity = 0;
      this.arcGlow.visible = this.arcCore.visible = false;
      this.glowLight.intensity = damp(this.glowLight.intensity, 0, 8, dt);
    }
  }

  private updateCable() {
    const torch = this.tools.torch;
    const tool = torch.tool!;
    torch.root.updateMatrixWorld(true);
    const a = torch.root.localToWorld(tool.cableAnchor!.clone());
    if (a.distanceTo(this.cableLast) < 0.0008) return;
    this.cableLast.copy(a);
    const adir = tool.cableDir!.clone().transformDirection(torch.root.matrixWorld);
    const s = this.workshop.welderSocket;
    const p1 = a.clone().addScaledVector(adir, 0.07);
    const p2 = s.clone().add(new THREE.Vector3(-0.08, 0, -0.01));
    const dist = p1.distanceTo(p2);
    const sag = 0.08 + dist * 0.25;
    const m1 = p1.clone().lerp(p2, 0.33);
    const m2 = p1.clone().lerp(p2, 0.66);
    m1.y = Math.max(BENCH_TOP + 0.008, m1.y - sag);
    m2.y = Math.max(BENCH_TOP + 0.008, m2.y - sag * 0.8);
    m1.z = Math.min(m1.z + 0.04, 0.05);
    const curve = new THREE.CatmullRomCurve3([a, p1, m1, m2, p2, s.clone()]);
    const g = new THREE.TubeGeometry(curve, 70, 0.0065, 6, false);
    this.cable.geometry.dispose();
    this.cable.geometry = g;
  }

  private onLand(b: Body, impact: number) {
    const now = performance.now();
    const last = this.landTimes.get(b) ?? 0;
    if (now - last < 120) return;
    this.landTimes.set(b, now);
    const v = clamp(impact / 3, 0.08, 1);
    if (b.tool) {
      if (b.tool.kind === 'hammer' || b.tool.kind === 'grinder') this.sound.clank(v * 0.7, 0.8);
      else this.sound.thunk(v);
      return;
    }
    const steel = b.parts.some((p) => p.kind === 'steel');
    if (steel) {
      const size = b.box.getSize(V()).length();
      this.sound.clank(v, clamp(0.35 / Math.max(size, 0.1), 0.6, 1.6));
    } else this.sound.thunk(v);
  }

  private floorRespawn(dt: number) {
    for (const b of this.world.bodies) {
      if (b.heldBy || b.box.max.y > 0.35) {
        b.floorTime = 0;
        continue;
      }
      b.floorTime += dt;
      if (b.floorTime > 1.3) {
        b.floorTime = 0;
        b.vel.set(0, 0, 0);
        b.resting = false;
        if (b.tool && b.home) {
          b.root.position.copy(b.home.pos).add(new THREE.Vector3(0, 0.15, 0));
          b.root.quaternion.copy(yawQuat(b.home.yaw).multiply(b.tool.restQuat));
        } else {
          b.root.position.set((Math.random() - 0.5) * 0.5, BENCH_TOP + 0.35, -0.25);
        }
        this.world.updateBox(b);
        this.toast('floor', 'Підняв з підлоги 👍', 'info', 2000);
      }
    }
  }

  // =================================================================== HUD
  private handHud(h: HandCtl): HandHud {
    return {
      visible: h.active && h.visible,
      held: h.held ? this.world.displayName(h.held) : null,
      heldTool: h.held?.tool?.kind ?? null,
      hover: h.hover ? this.world.displayName(h.hover) : null,
      height: this.mode === 'camera' && h.visible ? h.height : null,
      using: h.using,
      grabbing: h.grabbing,
    };
  }

  private computeHint(): string {
    if (this.mode === 'intro') return '';
    const M = this.mode === 'mouse';
    const hs = [this.hands.R, this.hands.L].filter((h) => h.active && h.visible);
    if (!M && !this.tracker?.ready) return 'Камера запускається…';
    if (!M && hs.length === 0) return 'Покажи руку в камеру ✋ (долонею до екрана, на відстані витягнутої руки)';
    if (M && hs.length === 0) return 'Наведи мишку на верстак';
    const h = hs.find((x) => x.held?.tool) ?? hs.find((x) => x.held) ?? hs[0];
    const held = h.held;
    if (held?.tool) {
      switch (held.tool.kind) {
        case 'torch':
          if (this.arcOn) {
            const s = h.speedAvg;
            if (s < 0.006) return '🔥 Варимо! Веди пальник уздовж стику (зараз задовго на місці)';
            if (s > 0.07) return '🔥 Занадто швидко — веди повільніше для гарного шва';
            return '🔥 Гарний темп! Веди вздовж стику, щоб з’єднати деталі';
          }
          return M
            ? 'Наведи пальник на метал і затисни ПКМ або Пробіл — варити. Колесо — повернути'
            : 'Опусти пальник до металу (тягнись до екрана) — дуга запалиться';
        case 'saw':
          if (this.cutHud) return M ? '↔ Води мишкою туди-сюди, тримаючи ПКМ/Пробіл' : '↔ Пиляй: рухай рукою туди-сюди — будь-який напрямок';
          return M ? 'Наведи пилку на дошку, затисни ПКМ/Пробіл і води мишкою туди-сюди' : 'Опусти пилку на дошку (тягнись до екрана) і рухай рукою туди-сюди';
        case 'grinder':
          if (this.cutHud) return '⚙️ Ріжемо… тримай болгарку на місці';
          return M ? 'Наведи болгарку на метал і затисни ПКМ/Пробіл' : 'Опусти болгарку на метал і тримай';
        case 'hammer':
          return 'Стукни молотком по деталі 🔨';
      }
    }
    if (held) return M ? 'Клік — покласти • Колесо/Q/E — повернути • R/F — поставити на ребро' : 'Розтисни пальці — покласти • Q/E — повернути • R/F — на ребро';
    if (h.hover) return M ? `Клік — взяти: ${this.world.displayName(h.hover)}` : `🤏 Зведи великий і вказівний — взяти: ${this.world.displayName(h.hover)}`;
    return M ? 'Наведи курсор на інструмент або деталь і клікни' : 'Наведи руку на предмет (він підсвітиться) і зведи пальці 🤏';
  }

  private emitHud() {
    let speed: HudState['speed'] = null;
    if (this.arcOn) {
      const h = [this.hands.R, this.hands.L].find((x) => x.held?.tool?.kind === 'torch');
      const s = h?.speedAvg ?? 0;
      speed = s < 0.006 ? 'slow' : s > 0.07 ? 'fast' : 'good';
    }
    const tr = this.tracker;
    let status = this.status;
    if (this.mode === 'camera' && tr?.ready) {
      const n = (['L', 'R'] as Side[]).filter((s) => this.hands[s].visible).length;
      status = `Камера • рук: ${n} • ${tr.fps} к/с`;
    }
    this.onHud({
      mode: this.mode,
      status,
      trackFps: tr?.fps ?? 0,
      hands: { L: this.handHud(this.hands.L), R: this.handHud(this.hands.R) },
      hint: this.computeHint(),
      helmet: this.helmet,
      arcOn: this.arcOn,
      amps: this.amps,
      speed,
      cut: this.cutHud,
      weldCm: this.stats.weld * 100,
      joins: this.stats.joins,
      cuts: this.stats.cuts,
      calibrated: this.calibDepth !== null,
      autoHelmet: this.autoHelmet,
      quality: this.quality,
      depthRange: this.depthRange,
      invertDepth: this.invertDepth,
      muted: this.sound.muted,
      view: this.view,
    });
  }

  /** live values for overlays that need per-frame smoothness */
  getOverlay() {
    return { helmetDark: this.helmetDark, flash: this.flash, helmet: this.helmet, arcOn: this.arcOn };
  }
}
