import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import * as Utils from "../lib/utils";
import {
    fragmentShader,
    vertexShader,
    TerrainMap,
    drawLandMap,
    land,
    buildNearLand,
    vertexIdentityShader,
    fragmentAtmosphereShader,
    perlin,
} from "../lib/gpu";
import { prepareBoatGeometry } from "../lib/boat";
import { Fleet } from "../lib/fleet";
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

const loadingLine = document.getElementById("line")!;
loadingLine.setAttribute("stroke-dasharray", "1800");
loadingLine.style.strokeDashoffset = "1800px";

let initialised = false;

document.addEventListener("DOMContentLoaded", () => {
    if (document.querySelector(canvasSelector)) {
        buildScene();
    }
});

const ZOOM_TIME = 1_500;
const TAP_SLOP = 8;
const PANELS = "#details, #random-ship, .topbar, .notice";
const onPanel = (e: Event) => (e.target as HTMLElement).closest?.(PANELS);

const helm = new Helm();
let zoom: { from: number; to: number; start: DOMHighResTimeStamp } | null = null;
let scrollPos = 0;

function zoomTo(to: number) {
    zoom = { from: scrollPos, to, start: performance.now() };
}

window.addEventListener("wheel", (e) => {
    if (zoom || helm.sailing || onPanel(e)) return;

    scrollPos += e.deltaY / 1_000;
    scrollPos = Math.max(0, Math.min(1, scrollPos));
});

window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && scrollPos > 0 && !helm.sailing) zoomTo(0);
});

let clicked = false;
window.addEventListener("mousedown", (e) => {
    if (!onPanel(e)) clicked = true;
});

function showDetails(ship: any | null) {
    const details = document.getElementById("details")!;
    if (!ship) {
        details.innerHTML = "";
        return;
    }

    const name = ship.code_url?.match(/github\.com\/[^/]+\/([^/?#]+)/)?.[1].replace(/\.git$/, "") ?? ship.ysws;
    const facts = [name === ship.ysws ? "" : ship.ysws, ship.country, ship.hours ? `${ship.hours} ${ship.hours === 1 ? "hour" : "hours"}` : ""];
    const links = [Utils.externalLink(ship.demo_url, "Demo"), Utils.externalLink(ship.code_url, "Code")];

    details.innerHTML = `
${ship.screenshot ? `<img src="/api/v1/screenshots/${encodeURIComponent(ship.id)}" alt="" onerror="this.remove()">` : ""}
<h2>${Utils.escapeHtml(name)}</h2>
<p class="muted">${Utils.escapeHtml(facts.filter(Boolean).join(", "))}</p>
<p>${Utils.escapeHtml(ship.description)}</p>
<p class="actions">${links.filter(Boolean).join("")}<button type="button" class="button">Back to globe</button></p>
`;
    details.querySelector("button")!.addEventListener("click", () => zoomTo(0));
}

// Cache expiry time in milliseconds (1 hour)
const CACHE_KEY = "globe";
const CACHE_EXPIRY_MS = 60 * 60 * 1000;

async function loadShips() {
    loadingProgressDisplay.textContent = "Loading ships";

    let cached = await localforage.getItem(CACHE_KEY) as { ships: any[]; timestamp: number } | null;
    if (!cached || Date.now() - cached.timestamp >= CACHE_EXPIRY_MS) {
        const response = await fetch("/globe.json");
        if (!response.ok) throw new Error(`Failed to load ships: ${response.status}`);

        cached = { ships: await response.json(), timestamp: Date.now() };
        await localforage.setItem(CACHE_KEY, cached);
        await Promise.all(["ships", "ships_cache"].map((key) => localforage.removeItem(key)));
    }

    loadingLine.style.strokeDashoffset = "0px";
    return cached.ships;
}

async function buildScene() {
    const canvas = document.querySelector(canvasSelector) as HTMLCanvasElement;

    const shipsData = await loadShips();
    loadingProgressDisplay.textContent = "Worldbuilding";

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

    // Lower geometry detail on mobile
    const facets = new THREE.IcosahedronGeometry(1, isMobile ? 50 : 90);
    facets.deleteAttribute("uv");
    const geometry = mergeVertices(facets);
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
    planet.add(sphere, nearLand);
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
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(isMobile ? 1024 : 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.00001;
    Object.assign(sun.shadow.camera, { left: -0.004, right: 0.004, top: 0.004, bottom: -0.004, near: 0.005, far: 0.035 });
    const skyLight = new THREE.HemisphereLight(0xbfdcf5, 0x1c4a63, 1.6);
    scene.add(sun, sun.target, skyLight);

    const sea = new THREE.Group();
    sea.scale.setScalar(SEA_UNIT);
    const seaPatch = buildSeaPatch(perlin, perlin + land, material.uniforms);
    sea.add(seaPatch);
    // nearest first, so hidden pixels are skipped
    seaPatch.renderOrder = 1;
    nearLand.renderOrder = sphere.renderOrder = 2;
    scene.add(sea);

    const closeSun = new THREE.Vector3(-0.72, 0.5, -0.3).normalize();
    const sky = new Sky(renderer, perlin, closeSun);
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

    const terrain = new TerrainMap(renderer, waterLevel(), planetAmplitude());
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

    function getCanvasRelativePosition(event: MouseEvent) {
        const rect = canvas.getBoundingClientRect();
        return {
            x: ((event.clientX - rect.left) * canvas.width) / rect.width,
            y: ((event.clientY - rect.top) * canvas.height) / rect.height,
        };
    }

    const pickPosition = new THREE.Vector2();
    clearPickPosition();

    function setPickPosition(event: MouseEvent) {
        const pos = getCanvasRelativePosition(event);
        pickPosition.x = (pos.x / canvas.width) * 2 - 1;
        pickPosition.y = (pos.y / canvas.height) * -2 + 1; // note we flip Y
    }

    function clearPickPosition() {
        // unlike the mouse which always has a position
        // if the user stops touching the screen we want
        // to stop picking. For now we just pick a value
        // unlikely to pick something
        pickPosition.x = -100000;
        pickPosition.y = -100000;
    }

    window.addEventListener("mousemove", setPickPosition);
    window.addEventListener("mousedown", setPickPosition);
    window.addEventListener("mouseout", clearPickPosition);
    window.addEventListener("mouseleave", clearPickPosition);

    const cover = document.getElementById("cover")!;
    let drag: { id: number; x: number; y: number; moved: boolean } | null = null;

    function boatUnder(event: PointerEvent) {
        setPickPosition(event);
        const screen = new THREE.Vector2(window.innerWidth, window.innerHeight);
        return fleet.pick(pickPosition, camera, screen, behindLand);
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

    function sailTo(index: number) {
        scrollPos = 1;
        zoom = null;
        const target = planet.localToWorld(fleet.position(index).clone());
        helm.sailTo(target, performance.now());
        nextShip = index;
    }

    function zoomToRandomShip() {
        if (!boatsOnGlobe || fleet.count === 0) return;

        let index = Math.floor(Math.random() * fleet.count);
        if (fleet.count > 1 && index === fleet.selected) {
            index = (index + 1 + Math.floor(Math.random() * (fleet.count - 1))) % fleet.count;
        }

        if (scrollPos > 0.5) {
            sailTo(index);
            return;
        }

        aimed = true;
        fleet.selected = index;
        const point = planet.localToWorld(fleet.position(index).clone());
        helm.place(point, viewer);
        zoomTo(1);
    }

    randomShipButton?.addEventListener("click", zoomToRandomShip);

    window.addEventListener("pointerdown", (event) => {
        if (onPanel(event) || !event.isPrimary || event.button !== 0 || scrollPos < 0.9 || zoom || helm.sailing) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    });
    window.addEventListener("pointermove", (event) => {
        if (drag?.id === event.pointerId) {
            const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
            if (!drag.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
            helm.look(dx, dy);
            Object.assign(drag, { x: event.clientX, y: event.clientY, moved: true });
            cover.style.cursor = "grabbing";
        } else if (event.pointerType === "mouse") {
            const close = scrollPos > 0.9 && !onPanel(event) && !helm.sailing;
            cover.style.cursor = close ? (boatUnder(event) === null ? "grab" : "pointer") : "";
        }
    });
    window.addEventListener("pointerup", (event) => {
        if (drag?.id !== event.pointerId) return;
        const { moved } = drag;
        drag = null;
        cover.style.cursor = "grab";
        if (moved) return;
        const index = boatUnder(event);
        if (index !== null) sailTo(index);
    });
    window.addEventListener("pointercancel", () => (drag = null));

    const pickHelper = new Utils.PickHelper();

    function easeInOutCubic(x: number): number {
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    }

    const front = new THREE.Vector3(0, 0, 1);
    const viewer = new THREE.Vector3(0, 0, 2);
    let nextShip: number | null = null;
    let shownShip: any | null = null;

    const spaceSun = material.uniforms.sunDirection.value as THREE.Vector3;
    function fitWindow() {
        renderer.setSize(window.innerWidth, window.innerHeight);
        aimCamera();
    }
    window.addEventListener("resize", fitWindow);

    function aimCamera() {
        const { innerWidth: width, innerHeight: height } = window;
        camera.aspect = width / height;
        // on phones the details panel covers the lower half, so lift the boat above it
        camera.setViewOffset(width, height, 0, width < 640 ? height * 0.2 * scrollPos : 0, width, height);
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
        nearLand.visible = scrollPos > 0.93;
        sphere.visible = !nearLand.visible;
        seaCamera.value.copy(camera.position).applyMatrix4(seaFromWorld.value);

        const sunDirection = spaceSun.clone().lerp(closeSun.clone().applyQuaternion(helm.frame), scrollPos).normalize();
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
            if (!zoomed) sky.renew();
        }
        sky.update(helm.frame, scrollPos);
    }

    let aimed = false;

    /** Picks the ship to fly to, once the visitor clicks or starts to scroll in. */
    function aimFromSpace() {
        aimed = true;
        const [hit] = pickHelper.pick(pickPosition, sphere, camera);
        const point = hit?.point ?? front.clone();
        fleet.selected = fleet.nearest(planet.worldToLocal(point.clone()));
        if (fleet.selected !== null) point.copy(planet.localToWorld(fleet.position(fleet.selected).clone()));
        helm.place(point, viewer);
        if (scrollPos > 0) return;
        if (hit && fleet.selected !== null) zoomTo(1);
        else aimed = false;
    }

    function moveCamera() {
        const eye = helm.eye.clone();
        const clearance = 1 + terrain.landCeiling(planet.worldToLocal(eye.clone())) + 0.0011;
        if (eye.length() < clearance) eye.setLength(clearance);

        // an arc around the globe, lifted halfway to clear the mountains
        const distance = Utils.lerp(viewer.length(), eye.length(), scrollPos) + Math.sin(scrollPos * Math.PI) * 0.4;
        camera.position
            .copy(viewer)
            .normalize()
            .lerp(eye.normalize(), scrollPos)
            .setLength(distance);
        camera.quaternion.identity().slerp(helm.view, scrollPos);
    }

    function render(time: number) {
        renderer.setClearColor(
            Utils.interpolateOklab(0x000022, 0x3d6db7, scrollPos),
            1,
        );

        atmosphere.scale.setScalar(Utils.lerp(1, 0.99, scrollPos));

        aimCamera();

        planet.rotation.y += scrollPos === 0 ? 0.001 : 0;
        planet.updateMatrixWorld();

        if (scrollPos <= 0 && !zoom) aimed = false;
        if (!aimed && (scrollPos > 0 || (clicked && boatsOnGlobe))) aimFromSpace();
        helm.update(performance.now());
        if (helm.halfway && nextShip !== null) {
            fleet.selected = nextShip;
            nextShip = null;
        }
        moveCamera();
        camera.updateMatrixWorld();

        const ship = fleet.selected !== null && scrollPos > 0.5 ? shipsData[fleet.selected] : null;
        if (ship !== shownShip) {
            shownShip = ship;
            showDetails(ship);
        }

        if (boatsOnGlobe) clicked = false;
        updateSea(time / 1000);

        if (zoom) {
            const progress = Math.min(1, (performance.now() - zoom.start) / ZOOM_TIME);
            scrollPos = progress === 1 ? zoom.to : Utils.lerp(zoom.from, zoom.to, easeInOutCubic(progress));
            if (progress === 1) zoom = null;
        }

        dot.material.opacity = Utils.lerp(0.5, 0, scrollPos);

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
            animate("#app > #cover", {
                opacity: 0,
                ease: "inOutSine",
                duration: 1_000,
                delay: 500,
            });
        }
    }
    renderer.setAnimationLoop(render);
}
