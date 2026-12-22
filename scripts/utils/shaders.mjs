/** @type {number} Drops the boss bar's liquid can draw at once. */
export const LIQUID_DROPS = 10;

/** @type {string} Shader function tinting a gray shade with `uColor`. */
export const TINT = `
vec3 tint(float shade) {
  vec3 color = mix(uColor * 0.12, uColor, smoothstep(0.0, 0.55, shade));
  return mix(color, mix(uColor, vec3(1.0), 0.85), clamp((shade - 0.55) / 0.45, 0.0, 1.0));
}
`;

/** @type {string} Passes the position in the bar on in pixels, y pointing up. */
export const LIQUID_VERTEX = `
attribute vec2 aVertexPosition;
uniform mat3 translationMatrix;
uniform mat3 projectionMatrix;
uniform vec2 uSize;
varying vec2 vPoint;
void main() {
  vPoint = vec2(aVertexPosition.x, 1.0 - aVertexPosition.y) * uSize;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

/** @type {string} Liquid fill of the boss bar. */
export const LIQUID_FRAGMENT = `
precision highp float;
varying vec2 vPoint;
uniform vec2 uSize;
uniform vec3 uColor;
uniform float uTime;
uniform float uFlow;
uniform float uFront;
uniform float uTrail;
uniform float uReach;
uniform float uTilt;
uniform float uEnergy;
uniform float uFlash;
uniform float uFade;
uniform vec3 uDrops[${LIQUID_DROPS}];

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float lean(float v) {
  float ripple = sin(v * 5.0 - uTime * 9.0) * 0.14 + sin(v * 9.0 + uTime * 13.0) * 0.07;
  return uSize.y * ((uTilt - 0.4) * (v - 0.5) * 1.5 + ripple * uEnergy + 0.22 * pow(abs(v * 2.0 - 1.0), 3.0));
}

float merge(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

${TINT}
void main() {
  float v = vPoint.y / uSize.y;
  float edge = lean(v);
  float away = vPoint.x - uFront - edge;
  for (int i = 0; i < ${LIQUID_DROPS}; i++) {
    vec3 drop = uDrops[i];
    if (drop.z > 0.0) away = merge(away, length(vPoint - drop.xy) - drop.z, 4.0);
  }
  float liquid = smoothstep(0.6, -0.6, away);

  vec2 q = vec2((vPoint.x - uFlow) / uSize.y, v);
  float warp = noise(q * vec2(0.8, 1.6) + vec2(0.0, uTime * 0.35));
  float swirl = noise(vec2(q.x * 0.55 + warp * 1.3, v * 2.4 + warp * 1.6 - uTime * 0.2));
  float vein = pow(1.0 - abs(noise(vec2(q.x * 0.9 - warp, v * 2.0 + warp * 2.0 + uTime * 0.25)) * 2.0 - 1.0), 5.0);
  float shade = mix(0.12, 0.6, smoothstep(0.15, 0.85, swirl));
  shade = mix(shade, 0.72, vein * (0.25 + 0.35 * uEnergy));
  shade *= 0.62 + 0.55 * sin(clamp(v * 1.15, 0.0, 1.0) * 3.14159 * 0.62);
  float near = exp(min(away, 0.0) / (uSize.y * 0.8));
  shade = mix(shade, 0.75, near * (0.3 + 0.5 * uFlash));
  shade = mix(shade, 1.0, exp(-abs(away + 1.0) / 1.1) * 0.75);
  shade += 0.12 * smoothstep(0.66, 0.76, v) * smoothstep(0.9, 0.8, v);

  float lost = smoothstep(0.6, -0.6, vPoint.x - uTrail - edge * 0.5) * (1.0 - liquid);
  float pale = mix((0.4 + 0.3 * swirl + 0.2 * vein) * (0.7 + 0.4 * v), 1.0, uFlash * 0.85);
  float reach = 0.26 * smoothstep(uReach, uReach - uSize.y * 1.5, vPoint.x) * (1.0 - liquid);

  vec4 color = vec4(uColor, 1.0) * reach;
  color = mix(color, vec4(tint(pale), 1.0), lost * uFade);
  gl_FragColor = mix(color, vec4(tint(shade), 1.0), liquid);
}`;

/** @type {string} Melts soft dots together into one shaded liquid, drawn in gray and then tinted. */
export const BLOOD_FRAGMENT = `
precision highp float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform vec4 inputSize;
uniform vec3 uColor;
${TINT}
float field(vec2 offset) { return texture2D(uSampler, vTextureCoord + offset * inputSize.zw).a; }

void main() {
  float here = field(vec2(0.0));
  float cover = smoothstep(0.15, 0.185, here);
  if (cover <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 slope = vec2(field(vec2(2.0, 0.0)) - field(vec2(-2.0, 0.0)), field(vec2(0.0, 2.0)) - field(vec2(0.0, -2.0)));
  vec3 normal = normalize(vec3(-slope * 11.0, 1.0));
  vec3 light = normalize(vec3(-0.45, -0.75, 0.6));
  float shade = 0.06 + 0.5 * max(dot(normal, light), 0.0) + 0.1 * smoothstep(0.2, 0.9, here);
  shade += 0.7 * pow(max(dot(reflect(-light, normal), vec3(0.0, 0.0, 1.0)), 0.0), 26.0);
  gl_FragColor = vec4(tint(shade), 1.0) * cover;
}`;

/** @type {string} Turn marker effect. Embers: hot spots flare orange around the ring while the rest smoulders. */
export const MARKER_EMBER = `
    float angle = atan(centered.y, centered.x);
    float heat = 0.5 + 0.5 * sin(angle * 3.0 + time * 1.7) * sin(angle * 7.0 - time * 2.9);
    float flicker = 0.9 + 0.1 * sin(time * 13.0 + angle * 5.0);
    float bright = max(color.r, max(color.g, color.b));
    color.rgb = mix(color.rgb * (0.45 + 0.75 * heat), vec3(1.0, 0.68, 0.22) * bright, smoothstep(0.55, 0.95, heat)) * flicker;`;

/** @type {string} Turn marker effect: waves travel around the ring. */
export const MARKER_RIPPLE = `
    float angle = atan(centered.y, centered.x);
    vec2 direction = dist > 0.0001 ? centered / dist : vec2(0.0);
    uv += direction * (sin(angle * 8.0 - time * 3.0) * 0.009 + sin(angle * 5.0 + time * 2.1) * 0.006);`;

/** @type {string} Turn marker effect. Polished metal: a highlight sweeps around the ring. */
export const MARKER_SHIMMER = `
    float sweep = smoothstep(0.82, 1.0, cos(atan(centered.y, centered.x) - time * 2.0));
    color.rgb += sweep * 0.6 * color.a;`;

/** @type {string} Turn marker effect. Arcane: colours cycle through the spectrum. */
export const MARKER_PRISM = `
    float hue = time * 0.8;
    const mat3 toYIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
    const mat3 toRGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
    vec3 yiq = toYIQ * color.rgb;
    yiq.yz = mat2(cos(hue), sin(hue), -sin(hue), cos(hue)) * yiq.yz;
    color.rgb = toRGB * yiq;`;

/**
 * A turn marker's fragment shader running one effect snippet.
 * @param {string} effect GLSL snippet changing the tinted colour.
 * @param {string} distort GLSL snippet moving the point the art is read from.
 * @returns {string} Fragment shader.
 */
export function markerFragment(effect, distort) {
  return `
  precision ${PIXI.Program.defaultFragmentPrecision} float;
  uniform sampler2D sampler;
  uniform vec4 tintAlpha;
  uniform float time;
  uniform vec3 tint;
  uniform bool tinted;
  uniform bool white;
  varying vec2 vUvs;

  void main() {
    vec2 centered = vUvs - 0.5;
    float dist = length(centered);
    vec2 uv = vUvs;
    ${distort}
    vec4 color = texture2D(sampler, uv);
    if ( tinted ) {
      float high = max(color.r, max(color.g, color.b));
      float low = min(color.r, min(color.g, color.b));
      float core = white || high < 0.001 ? 0.0 : pow(low / high, 2.0) * 0.85;
      color.rgb = high * mix(tint, vec3(1.0), core);
    }
    ${effect}
    color.rgb = clamp(color.rgb, 0.0, color.a);
    gl_FragColor = color * tintAlpha;
  }`;
}
