import { buildBody } from './body';
import { drawFace, FACE_SIZE } from './face';
import type { SlothFrame } from './motion';
import { FLOATS_PER_PART, Parts } from './parts';
import type { Eye, Mouth } from './pose';
import { hex, TAU } from './vec';

/** What the canvas looks at, in sloth units (it stands about 3 tall), and canvas pixels per unit. */
export interface Camera {
  x: number;
  y: number;
  scale: number;
}

/** The hidden canvas every sloth is drawn on, before being copied to its own. Bigger ones are stretched. */
const MAX_WIDTH = 1100;
const MAX_HEIGHT = 960;
const CAMERA_DISTANCE = 12;
/** Each face texture is about 0.8 MB with its mipmaps, so only the recent ones stay. */
const MAX_FACES = 40;
const INK = hex('#071810');

const VERTEX = `#version 300 es
layout(location=0) in vec4 vertex; // xyz on the unit sphere, w picks the end point
layout(location=1) in mat3 shape;
layout(location=4) in vec4 start;  // xyz, radius
layout(location=5) in vec4 end;
layout(location=6) in vec3 lit;
layout(location=7) in vec3 shade;
layout(location=8) in vec2 style;  // outline width, finish
uniform vec4 camera;
uniform vec2 zoom;
uniform float hull;
out vec3 vNormal, vLocal, vLit, vShade;
flat out float vFinish;
void main() {
  vec3 normal = normalize(transpose(inverse(shape)) * vertex.xyz);
  vec3 offset = shape * vertex.xyz;
  vec3 at = vertex.w > .5 ? end.xyz + offset * end.w : start.xyz + offset * start.w;
  at += normal * style.x * hull;
  float depth = camera.z - at.z;
  gl_Position = vec4((at.xy - camera.xy) * zoom, 1.25 * depth - 9., depth);
  vNormal = normal; vLocal = vertex.xyz; vLit = lit; vShade = shade; vFinish = style.y;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal, vLocal, vLit, vShade;
flat in float vFinish;
uniform float hull;
uniform vec3 ink;
uniform sampler2D face;
out vec4 color;
void main() {
  if (hull > 0.) { color = vec4(ink, 1); return; }
  vec3 normal = normalize(vNormal);
  float light = smoothstep(-.06, -.01, dot(normal, normalize(vec3(-.42, .62, .5))));
  vec3 c = mix(vShade, vLit, light);
  if (vFinish == 1. && vLocal.z > 0.) {
    vec4 drawn = texture(face, vLocal.xy * .5 + .5);
    c = c * (1. - drawn.a) + drawn.rgb * mix(.84, 1., light);
  }
  if (vFinish == 2.) c = vLit;
  if (vFinish == 3.) c = mix(c, vec3(1., .99, .9), step(.93, dot(normal, normalize(vec3(-.35, .6, .75)))));
  color = vec4(c, 1);
}`;

/** Per-part attributes as [location, floats], in the order `Parts` packs them. */
const LAYOUT = [[1, 3], [2, 3], [3, 3], [4, 4], [5, 4], [6, 3], [7, 3], [8, 2]] as const;

/** A sphere with a doubled equator, so its halves can part to make a limb. */
function sphere() {
  const latitudes = [-1, -0.86, -0.68, -0.46, -0.22, 0, 0, 0.22, 0.46, 0.68, 0.86, 1];
  const around = 26;
  const vertices: number[] = [];
  const indices: number[] = [];
  latitudes.forEach((latitude, ring) => {
    const radius = Math.cos((latitude * Math.PI) / 2);
    const y = Math.sin((latitude * Math.PI) / 2);
    for (let i = 0; i <= around; i++) {
      const angle = (i / around) * TAU;
      vertices.push(Math.sin(angle) * radius, y, Math.cos(angle) * radius, ring > 5 ? 1 : 0);
      if (ring === latitudes.length - 1 || i === around) continue;
      const a = ring * (around + 1) + i;
      const b = a + around + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  });
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('The WebGL context is gone');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Sloth shaders: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

/** Everything that lives on the GPU, rebuilt when the browser drops the context. */
class Scene {
  private readonly uniforms: Record<'camera' | 'zoom' | 'hull', WebGLUniformLocation | null>;
  private readonly instances: WebGLBuffer | null;
  private readonly indexCount: number;
  private readonly faces = new Map<string, WebGLTexture>();
  private readonly pen: CanvasRenderingContext2D;

  constructor(private readonly gl: WebGL2RenderingContext, parts: Parts) {
    const pen = Object.assign(document.createElement('canvas'), { width: FACE_SIZE, height: FACE_SIZE }).getContext('2d');
    if (!pen) throw new Error('No 2D canvas for the face');
    this.pen = pen;

    const program = compile(gl);
    gl.useProgram(program);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    this.uniforms = { camera: uniform('camera'), zoom: uniform('zoom'), hull: uniform('hull') };
    gl.uniform3f(uniform('ink'), ...INK);

    const { vertices, indices } = sphere();
    this.indexCount = indices.length;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    this.instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, parts.data.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    for (const [location, floats] of LAYOUT) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, floats, gl.FLOAT, false, FLOATS_PER_PART * 4, offset * 4);
      gl.vertexAttribDivisor(location, 1);
      offset += floats;
    }
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.SCISSOR_TEST);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  draw(parts: Parts, camera: Camera, face: WebGLTexture, width: number, height: number): void {
    const { gl, uniforms } = this;
    gl.viewport(0, 0, width, height);
    gl.scissor(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bindTexture(gl.TEXTURE_2D, face);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, parts.data, 0, parts.count * FLOATS_PER_PART);
    gl.uniform4f(uniforms.camera, camera.x, camera.y, CAMERA_DISTANCE, 0);
    const zoom = 2 * camera.scale * CAMERA_DISTANCE;
    gl.uniform2f(uniforms.zoom, zoom / width, zoom / height);
    // The ink outline is the same body, slightly fatter and seen from the inside.
    for (const [hull, hidden] of [[1, gl.FRONT], [0, gl.BACK]] as const) {
      gl.uniform1f(uniforms.hull, hull);
      gl.cullFace(hidden);
      gl.drawElementsInstanced(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0, parts.count);
    }
  }

  face(eye: Eye, mouth: Mouth, trim: string): WebGLTexture {
    const key = `${eye} ${mouth} ${trim}`;
    const { gl, faces } = this;
    const known = faces.get(key);
    if (known) {
      faces.delete(key);
      faces.set(key, known);
      return known;
    }
    const [oldest] = faces;
    if (oldest && faces.size >= MAX_FACES) {
      gl.deleteTexture(oldest[1]);
      faces.delete(oldest[0]);
    }
    drawFace(this.pen, eye, mouth, trim);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.pen.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    faces.set(key, texture);
    return texture;
  }
}

/** Draws any number of sloths through one WebGL context, since phones allow only a few. */
class SlothRenderer {
  private readonly canvas = Object.assign(document.createElement('canvas'), { width: MAX_WIDTH, height: MAX_HEIGHT });
  private readonly parts = new Parts();
  private scene: Scene | null;

  constructor() {
    const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
    this.scene = gl && new Scene(gl, this.parts);
    if (!gl) return;
    this.canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.scene = null;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.scene = new Scene(gl, this.parts);
    });
  }

  draw(out: HTMLCanvasElement, frame: SlothFrame, camera: Camera): boolean {
    const pen = out.getContext('2d');
    if (!this.scene || !pen || this.scene.lost) return false;
    const fit = Math.min(1, MAX_WIDTH / out.width, MAX_HEIGHT / out.height);
    const width = Math.round(out.width * fit);
    const height = Math.round(out.height * fit);
    buildBody(this.parts, frame.values, frame.outfit, frame.springs);
    const face = this.scene.face(frame.eye, frame.mouth, frame.outfit.trimColor);
    this.scene.draw(this.parts, { ...camera, scale: camera.scale * fit }, face, width, height);
    pen.clearRect(0, 0, out.width, out.height);
    pen.drawImage(this.canvas, 0, MAX_HEIGHT - height, width, height, 0, 0, out.width, out.height);
    return true;
  }
}

let shared: SlothRenderer | null | undefined;

/**
 * Draws one frame. Returns false and leaves the canvas alone when it cannot,
 * which may pass: a phone can take the GPU away for a moment.
 */
export function drawSloth(out: HTMLCanvasElement, frame: SlothFrame, camera: Camera): boolean {
  if (shared === undefined) {
    try {
      shared = new SlothRenderer();
    } catch (error) {
      console.warn('The sloth cannot be drawn here', error);
      shared = null;
    }
  }
  return shared?.draw(out, frame, camera) ?? false;
}
