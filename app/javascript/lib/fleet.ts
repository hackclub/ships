import * as THREE from "three";
import { boatMaterial } from "./boat";
import { HULLS, PATCH_RADIUS, SEA_UNIT, seaUniforms, swellFade, swellHeight } from "./sea";

const MAX_NEARBY = 1200;
const MID_RANGE = 14;
const BOAT_TOP = 0.09;
const BOAT_MIDDLE = 0.8;
const TOO_CLOSE = 1.6;

interface NearbyBoat {
    index: number;
    position: THREE.Vector3;
}

/**
 * Every boat on the globe. From space they are one instanced mesh of tiny models;
 * close up, the ones above the horizon are drawn again in sea units with better models.
 */
export class Fleet {
    readonly count: number;
    readonly group = new THREE.Group();
    selected: number | null = null;
    nearby: NearbyBoat[] = [];
    private readonly quaternions: THREE.Quaternion[];
    private globe?: THREE.InstancedMesh;
    private globeState = "";
    private mid?: THREE.InstancedMesh;
    private far?: THREE.InstancedMesh;
    private detailed?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

    constructor(
        private readonly positions: THREE.Vector3[],
        private readonly colors: THREE.Color[],
        private readonly noise: string,
    ) {
        this.count = positions.length;
        const up = new THREE.Vector3(0, 1, 0);
        const spin = new THREE.Quaternion();
        this.quaternions = positions.map((position) =>
            new THREE.Quaternion()
                .setFromUnitVectors(up, position)
                .multiply(spin.setFromAxisAngle(up, Math.random() * 2 * Math.PI)),
        );
    }

    get ready() {
        return Boolean(this.mid && this.far && this.detailed);
    }

    position(index: number) {
        return this.positions[index];
    }

    addGlobeModel(geometry: THREE.BufferGeometry, planet: THREE.Object3D) {
        this.globe = this.instances(geometry, this.count);
        this.colors.forEach((color, i) => this.globe!.setColorAt(i, color));
        planet.add(this.globe);
    }

    addNearbyModels(mid: THREE.BufferGeometry, far: THREE.BufferGeometry, detailed: THREE.BufferGeometry) {
        this.mid = this.instances(mid, 200);
        this.far = this.instances(far, MAX_NEARBY);
        for (const mesh of [this.mid, this.far]) mesh.setColorAt(0, this.colors[0] ?? new THREE.Color());
        this.detailed = new THREE.Mesh(detailed, boatMaterial(this.noise));
        this.detailed.castShadow = this.detailed.receiveShadow = true;
        this.group.add(this.mid, this.far, this.detailed);
    }

    nearest(point: THREE.Vector3): number | null {
        let best: number | null = null;
        let distance = Infinity;
        for (let i = 0; i < this.count; i++) {
            const d = point.distanceToSquared(this.positions[i]);
            if (d < distance) [best, distance] = [i, d];
        }
        return best;
    }

    /** seaFromPlanet is a rotation, a shift and a scale of 1 / SEA_UNIT. eye is in sea units. */
    update(zoom: number, seconds: number, seaFromPlanet: THREE.Matrix4, eye: THREE.Vector3) {
        const close = this.ready && zoom > 0.5;
        this.group.visible = close;
        if (close) this.updateNearby(zoom, seconds, seaFromPlanet, eye);
        else {
            this.nearby = [];
            seaUniforms.hullCount.value = 0;
        }
        this.updateGlobe(zoom, close);
    }

    private updateGlobe(zoom: number, close: boolean) {
        if (!this.globe) return;
        this.globe.visible = !(close && zoom === 1);
        const state = `${zoom} ${close}`;
        if (!this.globe.visible || state === this.globeState) return;
        this.globeState = state;

        const drawnClose = new Set(this.nearby.map(({ index }) => index));
        const scale = new THREE.Vector3().setScalar(THREE.MathUtils.lerp(1, 0.2, zoom));
        const none = new THREE.Vector3();
        const matrix = new THREE.Matrix4();
        for (let i = 0; i < this.count; i++) {
            matrix.compose(this.positions[i], this.quaternions[i], drawnClose.has(i) ? none : scale);
            this.globe.setMatrixAt(i, matrix);
        }
        this.globe.instanceMatrix.needsUpdate = true;
    }

    private updateNearby(zoom: number, seconds: number, seaFromPlanet: THREE.Matrix4, eye: THREE.Vector3) {
        const planetFromSea = seaFromPlanet.clone().invert();
        const center = new THREE.Vector3().applyMatrix4(planetFromSea);
        const eyeOnPlanet = eye.clone().applyMatrix4(planetFromSea);
        const height = THREE.MathUtils.clamp(eyeOnPlanet.length() - 1, 0.001, 0.015);
        const reach = (Math.sqrt(2 * height) + BOAT_TOP) ** 2;
        const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(seaFromPlanet));
        const size = new THREE.Vector3().setScalar(THREE.MathUtils.lerp(1, 0.2, zoom) / SEA_UNIT);

        this.nearby = [];
        for (let i = 0; i < this.count && this.nearby.length < MAX_NEARBY; i++) {
            if (center.distanceToSquared(this.positions[i]) > reach) continue;
            this.nearby.push({ index: i, position: this.positions[i].clone().applyMatrix4(seaFromPlanet) });
        }
        this.nearby.sort((a, b) => a.position.lengthSq() - b.position.lengthSq());

        const { hulls, hullColors, hullCount, closeUp } = seaUniforms;
        const matrix = new THREE.Matrix4();
        const quaternion = new THREE.Quaternion();
        const bow = new THREE.Vector3();
        const counts = { mid: 0, far: 0 };
        hullCount.value = Math.min(HULLS, this.nearby.length);
        this.detailed!.visible = false;

        this.nearby.forEach(({ index, position }, order) => {
            quaternion.copy(this.quaternions[index]).premultiply(turn);
            bow.set(1, 0, 0).applyQuaternion(quaternion).setY(0).normalize();
            if (order < HULLS) {
                hulls.value[order].set(position.x, position.z, bow.x, bow.z);
                hullColors.value[order].copy(this.colors[index]);
            }

            const radius = Math.hypot(position.x, position.z);
            if (radius < PATCH_RADIUS) this.float(position, quaternion, bow, seconds, swellFade(radius) * closeUp.value);

            const distance = position.distanceTo(eye);
            if (index === this.selected) {
                this.detailed!.visible = true;
                this.detailed!.position.copy(position);
                this.detailed!.quaternion.copy(quaternion);
                this.detailed!.scale.copy(size);
                this.detailed!.material.color.copy(this.colors[index]);
                return;
            }
            if (distance < TOO_CLOSE) return;

            const level = distance < MID_RANGE && counts.mid < this.mid!.instanceMatrix.count ? "mid" : "far";
            this[level]!.setMatrixAt(counts[level], matrix.compose(position, quaternion, size));
            this[level]!.setColorAt(counts[level]++, this.colors[index]);
        });

        for (const level of ["mid", "far"] as const) {
            const mesh = this[level]!;
            mesh.count = counts[level];
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor!.needsUpdate = true;
        }
    }

    private float(position: THREE.Vector3, quaternion: THREE.Quaternion, bow: THREE.Vector3, seconds: number, amount: number) {
        const { x, y } = seaUniforms.seaDrift.value;
        const height = (ahead: number, side: number) =>
            amount *
            swellHeight(
                position.x + x + bow.x * ahead - bow.z * side,
                position.z + y + bow.z * ahead + bow.x * side,
                seconds,
            );
        const [front, back, left, right] = [height(0.7, 0), height(-0.7, 0), height(0, -0.35), height(0, 0.35)];
        position.y += (front + back + height(0, 0)) / 3;
        quaternion.multiply(
            new THREE.Quaternion().setFromEuler(
                new THREE.Euler(Math.atan2(left - right, 0.7) * 0.6, 0, Math.atan2(front - back, 1.4) * 0.8),
            ),
        );
    }

    /** The boat drawn under a point on screen, with some slack because distant ones are small. */
    pick(pointer: THREE.Vector2, camera: THREE.PerspectiveCamera, screen: THREE.Vector2, blocked: (index: number) => boolean): number | null {
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(pointer, camera);
        if (!this.detailed || raycaster.intersectObject(this.detailed, false).length) return null;

        const pixels = screen.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
        const point = new THREE.Vector3();
        const hits = this.nearby.flatMap(({ index, position }) => {
            if (index === this.selected) return [];
            point.copy(position).setY(position.y + BOAT_MIDDLE).applyMatrix4(this.group.matrixWorld);
            const distance = point.distanceTo(camera.position) / SEA_UNIT;
            point.project(camera);
            if (distance < TOO_CLOSE || point.z > 1) return [];

            const away = Math.hypot((point.x - pointer.x) * screen.x, (point.y - pointer.y) * screen.y) / 2;
            const radius = (pixels * 1.2) / distance;
            return away < Math.max(radius, 20) ? [{ index, score: distance * (away < radius ? 1 : 100 + away) }] : [];
        });
        hits.sort((a, b) => a.score - b.score);
        return hits.find(({ index }) => !blocked(index))?.index ?? null;
    }

    private instances(geometry: THREE.BufferGeometry, count: number) {
        const mesh = new THREE.InstancedMesh(geometry, boatMaterial(this.noise), count);
        mesh.frustumCulled = false;
        return mesh;
    }
}
