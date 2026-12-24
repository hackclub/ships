import * as THREE from "three";
import { isMobile } from "./device";

// the globe is so small that its horizon sits this far below eye level when zoomed in
const HORIZON_DIP = 0.084;
const STRIPS = 144;
const STRIPS_IN_A_HURRY = 3;

export const skyUniforms = {
    skyMap: { value: null as THREE.Texture | null },
    softSkyMap: { value: null as THREE.Texture | null },
    skyReady: { value: 0 },
};

const PI = "3.14159265359";

// more texels go to the horizon, where clouds are small
const skyUv = `
  vec2 skyUv(vec3 direction) {
    return vec2(atan(direction.x, -direction.z) / (2.0 * ${PI}) + 0.5, sqrt(clamp(direction.y, 0.0, 1.0)));
  }
`;

export const skyReflection = `
  uniform sampler2D softSkyMap;
  uniform float skyReady;
  ${skyUv}

  vec3 sky(vec3 direction) {
    vec3 plain = mix(vec3(0.55, 0.90, 1.28), vec3(0.036, 0.123, 0.476), pow(clamp(direction.y, 0.0, 1.0), 0.55));
    return mix(plain, textureLod(softSkyMap, skyUv(normalize(direction)), 0.0).rgb, skyReady);
  }
`;

const quadVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const bakeFragment = (noise: string) => `
  varying vec2 vUv;
  uniform vec3 sun;
  uniform vec3 seed;
  ${noise}

  #define CLOUD_STEPS ${isMobile ? 32 : 64}

  // kilometres
  const float EARTH = 6371.0;
  const float AIR_TOP = 6451.0;
  const vec3 RAYLEIGH = vec3(0.0058, 0.0135, 0.0331);
  const vec3 MIE = vec3(0.0032);
  const float CLOUD_BASE = 1.3;
  const float CLOUD_TOP = 3.4;

  float shellDistance(vec3 origin, vec3 direction, float radius) {
    float b = dot(origin, direction);
    return -b + sqrt(max(b * b - dot(origin, origin) + radius * radius, 0.0));
  }

  vec2 airDensity(vec3 p) {
    float height = max(length(p) - EARTH, 0.0);
    return exp(-height / vec2(8.0, 1.2));
  }

  vec3 clearSky(vec3 direction) {
    vec3 origin = vec3(0.0, EARTH + 0.01, 0.0);
    float stride = shellDistance(origin, direction, AIR_TOP) / 24.0;
    vec2 depth = vec2(0.0);
    vec3 rayleigh = vec3(0.0);
    vec3 mie = vec3(0.0);

    for (int i = 0; i < 24; i++) {
      vec3 p = origin + direction * (float(i) + 0.5) * stride;
      vec2 density = airDensity(p) * stride;
      depth += density;

      float sunStride = shellDistance(p, sun, AIR_TOP) / 6.0;
      vec2 sunDepth = vec2(0.0);
      for (int j = 0; j < 6; j++) sunDepth += airDensity(p + sun * (float(j) + 0.5) * sunStride) * sunStride;

      vec3 through = exp(-RAYLEIGH * (depth.x + sunDepth.x) - MIE * 1.1 * (depth.y + sunDepth.y));
      rayleigh += density.x * through;
      mie += density.y * through;
    }

    float mu = dot(direction, sun);
    float g = 0.78;
    float rayleighPhase = 3.0 / (16.0 * ${PI}) * (1.0 + mu * mu);
    float miePhase = 3.0 / (8.0 * ${PI}) * (1.0 - g * g) * (1.0 + mu * mu) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
    vec3 color = 17.0 * (rayleigh * RAYLEIGH * rayleighPhase + mie * MIE * miePhase);
    // single scattering leaves the horizon yellow, light that bounces more than once evens it out
    float horizon = exp(-max(direction.y, 0.0) * 7.0);
    float brightness = dot(color, vec3(0.3, 0.5, 0.2));
    color = mix(color, brightness * vec3(0.80, 1.02, 1.28), 0.85 * horizon);
    color = max(mix(vec3(dot(color, vec3(0.3, 0.5, 0.2))), color, 1.25), 0.0);
    float glow = 30.0 * smoothstep(0.9997, 0.99996, mu) + 1.6 * pow(max(mu, 0.0), 900.0) + 0.3 * pow(max(mu, 0.0), 90.0);
    return color + vec3(1.0, 0.9, 0.75) * glow;
  }

  float cloudDensity(vec3 p, bool detailed) {
    float height = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
    if (height < 0.0 || height > 1.0) return 0.0;

    vec3 q = p + seed;
    float cover = noise(q.xz * 0.16) * 0.6 + noise(q.xz * 0.41 + 7.0) * 0.4;
    float shape = noise(q * 0.85) * 0.55 + noise(q * 1.9) * 0.28 + noise(q * 4.1) * 0.17;
    float profile = smoothstep(0.0, 0.1, height) * (1.0 - smoothstep(0.25, 1.0, height));
    float density = shape * 0.75 + cover * 0.75 - 0.82 - (1.0 - profile) * 0.42;
    if (density <= -0.12) return 0.0;
    if (detailed) density -= (noise(q * 9.0) * 0.6 + noise(q * 21.0) * 0.4) * 0.13;
    return clamp(density * 5.0, 0.0, 1.0);
  }

  float forwardScatter(float mu, float g) {
    return (1.0 - g * g) / (4.0 * ${PI} * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  }

  vec4 clouds(vec3 direction, vec3 background) {
    vec3 origin = vec3(0.0, EARTH, 0.0);
    float near = shellDistance(origin, direction, EARTH + CLOUD_BASE);
    float far = min(shellDistance(origin, direction, EARTH + CLOUD_TOP), near + 14.0);
    if (near > 90.0) return vec4(0.0, 0.0, 0.0, 1.0);

    float stride = (far - near) / float(CLOUD_STEPS);
    float distance = near + stride * (0.5 + 0.5 * (hash(gl_FragCoord.xy) - 0.5));
    float mu = dot(direction, sun);
    float phase = mix(forwardScatter(mu, 0.75), forwardScatter(mu, -0.15), 0.6) * 4.0 * ${PI};
    float through = 1.0;
    vec3 light = vec3(0.0);

    for (int i = 0; i < CLOUD_STEPS; i++) {
      vec3 p = direction * distance;
      p.y = length(origin + p) - EARTH;
      float density = cloudDensity(p, true);

      if (density > 0.0) {
        float shade = 0.0;
        for (int j = 1; j <= 5; j++) shade += cloudDensity(p + sun * 0.11 * float(j * j) * 0.45, false) * float(j) * 0.1;
        float height = clamp((p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE), 0.0, 1.0);
        float direct = exp(-shade * 5.5) * 0.75 + exp(-shade * 1.2) * 0.25;
        vec3 lit = vec3(1.0, 0.93, 0.84) * 1.55 * phase * direct + mix(vec3(0.20, 0.27, 0.37), vec3(0.48, 0.62, 0.82), height);
        float passed = exp(-density * stride * 9.0);
        light += through * (1.0 - passed) * lit;
        through *= passed;
        if (through < 0.01) break;
      }
      distance += stride;
    }

    float haze = 1.0 - exp(-near / 38.0);
    float cover = 1.0 - through;
    return vec4(mix(light, background * cover, haze), 1.0 - cover);
  }

  void main() {
    float azimuth = (vUv.x - 0.5) * 2.0 * ${PI};
    float y = vUv.y * vUv.y;
    float flat_ = sqrt(max(1.0 - y * y, 0.0));
    vec3 direction = vec3(sin(azimuth) * flat_, y, -cos(azimuth) * flat_);

    vec3 color = clearSky(direction);
    vec4 cloud = clouds(direction, color);
    gl_FragColor = vec4(color * cloud.a + cloud.rgb, 1.0);
  }
`;

const softenFragment = `
  varying vec2 vUv;
  uniform sampler2D skyMap;
  void main() {
    vec3 color = vec3(0.0);
    for (int x = 0; x < 6; x++) {
      for (int y = 0; y < 6; y++) {
        vec2 offset = (vec2(float(x), float(y)) - 2.5) / 5.0 * vec2(1.0 / 256.0, 1.0 / 96.0);
        color += min(texture2D(skyMap, vUv + offset).rgb, vec3(4.0));
      }
    }
    gl_FragColor = vec4(color / 36.0, 1.0);
  }
`;

/**
 * A daytime sky with volumetric clouds. It is too slow to draw every frame,
 * so it's drawn into a texture a strip per frame, ahead of time while the globe is on screen.
 */
export class Sky {
    readonly dome: THREE.Mesh;
    private strip = 0;
    private readonly target: THREE.WebGLRenderTarget;
    private readonly softTarget: THREE.WebGLRenderTarget;
    private readonly camera = new THREE.Camera();
    private readonly bake: THREE.ShaderMaterial;
    private readonly bakeScene = new THREE.Scene();
    private readonly softenScene = new THREE.Scene();
    private readonly domeUniforms = {
        skyMap: skyUniforms.skyMap,
        opacity: { value: 0 },
        skyFromWorld: { value: new THREE.Matrix3() },
    };

    constructor(private readonly renderer: THREE.WebGLRenderer, noise: string, sun: THREE.Vector3) {
        const options = { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, depthBuffer: false };
        this.target = new THREE.WebGLRenderTarget(isMobile ? 2048 : 4096, isMobile ? 512 : 1024, options);
        this.target.scissorTest = true;
        this.softTarget = new THREE.WebGLRenderTarget(512, 128, options);
        skyUniforms.skyMap.value = this.target.texture;
        skyUniforms.softSkyMap.value = this.softTarget.texture;

        this.bake = new THREE.ShaderMaterial({
            uniforms: { sun: { value: sun }, seed: { value: new THREE.Vector3() } },
            vertexShader: quadVertex,
            fragmentShader: bakeFragment(noise),
        });
        const soften = new THREE.ShaderMaterial({
            uniforms: { skyMap: skyUniforms.skyMap },
            vertexShader: quadVertex,
            fragmentShader: softenFragment,
        });
        for (const [scene, material] of [[this.bakeScene, this.bake], [this.softenScene, soften]] as const) {
            const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
            quad.frustumCulled = false;
            scene.add(quad);
            renderer.compileAsync(scene, this.camera);
        }

        this.renew();

        this.dome = new THREE.Mesh(
            new THREE.IcosahedronGeometry(1, 4),
            new THREE.ShaderMaterial({
                side: THREE.BackSide,
                transparent: true,
                depthWrite: false,
                uniforms: this.domeUniforms,
                vertexShader: `
          varying vec3 vDirection;
          void main() {
            vDirection = position;
            vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            gl_Position = vec4(clip.xy, clip.w * 0.999999, clip.w);
          }
        `,
                fragmentShader: `
          varying vec3 vDirection;
          uniform sampler2D skyMap;
          uniform float opacity;
          uniform mat3 skyFromWorld;
          ${noise}
          ${skyUv}

          void main() {
            vec3 direction = normalize(skyFromWorld * vDirection);
            direction = normalize(vec3(direction.x, max(direction.y + ${HORIZON_DIP}, 0.0004), direction.z));
            vec3 color = textureLod(skyMap, skyUv(direction), 0.0).rgb;
            color = pow(1.0 - exp(-color * 1.35), vec3(1.0 / 2.2));
            gl_FragColor = vec4(color + (hash(gl_FragCoord.xy) - 0.5) / 255.0, opacity);
          }
        `,
            }),
        );
        this.dome.frustumCulled = false;
        this.dome.renderOrder = -1;
        this.dome.raycast = () => {};
    }

    /** Draw a different sky for next time. */
    renew() {
        this.strip = 0;
        skyUniforms.skyReady.value = 0;
        this.bake.uniforms.seed.value.set(Math.random() * 400, Math.random() * 40, Math.random() * 400);
    }

    /** frame turns the sky's own axes (y up, -z ahead) into world axes. */
    update(frame: THREE.Quaternion, zoom: number) {
        const strips = zoom > 0 ? STRIPS_IN_A_HURRY : 1;
        for (let i = 0; i < strips && this.strip < STRIPS; i++) this.bakeStrip();
        if (this.strip === STRIPS) skyUniforms.skyReady.value = Math.min(1, skyUniforms.skyReady.value + 0.06);

        this.domeUniforms.skyFromWorld.value.setFromMatrix4(
            new THREE.Matrix4().makeRotationFromQuaternion(frame.clone().invert()),
        );
        this.domeUniforms.opacity.value = THREE.MathUtils.smoothstep(zoom, 0.6, 0.98) * skyUniforms.skyReady.value;
        this.dome.visible = this.domeUniforms.opacity.value > 0;
    }

    private bakeStrip() {
        const { width, height } = this.target;
        const left = Math.floor((this.strip * width) / STRIPS);
        const right = Math.floor(((this.strip + 1) * width) / STRIPS);
        this.target.scissor.set(left, 0, right - left, height);
        this.renderer.setRenderTarget(this.target);
        this.renderer.render(this.bakeScene, this.camera);

        if (++this.strip === STRIPS) {
            this.renderer.setRenderTarget(this.softTarget);
            this.renderer.render(this.softenScene, this.camera);
        }
        this.renderer.setRenderTarget(null);
    }
}
