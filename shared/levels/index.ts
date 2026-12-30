import type { ChapterId, LevelDef } from '../types';
import { CHAPTER1_SHED } from './chapter1_shed';
import { CHAPTER2_SNOWGLOBE } from './chapter2_snowglobe';
import { CHAPTER3_CLOCKWORK } from './chapter3_clockwork';
import { CHAPTER4_BOSS } from './chapter4_boss';
import { MINIGAME_ROPE, MINIGAME_WHACK } from './minigames';

export const LEVELS: Record<ChapterId, LevelDef> = {
  ch1_shed: CHAPTER1_SHED,
  ch2_snowglobe: CHAPTER2_SNOWGLOBE,
  ch3_clockwork: CHAPTER3_CLOCKWORK,
  ch4_boss: CHAPTER4_BOSS,
  mg_rope: MINIGAME_ROPE,
  mg_whack: MINIGAME_WHACK,
};

export function getLevelDef(id: ChapterId): LevelDef {
  return LEVELS[id] ?? CHAPTER1_SHED;
}

export const CHAPTER_CARDS: Array<{
  id: ChapterId;
  badge: string;
  title: string;
  subtitle: string;
  kind: 'story' | 'boss' | 'minigame';
}> = [
  { id: 'ch1_shed', badge: '第1章', title: '木工阁楼', subtitle: '钉枪 · 巨锤', kind: 'story' },
  { id: 'ch2_snowglobe', badge: '第2章', title: '冰晶雪峰', subtitle: '磁极弹射', kind: 'story' },
  { id: 'ch3_clockwork', badge: '第3章', title: '发条钟塔', subtitle: '时溯 · 分身', kind: 'story' },
  { id: 'ch4_boss', badge: '终章', title: '吸尘巨兽', subtitle: '双人首领战', kind: 'boss' },
  { id: 'mg_rope', badge: '街机', title: '拔河对决', subtitle: '节奏卡点', kind: 'minigame' },
  { id: 'mg_whack', badge: '街机', title: '锤钉地鼠', subtitle: '限时争霸', kind: 'minigame' },
];
