import * as THREE from 'three';
import { GRADE } from '../config/graphics';
import type { Grade } from './grade';

export type RetroMode = 'off' | 'dither' | 'crt';

/**
 * The final pass. The frame is rendered into an off-screen target (at the low
 * internal resolution), then copied to the screen through a shader that grades
 * its colours for the map (grade.ts) and adds the early-2000s look:
 *   - reduces colour depth with an ordered (Bayer) dither, like 15-bit consoles
 *   - darkens the corners a little
 *   - in 'crt' mode, adds scanlines
 * With mode 'off' only the colour grade is left: the frame is drawn straight to
 * the screen, then copied and drawn again in its graded colours.
 */
export class RetroPass {
  mode: RetroMode = 'dither';
  private target: THREE.WebGLRenderTarget;
  /** Mode 'off': a copy of the screen. */
  private copy = new THREE.FramebufferTexture(4, 4);
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tFrame: { value: null as THREE.Texture | null },
      res: { value: new THREE.Vector2(4, 4) },
      levels: { value: 28 }, // colour steps per channel
      scan: { value: 0 },
      retro: { value: 1 }, // 0: the grade alone
      shadowTint: { value: new THREE.Vector3(1, 1, 1) },
      lightTint: { value: new THREE.Vector3(1, 1, 1) },
      pivot: { value: 0.4 },
      contrast: { value: GRADE.contrast },
      saturation: { value: GRADE.saturation },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tFrame;
      uniform vec2 res;
      uniform float levels;
      uniform float scan;
      uniform float retro;
      uniform vec3 shadowTint;
      uniform vec3 lightTint;
      uniform float pivot;
      uniform float contrast;
      uniform float saturation;
      varying vec2 vUv;

      float bayer(vec2 p) {
        int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0));
        float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
        return m[x + y * 4] / 16.0;
      }

      void main() {
        vec3 c = texture2D(tFrame, vUv).rgb;
        if (retro > 0.5) c = pow(max(c, 0.0), vec3(1.0 / 2.2)); // the target holds linear light; go to display space first
        c = pivot * pow(c / pivot, vec3(contrast));
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = max(mix(vec3(l), c, saturation), 0.0) * mix(shadowTint, lightTint, smoothstep(0.0, 1.0, l));
        if (retro < 0.5) { gl_FragColor = vec4(c, 1.0); return; }
        vec2 px = floor(vUv * res);
        c = floor(c * levels + bayer(px)) / levels; // ordered dither + posterise
        vec2 q = vUv - 0.5;
        c *= 1.0 - dot(q, q) * 0.5; // vignette
        c *= 1.0 - scan * 0.22 * mod(px.y, 2.0); // scanlines
        gl_FragColor = vec4(c, 1.0);
      }`,
  });

  constructor(private renderer: THREE.WebGLRenderer) {
    // The target holds linear light: 8 bits of that show bands in dark tones, so use 16 where they can be drawn to.
    const deep = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: deep ? THREE.HalfFloatType : THREE.UnsignedByteType,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.copy.minFilter = this.copy.magFilter = THREE.NearestFilter;
  }

  setSize(w: number, h: number): void {
    this.target.setSize(w, h);
    this.copy.dispose(); // (a texture's size is fixed once it is made: this one is made again)
    this.copy.image.width = w;
    this.copy.image.height = h;
    this.material.uniforms.res.value.set(w, h);
  }

  setGrade(g: Grade): void {
    const u = this.material.uniforms;
    u.shadowTint.value.copy(g.shadow);
    u.lightTint.value.copy(g.light);
    u.pivot.value = g.pivot;
  }

  /** Call before drawing the frame. */
  begin(): void {
    this.renderer.setRenderTarget(this.mode === 'off' ? null : this.target);
  }

  /** Call after drawing the frame. */
  end(): void {
    const off = this.mode === 'off';
    if (off) this.renderer.copyFramebufferToTexture(this.copy);
    this.material.uniforms.retro.value = off ? 0 : 1;
    this.material.uniforms.tFrame.value = off ? this.copy : this.target.texture;
    this.material.uniforms.scan.value = this.mode === 'crt' ? 1 : 0;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  }
}
