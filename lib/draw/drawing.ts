// The drawings of Paint: a list of shapes, kept as text in a .bdraw file, so
// they can be changed later, and shared, copied and restored like other files.

export const PAPER = { width: 1600, height: 1000, color: '#ffffff' };

export type Shape =
  /** erase: a line in the color of the paper */
  | { kind: 'pen' | 'erase'; color: string; size: number; points: number[] } // x, y, x, y, …
  | { kind: 'line' | 'arrow'; color: string; size: number; points: number[] }
  | { kind: 'box' | 'oval'; color: string; size: number; points: number[]; fill: boolean }
  | { kind: 'text'; color: string; size: number; points: number[]; text: string };

const TYPE = 'browseros-drawing';
const KINDS = new Set(['pen', 'erase', 'line', 'arrow', 'box', 'oval', 'text']);
const MAX_SHAPES = 20_000;

export function serializeDrawing(shapes: Shape[]): string {
  return JSON.stringify({ type: TYPE, version: 1, shapes });
}

/** The shapes in a file, without the ones that make no sense; null when it is not a drawing. */
export function parseDrawing(text: string): Shape[] | null {
  if (!text.trim()) return [];
  let data: { type?: unknown; shapes?: unknown };
  try { data = JSON.parse(text); } catch { return null; }
  if (data?.type !== TYPE || !Array.isArray(data.shapes)) return null;
  return data.shapes.slice(0, MAX_SHAPES).filter((s): s is Shape =>
    !!s && KINDS.has(s.kind) && typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) &&
    Number.isFinite(s.size) && s.size > 0 && s.size <= 400 &&
    Array.isArray(s.points) && s.points.length >= 2 && s.points.length % 2 === 0 && s.points.every(Number.isFinite) &&
    (s.kind !== 'text' || typeof s.text === 'string') &&
    (['pen', 'erase', 'text'].includes(s.kind) || s.points.length === 4));
}

/** Leaves out the points of a line that make no visible difference (Ramer–Douglas–Peucker). */
export function simplify(points: number[], tolerance = 0.7): number[] {
  const count = points.length / 2;
  if (count <= 2) return points;
  const keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  const parts: Array<[number, number]> = [[0, count - 1]];
  for (let part = parts.pop(); part; part = parts.pop()) {
    const [from, to] = part;
    const [ax, ay, bx, by] = [points[from * 2], points[from * 2 + 1], points[to * 2], points[to * 2 + 1]];
    const length = Math.hypot(bx - ax, by - ay);
    let far = 0;
    let at = 0;
    for (let i = from + 1; i < to; i++) {
      const [x, y] = [points[i * 2], points[i * 2 + 1]];
      const away = length === 0 ? Math.hypot(x - ax, y - ay) : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length;
      if (away > far) { far = away; at = i; }
    }
    if (far > tolerance) { keep[at] = 1; parts.push([from, at], [at, to]); }
  }
  return points.filter((_, i) => keep[i >> 1]);
}

/** With Shift: a square, a circle, or a line in steps of 45 degrees. */
export function straighten(kind: Shape['kind'], [x1, y1, x2, y2]: number[]): number[] {
  const [dx, dy] = [x2 - x1, y2 - y1];
  if (kind === 'box' || kind === 'oval') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return [x1, y1, x1 + (Math.sign(dx) || 1) * side, y1 + (Math.sign(dy) || 1) * side];
  }
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const length = Math.hypot(dx, dy);
  return [x1, y1, Math.round(x1 + Math.cos(angle) * length), Math.round(y1 + Math.sin(angle) * length)];
}

export const FONT = 'system-ui, "Segoe UI", sans-serif';
/** The height of letters written with a line of this size. */
export const fontSize = (size: number) => 16 + size * 4;

type Context = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'stroke' | 'fill' | 'arc' | 'ellipse' | 'rect' | 'fillText'
  | 'strokeStyle' | 'fillStyle' | 'lineWidth' | 'lineCap' | 'lineJoin' | 'font' | 'textBaseline'>;

export function drawShape(ctx: Context, shape: Shape): void {
  const p = shape.points;
  ctx.strokeStyle = ctx.fillStyle = shape.kind === 'erase' ? PAPER.color : shape.color;
  ctx.lineWidth = shape.size;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (shape.kind) {
    case 'pen':
    case 'erase':
      if (p.length === 2 || (p.length === 4 && p[0] === p[2] && p[1] === p[3])) { // a dot
        ctx.arc(p[0], p[1], shape.size / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      // Curves through the middle of every two points look smooth
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length - 2; i += 2) ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      ctx.lineTo(p[p.length - 2], p[p.length - 1]);
      break;
    case 'arrow': {
      const angle = Math.atan2(p[3] - p[1], p[2] - p[0]);
      const head = Math.min(12 + shape.size * 2.5, Math.hypot(p[2] - p[0], p[3] - p[1]));
      for (const side of [-0.5, 0.5]) {
        ctx.moveTo(p[2], p[3]);
        ctx.lineTo(p[2] - Math.cos(angle + side) * head, p[3] - Math.sin(angle + side) * head);
      }
    } // and the line
    // eslint-disable-next-line no-fallthrough
    case 'line':
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[2], p[3]);
      break;
    case 'box':
      ctx.rect(Math.min(p[0], p[2]), Math.min(p[1], p[3]), Math.abs(p[2] - p[0]), Math.abs(p[3] - p[1]));
      break;
    case 'oval':
      ctx.ellipse((p[0] + p[2]) / 2, (p[1] + p[3]) / 2, Math.abs(p[2] - p[0]) / 2, Math.abs(p[3] - p[1]) / 2, 0, 0, Math.PI * 2);
      break;
    case 'text':
      ctx.font = `${fontSize(shape.size)}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(shape.text, p[0], p[1]);
      return;
  }
  if ('fill' in shape && shape.fill) ctx.fill();
  ctx.stroke();
}
