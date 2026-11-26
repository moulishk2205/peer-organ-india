/**
 * WebGL layer for the hand-over particles: soft round points plus additive motion streaks.
 * Thousands of per-particle colours are one draw call each, which 2D canvas paths cannot match.
 */
const VS = `
attribute vec2 a_pos;
attribute vec3 a_col;
attribute float a_size;
uniform vec2 u_res;
uniform float u_dpr;
varying vec3 v_col;
void main() {
  vec2 p = a_pos / u_res * 2.0 - 1.0;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
  gl_PointSize = max(1.0, a_size * u_dpr);
  v_col = a_col;
}`;
const FS_POINT = `
precision mediump float;
varying vec3 v_col;
uniform float u_alpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.28, d) * u_alpha;
  gl_FragColor = vec4(v_col * a, a);
}`;
const FS_LINE = `
precision mediump float;
varying vec3 v_col;
uniform float u_alpha;
void main() { gl_FragColor = vec4(v_col * u_alpha, u_alpha); }`;

type Prog = { p: WebGLProgram; pos: number; col: number; size: number; res: WebGLUniformLocation; dpr: WebGLUniformLocation; alpha: WebGLUniformLocation };

export class ParticlesGL {
  private gl: WebGLRenderingContext;
  private points: Prog;
  private lines: Prog;
  private buf: WebGLBuffer;
  private dirty = false;
  /** Interleaved x, y, r, g, b, size per particle (points), and per streak end (lines). */
  readonly pts: Float32Array;
  readonly seg: Float32Array;

  static create(canvas: HTMLCanvasElement, n: number): ParticlesGL | null {
    try {
      const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
      if (!gl) return null;
      return new ParticlesGL(gl, n);
    } catch {
      return null;
    }
  }

  private constructor(gl: WebGLRenderingContext, n: number) {
    this.gl = gl;
    this.points = this.program(FS_POINT);
    this.lines = this.program(FS_LINE);
    this.buf = gl.createBuffer()!;
    this.pts = new Float32Array(n * 6);
    this.seg = new Float32Array(n * 12);
  }

  private program(fs: string): Prog {
    const { gl } = this;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link');
    return {
      p,
      pos: gl.getAttribLocation(p, 'a_pos'),
      col: gl.getAttribLocation(p, 'a_col'),
      size: gl.getAttribLocation(p, 'a_size'),
      res: gl.getUniformLocation(p, 'u_res')!,
      dpr: gl.getUniformLocation(p, 'u_dpr')!,
      alpha: gl.getUniformLocation(p, 'u_alpha')!,
    };
  }

  /** Clears the layer (cheap no-op when nothing was drawn last frame). */
  clear() {
    if (!this.dirty) return;
    const { gl } = this;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.dirty = false;
  }

  private bind(pr: Prog, data: Float32Array, count: number, w: number, h: number, dpr: number, alpha: number) {
    const { gl } = this;
    gl.useProgram(pr.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * 6), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(pr.pos);
    gl.vertexAttribPointer(pr.pos, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(pr.col);
    gl.vertexAttribPointer(pr.col, 3, gl.FLOAT, false, 24, 8);
    if (pr.size >= 0) {
      gl.enableVertexAttribArray(pr.size);
      gl.vertexAttribPointer(pr.size, 1, gl.FLOAT, false, 24, 20);
    }
    gl.uniform2f(pr.res, w, h);
    gl.uniform1f(pr.dpr, dpr);
    gl.uniform1f(pr.alpha, alpha);
  }

  /** Draws `count` particles from `pts` and their streaks from `seg`. */
  draw(count: number, w: number, h: number, dpr: number, alpha: number) {
    if (count === 0 || alpha <= 0.002) return;
    const { gl } = this;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.enable(gl.BLEND);
    // streaks add light
    gl.blendFunc(gl.ONE, gl.ONE);
    this.bind(this.lines, this.seg, count * 2, w, h, dpr, alpha * 0.34);
    gl.drawArrays(gl.LINES, 0, count * 2);
    // points over them
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.bind(this.points, this.pts, count, w, h, dpr, alpha);
    gl.drawArrays(gl.POINTS, 0, count);
    this.dirty = true;
  }

  get lost() {
    return this.gl.isContextLost();
  }
}
