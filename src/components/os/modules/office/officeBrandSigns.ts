import type { Camera } from './gameCamera';
import { iso } from './gameCamera';
import type { Suite } from './officeSimulation';
import { suiteBackWall } from './officeArchitecture';

type Bounds = { x: number; y: number; w: number; h: number };
type Logo = { image: HTMLImageElement; crop?: Bounds; background: string };

/** Signs occupy the reserved entry band, not the staff's desks or their name badges. */
export function companySignBounds(suite: Suite, portrait = false): Bounds {
  const center = iso({ x: suite.x + suite.w / 2, y: suiteBackWall(suite) + 85 }, 0, portrait);
  const w = portrait ? 146 : Math.min(420, suite.w - 48), h = portrait ? 164 : 124;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h };
}

/** Images and transparent-padding measurements are cached once, never scanned during animation. */
export class OfficeBrandSigns {
  private logos = new Map<string, Logo>();
  private disposed = false;
  constructor(private invalidate: () => void) {}

  retain(urls: Set<string | undefined>) {
    for (const [url, logo] of this.logos) if (!urls.has(url)) {
      logo.image.onload = logo.image.onerror = null;
      this.logos.delete(url);
    }
  }

  private get(url: string): Logo {
    const cached = this.logos.get(url);
    if (cached) return cached;
    const image = new Image(), logo: Logo = { image, background: '#ffffff' };
    let fallback = false;
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (this.disposed) return;
      const sample = document.createElement('canvas');
      const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
      sample.width = Math.max(1, Math.round(image.naturalWidth * scale));
      sample.height = Math.max(1, Math.round(image.naturalHeight * scale));
      try {
        const ctx = sample.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(image, 0, 0, sample.width, sample.height);
        const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
        const corners = [0, (sample.width - 1) * 4, (sample.height - 1) * sample.width * 4, (sample.width * sample.height - 1) * 4];
        const solidBackground = corners.every(at => data[at + 3] > 240 && [0, 1, 2].every(c => Math.abs(data[at + c] - data[c]) < 12));
        const isBackground = (at: number) => solidBackground && [0, 1, 2].every(c => Math.abs(data[at + c] - data[c]) < 20);
        let left = sample.width, top = sample.height, right = -1, bottom = -1, light = 0, pixels = 0;
        for (let y = 0; y < sample.height; y++) for (let x = 0; x < sample.width; x++) {
          const at = (y * sample.width + x) * 4;
          if (data[at + 3] < 40 || isBackground(at)) continue;
          left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
          light += .2126 * data[at] + .7152 * data[at + 1] + .0722 * data[at + 2]; pixels++;
        }
        if (pixels) {
          // Include an extra pixel to preserve antialiased edges of the original image.
          left = Math.max(0, left - 1); top = Math.max(0, top - 1);
          right = Math.min(sample.width, right + 2); bottom = Math.min(sample.height, bottom + 2);
          logo.crop = { x: left / sample.width * image.naturalWidth, y: top / sample.height * image.naturalHeight,
            w: (right - left) / sample.width * image.naturalWidth, h: (bottom - top) / sample.height * image.naturalHeight };
          logo.background = solidBackground ? `rgb(${data[0]} ${data[1]} ${data[2]})` : light / pixels > 175 ? '#26343b' : '#ffffff';
        }
      } catch { /* Remote logos without CORS remain drawable, with their original bounds. */ }
      finally { sample.width = sample.height = 0; }
      this.invalidate();
    };
    image.onerror = () => {
      if (this.disposed || fallback) return;
      fallback = true; image.crossOrigin = null; image.src = url;
    };
    this.logos.set(url, logo); image.src = url;
    return logo;
  }

  draw(ctx: CanvasRenderingContext2D, suite: Suite, camera: Camera, accent: string): Bounds {
    const box = companySignBounds(suite, camera.portrait), { x, y, w, h } = box;
    const logo = suite.room.logo ? this.get(suite.room.logo) : null;
    ctx.save();
    ctx.fillStyle = '#242b2835'; ctx.fillRect(x + 4, y + 6, w + 4, h + 4);
    ctx.fillStyle = '#726750'; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = logo?.background ?? '#eee7d6'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#ffffff50'; ctx.fillRect(x, y, w, 2);
    ctx.fillStyle = accent; ctx.fillRect(x + 10, y + h - 3, w - 20, 2);
    const ready = Boolean(logo?.image.complete && logo.image.naturalWidth);
    const ratio = logo?.crop ? logo.crop.w / logo.crop.h : logo?.image.naturalWidth ? logo.image.naturalWidth / logo.image.naturalHeight : 0;
    const sideBySide = ready && !camera.portrait && ratio > .5 && ratio < 1.8;
    const imageBox = { x: x + 12, y: y + 9, w: sideBySide ? 118 : w - 24, h: sideBySide ? h - 18 : camera.portrait ? 100 : 88 };
    if (ready && logo) {
      ctx.fillStyle = logo.background;
      ctx.fillRect(imageBox.x, imageBox.y, imageBox.w, imageBox.h);
      const crop = logo.crop ?? { x: 0, y: 0, w: logo.image.naturalWidth, h: logo.image.naturalHeight };
      const scale = Math.min((imageBox.w - 12) / crop.w, (imageBox.h - 10) / crop.h);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(logo.image, crop.x, crop.y, crop.w, crop.h,
        imageBox.x + (imageBox.w - crop.w * scale) / 2, imageBox.y + (imageBox.h - crop.h * scale) / 2, crop.w * scale, crop.h * scale);
    }
    const font = camera.portrait ? 20 : Math.max(18, Math.min(30, 12 / camera.zoom));
    ctx.font = `600 ${font}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.fillStyle = logo?.background === '#26343b' ? '#f2f0e6' : '#23363b';
    const textWidth = sideBySide ? w - 150 : w - 24, textX = sideBySide ? x + 138 + textWidth / 2 : x + w / 2;
    let name = suite.room.name;
    while (name.length > 1 && ctx.measureText(name).width > textWidth) name = name.slice(0, -1);
    if (name !== suite.room.name) name = name.slice(0, -1) + '…';
    if (sideBySide || !ready || camera.portrait) ctx.fillText(name, textX, sideBySide || !ready ? y + h / 2 + font / 3 : y + h - 25);
    ctx.font = '500 15px system-ui, sans-serif'; ctx.fillStyle = logo?.background === '#26343b' ? '#c8d4d2' : suite.room.waiting ? '#85551c' : '#52666b';
    const status = suite.room.waiting ? `${suite.room.waiting} need you` : suite.room.working ? `${suite.room.working} working` : `${suite.room.desks.length} people`;
    ctx.fillText(status, textX, sideBySide ? y + h / 2 + font / 3 + 23 : y + h - 7);
    // Small metal stand-offs make the original mark read as an office plaque.
    for (const px of [x + 5, x + w - 7]) for (const py of [y + 5, y + h - 7]) {
      ctx.fillStyle = '#aaa791'; ctx.fillRect(px, py, 2, 2);
    }
    ctx.restore();
    return box;
  }

  dispose() { this.disposed = true; this.retain(new Set()); }
}
