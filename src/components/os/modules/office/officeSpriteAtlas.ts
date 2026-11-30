/** Original Nucleas art. One image request and one decoded atlas per open scene. */
export const ART = { deskNorth: 0, deskEast: 1, deskSouth: 2, deskWest: 3, books: 4, sofa: 5,
  pool: 6, tv: 7, coffee: 8, water: 9, plant: 10, conference: 11,
  chairNorth: 12, chairEast: 13, chairSouth: 14, chairWest: 15, reception: 16, arcade: 17,
  printer: 18, easel: 19, model: 20, awards: 21, projector: 22, magazines: 23 } as const;
export class OfficeSpriteAtlas {
  private image: HTMLImageElement | null;
  private bounds: { x: number; y: number; w: number; h: number }[] = [];
  private disposed = false;
  constructor(invalidate: () => void, url = '/office/pixel/studio-atlas.webp') {
    const image = new Image(); this.image = image;
    image.onload = () => {
      if (this.disposed) return;
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const c = canvas.getContext('2d', { willReadFrequently: true })!; c.drawImage(image, 0, 0);
      const data = c.getImageData(0, 0, image.width, image.height).data, cw = image.width / 6, ch = image.height / 4;
      this.bounds = Array.from({ length: 24 }, (_, i) => {
        const sx = i % 6 * cw, sy = Math.floor(i / 6) * ch;
        let l = cw, r = 0, t = ch, b = 0;
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (data[((sy + y) * image.width + sx + x) * 4 + 3] > 180) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
        return r >= l ? { x: sx + l, y: sy + t, w: r - l + 1, h: b - t + 1 } : { x: sx, y: sy, w: cw, h: ch };
      });
      canvas.width = canvas.height = 0; invalidate();
    };
    image.src = url;
  }
  draw(c: CanvasRenderingContext2D, id: number, x: number, feet: number, w: number, h: number): boolean {
    const source = this.bounds[id]; if (!source || !this.image) return false;
    const scale = Math.min(w / source.w, h / source.h), dw = Math.round(source.w * scale), dh = Math.round(source.h * scale);
    c.imageSmoothingEnabled = false;
    c.drawImage(this.image, source.x, source.y, source.w, source.h, Math.round(x - dw / 2), Math.round(feet - dh), dw, dh);
    return true;
  }
  dispose() { this.disposed = true; if (this.image) this.image.onload = null; this.image = null; this.bounds = []; }
}
