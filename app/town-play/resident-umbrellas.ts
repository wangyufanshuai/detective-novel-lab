import * as THREE from "three";

/** Reuse the same geometry for the cast, outside the batched character rig. */
export function createResidentUmbrellas(scene: THREE.Scene, people: Map<string, THREE.Object3D>) {
  const canopy = new THREE.SphereGeometry(.66, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  const shaft = new THREE.CylinderGeometry(.016, .016, .98, 6);
  const cloth = new THREE.MeshStandardMaterial({ color: "#454b40", roughness: .86, side: THREE.DoubleSide });
  const wood = new THREE.MeshStandardMaterial({ color: "#654e37", roughness: .78 });
  const group = new THREE.Group();
  scene.add(group);
  const covers = [...people].map(([id, actor]) => {
    const cover = new THREE.Group();
    const top = new THREE.Mesh(canopy, cloth);
    top.position.set(.30, 1.94, .23);
    top.scale.y = .47;
    const handle = new THREE.Mesh(shaft, wood);
    handle.position.set(.30, 1.48, .23);
    cover.add(top, handle);
    group.add(cover);
    return { id, actor, cover };
  });
  group.visible = false;
  return {
    update(open: boolean) {
      group.visible = open;
      if (!open) return;
      for (const { actor, cover } of covers) {
        cover.visible = actor.visible;
        if (!cover.visible) continue;
        cover.position.copy(actor.position);
        cover.rotation.y = actor.rotation.y;
      }
    },
    visible: () => group.visible ? covers.filter(({ cover }) => cover.visible).map(({ id }) => id) : [],
    dispose() {
      group.removeFromParent();
      canopy.dispose();
      shaft.dispose();
      cloth.dispose();
      wood.dispose();
    },
  };
}
