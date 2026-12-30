# 《双人成旅 3D · Two Hearts》

复刻《双人成行》灵魂机制的 **Pixar 微缩童话风 Three.js 3D 双人联机协作冒险游戏**，原生支持 **Cloudflare Workers + SQLite Durable Objects** 全球边缘联机部署（免费档可用），同时保留本地 Node.js 局域网联机。

## 技术与美术升级亮点
- **真 3D Three.js Pixar 微缩剧场 (`client/render3d/`)**：
  - `PMREM` `RoomEnvironment` 环境光反射 + 三点布光 + `PCFSoftShadowMap` 软阴影 + `ACESFilmicToneMapping` + 高阈值柔和 Selective `UnrealBloomPass`。
  - **AI 手绘无缝 PBR 贴图 + Sobel 自动法线/粗糙度贴图**（`wood_oak`、`snow_ice`、`brass_clock`、`attic_metal`）+ 电影级 16:9 微缩景深画幕（兼作大厅章节插画缩略图）。
  - **真 3D 关节木偶主角（科迪 & 小梅）**：3/4 朝向镜头平滑转身、飘动 3 段围巾、会眨眼的亮瞳、任天堂式脚底投射阴影、全套 3D 章节专属武器（青钢钉枪 / 黄铜巨锤 / 磁铁 / 沙漏 / 紫水晶分身棱镜）。
  - **全 3D 叙事场景与 Boss 战**：工具棚巨型油漆桶与摇曳爱迪生吊灯、雪景球微缩木屋/极光带/霜松林、布谷鸟钟 3D 挤出咬合黄铜齿轮、终章**全 3D 实时弯折软管暴走吸尘器 Boss**。
- **Cloudflare Workers + Durable Objects 全球联机 (`worker/index.ts`)**：
  - 按 4 位房间码路由到全球唯一 SQLite `GameRoom` Durable Object，内置 60Hz 权威物理内核与 20Hz 快照同步，Workers Static Assets 同域托管前端与资源，自带 HTTPS + WSS。

## Cloudflare 一键部署

```bash
npm install
npx wrangler login        # 只需首次登录你的免费 Cloudflare 账号
npm run cf:deploy         # 自动构建前端 + 部署 Worker/DO/Assets
```

部署完成后会返回一个 `https://two-hearts-coop.<你的子域>.workers.dev` 链接，两台手机即使异地用 4G/5G 打开就能秒开房间联机！

### 本地模拟 Cloudflare 运行
```bash
npm run cf:dev            # http://localhost:8787
```

### 本地局域网模式（Node.js）
```bash
npm run build
npm start                 # http://localhost:3000 + 终端显示手机局域网网址
```

## 验证命令
```bash
npm run build             # Vite 构建 + 客户端/Worker 双 tsconfig 严格类型检查
npm test                  # Vitest 确定性模拟与全章节机关单测（12/12）
npm run cf:dry-run        # Cloudflare Workers + DO 打包校验
npm run test:e2e          # 基于 wrangler dev 的双 Chrome WebGL 联机 E2E + 3D 截屏
```
