import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
//@ts-expect-error It wants three.meshline types
import { MeshLine, MeshLineMaterial, MeshLineRaycast } from "three.meshline";
import * as Utils from "../lib/utils";
import {
    fragmentShader,
    vertexShader,
    NoisePointGenerator,
    vertexIdentityShader,
    fragmentAtmosphereShader,
    perlin,
} from "../lib/gpu";
import { boatMaterial, prepareBoatGeometry } from "../lib/boat";
import { buildSeaPatch, SEA_UNIT, seaUniforms, swellHeight } from "../lib/sea";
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

let zoomingInToShipStartTime: DOMHighResTimeStamp | null = null;
let scrollPos = 0;
window.addEventListener("wheel", (e) => {
    if (zoomingInToShipStartTime) return;

    scrollPos += e.deltaY / 1_000;
    scrollPos = Math.max(0, Math.min(1, scrollPos));
});

let clicked = false;
window.addEventListener("mousedown", (e) => {
    if ((e.target as HTMLElement).closest("#details, .topbar, .notice")) return;
    clicked = true;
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
<p class="actions">${links.filter(Boolean).join("")}</p>
`;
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

    const shipCount = shipsData.length;
    let ships: THREE.InstancedMesh;
    let detailedShip: THREE.Mesh;

    const planetAmplitude = () => 1.5;
    const waterLevel = () => 0.65;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
        75,
        window.innerWidth / window.innerHeight,
        0.001,
        1000,
    );

    // Detect mobile for performance optimizations
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) 
        || window.innerWidth < 768;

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
            waterLevel: { value: 0.5 },
            planetAmplitude: { value: 0.5 },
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
    planet.add(sphere);
    planet.rotation.z = Utils.rad(23.5);
    camera.position.z = 2;

    const atmosphereGeometry = geometry.clone();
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

    let shipGeometry: THREE.BufferGeometry;
    const shipMaterial = boatMaterial(perlin);

    renderer.shadowMap.enabled = true;
    const sun = new THREE.DirectionalLight(0xfff0dc, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(isMobile ? 1024 : 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.00001;
    Object.assign(sun.shadow.camera, { left: -0.004, right: 0.004, top: 0.004, bottom: -0.004, near: 0.005, far: 0.035 });
    const skyLight = new THREE.HemisphereLight(0xbfdcf5, 0x1c4a63, 1.6);
    scene.add(sun, sun.target, skyLight);

    const seaPatch = buildSeaPatch(perlin, isMobile);
    planet.add(seaPatch);

    const closeSun = new THREE.Vector3(-0.72, 0.5, -0.3).normalize();
    const sky = new Sky(renderer, perlin, closeSun, isMobile);
    scene.add(sky.dome);

    // Ship color configuration - green if created in last month, otherwise white
    function getShipColor(shipData: any, index: number): THREE.Color {
        const oneMonthAgo = Date.now() / 1000 - 30 * 24 * 60 * 60;
        
        if (shipData.approved_at > oneMonthAgo) {
            return new THREE.Color(0x17a852); // Green for recent ships
        }
        
        return new THREE.Color(0xf1f3f2); // White for older ships
    }

    gltfLoader.load("/models/ship_lod_high.gltf", (gltf) => {
        shipGeometry = prepareBoatGeometry((gltf.scene.children[0] as THREE.Mesh).geometry);

        detailedShip = new THREE.Mesh(shipGeometry, boatMaterial(perlin));
        detailedShip.castShadow = true;
        detailedShip.receiveShadow = true;
        detailedShip.scale.setScalar(0);

        planet.add(detailedShip);

        seaPatch.visible = true;
        renderer.compileAsync(scene, camera);
        seaPatch.visible = false;
    });

    gltfLoader.load(
        "/models/ship_lod0.gltf",
        (gltf) => {
            shipGeometry = prepareBoatGeometry((gltf.scene.children[0] as THREE.Mesh).geometry);

            ships = new THREE.InstancedMesh(shipGeometry, shipMaterial, shipCount);
            ships.instanceMatrix.setUsage(THREE.StaticDrawUsage); // https://www.khronos.org/opengl/wiki/Buffer_Object#Buffer_Object_Usage

            // Initialize instance colors (required for setColorAt to work)
            const defaultColor = new THREE.Color(0xffffff);
            for (let i = 0; i < shipCount; i++) {
                ships.setColorAt(i, defaultColor);
            }

            const noiseGenerator = new NoisePointGenerator(renderer);
            let dummyShipTransform = new THREE.Object3D();

            const genShips = () => {
                if (ships) planet.remove(ships);
                const waterPoints = noiseGenerator.generatePoints(
                    waterLevel(),
                    planetAmplitude(),
                    shipCount,
                );

                // function hashStringToColor(str: string): number {
                //   let hash = 0x811c9dc5; // FNV offset basis

                //   for (let i = 0; i < str.length; i++) {
                //     hash ^= str.charCodeAt(i);
                //     hash = Math.imul(hash, 0x01000193); // FNV prime
                //   }

                //   // Ensure positive and in range 0x000000-0xffffff
                //   return Math.abs(hash) % 0x1000000;
                // }

                for (let i = 0; i < waterPoints.length; i++) {
                    const x = waterPoints[i].x;
                    const y = waterPoints[i].y;
                    const z = waterPoints[i].z;
                    dummyShipTransform.position.set(x, y, z);

                    // Create quaternion
                    const normal = new THREE.Vector3(x, y, z).normalize();
                    const up = new THREE.Vector3(0, 1, 0);

                    // Create rotation matrix from orthogonal vectors
                    const right = new THREE.Vector3()
                        .crossVectors(up, normal)
                        .normalize();
                    const adjustedUp = new THREE.Vector3()
                        .crossVectors(normal, right)
                        .normalize();

                    const rotMatrix = new THREE.Matrix4().makeBasis(
                        right,
                        adjustedUp,
                        normal,
                    );

                    // Set quaternion from rotation matrix
                    dummyShipTransform.quaternion.setFromRotationMatrix(rotMatrix);
                    dummyShipTransform.rotateX(Utils.rad(90));
                    dummyShipTransform.rotateY(Math.random() * 2 * Math.PI);

                    dummyShipTransform.updateMatrix();
                    ships.setMatrixAt(i, dummyShipTransform.matrix);
                    ships.setColorAt(i, getShipColor(shipsData[i], i));
                }
                ships.instanceColor!.needsUpdate = true;
                planet.add(ships);
            };
            genShips();
        },
        // called while loading is progressing
        function (xhr) {
            console.log((xhr.loaded / xhr.total) * 100 + "% loaded");
        },
        // called when loading has errors
        function (error) {
            console.log("An error happened", error);
        },
    );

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

    const pickHelper = new Utils.PickHelper();

    // const sa = new THREE.PlaneGeometry(0.05, 0.05);
    const sa = new THREE.PlaneGeometry(0.1, 0.1);
    const sm = new THREE.MeshBasicMaterial({
        color: 0x0000ff,
        opacity: 0.5,
        transparent: true,
    });
    const s = new THREE.Mesh(sa, sm);
    const s2 = new THREE.Mesh(
        sa,
        new THREE.MeshBasicMaterial({
            color: 0x00ff00,
            opacity: 0.5,
            transparent: true,
        }),
    );
    s.userData.ignore = true;
    s2.userData.ignore = true;
    // scene.add(s);
    // scene.add(s2);

    const lineMat = new MeshLineMaterial({
        useMap: false,
        color: new THREE.Color(0xff0000),
        opacity: 1,
        resolution: new THREE.Vector2(window.innerWidth, window.innerHeight), // Required by MeshLineMaterial
        sizeAttenuation: false,
        lineWidth: 10,
    });
    const line = new MeshLine();
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, 0), // Start with same points to hide line initially
    ]);
    line.setGeometry(lineGeo);
    const lineMesh = new THREE.Mesh(line.geometry, lineMat);
    lineMesh.frustumCulled = false; // Prevents the line from disappearing when out of view
    // scene.add(lineMesh);

    function easeInOutCubic(x: number): number {
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    }

    let selectedPosition: THREE.Vector3;
    let selectedShipIndex: number | null;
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

    let zoomed = false;
    const seaToPlanet = new THREE.Matrix4();

    function updateSea(seconds: number) {
        const { closeUp, hasBoat, seaFromPlanet, seaCamera, seaSun } = seaUniforms;
        const boatShown = Boolean(detailedShip && ships) && selectedShipIndex != null && scrollPos > 0.5;
        seaUniforms.seconds.value = seconds;
        closeUp.value = THREE.MathUtils.smoothstep(scrollPos, 0.85, 0.995);
        hasBoat.value = boatShown ? 1 : 0;
        seaPatch.visible = boatShown && closeUp.value > 0.99;

        const sunDirection = spaceSun.clone().lerp(closeSun.clone().applyQuaternion(s2.quaternion), scrollPos).normalize();
        skyLight.position.set(0, 0, 1);

        if (boatShown) {
            seaPatch.position.copy(detailedShip.position);
            seaPatch.quaternion.copy(detailedShip.quaternion);

            const reach = 0.7;
            const height = (x: number, z: number) => swellHeight(x, z, seconds) * closeUp.value;
            const pitch = Math.atan2(height(reach, 0) - height(-reach, 0), 2 * reach);
            const roll = Math.atan2(height(0, -reach / 2) - height(0, reach / 2), reach);
            detailedShip.translateY(((height(reach, 0) + height(-reach, 0) + height(0, 0)) / 3) * SEA_UNIT);
            detailedShip.quaternion.multiply(
                new THREE.Quaternion().setFromEuler(new THREE.Euler(roll * 0.6, 0, pitch * 0.8)),
            );
            planet.updateMatrixWorld();
            detailedShip.getWorldPosition(sun.target.position);
            skyLight.position.copy(sun.target.position).normalize();
        } else {
            sun.target.position.set(0, 0, 0);
            if (selectedPosition?.lengthSq()) {
                seaPatch.position.copy(planet.worldToLocal(selectedPosition.clone()));
                seaPatch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), seaPatch.position.clone().normalize());
            }
        }

        material.uniforms.sunOnPlanet.value.copy(sunDirection).transformDirection(planet.matrixWorld.clone().invert());
        sun.position.copy(sun.target.position).addScaledVector(sunDirection, 0.02);
        seaPatch.updateMatrixWorld();
        seaToPlanet.compose(seaPatch.position, seaPatch.quaternion, seaPatch.scale);
        seaFromPlanet.value.copy(seaToPlanet).invert();
        if (zoomed !== scrollPos > 0) {
            zoomed = !zoomed;
            if (zoomed) sky.start();
        }
        sky.update(s2.quaternion, seaPatch.getWorldQuaternion(new THREE.Quaternion()), scrollPos);
        seaPatch.worldToLocal(seaCamera.value.copy(camera.position));
        seaSun.value.copy(sunDirection).transformDirection(seaPatch.matrixWorld.clone().invert());
    }

    function render(time: number) {
        renderer.setClearColor(
            Utils.interpolateOklab(0x000022, 0x3d6db7, scrollPos),
            1,
        );

        atmosphere.scale.setScalar(Utils.lerp(1, 0.99, scrollPos));

        aimCamera();

        planet.rotation.y += scrollPos === 0 ? 0.001 : 0;

        if (scrollPos <= 0) {
            const [object] = pickHelper.pick(pickPosition, sphere, camera);
            const p = object?.point || new THREE.Vector3();
            s.position.copy(p);
            s2.position.copy(p);

            if (ships) {
                const nearestShip = findNearestShip(
                    planet.clone().worldToLocal(p.clone()),
                    ships,
                    shipCount,
                );
                if (nearestShip?.position && object) {
                    if (clicked) {
                        zoomingInToShipStartTime = performance.now();
                    }

                    selectedShipIndex = nearestShip.index;
                    s.material.color = new THREE.Color(0xff0000);

                    s.position.copy(planet.localToWorld(nearestShip.position.clone()));
                    s2.position.copy(planet.localToWorld(nearestShip.position.clone()));

                    // Ship position is already in planet space, so use directly
                    lineGeo.setFromPoints([
                        new THREE.Vector3(0, 0, 1.5),
                        planet.clone().localToWorld(nearestShip.position.clone()),
                    ]);

                    // 2. Update the MeshLine with the new geometry
                    line.setGeometry(lineGeo);

                    // 3. Make sure the mesh has the updated geometry
                    lineMesh.geometry = line.geometry;

                    // Make the line visible
                    lineMesh.visible = true;
                } else {
                    s.material.color = new THREE.Color(0x0000ff);
                    // Hide the line when not needed
                    lineMesh.visible = false;

                    selectedShipIndex = null;
                }
            }

            // Create quaternion
            const normal = s.position.clone().normalize();
            const up = new THREE.Vector3(0, 1, 0);

            // Create rotation matrix from orthogonal vectors
            const right = new THREE.Vector3().crossVectors(up, normal).normalize();
            const adjustedUp = new THREE.Vector3()
                .crossVectors(normal, right)
                .normalize();

            const rotMatrix = new THREE.Matrix4().makeBasis(
                right,
                adjustedUp,
                normal,
            );

            // Set quaternion from rotation matrix
            s.quaternion.setFromRotationMatrix(rotMatrix);

            // Then, a q that is perp to the tangent and the angle bisecting s and camera.pos
            const toCamera = new THREE.Vector3()
                .subVectors(camera.position, s.position)
                .normalize();

            // Project toCamera onto the tangent plane of the surface
            const projectedToCamera = new THREE.Vector3()
                .copy(toCamera)
                .sub(normal.clone().multiplyScalar(toCamera.dot(normal)))
                .normalize();

            // This will be s2's normal (pointing toward camera but in tangent plane)
            const normal2 = projectedToCamera;

            // s2's up direction is the normal of s (perpendicular to s's surface)
            const up2 = normal.clone();

            // Complete the basis with right2
            const right2 = new THREE.Vector3().crossVectors(up2, normal2).normalize();

            // Construct the rotation matrix and set the quaternion
            const rotMatrix2 = new THREE.Matrix4().makeBasis(right2, up2, normal2);
            s2.quaternion.setFromRotationMatrix(rotMatrix2);

            s2.position.add(
                up2.multiplyScalar(0.0035).add(normal2.multiplyScalar(0.008)),
            );

            selectedPosition = p;
        }

        if (selectedPosition) {
            // Use spherical interpolation for camera path to avoid phasing through terrain
            // Start position: (0, 0, 2), End position: s2.position
            const startPos = new THREE.Vector3(0, 0, 2);
            const endPos = s2.position.clone();
            
            // Get directions and distances
            const startDir = startPos.clone().normalize();
            const endDir = endPos.clone().normalize();
            const startDist = startPos.length();
            const endDist = endPos.length();
            
            // Spherically interpolate the direction (arc on unit sphere)
            const slerpDir = startDir.clone().lerp(endDir, scrollPos).normalize();
            
            // Linearly interpolate the distance, but add an arc bump to stay above terrain
            // The bump peaks mid-zoom to lift camera over mountains
            const arcBump = Math.sin(scrollPos * Math.PI) * 0.4;
            const baseDist = Utils.lerp(startDist, endDist, scrollPos);
            const finalDist = baseDist + arcBump;
            
            // Combine direction and distance
            const cp = slerpDir.multiplyScalar(finalDist);
            
            camera.position.copy(cp);

            camera.quaternion.slerpQuaternions(
                new THREE.Quaternion(),
                s2.quaternion,
                scrollPos,
            );
        }

        const ship = selectedShipIndex !== null && scrollPos > 0.5 ? shipsData[selectedShipIndex] : null;
        if (ship !== shownShip) {
            shownShip = ship;
            showDetails(ship);
        }

        if (ships && detailedShip) {
            const dummy = new THREE.Object3D();
            const lerpedShipGeometryScale = Utils.lerp(1, 0.2, scrollPos);
            const cameraSpot = planet.worldToLocal(s2.position.clone());
            const boatSpot = planet.worldToLocal(s.position.clone());
            const clearance = 0.006;

            for (let i = 0; i < ships.count; i++) {
                ships.getMatrixAt(i, dummy.matrix);
                dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);

                /* Oh my god the > 0.5 might be my most genius move ever.
                 * If you omit it you can see all the models change LOD upon hover.
                 * Only changing it as you're zooming in means that it's probably
                 * out of view while the camera is zooming into it.
                 * Even if it's visible for the duration of the zoom, you can't discern
                 * the LOD switch because of the camera movement.
                 * IT'S SO SMOOTH WTF 😭
                 */
                dummy.scale.setScalar(lerpedShipGeometryScale);
                if (selectedShipIndex === i && scrollPos > 0.5) {
                    detailedShip.position.copy(dummy.position);
                    detailedShip.rotation.copy(dummy.rotation);
                    detailedShip.scale.copy(dummy.scale);
                    
                    // Match the color of the selected ship (green for recent, white otherwise)
                    const shipColor = getShipColor(shipsData[i], i);
                    (detailedShip.material as THREE.MeshStandardMaterial).color.copy(shipColor);
                    seaUniforms.hullColor.value.copy(shipColor);

                    dummy.scale.setScalar(0.000000001);
                }
                else if (
                    scrollPos > 0.5 &&
                    (dummy.position.distanceTo(cameraSpot) < clearance || dummy.position.distanceTo(boatSpot) < clearance)
                ) {
                    dummy.scale.setScalar(0.000000001);
                }
                dummy.updateMatrix();
                ships.setMatrixAt(i, dummy.matrix);
            }

            ships.instanceMatrix.needsUpdate = true;
        }

        if (ships) clicked = false;
        updateSea(time / 1000);

        const zoomEaseTime = 1_500;
        if (zoomingInToShipStartTime) {
            if (performance.now() - zoomingInToShipStartTime > zoomEaseTime) {
                zoomingInToShipStartTime = null;
                scrollPos = 1;
            } else {
                scrollPos = easeInOutCubic(
                    (performance.now() - zoomingInToShipStartTime) / zoomEaseTime,
                );
            }
        }

        // if (scrollPos <= 0 && clicked) {
        //   // Calculate angle tangent to planet at point p
        //   // Step 1: Draw line between point and planet origin
        //   console.log(p.normalize());
        //   camera.rotation.setFromVector3(
        //     new THREE.Vector3(0, 0, 0).lerp(upDir, scrollPos),
        //   );
        // }

        dot.material.opacity = Utils.lerp(0.5, 0, scrollPos);

        material.uniforms.waterLevel.value = waterLevel();
        material.uniforms.planetAmplitude.value = planetAmplitude();
        atmosphereMaterial.uniforms.uCameraPos.value.copy(camera.position);
        material.uniforms.scrollPos.value =
            atmosphereMaterial.uniforms.scrollPos.value =
            scrollPos;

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

function findNearestShip(
    pickedPosition: THREE.Vector3,
    ships: any,
    shipCount: number,
) {
    let minDistance = Infinity;
    let nearestShipIndex = -1;
    const shipPosition = new THREE.Vector3();
    const dummyMatrix = new THREE.Matrix4();

    // Loop through all ship instances
    for (let i = 0; i < shipCount; i++) {
        // Get the position of this ship instance from its matrix
        ships.getMatrixAt(i, dummyMatrix);
        shipPosition.setFromMatrixPosition(dummyMatrix);

        // Calculate distance to picked position
        const distance = pickedPosition.distanceTo(shipPosition);

        // Update if this is the closest ship so far
        if (distance < minDistance) {
            minDistance = distance;
            nearestShipIndex = i;
        }
    }

    return {
        index: nearestShipIndex,
        distance: minDistance,
        position:
            nearestShipIndex >= 0
                ? (() => {
                    const pos = new THREE.Vector3();
                    ships.getMatrixAt(nearestShipIndex, dummyMatrix);
                    pos.setFromMatrixPosition(dummyMatrix);
                    return pos;
                })()
                : null,
    };
}