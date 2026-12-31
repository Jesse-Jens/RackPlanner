import * as THREE from 'three';
import type { Highlight } from '../store.ts';
import type { DrawnCable, OwnerRef, PartInstance, SceneData, SolidBox } from './build.ts';
import {
  boxGeometry,
  cableLookup,
  partGeometry,
  setCableStates,
  type Tube,
  tubeGeometry,
} from './geometry.ts';
import { createCableMaterial, createOutlineMaterial, createPartMaterial, STATE } from './materials.ts';
import { createText } from './text.ts';

/** From this many pixels per millimetre on, racks show real port shapes and texts. */
const DETAIL_PX_PER_MM = 0.42;
/** Cables stay simple for longer: they are most of the triangles and hardly look different. */
const ROUND_CABLE_PX_PER_MM = 1.4;
const ACCENT = '#00b4d0';

interface StatefulMesh {
  state: THREE.InstancedBufferAttribute;
  owners: OwnerRef[];
}

/** Two versions of the same thing, of which one is visible. */
interface DetailSwitch {
  centre: THREE.Vector3;
  threshold: number;
  near: THREE.Object3D;
  far: THREE.Object3D;
}

/** Everything drawn for one row of racks. Owns its GPU resources; call dispose() when it goes away. */
export class SceneGraph {
  readonly group = new THREE.Group();
  readonly #data: SceneData;
  readonly #stateful: StatefulMesh[] = [];
  readonly #switches: DetailSwitch[] = [];
  readonly #texts: THREE.MeshBasicMaterial[] = [];
  readonly #lookup: THREE.DataTexture;
  readonly #partMaterial = createPartMaterial();
  readonly #markMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, toneMapped: false });
  readonly #cableMaterial: THREE.MeshStandardMaterial;
  readonly #outlineMaterial = createOutlineMaterial();
  /** Frames and edges of the current selection. */
  readonly #marks = new THREE.Group();

  constructor(data: SceneData) {
    this.#data = data;
    this.#lookup = cableLookup(data.cables);
    this.#cableMaterial = createCableMaterial(this.#lookup);
    this.group.add(this.#marks);
    for (const scene of data.racks) {
      const near = new THREE.Group();
      const far = new THREE.Group();
      this.group.add(this.#boxes(scene.boxes, false), this.#boxes(scene.boxes, true), near, far);
      for (const { part, items } of scene.near.values()) near.add(this.#parts(partGeometry(part), items));
      for (const { part, items } of scene.far.values()) far.add(this.#parts(partGeometry(part), items));
      const text = createText(scene);
      if (text.rack.length > 0) this.group.add(...text.rack);
      if (text.detail.length > 0) near.add(...text.detail);
      this.#texts.push(...text.detail.map((m) => m.material as THREE.MeshBasicMaterial));
      const { rack, x } = scene;
      if (!rack) {
        far.visible = false;
        continue;
      }
      const centre = new THREE.Vector3(x, (rack.heightU * 44.45) / 2, -rack.railDistanceMm / 2);
      this.#switches.push({ centre, threshold: DETAIL_PX_PER_MM, near, far });

      const inRack = (cable: DrawnCable) => cable.rackId === rack.id;
      if (data.cables.some(inRack)) {
        const round = this.#cables(inRack, 'finePoints', 7);
        const simple = this.#cables(inRack, 'points', 4);
        this.group.add(round, simple);
        this.#switches.push({ centre, threshold: ROUND_CABLE_PX_PER_MM, near: round, far: simple });
      }
    }
    for (const { far } of this.#switches) far.visible = false;
  }

  #tubes(include: (cable: DrawnCable) => boolean, points: 'points' | 'finePoints'): Tube[] {
    return this.#data.cables.flatMap((cable, index) =>
      include(cable) ? { index, points: cable[points], radius: cable.radius } : [],
    );
  }

  #cables(include: (cable: DrawnCable) => boolean, points: 'points' | 'finePoints', sides: number) {
    return new THREE.Mesh(tubeGeometry(this.#tubes(include, points), sides), this.#cableMaterial);
  }

  #instanced(
    geometry: THREE.BufferGeometry,
    items: readonly (OwnerRef & { color?: string })[],
    place: (i: number, matrix: THREE.Matrix4) => void,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, this.#partMaterial, items.length);
    const colors = new Float32Array(items.length * 3).fill(1);
    const matrix = new THREE.Matrix4();
    const tone = new THREE.Color();
    for (const [i, item] of items.entries()) {
      place(i, matrix);
      mesh.setMatrixAt(i, matrix);
      if (item.color) tone.set(item.color).toArray(colors, i * 3);
    }
    const state = new THREE.InstancedBufferAttribute(new Float32Array(items.length), 1);
    state.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iColor', new THREE.InstancedBufferAttribute(colors, 3));
    geometry.setAttribute('iState', state);
    mesh.computeBoundingSphere();
    this.#stateful.push({ state, owners: [...items] });
    return mesh;
  }

  #boxes(all: readonly SolidBox[], metal: boolean): THREE.InstancedMesh {
    const boxes = all.filter((b) => (b.metal ?? false) === metal);
    return this.#instanced(boxGeometry(metal), boxes, (i, m) => {
      const b = boxes[i] as SolidBox;
      m.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z);
    });
  }

  #parts(geometry: THREE.BufferGeometry, items: readonly PartInstance[]): THREE.InstancedMesh {
    return this.#instanced(geometry, items, (i, m) => {
      const p = items[i] as PartInstance;
      // Only half turns: around y for parts that look to the rear, around z for ports upside down.
      const flip = p.flipped ? -1 : 1;
      m.makeScale(p.out * flip, flip, p.out).setPosition(p.x, p.y, p.z);
    });
  }

  /** `mark` is the colour of the frames around ports. */
  setHighlight(highlight: Highlight | null, mark = ACCENT): void {
    const { portIds, cableIds, deviceIds } = highlight ?? {};
    for (const { state, owners } of this.#stateful) {
      for (const [i, owner] of owners.entries()) {
        let value: number = STATE.normal;
        if (highlight) {
          const lit =
            (owner.portId !== undefined && portIds?.has(owner.portId)) ||
            (owner.cableId !== undefined && cableIds?.has(owner.cableId));
          // A selected device keeps its normal look; glow is for the path.
          const own = owner.deviceId !== undefined && deviceIds?.has(owner.deviceId);
          value = lit ? STATE.highlighted : own ? STATE.normal : STATE.dimmed;
        }
        state.array[i] = value;
      }
      state.needsUpdate = true;
    }
    setCableStates(this.#lookup, this.#data.cables, cableIds ?? null);
    for (const text of this.#texts) text.opacity = highlight ? 0.55 : 1;
    this.#clearMarks();
    if (!highlight) return;
    this.#markMaterial.color.set(mark);
    this.#markPorts([...highlight.portIds]);
    // A whole device can have dozens of cables; an edge around each of them only adds clutter.
    if (highlight.portIds.size > 0) this.#outline(highlight.cableIds);
  }

  #clearMarks(): void {
    for (const mark of this.#marks.children) {
      (mark as THREE.Mesh).geometry.dispose();
      if (mark instanceof THREE.InstancedMesh) mark.dispose();
    }
    this.#marks.clear();
  }

  #outline(cableIds: ReadonlySet<string>): void {
    const tubes = this.#tubes((cable) => cableIds.has(cable.cableId), 'finePoints');
    if (tubes.length > 0) this.#marks.add(new THREE.Mesh(tubeGeometry(tubes, 7), this.#outlineMaterial));
  }

  /** Draws a frame around every port on the path, so the path does not depend on colour alone. */
  #markPorts(portIds: readonly string[]): void {
    const spots = portIds.flatMap((id) => this.#data.portCentres.get(id) ?? []);
    if (spots.length === 0) return;
    const marks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      this.#markMaterial,
      spots.length * 4,
    );
    const matrix = new THREE.Matrix4();
    const t = 1.6;
    let i = 0;
    for (const { x, y, z, out, w, h } of spots) {
      const [ow, oh] = [w + 2 * t, h + 2 * t];
      for (const [dx, dy, sw, sh] of [
        [0, (h + t) / 2, ow, t],
        [0, -(h + t) / 2, ow, t],
        [(w + t) / 2, 0, t, oh],
        [-(w + t) / 2, 0, t, oh],
      ] as const) {
        matrix.makeScale(sw, sh, 3).setPosition(x + dx, y + dy, z + out * 1.5);
        marks.setMatrixAt(i++, matrix);
      }
    }
    marks.computeBoundingSphere();
    this.#marks.add(marks);
  }

  /** Switches racks between detailed and simple. The margin prevents flickering around the boundary. */
  updateDetail(camera: THREE.Vector3, focalPx: number): void {
    for (const { centre, threshold, near, far } of this.#switches) {
      const dy = Math.max(0, Math.abs(camera.y - centre.y) - centre.y);
      const distance = Math.hypot(camera.x - centre.x, dy, camera.z - centre.z);
      near.visible = focalPx / Math.max(distance, 1) > threshold * (near.visible ? 0.93 : 1);
      far.visible = !near.visible;
    }
  }

  dispose(): void {
    this.#clearMarks();
    this.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const material = object.material as THREE.Material & { map?: THREE.Texture | null };
      material.map?.dispose();
      if (material !== this.#partMaterial && material !== this.#cableMaterial) material.dispose();
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
    this.#lookup.dispose();
    this.#partMaterial.dispose();
    this.#cableMaterial.dispose();
    this.#outlineMaterial.dispose();
    this.#markMaterial.dispose();
    this.group.clear();
  }
}
