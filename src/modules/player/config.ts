export interface PlayerConfig {
  capsule: {
    radius: number;
    halfHeight: number;
  };
  speed: {
    jog: number;
    sprint: number;
  };
  acceleration: {
    ground: number;
    air: number;
  };
  gravity: number;
  maxFallSpeed: number;
  jump: {
    speed: number;
    coyoteTime: number;
    buffer: number;
  };
  controller: {
    offset: number;
    autostepMaxHeight: number;
    autostepMinWidth: number;
    maxSlopeClimbDeg: number;
    minSlopeSlideDeg: number;
    snapToGround: number;
    characterMass: number;
    pushMaxBodySpeed: number;
  };
  turnRate: number;
  knockback: {
    minRelativeSpeed: number;
    carVelocityScale: number;
    sideSpeed: number;
    liftSpeed: number;
    stunSeconds: number;
    airDrag: number;
  };
  swim: {
    speed: number;
    surfaceDepth: number;
    springStiffness: number;
    springDamping: number;
    ledgeClimbMax: number;
    climbSeconds: number;
  };
  car: {
    doorGap: number;
    doorOffsetZ: number;
    spawnGap: number;
    rearGap: number;
    enterRange: number;
    enterMaxSpeed: number;
    exitMaxSpeed: number;
    enterSeconds: number;
    seatX: number;
    seatZ: number;
    seatHipsHeight: number;
  };
  death: {
    collapseSeconds: number;
    fadeOutSeconds: number;
    holdSeconds: number;
    fadeInSeconds: number;
  };
}

export const defaultPlayerConfig: PlayerConfig = {
  capsule: {
    radius: 0.3,
    halfHeight: 0.6,
  },
  speed: {
    jog: 4,
    sprint: 7,
  },
  acceleration: {
    ground: 16,
    air: 3,
  },
  gravity: 9.81,
  maxFallSpeed: 30,
  jump: {
    speed: 3.2,
    coyoteTime: 0.1,
    buffer: 0.12,
  },
  controller: {
    offset: 0.02,
    autostepMaxHeight: 0.3,
    autostepMinWidth: 0.2,
    maxSlopeClimbDeg: 45,
    minSlopeSlideDeg: 50,
    snapToGround: 0.3,
    characterMass: 80,
    pushMaxBodySpeed: 0.5,
  },
  turnRate: 10,
  knockback: {
    minRelativeSpeed: 2.5,
    carVelocityScale: 1.1,
    sideSpeed: 2,
    liftSpeed: 3,
    stunSeconds: 1.2,
    airDrag: 0.5,
  },
  swim: {
    speed: 1.2,
    surfaceDepth: 0.6,
    springStiffness: 25,
    springDamping: 10,
    ledgeClimbMax: 0.7,
    climbSeconds: 0.9,
  },
  car: {
    doorGap: 0.45,
    doorOffsetZ: -0.3,
    spawnGap: 2,
    rearGap: 0.6,
    enterRange: 2.5,
    enterMaxSpeed: 2,
    exitMaxSpeed: 3,
    enterSeconds: 0.6,
    seatX: 0.36,
    seatZ: 0.05,
    seatHipsHeight: 0.5,
  },
  death: {
    collapseSeconds: 1.6,
    fadeOutSeconds: 0.6,
    holdSeconds: 0.4,
    fadeInSeconds: 0.6,
  },
};
