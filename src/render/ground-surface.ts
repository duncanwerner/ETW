import { SEA_LEVEL } from '../world/heightmap.ts'
import { SCORCH_SIZE } from '../world/scorch.ts'

/**
 * Declares groundSurface(), which decides what the ground is made of from its
 * elevation and slope, and where it is burnt. Needs the textures from groundTextures()
 * and of a ScorchMap as uniforms.
 */
export const GROUND_SURFACE_GLSL = /* glsl */ `
  uniform sampler2D groundNoise;
  uniform sampler2D groundBumps;
  // How burnt the ground is, across the whole map.
  uniform sampler2D scorch;

  struct GroundSurface {
    vec3 color;
    vec3 normal;
    float shine;
  };

  vec2 turned(vec2 p, float angle) {
    return vec2(cos(angle) * p.x - sin(angle) * p.y, sin(angle) * p.x + cos(angle) * p.y);
  }

  float randomAt(ivec2 cell) {
    uvec2 c = uvec2(cell);
    uint h = (c.x * 374761393u) ^ (c.y * 668265263u);
    h = (h ^ (h >> 13)) * 1274126177u;
    return float((h ^ (h >> 16)) >> 8) / 16777215.0;
  }

  // Smooth noise from 0 to 1 that never repeats, with features about 1 unit across.
  float wander(vec2 p) {
    ivec2 cell = ivec2(floor(p));
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(randomAt(cell), randomAt(cell + ivec2(1, 0)), f.x),
      mix(randomAt(cell + ivec2(0, 1)), randomAt(cell + ivec2(1, 1)), f.x),
      f.y
    );
  }

  // Where to sample a repeating texture so that the repetition doesn't show.
  // Each irregular patch of ground gets its own offset, blended at the borders.
  struct Tiling {
    vec2 a;
    vec2 b;
    vec2 dx;
    vec2 dy;
    float blend;
  };

  Tiling tiling(vec2 uv, vec2 dx, vec2 dy) {
    float patchAt = wander(uv * 0.7) * 7.0;
    float index = floor(patchAt);
    vec2 a = fract(index * vec2(0.7549, 0.5698));
    vec2 b = fract((index + 1.0) * vec2(0.7549, 0.5698));
    return Tiling(uv + a, uv + b, dx, dy, smoothstep(0.25, 0.75, patchAt - index));
  }

  // Explicit gradients keep the detail level right where the offset jumps.
  vec4 sampleTiled(sampler2D map, Tiling t) {
    if (t.blend <= 0.0) return textureGrad(map, t.a, t.dx, t.dy);
    if (t.blend >= 1.0) return textureGrad(map, t.b, t.dx, t.dy);
    return mix(textureGrad(map, t.a, t.dx, t.dy), textureGrad(map, t.b, t.dx, t.dy), t.blend);
  }

  // Height of the rock pattern, then its slopes.
  vec3 rockSample(vec2 uv, vec2 dx, vec2 dy, float weight) {
    if (weight < 0.01) return vec3(0.0);
    Tiling t = tiling(uv, dx, dy);
    return weight * vec3(sampleTiled(groundNoise, t).g, sampleTiled(groundBumps, t).ba * 2.0 - 1.0);
  }

  GroundSurface groundSurface(vec3 p, vec3 n) {
    vec3 dx = dFdx(p);
    vec3 dy = dFdy(p);
    float metersPerPixel = max(length(dx.xz), length(dy.xz));
    bool isNear = metersPerPixel < 0.6;
    // The same patterns at unrelated sizes and angles.
    Tiling smallTiling = tiling(p.xz / 9.0, dx.xz / 9.0, dy.xz / 9.0);
    Tiling mediumTiling = tiling(
      turned(p.xz, 0.6) / 47.0, turned(dx.xz, 0.6) / 47.0, turned(dy.xz, 0.6) / 47.0
    );
    Tiling largeTiling = tiling(
      turned(p.xz, 2.1) / 310.0, turned(dx.xz, 2.1) / 310.0, turned(dy.xz, 2.1) / 310.0
    );
    vec4 small = isNear ? sampleTiled(groundNoise, smallTiling) : vec4(0.5);
    vec4 medium = sampleTiled(groundNoise, mediumTiling);
    vec4 large = sampleTiled(groundNoise, largeTiling);
    // Differences between whole regions of the map.
    float region = 0.65 * wander(turned(p.xz, 1.1) / 260.0) + 0.35 * wander(p.xz / 90.0);
    // Once a pattern repeats every few pixels, it looks woven. Fade it out.
    small = mix(small, vec4(0.5), smoothstep(0.15, 0.6, metersPerPixel));
    medium.r = mix(medium.r, 0.5, smoothstep(1.0, 4.0, metersPerPixel));
    float patches = medium.a + large.a - 1.0;
    float elevation = p.y - ${SEA_LEVEL.toFixed(1)};
    float steepness = length(n.xz);

    // Rock is projected from the side on cliffs, where it would stretch.
    vec3 facing = pow(abs(n), vec3(4.0));
    facing /= facing.x + facing.y + facing.z;
    vec3 rockAt = p / 14.0;
    vec3 rockDx = dx / 14.0;
    vec3 rockDy = dy / 14.0;
    vec3 rockX = rockSample(rockAt.zy, rockDx.zy, rockDy.zy, facing.x);
    vec3 rockY = rockSample(rockAt.xz, rockDx.xz, rockDy.xz, facing.y);
    vec3 rockZ = rockSample(rockAt.xy, rockDx.xy, rockDy.xy, facing.z);
    // Larger blocks on top, so that they aren't all the same size.
    float rockHeight = mix(rockX.x + rockY.x + rockZ.x, medium.g, 0.35);
    vec3 rockNormal = vec3(rockY.y + rockZ.y, rockX.z + rockZ.z, rockY.z + rockX.y);
    vec2 mediumSoil = sampleTiled(groundBumps, mediumTiling).rg * 2.0 - 1.0;
    vec2 soil = 0.8 * turned(mediumSoil, -0.6);
    if (isNear) soil += sampleTiled(groundBumps, smallTiling).rg * 2.0 - 1.0;
    vec3 soilNormal = vec3(soil.x, 0.0, soil.y);

    // How much of each material there is. Noise breaks up the borders.
    float sand = 1.0 - smoothstep(1.2, 2.8, elevation + patches * 2.0);
    float dry = smoothstep(4.0, 38.0, elevation + patches * 26.0 + (region - 0.5) * 36.0);
    float stony = smoothstep(
      52.0, 78.0, elevation + patches * 50.0 + (region - 0.5) * 36.0 + (small.g - 0.5) * 12.0
    );
    float dirt = smoothstep(0.26, 0.42, steepness + (small.r - 0.5) * 0.16 + patches * 0.1);
    float rock = smoothstep(0.42, 0.52, steepness + (rockHeight - 0.5) * 0.2 + patches * 0.08);
    float snow = smoothstep(92.0, 108.0, elevation + patches * 18.0)
      * (1.0 - smoothstep(0.5, 0.65, steepness));
    rock = max(rock, stony * 0.85);

    vec3 lushGrass = mix(vec3(0.055, 0.125, 0.025), vec3(0.15, 0.235, 0.055), medium.r);
    vec3 dryGrass = mix(vec3(0.16, 0.18, 0.055), vec3(0.34, 0.31, 0.13), medium.r);
    vec3 color = mix(lushGrass, dryGrass, dry) * mix(0.55, 1.45, small.r);
    color = mix(color, vec3(0.20, 0.135, 0.08) * mix(0.6, 1.4, small.r), dirt);
    color = mix(color, vec3(0.47, 0.385, 0.235) * mix(0.85, 1.15, small.b), sand);
    // Rock varies from place to place, with layers showing on cliffs.
    float tone = wander(p.xz / 38.0 + p.y / 55.0) + patches * 0.5;
    vec3 rockColor = mix(vec3(0.17, 0.17, 0.175), vec3(0.36, 0.32, 0.26), smoothstep(0.15, 0.85, tone));
    float layerAt = p.y + patches * 5.0 + 5.0 * wander(p.xz / 60.0);
    float layers = 0.6 * wander(vec2(layerAt / 3.2, 0.5)) + 0.4 * wander(vec2(layerAt / 1.1, 7.5));
    float layersVisible = smoothstep(0.5, 0.75, steepness)
      * (1.0 - smoothstep(0.5, 1.6, max(abs(dx.y), abs(dy.y))));
    rockColor *= mix(1.0, mix(0.55, 1.45, layers), layersVisible);
    color = mix(color, rockColor * mix(0.45, 1.5, rockHeight), rock);
    vec3 snowColor = mix(vec3(0.49, 0.54, 0.62), vec3(0.63, 0.65, 0.68), 0.5 * (medium.r + medium.a));
    color = mix(color, snowColor, snow);
    color *= mix(0.85, 1.15, region) * mix(0.82, 1.18, large.r) * mix(0.9, 1.1, small.b);

    float shine = mix(0.10, 0.06, dirt);
    shine = mix(shine, 0.14, sand);
    shine = mix(shine, 0.10 + 0.35 * rockHeight, rock);
    shine = mix(shine, 0.08, snow);

    // The sea keeps the shore damp: darker, and shiny above the water line.
    float wet = 1.0 - smoothstep(0.15, 0.9, elevation + patches * 0.5);
    color *= mix(1.0, 0.62, wet);
    shine = mix(shine, 1.0, wet) * smoothstep(-0.4, 0.0, elevation);

    float soilStrength = mix(0.55, 0.2, max(sand, snow));
    vec3 bump = mix(soilNormal * soilStrength, rockNormal * 1.1, rock * (1.0 - snow));
    // Wind ripples in the snow, bent so that they don't run parallel.
    vec2 wind = vec2(0.86, 0.51);
    float ripple = cos(dot(p.xz, wind) * 2.6 + patches * 14.0 + 9.0 * wander(p.xz / 11.0));
    float ripplesVisible = snow * medium.a * (1.0 - smoothstep(0.2, 0.7, metersPerPixel));
    bump.xz += wind * ripple * 0.11 * ripplesVisible;

    float burnt = texture(scorch, p.xz / vec2(textureSize(scorch, 0)) / ${SCORCH_SIZE.toFixed(1)}).r;
    if (burnt > 0.0) {
      // Noise makes the edge ragged, and leaves a few spots that burned less.
      float ragged = burnt + (wander(p.xz * 0.9) - 0.5) * 0.35 + (wander(p.xz * 2.7) - 0.5) * 0.25;
      // Singed brown around the outside, then black.
      float singed = smoothstep(0.05, 0.4, ragged) * smoothstep(0.0, 0.1, burnt);
      float charred = smoothstep(0.35, 0.75, ragged);
      color = mix(color, vec3(0.10, 0.065, 0.03) * mix(0.6, 1.4, small.r), singed * 0.75);
      color = mix(color, vec3(0.016, 0.014, 0.013) * mix(0.5, 1.8, small.r), charred * 0.92);
      shine *= 1.0 - charred;
    }
    return GroundSurface(color, normalize(n + bump), shine);
  }
`
