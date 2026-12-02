// The camera and the two MediaPipe models (body pose + ball), turning video frames into the same Frame the Android
// app's VisionPipeline makes: positions in height units (y 0..1 down the picture, x 0..aspect).
import { FilesetResolver, PoseLandmarker, ObjectDetector } from '../../vendor/mediapipe/vision_bundle.mjs';
import { Body, COUNT, pt, frame } from '../core/body.js';
import { detectionCrop } from '../core/judge.js';

const BALL = 'sports ball';
const MIN_SCORE = 0.1;
const AIM_MAX_AGE_MS = 500;
/** EfficientDet-Lite0 looks at 320×320: cropping to more pixels than that only costs time. */
const CROP_PX = 320;

let models = null;

/** Loads both models once (about 25 MB the first time; the browser caches them after). */
export async function loadModels(onStatus = () => {}) {
  if (models) return models;
  const base = new URL('../../', import.meta.url);
  onStatus('fileset');
  const fileset = await FilesetResolver.forVisionTasks(new URL('vendor/mediapipe/wasm', base).href);
  const make = async (useGpu) => {
    const delegate = useGpu ? 'GPU' : 'CPU';
    onStatus('pose');
    const pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: new URL('models/pose_lite.task', base).href, delegate },
      runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    onStatus('ball');
    // The ball model always runs on the CPU: on the GPU path it returned nothing, or a "bench", for photos where the
    // CPU found the ball at 0.75 (tested in Chrome, Dec 2026). The pose model gives the same points on both.
    const ball = await ObjectDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: new URL('models/ball_fast.tflite', base).href, delegate: 'CPU' },
      runningMode: 'VIDEO', scoreThreshold: MIN_SCORE, maxResults: 6, categoryAllowlist: [BALL],
    });
    return { pose, ball, gpu: useGpu };
  };
  try {
    models = await make(true);
  } catch (e) {
    console.warn('GPU models failed, using CPU', e);
    models = await make(false);
  }
  return models;
}

/** Opens the camera into [video]. facing: 'environment' (back) or 'user' (front). */
export async function openCamera(video, facing) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error('no-camera-api');
    err.code = window.isSecureContext ? 'nocamera' : 'insecure';
    throw err;
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30, max: 30 } },
  });
  video.setAttribute('playsinline', '');
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  return stream;
}

export function closeCamera(stream) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
}

/** Turns video frames into Frames. One per camera; call process() once per new video frame. */
export class Pipeline {
  constructor(m) {
    this.m = m;
    this.aim = null;
    this.aimT = -1;
    this.crop = document.createElement('canvas');
    this.cropG = this.crop.getContext('2d', { willReadFrequently: false });
    this.lum = document.createElement('canvas');
    this.lum.width = 16;
    this.lum.height = 12;
    this.lumG = this.lum.getContext('2d', { willReadFrequently: true });
  }

  process(video, t) {
    // VIDEO mode needs strictly increasing timestamps for the life of the models, which outlive one run (Go again
    // starts its clock at 0), so the models carry the last one used.
    const ts = Math.max(t, (this.m.lastTs ?? -1) + 1);
    this.m.lastTs = ts;
    // A <video> while running; a still <img> or <canvas> in the photo test.
    const W = video.videoWidth || video.naturalWidth || video.width, H = video.videoHeight || video.naturalHeight || video.height;
    const aspect = W / H;
    const aim = this.aim && t - this.aimT <= AIM_MAX_AGE_MS ? this.aim : null;

    const res = this.m.pose.detectForVideo(video, ts);
    const lm = res && res.landmarks && res.landmarks[0];
    let body = null;
    if (lm) {
      const pts = new Array(COUNT);
      for (let i = 0; i < COUNT; i++) {
        const p = lm[i];
        pts[i] = p ? pt(p.x * aspect, p.y, p.visibility == null ? 0 : p.visibility) : null;
      }
      body = new Body(pts);
    }

    const balls = this.findBalls(video, aim, aspect, W, H, ts);
    if (body && body.valid) {
      this.aim = body;
      this.aimT = t;
    }
    return frame(t, body, balls, aspect, this.luminance(video));
  }

  findBalls(video, aim, aspect, W, H, ts) {
    const c = detectionCrop(aspect, aim);
    const x0 = Math.min(Math.max(Math.trunc(c.left * H), 0), W - 1);
    const y0 = Math.min(Math.max(Math.trunc(c.top * H), 0), H - 1);
    const cw = Math.min(Math.max(Math.trunc((c.right - c.left) * H), 1), W - x0);
    const ch = Math.min(Math.max(Math.trunc((c.bottom - c.top) * H), 1), H - y0);
    // Scale the crop down to the detector's own input size: same picture, less copying.
    const k = Math.min(1, CROP_PX / Math.max(cw, ch));
    const dw = Math.max(1, Math.round(cw * k)), dh = Math.max(1, Math.round(ch * k));
    if (this.crop.width !== dw || this.crop.height !== dh) {
      this.crop.width = dw;
      this.crop.height = dh;
    }
    this.cropG.drawImage(video, x0, y0, cw, ch, 0, 0, dw, dh);
    const r = this.m.ball.detectForVideo(this.crop, ts);
    const out = [];
    for (const d of (r && r.detections) || []) {
      const cat = (d.categories || []).find((x) => x.categoryName === BALL);
      if (!cat) continue;
      const bb = d.boundingBox;
      const cx = x0 + (bb.originX + bb.width / 2) / k, cy = y0 + (bb.originY + bb.height / 2) / k;
      out.push({ x: cx / H, y: cy / H, r: (bb.width + bb.height) / 4 / k / H, score: cat.score });
    }
    return out;
  }

  /** Average brightness on a 16×12 grid, 0..255 (as FramingCheck expects). */
  luminance(video) {
    this.lumG.drawImage(video, 0, 0, 16, 12);
    const d = this.lumG.getImageData(0, 0, 16, 12).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (299 * d[i] + 587 * d[i + 1] + 114 * d[i + 2]) / 1000;
    return sum / (d.length / 4);
  }
}
