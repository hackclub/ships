import * as THREE from "three";
import { isMobile } from "./device";
import { skyReflection, skyUniforms } from "./sky";

// 1 unit is 1 unit of the boat model when fully zoomed in, about 2.5 per boat length
export const SEA_UNIT = 0.002;
export const PATCH_RADIUS = 22;
export const HULLS = isMobile ? 6 : 12;
const REFLECTED_RAYS = isMobile ? 3 : 6;
const SWELL_WAVES = 6;
const WAVE_COUNT = isMobile ? 13 : 17;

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

// shorter waves come later, so once one is finer than a pixel the rest can be skipped
const waveGlsl = (list: Wave[], filtered: boolean) =>
    list
        .map(({ x, z, frequency, amplitude, speed, phase }) => `${filtered ? `\n    if (${glsl(frequency)} * pixel < 2.5) {` : ""}
    a = ${glsl(frequency)} * dot(q, vec2(${glsl(x)}, ${glsl(z)})) + ${glsl(speed)} * seconds + ${glsl(phase)};
    e = ${glsl(amplitude)} * exp(sin(a) - 1.0)${filtered ? ` * (1.0 - smoothstep(0.5, 2.5, ${glsl(frequency)} * pixel))` : ""};
    sea += vec3(e * cos(a) * ${glsl(frequency)} * vec2(${glsl(x)}, ${glsl(z)}), e);`)
        .join("") + (filtered ? "}".repeat(list.length) : "");

const MEAN_HEIGHT = 0.466;
const swellMean = waves.slice(0, SWELL_WAVES).reduce((sum, wave) => sum + wave.amplitude * MEAN_HEIGHT, 0);

const FADE = [PATCH_RADIUS * 0.5, PATCH_RADIUS * 0.9];
export const swellFade = (radius: number) => 1 - THREE.MathUtils.smoothstep(radius, FADE[0], FADE[1]);

/** Same swell as the shader, so boats ride the waves that are drawn under them. */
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
    hullCount: { value: 0 },
    hulls: { value: Array.from({ length: HULLS }, () => new THREE.Vector4()) },
    hullColors: { value: Array.from({ length: HULLS }, () => new THREE.Color()) },
    seaDrift: { value: new THREE.Vector2() },
    seaFromWorld: { value: new THREE.Matrix4() },
    seaFromPlanet: { value: new THREE.Matrix4() },
    seaCamera: { value: new THREE.Vector3() },
    seaSun: { value: new THREE.Vector3(0, 1, 0) },
};

// expects the noise functions from gpu.ts
export const seaShading = `
  uniform float seconds;
  uniform float closeUp;
  uniform int hullCount;
  uniform vec4 hulls[${HULLS}];
  uniform vec3 hullColors[${HULLS}];
  uniform vec2 seaDrift;
  uniform vec3 seaCamera;
  uniform vec3 seaSun;
  varying vec3 vSea;
  ${skyReflection}
  const vec3 MOON = vec3(0.70, 0.83, 1.0);

  vec3 dimmed() { return mix(vec3(1.0), vec3(0.17, 0.21, 0.30), night); }

  // xy: slope, z: height
  vec3 seaSurface(vec2 q, float pixel) {
    vec3 sea = vec3(0.0);
    float a, e;
    ${waveGlsl(waves, true)}
    return sea;
  }

  int nearestHull(vec2 q) {
    int nearest = 0;
    float closest = 1e9;
    for (int i = 0; i < hullCount; i++) {
      vec2 d = q - hulls[i].xy;
      if (dot(d, d) < closest) {
        closest = dot(d, d);
        nearest = i;
      }
    }
    return nearest;
  }

  // sea axes to a boat's own, where x points to the bow
  vec2 alongHull(vec2 d, vec4 hull) {
    return vec2(dot(d, hull.zw), hull.z * d.y - hull.w * d.x);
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

  vec3 reflectedScene(vec3 origin, vec3 direction, vec4 hull, vec3 hullColor) {
    vec3 color = sky(direction);
    if (hullCount == 0 || dot(origin.xz, origin.xz) > 60.0) return color;
    direction.xz = alongHull(direction.xz, hull);

    vec3 boat = vec3(0.0);
    float hits = 0.0;
    for (int i = 0; i < ${REFLECTED_RAYS}; i++) {
      float turn = float(i) * 2.4;
      vec3 ray = direction + ${glsl(0.21 / REFLECTED_RAYS)} * float(i) * vec3(cos(turn), sin(turn) * 0.8, sin(turn));
      if (boxHit(origin, ray, vec3(-0.05, 0.1, 0.0), vec3(1.05, 0.3, 0.48)) > 0.0) {
        boat += hullColor * 0.4;
        hits++;
      } else if (boxHit(origin, ray, vec3(0.1, 0.85, 0.0), vec3(0.42, 0.5, 0.34)) > 0.0) {
        boat += vec3(0.40, 0.38, 0.34) + vec3(3.2, 1.35, 0.35) * night;
        hits++;
      }
    }
    return mix(color, boat / max(hits, 1.0) * dimmed(), hits / ${glsl(REFLECTED_RAYS)});
  }

  float boatShadow(vec2 point, vec4 hull) {
    if (hullCount == 0) return 1.0;
    vec2 sunward = alongHull(seaSun.xz, hull) / max(seaSun.y, 0.2);
    float shade = 0.0;
    for (int i = 0; i < 4; i++) {
      float height = 0.1 + float(i) * 0.42;
      vec2 q = point + sunward * height;
      float d = i < 2 ? hullDistance(q) : max(abs(q.x - 0.1) - 0.42, abs(q.y) - 0.35);
      shade = max(shade, 1.0 - smoothstep(-0.12, 0.1 + height * 0.1, d));
    }
    return 1.0 - 0.75 * shade;
  }

  // lines of surf that roll in and break up, by depth in boat units
  float surf(vec2 water, float depth, float pixel) {
    float ragged = noise(water * 0.35) * 0.55 + noise(water * 1.4 + 9.0) * 0.3;
    float lines = fract(depth * 0.2 + ragged * 0.9 + seconds * 0.11);
    float crest = smoothstep(0.55, 0.93, lines) * (1.0 - smoothstep(0.93, 1.0, lines));
    float lace = mix(smoothstep(0.28, 0.7, noise(water * 4.0 + seconds * 0.2) * 0.6 + noise(water * 11.0) * 0.4), 0.5, smoothstep(0.1, 0.5, pixel));
    float rolling = crest * lace * (1.0 - smoothstep(4.0, 11.0, depth + ragged * 2.0));
    float edge = (1.0 - smoothstep(0.2, 1.7, depth + (ragged - 0.4) * 1.6 + sin(seconds * 0.7 + ragged * 9.0) * 0.12)) * mix(lace, 1.0, 0.45);
    return max(rolling, edge) * smoothstep(-0.6, 0.0, depth);
  }

  vec3 closeSea(vec3 point, float depth) {
    vec2 q = point.xz;
    float pixel = length(fwidth(q)) * 0.7;
    vec2 water = q + seaDrift;
    vec3 surface = seaSurface(water, pixel);
    int nearest = nearestHull(q);
    vec4 hull = hulls[nearest];
    vec3 fromHull = vec3(alongHull(q - hull.xy, hull), point.y + dot(hull.xy, hull.xy) * ${glsl(SEA_UNIT / 2)}).xzy;
    float crest = surface.z / ${glsl(waves.reduce((sum, wave) => sum + wave.amplitude, 0))};

    vec3 view = seaCamera - point;
    float range = length(view);
    view /= range;
    vec3 normal = normalize(vec3(-surface.x, 1.0, -surface.y));
    float facing = max(dot(normal, view), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0) / (1.0 + pixel * 2.0);
    float shadow = boatShadow(fromHull.xz, hull);

    vec3 bounce = reflect(-view, normal);
    bounce.y = abs(bounce.y);

    float backlit = pow(max(dot(-view.xz, seaSun.xz), 0.0), 2.0);
    vec3 body = mix(vec3(0.003, 0.028, 0.055), vec3(0.008, 0.105, 0.125), smoothstep(0.2, 0.85, crest));
    body += vec3(0.0, 0.10, 0.085) * smoothstep(0.45, 0.95, crest) * (0.35 + backlit);
    vec3 seabed = vec3(0.36, 0.33, 0.22) * (0.75 + 0.5 * noise(water * 0.8));
    float clear = exp(-max(depth, 0.0) * 0.17);
    body = mix(body, mix(vec3(0.02, 0.26, 0.27), seabed, clear * clear * clear), clear * 0.9);
    body *= mix(0.45, 1.0, shadow) * dimmed();

    vec3 color = mix(body, reflectedScene(fromHull, normalize(bounce), hull, hullColors[nearest]), fresnel);

    float glint = max(dot(normalize(bounce), seaSun), 0.0);
    color += MOON * (pow(glint, 420.0) * 1.5 + pow(glint, 40.0) * 0.07) * shadow;

    float bubbles = noise(water * 9.0 + seconds * 0.25) * 0.6 + noise(water * 23.0 - seconds * 0.4) * 0.4;
    float foam = smoothstep(0.74, 0.95, crest + (bubbles - 0.5) * 0.3) * smoothstep(0.35, 0.7, bubbles) * 0.55;
    if (hullCount > 0) {
      float edge = hullDistance(fromHull.xz) + (noise(water * 5.0 + seconds * 0.5) - 0.5) * 0.14;
      foam = max(foam, (1.0 - smoothstep(0.0, 0.16, edge)) * smoothstep(0.25, 0.6, bubbles) * 0.8);
    }
    if (depth < 12.0) foam = max(foam, surf(water, depth, pixel) * 0.9);
    color = mix(color, vec3(0.78, 0.85, 0.87) * mix(0.4, 1.0, shadow) * dimmed() * 1.15, foam);

    color = mix(color, sky(normalize(vec3(-view.x, 0.015, -view.z))), 0.7 * smoothstep(8.0, 46.0, range) * (1.0 - smoothstep(0.3, 0.7, view.y)));
    return pow(1.0 - exp(-color * 1.35), vec3(1.0 / 2.2));
  }
`;

export const patchHidesPlanet = `length(vSea.xz) < ${glsl(PATCH_RADIUS - 2)} && closeUp > 0.99`;

/** A flat disc whose rings are closer together near the middle. */
export function polarGrid(size: number, rings: number, segments: number, crowding: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const indices: number[] = [];

    for (let ring = 0; ring <= rings; ring++) {
        const radius = size * (ring / rings) ** crowding;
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
    return geometry;
}

/** land reads the height of the ground, so the sea knows how deep it is. */
export function buildSeaPatch(noise: string, land: string, planet: Record<string, THREE.IUniform>): THREE.Mesh {
    const geometry = polarGrid(PATCH_RADIUS, isMobile ? 90 : 160, isMobile ? 128 : 224, 1.6);

    const material = new THREE.ShaderMaterial({
        uniforms: planet,
        vertexShader: `
      ${land}
      uniform float waterLevel;
      uniform float planetAmplitude;
      uniform mat3 planetFromSea;
      varying float vDepth;
      uniform float seconds;
      uniform float closeUp;
      uniform vec2 seaDrift;
      varying vec3 vSea;

      void main() {
        vec2 q = position.xz + seaDrift;
        vec3 sea = vec3(0.0);
        float a, e;
        ${waveGlsl(waves.slice(0, SWELL_WAVES), false)}
        float radius = length(position.xz);
        float fade = 1.0 - smoothstep(${glsl(FADE[0])}, ${glsl(FADE[1])}, radius);
        vec3 spot = normalize(planetFromSea * vec3(position.x, ${glsl(1 / SEA_UNIT)}, position.z));
        vDepth = (waterLevel - 0.65 - landAt(spot).x) * planetAmplitude * ${glsl(1 / SEA_UNIT)};
        fade *= mix(0.3, 1.0, smoothstep(0.0, 5.0, vDepth));
        float curve = radius * radius * ${glsl(SEA_UNIT / 2)};
        vSea = vec3(position.x, (sea.z - ${glsl(swellMean)}) * fade * closeUp - curve, position.z);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(vSea, 1.0);
      }
    `,
        fragmentShader: `
      ${noise}
      ${seaShading}
      varying float vDepth;

      void main() {
        vec4 hull = hulls[nearestHull(vSea.xz)];
        if (hullCount > 0 && hullDistance(alongHull(vSea.xz - hull.xy, hull)) < -0.1) {
          discard;
          return;
        }
        gl_FragColor = vec4(closeSea(vSea, vDepth), 1.0);
      }
    `,
    });

    const patch = new THREE.Mesh(geometry, material);
    patch.frustumCulled = false;
    patch.visible = false;
    patch.raycast = () => {};
    return patch;
}
