import * as THREE from "three";
import { skyReflection, skyUniforms } from "./sky";

// 1 unit is 1 unit of the boat model when fully zoomed in, about 2.5 per boat length
export const SEA_UNIT = 0.002;
const PATCH_RADIUS = 22;
const SWELL_WAVES = 6;
const WAVE_COUNT = 17;

interface Wave {
    x: number;
    z: number;
    frequency: number;
    amplitude: number;
    speed: number;
    phase: number;
}

const waves: Wave[] = Array.from({ length: WAVE_COUNT }, (_, i) => {
    const angle = 0.7 + Math.sin(i * 12.9898) * 1.25;
    const frequency = 0.95 * 1.27 ** i;
    return {
        x: Math.cos(angle),
        z: Math.sin(angle),
        frequency,
        amplitude: 0.115 * 0.76 ** i,
        speed: 1.15 * Math.sqrt(frequency),
        phase: i * 2.399,
    };
});

const glsl = (n: number) => n.toFixed(5);

const waveGlsl = (list: Wave[], filtered: boolean) =>
    list
        .map(({ x, z, frequency, amplitude, speed, phase }) => `
    a = ${glsl(frequency)} * dot(q, vec2(${glsl(x)}, ${glsl(z)})) + ${glsl(speed)} * seconds + ${glsl(phase)};
    e = ${glsl(amplitude)} * exp(sin(a) - 1.0)${filtered ? ` * (1.0 - smoothstep(0.5, 2.5, ${glsl(frequency)} * pixel))` : ""};
    sea += vec3(e * cos(a) * ${glsl(frequency)} * vec2(${glsl(x)}, ${glsl(z)}), e);`)
        .join("");

const MEAN_HEIGHT = 0.466;
const swellMean = waves.slice(0, SWELL_WAVES).reduce((sum, wave) => sum + wave.amplitude * MEAN_HEIGHT, 0);

/** Same swell as the shader, so the boat rides the waves that are drawn under it. */
export function swellHeight(x: number, z: number, seconds: number): number {
    return waves.slice(0, SWELL_WAVES).reduce((sum, wave) => {
        const angle = wave.frequency * (x * wave.x + z * wave.z) + wave.speed * seconds + wave.phase;
        return sum + wave.amplitude * Math.exp(Math.sin(angle) - 1);
    }, -swellMean);
}

export const seaUniforms = {
    ...skyUniforms,
    seconds: { value: 0 },
    closeUp: { value: 0 },
    hasBoat: { value: 0 },
    seaFromPlanet: { value: new THREE.Matrix4() },
    seaCamera: { value: new THREE.Vector3() },
    seaSun: { value: new THREE.Vector3(0, 1, 0) },
    hullColor: { value: new THREE.Color() },
};

// expects the noise functions from gpu.ts
export const seaShading = `
  uniform float seconds;
  uniform float closeUp;
  uniform float hasBoat;
  uniform vec3 seaCamera;
  uniform vec3 seaSun;
  uniform vec3 hullColor;
  varying vec3 vSea;
  ${skyReflection}
  const vec3 SUN = vec3(1.0, 0.86, 0.66);

  // xy: slope, z: height
  vec3 seaSurface(vec2 q, float pixel) {
    vec3 sea = vec3(0.0);
    float a, e;
    ${waveGlsl(waves, true)}
    return sea;
  }

  // distance to the hull where it meets the water
  float hullDistance(vec2 q) {
    if (q.x > -0.1) return (length(vec2((q.x + 0.1) / 0.98, q.y / 0.5)) - 1.0) * 0.5;
    vec2 d = abs(q - vec2(-0.55, 0.0)) - vec2(0.45, 0.35);
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - 0.15;
  }

  float boxHit(vec3 origin, vec3 direction, vec3 center, vec3 size) {
    vec3 inverse = 1.0 / (direction + vec3(1e-5));
    vec3 middle = -inverse * (origin - center);
    vec3 extent = abs(inverse) * size;
    float near = max(max(middle.x - extent.x, middle.y - extent.y), middle.z - extent.z);
    float far = min(min(middle.x + extent.x, middle.y + extent.y), middle.z + extent.z);
    return near < far && far > 0.0 ? near : -1.0;
  }

  vec3 reflectedScene(vec3 origin, vec3 direction) {
    vec3 color = sky(direction);
    if (hasBoat < 0.5 || dot(origin.xz, origin.xz) > 60.0) return color;

    vec3 boat = vec3(0.0);
    float hits = 0.0;
    for (int i = 0; i < 6; i++) {
      float turn = float(i) * 2.4;
      vec3 ray = direction + 0.035 * float(i) * vec3(cos(turn), sin(turn) * 0.8, sin(turn));
      if (boxHit(origin, ray, vec3(-0.05, 0.1, 0.0), vec3(1.05, 0.3, 0.48)) > 0.0) {
        boat += hullColor * 0.4;
        hits++;
      } else if (boxHit(origin, ray, vec3(0.1, 0.85, 0.0), vec3(0.42, 0.5, 0.34)) > 0.0) {
        boat += vec3(0.40, 0.38, 0.34);
        hits++;
      }
    }
    return mix(color, boat / max(hits, 1.0), hits / 6.0);
  }

  float boatShadow(vec3 point) {
    if (hasBoat < 0.5) return 1.0;
    float shade = 0.0;
    for (int i = 0; i < 4; i++) {
      float height = 0.1 + float(i) * 0.42;
      vec2 q = point.xz + seaSun.xz / max(seaSun.y, 0.2) * height;
      float d = i < 2 ? hullDistance(q) : max(abs(q.x - 0.1) - 0.42, abs(q.y) - 0.35);
      shade = max(shade, 1.0 - smoothstep(-0.12, 0.1 + height * 0.1, d));
    }
    return 1.0 - 0.75 * shade;
  }

  vec3 closeSea(vec3 point) {
    vec2 q = point.xz;
    float pixel = length(fwidth(q)) * 0.7;
    vec3 surface = seaSurface(q, pixel);
    float crest = surface.z / ${glsl(waves.reduce((sum, wave) => sum + wave.amplitude, 0))};

    vec3 view = seaCamera - point;
    float range = length(view);
    view /= range;
    vec3 normal = normalize(vec3(-surface.x, 1.0, -surface.y));
    float facing = max(dot(normal, view), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0) / (1.0 + pixel * 2.0);
    float shadow = boatShadow(point);

    vec3 bounce = reflect(-view, normal);
    bounce.y = abs(bounce.y);

    float backlit = pow(max(dot(-view.xz, seaSun.xz), 0.0), 2.0);
    vec3 body = mix(vec3(0.003, 0.028, 0.055), vec3(0.008, 0.105, 0.125), smoothstep(0.2, 0.85, crest));
    body += vec3(0.0, 0.10, 0.085) * smoothstep(0.45, 0.95, crest) * (0.35 + backlit);
    body *= mix(0.45, 1.0, shadow);

    vec3 color = mix(body, reflectedScene(point, normalize(bounce)), fresnel);

    float glint = max(dot(normalize(bounce), seaSun), 0.0);
    color += SUN * (pow(glint, 420.0) * 9.0 + pow(glint, 40.0) * 0.22) * shadow;

    float bubbles = noise(q * 9.0 + seconds * 0.25) * 0.6 + noise(q * 23.0 - seconds * 0.4) * 0.4;
    float foam = smoothstep(0.74, 0.95, crest + (bubbles - 0.5) * 0.3) * smoothstep(0.35, 0.7, bubbles) * 0.55;
    if (hasBoat > 0.5) {
      float edge = hullDistance(q) + (noise(q * 5.0 + seconds * 0.5) - 0.5) * 0.14;
      foam = max(foam, (1.0 - smoothstep(0.0, 0.16, edge)) * smoothstep(0.25, 0.6, bubbles) * 0.8);
    }
    color = mix(color, vec3(0.78, 0.85, 0.87) * mix(0.4, 1.0, shadow), foam);

    color = mix(color, sky(normalize(vec3(-view.x, 0.015, -view.z))), 0.7 * smoothstep(8.0, 46.0, range));
    return pow(1.0 - exp(-color * 1.35), vec3(1.0 / 2.2));
  }
`;

export const patchHidesPlanet = `length(vSea.xz) < ${glsl(PATCH_RADIUS - 2)} && closeUp > 0.99`;

export function buildSeaPatch(noise: string, isMobile: boolean): THREE.Mesh {
    const rings = isMobile ? 90 : 160;
    const segments = isMobile ? 128 : 224;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let ring = 0; ring <= rings; ring++) {
        const radius = PATCH_RADIUS * (ring / rings) ** 1.6;
        for (let segment = 0; segment <= segments; segment++) {
            const angle = (segment / segments) * Math.PI * 2;
            positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
            if (ring === rings || segment === segments) continue;
            const a = ring * (segments + 1) + segment;
            const b = a + segments + 1;
            indices.push(a, a + 1, b, a + 1, b + 1, b);
        }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);

    const material = new THREE.ShaderMaterial({
        uniforms: seaUniforms,
        vertexShader: `
      uniform float seconds;
      uniform float closeUp;
      varying vec3 vSea;

      void main() {
        vec2 q = position.xz;
        vec3 sea = vec3(0.0);
        float a, e;
        ${waveGlsl(waves.slice(0, SWELL_WAVES), false)}
        float radius = length(q);
        float fade = 1.0 - smoothstep(${glsl(PATCH_RADIUS * 0.5)}, ${glsl(PATCH_RADIUS * 0.9)}, radius);
        float curve = radius * radius * ${glsl(SEA_UNIT / 2)};
        vSea = vec3(q.x, (sea.z - ${glsl(swellMean)}) * fade * closeUp - curve, q.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(vSea, 1.0);
      }
    `,
        fragmentShader: `
      ${noise}
      ${seaShading}

      void main() {
        if (hasBoat > 0.5 && hullDistance(vSea.xz) < -0.1) discard;
        gl_FragColor = vec4(closeSea(vSea), 1.0);
      }
    `,
    });

    const patch = new THREE.Mesh(geometry, material);
    patch.scale.setScalar(SEA_UNIT);
    patch.frustumCulled = false;
    patch.visible = false;
    patch.raycast = () => {};
    return patch;
}
