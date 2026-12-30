import type { LevelDef } from '../types';

/**
 * Chapter 3 — 《黄金布谷鸟钟 · 立体发条钟塔》
 * 360° 3D Vertical Spiral Clocktower Shaft (Y = 0.0m -> 6.2m -> 12.4m -> 12.8m Central Pendulum Belfry!):
 *   Tier 0 South->East:  Rewindable Golden Clock Bridge 1 (+X) -> East Grand Brass Hall
 *   Tier 0 East Hall:    Clone Non-Sticky Gate + 3D Laser Clone Shield + Twin Vault Plates
 *   Tier 0->1 NE Lift:   6.2m Vertical Rewind Clock Lift 1 up to Y = 6.2m North Gear Gallery
 *   Tier 1 North Walk:   High-Speed Sawblade (Time Freeze [G]!) heading West (-X)
 *   Tier 1->2 NW Lift:   6.2m Vertical Rewind Clock Lift 2 up to Y = 12.4m West Sky Landing
 *   Tier 2 Finale Spire: High Sky Clock-Bridge 2 (+X) onto Central Pendulum Belfry (Y = 12.8m) + Twin Cuckoo Bells!
 */
export const CHAPTER3_CLOCKWORK: LevelDef = {
  id: 'ch3_clockwork',
  title: '第三章 · 立体发条钟塔',
  subtitle: '盘旋登顶钟楼 · 时间回溯定格 × 小梅全息分身',
  theme: 'clockwork',
  abilityKit: 'time_clone',
  boundsX: 23,
  minZ: -23,
  maxZ: 22,
  deathY: -7.5,
  spawnP1: { x: -1.5, y: 0, z: 15.2 },
  spawnP2: { x: 1.5, y: 0, z: 15.2 },
  nextChapter: 'ch4_boss',
  platforms: [
    // Tier 0 (Y = 0.0m): South Brass Gear Deck -> Turn EAST (+X) across Rewindable Clock Bridge 1
    { id: 'c3_start', x: 0, y: 0, z: 14.5, w: 11.0, h: 1.4, d: 9.6, kind: 'solid', material: 'brass' },
    { id: 'c3_bridge1', x: 9.4, y: 0, z: 14.5, w: 8.2, h: 0.6, d: 4.8, kind: 'clock_bridge', material: 'brass' },

    // East Grand Brass Hall running North (-Z) along X = 16.8
    { id: 'c3_hall', x: 16.8, y: 0, z: 2.5, w: 7.2, h: 1.4, d: 28.0, kind: 'solid', material: 'brass' },
    {
      id: 'c3_gate1',
      x: 16.8,
      y: 4.5,
      z: 7.5,
      w: 7.2,
      h: 4.5,
      d: 0.85,
      kind: 'gate',
      material: 'iron',
      linkedSwitchId: 'sw_c3_plate1',
    },
    {
      id: 'c3_gate2',
      x: 16.8,
      y: 4.5,
      z: -8.5,
      w: 7.2,
      h: 4.5,
      d: 0.85,
      kind: 'gate',
      material: 'iron',
      linkedSwitchId: 'sw_c3_vault_l',
    },

    // Tier 0 -> Tier 1 (Y = 0.0m -> 6.2m): NE Rewindable Vertical Clock Lift 1!
    {
      id: 'c3_lift1',
      x: 16.8,
      y: 0,
      z: -14.8,
      w: 5.8,
      h: 0.8,
      d: 5.8,
      kind: 'clock_lift',
      material: 'brass',
      range: 6.2,
    },

    // Tier 1 (Y = 6.2m): North Gear Gallery running WEST (-X) past Frozen Sawblade
    { id: 'c3_upper', x: 1.5, y: 6.2, z: -17.2, w: 23.0, h: 1.4, d: 6.8, kind: 'solid', material: 'brass' },

    // Tier 1 -> Tier 2 (Y = 6.2m -> 12.4m): NW Rewindable Vertical Clock Lift 2!
    {
      id: 'c3_lift2',
      x: -13.5,
      y: 6.2,
      z: -17.2,
      w: 5.8,
      h: 0.8,
      d: 5.8,
      kind: 'clock_lift',
      material: 'brass',
      range: 6.2,
    },

    // Tier 2 (Y = 12.4m): West Sky Landing -> Sky Clock Bridge 2 (+X) -> Central Pendulum Belfry (Y = 12.4m)!
    { id: 'c3_west_top', x: -15.2, y: 12.4, z: -8.5, w: 6.4, h: 1.4, d: 11.0, kind: 'solid', material: 'brass' },
    { id: 'c3_bridge2', x: -8.2, y: 12.4, z: -5.2, w: 8.0, h: 0.6, d: 4.8, kind: 'clock_bridge', material: 'brass' },
    { id: 'c3_summit', x: 1.5, y: 12.4, z: -5.2, w: 12.0, h: 1.6, d: 9.6, kind: 'solid', material: 'brass' },
    {
      id: 'c3_bell_gate',
      x: 3.5,
      y: 16.9,
      z: -5.2,
      w: 0.85,
      h: 4.5,
      d: 9.6,
      kind: 'gate',
      material: 'brass',
      linkedSwitchId: 'sw_c3_bell_l',
    },
  ],
  switches: [
    {
      id: 'sw_c3_plate1',
      x: 15.2,
      y: 0,
      z: 10.6,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c3_gate1'],
      sticky: false,
      label: '重力踏板（离开即关，留全息分身压住！）',
    },
    {
      id: 'sw_c3_vault_l',
      x: 14.8,
      y: 0,
      z: -5.6,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c3_gate2'],
      pairId: 'vault',
      sticky: true,
      label: '左发条踏板',
    },
    {
      id: 'sw_c3_vault_r',
      x: 18.8,
      y: 0,
      z: -5.6,
      radius: 1.3,
      kind: 'pressure_plate',
      targetIds: ['c3_gate2'],
      pairId: 'vault',
      sticky: true,
      label: '右发条踏板',
    },
    {
      id: 'sw_c3_bell_l',
      x: 0.2,
      y: 12.4,
      z: -8.0,
      radius: 1.25,
      kind: 'bell_switch',
      targetIds: ['c3_bell_gate'],
      pairId: 'bells',
      sticky: true,
      label: '北报时钟铃',
    },
    {
      id: 'sw_c3_bell_r',
      x: 0.2,
      y: 12.4,
      z: -2.4,
      radius: 1.25,
      kind: 'bell_switch',
      targetIds: ['c3_bell_gate'],
      pairId: 'bells',
      sticky: true,
      label: '南报时钟铃',
    },
  ],
  hazards: [
    {
      id: 'c3_laser1',
      x: 13.3,
      y: 0.95,
      z: 0.2,
      w: 0.6,
      h: 0.6,
      d: 0.6,
      kind: 'laser',
      dirX: 1,
      dirY: 0,
      dirZ: 0,
      maxLen: 7.0,
      cyclePeriod: 3.8,
      activeRatio: 0.58,
    },
    {
      id: 'c3_saw1',
      x: 1.5,
      y: 6.95,
      z: -17.2,
      w: 0.4,
      h: 1.5,
      d: 2.0,
      kind: 'sawblade',
      axis: 'z',
      range: 2.6,
      speed: 2.4,
    },
  ],
  checkpoints: [
    { id: 'cp_c3_1', x: 16.8, y: 0, z: 4.5 },
    { id: 'cp_c3_2', x: 10.5, y: 6.2, z: -17.2 },
    { id: 'cp_c3_3', x: -1.8, y: 12.4, z: -5.2 },
  ],
  collectibles: [
    { id: 'c3_spark_1', x: 9.4, y: 0.9, z: 14.5, kind: 'spark' },
    { id: 'c3_star_1', x: 18.8, y: 1.0, z: 10.6, kind: 'star_gear' },
    { id: 'c3_spark_2', x: 16.8, y: 1.0, z: -2.5, kind: 'spark' },
    { id: 'c3_star_2', x: -4.5, y: 7.2, z: -17.2, kind: 'star_gear' },
    { id: 'c3_star_3', x: 1.2, y: 13.4, z: -5.2, kind: 'star_gear' },
  ],
  hints: [
    { id: 'h_clock_1', x: 3.2, y: 1.6, z: 14.5, text: '按住回溯 · 重组金桥', role: 'both' },
    { id: 'h_clock_2', x: 16.8, y: 1.6, z: 11.2, text: '留下分身 · 压板挡光', role: 'p2' },
    { id: 'h_clock_3', x: 16.8, y: 1.6, z: -11.5, text: '回溯发条 · 升降登高', role: 'both' },
    { id: 'h_clock_4', x: 6.5, y: 7.8, z: -17.2, text: '定格飞锯 · 双钟齐鸣', role: 'both' },
  ],
  portals: [
    { id: 'exit_ch3', x: 5.8, y: 12.4, z: -5.2, radius: 2.5, kind: 'exit', label: '迎战首领' },
  ],
};
