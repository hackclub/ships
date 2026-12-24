import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { isMobile } from "./device";
import { climate, drawInto, landLookup, perlin } from "./gpu";
import { direction, islandShape, volcano } from "./islands";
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
// plants closer than this are drawn in full
const NEARBY = 0.15;

const kinds = ["conifer", "broadleaf", "palm", "cactus", "lighthouse"] as const;
type Kind = (typeof kinds)[number];

interface Plant {
    spot: THREE.Vector3;
    /** height above the sea, before it is exaggerated */
    ground: number;
    size: number;
    spin: number;
}

const LEAF = -1;
const LAMP = 1;

/** The last number of the paint is LEAF, LAMP or 0 for anything plain. */
function part(geometry: THREE.BufferGeometry, color: number, finish = 0, shade?: (point: THREE.Vector3) => number): THREE.BufferGeometry {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.deleteAttribute("uv");
    const positions = flat.getAttribute("position");
    const { r, g, b } = new THREE.Color(color);
    const point = new THREE.Vector3();
    const paint = Array.from({ length: positions.count }, (_, i) => {
        const light = shade?.(point.fromBufferAttribute(positions, i)) ?? 1;
        return [r * light, g * light, b * light, finish];
    });
    flat.setAttribute("paint", new THREE.Float32BufferAttribute(paint.flat(), 4));
    return flat;
}

function reshape(geometry: THREE.BufferGeometry, move: (point: THREE.Vector3) => void): THREE.BufferGeometry {
    geometry.deleteAttribute("uv");
    geometry.deleteAttribute("normal");
    const smooth = mergeVertices(geometry);
    const positions = smooth.getAttribute("position");
    const point = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
        move(point.fromBufferAttribute(positions, i));
        positions.setXYZ(i, point.x, point.y, point.z);
    }
    smooth.computeVertexNormals();
    return smooth;
}

const { lerp, smoothstep } = THREE.MathUtils;

const trunk = (height: number, width: number, sides: number) =>
    part(new THREE.CylinderGeometry(width * 0.6, width, height, sides, 1, true).translate(0, height / 2, 0), 0x6b4527);

/** A skirt of branches whose tips droop. */
function skirt(bottom: number, height: number, radius: number, points: number, turn: number, color: number): THREE.BufferGeometry {
    const cone = reshape(new THREE.ConeGeometry(radius, height, points * 2, points > 8 ? 3 : 1, true), (point) => {
        const out = Math.hypot(point.x, point.z) / radius;
        const angle = Math.atan2(point.x, point.z);
        const tip = 0.5 + 0.5 * Math.cos(angle * points);
        const uneven = 1 + 0.09 * Math.sin(angle * 3 + turn * 5);
        const reach = lerp(1, lerp(0.72, 1.08, tip) * uneven, out);
        point.x *= reach;
        point.z *= reach;
        point.y -= height * (0.16 * tip * out * out - 0.12 * Math.sin(out * Math.PI));
    });
    cone.rotateY(turn).translate(0, bottom + height / 2, 0);
    return part(cone, color, LEAF, ({ x, z }) => lerp(0.5, 1.25, Math.min(Math.hypot(x, z) / radius, 1)));
}

function conifer(tiers: number, points: number, sides: number): THREE.BufferGeometry[] {
    const skirts = Array.from({ length: tiers }, (_, i) => {
        const up = i / tiers;
        const height = lerp(0.42, 0.3, up) * (tiers < 5 ? 1.35 : 1);
        return skirt(lerp(0.16, 0.98, up) - 0.02, height, lerp(0.34, 0.07, up ** 0.9), points, i * 1.9, i % 2 ? 0x37784a : 0x2f6b3d);
    });
    return [trunk(0.4, 0.05, sides), ...skirts];
}

function clump(x: number, y: number, z: number, radius: number, detail: number, color: number): THREE.BufferGeometry {
    const seed = x * 31 + y * 17 + z * 23;
    const ball = reshape(new THREE.IcosahedronGeometry(radius, detail), (point) => {
        const { x: a, y: b, z: c } = point.clone().divideScalar(radius);
        const lumps = Math.sin(a * 5 + seed) * Math.sin(b * 5.6 + seed * 2) * Math.sin(c * 5.3 - seed);
        const fine = detail > 2 ? Math.sin(a * 13 - seed) * Math.sin(b * 12 + seed) * Math.sin(c * 14 + seed) : 0;
        point.multiplyScalar(1 + 0.2 * lumps + 0.09 * fine);
        point.y *= 0.82;
    });
    return part(ball.translate(x, y, z), color, LEAF, (point) => lerp(0.5, 1.2, smoothstep(point.y, 0.3, 0.95)));
}

const crown: [number, number, number, number][] = [
    [0, 0.72, 0, 0.27], [0.2, 0.56, 0.08, 0.2], [-0.17, 0.58, 0.13, 0.2],
    [-0.08, 0.55, -0.2, 0.2], [0.13, 0.7, -0.13, 0.19], [0.03, 0.52, 0.22, 0.17],
];
const broadleaf = (clumps: number, detail: number, sides: number) => [
    trunk(0.55, 0.055, sides),
    ...crown.slice(0, clumps).map(([x, y, z, radius], i) => clump(x, y, z, radius * (clumps < 4 ? 1.12 : 1), detail, i % 2 ? 0x357a2f : 0x3f8a34)),
];

/** A leaf folded along its middle that arches up and then hangs. */
function frond(turn: number, length: number, steps: number): THREE.BufferGeometry {
    const row = (i: number) => {
        const along = i / steps;
        const width = 0.095 * Math.sin(Math.PI * Math.min(along * 0.92 + 0.08, 1)) * (steps > 4 && i % 2 ? 0.62 : 1);
        const rise = 0.42 * along - 0.85 * along * along;
        const out = length * along * (1 - 0.18 * along);
        return { middle: [out, rise * length, 0], left: [out + 0.03, rise * length - width * 0.55, width], right: [out + 0.03, rise * length - width * 0.55, -width] };
    };
    const points: number[][] = [];
    for (let i = 0; i < steps; i++) {
        const [a, b] = [row(i), row(i + 1)];
        points.push(a.middle, a.left, b.middle, a.left, b.left, b.middle);
        points.push(a.middle, b.middle, a.right, a.right, b.middle, b.right);
    }
    const leaf = new THREE.BufferGeometry();
    leaf.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
    leaf.computeVertexNormals();
    return part(leaf.rotateY(turn).translate(0.1, 0.95, 0), 0x4f9a35, 0, ({ x, z }) => lerp(0.6, 1.15, Math.min(Math.hypot(x - 0.1, z) * 2, 1)));
}

function palm(fronds: number, steps: number, sides: number): THREE.BufferGeometry[] {
    const rings = steps * 3;
    const stem = reshape(new THREE.CylinderGeometry(0.03, 0.055, 0.96, sides, rings, true).translate(0, 0.48, 0), (point) => {
        const ringed = steps > 4 ? 1 + 0.12 * (Math.round((point.y / 0.96) * rings) % 2) : 1;
        point.x = point.x * ringed + 0.1 * point.y * point.y;
        point.z *= ringed;
    });
    return [
        part(stem, 0x9a7548),
        ...Array.from({ length: fronds }, (_, i) => frond((i / fronds) * Math.PI * 2 + (i % 2) * 0.2, 0.62 - (i % 3) * 0.07, steps)),
    ];
}

function cactus(sides: number, caps: number): THREE.BufferGeometry[] {
    const limb = (radius: number, height: number) =>
        reshape(new THREE.CapsuleGeometry(radius, height, caps, sides), (point) => {
            const rib = sides > 8 ? 1 + 0.1 * Math.cos(Math.atan2(point.x, point.z) * (sides / 2)) : 1;
            point.x *= rib;
            point.z *= rib;
        });
    const green = 0x4b8a4a;
    const elbow = (side: number, y: number) =>
        part(new THREE.TorusGeometry(0.1, 0.05, Math.max(caps * 2, 5), caps * 2, Math.PI / 2).rotateZ(-Math.PI / 2).translate(0.11, y + 0.1, 0).rotateY(side > 0 ? 0 : Math.PI), green);
    return [
        part(limb(0.09, 0.66).translate(0, 0.4, 0), green),
        elbow(1, 0.3),
        part(limb(0.05, 0.2).translate(0.21, 0.5, 0), green),
        elbow(-1, 0.22),
        part(limb(0.05, 0.14).translate(-0.21, 0.39, 0), green),
    ];
}

function lighthouse(): THREE.BufferGeometry[] {
    const [white, red, iron, stone] = [0xffffff, 0xec3750, 0x2b2f3a, 0x8d8a84];
    const SIDES = 40;
    const width = (y: number) => 0.105 + 0.075 * (1 - y / 1.3) ** 1.6;
    const tube = (top: number, bottom: number, height: number, y: number, open = false) =>
        new THREE.CylinderGeometry(top, bottom, height, SIDES, 1, open).translate(0, y + height / 2, 0);
    const onWall = (geometry: THREE.BufferGeometry, y: number, turn: number) =>
        geometry.translate(0, y, width(y)).rotateY(turn);

    const bands = Array.from({ length: 5 }, (_, i) => {
        const band = new THREE.LatheGeometry(
            Array.from({ length: 5 }, (_, step) => (i + step / 4) * 0.26).map((y) => new THREE.Vector2(width(y), y)),
            SIDES,
        );
        return part(band, i % 2 ? red : white);
    });
    const windows = [0.45, 0.72, 0.98].map((y, i) =>
        part(onWall(new THREE.CapsuleGeometry(0.016, 0.035, 4, 10).scale(1, 1, 0.5), y, i * 2.1), iron),
    );
    const posts = Array.from({ length: 16 }, (_, i) =>
        part(new THREE.CylinderGeometry(0.004, 0.004, 0.09, 5, 1, true).translate(0.16, 1.385, 0).rotateY((i / 16) * Math.PI * 2), iron),
    );
    const rails = [1.385, 1.43].map((y) => part(new THREE.TorusGeometry(0.16, 0.005, 5, SIDES).rotateX(Math.PI / 2).translate(0, y, 0), iron));
    const bars = Array.from({ length: 8 }, (_, i) =>
        part(new THREE.CylinderGeometry(0.004, 0.004, 0.17, 5, 1, true).translate(0.083, 1.425, 0).rotateY((i / 8) * Math.PI * 2), iron),
    );
    const dome = new THREE.SphereGeometry(0.112, SIDES, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1).translate(0, 1.52, 0);

    return [
        part(tube(0.2, 0.22, 0.14, -0.08), stone),
        ...bands,
        part(onWall(new THREE.CapsuleGeometry(0.036, 0.09, 4, 12).scale(1, 1, 0.45), 0.14, 0.5), iron),
        ...windows,
        part(tube(0.165, 0.108, 0.045, 1.275), iron),
        part(tube(0.172, 0.172, 0.02, 1.32), iron),
        ...posts,
        ...rails,
        part(tube(0.078, 0.078, 0.17, 1.34, true), 0xffd873, LAMP),
        ...bars,
        part(tube(0.118, 0.118, 0.018, 1.505), iron),
        part(dome, red),
        part(new THREE.SphereGeometry(0.018, 12, 8).translate(0, 1.63, 0), iron),
        part(new THREE.CylinderGeometry(0.003, 0.004, 0.1, 5).translate(0, 1.68, 0), iron),
    ];
}

/** Each plant from afar, then from nearby. */
const models: Record<Kind, (() => THREE.BufferGeometry[])[]> = {
    conifer: [() => conifer(3, 5, 5), () => conifer(8, 11, 10)],
    broadleaf: [() => broadleaf(2, 1, 5), () => broadleaf(6, isMobile ? 3 : 5, 10)],
    palm: [() => palm(7, 3, 5), () => palm(11, 12, 10)],
    cactus: [() => cactus(6, 2), () => cactus(20, 6)],
    lighthouse: [lighthouse],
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

/** Skips every plant that hidden, a GLSL condition, is true for. */
function plantMaterial(uniforms: Record<string, THREE.IUniform>, hidden: string): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms,
        side: THREE.DoubleSide,
        vertexShader: `
      ${standing}
      uniform mat4 seaFromPlanet;
      uniform vec4 nearby;
      attribute vec4 paint;
      varying vec4 vPaint;
      varying vec3 vModel;
      varying vec3 vNormal;
      varying vec3 vSea;

      void main() {
        bool close = distance(spot, nearby.xyz) < nearby.w;
        if (${hidden}) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          return;
        }
        float s = sin(build.z);
        float c = cos(build.z);
        mat3 upright = uprightAt(spot) * mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
        float ground = 1.0 + build.x * planetAmplitude;
        // roots reach down so nothing floats on a slope
        vec3 point = position - vec3(0.0, 0.05, 0.0);
        vec3 raised = spot * ground + upright * point * build.y * plantSize;
        vNormal = upright * normal;
        vModel = position + build.z;
        vPaint = paint;
        ${hidden === "false" ? "" : "vPaint.rgb *= 0.38 + 0.3 * fract(build.z * 7.0);"}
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
      varying vec3 vModel;
      varying vec3 vNormal;
      varying vec3 vSea;
      ${perlin}
      ${skyReflection}

      float leaves(vec3 p) { return noise(p * 26.0) * 0.6 + noise(p * 61.0) * 0.4; }

      void main() {
        vec3 normal = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 paint = vPaint.rgb;
        if (vPaint.a < 0.0) {
          float leaf = leaves(vModel);
          vec3 lean = vec3(leaves(vModel + vec3(0.012, 0.0, 0.0)), leaves(vModel + vec3(0.0, 0.012, 0.0)), leaves(vModel + vec3(0.0, 0.0, 0.012))) - leaf;
          normal = normalize(normal - lean * 1.6);
          paint *= 0.5 + leaf;
        } else {
          paint *= 0.9 + 0.2 * noise(vModel * vec3(34.0, 9.0, 34.0));
        }
        float sunlight = max(dot(normal, sunOnPlanet) * 0.75 + 0.25, 0.0);
        vec3 color = paint * (sunlight * vec3(1.75, 1.62, 1.42) + vec3(0.26, 0.34, 0.46));
        color += vPaint.rgb * max(vPaint.a, 0.0) * (1.5 + 2.5 * pow(0.5 + 0.5 * sin(seconds * 2.2), 6.0));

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
    const puffs = Array.from({ length: PUFFS }, (_, i) => [...direction(volcano).toArray(), i / PUFFS, i]);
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

function plantMesh(model: THREE.BufferGeometry, material: THREE.ShaderMaterial, count: number) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = model.index;
    for (const name of ["position", "normal", "paint"]) geometry.setAttribute(name, model.getAttribute(name));
    const data = new THREE.InstancedInterleavedBuffer(new Float32Array(count * 6), 6);
    geometry.setAttribute("spot", new THREE.InterleavedBufferAttribute(data, 3, 0));
    geometry.setAttribute("build", new THREE.InterleavedBufferAttribute(data, 3, 3));
    geometry.instanceCount = 0;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;

    const plant = (plants: Plant[], tall: number) => {
        plants.forEach(({ spot, ground, size, spin }, i) => {
            (data.array as Float32Array).set([spot.x, spot.y, spot.z, ground, size * tall, spin], i * 6);
        });
        data.clearUpdateRanges();
        data.addUpdateRange(0, plants.length * 6);
        data.needsUpdate = true;
        geometry.instanceCount = plants.length;
        mesh.visible = plants.length > 0;
    };
    return { mesh, plant };
}

/** Trees, cacti and lighthouses on the land, and smoke over the volcano. */
export class Flora {
    readonly group = new THREE.Group();
    private readonly uniforms: Record<string, THREE.IUniform>;
    private readonly regions: { center: THREE.Vector3; meshes: THREE.Mesh[] }[];
    private readonly nearby: { plants: Plant[]; tall: number; plant: (plants: Plant[], tall: number) => void }[] = [];
    private readonly middle = new THREE.Vector4();

    constructor(renderer: THREE.WebGLRenderer, planetUniforms: Record<string, THREE.IUniform>) {
        this.uniforms = { ...planetUniforms, plantSize: { value: 0 }, nearby: { value: this.middle } };
        const [afar, detailed, always] = ["close", "!close", "false"].map((hidden) => plantMaterial(this.uniforms, hidden));
        const found = survey(renderer, planetUniforms.landMap);
        const golden = Math.PI * (3 - Math.sqrt(5));
        this.regions = Array.from({ length: REGIONS }, (_, i) => {
            const y = 1 - (2 * i + 1) / REGIONS;
            const across = Math.sqrt(1 - y * y);
            return { center: new THREE.Vector3(Math.cos(golden * i) * across, y, Math.sin(golden * i) * across), meshes: [] };
        });

        for (const kind of kinds) {
            const plants = found[kind];
            const tall = tallness[kind];
            const [simple, full] = models[kind].map((model) => mergeVertices(mergeGeometries(model())));
            const members = new Map<(typeof this.regions)[number], Plant[]>();
            for (const plant of plants) {
                const home = this.regions.reduce((a, b) => (plant.spot.dot(b.center) > plant.spot.dot(a.center) ? b : a));
                if (!members.has(home)) members.set(home, []);
                members.get(home)!.push(plant);
            }
            for (const [region, locals] of members) {
                const { mesh, plant } = plantMesh(simple, full ? afar : always, locals.length);
                plant(locals, tall);
                region.meshes.push(mesh);
                this.group.add(mesh);
            }
            if (full) {
                const { mesh, plant } = plantMesh(full, detailed, plants.length);
                this.nearby.push({ plants, tall, plant });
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
        this.detail(zoom > 0.92 ? NEARBY : 0, eye.clone().normalize());
    }

    private detail(reach: number, below: THREE.Vector3) {
        const { x, y, z, w } = this.middle;
        if (w === reach && (reach === 0 || below.distanceTo(new THREE.Vector3(x, y, z)) < NEARBY * 0.1)) return;

        this.middle.set(below.x, below.y, below.z, reach);
        for (const { plants, tall, plant } of this.nearby) {
            plant(reach > 0 ? plants.filter(({ spot }) => spot.distanceTo(below) < reach * 1.01) : [], tall);
        }
    }
}
