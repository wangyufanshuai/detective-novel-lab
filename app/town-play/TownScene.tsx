"use client";

import { useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { createTownNavigator, type TownDestination, type TownNavigationData, type TownPoint } from "@/lib/riverbend-navigation";
import { batchTownResidents } from "./resident-batching";
import { createRefreshCadence } from "./frame-cadence";
import { createResidentMotion, RESIDENT_RADIUS } from "./resident-motion";
import { chooseTownInteraction, type TownInteraction } from "./town-interaction";
import { clockHours, easeGrade, gradeAt } from "./town-lighting";
import { createLampPools } from "./town-lamplight";
import { createRain } from "./town-rain";
import { createUmbrellas } from "./town-umbrellas";
import { RESIDENT_MANIFEST_URL, TOWN_MANIFEST_URL, townAssetUrls, townDelivery } from "./town-assets";
import { easeWeather, fogRange, weatherAt, weatherGrade, type Weather } from "./town-weather";
import { createResidentEncounter } from "./resident-encounter";
import { createWorldLabels, type TownEmote, type TownPlaceTag } from "./world-labels";
import styles from "./town-play.module.css";
import type { TownPlayView } from "@/lib/town-play-contract";
import { THICK_FOG, WET } from "@/packages/engine/src/riverbend-weather";

export interface TownSnapshot {
  position: TownPoint;
  nearby: TownDestination | null;
  interaction: TownInteraction | null;
  moving: boolean;
  areaId: string;
}
export interface TownSceneControls { capture: () => string | null }
interface Props {
  keys: RefObject<Set<string>>;
  overview: boolean;
  paused: boolean;
  /** Another view covers the town (an interior): skip drawing entirely. */
  suspended?: boolean;
  conversationActorId: string | null;
  lantern: boolean;
  quality: "high" | "balanced";
  waypoint: TownPoint | null;
  placeTags: TownPlaceTag[];
  /** Expression per actor id; the conversation partner defaults to "talk". */
  emotes: Record<string, TownEmote>;
  onMarkPlace: (sceneId: string) => void;
  worldView: TownPlayView | null;
  restore: { key: string; sceneId: string } | null;
  onReady: (destinations: TownDestination[], controls: TownSceneControls) => void;
  onUpdate: (snapshot: TownSnapshot) => void;
  onError: (message: string) => void;
}

export default function TownScene(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  useEffect(() => { live.current = props; }, [props]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let stopped = false, frame = 0;
    const abort = new AbortController();
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); }
    catch { live.current.onError("浏览器未能开启三维画面，请启用硬件加速后重试。"); return; }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor("#abbac0");
    renderer.domElement.setAttribute("aria-label", "河湾小镇三维场景");
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog("#abbac0", 105, 175);
    const camera = new THREE.OrthographicCamera(-20, 20, 11, -11, .1, 240);
    const hemisphere = new THREE.HemisphereLight("#e2edf4", "#b4a17e", 1.65);
    scene.add(hemisphere);
    const sun = new THREE.DirectionalLight("#fff0cd", 3.0);
    sun.position.set(-25, 42, 35);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -50, right: 50, top: 48, bottom: -48, near: .5, far: 135 });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -.0002;
    sun.shadow.normalBias = .04;
    sun.shadow.radius = 2.5;
    scene.add(sun);
    const fill = new THREE.DirectionalLight("#dce8f7", .65);
    fill.position.set(10, 20, -30);
    scene.add(fill);
    const lamp = new THREE.PointLight("#ffce7a", 0, 7, 2);
    scene.add(lamp);
    const ring = new THREE.Mesh(new THREE.RingGeometry(.40, .46, 40), new THREE.MeshBasicMaterial({ color: "#f5cf79", side: THREE.DoubleSide, depthTest: false }));
    ring.rotation.x = -Math.PI / 2; ring.renderOrder = 5;
    scene.add(ring);
    const marker = new THREE.Mesh(new THREE.RingGeometry(.62, .74, 40), new THREE.MeshBasicMaterial({ color: "#dcaf5a", side: THREE.DoubleSide, depthTest: false, transparent: true }));
    marker.rotation.x = -Math.PI / 2; marker.renderOrder = 4; marker.visible = false;
    scene.add(marker);
    // Where a tap or click asked the detective to walk; fades as they arrive.
    const tapMark = new THREE.Mesh(new THREE.RingGeometry(.2, .28, 32), new THREE.MeshBasicMaterial({ color: "#f5cf79", side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: .85 }));
    tapMark.rotation.x = -Math.PI / 2; tapMark.renderOrder = 4; tapMark.visible = false;
    scene.add(tapMark);
    const contactRing = new THREE.Mesh(new THREE.RingGeometry(.65, .69, 40), new THREE.MeshBasicMaterial({ color: "#ebc980", side: THREE.DoubleSide, depthTest: false }));
    contactRing.rotation.x = -Math.PI / 2; contactRing.renderOrder = 4; contactRing.visible = false;
    scene.add(contactRing);
    let aspect = 16 / 9, quality = "";
    // Time-of-day grade follows the world clock; it eases so a "wait" reads as dusk falling, not a cut.
    const grade = gradeAt(clockHours(live.current.worldView?.time)), targetGrade = gradeAt(12);
    const glowMaterials: THREE.MeshStandardMaterial[] = [], waterMaterials: THREE.MeshStandardMaterial[] = [];
    const glowColor = new THREE.Color("#ffb75e"), waterGlint = new THREE.Color("#9fd2e8");
    // Weather eases like the light: a shower rolls in over a few seconds of play, never in one frame.
    const weather: Weather = weatherAt(live.current.worldView?.day, clockHours(live.current.worldView?.time)), targetWeather: Weather = { ...weather };
    weatherGrade(grade, weather);
    const rain = createRain();
    scene.add(rain.object);
    const umbrellas = createUmbrellas(16);
    scene.add(umbrellas.object);
    const resize = () => {
      const width = container.clientWidth, height = container.clientHeight;
      if (!width || !height) return;
      aspect = width / height;
      renderer.setSize(width, height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container); resize();
    // A GPU reset or a backgrounded tab usually hands the context back within moments;
    // three.js rebuilds its own state then, so pause instead of failing for good.
    let contextLost = false, lostTimer = 0, resume = () => {};
    const lost = (event: Event) => {
      event.preventDefault();
      contextLost = true; cancelAnimationFrame(frame);
      window.clearTimeout(lostTimer);
      lostTimer = window.setTimeout(() => {
        if (!contextLost || stopped) return;
        stopped = true;
        live.current.onError("画面暂时中断，请重新载入小镇。你的手记仍保存在本机。");
      }, 4000);
    };
    const restored = () => {
      if (stopped) return;
      contextLost = false; window.clearTimeout(lostTimer);
      resume();
    };
    renderer.domElement.addEventListener("webglcontextlost", lost);
    renderer.domElement.addEventListener("webglcontextrestored", restored);
    let model: THREE.Group | null = null;
    let residents: ReturnType<typeof batchTownResidents> | null = null;
    let labels: ReturnType<typeof createWorldLabels> | null = null;
    let lampPools: ReturnType<typeof createLampPools> | null = null;
    const query = new URLSearchParams(location.search);
    const diagnostics = query.get("diagnostics") === "1";
    // Visual-only preview of other hours; never touches the world clock.
    const clockOverride = diagnostics ? query.get("clock") : null;
    const weatherOverride = diagnostics ? query.get("weather") : null;
    const forcedWeather = (w: Weather) => {
      if (weatherOverride === "rain") Object.assign(w, { rain: .9, fog: .2, cloud: 1 });
      else if (weatherOverride === "fog") Object.assign(w, { rain: 0, fog: .95, cloud: .4 });
      else if (weatherOverride === "clear") Object.assign(w, { rain: 0, fog: 0, cloud: .05 });
      return w;
    };

    function applyGrade(now: number, still: boolean) {
      hemisphere.color.copy(grade.sky); hemisphere.groundColor.copy(grade.ground); hemisphere.intensity = grade.hemi;
      sun.color.copy(grade.sun); sun.intensity = grade.sunI;
      sun.position.set(-25 - (1 - grade.elevation) * 12, 10 + grade.elevation * 32, 35);
      fill.intensity = .45 + grade.glow * .35;
      const townFog = scene.fog as THREE.Fog, [near, far] = fogRange(weather);
      townFog.color.copy(grade.fog); townFog.near = near; townFog.far = far; renderer.setClearColor(grade.fog);
      renderer.toneMappingExposure = grade.exposure;
      for (const material of glowMaterials) { material.emissive.copy(glowColor); material.emissiveIntensity = grade.glow * (material.name.startsWith("lamp") ? 2.2 : .9); }
      lampPools?.setGlow(grade.glow);
      const shimmer = still ? .5 : (Math.sin(now / 900) + Math.sin(now / 370 + 1.3)) / 4 + .5;
      for (const material of waterMaterials) { material.emissive.copy(waterGlint); material.emissiveIntensity = (.05 + shimmer * .1) * (1 - grade.glow * .6); }
    }
    applyGrade(0, true);
    async function load() {
      try {
        const [manifestResponse, residentManifestResponse] = await Promise.all([
          fetch(TOWN_MANIFEST_URL, { signal: abort.signal }),
          fetch(RESIDENT_MANIFEST_URL, { signal: abort.signal })
        ]);
        if (!manifestResponse.ok || !residentManifestResponse.ok) throw new Error("场景目录未能载入");
        const manifest = await manifestResponse.json();
        const residentManifest = await residentManifestResponse.json();
        if (residentManifest.baseAssetSha256 !== manifest.asset.sha256 || residentManifest.collisionRadius !== RESIDENT_RADIUS) throw new Error("居民与街区版本不一致，请重新载入。");
        const delivery = townDelivery(manifest), urls = townAssetUrls(manifest, residentManifest);
        const [navResponse, assetResponse, residentResponse] = await Promise.all([
          fetch(urls.navigation, { signal: abort.signal }),
          fetch(urls.model, { signal: abort.signal }),
          fetch(urls.residents, { signal: abort.signal })
        ]);
        if (!navResponse.ok || !assetResponse.ok || !residentResponse.ok) throw new Error("小镇资源未能载入");
        const navBytes = await navResponse.arrayBuffer(), asset = await assetResponse.arrayBuffer(), residentAsset = await residentResponse.arrayBuffer();
        const digest = async (bytes: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(v => v.toString(16).padStart(2, "0")).join("");
        if (await digest(asset) !== delivery.sha256 || await digest(navBytes) !== manifest.navigation.sha256) throw new Error("场景与通行数据版本不一致，请重新载入。");
        if (await digest(residentAsset) !== residentManifest.asset.sha256) throw new Error("居民资源校验未通过，请重新载入。");
        const data: TownNavigationData = JSON.parse(new TextDecoder().decode(navBytes));
        if (data.assetSha256 !== manifest.asset.sha256 || data.sourceSha256 !== manifest.sourceSha256) throw new Error("场景版本不一致");
        const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(asset, "/assets/riverbend/v1/");
        if (stopped) { disposeModel(gltf.scene); return; }
        model = gltf.scene;
        const cast = await new GLTFLoader().parseAsync(residentAsset, "/assets/riverbend/residents-v2/");
        if (stopped) { disposeModel(cast.scene); return; }
        // Keep old geometry only for normal disposal. It has no visible or
        // batchable resident identity once the verified companion cast is loaded.
        for (let index = 1; index <= 12; index++) {
          const name = `actor_resident-${String(index).padStart(2, "0")}`;
          const legacy = model.getObjectByName(name);
          if (legacy) { legacy.name = "legacy_" + name; legacy.visible = false; delete legacy.userData.actorId; }
          if (!cast.scene.getObjectByName(name)) { disposeModel(cast.scene); throw new Error("居民模型不完整，请重新载入。"); }
        }
        model.add(cast.scene);
        const seenMaterials = new Set<THREE.Material>();
        model.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          object.castShadow = true; object.receiveShadow = true;
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (seenMaterials.has(material) || !(material instanceof THREE.MeshStandardMaterial)) continue;
            seenMaterials.add(material);
            if (/^(glass|lamp)/.test(material.name)) glowMaterials.push(material);
            else if (/^water/.test(material.name)) waterMaterials.push(material);
          }
        });
        scene.add(model);
        const multiDraw = renderer.extensions.has("WEBGL_multi_draw");
        if (multiDraw && !(diagnostics && query.get("residentBatch") === "off")) residents = batchTownResidents(model);
        const player = model.getObjectByName("actor_player");
        if (!player) throw new Error("未找到可操控角色");
        const people = new Map<string, THREE.Object3D>();
        for (let index = 1; index <= 12; index++) {
          const id = `resident-${String(index).padStart(2, "0")}`;
          const actor = model.getObjectByName(`actor_${id}`);
          if (actor) { people.set(id, actor); actor.visible = false; }
        }
        const limbs = ["leg_left", "leg_right", "arm_left", "arm_right"].map(name => model?.getObjectByName("player_" + name));
        const rest = limbs.map(limb => limb?.rotation.clone());
        const nav = createTownNavigator(data);
        lampPools = createLampPools(model, nav.height); scene.add(lampPools.object); lampPools.setGlow(grade.glow);
        labels = createWorldLabels(container!, data.destinations, { layer: styles.worldLabels, place: styles.placeSign, person: styles.personTag }, id => live.current.onMarkPlace(id));
        const motion = createResidentMotion(people, data);
        const encounter = createResidentEncounter(people);
        const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
        let position: TownPoint = [...data.player.spawn];
        let areaId = "town-square", restoredKey = "", shownView: TownPlayView | null = null;
        if (!nav.valid(...position)) throw new Error("角色起点不能通行");
        const focus = new THREE.Vector3(position[0], .8, -position[1]);
        const desiredFocus = focus.clone(), desiredCamera = new THREE.Vector3();
        const offset = new THREE.Vector3(12, 27, 23);
        camera.position.copy(focus).add(offset); camera.lookAt(focus);
        const right = new THREE.Vector2(23, 12).normalize();
        const forward = new THREE.Vector2(-12, 23).normalize();
        // Tap or click the street to walk there; any direction key takes over.
        // The route's last point is the tap; earlier ones are corners around buildings.
        let tapTarget: TownPoint | null = null, tapRoute: TownPoint[] = [], tapStuck = 0, tapDodge = 0, tapDodges = 0, tapStart: { id: number; x: number; y: number; at: number } | null = null;
        const tapRay = new THREE.Raycaster(), tapNdc = new THREE.Vector2(), tapPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), tapHit = new THREE.Vector3();
        renderer.domElement.addEventListener("pointerdown", event => {
          tapStart = event.isPrimary && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() } : null;
        }, { signal: abort.signal });
        renderer.domElement.addEventListener("pointerup", event => {
          const start = tapStart, settings = live.current; tapStart = null;
          if (!start || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12 || performance.now() - start.at > 700) return;
          if (settings.paused || settings.overview || settings.suspended || settings.conversationActorId) return;
          const rect = renderer.domElement.getBoundingClientRect();
          tapNdc.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
          tapRay.setFromCamera(tapNdc, camera);
          tapPlane.constant = -nav.height(position);
          if (!tapRay.ray.intersectPlane(tapPlane, tapHit)) return;
          const goal: TownPoint = [tapHit.x, -tapHit.z];
          let route = nav.valid(...goal) ? nav.path(position, goal) : null;
          // A tap on a shopfront or roof lands inside the building: walk to that shop's door instead.
          if (!route?.length) {
            const samples: TownPoint[] = [];
            for (let h = 0; h <= 8; h += .5) {
              const along = (tapRay.ray.origin.y - h) / -tapRay.ray.direction.y;
              if (along > 0) samples.push([tapRay.ray.origin.x + tapRay.ray.direction.x * along, -(tapRay.ray.origin.z + tapRay.ray.direction.z * along)]);
            }
            const shop = nav.tapped(samples);
            route = shop ? nav.path(position, shop.entrance) : nav.path(position, goal);
          }
          if (!route?.length) return;
          tapRoute = route; tapTarget = route[route.length - 1]; tapStuck = 0; tapDodge = 0; tapDodges = 0;
        }, { signal: abort.signal });
        let previous = performance.now(), lastRender = previous, lastUpdate = 0, phase = 0, verticalSize = 22, viewShift = 0;
        const cadence = createRefreshCadence();
        const stats = { frames: 0, frameMs: [] as number[], drawCalls: 0, triangles: 0, renderer: "", assetSha256: manifest.asset.sha256, residentAssetSha256: residentManifest.asset.sha256 };
        const samples: { frame: number; at: number; frameMs: number; cpuSubmitMs: number; drawCalls: number; triangles: number; moving: boolean; overview: boolean; quality: string; visibility: string }[] = [];
        const gl = renderer.getContext();
        const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
        stats.renderer = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : "WebGL renderer unavailable";
        let interaction: TownInteraction | null = null;
        function screenBounds(actor: THREE.Object3D, height: number) {
          const projected = [];
          for (const x of [-.63, .63]) for (const y of [0, height]) for (const z of [-.63, .63]) {
            const point = actor.position.clone().add(new THREE.Vector3(x, y, z)).project(camera);
            projected.push({ x: (point.x + 1) * container!.clientWidth / 2, y: (1 - point.y) * container!.clientHeight / 2 });
          }
          return { left: Math.min(...projected.map(p => p.x)), right: Math.max(...projected.map(p => p.x)), top: Math.min(...projected.map(p => p.y)), bottom: Math.max(...projected.map(p => p.y)) };
        }
        // Read-only diagnostics are opt-in; no player position or engine mutation hook is exposed.
        if (diagnostics) {
          Object.defineProperty(container, "townDiagnostics", { configurable: true, get: () => ({ ...stats, get frameMs() { return [...stats.frameMs]; }, get samples() { return samples.map(sample => ({ ...sample })); }, visibleResidents: [...people].filter(([, actor]) => actor.visible).map(([actorId, actor]) => ({ actorId, position: actor.position.toArray(), screenBounds: screenBounds(actor, 1.91) })), residentMotion: motion.snapshot(), umbrellas: { open: umbrellas.open, count: umbrellas.object.count }, residentWeather, umbrellaActors: umbrellas.holders(), interaction, lampPools: lampPools?.count ?? 0, tapTarget: tapTarget ? [...tapTarget] : null, tapRoute: tapRoute.map(point => [...point]), playerScreenBounds: screenBounds(player!, 1.72), conversationActorId: live.current.conversationActorId, cadence: cadence.snapshot(), timeOrigin: performance.timeOrigin, position: [...position], areaId, sourceSha256: manifest.sourceSha256, multiDraw, batching: residents ? { actors: residents.actorCount, meshes: residents.sourceMeshCount, batches: residents.batchCount } : null }) });
        }
        let residentWeather: "clear" | "fog" | "rain" = "clear";
        live.current.onReady(data.destinations, {
          capture: () => {
            if (stopped || contextLost) return null;
            renderer.render(scene, camera);
            return renderer.domElement.toDataURL("image/png");
          }
        });
        function tick(now: number) {
          if (stopped || contextLost) return;
          frame = requestAnimationFrame(tick);
          const settings = live.current;
          if (settings.restore && settings.restore.key !== restoredKey) {
            const saved = settings.restore.sceneId === "town-square" ? data.player.spawn : data.destinations.find(place => place.id === settings.restore!.sceneId)?.entrance;
            if (!saved || !nav.valid(...saved)) { live.current.onError("上次到访的位置与这版街区不匹配，原手记已保留。"); stopped = true; return; }
            position = [...saved]; areaId = settings.restore.sceneId; restoredKey = settings.restore.key;
          }
          if (shownView !== settings.worldView) {
            shownView = settings.worldView;
            if (shownView && shownView.assetSha256 !== manifest.asset.sha256) { live.current.onError("手记与小镇模型版本不一致，原记录已保留。"); stopped = true; return; }
            motion.reconcile(shownView?.residents ?? [], position);
          }
          // Inside a shop: drop any half-finished walk so leaving does not resume it.
          if (settings.suspended) { tapTarget = null; tapRoute = []; return; }
          if (!cadence.shouldRender(now, settings.quality)) return;
          const cpuStart = diagnostics ? performance.now() : 0;
          const delta = THREE.MathUtils.clamp((now - previous) / 1000, 0, .05);
          previous = now;
          if (quality !== settings.quality) {
            quality = settings.quality;
            renderer.setPixelRatio(Math.min(devicePixelRatio || 1, quality === "high" ? 1.5 : 1));
            resize();
          }
          const keys = settings.keys.current;
          const horizontal = Number(keys.has("d") || keys.has("arrowright")) - Number(keys.has("a") || keys.has("arrowleft"));
          const vertical = Number(keys.has("w") || keys.has("arrowup")) - Number(keys.has("s") || keys.has("arrowdown"));
          const direction = right.clone().multiplyScalar(horizontal).addScaledVector(forward, vertical);
          if (direction.lengthSq() > 0) { direction.normalize(); tapTarget = null; }
          // A brief pause (the server confirming an arrival, a note opened) holds the walk; it does not cancel it.
          else if (settings.overview || settings.conversationActorId) tapTarget = null;
          if (!tapTarget) tapRoute = [];
          let tapDistance = Infinity;
          // Pass corners at a looser radius so the walker rounds them without stopping.
          while (tapRoute.length > 1 && Math.hypot(tapRoute[0][0] - position[0], tapRoute[0][1] - position[1]) < .45) tapRoute.shift();
          const waypoint = tapRoute[0];
          if (tapTarget && waypoint) {
            tapDistance = Math.hypot(waypoint[0] - position[0], waypoint[1] - position[1]);
            if (tapRoute.length === 1 && tapDistance < .3) { tapTarget = null; tapRoute = []; }
            else direction.set((waypoint[0] - position[0]) / tapDistance, (waypoint[1] - position[1]) / tapDistance);
            // Sidestep a resident standing on the route: veer to one side for a moment, then head on.
            if (tapDodge > 0) {
              const side = tapDodges % 2 ? 1 : -1;
              direction.set(direction.x * .35 - direction.y * side, direction.y * .35 + direction.x * side).normalize();
              tapDodge -= delta;
            }
          }
          const speed = settings.paused || settings.overview ? 0 : data.player.speed;
          const next = motion.constrainPlayer(position, nav.move(position, direction.x * speed * delta, direction.y * speed * delta), nav.valid);
          const moving = Math.hypot(next[0] - position[0], next[1] - position[1]) > .001;
          position = next;
          if (tapTarget && !settings.paused) {
            // Walls slide the walker; give up once a few frames make no headway.
            const progress = waypoint ? tapDistance - Math.hypot(waypoint[0] - position[0], waypoint[1] - position[1]) : 0;
            tapStuck = tapDodge > 0 || progress > speed * delta * .2 ? 0 : tapStuck + 1;
            // Try each side twice before giving up; walls and a crowd can still block the way.
            if (tapStuck > 8 && tapDodges < 4) { tapDodge = .4; tapDodges++; tapStuck = 0; }
            else if (tapStuck > 8) { tapTarget = null; tapRoute = []; }
          }
          const closest = data.destinations.map(place => ({ place, distance: Math.hypot(place.entrance[0] - position[0], place.entrance[1] - position[1]) })).sort((a, b) => a.distance - b.distance)[0];
          const currentArea = data.destinations.find(place => place.id === areaId);
          const currentDistance = currentArea ? Math.hypot(currentArea.entrance[0] - position[0], currentArea.entrance[1] - position[1]) : Infinity;
          if (closest && closest.distance < 5 && (areaId === "town-square" || closest.distance + 2 < currentDistance)) areaId = closest.place.id;
          else if (currentDistance > 8 && (!closest || closest.distance > 5)) areaId = "town-square";
          const groundHeight = nav.height(position) - .04;
          player!.position.set(position[0], groundHeight, -position[1]);
          if (moving) {
            player!.rotation.y = Math.atan2(direction.x, -direction.y);
            phase += delta * 9.5;
          }
          for (let i = 0; i < limbs.length; i++) {
            const limb = limbs[i], base = rest[i];
            if (!limb || !base) continue;
            limb.rotation.copy(base);
            limb.rotation.x += moving ? Math.sin(phase + (i % 2 ? Math.PI : 0)) * (i < 2 ? .36 : -.28) : 0;
          }
          player!.position.y += moving ? Math.abs(Math.sin(phase)) * .025 : 0;
          ring.position.set(position[0], groundHeight + .065, -position[1]);
          lamp.position.set(position[0], 2, -position[1]); lamp.intensity = settings.lantern ? 16 + grade.glow * 10 : 0;
          marker.visible = !!settings.waypoint;
          tapMark.visible = !!tapTarget;
          if (tapTarget) tapMark.position.set(tapTarget[0], nav.height(tapTarget) + .03, -tapTarget[1]);
          if (settings.waypoint) marker.position.set(settings.waypoint[0], nav.height(settings.waypoint) + .025, -settings.waypoint[1]);
          const conversationActor = settings.conversationActorId ? people.get(settings.conversationActorId) : null;
          const talking = !!conversationActor?.visible;
          desiredFocus.set(settings.overview ? 0 : talking ? (position[0] + conversationActor!.position.x) / 2 : position[0], .8, settings.overview ? -1 : talking ? (-position[1] + conversationActor!.position.z) / 2 : -position[1]);
          const follow = reducedMotion.matches ? 1 : 1 - Math.exp(-delta * 5);
          focus.lerp(desiredFocus, follow);
          desiredCamera.copy(focus).add(offset);
          camera.position.copy(desiredCamera); camera.lookAt(focus);
          const targetSize = settings.overview ? Math.max(70, 92 / aspect) : talking ? Math.max(13, 9 / aspect) : Math.max(22, 26 / aspect);
          verticalSize = THREE.MathUtils.lerp(verticalSize, targetSize, follow);
          camera.left = -verticalSize * aspect / 2; camera.right = -camera.left;
          camera.top = verticalSize / 2; camera.bottom = -camera.top;
          // Short landscape screens need a higher conversation frame so the
          // half-height speech panel leaves both characters' feet visible.
          const conversationShift = container!.clientHeight <= 560 ? .25 : container!.clientWidth <= 720 ? .18 : .13;
          const targetShift = talking && !settings.overview ? conversationShift : settings.overview && container!.clientWidth <= 1100 && container!.clientHeight > 560 ? .10 : 0;
          viewShift = THREE.MathUtils.lerp(viewShift, targetShift, follow);
          if (Math.abs(viewShift) > .0001) camera.setViewOffset(container!.clientWidth, container!.clientHeight, 0, container!.clientHeight * viewShift, container!.clientWidth, container!.clientHeight);
          else camera.clearViewOffset();
          camera.updateProjectionMatrix();
          const hours = clockHours(clockOverride ?? settings.worldView?.time);
          forcedWeather(weatherAt(settings.worldView?.day, hours, targetWeather));
          // Coarse label for fog-limited name tags and diagnostics; motion reads the eased values.
          residentWeather = targetWeather.rain >= WET ? "rain" : targetWeather.fog > THICK_FOG ? "fog" : "clear";
          motion.weather(weather.rain, weather.fog, umbrellas.open);
          motion.update(delta, position, settings.paused || settings.overview, reducedMotion.matches);
          encounter.update(settings.conversationActorId, position, delta, reducedMotion.matches);
          if (talking) player!.rotation.y = Math.atan2(conversationActor!.position.x - position[0], conversationActor!.position.z + position[1]);
          if (now - lastUpdate > 100) {
            const actorPositions = new Map<string, TownPoint>([...people].filter(([, actor]) => actor.visible).map(([id, actor]) => [id, [actor.position.x, -actor.position.z]]));
            interaction = chooseTownInteraction({ position, sceneId: areaId, confirmedSceneId: settings.worldView?.sceneId ?? null, residents: settings.worldView?.residents ?? [], actorPositions, nearby: nav.nearest(position), valid: nav.valid });
          }
          const highlighted = talking ? conversationActor : !settings.paused && !settings.overview && interaction?.kind === "resident" ? people.get(interaction.person.actorId) : null;
          contactRing.visible = !!highlighted?.visible;
          if (highlighted?.visible) contactRing.position.set(highlighted.position.x, highlighted.position.y + .07, highlighted.position.z);
          gradeAt(hours, targetGrade);
          easeWeather(weather, targetWeather, reducedMotion.matches ? 1 : 1 - Math.exp(-delta * .8));
          weatherGrade(targetGrade, weather);
          easeGrade(grade, targetGrade, reducedMotion.matches ? 1 : 1 - Math.exp(-delta * 1.5));
          rain.update(delta, focus, weather.rain, verticalSize * aspect * 1.3, reducedMotion.matches);
          umbrellas.update(delta, weather.rain, motion.actors(), reducedMotion.matches);
          applyGrade(now, reducedMotion.matches);
          if (settings.waypoint) {
            const pulse = reducedMotion.matches ? 0 : (Math.sin(now / 260) + 1) / 2;
            marker.scale.setScalar(1 + pulse * .14);
            (marker.material as THREE.MeshBasicMaterial).opacity = .95 - pulse * .35;
          }
          const persons = [];
          if (!settings.overview) for (const person of settings.worldView?.residents ?? []) {
            const actor = person.visibility === "observed" ? people.get(person.actorId) : undefined;
            const distance = actor?.visible ? Math.hypot(actor.position.x - position[0], actor.position.z + position[1]) : Infinity;
            if (!actor || (actor !== highlighted && distance > (residentWeather === "fog" ? 5 : 8))) continue;
            const emote = talking && actor === conversationActor ? (settings.emotes[person.actorId] === "shock" ? "shock" : "talk") : settings.emotes[person.actorId];
            persons.push({ actorId: person.actorId, name: person.name, role: person.role, position: actor.position, active: actor === highlighted, distance, ...(emote ? { emote } : {}) });
          }
          labels?.update(camera, nav.height, { overview: settings.overview, talking, tags: settings.placeTags, persons });
          residents?.sync();
          renderer.render(scene, camera);
          const duration = now - lastRender; lastRender = now;
          stats.frames++; stats.drawCalls = renderer.info.render.calls; stats.triangles = renderer.info.render.triangles;
          if (stats.frames > 30) { stats.frameMs.push(duration); if (stats.frameMs.length > 600) stats.frameMs.shift(); }
          if (diagnostics) {
            // CPU submission timing excludes asynchronous GPU completion. Keep
            // exact frame intervals (including stalls), with no outlier filter.
            samples.push({ frame: stats.frames, at: now, frameMs: duration, cpuSubmitMs: performance.now() - cpuStart, drawCalls: stats.drawCalls, triangles: stats.triangles, moving, overview: settings.overview, quality, visibility: document.visibilityState });
            if (samples.length > 3600) samples.shift();
          }
          if (now - lastUpdate > 100) {
            lastUpdate = now;
            live.current.onUpdate({ position: [...position], nearby: nav.nearest(position), interaction, moving, areaId });
          }
        }
        resume = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); };
        frame = requestAnimationFrame(tick);
      } catch (error) {
        if (!stopped && !abort.signal.aborted) live.current.onError(error instanceof Error ? error.message : "小镇未能载入");
      }
    }
    void load();
    return () => {
      stopped = true; abort.abort(); cancelAnimationFrame(frame); observer.disconnect();
      window.clearTimeout(lostTimer);
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      renderer.domElement.removeEventListener("webglcontextrestored", restored);
      residents?.dispose(); labels?.dispose(); lampPools?.dispose();
      if (model) disposeModel(model);
      ring.geometry.dispose(); ring.material.dispose(); marker.geometry.dispose(); marker.material.dispose(); tapMark.geometry.dispose(); tapMark.material.dispose();
      contactRing.geometry.dispose(); contactRing.material.dispose(); rain.dispose(); umbrellas.dispose();
      sun.shadow.dispose(); renderer.dispose(); renderer.domElement.remove();
    };
  }, []);

  return <div ref={host} data-town-scene style={{ position: "absolute", inset: 0 }} />;
}

function disposeModel(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => materials.add(m));
  });
  materials.forEach(material => material.dispose());
}
