import * as THREE from "three";
import { seaUniforms } from "./sea";
import { skyReflection } from "./sky";

export const BOAT_SCALE = 0.01;
const DRAFT = 0.2;

export function prepareBoatGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    return geometry.scale(BOAT_SCALE, BOAT_SCALE, BOAT_SCALE).translate(0, -DRAFT * BOAT_SCALE, 0);
}

export const globeUniforms = {
    boatSize: { value: 1 },
    hiddenCenter: { value: new THREE.Vector3() },
    hiddenReach: { value: 0 },
};

/** Paints the boat by position on the model, since it has no textures. The material colour is the hull paint. */
export function boatMaterial(noise: string, onGlobe = false): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.6 });
    if (onGlobe) material.defines = { ...material.defines, ON_GLOBE: "" };

    material.onBeforeCompile = (shader) => {
        const { closeUp, seaCamera, seaFromWorld, softSkyMap, skyReady, night } = seaUniforms;
        Object.assign(shader.uniforms, { closeUp, seaCamera, seaFromWorld, softSkyMap, skyReady, night }, globeUniforms);
        shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vBoat;\nvarying vec3 vBoatNormal;\nvarying vec3 vSea;\nuniform mat4 seaFromWorld;\nuniform float boatSize;\nuniform vec3 hiddenCenter;\nuniform float hiddenReach;")
            .replace(
                "#include <begin_vertex>",
                `#include <begin_vertex>
        vBoat = position / ${BOAT_SCALE.toFixed(4)} + vec3(0.0, ${DRAFT.toFixed(4)}, 0.0);
        vBoatNormal = normal;
        #ifdef ON_GLOBE
          transformed *= distance(instanceMatrix[3].xyz, hiddenCenter) < hiddenReach ? 0.0 : boatSize;
        #endif`,
            )
            .replace(
                "#include <project_vertex>",
                `#include <project_vertex>
        vec4 seaPoint = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          seaPoint = instanceMatrix * seaPoint;
        #endif
        vSea = (seaFromWorld * modelMatrix * seaPoint).xyz;`,
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
        ${noise}
        ${skyReflection}
        varying vec3 vSea;
        uniform vec3 seaCamera;
        varying vec3 vBoat;
        varying vec3 vBoatNormal;
        uniform float closeUp;
        float boatRoughness;

        vec3 wood(vec3 color, vec3 p) {
          float plank = floor(p.z / 0.085);
          float gap = smoothstep(0.0, 0.1, abs(fract(p.z / 0.085) - 0.5) * 2.0 - 0.88);
          float grain = noise(vec2(p.x * 5.0 + plank * 7.0, p.z * 90.0));
          return color * (0.72 + 0.3 * grain + 0.18 * hash(plank + 40.0)) * (1.0 - 0.65 * gap);
        }

        vec3 paintBoat(vec3 hull, vec3 p, vec3 n) {
          float grime = noise(p.xy * vec2(9.0, 2.5)) * 0.5 + noise(p.zy * 21.0) * 0.5;
          bool cabin = p.x > -0.36 && p.x < 0.6 && abs(p.z) < 0.385 && p.y > 0.37;
          bool inside = p.y > 0.3 && dot(n.xz, p.xz - vec2(0.1, 0.0)) < 0.0;
          boatRoughness = 0.45;

          if (p.y > 1.69 && p.x < 0.1) {
            boatRoughness = 0.5;
            return p.y > 1.9 ? vec3(0.02) : vec3(0.45, 0.04, 0.03);
          }
          if (p.y > 1.5 || (p.y > 1.38 && !cabin)) return vec3(0.055, 0.075, 0.09) * (0.8 + 0.4 * grime);
          if (cabin) return vec3(0.80, 0.77, 0.68) * (0.82 + 0.22 * grime);

          boatRoughness = 0.75;
          if (p.x < -0.28 && p.x > -0.78 && abs(p.z) < 0.27 && p.y > 0.37) return wood(vec3(0.20, 0.085, 0.035), p);
          if (n.y > 0.75 && p.y < 0.4) return wood(vec3(0.42, 0.24, 0.115), p);
          if (n.y > 0.6) return vec3(0.25, 0.10, 0.04) * (0.75 + 0.4 * grime);
          if (p.x > -1.1 && p.x < 0.3 && abs(p.z) < 0.4 && p.y > 0.33) return vec3(0.16, 0.09, 0.05) * (0.7 + 0.5 * grime);
          if (inside) return vec3(0.62, 0.58, 0.49) * (0.75 + 0.3 * grime);

          boatRoughness = 0.4;
          if (p.y < 0.27) return vec3(0.30, 0.035, 0.025) * (0.6 + 0.5 * grime);
          if (p.y < 0.31) return vec3(0.75);
          return hull * (0.8 + 0.25 * grime) * mix(0.75, 1.0, smoothstep(0.3, 0.5, p.y));
        }`,
            )
            .replace(
                "#include <color_fragment>",
                `#include <color_fragment>
        // from space a boat is a few pixels wide, so its status colour has to carry
        vec3 paint = paintBoat(diffuseColor.rgb, vBoat, normalize(vBoatNormal));
        diffuseColor.rgb = mix(mix(paint, diffuseColor.rgb * 1.3, 0.75), paint, closeUp);`,
            )
            .replace(
                "#include <emissivemap_fragment>",
                `#include <emissivemap_fragment>
        vec3 toLamp = vec3(0.1, 1.2, 0.0) - vBoat;
        float lamplight = max(dot(normalize(vBoatNormal), normalize(toLamp)), 0.0) / (0.12 + dot(toLamp, toLamp));
        bool indoors = abs(vBoat.x - 0.12) < 0.47 && abs(vBoat.z) < 0.375 && vBoat.y > 0.3 && vBoat.y < 1.6;
        if (indoors) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.46, 0.13) * lamplight * 0.85 * night * closeUp;`,
            )
            .replace("#include <roughnessmap_fragment>", "float roughnessFactor = boatRoughness;")
            .replace(
                "#include <colorspace_fragment>",
                `#include <colorspace_fragment>
        if (closeUp > 0.0) {
        vec3 away = vSea - seaCamera;
        float range = length(away);
        vec3 haze = pow(1.0 - exp(-sky(normalize(vec3(away.x, 0.015 * range, away.z))) * 1.35), vec3(1.0 / 2.2));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, closeUp * 0.6 * smoothstep(8.0, 60.0, range) * (1.0 - smoothstep(0.3, 0.7, -away.y / range)));
        }`,
            );
    };

    return material;
}
