import { HEIGHT_STEP, MIN_HEIGHT } from '../world/heightmap.ts'

/** Declares the heightTexture uniform and heightAt(), in meters. */
export const HEIGHT_GLSL = /* glsl */ `
  uniform highp usampler2D heightTexture;

  float heightAt(ivec2 p) {
    p = clamp(p, ivec2(0), textureSize(heightTexture, 0) - 1);
    return float(texelFetch(heightTexture, p, 0).r) * ${HEIGHT_STEP.toFixed(8)} + ${MIN_HEIGHT.toFixed(1)};
  }
`
