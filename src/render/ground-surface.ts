import { SEA_LEVEL } from '../world/heightmap.ts'
import { SQUARE_SIZE } from '../world/ground-layer.ts'

/** Average width of the stones in paths, in meters. */
const STONE_SIZE = 0.8

/**
 * Declares groundSurface(), which decides what the ground is made of from its
 * elevation and slope, and where it is burnt or has a path. Needs the textures from
 * groundTextures(), and of a ScorchMap and a PathMap, as uniforms.
 */
export const GROUND_SURFACE_GLSL = /* glsl */ `
  uniform sampler2D groundNoise;
  uniform sampler2D groundBumps;
  // How burnt the ground is, across the whole map.
  uniform sampler2D scorch;
  // How densely the ground is paved, in the same way.
  uniform sampler2D paths;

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

  float pathAt(vec2 p) {
    return textureLod(paths, p / vec2(textureSize(paths, 0)) / ${SQUARE_SIZE.toFixed(1)}, 0.0).r;
  }

  // The share of stones to lay around a place. The stored density fades out at the
  // side of a path, so look further in, or the sides of full paths would have holes.
  float densityOf(vec2 p) {
    float here = pathAt(p);
    vec2 reach = vec2(1.2, 0.0);
    float around = max(
      max(pathAt(p + reach.xy), pathAt(p - reach.xy)),
      max(pathAt(p + reach.yx), pathAt(p - reach.yx))
    );
    return here >= 0.5 * around ? max(here, around) : here;
  }

  // One of the irregular stones that a path is paved with.
  struct Stone {
    // Its center in meters, and the direction from there, longer toward the edge.
    vec2 center;
    vec2 outward;
    // Distance to the next stone, in meters. 0 in the middle of the gap.
    float border;
    float random;
  };

  Stone stoneAt(vec2 p) {
    vec2 scaled = p / ${STONE_SIZE.toFixed(2)};
    ivec2 cell = ivec2(floor(scaled));
    float nearest = 1e3;
    float second = 1e3;
    Stone stone;
    for (int z = -1; z <= 1; z++) {
      for (int x = -1; x <= 1; x++) {
        ivec2 at = cell + ivec2(x, z);
        float random = randomAt(at);
        // Kept away from the cell's edges, for stones of similar sizes.
        vec2 center = vec2(at) + 0.2 + 0.6 * vec2(random, randomAt(at + ivec2(57, 113)));
        float away = distance(scaled, center);
        if (away < nearest) {
          second = nearest;
          nearest = away;
          stone.center = center * ${STONE_SIZE.toFixed(2)};
          stone.outward = scaled - center;
          stone.random = random;
        } else second = min(second, away);
      }
    }
    stone.border = (second - nearest) * ${STONE_SIZE.toFixed(2)};
    return stone;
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

    float density = pathAt(p.xz);
    if (density > 0.0) {
      Stone stone = stoneAt(p.xz);
      // Decided once for each stone, so that none are cut off. Missing ones tend
      // to be together. The curve makes their share match the density.
      float clump = smoothstep(0.1, 0.9, wander(stone.center * 0.45));
      float rank = 0.5 * (stone.random + clump);
      rank = rank < 0.5 ? 2.0 * rank * rank : 1.0 - 2.0 * (1.0 - rank) * (1.0 - rank);
      float laid = step(rank, densityOf(stone.center));
      float blur = max(0.05, metersPerPixel);
      float top = smoothstep(0.06, 0.06 + blur, stone.border);
      // Packed earth in the joints of dense paths, and the ground itself in sparse ones.
      float joint = smoothstep(0.75, 1.0, density);
      float covered = laid * mix(smoothstep(0.0, 0.06 + metersPerPixel, stone.border), 1.0, joint);
      // From afar, only their average shows.
      float detail = 1.0 - smoothstep(0.15, 0.45, metersPerPixel);
      top = mix(0.75, top, detail);
      covered = mix(density, covered, detail);

      vec3 earth = vec3(0.21, 0.155, 0.10) * mix(0.75, 1.25, small.r);
      float shade = mix(1.0, mix(0.72, 1.28, fract(stone.random * 7.3)), detail);
      vec3 stoneColor = vec3(0.30, 0.29, 0.265) * shade * mix(0.85, 1.15, small.b) * mix(0.9, 1.1, medium.r);
      color = mix(color, mix(earth, stoneColor, top) * mix(1.0, 0.62, wet), covered);
      // Flat on top and rounded off at the edge.
      float edge = 1.0 - smoothstep(0.06, 0.24, stone.border);
      vec3 rounded = vec3(stone.outward.x, 0.0, stone.outward.y) * (0.15 + 1.1 * edge) + 0.15 * soilNormal;
      bump = mix(bump, mix(soilNormal * 0.25, rounded, top * detail), covered);
      shine = mix(shine, mix(0.05, 0.22, top), covered * (1.0 - wet));
    }

    float burnt = texture(scorch, p.xz / vec2(textureSize(scorch, 0)) / ${SQUARE_SIZE.toFixed(1)}).r;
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
