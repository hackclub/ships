import * as THREE from "three";
import { isMobile } from "./device";

// the globe is so small that its horizon sits this far below eye level when zoomed in
const HORIZON_DIP = 0.084;
const STRIPS = 144;
const STRIPS_IN_A_HURRY = 3;
const THIN_STRIPS = 1024;

// kilometres a second
const WIND = new THREE.Vector2(0.0135, 0.007);
// seconds each drawing of the clouds is used for, and when in that time the next one is drawn and faded in
const CYCLE = 40;
const DRAWN_BY = 0.65;
const FADE_FROM = 0.7;
const MIDDLE = 0.35;

export const skyUniforms = {
    softSkyMap: { value: null as THREE.Texture | null },
    skyReady: { value: 0 },
    night: { value: 0 },
};

const PI = "3.14159265359";

// more texels go to the horizon, where clouds are small
const skyUv = `
  vec2 skyUv(vec3 direction) {
    return vec2(atan(direction.x, -direction.z) / (2.0 * ${PI}) + 0.5, sqrt(clamp(direction.y, 0.0, 1.0)));
  }
`;

const nightSky = `
  vec3 nightSky(vec3 direction) {
    return mix(vec3(0.026, 0.053, 0.135), vec3(0.0022, 0.0045, 0.023), pow(clamp(direction.y, 0.0, 1.0), 0.5));
  }
`;

/** What everything outdoors is lit by. night goes from 0 on the globe to 1 beside a ship. */
export const skyReflection = `
  uniform sampler2D softSkyMap;
  uniform float skyReady;
  uniform float night;
  ${nightSky}
  ${skyUv}

  vec3 sky(vec3 direction) {
    return mix(nightSky(direction), textureLod(softSkyMap, skyUv(normalize(direction)), 0.0).rgb, skyReady);
  }

  vec3 outdoorLight(float direct) {
    return mix(direct * vec3(1.75, 1.62, 1.42) + vec3(0.26, 0.34, 0.46), direct * vec3(0.27, 0.36, 0.56) + vec3(0.035, 0.055, 0.115), night);
  }
`;

/** Everything the clouds pass in front of, except the stars and the moon itself. */
const clearSky = `
  uniform vec3 moon;
  ${nightSky}

  vec3 clearSky(vec3 direction) {
    float across = dot(direction, normalize(vec3(0.62, 0.38, 0.55)));
    float dust = noise(direction * 5.0) * 0.55 + noise(direction * 13.0) * 0.3 + noise(direction * 31.0) * 0.15;
    float milkyWay = exp(-across * across * 26.0) * smoothstep(0.3, 0.75, dust) * smoothstep(0.02, 0.35, direction.y);
    float mu = max(dot(direction, moon), 0.0);
    return nightSky(direction) + vec3(0.017, 0.020, 0.036) * milkyWay
      + vec3(0.42, 0.55, 0.85) * (0.14 * pow(mu, 700.0) + 0.05 * pow(mu, 60.0) + 0.03 * pow(mu, 9.0));
  }
`;

const driftingClouds = `
  uniform sampler2D clouds;
  uniform sampler2D nextClouds;
  uniform vec2 drift;
  uniform vec2 nextDrift;
  uniform float fade;
  ${skyUv}

  vec4 cloudsFrom(sampler2D map, vec3 direction, vec2 moved) {
    float up = max(direction.y, 0.002);
    vec2 above = direction.xz / up * 2.0 - moved;
    return textureLod(map, skyUv(normalize(vec3(above.x, 2.0, above.y))), 0.0);
  }

  // light from the clouds, then how much of the sky shows through them
  vec4 cloudsAt(vec3 direction) {
    vec4 now = cloudsFrom(clouds, direction, drift);
    return fade > 0.0 ? mix(now, cloudsFrom(nextClouds, direction, nextDrift), fade) : now;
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
  uniform vec3 moon;
  uniform vec3 seed;
  ${noise}
  ${nightSky}

  #define CLOUD_STEPS ${isMobile ? 32 : 64}

  // kilometres
  const float EARTH = 6371.0;
  const float CLOUD_BASE = 1.3;
  const float CLOUD_TOP = 3.4;

  float shellDistance(vec3 origin, vec3 direction, float radius) {
    float b = dot(origin, direction);
    return -b + sqrt(max(b * b - dot(origin, origin) + radius * radius, 0.0));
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
    float distance = near + stride * (0.5 + 0.5 * (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5));
    float mu = dot(direction, moon);
    // keep the moon from being buried
    float gap = 0.55 * smoothstep(0.955, 0.998, mu);
    float phase = mix(forwardScatter(mu, 0.75), forwardScatter(mu, -0.15), 0.6) * 4.0 * ${PI};
    float through = 1.0;
    vec3 light = vec3(0.0);

    for (int i = 0; i < CLOUD_STEPS; i++) {
      vec3 p = direction * distance;
      p.y = length(origin + p) - EARTH;
      float density = max(cloudDensity(p, true) - gap, 0.0);

      if (density > 0.0) {
        float shade = 0.0;
        for (int j = 1; j <= 5; j++) shade += cloudDensity(p + moon * 0.11 * float(j * j) * 0.45, false) * float(j) * 0.1;
        float height = clamp((p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE), 0.0, 1.0);
        float direct = exp(-shade * 5.5) * 0.75 + exp(-shade * 1.2) * 0.25;
        vec3 lit = vec3(0.60, 0.74, 1.0) * 0.15 * phase * direct + mix(vec3(0.014, 0.022, 0.048), vec3(0.036, 0.055, 0.105), height);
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

    gl_FragColor = clouds(direction, nightSky(direction));
  }
`;

const softenFragment = (noise: string) => `
  varying vec2 vUv;
  ${noise}
  ${clearSky}
  ${driftingClouds}

  void main() {
    vec3 color = vec3(0.0);
    for (int x = 0; x < 6; x++) {
      for (int y = 0; y < 6; y++) {
        vec2 uv = vUv + (vec2(float(x), float(y)) - 2.5) / 5.0 * vec2(1.0 / 256.0, 1.0 / 96.0);
        float azimuth = (uv.x - 0.5) * 2.0 * ${PI};
        float up = clamp(uv.y, 0.0, 1.0) * clamp(uv.y, 0.0, 1.0);
        float across = sqrt(max(1.0 - up * up, 0.0));
        vec3 direction = vec3(sin(azimuth) * across, up, -cos(azimuth) * across);
        vec4 cloud = cloudsAt(direction);
        color += clearSky(direction) * cloud.a + cloud.rgb;
      }
    }
    gl_FragColor = vec4(color / 36.0, 1.0);
  }
`;

/**
 * A moonlit sky with volumetric clouds. They are too slow to draw every frame,
 * so they're drawn into a texture a strip per frame, ahead of time while the globe is on screen.
 * The wind then slides that texture along while the clouds' next positions are drawn into another.
 */
export class Sky {
    readonly dome: THREE.Mesh;
    private strip = 0;
    private drawnFirst = false;
    private cycle = 0;
    private clock = 0;
    private softenedAt = 0;
    private readonly seed = new THREE.Vector3();
    private readonly targets: THREE.WebGLRenderTarget[];
    private readonly softTarget: THREE.WebGLRenderTarget;
    private readonly camera = new THREE.Camera();
    private readonly bake: THREE.ShaderMaterial;
    private readonly bakeScene = new THREE.Scene();
    private readonly softenScene = new THREE.Scene();
    private readonly uniforms = {
        moon: { value: new THREE.Vector3() },
        clouds: { value: null as THREE.Texture | null },
        nextClouds: { value: null as THREE.Texture | null },
        drift: { value: new THREE.Vector2() },
        nextDrift: { value: new THREE.Vector2() },
        fade: { value: 0 },
        opacity: { value: 0 },
        skyFromWorld: { value: new THREE.Matrix3() },
        seconds: { value: 0 },
    };

    constructor(private readonly renderer: THREE.WebGLRenderer, noise: string, moon: THREE.Vector3) {
        const options = { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, depthBuffer: false };
        this.targets = [0, 1].map(() => new THREE.WebGLRenderTarget(isMobile ? 2048 : 4096, isMobile ? 512 : 1024, options));
        for (const target of this.targets) target.scissorTest = true;
        this.softTarget = new THREE.WebGLRenderTarget(512, 128, options);
        skyUniforms.softSkyMap.value = this.softTarget.texture;
        this.uniforms.moon.value.copy(moon);

        this.bake = new THREE.ShaderMaterial({
            uniforms: { moon: this.uniforms.moon, seed: { value: new THREE.Vector3() } },
            vertexShader: quadVertex,
            fragmentShader: bakeFragment(noise),
        });
        const soften = new THREE.ShaderMaterial({
            uniforms: this.uniforms,
            vertexShader: quadVertex,
            fragmentShader: softenFragment(noise),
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
                uniforms: this.uniforms,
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
          uniform float opacity;
          uniform mat3 skyFromWorld;
          uniform float seconds;
          ${noise}
          ${clearSky}
          ${driftingClouds}

          // one layer of stars, at most one in each cell of a cube around the sky
          vec3 stars(vec3 direction, float cells, float amount, float pixel) {
            vec3 size = abs(direction);
            float longest = max(size.x, max(size.y, size.z));
            vec3 cube = direction / longest;
            vec2 face = longest == size.x ? cube.yz : longest == size.y ? cube.xz : cube.xy;
            float side = longest == size.x ? sign(cube.x) : longest == size.y ? 2.0 * sign(cube.y) : 3.0 * sign(cube.z);
            vec2 q = face * cells;
            vec2 cell = floor(q) + side * 211.0;
            float luck = hash(cell);
            if (luck > amount) return vec3(0.0);

            vec2 spot = 0.2 + 0.6 * vec2(hash(cell + 17.3), hash(cell + 51.7));
            float away = length(fract(q) - spot) / cells * longest;
            float power = pow(hash(cell + 83.1), 8.0);
            float radius = pixel * mix(0.7, 1.6, power);
            float twinkle = 0.78 + 0.22 * sin(seconds * (1.0 + 2.5 * hash(cell + 5.9)) + luck * 900.0);
            vec3 tint = mix(vec3(1.0, 0.80, 0.62), vec3(0.68, 0.82, 1.0), hash(cell + 29.4));
            return tint * mix(0.22, 1.9, power) * twinkle * (1.0 - smoothstep(radius * 0.4, radius * 1.3, away));
          }

          // color, then how much of the sky behind is hidden
          vec4 moonDisc(vec3 direction, float pixel) {
            const float RADIUS = 0.042;
            vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), moon));
            vec2 q = vec2(dot(direction, right), dot(direction, cross(moon, right))) / RADIUS;
            float out_ = length(q);
            if (out_ > 1.1 || dot(direction, moon) < 0.0) return vec4(0.0);

            vec3 ball = vec3(q, sqrt(max(1.0 - out_ * out_, 0.0)));
            float seas = smoothstep(0.42, 0.66, noise(ball * 2.1 + 3.7) * 0.65 + noise(ball * 5.3) * 0.35);
            float craters = noise(ball * 11.0) * 0.6 + noise(ball * 25.0) * 0.4;
            float shine = mix(0.95, 0.42, seas) * (0.78 + 0.4 * craters) * (0.72 + 0.28 * ball.z);
            shine *= mix(0.03, 1.0, smoothstep(-0.15, 0.3, dot(ball, normalize(vec3(-0.35, 0.25, 0.75)))));
            return vec4(vec3(1.0, 0.95, 0.84) * shine * 1.7, 1.0 - smoothstep(1.0 - pixel / RADIUS, 1.0 + pixel / RADIUS, out_));
          }

          void main() {
            vec3 direction = normalize(skyFromWorld * vDirection);
            direction = normalize(vec3(direction.x, max(direction.y + ${HORIZON_DIP}, 0.0004), direction.z));
            vec4 cloud = cloudsAt(direction);
            float pixel = length(fwidth(vDirection)) * 0.75;
            vec4 disc = moonDisc(direction, pixel);
            vec3 far = stars(direction, 24.0, 0.28, pixel) + stars(direction, 70.0, 0.3, pixel) * 0.3;
            far *= smoothstep(0.0, 0.22, direction.y) * (1.0 - smoothstep(0.985, 0.999, dot(direction, moon)));
            vec3 color = clearSky(direction) * cloud.a + cloud.rgb + mix(far, disc.rgb, disc.a) * cloud.a * cloud.a;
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
        this.strip = this.cycle = this.clock = 0;
        this.drawnFirst = false;
        skyUniforms.skyReady.value = 0;
        this.seed.set(Math.random() * 400, Math.random() * 40, Math.random() * 400);
    }

    /** frame turns the sky's own axes (y up, -z ahead) into world axes. */
    update(frame: THREE.Quaternion, zoom: number, seconds: number) {
        const elapsed = THREE.MathUtils.clamp(seconds - this.uniforms.seconds.value, 0, 0.1);
        this.uniforms.seconds.value = seconds;

        if (!this.drawnFirst) {
            const strips = zoom > 0 ? STRIPS_IN_A_HURRY : 1;
            for (let i = 0; i < strips && this.strip < STRIPS; i++) this.draw(this.cycle, STRIPS);
            if (this.strip === STRIPS) {
                this.drawnFirst = true;
                this.strip = 0;
                this.moveClouds();
                this.soften();
            }
        } else {
            skyUniforms.skyReady.value = Math.min(1, skyUniforms.skyReady.value + 0.06);
            if (this.dome.visible) this.blow(elapsed);
        }

        this.uniforms.skyFromWorld.value.setFromMatrix4(
            new THREE.Matrix4().makeRotationFromQuaternion(frame.clone().invert()),
        );
        this.uniforms.opacity.value = THREE.MathUtils.smoothstep(zoom, 0.6, 0.98) * skyUniforms.skyReady.value;
        this.dome.visible = this.uniforms.opacity.value > 0;
    }

    private blow(elapsed: number) {
        this.clock += elapsed;
        const due = Math.min(this.clock / CYCLE / DRAWN_BY, 1) * THIN_STRIPS;
        for (let i = 0; i < 4 && this.strip < due; i++) this.draw(this.cycle + 1, THIN_STRIPS);
        if (this.strip < THIN_STRIPS) this.clock = Math.min(this.clock, CYCLE * FADE_FROM);

        if (this.clock >= CYCLE) {
            this.clock -= CYCLE;
            this.cycle++;
            this.strip = 0;
        }
        this.moveClouds();
        if (Math.abs(this.uniforms.seconds.value - this.softenedAt) > 0.3) this.soften();
    }

    private moveClouds() {
        const { clouds, nextClouds, drift, nextDrift, fade } = this.uniforms;
        clouds.value = this.targets[this.cycle % 2].texture;
        nextClouds.value = this.targets[(this.cycle + 1) % 2].texture;
        drift.value.copy(WIND).multiplyScalar(this.clock - CYCLE * MIDDLE);
        nextDrift.value.copy(WIND).multiplyScalar(this.clock - CYCLE * (1 + MIDDLE));
        fade.value = THREE.MathUtils.smoothstep(this.clock / CYCLE, FADE_FROM, 1);
    }

    /** Draws one strip of the clouds as they will be in the middle of a cycle. */
    private draw(cycle: number, strips: number) {
        const target = this.targets[cycle % 2];
        const left = Math.floor((this.strip * target.width) / strips);
        const right = Math.floor(((this.strip + 1) * target.width) / strips);
        const blown = CYCLE * (cycle + MIDDLE);
        this.bake.uniforms.seed.value.set(this.seed.x - WIND.x * blown, this.seed.y, this.seed.z - WIND.y * blown);
        target.scissor.set(left, 0, right - left, target.height);
        this.renderer.setRenderTarget(target);
        this.renderer.render(this.bakeScene, this.camera);
        this.renderer.setRenderTarget(null);
        this.strip++;
    }

    private soften() {
        this.softenedAt = this.uniforms.seconds.value;
        this.renderer.setRenderTarget(this.softTarget);
        this.renderer.render(this.softenScene, this.camera);
        this.renderer.setRenderTarget(null);
    }
}
