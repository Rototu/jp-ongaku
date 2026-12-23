import type { Eye, Mouth } from './pose';

const { PI } = Math;
const TAU = PI * 2;
export const FACE_SIZE = 384;

const CREAM = '#ffeccb';
const PATCH = '#9a6a47';
const INK = '#071810';
const BLUSH = '#ff9c8a';
const TONGUE = '#ff8b78';
const THROAT = '#5a1f1c';

type Pen = CanvasRenderingContext2D;

function oval(pen: Pen, x: number, y: number, rx: number, ry: number, tilt: number, fill: string): void {
  pen.beginPath();
  pen.ellipse(x, y, rx, ry, tilt, 0, TAU);
  pen.fillStyle = fill;
  pen.fill();
}

function stroke(pen: Pen, width: number, color = INK): void {
  pen.lineWidth = width;
  pen.strokeStyle = color;
  pen.stroke();
}

function star(pen: Pen, x: number, y: number, radius: number, fill: string): void {
  pen.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -PI / 2 + (i * PI) / 5;
    const r = i % 2 ? radius * 0.47 : radius;
    pen.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
  }
  pen.closePath();
  pen.fillStyle = fill;
  pen.fill();
}

type SingleEye = Exclude<Eye, 'shades' | 'wink' | 'winkL'>;
const eyePair = (eye: Exclude<Eye, 'shades'>): readonly [SingleEye, SingleEye] => {
  if (eye === 'wink') return ['star', 'happy'];
  if (eye === 'winkL') return ['happy', 'star'];
  return [eye, eye];
};

function drawEye(pen: Pen, eye: SingleEye, x: number, trim: string): void {
  const y = 0.12;
  switch (eye) {
    case 'sleep':
      pen.beginPath();
      pen.arc(x, y - 0.05, 0.13, 0.3, PI - 0.3);
      return stroke(pen, 0.055);
    case 'happy':
      pen.beginPath();
      pen.arc(x, y + 0.09, 0.14, PI + 0.2, -0.2);
      return stroke(pen, 0.06);
    case 'star':
      star(pen, x, y, 0.25, INK);
      star(pen, x, y + 0.004, 0.19, trim);
      return oval(pen, x - 0.05, y - 0.05, 0.03, 0.03, 0, '#fff');
    case 'open':
    case 'half':
      oval(pen, x, y, 0.165, 0.185, 0, INK);
      oval(pen, x - 0.055, y - 0.07, 0.062, 0.066, 0, '#fff');
      oval(pen, x + 0.06, y + 0.07, 0.032, 0.034, 0, '#fff');
      if (eye === 'open') return;
      pen.save();
      pen.beginPath();
      pen.rect(x - 0.25, y - 0.25, 0.5, 0.22);
      pen.clip();
      oval(pen, x, y, 0.19, 0.21, 0, PATCH);
      pen.restore();
      pen.beginPath();
      pen.moveTo(x - 0.175, y - 0.025);
      pen.lineTo(x + 0.175, y - 0.025);
      return stroke(pen, 0.05);
  }
}

function drawShades(pen: Pen, trim: string): void {
  for (const x of [-0.4, 0.4]) {
    star(pen, x, 0.1, 0.36, INK);
    star(pen, x, 0.104, 0.28, trim);
    pen.beginPath();
    pen.moveTo(x - 0.1, 0.12);
    pen.lineTo(x + 0.02, -0.01);
    stroke(pen, 0.045, '#fff');
  }
  pen.beginPath();
  pen.moveTo(-0.12, 0.06);
  pen.lineTo(0.12, 0.06);
  stroke(pen, 0.06);
}

function drawMouth(pen: Pen, mouth: Mouth): void {
  const y = 0.43;
  if (mouth === 0) {
    pen.beginPath();
    pen.moveTo(-0.15, y - 0.01);
    pen.quadraticCurveTo(-0.07, y + 0.1, 0, y + 0.01);
    pen.quadraticCurveTo(0.07, y + 0.1, 0.15, y - 0.01);
    return stroke(pen, 0.042);
  }
  const width = 0.15 + (mouth / 6) * 0.03;
  const drop = 0.1 + (mouth / 6) * 0.2;
  const lips = () => {
    pen.beginPath();
    pen.moveTo(-width, y - 0.02);
    pen.quadraticCurveTo(0, y + 0.03, width, y - 0.02);
    pen.bezierCurveTo(width * 0.95, y + drop, -width * 0.95, y + drop, -width, y - 0.02);
    pen.closePath();
  };
  lips();
  pen.fillStyle = THROAT;
  pen.fill();
  pen.save();
  pen.clip();
  oval(pen, 0, y + drop * 0.8, width * 0.66, drop * 0.38, 0, TONGUE);
  pen.restore();
  lips();
  stroke(pen, 0.036);
}

/** Draws the face flat, in a −1…1 square. The renderer wraps it on the head. */
export function drawFace(pen: Pen, eye: Eye, mouth: Mouth, trim: string): void {
  const half = FACE_SIZE / 2;
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, FACE_SIZE, FACE_SIZE);
  pen.setTransform(half, 0, 0, half, half, half);
  pen.lineCap = pen.lineJoin = 'round';

  oval(pen, -0.33, 0.1, 0.44, 0.47, 0.1, CREAM);
  oval(pen, 0.33, 0.1, 0.44, 0.47, -0.1, CREAM);
  oval(pen, 0, 0.36, 0.56, 0.42, 0, CREAM);
  for (const side of [-1, 1]) {
    oval(pen, side * 0.44, 0.15, 0.27, 0.2, side * 0.62, PATCH);
    oval(pen, side * 0.62, 0.47, 0.13, 0.075, 0, BLUSH);
  }
  if (eye === 'shades') {
    drawShades(pen, trim);
  } else {
    const [left, right] = eyePair(eye);
    drawEye(pen, left, -0.4, trim);
    drawEye(pen, right, 0.4, trim);
  }
  drawMouth(pen, mouth);
}
