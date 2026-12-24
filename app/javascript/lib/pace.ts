import * as THREE from "three";

const WINDOW = 40;
const SLOW = 21;
const STEP = 0.8;
const LOWEST_RATIO = 0.75;

/** Lowers the drawing resolution on devices that can't keep up, as long as that makes frames faster. */
export class Pace {
    private frames: number[] = [];
    private last = 0;
    private settled = false;
    private before: { ratio: number; median: number } | null = null;

    constructor(private readonly renderer: THREE.WebGLRenderer) {}

    /** Look again, because what is on screen has changed. */
    restart() {
        this.frames = [];
        this.settled = false;
        this.before = null;
    }

    tick(now: number) {
        const elapsed = now - this.last;
        this.last = now;
        if (this.settled || elapsed > 250) return;
        this.frames.push(elapsed);
        if (this.frames.length < WINDOW) return;

        const median = this.frames.sort((a, b) => a - b)[WINDOW / 2];
        const ratio = this.renderer.getPixelRatio();
        this.frames = [];

        // a phone saving power caps the frame rate, and fewer pixels won't change that
        if (this.before && median > this.before.median * 0.93) {
            this.renderer.setPixelRatio(this.before.ratio);
            this.settled = true;
        } else if (median > SLOW && ratio > LOWEST_RATIO) {
            this.before = { ratio, median };
            this.renderer.setPixelRatio(Math.max(LOWEST_RATIO, ratio * STEP));
        } else {
            this.settled = true;
        }
    }
}
