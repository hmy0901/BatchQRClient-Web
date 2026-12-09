import QRCode from 'qrcode';
import jsQR from 'jsqr';

/**
 * Renders a crisp, high-contrast QR code onto a canvas (or returns a high-res PNG DataURL).
 */
export async function renderQrToDataUrl(content, size = 900) {
  return QRCode.toDataURL(String(content || ''), {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF'
    }
  });
}

/**
 * Downloads a high-contrast PNG QR image with white quiet-zone padding (iOS Safari compatible).
 */
export async function downloadQrPng(content, filenamePrefix = 'BatchQR') {
  const dataUrl = await renderQrToDataUrl(content, 1024);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const fileName = `${filenamePrefix}_${stamp}.png`;

  // Prefer native Web Share API with PNG File on iOS Safari if available, else anchor download
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const file = new File([blob], fileName, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: fileName
      });
      return fileName;
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('已取消儲存');
    }
  }

  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return fileName;
}

/**
 * Decodes a QR code from a user-selected gallery image File (works offline on iOS Safari).
 */
export async function decodeQrFromImageFile(file) {
  if (!file) throw new Error('未選擇圖片');
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(imgUrl);
    const scales = [1, 0.75, 0.5, 1.5];
    const maxDim = 1600;
    const baseScale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));

    for (const factor of scales) {
      const w = Math.max(160, Math.round(img.naturalWidth * baseScale * factor));
      const h = Math.max(160, Math.round(img.naturalHeight * baseScale * factor));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const found = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (found?.data) {
        return found.data.trim();
      }
    }
    throw new Error('圖片中未偵測到有效的 QR Code，請確認畫面清晰完整');
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('無法載入所選圖片'));
    img.src = src;
  });
}

/**
 * Live HTML5 Camera QR Scanner tailored for iOS Safari (playsinline, muted, rear camera).
 */
export class LiveQrScanner {
  constructor(videoEl, { onDetected, onError } = {}) {
    this.videoEl = videoEl;
    this.onDetected = onDetected || (() => {});
    this.onError = onError || (() => {});
    this.stream = null;
    this.rafId = null;
    this.running = false;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.lastScanTs = 0;
    this.lastDecoded = '';
    this.lastDecodedTs = 0;
    this.barcodeDetector = null;
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        this.barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        this.barcodeDetector = null;
      }
    }
  }

  async start() {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('此瀏覽器不支援相機存取（請確認為 HTTPS 環境並使用 iOS Safari）');
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      });
    } catch (err) {
      // Fallback without strict facingMode constraint
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (err2) {
        throw new Error(`無法啟動相機：${err2?.message || err?.message || '權限遭拒絕'}`);
      }
    }

    this.videoEl.srcObject = this.stream;
    this.videoEl.setAttribute('playsinline', 'true');
    this.videoEl.muted = true;
    await this.videoEl.play();

    this.running = true;
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      const track = this.stream.getVideoTracks?.()[0];
      if (track && typeof track.applyConstraints === 'function') {
        track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      }
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
    }
  }

  getZoomCapabilities() {
    const track = this.stream?.getVideoTracks?.()[0];
    if (!track || typeof track.getCapabilities !== 'function') return null;
    const caps = track.getCapabilities();
    if (caps && caps.zoom) {
      return {
        min: caps.zoom.min || 1,
        max: caps.zoom.max || 1,
        step: caps.zoom.step || 0.1
      };
    }
    return null;
  }

  async setZoom(ratio) {
    const track = this.stream?.getVideoTracks?.()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    try {
      await track.applyConstraints({ advanced: [{ zoom: ratio }] });
    } catch {
      // Some iOS devices ignore hardware zoom constraints
    }
  }

  getTorchCapability() {
    const track = this.stream?.getVideoTracks?.()[0];
    if (!track || typeof track.getCapabilities !== 'function') return false;
    try {
      const caps = track.getCapabilities();
      return Boolean(caps && caps.torch);
    } catch {
      return false;
    }
  }

  async setTorch(enabled) {
    const track = this.stream?.getVideoTracks?.()[0];
    if (!track || typeof track.applyConstraints !== 'function') return false;
    try {
      await track.applyConstraints({ advanced: [{ torch: Boolean(enabled) }] });
      return true;
    } catch {
      return false;
    }
  }

  loop() {
    if (!this.running) return;
    const now = performance.now();
    if (now - this.lastScanTs >= 140 && this.videoEl.readyState >= 2) {
      this.lastScanTs = now;
      this.scanFrame().catch(() => {});
    }
    this.rafId = requestAnimationFrame(() => this.loop());
  }

  async scanFrame() {
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return;

    let decodedText = '';
    if (this.barcodeDetector) {
      try {
        const codes = await this.barcodeDetector.detect(this.videoEl);
        if (codes.length > 0 && codes[0].rawValue) {
          decodedText = String(codes[0].rawValue).trim();
        }
      } catch {
        this.barcodeDetector = null;
      }
    }

    if (!decodedText) {
      const targetW = Math.min(vw, 720);
      const scale = targetW / vw;
      const targetH = Math.round(vh * scale);
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
      this.ctx.drawImage(this.videoEl, 0, 0, targetW, targetH);
      const imgData = this.ctx.getImageData(0, 0, targetW, targetH);
      const result = jsQR(imgData.data, targetW, targetH, { inversionAttempts: 'dontInvert' });
      if (result?.data) {
        decodedText = result.data.trim();
      }
    }

    if (decodedText) {
      const now = Date.now();
      if (decodedText === this.lastDecoded && now - this.lastDecodedTs < 2500) {
        return;
      }
      this.lastDecoded = decodedText;
      this.lastDecodedTs = now;
      this.onDetected(decodedText);
    }
  }
}
