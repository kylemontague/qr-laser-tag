/** jsQR is loaded only where the browser has no built-in QR detector (chiefly iPhones). */
type JsQR = typeof import("jsqr").default;
let jsQRLoad: Promise<JsQR> | null = null;
const loadJsQR = () => (jsQRLoad ??= import("jsqr").then((m) => m.default));
import { Capabilities, CommandResult, Controller, ControllerCommand, Emitter, Listener } from "@qrlt/controller";

/**
 * Phone camera as a controller. Emits the same logical events as a scanner,
 * so the game protocol and server rules are unchanged.
 *
 * A code counts only if its centre lies inside the aim circle, so a code at
 * the edge of the picture misses, but a close-up code that fills the screen
 * still hits (as it would with a scanner). Pressing the trigger opens a short
 * decode window; if nothing is read in time, it reports a failed scan.
 */

interface Detector {
  detect(src: CanvasImageSource): Promise<Array<{ rawValue: string; cornerPoints: Array<{ x: number; y: number }> }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: {
      new (opts: { formats: string[] }): Detector;
      getSupportedFormats(): Promise<string[]>;
    };
  }
}

export class CameraController implements Controller {
  readonly name = "Phone camera";
  readonly capabilities: Capabilities = {
    triggerPress: true,
    triggerRelease: true,
    scanFailed: true,
    commands: [],
    source: "camera",
  };
  private emitter = new Emitter();
  private stream: MediaStream | null = null;
  private canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
  private detector: Detector | null = null;
  private aiming = false;
  private aimToken = 0;

  /** Diameter of the aim circle as a fraction of the frame's shorter side. */
  aimFraction = 0.35;

  constructor(private video: HTMLVideoElement, private windowMs = 1200) {}

  async connect() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    this.video.setAttribute("playsinline", "true");
    this.video.muted = true;
    await this.video.play();
    if (window.BarcodeDetector) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes("qr_code")) this.detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      } catch {
        this.detector = null; // fall back to jsQR
      }
    }
    if (!this.detector) void loadJsQR(); // fetch it now, not on the first shot
    this.emitter.emit({ type: "status", connected: true, ready: true, at: Date.now() });
  }

  async disconnect() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.emitter.emit({ type: "status", connected: false, ready: false, at: Date.now() });
  }

  isConnected() {
    return !!this.stream;
  }

  async send(_cmd: ControllerCommand): Promise<CommandResult> {
    return "unsupported";
  }

  on(l: Listener) {
    return this.emitter.on(l);
  }

  pressTrigger() {
    if (this.aiming || !this.stream) return;
    this.aiming = true;
    const token = ++this.aimToken;
    const deadline = Date.now() + this.windowMs;
    this.emitter.emit({ type: "trigger_pressed", at: Date.now() });

    const tick = async () => {
      if (token !== this.aimToken) return;
      const code = await this.decodeCentre();
      if (token !== this.aimToken) return;
      if (code) {
        this.emitter.emit({ type: "target_detected", code, at: Date.now() });
        this.aiming = false;
        return;
      }
      if (Date.now() >= deadline) {
        this.emitter.emit({ type: "scan_failed", at: Date.now() });
        this.aiming = false;
        return;
      }
      requestAnimationFrame(() => void tick());
    };
    void tick();
  }

  releaseTrigger() {
    this.emitter.emit({ type: "trigger_released", at: Date.now() });
    // A frame already being decoded may still land; then stop looking.
    const token = this.aimToken;
    setTimeout(() => {
      if (token === this.aimToken && this.aiming) {
        this.aimToken++;
        this.aiming = false;
      }
    }, 150);
  }

  private async decodeCentre(): Promise<string | null> {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.min(1, 640 / Math.max(vw, vh)); // downscale for speed
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.drawImage(this.video, 0, 0, w, h);

    const radius = (Math.min(w, h) * this.aimFraction) / 2;
    const onTarget = (pts: Array<{ x: number; y: number }>) => {
      const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
      const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
      return Math.hypot(cx - w / 2, cy - h / 2) <= radius;
    };

    if (this.detector) {
      try {
        const found = await this.detector.detect(this.canvas);
        return found.find((f) => f.cornerPoints?.length && onTarget(f.cornerPoints))?.rawValue ?? null;
      } catch {
        this.detector = null;
      }
    }
    const jsQR = await loadJsQR();
    const img = this.ctx.getImageData(0, 0, w, h);
    const r = jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
    if (!r) return null;
    const l = r.location;
    return onTarget([l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner]) ? r.data : null;
  }
}
