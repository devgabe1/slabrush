// ALL tuning of the picture's lighting lives here: baked ambient occlusion, sun shadows, colour grade.
// Drawing only: nothing here touches the simulation.

/** Baked ambient occlusion (src/render/ao.ts): corners and the ground under things are darker. */
export const AO = {
  /** How far a surface looks out for something in its way (m): near, middle and far. */
  reach: [0.3, 0.8, 1.8],
  /** How much each of those counts (they add up to 1). */
  weight: [0.3, 0.35, 0.35],
  /** How much of the sky's light a fully covered spot loses, 0..1 (the sun is the shadows' business). */
  strength: 0.8,
  /** Texels per metre of surface, at most: a map with too much of it for the atlas (a parkour course) gets fewer. */
  density: 3,
  /** Longest side of one surface's patch, in texels: a huge floor gets coarser ones instead. */
  patch: 256,
  /** Width of the atlas all patches are packed in, and the tallest it may get, in texels. */
  atlasWidth: 2048,
  atlasMaxHeight: 2048,
  /** With real occlusion on, how bright the foot of a wall is (without it, mapMesh.ts fakes it with a darker one). */
  wallFoot: 0.86,
};

export type ShadowMode = 'off' | 'low' | 'high';
export const SHADOW_MODES: ShadowMode[] = ['off', 'low', 'high'];

/** Shadows cast by the sun (src/render/shadows.ts). */
export const SHADOW = {
  /** Shadow map side, in texels. */
  size: { low: 1024, high: 2048 },
  /** How much of the sun's light a shadow takes away, 0..1. Under 1 so nobody can hide in one. */
  intensity: 0.6,
  /** The most the shadow map covers, from its middle to its edge (m): a map larger than this has it follow the camera. */
  maxHalf: 48,
  /** Following the camera: how far ahead of it the middle sits, as a share of `maxHalf`. */
  lead: 0.55,
  /** Following the camera: how far towards the sun and away from it things still count (m). */
  depth: 120,
  /** Keeps a surface from shadowing itself: along its normal (texels) and along the light (m). */
  normalBias: 1.5,
  bias: 0.03,
};

/** Colour grade (src/render/grade.ts), worked out for each map from its sky and sun. */
export const GRADE = {
  contrast: 1.1,
  saturation: 1.05,
  /** How far the dark tones lean to the sky's colour, and the bright ones to the sun's, 0..1. */
  shadowTint: 0.12,
  lightTint: 0.1,
  /** Where contrast turns (display brightness): between these, by how bright the map's sky is, so night maps are not crushed. */
  pivot: [0.2, 0.5],
};
