import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { describeCountry } from "../lib/countries";
import { setUpSearch } from "../lib/search";
import * as Utils from "../lib/utils";
import {
    fragmentShader,
    vertexShader,
    TerrainMap,
    drawLandMap,
    landLookup,
    buildNearLand,
    vertexIdentityShader,
    fragmentAtmosphereShader,
    perlin,
} from "../lib/gpu";
import { prepareBoatGeometry } from "../lib/boat";
import { Fleet } from "../lib/fleet";
import { Flora } from "../lib/flora";
import { isMobile } from "../lib/device";
import { Helm } from "../lib/helm";
import { Pace } from "../lib/pace";
import { buildSeaPatch, SEA_UNIT, seaUniforms } from "../lib/sea";
import { Sky } from "../lib/sky";
import localforage from "localforage";
import { animate } from "animejs";

const canvasSelector = "#app > canvas";
const loadingProgressDisplay = document.querySelector(
    "#app > #cover > #loading-progress",
) as HTMLParagraphElement;

let initialised = false;

document.addEventListener("DOMContentLoaded", () => {
    if (document.querySelector(canvasSelector)) {
        buildScene();
    }
});

const TAP_SLOP = 8;
/** Zoomed in further than this, dragging looks around instead of moving the globe. */
const CLOSE = 0.85;
const PANELS = "#details, #random-ship, .topbar, .notice";
const onPanel = (e: Event) => (e.target as HTMLElement).closest?.(PANELS);

const helm = new Helm();
let scrollPos = 0;
/** A ship found by searching that is too old to have a boat. */
let olderShip: any | null = null;

function leaveShip() {
    if (olderShip) olderShip = null;
    else if (helm.zoom > 0) helm.rise(performance.now());
}

window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return;
    const pushes: Record<string, [number, number]> = {
        ArrowLeft: [0.8, 0],
        ArrowRight: [-0.8, 0],
        ArrowUp: [0, 0.8],
        ArrowDown: [0, -0.8],
    };
    if (e.key === "Escape") leaveShip();
    else if (e.key === "+" || e.key === "=") helm.zoomBy(0.08, null);
    else if (e.key === "-") helm.zoomBy(-0.08, null);
    else if (pushes[e.key]) helm.fling(...pushes[e.key]);
});

/** Flips up and to the left, then rolls back to where it started. */
function rollDice(dice: SVGElement) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const pose = (x: number, y: number, flip: number, roll: number) =>
        `perspective(300px) translate(${x}px, ${y}px) rotateX(${flip}deg) rotateZ(${roll}deg)`;
    dice.getAnimations().forEach((animation) => animation.cancel());
    dice.animate(
        [
            { transform: pose(0, 0, 0, 0), easing: "ease-out" },
            { transform: pose(-28, -44, 200, -200), offset: 0.3, easing: "ease-in" },
            { transform: pose(-56, 0, 360, -360), offset: 0.55, easing: "ease-out" },
            { transform: pose(0, 0, 360, 0) },
        ],
        { duration: 1000 },
    );
}

function countryHtml(country: string) {
    const { name, flag } = describeCountry(country);
    const image = flag ? `<img class="country-flag" src="${flag}" alt="" onerror="this.remove()"> ` : "";
    return image + Utils.escapeHtml(name);
}

function showDetails(ship: any | null) {
    const details = document.getElementById("details")!;
    if (!ship) {
        details.innerHTML = "";
        return;
    }

    const name = Utils.shipName(ship);
    const older = ship === olderShip;
    const closeLabel = older ? "Close" : "Back to globe";
    const shippedIn = older && ship.approved_at
        ? new Date(ship.approved_at * 1000).toLocaleDateString("en", { month: "long", year: "numeric" })
        : "";
    const facts = [
        name === ship.ysws ? "" : Utils.escapeHtml(ship.ysws),
        ship.country ? countryHtml(ship.country) : "",
        ship.hours ? `${ship.hours} ${ship.hours === 1 ? "hour" : "hours"}` : "",
        shippedIn,
    ];
    const links = [Utils.externalLink(ship.demo_url, "Demo"), Utils.externalLink(ship.code_url, "Code")].filter(Boolean);

    details.innerHTML = `
<button type="button" class="close" aria-label="${closeLabel}" title="${closeLabel}">
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
</button>
${ship.screenshot ? `<img src="/api/v1/screenshots/${encodeURIComponent(ship.id)}?size=large" alt="" onerror="this.remove()">` : ""}
<h2>${Utils.escapeHtml(name)}</h2>
<p class="muted">${facts.filter(Boolean).join(", ")}</p>
<p>${Utils.escapeHtml(ship.description)}</p>
${links.length ? `<p class="actions">${links.join("")}</p>` : ""}
`;
    details.querySelector("button")!.addEventListener("click", leaveShip);
}

// Cache expiry time in milliseconds (1 hour)
const CACHE_KEY = "globe";
const CACHE_EXPIRY_MS = 60 * 60 * 1000;

function showProgress(stage: string, share: number) {
    loadingProgressDisplay.textContent = `${stage} ${Math.floor(Math.min(share, 1) * 100)}%`;
}

function countBytes(response: Response): Response {
    // content-length is the compressed size, the stream is not
    const total = Number(response.headers.get("X-Full-Length"));
    if (!total || !response.body) return response;

    let loaded = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
            loaded += chunk.length;
            showProgress("Loading", loaded / total);
            controller.enqueue(chunk);
        },
    });
    return new Response(response.body.pipeThrough(counter));
}

/** Pauses so the number is painted before the next step blocks the page. */
function worldbuilt(share: number) {
    showProgress("Worldbuilding", share);
    return new Promise((resolve) => setTimeout(resolve, 20));
}

async function loadShips() {
    let cached = await localforage.getItem(CACHE_KEY) as { ships: any[]; timestamp: number } | null;
    if (!cached || Date.now() - cached.timestamp >= CACHE_EXPIRY_MS) {
        const response = await fetch("/globe.json");
        if (!response.ok) throw new Error(`Failed to load ships: ${response.status}`);

        cached = { ships: await countBytes(response).json(), timestamp: Date.now() };
        await localforage.setItem(CACHE_KEY, cached);
        await Promise.all(["ships", "ships_cache"].map((key) => localforage.removeItem(key)));
    }

    return cached.ships;
}

async function buildScene() {
    const canvas = document.querySelector(canvasSelector) as HTMLCanvasElement;

    const shipsData = await loadShips();
    await worldbuilt(0);

    const planetAmplitude = () => 1.5;
    const waterLevel = () => 0.65;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
        75,
        window.innerWidth / window.innerHeight,
        0.001,
        1000,
    );

    const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: !isMobile, // Disable antialiasing on mobile
        powerPreference: isMobile ? "low-power" : "high-performance",
    });
    // Limit pixel ratio on mobile for performance
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    renderer.setClearColor(0xffffff, 0);
    renderer.setSize(window.innerWidth, window.innerHeight);

    await worldbuilt(0.3);
    // Lower geometry detail on mobile
    const facets = new THREE.IcosahedronGeometry(1, isMobile ? 50 : 90);
    facets.deleteAttribute("uv");
    const geometry = mergeVertices(facets);
    await worldbuilt(0.4);
    // const material = new THREE.MeshBasicMaterial({ color:  });
    const material = new THREE.ShaderMaterial({
        // wireframe: true,
        uniforms: {
            ...seaUniforms,
            sunDirection: { value: new THREE.Vector3(10, -5, 10).normalize() },
            sunOnPlanet: { value: new THREE.Vector3() },
            landMap: { value: drawLandMap(renderer) },
            waterLevel: { value: 0.5 },
            planetAmplitude: { value: 0.5 },
            planetFromSea: { value: new THREE.Matrix3() },
            scrollPos: { value: scrollPos },
        },
        vertexShader,
        fragmentShader,
    });
    const sphere = new THREE.Mesh(geometry, material);
    const unitSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    sphere.raycast = ({ ray }, hits) => {
        const point = ray.intersectSphere(unitSphere, new THREE.Vector3());
        if (point) hits.push({ point, distance: point.distanceTo(ray.origin), object: sphere });
    };

    const planet = new THREE.Group();
    const nearLand = buildNearLand(material);
    await worldbuilt(0.5);
    const flora = new Flora(renderer, material.uniforms);
    planet.add(sphere, nearLand, flora.group);
    planet.rotation.z = Utils.rad(23.5);
    camera.position.z = 2;

    const atmosphereGeometry = new THREE.IcosahedronGeometry(1, 24);
    atmosphereGeometry.scale(1.055, 1.055, 1.055);
    const atmosphereMaterial = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        uniforms: {
            resolution: { value: new THREE.Vector2() },
            scrollPos: { value: scrollPos },
            uCameraPos: { value: camera.position },
            uCameraRot: { value: camera.rotation },
            closeUp: seaUniforms.closeUp,
        },
        vertexShader: vertexIdentityShader,
        fragmentShader: fragmentAtmosphereShader,
    });
    const atmosphere = new THREE.Mesh(atmosphereGeometry, atmosphereMaterial);
    scene.add(atmosphere);

    scene.add(planet);

    const gltfLoader = new GLTFLoader();

    renderer.shadowMap.enabled = true;
    const sun = new THREE.DirectionalLight(0xfff0dc, 3);
    const [sunColor, moonColor] = [sun.color.clone(), new THREE.Color(0x9fbdf5)];
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(isMobile ? 1024 : 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.00001;
    Object.assign(sun.shadow.camera, { left: -0.004, right: 0.004, top: 0.004, bottom: -0.004, near: 0.005, far: 0.035 });
    const skyLight = new THREE.HemisphereLight(0xbfdcf5, 0x1c4a63, 1.6);
    scene.add(sun, sun.target, skyLight);

    const sea = new THREE.Group();
    sea.scale.setScalar(SEA_UNIT);
    const seaPatch = buildSeaPatch(perlin, landLookup, material.uniforms);
    sea.add(seaPatch);
    // nearest first, so hidden pixels are skipped
    seaPatch.renderOrder = 1;
    nearLand.renderOrder = sphere.renderOrder = 2;
    scene.add(sea);

    // low enough on phones to clear the links at the top
    const moon = (isMobile ? new THREE.Vector3(0.19, 0.31, -0.93) : new THREE.Vector3(0.27, 0.42, -0.87)).normalize();
    const sky = new Sky(renderer, perlin, moon);
    scene.add(sky.dome);

    // Ship color configuration - green if created in last month, otherwise white
    function getShipColor(shipData: any): THREE.Color {
        const oneMonthAgo = Date.now() / 1000 - 30 * 24 * 60 * 60;
        
        if (shipData.approved_at > oneMonthAgo) {
            return new THREE.Color(0x17a852); // Green for recent ships
        }
        
        return new THREE.Color(0xf1f3f2); // White for older ships
    }

    const loadBoat = async (file: string) => {
        const gltf = await gltfLoader.loadAsync(`/models/${file}`);
        return prepareBoatGeometry((gltf.scene.children[0] as THREE.Mesh).geometry);
    };

    await worldbuilt(0.7);
    const terrain = new TerrainMap(renderer, material.uniforms.landMap.value, waterLevel(), planetAmplitude());
    await worldbuilt(0.85);
    const fleet = new Fleet(terrain.waterPoints(shipsData.length, 0.0125), shipsData.map(getShipColor), perlin);
    sea.add(fleet.group);
    let boatsOnGlobe = false;

    const randomShipButton = document.getElementById("random-ship") as HTMLButtonElement | null;

    const logFailure = (error: unknown) => console.error("Failed to load the boats", error);
    loadBoat("ship_lod_space.glb")
        .then((geometry) => {
            fleet.addGlobeModel(geometry, planet);
            boatsOnGlobe = true;
            if (randomShipButton && fleet.count > 0) randomShipButton.hidden = false;
            setUpSearch(shipsData, flyToShip, showOlderShip);
        })
        .catch(logFailure);
    Promise.all(["ship_lod_mid.glb", "ship_lod_far.glb", "ship_lod_high.glb"].map(loadBoat))
        .then(([mid, far, detailed]) => {
            fleet.addNearbyModels(mid, far, detailed);
            fleet.group.visible = seaPatch.visible = nearLand.visible = true;
            renderer.compileAsync(scene, camera);
        })
        .catch(logFailure);

    // Fewer stars on mobile for performance
    const starCount = isMobile ? 3_000 : 10_000;
    const poss = [];
    for (let i = 0; i < starCount; i++) {
        const p = Utils.randomSpherePoint(new THREE.Vector3(), 1).multiplyScalar(
            1000,
        );
        poss.push(...p.toArray());
    }
    const posss = new Float32Array(poss);

    //#region Stars
    var dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute("position", new THREE.BufferAttribute(posss, 3));
    var dotMaterial = new THREE.PointsMaterial({
        size: 2,
        sizeAttenuation: false,
        color: new THREE.Color(0xffffff),
        opacity: 0.5,
        transparent: true,
    });
    var dot = new THREE.Points(dotGeometry, dotMaterial);
    dot.userData.ignore = true;
    scene.add(dot);
    //#endregion

    const cover = document.getElementById("cover")!;
    cover.style.cursor = "grab";
    const pointers = new Map<number, { x: number; y: number }>();
    const drag = { moved: false, speed: new THREE.Vector2(), at: 0 };
    const pointerRay = new THREE.Raycaster();
    let destination: number | null = null;
    let earlyTap: THREE.Vector3 | null = null;

    const onScreen = (x: number, y: number) =>
        new THREE.Vector2((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2);

    function groundAt(x: number, y: number): THREE.Vector3 | null {
        pointerRay.setFromCamera(onScreen(x, y), camera);
        return pointerRay.ray.intersectSphere(unitSphere, new THREE.Vector3());
    }

    const shipSpot = (index: number) => planet.localToWorld(fleet.position(index).clone());
    const shipNear = (point: THREE.Vector3) => fleet.nearest(planet.worldToLocal(point.clone()));

    function zoomAt(amount: number, x: number, y: number) {
        let anchor = groundAt(x, y);
        // the last stretch always ends beside a ship
        if (amount > 0 && helm.zoom > 0.55 && boatsOnGlobe) {
            const ship = fleet.selected ?? shipNear(anchor ?? helm.position);
            if (ship !== null) anchor = shipSpot(ship);
        }
        helm.zoomBy(amount, anchor);
    }

    function boatUnder(event: PointerEvent) {
        const screen = new THREE.Vector2(window.innerWidth, window.innerHeight);
        return fleet.pick(onScreen(event.clientX, event.clientY), camera, screen, behindLand);
    }

    function behindLand(index: number) {
        const eye = planet.worldToLocal(camera.position.clone());
        const spot = new THREE.Vector3();
        for (let step = 1; step < 24; step++) {
            spot.lerpVectors(eye, fleet.position(index), step / 24);
            const land = terrain.landHeight(spot);
            if (land > 0 && spot.length() < 1 + land) return true;
        }
        return false;
    }

    function flyToShip(index: number) {
        olderShip = null;
        if (helm.zoom > CLOSE && !helm.flying && fleet.selected === index) return;
        destination = index;
        helm.flyTo(shipSpot(index), performance.now());
    }

    function showOlderShip(ship: any) {
        olderShip = ship;
        if (helm.zoom > 0) helm.rise(performance.now());
    }

    function flyToRandomShip() {
        if (!boatsOnGlobe || fleet.count === 0) return;

        const current = helm.flying ? destination : fleet.selected;
        let index = Math.floor(Math.random() * fleet.count);
        if (fleet.count > 1 && index === current) {
            index = (index + 1 + Math.floor(Math.random() * (fleet.count - 1))) % fleet.count;
        }
        flyToShip(index);
    }

    function tap(event: PointerEvent) {
        if (helm.flying) return;
        if (helm.zoom > CLOSE) {
            const index = boatUnder(event);
            if (index !== null) flyToShip(index);
            return;
        }
        const point = groundAt(event.clientX, event.clientY);
        if (!point) return;
        if (!boatsOnGlobe) {
            earlyTap = planet.worldToLocal(point);
            return;
        }
        const index = shipNear(point);
        if (index !== null) flyToShip(index);
    }

    randomShipButton?.addEventListener("click", () => {
        rollDice(randomShipButton.querySelector("svg")!);
        flyToRandomShip();
    });

    window.addEventListener(
        "wheel",
        (event) => {
            if (event.ctrlKey) event.preventDefault();
            // leftover trackpad momentum shouldn't cancel a flight
            if (helm.flying || onPanel(event)) return;
            const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
            const amount = event.deltaY * lines * (event.ctrlKey ? 0.005 : 0.0008);
            zoomAt(THREE.MathUtils.clamp(-amount, -0.12, 0.12), event.clientX, event.clientY);
        },
        { passive: false },
    );
    window.addEventListener("pointerdown", (event) => {
        if (onPanel(event) || event.button !== 0) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (!helm.flying) helm.fling(0, 0);
        drag.moved = pointers.size > 1;
        drag.speed.set(0, 0);
        drag.at = event.timeStamp;
    });
    window.addEventListener("pointermove", (event) => {
        const last = pointers.get(event.pointerId);
        if (!last) {
            if (event.pointerType === "mouse" && !helm.flying) {
                const boat = helm.zoom > CLOSE && !onPanel(event) && boatUnder(event) !== null;
                cover.style.cursor = boat ? "pointer" : "grab";
            }
            return;
        }

        const next = { x: event.clientX, y: event.clientY };
        const [dx, dy] = [next.x - last.x, next.y - last.y];
        if (!drag.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
        drag.moved = true;
        pointers.set(event.pointerId, next);
        cover.style.cursor = "grabbing";

        const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
        if (other) {
            const spread = Math.hypot(next.x - other.x, next.y - other.y) / Math.max(Math.hypot(last.x - other.x, last.y - other.y), 1);
            if (helm.zoom <= CLOSE) helm.pan(dx / 2, dy / 2);
            zoomAt(Math.log(Math.max(spread, 0.1)) / 4.74, (next.x + other.x) / 2, (next.y + other.y) / 2);
            return;
        }
        if (helm.zoom > CLOSE) {
            helm.look(dx, dy);
            return;
        }
        helm.pan(dx, dy);
        const elapsed = Math.max(event.timeStamp - drag.at, 1);
        drag.at = event.timeStamp;
        drag.speed.lerp(new THREE.Vector2(dx / elapsed, dy / elapsed), 0.4);
    });
    window.addEventListener("pointerup", (event) => {
        if (!pointers.delete(event.pointerId) || pointers.size) return;
        cover.style.cursor = "grab";
        if (!drag.moved) tap(event);
        else if (helm.zoom <= CLOSE && event.timeStamp - drag.at < 60) helm.fling(drag.speed.x, drag.speed.y);
    });
    window.addEventListener("pointercancel", (event) => pointers.delete(event.pointerId));

    const front = new THREE.Vector3(0, 0, 1);
    let shownShip: any | null = null;

    const { x: sunX, y: sunY, z: sunZ } = material.uniforms.sunDirection.value as THREE.Vector3;
    const overheadSun = new THREE.Vector3(sunX, sunZ, -sunY);
    function fitWindow() {
        renderer.setSize(window.innerWidth, window.innerHeight);
        aimCamera();
    }
    window.addEventListener("resize", fitWindow);

    function aimCamera() {
        const { innerWidth: width, innerHeight: height } = window;
        camera.aspect = width / height;
        // on phones the details panel covers the lower half, so lift the boat above it
        camera.setViewOffset(width, height, 0, width < 640 ? height * 0.2 * helm.tilt : 0, width, height);
    }

    const pace = new Pace(renderer);
    let wasClose = false;
    let zoomed = false;
    const planetFromWorld = new THREE.Matrix4();

    function updateSea(seconds: number) {
        const { closeUp, seaFromPlanet, seaFromWorld, seaCamera, seaSun, seaDrift } = seaUniforms;
        seaUniforms.seconds.value = seconds;
        closeUp.value = THREE.MathUtils.smoothstep(scrollPos, 0.85, 0.995);
        seaDrift.value.copy(helm.drift);

        sea.position.copy(helm.position);
        sea.quaternion.copy(helm.frame);
        scene.updateMatrixWorld();
        planetFromWorld.copy(planet.matrixWorld).invert();
        seaFromWorld.value.copy(sea.matrixWorld).invert();
        seaFromPlanet.value.multiplyMatrices(seaFromWorld.value, planet.matrixWorld);
        material.uniforms.planetFromSea.value.setFromMatrix4(
            new THREE.Matrix4().extractRotation(seaFromPlanet.value).transpose(),
        );
        nearLand.visible = scrollPos > 0.92;
        sphere.visible = !nearLand.visible;
        seaCamera.value.copy(camera.position).applyMatrix4(seaFromWorld.value);

        flora.update(scrollPos, camera.position.clone().applyMatrix4(planetFromWorld));

        const spaceSun = material.uniforms.sunDirection.value.copy(overheadSun).applyQuaternion(helm.frame);
        const sunDirection = spaceSun.clone().lerp(moon.clone().applyQuaternion(helm.frame), scrollPos).normalize();
        material.uniforms.sunOnPlanet.value.copy(sunDirection).transformDirection(planetFromWorld);
        seaSun.value.copy(sunDirection).transformDirection(seaFromWorld.value);

        fleet.update(scrollPos, seconds, seaFromPlanet.value, seaCamera.value);
        seaPatch.visible = fleet.ready && closeUp.value > 0.99;

        const close = fleet.ready && scrollPos > 0.5;
        sun.target.position.copy(close ? helm.position : scene.position);
        skyLight.position.copy(close ? helm.position : front);
        sun.position.copy(sun.target.position).addScaledVector(sunDirection, 0.02);

        if (zoomed !== scrollPos > 0) {
            zoomed = !zoomed;
            if (!zoomed && !helm.flying) sky.renew();
        }
        sky.update(helm.frame, scrollPos, seconds);
    }

    function moveCamera() {
        const eye = helm.eye.clone();
        const clearance = 1 + terrain.landCeiling(planet.worldToLocal(eye.clone())) + 0.0011;
        if (eye.length() < clearance) eye.setLength(clearance);

        camera.position.copy(eye);
        camera.quaternion.copy(helm.view);
    }

    function render(time: number) {
        if (helm.idle) planet.rotation.y += 0.001;
        planet.updateMatrixWorld();

        if (earlyTap && boatsOnGlobe) {
            const index = fleet.nearest(earlyTap);
            earlyTap = null;
            if (index !== null) flyToShip(index);
        }
        helm.update(performance.now());
        if (helm.zoom < 0.7) fleet.selected = null;
        else if (helm.landing) fleet.selected = destination;
        else if (!helm.flying && helm.zoom > 0.8 && boatsOnGlobe) {
            fleet.selected ??= shipNear(helm.position);
            olderShip = null;
        }
        scrollPos = helm.closeness;

        const night = THREE.MathUtils.smoothstep(helm.zoom, 0.3, 0.75);
        seaUniforms.night.value = night;
        renderer.setClearColor(Utils.interpolateOklab(0x000022, 0x1b2a4a, night), 1);
        sun.intensity = Utils.lerp(3, 0.75, night);
        sun.color.lerpColors(sunColor, moonColor, night);
        skyLight.intensity = Utils.lerp(1.6, 0.65, night);

        atmosphere.scale.setScalar(Utils.lerp(1, 0.99, scrollPos));

        aimCamera();
        moveCamera();
        camera.updateMatrixWorld();

        const ship = olderShip ?? (fleet.selected !== null && helm.zoom > CLOSE ? shipsData[fleet.selected] : null);
        if (ship !== shownShip) {
            shownShip = ship;
            showDetails(ship);
        }

        updateSea(time / 1000);

        dot.material.opacity = Utils.lerp(0.5, 0, night);

        material.uniforms.waterLevel.value = waterLevel();
        material.uniforms.planetAmplitude.value = planetAmplitude();
        atmosphereMaterial.uniforms.uCameraPos.value.copy(camera.position);
        material.uniforms.scrollPos.value =
            atmosphereMaterial.uniforms.scrollPos.value =
            scrollPos;

        const closeNow = scrollPos === 1;
        dot.visible = atmosphere.visible = !closeNow;
        renderer.shadowMap.autoUpdate = fleet.group.visible;
        if (wasClose !== closeNow) {
            wasClose = closeNow;
            pace.restart();
        }
        pace.tick(time);
        renderer.render(scene, camera);

        if (!initialised) {
            initialised = true;
            showProgress("Worldbuilding", 1);
            animate("#app > #cover", {
                opacity: 0,
                ease: "inOutSine",
                duration: 1_000,
                delay: 500,
                onComplete: () => cover.replaceChildren(),
            });
        }
    }
    await worldbuilt(0.92);
    await renderer.compileAsync(scene, camera);
    renderer.setAnimationLoop(render);
}
