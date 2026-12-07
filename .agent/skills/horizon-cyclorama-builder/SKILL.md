---
name: horizon-cyclorama-builder
description: Dual-layer 2.5D curved horizon cyclorama architecture with FogExp2 seamless blending and procedural fallback textures for FF-HUDDLE city stadiums.
---

# Horizon Cyclorama Builder Skill

本规范定义 FF-HUDDLE 城市球场远景（天际线、江岸、海岸、远山林海）的 2.5D 弧形全景背景板构建红线，严禁在远景硬建高面数 3D 模型。

## 1. 双层 2.5D 开放圆柱全景架构

所有远景统一使用 `src/render/cyclorama.ts` 的 `buildHorizonCyclorama(config)` 构建：

1. **外环全景板（Outer Sky & Skyline Ring）**：
   - 开放圆柱面（`CylinderGeometry(outerRadius, outerRadius, outerHeight, 48, 1, true)`），`side: THREE.BackSide`，承载远景摩天楼群 / 海平线 / 远山与天空渐变。
   - 推荐半径 `122m ~ 138m`，高度 `58m ~ 72m`，底座略低于地平面（`-6m`）避免视角穿帮。
2. **内环近景剪影板（Inner Mid-Far Silhouette Ring）**：
   - 开放圆柱面（`CylinderGeometry(innerRadius, innerRadius, innerHeight, 48, 1, true)`），`side: THREE.BackSide`，开启 `transparent: true`、`depthWrite: false`（或 `alphaTest: 0.08`），承载带透明通道的近地建筑、堤岸、树木剪影，营造真实视差纵深。
   - 推荐半径 `84m ~ 96m`，高度 `32m ~ 40m`。

## 2. 指数雾无缝融合红线

- 双层背景板材质**必须开启 `fog: true`**，配合场景 `THREE.FogExp2(fogColor, density)` 实现自然大气透视。
- 全景贴图底部 12%~18% 必须绘制平滑的**地平线雾色渐变过渡**，与外延地面/水面无缝融合，杜绝生硬的贴片接缝或黑边。

## 3. 程序化占位纹理与外部实景贴图无缝替换

- 当外部高分辨率写实全景图尚未就位时，使用高分辨率离屏 `Canvas`（`2048×512`）程序化绘制带有**城市标志剪影（如杭州“大莲花”奥体中心与钱江新城、悉尼海湾公寓与云层、俄勒冈雾气冷杉林海与郊区木屋）**及大气渐变的立即可验收纹理。
- 同步异步尝试加载 `public/assets/stadiums/{stadiumId}/cyclorama_{outer,inner}.png`（推荐 `4096×1024` sRGB PNG，内环带 Alpha 透明通道），一旦外部写实全景图放入目录即自动热替换，无需改动代码。
