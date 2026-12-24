import * as THREE from "three";
import { isMobile } from "./device";
import { patchHidesPlanet, polarGrid, SEA_UNIT, seaShading } from "./sea";

export const perlin = `
  //	<https://www.shadertoy.com/view/4dS3Wd>
  //	By Morgan McGuire @morgan3d, http://graphicscodex.com
  //
  float hash(float n) { return fract(sin(n) * 1e4); }
  float hash(vec2 p) { return fract(1e4 * sin(17.0 * p.x + p.y * 0.1) * (0.1 + abs(sin(p.y * 13.0 + p.x)))); }

  float noise(float x) {
	float i = floor(x);
	float f = fract(x);
	float u = f * f * (3.0 - 2.0 * f);
	return mix(hash(i), hash(i + 1.0), u);
  }

  float noise(vec2 x) {
	vec2 i = floor(x);
	vec2 f = fract(x);

	// Four corners in 2D of a tile
	float a = hash(i);
	float b = hash(i + vec2(1.0, 0.0));
	float c = hash(i + vec2(0.0, 1.0));
	float d = hash(i + vec2(1.0, 1.0));

	// Simple 2D lerp using smoothstep envelope between the values.
	// return vec3(mix(mix(a, b, smoothstep(0.0, 1.0, f.x)),
	//			mix(c, d, smoothstep(0.0, 1.0, f.x)),
	//			smoothstep(0.0, 1.0, f.y)));

	// Same code, with the clamps in smoothstep and common subexpressions
	// optimized away.
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
  }

  // This one has non-ideal tiling properties that I'm still tuning
  float noise(vec3 x) {
	const vec3 step = vec3(110, 241, 171);

	vec3 i = floor(x);
	vec3 f = fract(x);

	// For performance, compute the base input to a 1D hash from the integer part of the argument and the
	// incremental change to the 1D based on the 3D -> 1D wrapping
      float n = dot(i, step);

	vec3 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix( hash(n + dot(step, vec3(0, 0, 0))), hash(n + dot(step, vec3(1, 0, 0))), u.x),
                     mix( hash(n + dot(step, vec3(0, 1, 0))), hash(n + dot(step, vec3(1, 1, 0))), u.x), u.y),
                 mix(mix( hash(n + dot(step, vec3(0, 0, 1))), hash(n + dot(step, vec3(1, 0, 1))), u.x),
                     mix( hash(n + dot(step, vec3(0, 1, 1))), hash(n + dot(step, vec3(1, 1, 1))), u.x), u.y), u.z);
  }

  float fbm(vec3 p) {
      // Parameters for tuning
      const int OCTAVES = 6;
      float lacunarity = 2.0;
      float gain = 0.5;

      // Initial values
      float amplitude = 19.;
      float frequency = 1.0;
      float sum = 0.0;
      float sumAmplitude = 0.0;

      // Sum multiple octaves of noise
      for(int i = 0; i < OCTAVES; i++) {
          // Sample noise at this octave
          float n = noise(p * frequency);

          // Add to sum with current amplitude
          sum += amplitude * n;
          sumAmplitude += amplitude;

          // Increase frequency, decrease amplitude for next octave
          frequency *= lacunarity;
          amplitude *= gain;
      }

      // Normalize
      return sum / sumAmplitude;
  }
  `;

const terrain = `
  // the planet's height with finer octaves than the globe's mesh can hold
  float terrain(vec3 p) {
      return fbm(p)
        + (noise(p * 64.0) - 0.5) * 0.0079
        + (noise(p * 131.0) - 0.5) * 0.0042
        + (noise(p * 270.0) - 0.5) * 0.0022;
  }
`;

const relief = `
  // slope to the east and north, then patches of vegetation
  vec3 computeRelief(vec3 p, float height) {
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0001), p));
      vec3 north = cross(p, east);
      const float STEP = 0.0035;
      vec2 slope = vec2(terrain(normalize(p + east * STEP)), terrain(normalize(p + north * STEP))) - height;
      return vec3(slope / STEP, fbm(p * 9.0 + 3.0));
  }
`;

// phones read the land from a texture, since working it out takes about 30 noise lookups per pixel
export const land = isMobile
    ? `
  uniform sampler2D landMap;

  vec4 landAt(vec3 p) {
      vec2 uv = vec2(atan(p.z, p.x) / 6.28318530718 + 0.5, acos(clamp(p.y, -1.0, 1.0)) / 3.14159265359);
      return textureLod(landMap, uv, 0.0);
  }

  float heightAt(vec3 p) { return 0.65 + landAt(p).x; }
  vec3 reliefAt(vec3 p, float height) { return landAt(p).yzw; }
  float mottle(vec3 p) { return landAt(p).w; }
`
    : `
  ${terrain}
  ${relief}
  float heightAt(vec3 p) { return terrain(p); }
  vec3 reliefAt(vec3 p, float height) { return computeRelief(p, height); }
  float mottle(vec3 p) { return fbm(p * 5.0); }
`;

const fullScreenVertexShader = `
  varying vec2 vUv;
  void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

function drawInto(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, fragmentShader: string) {
    const material = new THREE.ShaderMaterial({ vertexShader: fullScreenVertexShader, fragmentShader });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;

    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(new THREE.Scene().add(quad), new THREE.Camera());
    renderer.setRenderTarget(previous);
    material.dispose();
    quad.geometry.dispose();
}

export function drawLandMap(renderer: THREE.WebGLRenderer): THREE.Texture | null {
    if (!isMobile) return null;
    const target = new THREE.WebGLRenderTarget(2048, 1024, {
        type: THREE.HalfFloatType,
        wrapS: THREE.RepeatWrapping,
        depthBuffer: false,
    });
    drawInto(
        renderer,
        target,
        `
  varying vec2 vUv;
  ${perlin}
  ${terrain}
  ${relief}

  void main() {
      float around = (vUv.x - 0.5) * 6.28318530718;
      float down = vUv.y * 3.14159265359;
      vec3 p = vec3(sin(down) * cos(around), cos(down), sin(down) * sin(around));
      float height = terrain(p);
      gl_FragColor = vec4(height - 0.65, computeRelief(p, height));
  }
`,
    );
    return target.texture;
}

export const vertexShader = `
  ${perlin}

  uniform float planetAmplitude;
  uniform float waterLevel;
  uniform mat4 seaFromPlanet;
  varying vec3 vPosition;
  varying vec3 vWorld;
  varying vec3 vSea;

  void main() {
      vPosition = position;
      float height = fbm(normalize(vPosition));

      vec3 newPosition = position + normal * (max(waterLevel, height) - .65) * planetAmplitude;
      vWorld = (modelMatrix * vec4(newPosition, 1.0)).xyz;
      vSea = (seaFromPlanet * vec4(newPosition, 1.0)).xyz;

      gl_Position = projectionMatrix * modelViewMatrix * vec4(newPosition, 1.0);
  }
`;

/** Land around the boat. Its flat polar mesh is wrapped onto the planet and raised by the full terrain. */
const nearLandVertexShader = `
  ${perlin}
  ${land}

  uniform float planetAmplitude;
  uniform float waterLevel;
  uniform mat3 planetFromSea;
  uniform mat4 seaFromPlanet;
  varying vec3 vPosition;
  varying vec3 vWorld;
  varying vec3 vSea;

  void main() {
      float angle = length(position.xz);
      vec2 bearing = angle > 0.0 ? position.xz / angle : vec2(0.0);
      vPosition = planetFromSea * vec3(bearing.x * sin(angle), cos(angle), bearing.y * sin(angle));

      vec3 raised = vPosition * (1.0 + (max(waterLevel, heightAt(vPosition)) - .65) * planetAmplitude);
      vWorld = (modelMatrix * vec4(raised, 1.0)).xyz;
      vSea = (seaFromPlanet * vec4(raised, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(raised, 1.0);
  }
`;

export function buildNearLand(planetMaterial: THREE.ShaderMaterial): THREE.Mesh {
    const material = new THREE.ShaderMaterial({
        uniforms: planetMaterial.uniforms,
        vertexShader: nearLandVertexShader,
        fragmentShader: planetMaterial.fragmentShader,
    });
    const mesh = new THREE.Mesh(polarGrid(0.75, isMobile ? 140 : 260, isMobile ? 160 : 320, 1.7), material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
}

export const fragmentShader = `
  uniform float waterLevel;
  uniform float scrollPos;
  uniform float planetAmplitude;
  uniform vec3 sunDirection;
  uniform vec3 sunOnPlanet;
  varying vec3 vPosition;
  varying vec3 vWorld;
  uniform mat3 planetFromSea;

${perlin}
${land}
${seaShading}

  float easeInExpo(float x) {
    return x == 0. ? 0. : pow(2., 10. * x - 10.);
  }

  vec3 oceanFromSpace(vec3 p, float height) {
      float depth = clamp((waterLevel - height) / 0.16, 0.0, 1.0);
      vec3 color = mix(vec3(0.10, 0.62, 0.66), vec3(0.03, 0.33, 0.58), smoothstep(0.0, 0.22, depth));
      color = mix(color, vec3(0.012, 0.12, 0.33), smoothstep(0.12, 0.9, depth));
      color *= 0.88 + 0.24 * mottle(p);

      vec2 ripple = vec2(noise(p * 170.0 + seconds * 0.3), noise(p.zxy * 170.0 - seconds * 0.3)) - 0.5;
      vec3 up = normalize(vWorld);
      vec3 view = normalize(cameraPosition - vWorld);
      vec3 normal = normalize(up + 0.06 * vec3(ripple, ripple.x - ripple.y));
      float glint = max(dot(normal, normalize(view + sunDirection)), 0.0);
      color *= 0.8 + 0.35 * max(dot(up, sunDirection), 0.0);
      color += vec3(1.0, 0.9, 0.72) * (pow(glint, 160.0) * 0.4 + pow(glint, 18.0) * 0.08);
      color += vec3(0.12, 0.26, 0.36) * pow(1.0 - max(dot(up, view), 0.0), 3.0);

      float surf = 1.0 - smoothstep(0.0, 0.0022, waterLevel - height);
      return mix(color, vec3(0.86, 0.95, 0.95), surf * 0.75);
  }

  const float TO_BOATS = ${(1 / SEA_UNIT).toFixed(1)};

  float ground(vec2 q) {
      return noise(q * 0.9) * 0.45 + noise(q * 2.3 + 5.0) * 0.3 + noise(q * 6.1) * 0.17 + noise(q * 15.0) * 0.08;
  }

  vec3 landColor(vec3 p, float height) {
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0001), p));
      vec3 north = cross(p, east);
      vec3 relief = reliefAt(p, height);
      vec2 slope = relief.xy * planetAmplitude;
      vec3 normal = normalize(p - (east * slope.x + north * slope.y) * 0.8);

      float steep = 1.0 - dot(normal, p);

      // detail for the ground around the boat, too fine to show from space
      float near = closeUp * (1.0 - smoothstep(25.0, 110.0, length(vSea - seaCamera)));
      vec2 q = vSea.xz + seaDrift + vSea.y * vec2(0.43, 0.61);
      float bump = 0.5;
      if (near > 0.0) {
        const float GAP = 0.09;
        bump = ground(q);
        vec2 lean = vec2(ground(q + vec2(GAP, 0.0)), ground(q + vec2(0.0, GAP))) - bump;
        vec3 seaEast = planetFromSea * vec3(1.0, 0.0, 0.0);
        vec3 seaSouth = planetFromSea * vec3(0.0, 0.0, 1.0);
        float rough = mix(0.25, 1.0, smoothstep(0.1, 0.35, steep));
        normal = normalize(normal - (seaEast * lean.x + seaSouth * lean.y) / GAP * 0.75 * rough * near);
      }

      float altitude = (height - waterLevel) / 0.15;
      steep += (bump - 0.5) * 0.16 * near;
      float patches = relief.z;
      float speckle = noise(p * 420.0) * 0.6 + noise(p * 900.0) * 0.4;

      vec3 forest = mix(vec3(0.012, 0.045, 0.012), vec3(0.035, 0.095, 0.022), speckle);
      vec3 grass = mix(vec3(0.10, 0.16, 0.035), vec3(0.17, 0.21, 0.06), speckle);
      vec3 scrub = mix(vec3(0.25, 0.20, 0.10), vec3(0.36, 0.29, 0.16), speckle);
      vec3 rock = mix(vec3(0.13, 0.105, 0.085), vec3(0.30, 0.26, 0.22), noise(p * 150.0) * 0.6 + speckle * 0.4);

      float wander = (patches - 0.5) * 0.7;
      vec3 color = mix(grass, forest, smoothstep(0.44, 0.56, patches));
      color = mix(color, scrub, smoothstep(0.22, 0.42, altitude + wander * 0.7));
      color = mix(color, rock, max(smoothstep(0.42, 0.62, altitude + wander * 0.5), smoothstep(0.16, 0.36, steep)));
      color = mix(color, vec3(0.78, 0.84, 0.92), smoothstep(0.66, 0.76, altitude + wander * 0.35) * (1.0 - smoothstep(0.3, 0.55, steep)));
      color *= mix(1.0, 0.55 + 0.9 * bump, near);

      vec3 sand = vec3(0.62, 0.50, 0.32) * (0.85 + 0.25 * speckle);
      float beach = 1.0 - smoothstep(0.012, 0.035, altitude + (speckle - 0.5) * 0.012);
      if (closeUp > 0.0) {
        float rise = (height - waterLevel) * planetAmplitude * TO_BOATS;
        float width = mix(0.5, 3.4, smoothstep(0.35, 0.65, noise(p * 60.0)));
        float narrow = 1.0 - smoothstep(width * 0.6, width, rise + (bump - 0.5) * 1.6);
        vec3 stone = mix(vec3(0.07, 0.062, 0.055), vec3(0.24, 0.215, 0.18), bump);
        float crag = smoothstep(0.3, 0.5, steep + (bump - 0.5) * 0.35);
        float boulders = smoothstep(0.62, 0.68, noise(q * 1.15 + 31.0) + (bump - 0.5) * 0.25) * (1.0 - smoothstep(1.2, 2.6, rise));

        color = mix(color, stone, closeUp * crag * (1.0 - smoothstep(3.0, 9.0, rise)));
        sand = mix(sand, sand * (0.8 + 0.4 * bump), near);
        sand = mix(sand, stone, closeUp * max(crag, boulders * near));
        beach = mix(beach, narrow, closeUp);

        float tide = 0.32 + 0.1 * sin(seconds * 0.7 + noise(q * 0.35) * 5.0) + (bump - 0.5) * 0.5;
        float wet = closeUp * (1.0 - smoothstep(tide, tide + 0.35, rise));
        sand *= mix(1.0, 0.42, wet);
        float weed = smoothstep(0.55, 0.7, noise(q * 3.0)) * smoothstep(0.35, 0.0, abs(rise - tide - 0.55));
        sand = mix(sand, vec3(0.05, 0.04, 0.02), weed * 0.6 * near);
      }
      color = mix(color, sand, beach);

      float sunlight = max(dot(normal, sunOnPlanet), 0.0);
      color *= sunlight * vec3(1.75, 1.62, 1.42) + vec3(0.26, 0.34, 0.46);

      vec3 up = normalize(vWorld);
      float rim = pow(1.0 - max(dot(up, normalize(cameraPosition - vWorld)), 0.0), 3.0);
      color = mix(color, vec3(0.16, 0.34, 0.62), 0.35 * rim * (1.0 - closeUp));

      vec3 away = vSea - seaCamera;
      float range = length(away);
      color = mix(color, sky(normalize(vec3(away.x, 0.015 * range, away.z))), closeUp * 0.6 * smoothstep(12.0, 90.0, range) * (1.0 - smoothstep(0.3, 0.7, -away.y / range)));
      return pow(1.0 - exp(-color * 1.5), vec3(1.0 / 2.2));
  }

  void main() {
      vec3 p = normalize(vPosition);
      float height = heightAt(p);
      vec3 color = vec3(0.0);

      // triangles along the shore rise out of the water before the exact height does
      bool shore = closeUp > 0.99 && vSea.y + dot(vSea.xz, vSea.xz) * ${(SEA_UNIT / 2).toFixed(5)} > 0.03;

      if (height <= waterLevel && !shore) {
        if (${patchHidesPlanet}) {
          discard;
          return;
        }
        if (scrollPos < 1.0) color = oceanFromSpace(p, height);
        if (scrollPos > 0.3) color = mix(color, closeSea(vSea, (waterLevel - height) * planetAmplitude * TO_BOATS), easeInExpo(scrollPos));
      } else {
        color = landColor(p, height);
      }

      gl_FragColor = vec4(color, 1.0);
  }
`;

export const vertexIdentityShader = `
  varying vec3 vPosition;
  varying vec3 vModelPosition;
  varying vec3 vNormals;

  void main() {
      vModelPosition = position;
      // Transform position to world space
      vPosition = (modelMatrix * vec4(position, 1.0)).xyz;

      // Transform normals to world space with proper normal matrix
      vNormals = normalize(normalMatrix * normal);

      // Standard position transformation
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
  `;
export const fragmentAtmosphereShader = `
  varying vec3 vPosition;
  varying vec3 vNormals;
  uniform vec3 uCameraPos;
  uniform float scrollPos;
  uniform float closeUp;

  float easeInQuad(float x) {
    return pow(x, 1.4);
  }

  void main() {
    vec3 baseColor = vec3(mix(0.325, 0.761, scrollPos), mix(0.541, 0.863, scrollPos), mix(0.776, 0.922, scrollPos));
    // vec3 baseColor = vec3(0.325, 0.541, 0.776);

    // gl_FragColor = vec4(baseColor, 1.);

    // float fadeThreshold = mix(0.00000001, .2, scrollPos);
    // float alphaFallOff = mix(2., 1.6, scrollPos);
    // if (vPosition.z > fadeThreshold) {
    //   gl_FragColor.a = 1.0 + (fadeThreshold - vPosition.z ) * alphaFallOff;
    // }

    vec3 viewDir = normalize(uCameraPos - vPosition);
    vec3 normal = normalize(vNormals);
    // float d = pow(dot(normal, viewDir), 2.);
    // float d = pow(1. - max(dot(normal, viewDir), 0.), 5.);

    // vec3 c = vec3(1., 0., 0.); //normal * 0.5 + 0.5;
    // gl_FragColor = vec4(c, d);



    vec3 toCenter = normalize(-vPosition); // Direction from surface to planet center

    // Calculate atmosphere based on angle between view dir and ray from center through point
    float viewAngle = 1. - dot(viewDir, toCenter) * 3.5;

    // Remap for consistent atmosphere (stronger at limb/horizon, weaker at center)
    float atmosphere = 1.0 - (viewAngle * 0.5 + 0.5);
    atmosphere = pow(atmosphere, 3.5); // Adjust power to control falloff

    float distToCamera = length(uCameraPos - vPosition);

    // Apply distance-based cutoff (adjust these values to fit your scale)
    float planetRadius = length(vPosition); // Assuming sphere is at origin
    float minDistance = planetRadius * 0.17; // Adjust this factor as needed
    float fadeRange = planetRadius * 0.3;   // Distance over which to fade

    // Fade out atmosphere when too close to surface
    if (distToCamera < minDistance + fadeRange) {
      atmosphere *= max(0.0, (distToCamera - minDistance) / fadeRange);
    }

    gl_FragColor = vec4(baseColor, easeInQuad(atmosphere * 15.0) * (1.0 - closeUp));
  }
`;

const MAP_WIDTH = 1024;
const MAP_HEIGHT = 512;
// the shading adds finer octaves that can move the shore this much
const SHORE = 0.008;
// room for the camera to circle a boat
const SEA_ROOM = 0.01;

/** Heights read back from the same noise the planet is drawn with. */
export class TerrainMap {
    private readonly pixels = new Uint8Array(4 * MAP_WIDTH * MAP_HEIGHT);

    constructor(renderer: THREE.WebGLRenderer, private readonly waterLevel: number, private readonly amplitude: number) {
        const target = new THREE.WebGLRenderTarget(MAP_WIDTH, MAP_HEIGHT, { depthBuffer: false });
        drawInto(
            renderer,
            target,
            `
        varying vec2 vUv;
        ${perlin}

        void main() {
          float phi = vUv.x * 2.0 * 3.14159265359;
          float theta = vUv.y * 3.14159265359;
          float height = fbm(vec3(sin(theta) * cos(phi), sin(theta) * sin(phi), cos(theta))) * 255.0;
          gl_FragColor = vec4(floor(height) / 255.0, fract(height), 0.0, 1.0);
        }
      `,
        );
        renderer.readRenderTargetPixels(target, 0, 0, MAP_WIDTH, MAP_HEIGHT, this.pixels);
        target.dispose();
    }

    private noiseAt(point: THREE.Vector3): number {
        const x = ((Math.atan2(point.y, point.x) / (2 * Math.PI) + 1) % 1) * MAP_WIDTH - 0.5;
        const y = (Math.acos(THREE.MathUtils.clamp(point.z / point.length(), -1, 1)) / Math.PI) * MAP_HEIGHT - 0.5;
        const [left, top] = [Math.floor(x), Math.floor(y)];
        const texel = (dx: number, dy: number) => {
            const row = THREE.MathUtils.clamp(top + dy, 0, MAP_HEIGHT - 1);
            const index = (row * MAP_WIDTH + ((left + dx + MAP_WIDTH) % MAP_WIDTH)) * 4;
            return (this.pixels[index] + this.pixels[index + 1] / 255) / 255;
        };
        const { lerp } = THREE.MathUtils;
        return lerp(lerp(texel(0, 0), texel(1, 0), x - left), lerp(texel(0, 1), texel(1, 1), x - left), y - top);
    }

    /** Height of the land above the sea, 0 on water. The planet's radius is 1. */
    landHeight(point: THREE.Vector3): number {
        return Math.max(0, this.noiseAt(point) - this.waterLevel) * this.amplitude;
    }

    /** The highest the land could be here once the finer octaves are added. */
    landCeiling(point: THREE.Vector3): number {
        return Math.max(0, this.noiseAt(point) - this.waterLevel + SHORE) * this.amplitude;
    }

    private openWater(point: THREE.Vector3): boolean {
        if (this.landCeiling(point) > 0) return false;
        const side = new THREE.Vector3(0, 1, 0).cross(point).normalize();
        return Array.from({ length: 8 }, (_, i) => (i / 4) * Math.PI).every(
            (angle) =>
                this.landCeiling(side.clone().applyAxisAngle(point, angle).multiplyScalar(SEA_ROOM).add(point)) === 0,
        );
    }

    /** Random spots on open water, kept apart while there is room. */
    waterPoints(count: number, spacing: number): THREE.Vector3[] {
        const random = new SeededRandom(12345);
        const points: THREE.Vector3[] = [];
        const cells = new Map<number, THREE.Vector3[]>();
        const cell = (n: number) => Math.floor((n + 1) / spacing) + 1;
        const key = (x: number, y: number, z: number) => (x * 4096 + y) * 4096 + z;
        let crowdedTries = count * 6;

        const crowded = (point: THREE.Vector3) => {
            for (let dx = -1; dx <= 1; dx++)
                for (let dy = -1; dy <= 1; dy++)
                    for (let dz = -1; dz <= 1; dz++) {
                        const neighbours = cells.get(key(cell(point.x) + dx, cell(point.y) + dy, cell(point.z) + dz));
                        if (neighbours?.some((other) => other.distanceToSquared(point) < spacing * spacing)) return true;
                    }
            return false;
        };

        while (points.length < count) {
            const point = new THREE.Vector3().setFromSphericalCoords(
                1,
                Math.acos(2 * random.next() - 1),
                random.next() * Math.PI * 2,
            );
            if (!this.openWater(point)) continue;
            if (crowdedTries > 0 && crowded(point)) {
                crowdedTries--;
                continue;
            }
            points.push(point);
            const home = key(cell(point.x), cell(point.y), cell(point.z));
            cells.set(home, [...(cells.get(home) ?? []), point]);
        }
        return points;
    }
}

class SeededRandom {
    private seed: number;

    constructor(seed: number = 12345) {
        this.seed = seed >>> 0;
    }

    // Get next random value (0 to 1)
    next(): number {
        this.seed = (this.seed + 0x6d2b79f5) | 0;
        let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
        t = Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
}