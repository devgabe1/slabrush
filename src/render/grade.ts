import * as THREE from 'three';
import { GRADE } from '../config/graphics';
import type { Palette } from '../sim/map';

/** The colour grade of a map, for the final pass (RetroPass). Multipliers on display colours. */
export interface Grade {
  shadow: THREE.Vector3;
  light: THREE.Vector3;
  /** The brightness that contrast leaves alone, 0..1. */
  pivot: number;
}

const luma = (r: number, g: number, b: number) => r * 0.299 + g * 0.587 + b * 0.114;

/** A colour's hue as a multiplier that keeps brightness, `k` of the way from none. */
function tint(hex: number, k: number): THREE.Vector3 {
  const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  const l = Math.max(1, luma(r, g, b));
  return new THREE.Vector3(1 + (r / l - 1) * k, 1 + (g / l - 1) * k, 1 + (b / l - 1) * k);
}

/**
 * Each theme gets its own grade from the colours it already has: dark tones lean
 * to the sky (what lights the shade) and bright ones to the sun. So generated,
 * hand-made and map-lab maps all have one, with nothing new in the map format.
 */
export function gradeFor(pal: Palette): Grade {
  const sky = luma((pal.sky >> 16) & 255, (pal.sky >> 8) & 255, pal.sky & 255) / 255;
  const [lo, hi] = GRADE.pivot;
  return { shadow: tint(pal.sky, GRADE.shadowTint), light: tint(pal.sun, GRADE.lightTint), pivot: lo + (hi - lo) * sky };
}
