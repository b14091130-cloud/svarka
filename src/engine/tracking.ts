import * as THREE from 'three';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { OneEuro, clamp } from './utils';

const MP_VERSION = '1.5.0';
const WASM_URLS = [
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`,
  `https://www.gstatic.com/mediapipe/tasks-vision/${MP_VERSION}`,
];
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type Side = 'L' | 'R';

export interface TrackedHand {
  side: Side;
  /** filtered normalized image landmarks (x,y in 0..1 of the raw – not mirrored – frame) */
  lm: THREE.Vector3[];
  /** filtered metric world landmarks (meters, origin ≈ hand center, camera aligned) */
  wl: THREE.Vector3[];
  /** approximate distance hand ↔ camera in meters */
  depth: number;
  /** thumb tip ↔ index tip distance in meters */
  pinch: number;
  /** 0 = open hand, 1 = fist */
  curl: number;
  seenAt: number;
}

const CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const DEPTH_PAIRS: [number, number][] = [
  [0, 5], [0, 9], [0, 13], [0, 17], [5, 17], [5, 9], [9, 13], [13, 17],
];

class HandSlot {
  data: TrackedHand;
  private lmF: OneEuro[] = [];
  private wlF: OneEuro[] = [];
  private depthF = new OneEuro(0.7, 1.2, 1);
  private lastT = -1;

  constructor(side: Side) {
    this.data = {
      side,
      lm: Array.from({ length: 21 }, () => new THREE.Vector3()),
      wl: Array.from({ length: 21 }, () => new THREE.Vector3()),
      depth: 0.5,
      pinch: 0.1,
      curl: 0,
      seenAt: -1e9,
    };
    for (let i = 0; i < 63; i++) {
      const isZ = i % 3 === 2;
      this.lmF.push(new OneEuro(isZ ? 1.0 : 1.7, isZ ? 1 : 7, 1));
      this.wlF.push(new OneEuro(2.2, 9, 1));
    }
  }

  ingest(
    lm: { x: number; y: number; z: number }[],
    wl: { x: number; y: number; z: number }[],
    nowMs: number,
    W: number,
    H: number,
  ) {
    const t = nowMs / 1000;
    if (nowMs - this.data.seenAt > 350) {
      this.lmF.forEach((f) => f.reset());
      this.wlF.forEach((f) => f.reset());
      this.depthF.reset();
    }
    this.lastT = t;
    for (let i = 0; i < 21; i++) {
      this.data.lm[i].set(
        this.lmF[i * 3].filter(lm[i].x, t),
        this.lmF[i * 3 + 1].filter(lm[i].y, t),
        this.lmF[i * 3 + 2].filter(lm[i].z, t),
      );
      this.data.wl[i].set(
        this.wlF[i * 3].filter(wl[i].x, t),
        this.wlF[i * 3 + 1].filter(wl[i].y, t),
        this.wlF[i * 3 + 2].filter(wl[i].z, t),
      );
    }
    // depth: ratio between projected metric length and pixel length
    let img = 0;
    let wor = 0;
    for (const [a, b] of DEPTH_PAIRS) {
      img += Math.hypot((lm[b].x - lm[a].x) * W, (lm[b].y - lm[a].y) * H);
      wor += Math.hypot(wl[b].x - wl[a].x, wl[b].y - wl[a].y);
    }
    if (img > 4 && wor > 1e-4) {
      const f = 0.9 * W;
      const d = clamp((f * wor) / img, 0.12, 1.6);
      this.data.depth = this.depthF.filter(d, t);
    }
    const w = this.data.wl;
    this.data.pinch = w[4].distanceTo(w[8]);
    let curl = 0;
    for (const [tip, mcp] of [
      [8, 5],
      [12, 9],
      [16, 13],
      [20, 17],
    ]) {
      const ratio = w[tip].distanceTo(w[0]) / Math.max(1e-4, w[mcp].distanceTo(w[0]));
      curl += clamp((1.75 - ratio) / 0.7, 0, 1);
    }
    this.data.curl = curl / 4;
    this.data.seenAt = nowMs;
  }

  get time() {
    return this.lastT;
  }
}

export class HandTracker {
  video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private landmarker: HandLandmarker | null = null;
  private lastVideoTime = -1;
  private slots: Record<Side, HandSlot> = { L: new HandSlot('L'), R: new HandSlot('R') };
  private lastRaw: { side: Side; lm: { x: number; y: number }[] }[] = [];
  preview: HTMLCanvasElement | null = null;
  ready = false;
  fps = 0;
  private fpsCount = 0;
  private fpsT = 0;

  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  async start(onStatus: (msg: string) => void) {
    onStatus('Запит доступу до камери…');
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user', frameRate: { ideal: 30 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await new Promise<void>((res) => {
      if (this.video.readyState >= 2) res();
      else this.video.onloadeddata = () => res();
    });
    await this.video.play().catch(() => undefined);

    onStatus('Завантаження моделі рук (≈8 МБ)…');
    let lastErr: unknown = null;
    for (const url of WASM_URLS) {
      try {
        const fileset = await FilesetResolver.forVisionTasks(url);
        for (const delegate of ['GPU', 'CPU'] as const) {
          try {
            this.landmarker = await HandLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: MODEL_URL, delegate },
              runningMode: 'VIDEO',
              numHands: 2,
              minHandDetectionConfidence: 0.55,
              minHandPresenceConfidence: 0.5,
              minTrackingConfidence: 0.5,
            });
            break;
          } catch (e) {
            lastErr = e;
          }
        }
        if (this.landmarker) break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!this.landmarker) throw lastErr ?? new Error('Не вдалося завантажити модель');
    this.ready = true;
    onStatus('Камера готова');
  }

  /** Runs detection when a new video frame is available. Returns true if new data was produced. */
  update(nowMs: number): boolean {
    if (!this.landmarker || this.video.readyState < 2) return false;
    if (this.video.currentTime === this.lastVideoTime) return false;
    this.lastVideoTime = this.video.currentTime;
    let res;
    try {
      res = this.landmarker.detectForVideo(this.video, nowMs);
    } catch {
      return false;
    }
    const W = this.video.videoWidth || 640;
    const H = this.video.videoHeight || 480;
    const n = res.landmarks.length;
    const sides: Side[] = [];
    for (let i = 0; i < n; i++) {
      const cat = (res.handedness?.[i]?.[0]?.categoryName ?? (res.handednesses?.[i]?.[0]?.categoryName as string)) || 'Right';
      sides.push(cat === 'Left' ? 'L' : 'R');
    }
    if (n === 2 && sides[0] === sides[1]) {
      // ambiguous labels → decide by image position (raw frame: user's right hand appears on the left)
      const x0 = res.landmarks[0][0].x;
      const x1 = res.landmarks[1][0].x;
      sides[0] = x0 < x1 ? 'R' : 'L';
      sides[1] = x0 < x1 ? 'L' : 'R';
    }
    this.lastRaw = [];
    for (let i = 0; i < n; i++) {
      const lm = res.landmarks[i];
      const wl = res.worldLandmarks[i];
      if (!lm || !wl || lm.length < 21 || wl.length < 21) continue;
      this.slots[sides[i]].ingest(lm, wl, nowMs, W, H);
      this.lastRaw.push({ side: sides[i], lm });
    }
    this.fpsCount++;
    if (nowMs - this.fpsT > 1000) {
      this.fps = this.fpsCount;
      this.fpsCount = 0;
      this.fpsT = nowMs;
    }
    this.drawPreview();
    return true;
  }

  hand(side: Side): TrackedHand {
    return this.slots[side].data;
  }

  private drawPreview() {
    const c = this.preview;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const W = c.width;
    const H = c.height;
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(this.video, 0, 0, W, H);
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.fillRect(0, 0, W, H);
    for (const h of this.lastRaw) {
      const col = h.side === 'L' ? '#38c6ff' : '#ffb020';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [a, b] of CONNECTIONS) {
        ctx.moveTo((1 - h.lm[a].x) * W, h.lm[a].y * H);
        ctx.lineTo((1 - h.lm[b].x) * W, h.lm[b].y * H);
      }
      ctx.stroke();
      ctx.fillStyle = '#fff';
      for (const p of h.lm) {
        ctx.beginPath();
        ctx.arc((1 - p.x) * W, p.y * H, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.landmarker?.close();
    this.landmarker = null;
    this.ready = false;
  }
}
