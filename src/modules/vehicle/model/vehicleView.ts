import { type Camera, DoubleSide, Group, LOD, type Material, Mesh, type MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { palette } from '../../../shared/theme/palette';
import { wheelGeometry, type CarConfig } from '../config';
import type { CarLod, CarModel, LampAnchor } from './carModels';
import type { Vehicle } from './vehicle';

export type Snapshot = { position: Vector3; quaternion: Quaternion };

const GRAVITY = 9.81;
const PAINT_MATERIAL = 'paint';
const LOD_DISTANCES: Record<CarLod, number> = { lod0: 0, lod1: 22, lod2: 80 };
const DOOR_OPEN_ANGLE = (55 * Math.PI) / 180;

export interface VehicleView {
  root: Group;
  lamps: { head: LampAnchor; tail: LampAnchor };
  sync(vehicle: Vehicle, prev: Snapshot, alpha: number): void;
  setWrecked(on: boolean): void;
  showEveryLevel(on: boolean): void;
  setDoor(left: boolean, opening: number): void;
}

interface WheelNodes {
  steer: Object3D;
  spin: Object3D;
  baseY: number;
}

export function createVehicleView(cfg: CarConfig, model: CarModel, paintColor?: string): VehicleView {
  const { meta } = model;
  const scale = cfg.wheels.wheelbase / meta.wheelbase;
  const cornerLoad = (cfg.chassis.mass * GRAVITY) / 4;
  const { stiffness } = cfg.suspension;
  const restCompression = wheelGeometry(cfg.wheels).map((g) => cornerLoad / (g.steered ? stiffness.front : stiffness.rear));
  const meanCompression = restCompression.reduce((sum, c) => sum + c, 0) / restCompression.length;
  const bodyY = cfg.wheels.mountHeight - cfg.suspension.restLength + meanCompression - meta.wheelCenterHeight * scale;

  const root = new Group();
  const lod = new LOD();
  // Shadow cameras sit far back along the light, so letting them pick a level would cast the far level's shadow onto the near one.
  const pickLevel = lod.update.bind(lod);
  lod.update = (camera: Camera) => {
    if ((camera as Camera & { isPerspectiveCamera?: boolean }).isPerspectiveCamera) pickLevel(camera);
  };
  root.add(lod);

  const paintMeshes: Mesh[] = [];
  let paintMaterial: Material | null = null;
  const wreckMaterial = new MeshStandardNodeMaterial({ color: palette.wreckBody, roughness: 0.9, side: DoubleSide });
  const wheelIds = wheelGeometry(cfg.wheels).map((g) => g.id);
  const wheelSets: WheelNodes[][] = [];
  const doors: { left: Object3D | null; right: Object3D | null } = { left: null, right: null };

  for (const [name, distance] of Object.entries(LOD_DISTANCES) as [CarLod, number][]) {
    const level = model.lods[name].clone(true);
    level.position.set(0, bodyY, 0);
    level.scale.setScalar(scale);
    level.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.castShadow = true;
      object.receiveShadow = true;
      const material = object.material as MeshStandardMaterial;
      if (material.name !== PAINT_MATERIAL) return;
      if (paintColor) {
        if (!paintMaterial) {
          const repainted = material.clone();
          repainted.color.set(paintColor);
          paintMaterial = repainted;
        }
        object.material = paintMaterial;
      }
      paintMeshes.push(object);
    });
    wheelSets.push(
      wheelIds.map((id) => {
        const wheel = level.getObjectByName(name === 'lod0' ? `wheel_${id}` : `${name}_wheel_${id}`);
        if (!wheel) throw new Error(`Car model ${meta.name} ${name} has no wheel ${id}`);
        const steer = new Object3D();
        const spin = new Object3D();
        steer.position.copy(wheel.position);
        level.add(steer);
        steer.add(spin);
        spin.add(wheel);
        wheel.position.set(0, 0, 0);
        const caliper = level.getObjectByName(`caliper_${id}`);
        if (caliper && name === 'lod0') {
          steer.add(caliper);
          caliper.position.set(0, 0, 0);
        }
        return { steer, spin, baseY: steer.position.y };
      }),
    );
    if (name === 'lod0') {
      doors.left = level.getObjectByName('door_L') ?? null;
      doors.right = level.getObjectByName('door_R') ?? null;
    }
    lod.addLevel(level, distance);
  }

  const toRoot = (a: LampAnchor): LampAnchor => ({ x: a.x * scale, y: bodyY + a.y * scale, z: a.z * scale });
  const currentPosition = new Vector3();
  const currentQuaternion = new Quaternion();

  function sync(vehicle: Vehicle, prev: Snapshot, alpha: number): void {
    const t = vehicle.body.translation();
    const r = vehicle.body.rotation();
    currentPosition.set(t.x, t.y, t.z);
    currentQuaternion.set(r.x, r.y, r.z, r.w);
    root.position.lerpVectors(prev.position, currentPosition, alpha);
    root.quaternion.slerpQuaternions(prev.quaternion, currentQuaternion, alpha);

    vehicle.wheels.forEach((wheel, i) => {
      const lift = (wheel.compression - meanCompression) / scale;
      for (const set of wheelSets) {
        const { steer, spin, baseY } = set[i];
        steer.position.y = baseY + lift;
        steer.rotation.y = wheel.steerAngle;
        spin.rotation.x = -wheel.spinAngle;
      }
    });
  }

  const ownPaint = paintMeshes.map((mesh) => mesh.material as Material);
  let visibleBefore = root.visible;

  return {
    root,
    lamps: { head: toRoot(meta.headlight), tail: toRoot(meta.taillight) },
    sync,
    setWrecked(on) {
      paintMeshes.forEach((mesh, i) => {
        mesh.material = on ? wreckMaterial : ownPaint[i];
      });
    },
    showEveryLevel(on) {
      if (on) visibleBefore = root.visible;
      root.visible = on || visibleBefore;
      lod.autoUpdate = !on;
      for (const { object } of lod.levels) object.visible = on;
    },
    setDoor(left, opening) {
      // Hinges sit at each door's front edge, and the car's nose is -Z, so swinging the rear edge outward turns the left door negative.
      const door = left ? doors.left : doors.right;
      if (door) door.rotation.y = (left ? -1 : 1) * opening * DOOR_OPEN_ANGLE;
    },
  };
}
