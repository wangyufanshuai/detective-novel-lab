import * as THREE from "three";
import type { TownPoint } from "@/lib/riverbend-navigation";

/**
 * Warm pools of light on the paving under each street lamp. The lamp heads
 * are merged into one mesh in the town model, so the lamps are found by
 * clustering that mesh's vertices once at load. All pools are one instanced,
 * additive draw with no real lights, so night costs a single draw call.
 */
export function createLampPools(model: THREE.Object3D, heightAt: (point: TownPoint) => number) {
  const heads: { x: number; z: number; top: number; n: number; sx: number; sz: number }[] = [];
  const v = new THREE.Vector3();
  model.updateMatrixWorld(true);
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    const index = geometry.getIndex();
    const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
    const ranges = Array.isArray(object.material)
      ? geometry.groups.filter(group => materials[group.materialIndex ?? 0]?.name.startsWith("lamp"))
      : materials[0]?.name.startsWith("lamp") ? [{ start: 0, count: index ? index.count : position.count }] : [];
    for (const range of ranges) for (let i = range.start; i < range.start + range.count; i++) {
      v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(object.matrixWorld);
      const head = heads.find(h => Math.hypot(h.sx / h.n - v.x, h.sz / h.n - v.z) < .9);
      if (head) { head.n++; head.sx += v.x; head.sz += v.z; head.top = Math.max(head.top, v.y); }
      else heads.push({ x: 0, z: 0, top: v.y, n: 1, sx: v.x, sz: v.z });
    }
  });
  for (const head of heads) { head.x = head.sx / head.n; head.z = head.sz / head.n; }

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(.35, "rgba(255,255,255,.55)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  // Additive and unfogged: fog would add its own colour on top of the glow.
  const material = new THREE.MeshBasicMaterial({ map: texture, color: "#ff9238", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const object = new THREE.InstancedMesh(geometry, material, Math.max(heads.length, 1));
  object.count = heads.length;
  object.renderOrder = 2;
  object.frustumCulled = false;
  object.visible = false;
  const placement = new THREE.Object3D();
  heads.forEach((head, i) => {
    // Taller lamps throw a wider pool.
    const ground = heightAt([head.x, -head.z]);
    const size = THREE.MathUtils.clamp((head.top - ground) * 1.9, 2.6, 6.5);
    placement.position.set(head.x, ground + .03, head.z);
    placement.scale.set(size, 1, size);
    placement.updateMatrix();
    object.setMatrixAt(i, placement.matrix);
  });
  object.instanceMatrix.needsUpdate = true;

  return {
    object,
    count: heads.length,
    /** 0 by day, 1 at night (the lighting grade's glow). */
    setGlow(glow: number) {
      material.opacity = glow * .8;
      object.visible = glow > .02 && heads.length > 0;
    },
    dispose() { geometry.dispose(); material.dispose(); texture.dispose(); }
  };
}
