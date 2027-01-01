import * as THREE from 'three'

/**
 * Shader uniforms for the outline of the area a tool affects: everything within
 * a radius of a line segment. A round brush has both ends in the same place.
 */
export class BrushOutline {
  readonly uniforms = {
    /** x and z of one end, then of the other. */
    brushSegment: { value: new THREE.Vector4() },
    /** Zero hides the outline. */
    brushRadius: { value: 0 },
  }

  show(from: { x: number; z: number }, to: { x: number; z: number }, radius: number): void {
    this.uniforms.brushSegment.value.set(from.x, from.z, to.x, to.z)
    this.uniforms.brushRadius.value = radius
  }

  hide(): void {
    this.uniforms.brushRadius.value = 0
  }
}

/** Declares the uniforms, and the outline's coverage at a position. */
export const BRUSH_OUTLINE_GLSL = /* glsl */ `
  uniform vec4 brushSegment;
  uniform float brushRadius;

  float brushLine(vec2 position) {
    vec2 along = brushSegment.zw - brushSegment.xy;
    vec2 offset = position - brushSegment.xy;
    float t = clamp(dot(offset, along) / max(dot(along, along), 1e-6), 0.0, 1.0);
    float fromSegment = distance(offset, along * t);
    float metersPerPixel = max(fwidth(fromSegment), 1e-4);
    float pixels = abs(fromSegment - brushRadius) / metersPerPixel;
    return brushRadius > 0.0 ? 1.0 - smoothstep(0.75, 1.75, pixels) : 0.0;
  }
`
