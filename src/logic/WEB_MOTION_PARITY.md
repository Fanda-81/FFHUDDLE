# 网页动作与 Godot Motion Lab 对照／接球接入

## 最新约定：男女共用一套动作

本版仅维护一份语义动作库、同一来源ID/Take、事件帧、根运动策略和选择权重。
接球策略不接收gender，不因角色性别选择另一段动作或另一套时序。
男女模型允许按各自骨架/身材做适配和分别检查；这不等于各制作一套动作。
不能用“两份不同源的动作只取相同名称”冒充共用。

已发现原export_three_prototype.gd的reveal仍按male/female切换reveal_m*/reveal_f*，
应由Gemini把开卡动作映射也统一成同一来源表。保留源名字作为来源证据，
不要覆盖原文件；从统一表选片段后分别适配到两模型。
本次没有修改模型、渲染、Shader或UI文件，也没有重导资产包。

## 原始对照范围与证据

已阅读 docs/ANIMATION_IMPORT_WORKFLOW.md、
scripts/football_motion_set.gd、football_motion_data.gd、
anim_library.gd、motion_review_catalog.gd、player_actor.gd、
player_animation_fall.gd、pass_tuning.gd和原导出脚本。
motion_source_audit.json保存登记文件与当前Web manifest的SHA256、来源Take、
事件帧、根运动策略、资源是否存在及网页映射。

- 当前网页manifest共29个动作；这不等于原观察室已全部搬入网页。
- football_motion_data内39项活动专项动作：22项已有Web映射，17项待共享动作导出。
- 另列27项观察室其他源：Blue保留动作、FlatDive左右飞身、庆祝、
  开卡和坐姿；它们不属于上述39项分母，不能把两组计数混写。
- 旧Natural实验和retired目录不扫描、不重新接入。
- eventFrame=0的来源仍标estimated，不能把55%估算宣称已视觉确认。
- 本轮在本地横屏网页检查了实际球场/球员及自动比赛入口；
  尚未完成所有动作的正侧面、手球接触、脚底和男女近景逐帧视觉验收。
  数值检查与GLB可加载不能代替上述视觉检查。

## 已直接接入的核心修正

src/logic/receiving.ts提供纯数值接口，src/core/match.ts已经调用：

1. 传球落点高度沿用Godot：胸口1.22、低球0.62、高球2.34。
   rollCatchHeight遵循原pass_tuning的概率，随机源由比赛注入，
   不再把所有吊高球都落在1.55或把平快球随机播放低接。
2. selectReception按真实高度、相对身体横向距离决定catch/low_catch/
   jump_catch/one_hand，不按星级随机把普通接球变跳接。
3. prepareReceptionClock和syncReception对齐已登记的触球时刻，
   接到球时准确seek到事件帧，再以1x播完后半段，不重启同一动作serial。
   visual.rate可选字段由核心推进使用；现有渲染读取visual.elapsed即可。
4. canReceiveBall按实际水平间距、高度带和场内范围判定；
   普通水平半径1.15、单手1.35、跳接1.25世界单位。
   不再给2米外、出界、正在飞扑/Recover/拔旗动作中的球员直接判接球成功。
   这是数值接球包络，不是已经完成手指/脚尖的蒙皮接触求解。
5. 可达的防守者按当前球高度选择接/跳接，仍使用原抄截/破坏概率。
6. 三星转髋动作不再叠一个无关jump_catch在身上；未声称新增专属动作已到位。
7. 完整Recover的控制锁与真实落点规则保留，未启用布娃娃。

身体局部+X投影不等于解剖学Right。边线待接入请求默认只报告sideline_catch；
只有宿主根据静止肩/髋读取anatomicalRightSign时，才区分left/right，
不能假设Left=-X或通过负缩放镜像。

## Gemini 共享动作补齐清单

优先使用Motion Lab已有源，不要求用户重复提供以下17项：
- P0接球：接球控制脚步倒地（FB_08d1874c40，接触1帧）；
  接低球2（FB_1fc97f6a3c，事件暂估）；
  接高球39帧版（FB_858c245eec）；
  向左/右90度变向接球（FB_8d395916ea/FB_9915edcb18，54/51帧）；
  边线接球控制（FB_8ec8bae549，事件暂估）；
  空位接高球21帧版（FB_a0f568e6b4）。
- 传球：向左/右中球（FB_f5620f4b24/FB_523efcb621，16/25帧）；
  传高球2（FB_ccd85c47bb）。
- 其他：后撤转身追击2、QB3步后撤2、WR另一侧姿势、
  QB呼叫motion、QB拍手开球、开球前指出冲传、鸭子步2。
详细来源/Take/指纹以motion_source_audit.json为准，不按最长Take重选。
另有FlatDiveLeft/Right及其他Blue动作见additionalLabSources，分批处理。

导出一套统一clip表和事件表，再向男女目标骨架适配。
若现有GLB打包方式仍复制轨道，也必须同来源、同Take、同语义与事件，
不能继续按性别随机选择两套表。
模型重定向/脚底/方向验收、动作注册和展示由Gemini负责；Codex不改其文件。

新clip的根运动要逐项处理：普通原地漂移只锁水平微漂，
实质踏步传球/边线/飞身保留真实轨迹，由身体一次性消费；
不能既保留GLB水平根位移又在数值层重复移动。
横向/纵向轨迹保留后，再接运行接球控制器；不要先把所有Hip锁死。

边线原片段约1.04m、传高球约0.74m的轨迹保留要求继续生效。
切入接球在动作末帧触球，不能套胸接5帧事件；source_frame从1起，
转换seconds=(frame-1)/30。中锋比赛片段70帧开始、80帧出手仍单独处理。

## 后续摔倒／起身素材接入

用户会提供更多素材，届时按同一共享库扩充，不另做男女动作分叉。
每段需记录来源与Take、姿态（俯卧/仰卧/左侧/右侧）、落地帧、
支撑帧和起身结束帧；先在综合Motion Lab对照后绑定比赛。

已有原游戏动画倒地机制是：
DiveLeft/Right第37帧、CatchFall第49帧的作者落地姿态，
混合0.22s→定格0.30s→完整Recover；局部四元数插值，保留静止缩放和真实落点。
Web当前dive对应防守飞扑下旗，不是上述左右倒地片段。
triggerFall现有占位仍需替换，不能把“flag dive+recover”说成新的左右摔倒已完成。
缺少对应起身时明确标记缺失，不能瞬移回原点或用另一朝向的起身掩盖。

建议未来补齐：俯卧撑起、仰卧翻侧、左右侧卧起身、短爬行起身、
接稳球→收球→跑出、拦截收球转身、给/接交递配对。
这些与“原Motion Lab中已有但尚未导出”分开列，避免重复制作。

## 验证与交付范围

npm run check
npm test
npx tsx --test src/logic/tests/*.test.mjs

新增receiving.test.mjs验证Godot高度概率、按几何选动作、触球事件、
真实MatchSimulation接球、过远/恢复锁、来源完整性、男女同一输入得到同一动作。
目前只完成可用29动作的逻辑修正与完整来源清单，未宣称17项缺失片段已实际进入Web包。
