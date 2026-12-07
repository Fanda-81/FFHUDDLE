---
name: gamified-pbr-renderer
description: Gamified PBR rendering pipeline, IBL lighting, turf roughness/snowBlend, and zero-postprocess 3-mode optional outlines for FF-HUDDLE 3D stadiums.
---

# Gamified PBR Renderer & Optional Outline Skill

本规范定义 FF-HUDDLE 写实游戏化（Gamified PBR）球场渲染红线。目标是实现现代体育游戏（如 *Madden* / *FIFA* 街球模式）般的真实材质层次与干净饱和色彩，同时确保球员与腰旗在球场上清晰跳脱，并保持手机网页端高帧率。

## 1. 渲染器与环境光照红线

1. **色调映射与色彩空间**：
   - 强制开启 `renderer.toneMapping = THREE.ACESFilmicToneMapping`，`renderer.toneMappingExposure` 严格保持在 **`1.05 ~ 1.15`** 区间。
   - 强制开启 `renderer.outputColorSpace = THREE.SRGBColorSpace`。
2. **轻量 IBL 环境反射（`PMREMGenerator`）**：
   - 使用 `THREE.PMREMGenerator` + `RoomEnvironment`（或轻量程序化天空球微场景）一次性烘焙低耗环境贴图并赋给 `scene.environment`，严禁每帧重算，销毁时释放 `PMREMGenerator` 与 `RenderTarget`。
3. **三点体育场光照结构**：
   - 主方向光（`DirectionalLight`）+ 半球光（`HemisphereLight`）+ 极轻环境补光（`AmbientLight`），确保暗部不发黑、整体不发灰。
   - 严禁使用纯扁平卡通赛璐璐色阶替代写实 PBR 材质；所有场地与场景物件统一使用 `THREE.MeshStandardMaterial`。

## 2. 写实草皮着色与边缘积雪混合

1. **防刺眼反光红线**：草皮材质 `roughness` 必须 **`>= 0.78`**（推荐 `0.82 ~ 0.90`），`metalness = 0.0`。
2. **程序化割草条纹与 `snowBlend`**：
   - 草皮需支持盛夏翠绿、冬末微黄、深绿冷杉三类基调，保留清晰的白色码线与正反双面 180° 翻转贴图。
   - 支持可配置参数 `snowBlend`（`0..1`）：当 `snowBlend > 0`（如俄勒冈森林雪季）时，在球场四周边缘与边线外侧叠加柔和霜冻/积雪渐变混合，同时保持场内码线清晰可读。

## 3. 统一可选描边工具：`applyOptionalOutline(mesh, mode)`

封装在 `src/render/gamified_pbr.ts`，支持 3 档零后处理损耗切换：

| 模式 `OutlineMode` | 视觉效果 | 性能与适用红线 |
| --- | --- | --- |
| `'off'` | 纯写实 PBR，无描边 | 0 额外 Draw Call；**`mobile-low` 档位必须自动强制为此项** |
| `'subtle-ink'` | 仅对中景英雄物件挂载极薄反面法线外扩层（`scale 1.015 ~ 1.03`，深炭灰/深蓝半透明 `BackSide`） | **严禁用于树叶、草坪、水面或粒子**；仅限建筑、拱门、雕像、木屋、舞台等中景英雄件 |
| `'rim-glow'` | 通过 `onBeforeCompile` 向材质注入轻微菲涅尔边缘光（Fresnel rim glow） | **不增加任何 Draw Call**，切换球场时复用缓存着色器 key |

## 4. 移动端显存与批处理红线

- 重复超过 3 次的场景物件（冷杉林、市集木屋、快闪帐篷、野餐桌、灯柱等）必须使用 `THREE.InstancedMesh` 批处理。
- 切换球场时必须递归释放旧球场的所有 `geometry`、`material`、`texture` 与描边子网格，杜绝 WebGL 显存泄漏。
