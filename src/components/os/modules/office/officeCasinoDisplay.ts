/** A casino reference display, baked once and reused like the furniture atlas. No gameplay or live metric claims. */
export function casinoDisplaySprite(): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!; c.imageSmoothingEnabled = false;
  const r = (x: number, y: number, w: number, h: number, color: string) => { c.fillStyle = color; c.fillRect(x, y, w, h); };
  const ink = '#352c34', dark = '#674331', wood = '#9d6541', light = '#c58e59', gold = '#e5bf75', paper = '#f1dfb6';
  // Cabinet legs and a stepped walnut frame, with a felt-backed card exhibit.
  r(11, 119, 107, 5, '#24202b40');
  r(18, 91, 10, 30, ink); r(20, 96, 6, 23, dark); r(21, 99, 2, 17, light);
  r(101, 91, 10, 30, ink); r(103, 96, 6, 23, dark); r(104, 99, 2, 17, light);
  r(18, 14, 92, 64, ink); r(21, 16, 86, 60, dark); r(23, 18, 82, 55, wood);
  r(23, 18, 82, 3, light); r(23, 21, 2, 50, light); r(27, 24, 74, 44, gold);
  r(29, 26, 70, 40, '#244a43'); r(31, 28, 66, 36, '#316054');
  r(31, 29, 64, 1, '#568471'); r(31, 62, 66, 2, '#1b403a');
  const card = (x: number, y: number, red: boolean) => {
    const color = red ? '#a64f49' : ink;
    r(x + 1, y + 2, 18, 28, '#152d2f66'); r(x, y, 18, 27, ink); r(x + 1, y + 1, 16, 24, paper);
    r(x + 2, y + 2, 14, 2, '#fff2d3'); r(x + 2, y + 23, 14, 2, '#cfb890');
    r(x + 3, y + 4, 3, 2, color); r(x + 3, y + 6, 1, 3, color); r(x + 5, y + 6, 1, 3, color);
    r(x + 12, y + 19, 3, 3, color);
    if (red) { r(x + 8, y + 9, 2, 9, color); r(x + 6, y + 11, 6, 5, color); }
    else { r(x + 7, y + 9, 4, 3, color); r(x + 5, y + 12, 8, 4, color); r(x + 8, y + 15, 2, 4, color); r(x + 6, y + 18, 6, 1, color); }
  };
  card(35, 33, false); card(53, 30, true); card(71, 35, false);
  r(16, 72, 96, 7, ink); r(18, 73, 92, 3, light); r(19, 76, 90, 2, dark);
  // Reading counter and cabinet drawer: every pixel remains static between frames.
  r(10, 81, 108, 29, ink); r(12, 79, 104, 25, dark); r(14, 78, 100, 24, wood);
  r(14, 79, 100, 3, light); r(14, 83, 2, 17, '#d1a271'); r(16, 102, 97, 2, light);
  r(26, 105, 77, 9, dark); r(28, 106, 73, 5, wood); r(57, 107, 14, 3, ink); r(59, 107, 10, 1, gold);
  r(42, 86, 39, 20, ink); r(43, 85, 17, 18, paper); r(62, 85, 17, 18, '#e1cda0');
  r(44, 86, 15, 2, '#fff1cf'); r(63, 86, 14, 2, '#f5e4c2'); r(60, 86, 2, 18, '#a58a64');
  for (let y = 90; y < 101; y += 3) { r(46, y, 11, 1, '#ad9877'); r(65, y, 10, 1, '#ac9270'); }
  const chips = (x: number, y: number, color: string, count: number) => {
    for (let n = 0; n < count; n++) {
      const top = y - n * 4; r(x, top, 16, 5, ink); r(x + 1, top, 14, 3, color);
      r(x + 3, top, 2, 3, paper); r(x + 11, top, 2, 3, paper); r(x + 5, top, 6, 1, '#f6dda1');
    }
  };
  chips(86, 95, '#ac5650', 3); chips(96, 90, '#bc963e', 2);
  r(22, 90, 13, 13, ink); r(23, 91, 11, 10, paper); r(24, 92, 9, 1, '#fff4d4');
  for (const [x, y] of [[25, 94], [30, 94], [27, 96], [25, 98], [30, 98]]) r(x, y, 2, 2, ink);
  return canvas;
}
