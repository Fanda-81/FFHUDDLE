# 网页动作验收与需要补全的动作集

**30个当前动作名均已逐项检查，不能宣布全部通过。**
载入59个模型片段实例，连续60Hz检查10167个姿态，另检查4组奔跑分层。

13项基础姿态可用，13项需修正，4项共享动作要求不通过。
基础可用只指本轮播放/关键姿态，不代表全部速度/对抗/转场和真机FPS验收。
直接复用游戏ActorView、真实GLB/蒙皮/分层/接地；每动作独立实例，连续推进到关键帧，排除上一动作残留。
橙球只标记实际grip锚点，不是完整来球轨迹。未导入Web的原动作明确列缺失，不冒称已播放验收。

## 全部30项结果

| 动作 | 结论 | 发现与处理 | 证据 |
|---|---|---|---|
| back_turn | 基础可用 | 后撤转追可用；身体拥有yaw。 | [画面](back_turn.png) |
| backpedal | 需修正/重验 | 持续脚底离地约0.17–0.20m，需修接地/根位移。 | [画面](backpedal.png) |
| catch | 需修正/重验 | 0.133s触球时手锚点约1.85–1.89m，与胸口球路1.22m不匹配；奔跑分层伸手幅度需修。 | [画面](catch.png) |
| cb_stance | 需修正/重验 | 脚底约0.075–0.087m，高于普通约0.048m基准，需统一接地。 | [画面](cb_stance.png) |
| celebrate | 基础可用 | 17.53秒庆祝可播放，不是泡沫池入池动作。 | [画面](celebrate.png) |
| cut_left | 基础可用 | 变向可用；事件仍为估算。 | [画面](cut_left.png) |
| cut_right | 基础可用 | 变向可用；事件仍为估算。 | [画面](cut_right.png) |
| dive | 需修正/重验 | 全身悬空约0.29–0.49m；源0.633s触旗，规则0.38s；收尾坐/仰姿不能硬接俯撑起身。 | [画面](dive.png) |
| duck | 基础可用 | 屈膝/步伐可见，保留作者举球意图。 | [画面](duck.png) |
| flag | 需修正/重验 | 全身播放悬空约0.35–0.40m；规则0.30s触旗，源1.00s/1.95x约0.513s；奔跑层伸手不足。 | [画面](flag.png) |
| hop_right | 基础可用 | 右跳步可用。 | [画面](hop_right.png) |
| idle | 基础可用 | 站姿可播放；不是QB持球观察。 | [画面](idle.png) |
| jog | 基础可用 | 慢跑姿态可用；步频还需实际位移核对。 | [画面](jog.png) |
| juke | 基础可用 | 跳步可用，非360旋转。 | [画面](juke.png) |
| jump_catch | 需修正/重验 | 高举手存在，但双脚最低点近乎固定约0.048–0.053m；需恢复真实起跳/腾空/落地轨迹。 | [画面](jump_catch.png) |
| lob_pass | 需修正/重验 | 高抛可播放；估算0.752s源事件与规则0.44s/1.9x未统一；核对踏步位移。 | [画面](lob_pass.png) |
| low_catch | 需修正/重验 | 估算触球0.587s手锚点约1.26–1.30m，与低球0.62m不匹配；全身播放约0.25m悬空；奔跑层未包含完整下蹲。 | [画面](low_catch.png) |
| one_hand | 需修正/重验 | 全身版高举存在，奔跑层举手明显不足；事件是55%估算，且当前选择可能用于胸球。 | [画面](one_hand.png) |
| pass | 需修正/重验 | 源1.033s出手与规则0.72s/固定1.9x不一致；动画约0.614s结束而规则尚未放球。 | [画面](pass.png) |
| quick_pass | 需修正/重验 | 侧抛可播放；估算0.825s源事件与规则0.4s/1.9x未统一。 | [画面](quick_pass.png) |
| recover | 需修正/重验 | 单段能起身，但起始为俯撑/跪撑，不能覆盖dive末尾坐/仰姿或所有方向摔倒。 | [画面](recover.png) |
| reveal_1 | 不满足共享库 | 同名不同来源/时长：男7.467s、女4.433s。 | [画面](reveal_1.png) |
| reveal_2 | 不满足共享库 | 同名不同来源/时长：男8.867s、女4.467s。 | [画面](reveal_2.png) |
| reveal_3 | 不满足共享库 | 同名不同来源/时长：男5.833s、女6.333s。 | [画面](reveal_3.png) |
| run | 基础可用 | 跑步姿态可用；不能代替持球跑。 | [画面](run.png) |
| snap | 需修正/重验 | 脚底约0.145–0.185m；还需与QB接开球/出手事件配对。 | [画面](snap.png) |
| spin_left | 基础可用 | 转髋可用，非360旋转。 | [画面](spin_left.png) |
| spin_right | 基础可用 | 转髋可用，非360旋转。 | [画面](spin_right.png) |
| wr_stance | 基础可用 | 姿态可用；另一侧原动作未导入。 | [画面](wr_stance.png) |
| reveal_4 | 不满足共享库 | 仅女模型5.0s，男模型缺失；不在统一manifest。 | [画面](reveal_4.png) |

## 优先修机制，不要重复补拍

1. 胸/低接触球手位与球路高度不符。先核对作者事件、源姿态和重定向，不能直接把已标触球帧改成55%掩盖问题。
2. 跑步上半身层确实激活，但单手高举变成肩/胸前手位。先修掩码/权重，不要误报成缺素材。
3. pass/quick_pass/lob_pass和flag/dive的源事件、播放速率与规则触发不是同一时钟。
4. 多动作持续悬空，跳接脚底高度几乎固定。核对导出是否去掉了Y根运动、运行时是否恢复；不穿地不等于正确接地/起跳。
5. dive末尾坐/仰姿不能硬切recover俯撑起始，需要作者落地姿态桥接和对应起身。
6. reveal_1/2/3同名不同动作，reveal_4缺男模型。必须同一来源表向两模型适配。

### 奔跑分层证据

| 动作层 | 实际底层/上层 | 证据 |
|---|---|---|
| catch | male: run + catch__upper, female: run + catch__upper | [画面](catch_moving.png) |
| low_catch | male: run + low_catch__upper, female: run + low_catch__upper | [画面](low_catch_moving.png) |
| one_hand | male: run + one_hand__upper, female: run + one_hand__upper | [画面](one_hand_moving.png) |
| flag | male: run + flag__upper, female: run + flag__upper | [画面](flag_moving.png) |

## 已有原动作但尚未接入共享Web库：33项

这部分不需要重做：17项专项源＋16项其他活动Lab源。reveal_f1..4实际已在女GLB，问题是共享表不统一，不计入缺文件。

| 动作/来源ID | 原资源 |
|---|---|
| 接球控制脚步倒地（1帧接球） (FB_08d1874c40) | res://assets/models/anims/football_set/FB_08d1874c40.scn |
| 接低球2 (FB_1fc97f6a3c) | res://assets/models/anims/football_set/FB_1fc97f6a3c.scn |
| 后撤步转身追击2 (FB_30dd9eb407) | res://assets/models/anims/football_set/FB_30dd9eb407.scn |
| 向右传中球（25帧出手） (FB_523efcb621) | res://assets/models/anims/football_set/FB_523efcb621.scn |
| 外接手开球前姿势 QB在左 (FB_65b60a9a88) | res://assets/models/anims/football_set/FB_65b60a9a88.scn |
| QB呼叫motion (FB_780c48fb34) | res://assets/models/anims/football_set/FB_780c48fb34.scn |
| 接高球（39帧接球） (FB_858c245eec) | res://assets/models/anims/football_set/FB_858c245eec.scn |
| 鸭子步2 (FB_8b9b03dfa0) | res://assets/models/anims/football_set/FB_8b9b03dfa0.scn |
| 向左90度变向接球（最后一帧接球） (FB_8d395916ea) | res://assets/models/anims/football_set/FB_8d395916ea.scn |
| 边线接球控制 (FB_8ec8bae549) | res://assets/models/anims/football_set/FB_8ec8bae549.scn |
| QB3步后撤2 (FB_924e0b904c) | res://assets/models/anims/football_set/FB_924e0b904c.scn |
| 向右90度变向接球（最后一帧接球） (FB_9915edcb18) | res://assets/models/anims/football_set/FB_9915edcb18.scn |
| 空位接高球（21帧接球） (FB_a0f568e6b4) | res://assets/models/anims/football_set/FB_a0f568e6b4.scn |
| 传高球2 (FB_ccd85c47bb) | res://assets/models/anims/football_set/FB_ccd85c47bb.scn |
| QB拍手开球（25帧接球） (FB_d50c33de3e) | res://assets/models/anims/football_set/FB_d50c33de3e.scn |
| 开球前QB指出冲传 (FB_e30bf01403) | res://assets/models/anims/football_set/FB_e30bf01403.scn |
| 向左传中球（16帧出手） (FB_f5620f4b24) | res://assets/models/anims/football_set/FB_f5620f4b24.scn |
| BlueHuddle2 (BlueHuddle2) | res://assets/models/anims/BlueHuddle2.glb |
| BlueHuddle3 (BlueHuddle3) | res://assets/models/anims/BlueHuddle3.glb |
| BlueRB (BlueRB) | res://assets/models/anims/BlueRB.glb |
| BlueRB2 (BlueRB2) | res://assets/models/anims/BlueRB2.glb |
| BlueCarry (BlueCarry) | res://assets/models/anims/BlueCarry.glb |
| BlueBlitz (BlueBlitz) | res://assets/models/anims/BlueBlitz.glb |
| BlueFake (BlueFake) | res://assets/models/anims/BlueFake.glb |
| BlueJumpMiss (BlueJumpMiss) | res://assets/models/anims/BlueJumpMiss.glb |
| FlatDiveLeft (FlatDiveLeft) | res://assets/models/anims/FlatDiveLeft.scn |
| FlatDiveRight (FlatDiveRight) | res://assets/models/anims/FlatDiveRight.scn |
| Celebration02 (Celebration02) | res://assets/models/anims/Celebration02.scn |
| Celebration03 (Celebration03) | res://assets/models/anims/Celebration03.scn |
| Celebration04 (Celebration04) | res://assets/models/anims/Celebration04.scn |
| Celebration05 (Celebration05) | res://assets/models/anims/Celebration05.scn |
| Celebration06 (Celebration06) | res://assets/models/anims/Celebration06.scn |
| sitting_idle (sitting_idle) | res://assets/models/anims/SittingIdle.fbx |

优先：边线、左右变向接球、接球倒地、左右FlatDive、高低接变体、BlueCarry持球跑、QB接开球。
来源Take/事件/指纹详见[来源清单](../../src/logic/motion_source_audit.json)。

## 需要提供或补拍的新动作集（男女共用）

先P0、再P1/P2。源骨架/Take、接触/离地/落地/结束帧需随素材提供。

| 优先级 | 动作集 | 建议片段 | 要求 |
|---|---|---|---|
| P0 | 四向摔倒与落地反应 | fall_front / fall_back / fall_left / fall_right | 用户后续新素材；原左右飞身和接球倒地已有，不要重复制作。 |
| P0 | 按落地姿态起身 | recover_prone / recover_supine / recover_left / recover_right / recover_crawl_kneel | 俯卧撑起、仰卧翻侧、左右侧卧、短爬行/单膝；真实落点起身，完整播完才解锁。 |
| P0 | 接稳球后收球跑出 | catch_secure_tuck / catch_to_carry_run | 普通/低/高接后的收球夹持；不能让球瞬移到固定世界点。 |
| P0 | 交递配对 | handoff_give / handoff_receive | 双方匹配交球帧和手位；现有RB逻辑不等于有动作。 |
| P0 | 泡沫池庆祝 | foam_jump_windup / foam_jump_air / foam_enter_react | 可提供连续片段，标离地/入池帧；世界位移只驱动一次。 |
| P1 | 抄截收球转身回攻 | intercept_secure_turn | 不同于普通接球，有控球时刻和转身出口。 |
| P1 | 被拔旗者反应 | deflag_decelerate | 持球人减速反应，不是拔旗攻击，也不应每次强制摔倒。 |
| P1 | 爆发启动与直线急停 | start_no_ball / start_carry / brake_stop | 首步蹬地和压髋制动，步频与实际位移一致。 |
| P1 | 45度切入与蹬地出口 | cut_45_left / cut_45_right / plant_accelerate | 已有90度动作先接入，补中间角度与再加速。 |
| P1 | QB持球观察与侧移 | qb_hold_scan / qb_shuffle_left / qb_shuffle_right | 已有后撤/拍手/指挥先接入，不能代替持球观察。 |
| P2 | 漏接与其他持球动作 | catch_drop_react / qb_slide / extend_ball / place_ball | 按玩法开放；已有BlueJumpMiss先接入。 |
| P2 | 完整360过人 | spin_360 | 若开放完整圆周手势再提供；当前spin是转髋。 |

原左右飞身、接球倒地、通用Recover及高低接变体先接入，不重复索取；新素材先综合Motion Lab观察确认再入比赛。

## 复核与证据

- [本地验收页](http://127.0.0.1:5182/tools/motion_acceptance.html)（本地服务器运行时可用）。
- [运行数据](runtime_report.json)：30动作、4组分层、实际手位/鞋底/时长和有限值。
- [逐项结论与动作集JSON](review.json)。本目录34张PNG保存全部动作及分层画面。
- 启动命令：npx vite --host 127.0.0.1 --port 5182 --strictPort --config tools/motion_acceptance.config.mjs
- 工具页不改生产入口/渲染/UI；证据只写固定目录。不是线上发布、真机FPS、对抗碰撞或逐帧人工审片的通过证明。
