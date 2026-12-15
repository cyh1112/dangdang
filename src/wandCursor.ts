export const WAND_STYLES = ['flower', 'feather', 'mouse'] as const;
export type WandStyle = typeof WAND_STYLES[number];

const outline = '#42283b';

// Both the menu previews and the cursor use this 48 px drawing. The toy is
// centered on the cursor hotspot, so swapping toys never changes aiming.
export function drawWand(canvas: HTMLCanvasElement, style: WandStyle): void {
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const stroke = (path: Path2D, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
  };
  const fill = (path: Path2D, color: string, border = 1.3) => {
    ctx.fillStyle = color;
    ctx.fill(path);
    if (border) stroke(path, outline, border);
  };
  const dot = (x: number, y: number, radius: number, color: string, border = 0) => {
    const circle = new Path2D();
    circle.arc(x, y, radius, 0, Math.PI * 2);
    fill(circle, color, border);
  };

  const stick = new Path2D('M42 42 Q32 29 19 18 Q18 13 12 10');
  stroke(stick, outline, 5);
  stroke(stick, '#ffdb92', 2.7);
  if (style === 'flower') {
    fill(new Path2D('M20 19 Q20 10 29 11 Q28 19 20 19Z'), '#86df9f');
    fill(new Path2D('M21 20 Q12 19 12 27 Q20 28 21 20Z'), '#62c593');
    const petals = new Path2D();
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      const x = 11 + Math.cos(angle) * 6;
      const y = 11 + Math.sin(angle) * 6;
      petals.moveTo(x + 4, y);
      petals.arc(x, y, 4, 0, Math.PI * 2);
    }
    stroke(petals, outline, 2.6);
    fill(petals, '#ff9fbc', 0);
    dot(11, 11, 4.3, '#ffda65', 1.2);
    dot(10, 9.5, 1.2, '#fff4bf');
  } else if (style === 'mouse') {
    const tail = new Path2D('M18 12 C30 16 31 3 25 4 Q21 5 24 8');
    stroke(tail, outline, 3.5);
    stroke(tail, '#ffacbc', 1.5);
    dot(6.5, 6, 4, '#ffaac0', 1.4);
    fill(new Path2D('M2 16 Q4 4 15 5 C24 6 25 18 16 20 Q8 21 2 16Z'), '#c4c6de');
    dot(14, 6.5, 5, '#d8d9ef', 1.4);
    dot(14, 6.5, 3, '#ff9fb6');
    dot(8, 12, 1.8, outline);
    dot(7.6, 11.4, 0.65, 'white');
    dot(3, 16, 1.9, '#ff849d', 1);
  } else {
    for (const [x, y, color] of [[5, 4, '#fd9eb7'], [15, 3, '#ffd575'], [3, 13, '#91e4df']] as const) {
      const plume = new Path2D();
      plume.moveTo(18, 18);
      plume.quadraticCurveTo(x - 3, y + 6, x, y);
      plume.quadraticCurveTo(x + 11, y - 2, 18, 18);
      fill(plume, color);
    }
  }
}
