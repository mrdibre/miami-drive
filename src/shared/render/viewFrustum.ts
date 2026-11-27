import { Frustum, Matrix4, Sphere, type Camera } from 'three/webgpu';

export interface ViewFrustum {
  update(camera: Camera): void;
  sees(x: number, y: number, z: number, radius: number): boolean;
}

export function createViewFrustum(): ViewFrustum {
  const frustum = new Frustum();
  const viewProjection = new Matrix4();
  const probe = new Sphere();
  return {
    update(camera) {
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem);
    },
    sees(x, y, z, radius) {
      probe.center.set(x, y, z);
      probe.radius = radius;
      return frustum.intersectsSphere(probe);
    },
  };
}
