/**
 * Post-process shader: subtle chromatic aberration, vignette and film grain.
 * Runs in linear space before OutputPass.
 */
export const CyberFXShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: null },
    uIntensity: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uIntensity;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec2 uv = vUv;
      vec2 dir = uv - 0.5;
      float r2 = dot(dir, dir);
      float aberration = (0.0007 + r2 * 0.0022) * uIntensity;
      vec3 color;
      color.r = texture2D(tDiffuse, uv + dir * aberration).r;
      color.g = texture2D(tDiffuse, uv).g;
      color.b = texture2D(tDiffuse, uv - dir * aberration).b;

      float vignette = mix(0.82, 1.0, smoothstep(0.55, 0.08, r2));
      color *= mix(1.0, vignette, uIntensity);

      float grain = hash(uv * uResolution + fract(uTime) * 137.0) - 0.5;
      color += grain * 0.012 * uIntensity;

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};
