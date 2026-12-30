# AGENTS.md — 《双人成旅 · Two Hearts》工程规则

1. **共享确定性内核 (`shared/`)**: 物理、角色能力、机关、Boss 与小游戏全部写在纯 TypeScript 的 `shared/` 目录，**禁止**引用 DOM / Canvas / Node API，确保服务端与客户端共用同一套规则并可被 Vitest 无头验证。
2. **固定步长 `60Hz`**: `FIXED_DT = 1 / 60`，禁止在物理中直接使用不稳定的 `requestAnimationFrame` delta；服务端以 60Hz 驱动房间模拟、20Hz 广播快照，客户端本地预测 + 远端插值。
3. **美术统一纪律 (`ART_BIBLE.md`)**: 严格执行三层景深（远景大气透视 / 中景高对比可玩层 / 前景剪影框景）与每章 4–5 主色板约束，禁止随意引入刺眼纯 RGB 色块。所有纹理在 `textures.ts` 预缓存到离屏 Canvas，光照层 `lightCanvas` 半分辨率渲染保移动端 60fps。
4. **音频纪律 (`SoundEngine.ts`)**: 单 `AudioContext`，所有音轨经 `DynamicsCompressorNode` 砖墙限幅防破音；拟音带 `±6%` 音高与力度随机；切后台自动 suspend。
5. **可观测调试钩子**: 客户端暴露 `window.__GAME_DEBUG__` 供双端 Playwright E2E 与视觉巡检脚本读取状态、切章节、检查触控与同步。
6. **严格 TypeScript**: `npm run build` 必须包含 `tsc --noEmit` 零报错。
