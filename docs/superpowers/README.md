# Design specs and implementation plans

`specs/` holds the design each larger stage was agreed on, and `plans/` the task plan it was built from. They are a
historical record: they explain the thinking at the time, and later stages replaced parts of them. Where they disagree
with the code, the code is right; [docs/guide/](../guide/README.md) describes the game as it is now.

Points that were later superseded, so a reader is not misled:

- The v1 design asked for an original, unbranded car. The game now drives downloaded Ferrari models
  ([09 · Asset pipeline](../guide/09-asset-pipeline.md)).
- The real-scenery design (stage 14) called for CC0-only assets and code-modelled palms and street props. Palms,
  props, cars, the player and the pedestrians are now downloaded models with attribution in `public/assets/ASSETS.md`.
- The stage 11 pedestrians were capsules; they are now animated Rocketbox avatars
  ([08 · Pedestrians](../guide/08-pedestrians.md)).
- Tuned values in the plans (damage rates, water constants, speeds) were calibrated afterwards; the config files hold
  the current ones.
