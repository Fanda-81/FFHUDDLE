# FF-HUDDLE 外部美术 / 动画 / 音效补充清单（`MISSING_ASSETS.md`）

本文档列出当前 `three-demo`（`v0.2-wave-complete`）中**已完成数据结构、代码映射与占位回退**、等待美术/音频/动捕源文件就位的外部资产清单。
只需按下列**精确路径与命名规范**放入文件即可直接生效（动画类需重新运行 `npm run assets:prepare`）。

---

## 1. 9 张脸部贴图（`FACE_PRESETS`）

- **说明**：`0` 号槽位保留模型原版烘焙参考脸；`1..8` 号槽位当前使用温和肤色倾向占位。
- **放置目录**：`public/assets/faces/`
- **格式要求**：PNG（推荐 `1024×1024`，sRGB，与 `WD_Head` 原面部 UV 对齐）
- **精确路径**：
  - `public/assets/faces/face_01.png`（脸型 01 · 阳光）
  - `public/assets/faces/face_02.png`（脸型 02 · 冷峻）
  - `public/assets/faces/face_03.png`（脸型 03 · 街头）
  - `public/assets/faces/face_04.png`（脸型 04 · 小麦）
  - `public/assets/faces/face_05.png`（脸型 05 · 焦糖）
  - `public/assets/faces/face_06.png`（脸型 06 · 锐利）
  - `public/assets/faces/face_07.png`（脸型 07 · 活力）
  - `public/assets/faces/face_08.png`（脸型 08 · 深邃）

---

## 2. 2 套新增球队球衣贴图（`OUTFIT_PRESETS`）

- **说明**：原版 `FLAMES`（`flames_front/back.png`）与 `LUG`（`lug_front/back.png`）已就位并保持原图不动；新增 2 套球队队服 `team_kit_a` / `team_kit_b` 当前使用程序化球衣占位，放入 PNG 后将自动叠加 0–99 动态号码。
- **放置目录**：`public/assets/uniforms/`
- **格式要求**：PNG（`512×512` 或 `1024×1024`，sRGB，不含固定印号）
- **精确路径**：
  - `public/assets/uniforms/team_a_front.png`（新队服 A · 极地战鹰 · 正面）
  - `public/assets/uniforms/team_a_back.png`（新队服 A · 极地战鹰 · 背面）
  - `public/assets/uniforms/team_b_front.png`（新队服 B · 烈焰金狮 · 正面）
  - `public/assets/uniforms/team_b_back.png`（新队服 B · 烈焰金狮 · 背面）

---

## 3. 6 款手套 & 6 款球鞋贴图（`GLOVE_STYLES` / `SHOE_STYLES`）

- **说明**：当前均以高区分度配色占位（原版手套/原版球鞋与不戴手套选项已就位）。
- **手套放置目录**：`public/assets/gloves/`（PNG，推荐 `512×512`）
  - `public/assets/gloves/glove_01.png`（手套 01 · 圣诞烈焰）
  - `public/assets/gloves/glove_02.png`（手套 02 · 极光冰蓝）
  - `public/assets/gloves/glove_03.png`（手套 03 · 暗黑碳纤）
  - `public/assets/gloves/glove_04.png`（手套 04 · 纯白战术）
  - `public/assets/gloves/glove_05.png`（手套 05 · 霓虹青绿）
  - `public/assets/gloves/glove_06.png`（手套 06 · 紫金星耀）
- **球鞋放置目录**：`public/assets/shoes/`（PNG，推荐 `512×512`）
  - `public/assets/shoes/shoe_01.png`（球鞋 01 · 烈焰红白）
  - `public/assets/shoes/shoe_02.png`（球鞋 02 · 极光冰蓝）
  - `public/assets/shoes/shoe_03.png`（球鞋 03 · 暗黑金钉）
  - `public/assets/shoes/shoe_04.png`（球鞋 04 · 荧光霓虹）
  - `public/assets/shoes/shoe_05.png`（球鞋 05 · 樱花粉白）
  - `public/assets/shoes/shoe_06.png`（球鞋 06 · 冠军白金）

---

## 4. 防撞头套高精度模型（可选替换）

- **说明**：当前 `src/render/wardrobe.ts`（`buildSoftHeadgear`）已内置 4 色程序化 3D 防撞头套并挂载于 `Head` 骨骼（佩戴时自动隐藏发型防穿模）。
- **如需替换美术精模**：提供挂接原点的独立 GLB（单位米，+Z 朝前，+Y 朝上）放入：
  - `public/assets/accessories/soft_headgear.glb`

---

## 5. 新增角色动画片段（需合入男女运行时 GLB）

- **说明**：状态机接口 `MatchSimulation.triggerFall(playerIndex, 'left' | 'right')` 与 `triggerFancyMove(playerIndex)` 已就位，当前分别由 `dive + recover` 与 `spin_left / jump_catch` 占位。
- **合入目标**：男/女运行时角色骨骼动画包（`public/assets/player-runtime.glb`、`public/assets/player-female-runtime.glb`），合入后执行 `npm run assets:prepare` 重建 `motion.json` 与离线索引。
- **约定片段名**：
  - `fall_left`（左侧摔倒倒地，衔接现有 `recover` 起身）
  - `fall_right`（右侧摔倒倒地，衔接现有 `recover` 起身）
  - `fancy_3star`（三星球员专属花式过人动作）

---

## 6. 分性别赛场音效（`GENDERED_SFX_CATALOG`）

- **说明**：已通过 Codex `AudioRouter` 与 `src/ui/sfx_backend.ts` 完整挂载，缺失文件时自动回退至区分男/女音色的 Web Audio 程序化占位音效。
- **放置目录**：`public/assets/audio/sfx/`
- **格式要求**：MP3（44.1kHz，单声道/立体声，短促无首尾静音，建议 128kbps）
- **精确路径**（共 8 个文件，男/女成对配置，不可缺失单侧）：
  - `public/assets/audio/sfx/male_sprint.mp3`
  - `public/assets/audio/sfx/female_sprint.mp3`
  - `public/assets/audio/sfx/male_flag.mp3`
  - `public/assets/audio/sfx/female_flag.mp3`
  - `public/assets/audio/sfx/male_touchdown.mp3`
  - `public/assets/audio/sfx/female_touchdown.mp3`
  - `public/assets/audio/sfx/male_fall.mp3`
  - `public/assets/audio/sfx/female_fall.mp3`

---

## 7. 五城球场专属外景美术（可选后续迭代）

- **说明**：当前世界地图 5 城（北京、上海、深圳、杭州、墨尔本）+ 圣诞特别场已具备独立天空雾效色调与更衣室低模景深模糊背景（`src/render/locker_backdrop.ts`）。后续如需 5 城独立主赛场建筑包，建议按 `public/assets/stadiums/{beijing,shanghai,shenzhen,hangzhou,melbourne}.glb` 组织。
