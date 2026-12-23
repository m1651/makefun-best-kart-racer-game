// A small software rasterizer for the subset of Canvas2D the game uses
// (paths, fills, round-capped strokes, transforms, alpha), with 2x
// supersampling and a PNG encoder. It exists so screenshots can be rendered
// headlessly from the game's own drawing code, pixel for pixel the same
// shapes a browser would paint.

import { deflateSync } from 'node:zlib';

function parseColor(style) {
  if (typeof style !== 'string') return [0, 0, 0, 1];
  if (style[0] === '#') {
    const hex = style.slice(1);
    if (hex.length === 3) {
      return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16)).concat(1);
    }
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1);
  }
  const m = style.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(',').map((s) => parseFloat(s));
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  return [0, 0, 0, 1];
}

class RasterContext {
  constructor(canvas) {
    this.canvas = canvas;
    this.reset();
  }

  reset() {
    this.matrix = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this.lineCap = 'butt';
    this.lineJoin = 'miter';
    this.globalAlpha = 1;
    this.path = [];
    this.current = null;
  }

  save() {
    this.stack.push({
      matrix: [...this.matrix],
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      lineCap: this.lineCap,
      lineJoin: this.lineJoin,
      globalAlpha: this.globalAlpha,
    });
  }

  restore() {
    const s = this.stack.pop();
    if (s) Object.assign(this, s);
  }

  multiply(m) {
    const [a, b, c, d, e, f] = this.matrix;
    this.matrix = [
      a * m[0] + c * m[1],
      b * m[0] + d * m[1],
      a * m[2] + c * m[3],
      b * m[2] + d * m[3],
      a * m[4] + c * m[5] + e,
      b * m[4] + d * m[5] + f,
    ];
  }

  translate(x, y) { this.multiply([1, 0, 0, 1, x, y]); }
  rotate(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.multiply([c, s, -s, c, 0, 0]);
  }
  scale(x, y) { this.multiply([x, 0, 0, y, 0, 0]); }
  setTransform(a, b, c, d, e, f) { this.matrix = [a, b, c, d, e, f]; }

  point(x, y) {
    const [a, b, c, d, e, f] = this.matrix;
    const ss = this.canvas.ss;
    return [(a * x + c * y + e) * ss, (b * x + d * y + f) * ss];
  }

  scaleFactor() {
    const [a, b, c, d] = this.matrix;
    return ((Math.hypot(a, b) + Math.hypot(c, d)) / 2) * this.canvas.ss;
  }

  beginPath() {
    this.path = [];
    this.current = null;
  }

  moveTo(x, y) {
    this.current = { pts: [this.point(x, y)], closed: false };
    this.path.push(this.current);
  }

  lineTo(x, y) {
    if (!this.current) return this.moveTo(x, y);
    this.current.pts.push(this.point(x, y));
  }

  closePath() {
    if (this.current && this.current.pts.length) {
      this.current.closed = true;
      this.current.pts.push([...this.current.pts[0]]);
    }
  }

  quadraticCurveTo(cx, cy, x, y) {
    if (!this.current) this.moveTo(cx, cy);
    const [x0, y0] = this.current.pts[this.current.pts.length - 1];
    const [qx, qy] = this.point(cx, cy);
    const [x1, y1] = this.point(x, y);
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      this.current.pts.push([
        u * u * x0 + 2 * u * t * qx + t * t * x1,
        u * u * y0 + 2 * u * t * qy + t * t * y1,
      ]);
    }
  }

  bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
    if (!this.current) this.moveTo(c1x, c1y);
    const [x0, y0] = this.current.pts[this.current.pts.length - 1];
    const [ax, ay] = this.point(c1x, c1y);
    const [bx, by] = this.point(c2x, c2y);
    const [x1, y1] = this.point(x, y);
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      this.current.pts.push([
        u * u * u * x0 + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * x1,
        u * u * u * y0 + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * y1,
      ]);
    }
  }

  arc(x, y, r, start, end, anticlockwise = false) {
    let sweep = end - start;
    if (!anticlockwise) {
      while (sweep < 0) sweep += Math.PI * 2;
      if (sweep > Math.PI * 2) sweep = Math.PI * 2;
    } else {
      while (sweep > 0) sweep -= Math.PI * 2;
      if (sweep < -Math.PI * 2) sweep = -Math.PI * 2;
    }
    const deviceR = r * this.scaleFactor();
    const steps = Math.max(6, Math.min(96, Math.ceil(Math.abs(sweep) * Math.max(4, deviceR) / 6)));
    for (let i = 0; i <= steps; i++) {
      const a = start + (sweep * i) / steps;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0 && !this.current) this.moveTo(px, py);
      else this.lineTo(px, py);
    }
  }

  rect(x, y, w, h) {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }

  fillRect(x, y, w, h) {
    const saved = this.path;
    const savedCurrent = this.current;
    this.beginPath();
    this.rect(x, y, w, h);
    this.fill();
    this.path = saved;
    this.current = savedCurrent;
  }

  // Rasterize polygons into a coverage mask, then blend once, so
  // translucent shapes do not double-darken where pieces overlap. With
  // union set, each polygon is masked on its own and OR-ed in (stroke
  // pieces); otherwise winding is shared across polygons (fills with holes).
  paintPolygons(polygons, style, union = false) {
    const { width, height, pixels } = this.canvas;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const poly of polygons) {
      for (const [x, y] of poly) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    minX = Math.max(0, Math.floor(minX));
    minY = Math.max(0, Math.floor(minY));
    maxX = Math.min(width - 1, Math.ceil(maxX));
    maxY = Math.min(height - 1, Math.ceil(maxY));
    if (maxX < minX || maxY < minY) return;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const mask = new Uint8Array(bw * bh);
    const groups = union ? polygons.map((p) => [p]) : [polygons];
    for (const group of groups) this.maskGroup(group, mask, minX, minY, maxX, maxY, bw, bh);
    const [r, g, b, a] = parseColor(style);
    const alpha = a * this.globalAlpha;
    if (alpha <= 0) return;
    const inv = 1 - alpha;
    for (let y = 0; y < bh; y++) {
      const rowBase = y * bw;
      const pixBase = (minY + y) * width;
      for (let x = 0; x < bw; x++) {
        if (!mask[rowBase + x]) continue;
        const idx = (pixBase + minX + x) * 4;
        pixels[idx] = r * alpha + pixels[idx] * inv;
        pixels[idx + 1] = g * alpha + pixels[idx + 1] * inv;
        pixels[idx + 2] = b * alpha + pixels[idx + 2] * inv;
        pixels[idx + 3] = 255;
      }
    }
  }

  maskGroup(polygons, mask, minX, minY, maxX, maxY, bw, bh) {
    // Bucket edges by the rows they touch.
    const rowEdges = new Array(bh);
    for (const poly of polygons) {
      for (let i = 0; i < poly.length; i++) {
        const [x1, y1] = poly[i];
        const [x2, y2] = poly[(i + 1) % poly.length];
        if (y1 === y2) continue;
        const top = Math.max(minY, Math.ceil(Math.min(y1, y2) - 0.5));
        const bottom = Math.min(maxY, Math.floor(Math.max(y1, y2) - 0.5));
        for (let y = top; y <= bottom; y++) {
          const t = (y + 0.5 - y1) / (y2 - y1);
          if (t < 0 || t >= 1) continue;
          const x = x1 + (x2 - x1) * t;
          const dir = y2 > y1 ? 1 : -1;
          (rowEdges[y - minY] ||= []).push([x, dir]);
        }
      }
    }
    for (let y = 0; y < bh; y++) {
      const edges = rowEdges[y];
      if (!edges || edges.length < 2) continue;
      edges.sort((a, b) => a[0] - b[0]);
      let winding = 0;
      for (let i = 0; i < edges.length - 1; i++) {
        winding += edges[i][1];
        if (winding === 0) continue;
        const from = Math.max(minX, Math.ceil(edges[i][0] - 0.5));
        const to = Math.min(maxX, Math.floor(edges[i + 1][0] - 0.5));
        const rowBase = y * bw;
        for (let x = from; x <= to; x++) mask[rowBase + (x - minX)] = 1;
      }
    }
  }

  fill() {
    const polygons = this.path.filter((s) => s.pts.length > 2).map((s) => s.pts);
    if (polygons.length) this.paintPolygons(polygons, this.fillStyle);
  }

  stroke() {
    const half = (this.lineWidth * this.scaleFactor()) / 2;
    if (half <= 0) return;
    const pieces = [];
    const circle = (cx, cy, r) => {
      const steps = Math.max(8, Math.min(40, Math.ceil(r * 1.4)));
      const pts = [];
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      pieces.push(pts);
    };
    for (const sub of this.path) {
      const pts = sub.pts;
      if (pts.length === 1) {
        circle(pts[0][0], pts[0][1], half);
        continue;
      }
      for (let i = 0; i < pts.length; i++) {
        circle(pts[i][0], pts[i][1], half);
        if (i === pts.length - 1) break;
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[i + 1];
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len === 0) continue;
        const nx = (-dy / len) * half;
        const ny = (dx / len) * half;
        pieces.push([
          [x1 + nx, y1 + ny],
          [x2 + nx, y2 + ny],
          [x2 - nx, y2 - ny],
          [x1 - nx, y1 - ny],
        ]);
      }
    }
    if (pieces.length) this.paintPolygons(pieces, this.strokeStyle, true);
  }
}

export class RasterCanvas {
  constructor(width, height, ss = 2) {
    this.outWidth = width;
    this.outHeight = height;
    this.ss = ss;
    this.width = width * ss;
    this.height = height * ss;
    this.pixels = new Uint8ClampedArray(this.width * this.height * 4);
    this.ctx = new RasterContext(this);
  }

  getContext() {
    return this.ctx;
  }

  toPNG() {
    const { outWidth: w, outHeight: h, ss } = this;
    // Downsample the supersampled framebuffer to plain RGB rows.
    const rows = [];
    for (let y = 0; y < h; y++) {
      const row = new Uint8Array(w * 3);
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < ss; dy++) {
          for (let dx = 0; dx < ss; dx++) {
            const idx = ((y * ss + dy) * this.width + x * ss + dx) * 4;
            r += this.pixels[idx];
            g += this.pixels[idx + 1];
            b += this.pixels[idx + 2];
          }
        }
        const n = ss * ss;
        row[x * 3] = Math.round(r / n);
        row[x * 3 + 1] = Math.round(g / n);
        row[x * 3 + 2] = Math.round(b / n);
      }
      rows.push(row);
    }
    // Pick the best PNG filter per row (smallest sum of absolute signed
    // bytes), which keeps flat-colour game art well under the size cap.
    const raw = Buffer.alloc(h * (1 + w * 3));
    let pos = 0;
    let prev = new Uint8Array(w * 3);
    for (let y = 0; y < h; y++) {
      const row = rows[y];
      let bestType = 0;
      let bestScore = Infinity;
      let bestBytes = null;
      for (let type = 0; type < 5; type++) {
        const bytes = new Uint8Array(w * 3);
        let score = 0;
        for (let i = 0; i < row.length; i++) {
          const left = i >= 3 ? row[i - 3] : 0;
          const up = prev[i];
          const upLeft = i >= 3 ? prev[i - 3] : 0;
          let predictor = 0;
          if (type === 1) predictor = left;
          else if (type === 2) predictor = up;
          else if (type === 3) predictor = (left + up) >> 1;
          else if (type === 4) {
            const p = left + up - upLeft;
            const pa = Math.abs(p - left);
            const pb = Math.abs(p - up);
            const pc = Math.abs(p - upLeft);
            predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          }
          const v = (row[i] - predictor) & 0xff;
          bytes[i] = v;
          score += v < 128 ? v : 256 - v;
        }
        if (score < bestScore) {
          bestScore = score;
          bestType = type;
          bestBytes = bytes;
        }
      }
      raw[pos++] = bestType;
      raw.set(bestBytes, pos);
      pos += bestBytes.length;
      prev = row;
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // truecolour RGB
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) {
    crc = CRC_TABLE[(crc ^ out[i]) & 0xff] ^ (crc >>> 8);
  }
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
}
