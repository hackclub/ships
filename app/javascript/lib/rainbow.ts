import * as THREE from "three";
import { interpolateOklab } from "./utils";

const RAINBOW = [0xec3750, 0xff8c37, 0xf1c40f, 0x33d6a6, 0x5bc0de, 0x338eda, 0xa633d6];

function rainbow(share: number) {
    const place = share * (RAINBOW.length - 1);
    const stop = Math.min(Math.floor(place), RAINBOW.length - 2);
    return new THREE.Color(interpolateOklab(RAINBOW[stop], RAINBOW[stop + 1], place - stop));
}

/** Red for the newest ship to purple for the oldest, spread by order because approvals come in big batches. */
export function rainbowByAge(ships: any[]): THREE.Color[] {
    const colors: THREE.Color[] = new Array(ships.length);
    ships
        .map((ship, index) => ({ index, at: ship.approved_at ?? 0 }))
        .sort((a, b) => b.at - a.at)
        .forEach(({ index }, order) => (colors[index] = rainbow(order / Math.max(ships.length - 1, 1))));
    return colors;
}
