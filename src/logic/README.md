# 第一波逻辑模块接入说明

本分支只新增 src/logic、测试及根目录 PWA 文件。没有改 main.ts、match.ts、渲染或 UI。
因此新规则尚未自动接入现有比赛，以下步骤由 Gemini 在自己的集成分支完成。
双方各10名独立球员（5进攻+5防守），场上总计10人。所有数字使用现有世界单位，
X/Z 为地面、Y 向上，yaw=0 朝 +Z；当前每码映射0.85世界单位，不能再换算一次。

## 接口与时序

通过 src/logic/index.ts 导入纯数值模块。所有状态由主循环持有，每档重置。
随机只接受注入 rand，必须使用比赛同一可重放 PRNG，禁止另调 Math.random。

- roster.ts：createDefaultRosters / validateRosters / LineupController。
  使用持久 id 保存球员状态和外观，不能再把数组索引当全队球员身份。
  controller.lineup(team) 输出该队当前5人，switchPossession(next) 同时切换两队。
  Turnover 使用显式新控球队；达阵先完成加分档，再按比赛规则切换进攻。
  仅切换阵容不改变球队归属、球衣或半场方向，也不处理得分。
  同队各单位位置名独立，进攻和防守不共享球员对象。

- flag_rules.ts：createFlagState / flagContact / pullFlag。
  每名进攻球员创建独立状态；一次拔旗动作只在其接触事件帧调用一次 pullFlag，
  不要在动作持续期间每帧重复拔另一面。成功时保留返回 state。
  anchors 是解剖学左右旗锚点的世界坐标，不能用屏幕左右或猜测骨骼 X 号。
  defender.position/carrier.position 是腰部世界坐标（不是混用脚底和腰部坐标）。
  flagContact 使用严格距离、竖向差、朝向锥；无未来预测，远处高速目标不会被拉入范围。
  参数 reach/maxBodyDistance/maxVertical/halfAngle/dimension 可配置，默认3D判定。
  2D模式仍检查竖向差。返回 flag_pulled.side 只隐藏该侧，
  dropPosition 是锚点脱落瞬间的世界坐标，由表现层接重力落地，不是立即放在地面。
  第一面拔掉不死球，第二面产生 dead_ball；本游戏双旗规则不等同标准IFAF规则。
  宿主在每档开始调用 createFlagState 恢复两侧，不要每次传球重新补旗。

- qb_rules.ts：createQbState / recordExchange / recordDefenderTouch /
  constrainQbRun / observeBallCrossing / canForwardPass / planPass。
  QB 是本档接到开球的首位持球人，不应仅依赖位置标签。
  recordExchange 只用于权威系统确认的合法 handoff/pitch 完成并由另一人独占球权；
  Pitch 刚出手、假交递或非法转移都不算。QB再拿回球时仍保留该档的交递记录。
  无交递时 constrainQbRun 把持球QB限制在LOS后，支持两个方向和leadingExtent身体前缘。
  集成时在 movement/根运动候选位置之后、触地得分判定之前施加约束，
  写回修正 position 并清除向前速度/动作位移累积，避免下一帧动画再次穿线；
  不限制无球QB或非QB跑锋。
  此模块仅负责QB奔跑资格，不代替无跑区/非法交递/计时等完整判罚引擎。
  observeBallCrossing 在每次球权更新/移动后记录本档球是否越线，
  前传锁跨越线后不可退回解除；与奔跑交递锁分开。
  planPass 输入已算好的提前量目标，输出0.22s默认前摇、带散射目标及散射半径；
  默认参数依据距离和跑动比例产生有界圆盘散射。只在提交传球时采样一次，
  再用该目标计算最终弹道/边界规则，不要每帧重抽或再叠加旧版前摇。
  pendingPass释放时仍需重新校验球权、前传资格；动画通过改变播放倍率对齐出手事件，
  不可让球先飞但角色仍在长时间持球。

- skill_cooldowns.ts：每个球员一个 SkillCooldowns，activate(group,seconds) 返回是否成功。
  同组花式动作共用冷却，每tick调用step(dt)，status返回remaining/ready/progress（0到1完成度）。
  动作本身的不可打断窗口仍由原动作状态机负责；不要同时叠加两套冷却。
  死球或换档是否reset由比赛规则明确决定，不随UI重建重置。

- uniform_colors.ts：chooseAiUniform({primary,secondary}) 接收#RRGGBB，
  返回primary/secondary/distance/contrast/meetsThresholds。算法确定性，无材质依赖。
  色距为线性sRGB欧氏距离，contrast为亮度比；非医学/无障碍认证指标。
  AI主色同时避开玩家主辅色，AI辅色保证与自身主色对比，不保证与玩家所有细节色互异。
  任意输入或极端阈值可能无可行方案，此时返回最佳候选且meetsThresholds=false。

## 主循环调用示例

下面是集成顺序示例，使用宿主已有的位置与球权，禁止在渲染帧另推进规则：

~~~ts
import {
  LineupController, createDefaultRosters, createFlagState, pullFlag,
  createQbState, recordExchange, constrainQbRun, planPass, SkillCooldowns,
} from './logic';

const lineups = new LineupController(createDefaultRosters(), 'home');
const activeHome = lineups.lineup('home'); // 首发5人，以id关联持久PlayerState
let flags = createFlagState(activeHome[0].id);
let qb = createQbState(activeHome[0].id);
const cooldown = new SkillCooldowns();

// 每个固定tick:
cooldown.step(1 / 60);
const move = constrainQbRun(qb, {
  playerId: activeHome[0].id, hasBall: true,
  position: {x: 0, z: 16}, leadingExtent: 0.2,
}, 17, -1);
// 宿主写回move.position；若move.blocked，移除向前速度。

// 一次已确认的合法交递完成事件:
qb = recordExchange(qb, {
  fromId: activeHome[0].id, toId: activeHome[1].id,
  kind: 'handoff', legal: true,
});

// 拔旗动作的接触事件帧（由宿主填入腰部和旗锚点世界坐标）:
const defender = {id:'away-D-LB',team:'away',position:{x:0,y:1,z:0},yaw:0};
const carrier = {id:flags.playerId,team:'home',position:{x:0,y:1,z:0.7},yaw:0,
  anchors:{left:{x:-0.2,y:1,z:0.7},right:{x:0.2,y:1,z:0.7}}};
const result = pullFlag(flags, {defender, carrier});
flags = result.state;
for (const event of result.events) {
  // flag_pulled -> 隐藏对应边并创建下落实体；dead_ball -> 权威结束本档
}

// 提交传球时使用宿主注入的PRNG:
const rand = () => 0.5; // 示例固定输入；真实比赛改为同一seed的PRNG
const pass = planPass({x:0,z:17},{x:4,z:5},0.5,rand);
// 使用pass.releaseSeconds和pass.target，而不是继续使用旧前摇。
// Turnover或加分档结束:
lineups.switchPossession('away');
~~~

## PWA 构建与浏览器接入

根目录文件：manifest.json、sw.js、pwa.config.mjs、pwa-client.ts、
pwa-icon-180.png / pwa-icon-192.png / pwa-icon-512.png。
图标为正确尺寸的F字占位PNG，正式美术由Gemini替换。

使用现有资产准备流程后，选择独立PWA构建：
~~~sh
npm run assets:prepare
npx vite build --config pwa.config.mjs
~~~
适配器复用现有vite.config.ts，在dist注入manifest/iOS元信息并输出SW和图标；
现有npm run build不自动启用PWA，避免并行修改共享package.json/index.html。
测试已直接构建现有已准备资产；未重新转换原模型。
部署子目录时使用Vite的--base=/FFHUDDLE/，manifest与worker采用相对scope。

Gemini在应用启动/销毁位置添加：
~~~ts
import {installAutoFullscreen, registerGameServiceWorker} from '../pwa-client';
// 上述路径按调用文件所在层级调整；从src/main.ts应为../pwa-client
const disposeFullscreen = installAutoFullscreen(document.documentElement, result => {
  // unsupported可提示添加到桌面；denied可保留浏览器模式。
});
void registerGameServiceWorker(new URL(import.meta.env.BASE_URL, location.origin).href, navigator)
  .catch(error => console.warn('PWA registration failed', error));
// 应用销毁时调用disposeFullscreen()
~~~
只在生产HTTPS/localhost注册SW；不要在Vite开发服务注册源文件模板sw.js。
如已注册过开发SW，先在开发工具中注销并清除缓存。

requestGameFullscreen(target)输出entered/standalone/unsupported/denied。
installAutoFullscreen在首次实际pointerdown/keydown时同步发起请求；
Android等支持标准Fullscreen API时使用标准方法，旧WebKit做能力检测。
iOS普通网页不保证提供任意元素全屏，不能绕过用户激活限制，也不以视频全屏冒充游戏全屏。
Safari点击分享→添加到主屏幕；有“作为Web App打开”选项时保持开启，
从桌面图标启动使用standalone。系统仍可能保留状态栏、安全区、方向锁定或回收缓存。
manifest orientation是偏好，不保证强制横屏。尚未做iOS/Android真机安装验收。

缓存策略：
- 构建将hash版本的JS/CSS、index、manifest、主图标写入预缓存清单；
- 导航network-first，失败回退已缓存index；首次完全离线且未安装缓存返回503提示；
- 大型GLB、音频、图片资源不批量缓存；无法保证完整3D离线可玩；
- 小图标runtime cache最多8条，同源同scope，跳过非GET/跨域/查询变体；
- 更新默认等待旧页面关闭。若需要即时更新，由Gemini在安全的非比赛阶段，
  显式向registration.waiting.postMessage({type:'ACTIVATE_UPDATE'})，再处理controllerchange刷新；
- activate只清除该应用scope前缀的旧缓存，不影响同域其他应用；
- sw.js部署应使用Cache-Control: no-cache，并通过HTTPS提供正确JS MIME。

## 验证命令与来源

npm run check
npm test
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --strict --skipLibCheck pwa-client.ts
node --check pwa.config.mjs
node --check sw.js
npx vite build --config pwa.config.mjs

规则参考：IFAF 2023规则中QB须另一球员独占球后回传，或飞行中被防守方触球等例外。
本模块将合法性确认交给宿主；不是完整IFAF判罚实现。
https://footballcanada.com/wp-content/uploads/2026/02/2023-IFAF-Flag-Rulebook-English-.pdf
浏览器用户激活限制：
https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen
SW安全上下文及生命周期：
https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers
iPhone添加桌面：
https://support.apple.com/en-az/guide/iphone/iphea86e5236/26/ios/26

自动化覆盖核心规则、接口边界、浏览器不支持/拒绝/standalone退化及worker离线503。
完整触摸手感、模型/球与出手动画同步、真实安装离线流程由Gemini接入后验收。

PWA产物额外自检：构建完成后运行 node pwa-check.mjs，验证离线清单均有实际文件、HTML元信息和子目录scope。
