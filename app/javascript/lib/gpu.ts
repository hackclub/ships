import * as THREE from "three";
import { patchHidesPlanet, seaShading } from "./sea";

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

export const fragmentShader = `
  uniform float waterLevel;
  uniform float scrollPos;
  uniform float planetAmplitude;
  uniform vec3 sunDirection;
  uniform vec3 sunOnPlanet;
  varying vec3 vPosition;
  varying vec3 vWorld;

${perlin}
${seaShading}

  float easeInExpo(float x) {
    return x == 0. ? 0. : pow(2., 10. * x - 10.);
  }

  vec3 oceanFromSpace(vec3 p, float height) {
      float depth = clamp((waterLevel - height) / 0.16, 0.0, 1.0);
      vec3 color = mix(vec3(0.10, 0.62, 0.66), vec3(0.03, 0.33, 0.58), smoothstep(0.0, 0.22, depth));
      color = mix(color, vec3(0.012, 0.12, 0.33), smoothstep(0.12, 0.9, depth));
      color *= 0.88 + 0.24 * fbm(p * 5.0);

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

  // the planet's height with finer octaves than its mesh can hold
  float terrain(vec3 p) {
      return fbm(p)
        + (noise(p * 64.0) - 0.5) * 0.0079
        + (noise(p * 131.0) - 0.5) * 0.0042
        + (noise(p * 270.0) - 0.5) * 0.0022;
  }

  vec3 land(vec3 p, float height) {
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0001), p));
      vec3 north = cross(p, east);
      const float STEP = 0.0035;
      vec2 slope = vec2(terrain(normalize(p + east * STEP)), terrain(normalize(p + north * STEP))) - height;
      slope *= planetAmplitude / STEP;
      vec3 normal = normalize(p - (east * slope.x + north * slope.y) * 0.8);

      float altitude = (height - waterLevel) / 0.15;
      float steep = 1.0 - dot(normal, p);
      float patches = fbm(p * 9.0 + 3.0);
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
      color = mix(vec3(0.62, 0.50, 0.32) * (0.85 + 0.25 * speckle), color, smoothstep(0.012, 0.035, altitude + (speckle - 0.5) * 0.012));

      float sunlight = max(dot(normal, sunOnPlanet), 0.0);
      color *= sunlight * vec3(1.75, 1.62, 1.42) + vec3(0.26, 0.34, 0.46);

      vec3 up = normalize(vWorld);
      float rim = pow(1.0 - max(dot(up, normalize(cameraPosition - vWorld)), 0.0), 3.0);
      color = mix(color, vec3(0.16, 0.34, 0.62), 0.35 * rim * (1.0 - closeUp));

      vec3 away = vSea - seaCamera;
      float range = length(away);
      color = mix(color, sky(normalize(vec3(away.x, 0.015 * range, away.z))), closeUp * 0.6 * smoothstep(12.0, 90.0, range));
      return pow(1.0 - exp(-color * 1.5), vec3(1.0 / 2.2));
  }

  void main() {
      vec3 p = normalize(vPosition);
      float height = terrain(p);
      vec3 color;

      if (height <= waterLevel) {
        if (${patchHidesPlanet}) discard;
        color = oceanFromSpace(p, height);
        if (scrollPos > 0.3) color = mix(color, closeSea(vSea), easeInExpo(scrollPos));
      } else {
        color = land(p, height);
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

// GPU-based point generation system. I generated this with AI.
export class NoisePointGenerator {
    private renderTarget: THREE.WebGLRenderTarget;
    private camera: THREE.OrthographicCamera;
    private scene: THREE.Scene;
    private pointsMaterial: THREE.ShaderMaterial;
    private pointsMesh: THREE.Mesh;
    private renderer: THREE.WebGLRenderer;
    private resolution = 128; // Texture resolution
    private pixelBuffer: Uint8Array;
    private random: SeededRandom;

    constructor(renderer: THREE.WebGLRenderer) {
        this.renderer = renderer;
        this.pixelBuffer = new Uint8Array(4 * this.resolution * this.resolution);
        this.random = new SeededRandom(12345);

        // Create render target
        this.renderTarget = new THREE.WebGLRenderTarget(
            this.resolution,
            this.resolution,
            {
                format: THREE.RGBAFormat,
                type: THREE.UnsignedByteType,
            },
        );

        // Orthographic camera for rendering to texture
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

        // Scene for rendering
        this.scene = new THREE.Scene();

        // Create a shader material that generates points based on the exact same noise function
        this.pointsMaterial = new THREE.ShaderMaterial({
            uniforms: {
                waterLevel: { value: 0.5 },
                planetAmplitude: { value: 0.5 },
            },
            vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
            fragmentShader: `
        varying vec2 vUv;
        uniform float waterLevel;
        uniform float planetAmplitude;

        ${perlin}

        vec3 spherePoint(vec2 uv) {
          // Convert UV to spherical coordinates
          float phi = uv.x * 2.0 * 3.14159265359;
          float theta = uv.y * 3.14159265359;

          // Convert to Cartesian coordinates on unit sphere
          return vec3(
            sin(theta) * cos(phi),
            sin(theta) * sin(phi),
            cos(theta)
          );
        }

        void main() {
          // Convert UV to point on sphere
          vec3 point = spherePoint(vUv);

          // Calculate noise using the exact same fbm function
          float noiseValue = max(waterLevel, fbm(normalize(point)));

          // Output if this is water (below water level) or not
          float isWater = noiseValue <= waterLevel ? 1.0 : 0.0;

          // Store result (red channel indicates water point)
          gl_FragColor = vec4(isWater, 0.0, 0.0, 1.0);
        }
      `,
        });

        // Create a quad to render our shader
        const geometry = new THREE.PlaneGeometry(2, 2);
        this.pointsMesh = new THREE.Mesh(geometry, this.pointsMaterial);
        this.scene.add(this.pointsMesh);
    }

    setSeed(seed: number): void {
        this.random = new SeededRandom(seed);
    }

    // Generate points on GPU and return water points
    generatePoints(
        waterLevel: number,
        planetAmplitude: number,
        numPoints: number,
    ): THREE.Vector3[] {
        // Update shader uniforms
        this.pointsMaterial.uniforms.waterLevel.value = waterLevel;
        this.pointsMaterial.uniforms.planetAmplitude.value = planetAmplitude;

        // Render to texture
        const currentRenderTarget = this.renderer.getRenderTarget();
        this.renderer.setRenderTarget(this.renderTarget);
        this.renderer.render(this.scene, this.camera);

        // Read pixel data from GPU
        this.renderer.readRenderTargetPixels(
            this.renderTarget,
            0,
            0,
            this.resolution,
            this.resolution,
            this.pixelBuffer,
        );

        // Restore the original render target
        this.renderer.setRenderTarget(currentRenderTarget);

        // Generate points from the texture data
        const waterPoints: THREE.Vector3[] = [];

        while (waterPoints.length < numPoints) {
            // Generate random spherical coordinates
            const phi = this.random.next() * Math.PI * 2;
            const theta = Math.acos(2 * this.random.next() - 1);

            // Convert to 3D point on unit sphere
            const point = new THREE.Vector3(
                Math.sin(theta) * Math.cos(phi),
                Math.sin(theta) * Math.sin(phi),
                Math.cos(theta),
            );

            // Convert to UV coordinates
            const u = phi / (Math.PI * 2);
            const v = theta / Math.PI;

            // Sample texture at this point
            const x = Math.floor(u * this.resolution);
            const y = Math.floor(v * this.resolution);
            const index = (y * this.resolution + x) * 4;

            // If red channel > 0, this is a water point
            if (this.pixelBuffer[index] > 0) {
                waterPoints.push(point);
            }

            // if (waterPoints.length >= numPoints / 10) break; // Limit to roughly 10% of points
        }

        return waterPoints;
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