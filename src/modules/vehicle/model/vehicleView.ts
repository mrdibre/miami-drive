import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  MeshPhysicalNodeMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { palette } from '../../../shared/theme/palette';
import { wheelGeometry, type CarConfig } from '../config';
import type { Vehicle } from './vehicle';

export type Snapshot = { position: Vector3; quaternion: Quaternion };

const WHEEL_WIDTH = 0.25;
const CABIN_SIZE = { x: 1.6, y: 0.5, z: 2 };
const CABIN_OFFSET_Z = 0.3;

export interface VehicleView {
  root: Group;
  sync(vehicle: Vehicle, prev: Snapshot, alpha: number): void;
  setWrecked(on: boolean): void;
}

export function createVehicleView(cfg: CarConfig, bodyColor: string = palette.coral): VehicleView {
  const root = new Group();
  const { halfExtents } = cfg.chassis;

  const bodyMaterial = new MeshPhysicalNodeMaterial({ color: bodyColor, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05 });
  const glassMaterial = new MeshStandardMaterial({ color: palette.glass, roughness: 0.05, metalness: 0.5 });
  const tireMaterial = new MeshStandardMaterial({ color: palette.violet, roughness: 0.8 });

  const wreckMaterial = new MeshStandardMaterial({ color: palette.wreckBody, roughness: 0.9 });

  const body = new Mesh<BoxGeometry, Material>(new BoxGeometry(halfExtents.x * 2, halfExtents.y * 2, halfExtents.z * 2), bodyMaterial);
  root.add(body);
  const cabin = new Mesh(new BoxGeometry(CABIN_SIZE.x, CABIN_SIZE.y, CABIN_SIZE.z), glassMaterial);
  cabin.position.set(0, halfExtents.y + CABIN_SIZE.y / 2, CABIN_OFFSET_Z);
  root.add(cabin);

  const wheelGeometryCylinder = new CylinderGeometry(cfg.wheels.radius, cfg.wheels.radius, WHEEL_WIDTH, 24);
  wheelGeometryCylinder.rotateZ(Math.PI / 2);
  const wheelNodes = wheelGeometry(cfg.wheels).map((g) => {
    const steerNode = new Group();
    const spinNode = new Group();
    spinNode.add(new Mesh(wheelGeometryCylinder, tireMaterial));
    steerNode.add(spinNode);
    steerNode.position.x = g.x;
    steerNode.position.z = g.z;
    root.add(steerNode);
    return { steerNode, spinNode };
  });

  const currentPosition = new Vector3();
  const currentQuaternion = new Quaternion();

  function sync(vehicle: Vehicle, prev: Snapshot, alpha: number): void {
    const t = vehicle.body.translation();
    const r = vehicle.body.rotation();
    currentPosition.set(t.x, t.y, t.z);
    currentQuaternion.set(r.x, r.y, r.z, r.w);
    root.position.lerpVectors(prev.position, currentPosition, alpha);
    root.quaternion.slerpQuaternions(prev.quaternion, currentQuaternion, alpha);

    wheelNodes.forEach(({ steerNode, spinNode }, i) => {
      const wheel = vehicle.wheels[i];
      steerNode.position.y = cfg.wheels.mountHeight - (cfg.suspension.restLength - wheel.compression);
      steerNode.rotation.y = wheel.steerAngle;
      spinNode.rotation.x = -wheel.spinAngle;
    });
  }

  root.traverse((object) => {
    object.castShadow = true;
    object.receiveShadow = true;
  });

  return {
    root,
    sync,
    setWrecked(on) {
      body.material = on ? wreckMaterial : bodyMaterial;
    },
  };
}
