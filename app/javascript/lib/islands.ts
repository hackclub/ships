import * as THREE from "three";

interface Island {
    latitude: number;
    longitude: number;
    /** on a planet with a radius of 1 */
    radius: number;
}

const at = (latitude: number, longitude: number, radius: number): Island => ({ latitude, longitude, radius });

const islands = [
    at(0.42, 1.95, 0.46),
    at(-0.3, 2.85, 0.4),
    at(0.62, 3.8, 0.46),
    at(-0.42, 4.5, 0.44),
    at(-0.75, 1.7, 0.36),
    at(0.08, 3.45, 0.26),
    at(0.3, 5.1, 0.3),
];

export const volcano = at(0.1, 4.3, 0.33);

const atolls = [
    at(0.02, 2.05, 0.06),
    at(-0.4, 2.2, 0.075),
    at(0.28, 3.0, 0.07),
    at(-0.12, 3.85, 0.065),
    at(0.38, 4.6, 0.05),
    at(-0.15, 4.95, 0.075),
    at(-0.2, 1.25, 0.05),
];

export const direction = ({ latitude, longitude }: Island) =>
    new THREE.Vector3(
        Math.cos(latitude) * Math.sin(longitude),
        Math.sin(latitude),
        Math.cos(latitude) * Math.cos(longitude),
    );

const glsl = (n: number) => n.toFixed(5);
const vec3 = (island: Island) => `vec3(${direction(island).toArray().map(glsl).join(", ")})`;
const each = (list: Island[], body: string) =>
    list.map((island) => `away = distance(p, ${vec3(island)}) / ${glsl(island.radius)};\n    ${body}`).join("\n    ");

export const CRATER = 0.13;

// expects the noise functions from gpu.ts
export const islandShape = `
  float ragged(vec3 p) {
    return (noise(p * 5.0 + 4.0) - 0.5) * 1.1 + (noise(p * 12.0) - 0.5) * 0.45 + (noise(p * 27.0) - 0.5) * 0.3;
  }

  // distance from the volcano, where 1 is its foot
  float volcanoAt(vec3 p) {
    return distance(p, ${vec3(volcano)}) / ${glsl(volcano.radius)};
  }

  // 0 in the middle of a river, which only exists on land
  float riverAt(vec3 p) {
    vec3 bend = p + 0.05 * vec3(noise(p * 14.0), noise(p * 14.0 + 23.0), noise(p * 14.0 + 47.0));
    return abs(noise(bend * 5.2 + 8.0) - 0.5);
  }

  // distance from the nearest atoll, where 1 is the outside of its reef
  float atollAt(vec3 p) {
    float ring = 9.0;
    float away;
    ${each(atolls, "ring = min(ring, away);")}
    return ring;
  }

  float shape(vec3 p) {
    float height = fbm(p);
    float away;
    float land = 9.0;
    float ring = atollAt(p);
    ${each(islands, "land = min(land, away);")}
    float cone = volcanoAt(p);
    float ice = (1.0 - abs(p.y)) / 0.075;

    if (land < 2.0 || cone < 1.3 || ice < 2.0) {
      float edge = ragged(p);
      float rise = 1.0 - smoothstep(0.15, 1.0, land + edge);
      height = max(height, mix(height, 0.652 + 0.036 * rise * rise, smoothstep(0.0, 0.4, rise)));
      rise = 1.0 - smoothstep(0.6, 1.15, ice + edge * 0.9);
      height = max(height, mix(height, 0.672 + edge * 0.01, rise));

      float r = cone + edge * 0.16 * smoothstep(0.1, 0.5, cone);
      float slope = 0.6 + 0.135 * pow(max(1.0 - r, 0.0), 1.6);
      float gullies = (noise(p * 70.0) - 0.5) * 0.007 * smoothstep(0.15, 0.3, cone);
      slope = min(slope + gullies, 0.678 + smoothstep(0.0, ${glsl(CRATER)}, cone) * 0.034);
      height = max(height, mix(height, slope, 1.0 - smoothstep(0.75, 1.1, r)));
    }

    if (ring < 1.4) {
      float wobble = ring + (noise(p * 40.0) - 0.5) * 0.35;
      float reef = exp(-pow((wobble - 0.72) / 0.16, 2.0)) * (0.87 + 0.17 * noise(p * 55.0 + 9.0));
      float lagoon = 1.0 - smoothstep(0.7, 1.2, wobble);
      float sand = 0.628 + reef * 0.028;
      sand = min(sand, 0.65 + (sand - 0.65) * 0.45);
      height = max(height, mix(height, sand, max(lagoon, reef) * (1.0 - smoothstep(0.56, 0.62, height))));
    }

    float inland = smoothstep(0.658, 0.70, height);
    if (inland > 0.0) {
      float calm = smoothstep(0.35, 0.8, cone);
      float ranges = smoothstep(0.38, 0.62, noise(p * 3.4 + 15.0)) * inland * calm;
      float ridge = 1.0 - abs(noise(p * 9.0 + 2.0) * 2.0 - 1.0);
      ridge = ridge * ridge * (0.62 + 0.38 * (1.0 - abs(noise(p * 21.0) * 2.0 - 1.0)));
      height += ranges * (ridge * 0.042 - 0.004);
      float valley = 1.0 - smoothstep(0.0, 0.03, riverAt(p));
      height -= valley * calm * min(0.006, (height - 0.654) * 0.5);
    }
    return height;
  }
`;
