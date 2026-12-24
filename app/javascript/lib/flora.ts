import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { isMobile } from "./device";
import { climate, drawInto, landLookup, perlin } from "./gpu";
import { direction, islandShape, volcanoes } from "./islands";
import { SEA_UNIT } from "./sea";
import { skyReflection } from "./sky";

const SIDE = isMobile ? 220 : 380;
const LIGHTHOUSES = 16;
const LIGHTHOUSE_SPACING = 0.32;
const PUFFS = 26;
const REGIONS = 48;
// the farthest a thing can be from the middle of its region
const REGION_SIZE = 0.32;
// how far over the horizon the tallest land still shows
const HORIZON = 0.45;

const kinds = ["conifer", "broadleaf", "palm", "cactus", "lighthouse"] as const;
type Kind = (typeof kinds)[number];

interface Plant {
    spot: THREE.Vector3;
    /** height above the sea, before it is exaggerated */
    ground: number;
    size: number;
    spin: number;
}

function part(geometry: THREE.BufferGeometry, color: number, glow = 0): THREE.BufferGeometry {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.computeVertexNormals();
    flat.deleteAttribute("uv");
    const count = flat.getAttribute("position").count;
    const { r, g, b } = new THREE.Color(color);
    flat.setAttribute("paint", new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b, glow]).flat(), 4));
    return flat;
}

const trunk = (height: number, width: number, color = 0x6b4527) =>
    part(new THREE.CylinderGeometry(width * 0.7, width, height, 5, 1, true).translate(0, height / 2, 0), color);

function frond(turn: number): THREE.BufferGeometry {
    const leaf = new THREE.BufferGeometry();
    const points = [
        [0, 0, 0], [0.3, 0.1, 0.11], [0.3, 0.1, -0.11],
        [0.3, 0.1, 0.11], [0.62, -0.12, 0], [0.3, 0.1, -0.11],
    ];
    leaf.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
    return part(leaf.rotateY(turn).translate(0.1, 0.92, 0), 0x4f9a35);
}

const models: Record<Kind, () => THREE.BufferGeometry[]> = {
    conifer: () => [
        trunk(0.25, 0.07),
        part(new THREE.ConeGeometry(0.34, 0.6, 6, 1, true).translate(0, 0.48, 0), 0x2c6239),
        part(new THREE.ConeGeometry(0.24, 0.5, 6, 1, true).translate(0, 0.8, 0), 0x37784a),
    ],
    broadleaf: () => [
        trunk(0.4, 0.07),
        part(new THREE.IcosahedronGeometry(0.33, 0).scale(1, 0.85, 1).translate(0, 0.62, 0), 0x3f8a34),
        part(new THREE.IcosahedronGeometry(0.22, 0).translate(0.2, 0.48, 0.1), 0x357a2f),
    ],
    palm: () => [
        part(new THREE.CylinderGeometry(0.035, 0.06, 0.95, 5, 1, true).translate(0, 0.47, 0).applyMatrix4(new THREE.Matrix4().makeShear(0.1, 0, 0, 0, 0, 0)), 0x9a7548),
        ...Array.from({ length: 6 }, (_, i) => frond((i / 6) * Math.PI * 2)),
    ],
    cactus: () => [
        part(new THREE.CylinderGeometry(0.09, 0.1, 0.8, 6).translate(0, 0.4, 0), 0x4b8a4a),
        part(new THREE.CylinderGeometry(0.055, 0.055, 0.32, 5).translate(0.22, 0.5, 0), 0x4b8a4a),
        part(new THREE.CylinderGeometry(0.055, 0.055, 0.26, 5).translate(-0.21, 0.38, 0), 0x4b8a4a),
        part(new THREE.BoxGeometry(0.42, 0.08, 0.08).translate(0, 0.33, 0), 0x4b8a4a),
    ],
    lighthouse: () => [
        ...Array.from({ length: 5 }, (_, i) => {
            const width = (step: number) => 0.17 - step * 0.014;
            return part(
                new THREE.CylinderGeometry(width(i + 1), width(i), 0.26, 10, 1, true).translate(0, 0.13 + i * 0.26, 0),
                i % 2 ? 0xec3750 : 0xffffff,
            );
        }),
        part(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 10).translate(0, 1.32, 0), 0x2b2f3a),
        part(new THREE.CylinderGeometry(0.075, 0.075, 0.15, 8, 1, true).translate(0, 1.41, 0), 0xffd873, 1),
        part(new THREE.ConeGeometry(0.13, 0.14, 10).translate(0, 1.55, 0), 0xec3750),
    ],
};

const tallness: Record<Kind, number> = { conifer: 1, broadleaf: 0.95, palm: 1.05, cactus: 0.62, lighthouse: 1.7 };

/** Asks the GPU what grows where, because the land only exists as shader noise. */
function survey(renderer: THREE.WebGLRenderer, landMap: THREE.IUniform): Record<Kind, Plant[]> {
    const count = SIDE * SIDE;
    const golden = Math.PI * (3 - Math.sqrt(5));
    const random = (i: number, salt: number) => {
        const n = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
        return n - Math.floor(n);
    };
    const spots = Array.from({ length: count }, (_, i) => {
        const y = 1 - (2 * i + 1) / count;
        const around = golden * i;
        const across = Math.sqrt(1 - y * y);
        const jitter = new THREE.Vector3(random(i, 1) - 0.5, random(i, 2) - 0.5, random(i, 3) - 0.5);
        return new THREE.Vector3(Math.cos(around) * across, y, Math.sin(around) * across)
            .addScaledVector(jitter, 2.6 / SIDE)
            .normalize();
    });
    const data = new Float32Array(count * 4);
    spots.forEach((spot, i) => spot.toArray(data, i * 4));
    const spotMap = new THREE.DataTexture(data, SIDE, SIDE, THREE.RGBAFormat, THREE.FloatType);
    spotMap.needsUpdate = true;

    // heights on the left half, what the place is like on the right
    const target = new THREE.WebGLRenderTarget(SIDE * 2, SIDE, { depthBuffer: false });
    const pixels = new Uint8Array(count * 8);
    drawInto(
        renderer,
        target,
        `
      varying vec2 vUv;
      uniform sampler2D spotMap;
      ${perlin}
      ${landLookup}
      ${islandShape}
      ${climate}
      vec2 pack(float n) { return vec2(floor(n * 255.0) / 255.0, fract(n * 255.0)); }

      void main() {
        vec3 p = texture2D(spotMap, vec2(fract(vUv.x * 2.0), vUv.y)).xyz;
        vec4 land = landAt(p);
        if (vUv.x < 0.5) {
          gl_FragColor = vec4(pack(max(land.x, 0.0)), 0.0, 1.0);
          return;
        }
        vec2 weather = climateAt(p, land.w);
        float cone = volcanoAt(p);
        float rain = weather.y + 0.3 * (1.0 - smoothstep(0.45, 0.8, cone));
        float open = step(0.008, riverAt(p)) * step(0.4, cone) * (1.0 - smoothstep(0.35, 0.6, length(land.yz) * 1.5));
        gl_FragColor = vec4(weather.x - max(land.x, 0.0) * 4.0, rain, open, 1.0);
      }
    `,
        { spotMap: { value: spotMap }, landMap },
    );
    renderer.readRenderTargetPixels(target, 0, 0, SIDE * 2, SIDE, pixels);
    target.dispose();
    spotMap.dispose();

    const found = Object.fromEntries(kinds.map((kind) => [kind, []])) as unknown as Record<Kind, Plant[]>;
    spots.forEach((spot, i) => {
        const texel = (Math.floor(i / SIDE) * SIDE * 2 + (i % SIDE)) * 4;
        const ground = (pixels[texel] + pixels[texel + 1] / 255) / 255;
        if (ground < 0.0015) return;

        const [warmth, rain, open] = [0, 1, 2].map((channel) => pixels[texel + SIDE * 4 + channel] / 255);
        const plant = { spot, ground, size: 0.75 + random(i, 4) * 0.5, spin: random(i, 5) * Math.PI * 2 };
        const luck = random(i, 6);
        const shore = ground < 0.006;

        if (shore && warmth > 0.3 && found.lighthouse.length < LIGHTHOUSES) {
            if (found.lighthouse.every((other) => other.spot.distanceTo(spot) > LIGHTHOUSE_SPACING)) {
                found.lighthouse.push({ ...plant, size: 1 });
                return;
            }
        }
        if (luck > open || warmth < 0.17) return;
        if (shore) {
            if (warmth > 0.56 && luck < 0.6) found.palm.push(plant);
        } else if (warmth > 0.58) {
            if (rain > 0.5) found[luck < 0.12 ? "palm" : "broadleaf"].push(plant);
            else if (rain > 0.38 ? luck < 0.12 : luck < 0.1) found[rain > 0.38 ? "broadleaf" : "cactus"].push(plant);
        } else if (rain > 0.47 || luck < 0.12) {
            found[warmth < 0.42 ? "conifer" : "broadleaf"].push(plant);
        }
    });
    return found;
}

const standing = `
  uniform float planetAmplitude;
  uniform float plantSize;
  attribute vec3 spot;
  attribute vec3 build;

  // y is up, away from the planet
  mat3 uprightAt(vec3 up) {
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0001), up));
    return mat3(east, up, cross(east, up));
  }
`;

function plantMaterial(uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms,
        side: THREE.DoubleSide,
        vertexShader: `
      ${standing}
      uniform mat4 seaFromPlanet;
      attribute vec4 paint;
      varying vec4 vPaint;
      varying vec3 vNormal;
      varying vec3 vSea;

      void main() {
        float s = sin(build.z);
        float c = cos(build.z);
        mat3 upright = uprightAt(spot) * mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
        float ground = 1.0 + build.x * planetAmplitude;
        // roots reach down so nothing floats on a slope
        vec3 point = position - vec3(0.0, 0.05, 0.0);
        vec3 raised = spot * ground + upright * point * build.y * plantSize;
        vNormal = upright * normal;
        vPaint = vec4(paint.rgb * (0.38 + 0.3 * fract(build.z * 7.0)), paint.a);
        if (paint.a > 0.0 || paint.r > 0.8) vPaint.rgb = paint.rgb;
        vSea = (seaFromPlanet * vec4(raised, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(raised, 1.0);
      }
    `,
        fragmentShader: `
      uniform vec3 sunOnPlanet;
      uniform vec3 seaCamera;
      uniform float closeUp;
      uniform float seconds;
      varying vec4 vPaint;
      varying vec3 vNormal;
      varying vec3 vSea;
      ${skyReflection}

      void main() {
        vec3 normal = normalize(vNormal);
        float sunlight = max(dot(normal, sunOnPlanet) * 0.75 + 0.25, 0.0);
        vec3 color = vPaint.rgb * (sunlight * vec3(1.75, 1.62, 1.42) + vec3(0.26, 0.34, 0.46));
        color += vPaint.rgb * vPaint.a * (1.5 + 2.5 * pow(0.5 + 0.5 * sin(seconds * 2.2), 6.0));

        vec3 away = vSea - seaCamera;
        float range = length(away);
        color = mix(color, sky(normalize(vec3(away.x, 0.015 * range, away.z))), closeUp * 0.6 * smoothstep(12.0, 90.0, range) * (1.0 - smoothstep(0.3, 0.7, -away.y / range)));
        gl_FragColor = vec4(pow(1.0 - exp(-color * 1.5), vec3(1.0 / 2.2)), 1.0);
      }
    `,
    });
}

function smokeMesh(noise: string, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
    const geometry = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    const puffs = volcanoes.flatMap((volcano, v) =>
        Array.from({ length: PUFFS }, (_, i) => [...direction(volcano).toArray(), i / PUFFS + v * 0.37, v * 10 + i]),
    );
    const puffData = new THREE.InstancedInterleavedBuffer(new Float32Array(puffs.flat()), 5);
    geometry.setAttribute("spot", new THREE.InterleavedBufferAttribute(puffData, 3, 0));
    geometry.setAttribute("puff", new THREE.InterleavedBufferAttribute(puffData, 2, 3));
    geometry.instanceCount = puffs.length;

    const material = new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
      uniform float planetAmplitude;
      uniform float seconds;
      attribute vec3 spot;
      attribute vec2 puff;
      varying vec2 vCorner;
      varying float vAge;
      varying float vSeed;

      void main() {
        vAge = fract(seconds * 0.035 + puff.x);
        vSeed = puff.y;
        vCorner = position.xy;
        vec3 wind = normalize(cross(vec3(0.2, 1.0, 0.0), spot));
        vec3 sway = vec3(sin(puff.y * 5.1), sin(puff.y * 3.7), sin(puff.y * 7.3)) * 0.012;
        vec3 center = spot * (1.0 + 0.028 * planetAmplitude + 0.13 * sqrt(vAge)) + wind * 0.13 * vAge * vAge + sway * (0.3 + vAge);
        vec4 eye = modelViewMatrix * vec4(center, 1.0);
        eye.xy += position.xy * mix(0.012, 0.05, vAge);
        gl_Position = projectionMatrix * eye;
      }
    `,
        fragmentShader: `
      ${noise}
      varying vec2 vCorner;
      varying float vAge;
      varying float vSeed;

      void main() {
        float billow = noise(vCorner * 2.2 + vSeed * 3.1) * 0.65 + noise(vCorner * 5.0 + vSeed) * 0.35;
        float cover = (1.0 - smoothstep(0.25, 1.0, length(vCorner) + (billow - 0.5) * 0.7)) * smoothstep(0.0, 0.08, vAge) * pow(1.0 - vAge, 1.3);
        vec3 color = mix(vec3(0.30, 0.27, 0.28), vec3(0.74, 0.74, 0.78), clamp(vAge * 1.2 + billow * 0.35 + vCorner.y * 0.12, 0.0, 1.0));
        color += vec3(0.75, 0.25, 0.04) * pow(1.0 - vAge, 14.0);
        gl_FragColor = vec4(color, cover * 0.5);
      }
    `,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    return mesh;
}

/** Trees, cacti and lighthouses on the land, and smoke over the volcanoes. */
export class Flora {
    readonly group = new THREE.Group();
    private readonly uniforms: Record<string, THREE.IUniform>;
    private readonly regions: { center: THREE.Vector3; meshes: THREE.Mesh[] }[];

    constructor(renderer: THREE.WebGLRenderer, planetUniforms: Record<string, THREE.IUniform>) {
        this.uniforms = { ...planetUniforms, plantSize: { value: 0 } };
        const material = plantMaterial(this.uniforms);
        const found = survey(renderer, planetUniforms.landMap);
        const golden = Math.PI * (3 - Math.sqrt(5));
        this.regions = Array.from({ length: REGIONS }, (_, i) => {
            const y = 1 - (2 * i + 1) / REGIONS;
            const across = Math.sqrt(1 - y * y);
            return { center: new THREE.Vector3(Math.cos(golden * i) * across, y, Math.sin(golden * i) * across), meshes: [] };
        });

        for (const kind of kinds) {
            const model = mergeGeometries(models[kind]());
            const members = new Map<(typeof this.regions)[number], Plant[]>();
            for (const plant of found[kind]) {
                const home = this.regions.reduce((a, b) => (plant.spot.dot(b.center) > plant.spot.dot(a.center) ? b : a));
                members.set(home, [...(members.get(home) ?? []), plant]);
            }
            for (const [region, plants] of members) {
                const geometry = new THREE.InstancedBufferGeometry();
                for (const name of ["position", "normal", "paint"]) geometry.setAttribute(name, model.getAttribute(name));
                const build = plants.flatMap(({ ground, size, spin }) => [ground, size * tallness[kind], spin]);
                geometry.setAttribute("spot", new THREE.InstancedBufferAttribute(new Float32Array(plants.flatMap(({ spot }) => spot.toArray())), 3));
                geometry.setAttribute("build", new THREE.InstancedBufferAttribute(new Float32Array(build), 3));
                geometry.instanceCount = plants.length;
                const mesh = new THREE.Mesh(geometry, material);
                mesh.frustumCulled = false;
                region.meshes.push(mesh);
                this.group.add(mesh);
            }
        }
        this.group.add(smokeMesh(perlin, this.uniforms));
    }

    /** eye is in the planet's own space. */
    update(zoom: number, eye: THREE.Vector3) {
        this.uniforms.plantSize.value = THREE.MathUtils.lerp(0.021, SEA_UNIT * 3.2, zoom);
        const horizon = Math.acos(1 / Math.max(eye.length(), 1)) + HORIZON + REGION_SIZE;
        for (const { center, meshes } of this.regions) {
            const visible = eye.angleTo(center) < horizon;
            for (const mesh of meshes) mesh.visible = visible;
        }
    }
}
