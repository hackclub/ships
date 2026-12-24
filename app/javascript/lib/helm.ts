import * as THREE from "three";
import { SEA_UNIT } from "./sea";

const BOOM = 0.00873;
const LEVEL = Math.atan2(0.0035, 0.008);
const LOWEST = THREE.MathUtils.degToRad(9);
const HIGHEST = THREE.MathUtils.degToRad(68);
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);

const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

interface Voyage {
    from: THREE.Vector3;
    frame: THREE.Quaternion;
    drift: THREE.Vector2;
    axis: THREE.Vector3;
    angle: number;
    heading: THREE.Vector2;
    yaw: number;
    turn: number;
    start: number;
    duration: number;
}

/** Where the close-up camera is: a spot on the sea, a level frame there, and an orbit around that spot. */
export class Helm {
    readonly position = new THREE.Vector3(0, 0, 1);
    /** y is up, -z is ahead */
    readonly frame = new THREE.Quaternion();
    /** how far the frame has slid over the sea, so waves stay put while it moves */
    readonly drift = new THREE.Vector2();
    readonly eye = new THREE.Vector3();
    readonly view = new THREE.Quaternion();

    private yaw = 0;
    private elevation = LEVEL;
    private wantedYaw = 0;
    private wantedElevation = LEVEL;
    private lift = 0;
    private voyage: Voyage | null = null;
    private updatedAt = 0;

    get sailing() {
        return this.voyage !== null;
    }

    get halfway() {
        return !this.voyage || this.updatedAt - this.voyage.start > this.voyage.duration / 2;
    }

    /** Stand at a spot on the globe, looking away from the viewer in space. */
    place(position: THREE.Vector3, viewer: THREE.Vector3) {
        this.position.copy(position).normalize();
        const back = viewer.clone().sub(this.position).projectOnPlane(this.position);
        if (back.lengthSq() < 1e-8) back.set(0, -1, 0).projectOnPlane(this.position);
        back.normalize();
        this.frame.setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(this.position, back), this.position, back),
        );
        this.voyage = null;
        this.drift.set(0, 0);
        this.yaw = this.wantedYaw = this.lift = 0;
        this.elevation = this.wantedElevation = LEVEL;
    }

    look(dx: number, dy: number) {
        if (this.voyage) return;
        this.wantedYaw += dx * 0.005;
        this.wantedElevation = THREE.MathUtils.clamp(this.wantedElevation + dy * 0.004, LOWEST, HIGHEST);
    }

    sailTo(target: THREE.Vector3, now: number) {
        const to = target.clone().normalize();
        const axis = new THREE.Vector3().crossVectors(this.position, to).normalize();
        const angle = this.position.angleTo(to);
        const ahead = new THREE.Vector3()
            .crossVectors(axis, this.position)
            .applyQuaternion(this.frame.clone().invert());
        const turn = Math.atan2(-ahead.x, -ahead.z) - this.yaw;

        this.voyage = {
            from: this.position.clone(),
            frame: this.frame.clone(),
            drift: this.drift.clone(),
            axis,
            angle,
            heading: new THREE.Vector2(ahead.x, ahead.z).normalize(),
            yaw: this.yaw,
            turn: Math.atan2(Math.sin(turn), Math.cos(turn)),
            start: now,
            duration: 1300 + Math.min(angle * 9000, 1700),
        };
    }

    update(now: number) {
        const elapsed = Math.min(now - this.updatedAt, 100);
        this.updatedAt = now;

        if (this.voyage) {
            const { from, frame, drift, axis, angle, heading, yaw, turn, start, duration } = this.voyage;
            const progress = THREE.MathUtils.clamp((now - start) / duration, 0, 1);
            const sailed = angle * easeInOut(progress);
            const rotation = new THREE.Quaternion().setFromAxisAngle(axis, sailed);

            this.position.copy(from).applyQuaternion(rotation);
            this.frame.copy(frame).premultiply(rotation);
            this.drift.copy(drift).addScaledVector(heading, sailed / SEA_UNIT);
            this.yaw = this.wantedYaw = yaw + turn * THREE.MathUtils.smoothstep(progress, 0, 0.6);
            this.lift = Math.sin(progress * Math.PI) ** 2 * (0.002 + angle * 0.16);

            if (progress === 1) this.voyage = null;
        }

        const follow = 1 - Math.exp(-elapsed / 60);
        this.yaw += (this.wantedYaw - this.yaw) * follow;
        this.elevation += (this.wantedElevation - this.elevation) * follow;

        this.view.copy(this.frame).multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.yaw));
        this.eye
            .set(0, Math.sin(this.elevation) * BOOM + this.lift, Math.cos(this.elevation) * BOOM)
            .applyQuaternion(this.view)
            .add(this.position);
        this.view.multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, (LEVEL - this.elevation) * 1.25));
    }
}
