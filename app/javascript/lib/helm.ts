import * as THREE from "three";
import { SEA_UNIT } from "./sea";

const BOOM = 0.00873;
const DEPTH = Math.log(BOOM);
const FARTHEST = -0.15;
const LEVEL = Math.atan2(0.0035, 0.008);
const LOWEST = THREE.MathUtils.degToRad(9);
const HIGHEST = THREE.MathUtils.degToRad(68);
const NORTHERNMOST = 1.5;
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);

const { clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const easeInOut = (t: number) => (1 - Math.cos(clamp(t, 0, 1) * Math.PI)) / 2;
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

interface Spot {
    latitude: number;
    longitude: number;
}

interface Flight {
    from: Spot & { zoom: number; yaw: number; elevation: number };
    to: Spot & { zoom: number };
    highest: number;
    /** the share of the time spent climbing */
    climb: number;
    start: number;
    duration: number;
}

const spotAt = ({ x, y, z }: THREE.Vector3): Spot => ({
    latitude: Math.atan2(y, Math.hypot(x, z)),
    longitude: Math.atan2(x, z),
});

/**
 * The camera: a spot on the globe, how far zoomed in it is, and an orbit around the spot when close.
 * It looks straight down from high up and tips towards the horizon near the sea.
 */
export class Helm {
    readonly position = new THREE.Vector3(0, 0, 1);
    /** y is up, -z is north */
    readonly frame = new THREE.Quaternion();
    /** how far the frame has slid over the sea, so waves stay put while it moves */
    readonly drift = new THREE.Vector2();
    readonly eye = new THREE.Vector3();
    readonly view = new THREE.Quaternion();
    /** 0 is the whole globe, 1 is beside a ship, and each step between scales the height by the same amount */
    zoom = 0;

    private spot: Spot = { latitude: 0, longitude: 0 };
    private wantedZoom = 0;
    private anchor: Spot | null = null;
    private yaw = 0;
    private elevation = LEVEL;
    private wantedYaw = 0;
    private wantedElevation = LEVEL;
    private glide = new THREE.Vector2();
    private flight: Flight | null = null;
    private updatedAt = 0;
    private touchedAt = -Infinity;

    constructor() {
        this.moveTo(this.spot);
        this.placeEye();
    }

    get flying() {
        return this.flight !== null;
    }

    /** flying to a ship, rather than back up to the globe */
    get arriving() {
        return this.flight !== null && this.flight.to.zoom > 0;
    }

    get landing() {
        return this.flight !== null && this.updatedAt - this.flight.start >= this.flight.climb * this.flight.duration;
    }

    get idle() {
        return !this.flight && this.zoom <= 0 && this.wantedZoom <= 0 && this.updatedAt - this.touchedAt > 4000;
    }

    get height() {
        return Math.exp(this.zoom * DEPTH);
    }

    /** the same journey as zoom, measured evenly in height */
    get closeness() {
        return clamp((1 - this.height) / (1 - BOOM), 0, 1);
    }

    get tilt() {
        return smoothstep(this.zoom, 0.5, 1);
    }

    look(dx: number, dy: number) {
        if (this.flight) return;
        this.wantedYaw += dx * 0.005;
        this.wantedElevation = clamp(this.wantedElevation + dy * 0.004, LOWEST, HIGHEST);
    }

    /** Drags the ground by some pixels. */
    pan(dx: number, dy: number) {
        this.interrupt();
        const angle = (this.height * 2 * Math.tan(THREE.MathUtils.degToRad(37.5))) / window.innerHeight;
        const drag = new THREE.Vector2(dx, dy).rotateAround(new THREE.Vector2(), -this.yaw * this.tilt).multiplyScalar(angle);
        this.anchor = null;
        this.moveTo({
            latitude: clamp(this.spot.latitude + drag.y, -NORTHERNMOST, NORTHERNMOST),
            longitude: this.spot.longitude - drag.x / Math.max(Math.cos(this.spot.latitude), 0.2),
        });
    }

    /** Keeps moving after a drag, in pixels per millisecond. */
    fling(x: number, y: number) {
        this.interrupt();
        this.glide.set(x, y);
    }

    /** Zooms towards a point that should stay where it is on screen. */
    zoomBy(amount: number, anchor: THREE.Vector3 | null) {
        this.interrupt();
        this.glide.set(0, 0);
        this.wantedYaw += wrap(this.yaw) - this.yaw;
        this.yaw = wrap(this.yaw);
        this.wantedZoom = clamp(this.wantedZoom + amount, FARTHEST, 1);
        this.anchor = anchor && spotAt(anchor);
    }

    /** Returns when it will get there. */
    flyTo(target: THREE.Vector3, now: number, zoom = 1): number {
        const to = { ...spotAt(target), zoom };
        const angle = this.position.angleTo(target);
        const cruise = Math.log(clamp(angle * 0.7, BOOM, 1)) / DEPTH;
        const highest = Math.min(this.zoom, zoom, cruise);
        const [up, down] = [this.zoom - highest, zoom - highest];

        this.yaw = this.wantedYaw = wrap(this.yaw);
        this.glide.set(0, 0);
        this.anchor = null;
        this.touchedAt = now;
        this.flight = {
            from: { ...this.spot, zoom: this.zoom, yaw: this.yaw, elevation: this.elevation },
            to,
            highest,
            climb: up / Math.max(up + down, 1e-6),
            start: now,
            duration: 900 + 1050 * (up + down),
        };
        return now + this.flight.duration;
    }

    rise(now: number) {
        this.flyTo(this.position, now, 0);
    }

    update(now: number) {
        const elapsed = clamp(now - this.updatedAt, 0, 100);
        this.updatedAt = now;
        if (this.flight) this.fly(this.flight, now);
        else this.drive(elapsed);

        if (this.tilt === 0) {
            this.yaw = this.wantedYaw = 0;
            this.elevation = this.wantedElevation = LEVEL;
        }
        if (this.closeness < 0.3) this.drift.set(0, 0);
        this.placeEye();
    }

    private fly({ from, to, highest, climb, start, duration }: Flight, now: number) {
        const progress = clamp((now - start) / duration, 0, 1);
        this.zoom =
            progress < climb
                ? lerp(from.zoom, highest, easeInOut(progress / climb))
                : lerp(highest, to.zoom, climb < 1 ? easeInOut((progress - climb) / (1 - climb)) : 0);

        const travelled = smootherstep(progress, climb * 0.4, climb + (1 - climb) * 0.6);
        this.moveTo({
            latitude: lerp(from.latitude, to.latitude, travelled),
            longitude: from.longitude + wrap(to.longitude - from.longitude) * travelled,
        });
        this.yaw = this.wantedYaw = lerp(from.yaw, 0, travelled);
        this.elevation = this.wantedElevation = lerp(from.elevation, LEVEL, travelled);
        this.wantedZoom = this.zoom;

        if (progress === 1) this.flight = null;
    }

    private drive(elapsed: number) {
        const follow = 1 - Math.exp(-elapsed / 60);
        this.yaw += (this.wantedYaw - this.yaw) * follow;
        this.elevation += (this.wantedElevation - this.elevation) * follow;

        const before = this.height - BOOM;
        this.zoom += (this.wantedZoom - this.zoom) * (1 - Math.exp(-elapsed / 110));
        if (Math.abs(this.wantedZoom - this.zoom) < 0.0003) this.zoom = this.wantedZoom;
        const left = before > 0 ? Math.min((this.height - BOOM) / before, 1) : 1;
        if (this.anchor && left < 1) {
            this.moveTo({
                latitude: lerp(this.anchor.latitude, this.spot.latitude, left),
                longitude: this.anchor.longitude + wrap(this.spot.longitude - this.anchor.longitude) * left,
            });
        }

        if (this.glide.length() > 0.01) {
            const { x, y } = this.glide;
            this.pan(x * elapsed, y * elapsed);
            this.glide.set(x, y).multiplyScalar(Math.exp(-elapsed / 320));
        }
    }

    private interrupt() {
        this.touchedAt = this.updatedAt;
        this.flight = null;
    }

    private moveTo({ latitude, longitude }: Spot) {
        const across = Math.cos(latitude);
        this.drift.x += (wrap(longitude - this.spot.longitude) * across) / SEA_UNIT;
        this.drift.y -= (latitude - this.spot.latitude) / SEA_UNIT;
        this.spot = { latitude, longitude: wrap(longitude) };

        this.position.set(across * Math.sin(longitude), Math.sin(latitude), across * Math.cos(longitude));
        const east = new THREE.Vector3(Math.cos(longitude), 0, -Math.sin(longitude));
        const south = new THREE.Vector3().crossVectors(east, this.position);
        this.frame.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, this.position, south));
    }

    private placeEye() {
        const { tilt, height } = this;
        const elevation = lerp(Math.PI / 2, this.elevation, tilt);
        const pitch = lerp(-Math.PI / 2, (LEVEL - this.elevation) * 1.25, tilt);
        this.view.copy(this.frame).multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.yaw * tilt));
        this.eye
            .set(0, Math.sin(elevation) * height, Math.cos(elevation) * height)
            .applyQuaternion(this.view)
            .add(this.position);
        this.view.multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, pitch));
    }
}
