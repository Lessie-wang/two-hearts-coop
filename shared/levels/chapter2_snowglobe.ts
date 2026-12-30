import type { LevelDef } from '../types';

/**
 * Chapter 2 — 《微缩雪景球 · 冰晶盘山雪峰》
 * 360° 3D Vertical Spiral Alpine Climb (Y = 0.0m -> 4.25m -> 8.5m -> 14.5m -> 15.8m Aurora Spire!):
 *   Tier 0->1 (South -> Center-South): Co-op Same-Pole Magnet Launch + Opposite-Pole Vertical Cliff Hoist (Y = 4.25m)
 *   Tier 1 East Gorge (+X):            3D Magnetic Gondola Bridge pulled West (S) & repelled East (N)
 *   Tier 1->2 North Climb (-Z):        Ascending Ice Steps onto High North Alpine Village (Y = 8.5m)
 *   Tier 2 West Plaza (-X):            Falling Icicles + Twin Co-op Resonance Gate + Heavy N-Pole Magnetic Gate
 *   Tier 2->3 Aurora Spire (+Y/+Z):    6.0m Vertical S-Pole Magnetic Sky-Elevator up to Y = 14.5m -> Central 15.8m Peak!
 */
export const CHAPTER2_SNOWGLOBE: LevelDef = {
  id: 'ch2_snowglobe',
  title: '第二章 · 冰晶盘山雪峰',
  subtitle: '雪景球立体攀登 · 同极超弹射与异极磁力悬索',
  theme: 'snowglobe',
  abilityKit: 'magnet',
  boundsX: 23,
  minZ: -23,
  maxZ: 22,
  deathY: -7.5,
  spawnP1: { x: -1.5, y: 0, z: 15.5 },
  spawnP2: { x: 1.5, y: 0, z: 15.5 },
  nextChapter: 'ch3_clockwork',
  platforms: [
    // Tier 0 (Y = 0.0m): South Frozen Courtyard + 4.25m Ice Cliff
    { id: 'c2_start', x: 0, y: 0, z: 12.5, w: 12.0, h: 1.6, d: 12.0, kind: 'solid', material: 'snow' },
    { id: 'c2_cliff1', x: 0, y: 4.25, z: 1.2, w: 10.4, h: 5.8, d: 9.6, kind: 'solid', material: 'snow' },

    // Turn 90° EAST (+X): Magnetic Iron Gondola over East Frozen Gorge (X = 5.2 .. 14.8, Y = 4.25m)
    {
      id: 'c2_mag_bridge',
      x: 10.0,
      y: 4.25,
      z: 1.2,
      w: 4.8,
      h: 0.8,
      d: 4.8,
      kind: 'mag_block',
      material: 'iron',
      polarity: 'N',
      axis: 'x',
      range: 2.4,
    },
    { id: 'c2_east_terrace', x: 17.6, y: 4.25, z: -1.6, w: 6.2, h: 1.8, d: 11.2, kind: 'solid', material: 'snow' },

    // Turn 90° NORTH (-Z): Ascending Ice Steps climbing from Y = 4.25m up to Y = 8.5m High Alpine Village!
    { id: 'c2_step_n1', x: 17.6, y: 5.7, z: -9.0, w: 5.2, h: 1.4, d: 3.4, kind: 'solid', material: 'snow' },
    { id: 'c2_step_n2', x: 17.6, y: 7.1, z: -12.6, w: 5.2, h: 1.4, d: 3.4, kind: 'solid', material: 'snow' },

    // Tier 2 (Y = 8.5m): High North Alpine Village spanning East -> West + Twin Resonance Gate + Heavy N-Gate
    { id: 'c2_village', x: 5.1, y: 8.5, z: -17.5, w: 30.2, h: 1.8, d: 7.6, kind: 'solid', material: 'snow' },
    {
      id: 'c2_plaza_gate',
      x: 5.2,
      y: 14.9,
      z: -17.5,
      w: 0.85,
      h: 6.4,
      d: 8.2,
      kind: 'gate',
      material: 'iron',
      linkedSwitchId: 'sw_c2_plaza_l',
    },
    {
      id: 'c2_mag_gate',
      x: -4.8,
      y: 14.9,
      z: -17.5,
      w: 0.9,
      h: 6.4,
      d: 8.2,
      kind: 'mag_gate',
      material: 'iron',
      polarity: 'N',
      range: 5.6,
    },

    // Tier 2->3 (Y = 8.5m -> 14.5m): 6.0m Vertical S-Pole Sky Elevator + Central Aurora Ice Crown (Y = 14.5m)!
    {
      id: 'c2_mag_lift',
      x: -13.6,
      y: 8.5,
      z: -17.5,
      w: 6.0,
      h: 0.8,
      d: 6.0,
      kind: 'mag_block',
      material: 'iron',
      polarity: 'S',
      axis: 'y',
      range: 6.0,
    },
    { id: 'c2_sky_walk', x: -13.6, y: 14.5, z: -8.5, w: 6.4, h: 1.6, d: 11.4, kind: 'solid', material: 'snow' },
    { id: 'c2_summit', x: -4.2, y: 14.5, z: -5.5, w: 13.0, h: 1.8, d: 8.6, kind: 'solid', material: 'snow' },
    {
      id: 'c2_summit_gate',
      x: -2.6,
      y: 20.9,
      z: -5.5,
      w: 0.85,
      h: 6.4,
      d: 9.2,
      kind: 'gate',
      material: 'iron',
      linkedSwitchId: 'sw_c2_summit_l',
    },
  ],
  switches: [
    {
      id: 'sw_c2_plaza_l',
      x: 8.2,
      y: 8.5,
      z: -19.6,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c2_plaza_gate'],
      pairId: 'c2_plaza',
      sticky: true,
      label: '北侧冰晶共振台',
    },
    {
      id: 'sw_c2_plaza_r',
      x: 8.2,
      y: 8.5,
      z: -15.4,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c2_plaza_gate'],
      pairId: 'c2_plaza',
      sticky: true,
      label: '南侧冰晶共振台',
    },
    {
      id: 'sw_c2_summit_l',
      x: -5.8,
      y: 14.5,
      z: -7.8,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c2_summit_gate'],
      pairId: 'c2_summit',
      sticky: true,
      label: '极光北共振台',
    },
    {
      id: 'sw_c2_summit_r',
      x: -5.8,
      y: 14.5,
      z: -3.2,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c2_summit_gate'],
      pairId: 'c2_summit',
      sticky: true,
      label: '极光南共振台',
    },
  ],
  hazards: [
    { id: 'ice_east', x: 10.0, y: 10.0, z: 1.2, w: 0.9, h: 1.8, d: 0.9, kind: 'icicle', dropRange: 4.2 },
    { id: 'ice_climb', x: 16.2, y: 12.2, z: -10.8, w: 0.9, h: 1.8, d: 0.9, kind: 'icicle', dropRange: 4.2 },
    { id: 'ice_1', x: 11.5, y: 13.8, z: -17.5, w: 0.9, h: 1.8, d: 0.9, kind: 'icicle', dropRange: 4.0 },
    { id: 'ice_2', x: 1.2, y: 13.8, z: -16.0, w: 0.9, h: 1.8, d: 0.9, kind: 'icicle', dropRange: 4.0 },
    { id: 'ice_3', x: -1.8, y: 13.8, z: -19.0, w: 0.9, h: 1.8, d: 0.9, kind: 'icicle', dropRange: 4.0 },
    { id: 'ice_summit', x: -5.8, y: 20.5, z: -5.5, w: 0.9, h: 1.8, d: 0.9, kind: 'icicle', dropRange: 4.2 },
  ],
  checkpoints: [
    { id: 'cp_c2_1', x: 0, y: 4.25, z: 1.2 },
    { id: 'cp_c2_2', x: 14.2, y: 8.5, z: -15.2 },
    { id: 'cp_c2_2b', x: -7.8, y: 8.5, z: -15.2 },
    { id: 'cp_c2_3', x: -10.2, y: 14.5, z: -3.2 },
  ],
  collectibles: [
    { id: 'c2_spark_1', x: 0, y: 0.9, z: 10.5, kind: 'spark' },
    { id: 'c2_star_1', x: 10.0, y: 5.3, z: 1.2, kind: 'star_gear' },
    { id: 'c2_spark_2', x: 17.6, y: 6.7, z: -9.0, kind: 'spark' },
    { id: 'c2_star_2', x: 0.5, y: 9.5, z: -17.5, kind: 'star_gear' },
    { id: 'c2_spark_3', x: -13.6, y: 15.5, z: -9.0, kind: 'spark' },
    { id: 'c2_star_3', x: -2.0, y: 15.5, z: -3.2, kind: 'star_gear' },
  ],
  hints: [
    { id: 'h_snow_1', x: 0, y: 1.6, z: 8.5, text: '同极弹射 · 异极拉人', role: 'both' },
    { id: 'h_snow_2', x: 4.2, y: 5.8, z: 1.2, text: 'S极吸舱 · N极推舱', role: 'both' },
    { id: 'h_snow_2b', x: 10.5, y: 10.0, z: -17.5, text: '双台共振 · N极顶闸', role: 'both' },
    { id: 'h_snow_3', x: -8.5, y: 10.0, z: -17.5, text: 'S极斥力 · 磁梯升顶', role: 'both' },
  ],
  portals: [
    { id: 'exit_ch2', x: 0.2, y: 14.5, z: -5.5, radius: 2.5, kind: 'exit', label: '下一章' },
  ],
};
