import type RAPIER from '@dimforge/rapier3d-compat';

export interface CarBody {
  readonly vehicle: { readonly body: RAPIER.RigidBody };
}
