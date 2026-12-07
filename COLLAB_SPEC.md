# FF-HUDDLE 多智能体协作规范（COLLAB_SPEC）

> 仓库：`https://github.com/Fanda-81/FFHUDDLE.git`  
> 基准分支：`main`（由 Gemini 负责主干集成、联调与验收）

---

## 1. 角色分工与分支约定

| 成员 | 专属分支 | 负责范围 | 严禁直接改动（避免冲突） |
| --- | --- | --- | --- |
| **Gemini（主力 + 主干集成）** | `feat/gemini-visuals` | 3D 场景与光照、角色模型/衣库/描边/VFX、动画混合、UI/HUD/纸质战术簿/更衣室、主入口集成与合入 `main` | — |
| **Codex（纯规则与底层逻辑）** | `feat/codex-*`（如 `feat/codex-logic`） | 与渲染/DOM 完全解耦的纯数值规则、比赛状态机、判罚/AI/战术算法、确定性模拟与单元测试 | `src/render/*`、`src/ui/*`、`public/assets/*`、`source-assets/*` |

**跨层变更原则**：
- 如需在逻辑层与表现层之间新增字段或事件，优先在 `src/contracts/index.ts` 中以**向后兼容的可选字段**扩展接口，由 Gemini 在集成阶段完成 3D/UI 消费。
- 每次提交前须在本地运行 `npm run check` 与 `npm test`，确保全绿。

---

## 2. 技术栈与核心目录结构

- **技术栈**：TypeScript 5.9 · Three.js 0.180 · Vite 7.1 · Node.js 原生 `node:test`（通过 `tsx` 执行）
- **常用命令**：
  - `npm run dev`：启动本地开发服务（自动执行 `assets:prepare`）
  - `npm run check`：TypeScript 严格类型检查（`tsc --noEmit`）
  - `npm test`：运行全部自动化单元测试（`tsx --test tests/*.test.ts`）
  - `npm run build`：生产构建至 `dist/`

```text
.
├── index.html                  # 页面入口
├── vite.config.ts              # Vite 构建配置（Three.js 独立拆包）
├── public/assets/              # 运行时静态资源（男女 GLB、动作索引/特征、球体、队服贴图）
├── source-assets/              # 离线合批源 GLB（只读基线）
├── src/
│   ├── main.ts                 # 应用启动入口
│   ├── contracts/
│   │   └── index.ts            # 跨层共享类型契约（Vec2、MotionKind、PlayerIntent、ClipSpec 等）
│   ├── core/                   # 【核心纯规则层】固定 60Hz 比赛、运动学、传球、战术逻辑
│   │   ├── match.ts            # 5v5 比赛主状态机与规则判定（MatchSimulation）
│   │   ├── simulation.ts       # 单个球员物理步进、技能时间线与状态（PlayerState / STEP）
│   │   ├── movement.ts         # 三段驱动曲线、急停、90° 变向支撑速度、后退步与追击转向
│   │   ├── passing.ts          # 蓄力吊高/平快弹道提前量、接球空位度、扫掠拔旗接触
│   │   ├── playbook.ts         # 9 套进攻战术、9 套防守阵型、RouteCutDetector 与区域判定
│   │   └── training.ts         # 训练场辅助逻辑
│   ├── logic/                  # 【为 Codex 预留】新一代独立纯逻辑/状态机/判罚/AI 子模块目录
│   ├── controllers/            # 输入采集与手势识别（DOM 指针 -> 归一化摇杆与手势）
│   │   ├── match_input.ts      # 左右双摇杆、头顶点传命中与 32px 禁传区
│   │   └── stick_gestures.ts   # 右摇杆单滑/双滑/反切/下按鸭子步识别
│   ├── motion/                 # 动作匹配数据库与三层混合注册表（L0/L1/L2）
│   ├── render/                 # 【Gemini 负责】Three.js 场景、角色/衣库、描边、物理腰旗与 VFX
│   │   ├── actors.ts           # 男女角色渲染实例、三层动作混合、身体轮廓描边
│   │   ├── wardrobe.ts         # 真实衣库换装、原版 FLAMES/LUG 球衣、逼真圣诞帽与本地持久化
│   │   ├── street.ts           # 圣诞街头球场场景、雪景球与环境物件
│   │   ├── vfx.ts              # 可撞倒达阵柱、传球拖尾与达阵烟花
│   │   └── flag_springs.ts     # 24cm 世界空间三节弹簧腰旗
│   ├── ui/                     # 【Gemini 负责】HUD、纸质 9 战术板、3D 更衣室与音效
│   │   ├── match_hud.ts        # 记分板、纸质战术簿、自动比赛开关与头顶提示
│   │   ├── locker_room.ts      # 3D 更衣室（男女切换、开卡展示动作、全队队服颜色联动）
│   │   └── style.css           # 全站样式
│   └── app/
│       └── match_game.ts       # 主循环装配器：60Hz 规则步进 + 显示帧插值 + 轨道视角 + UI 绑定
└── tests/                      # 自动化测试（规则、运动、资产、合批、性能采样）
```

---

## 3. 核心文件与运行机制说明

1. **主循环与渲染解耦（`src/app/match_game.ts`）**
   - `MatchGame.loop()` 使用累加器以严格固定步长 `STEP = 1/60` 推进 `MatchSimulation.step(STEP, intent)`。
   - 渲染帧仅做位置/偏航插值（`alpha = accumulator / STEP`）、骨骼动作求值与轨道相机平滑过渡，绝不允许通过降频规则步长来换取帧率。
2. **比赛状态机与规则判定（`src/core/match.ts`）**
   - `MatchSimulation` 维护 `phase: 'ready' | 'live' | 'flight' | 'dead' | 'over'`、10 名球员数组（`0..4` 主队，`5..9` 客队）、控球权 `possession`、开球线 `los`、首攻线 `firstDown`、档数 `down`、球体飞行 `flight`、待出手 `pendingPass`、跑锋自动交递 `rbTask` 与 `autoPlay` 自动比赛托管。
   - **关键不变量**（已有单元测试覆盖，重构时必须保持）：
     - 死球后非飞扑/非起身球员必须速度归零并立定（`speed === 0 && motion === 'idle'`）；
     - 飞扑落地后必须完整播完 `recover` 才允许重新落位或恢复控制；
     - 球在出手、飞行与交递间所有权唯一，不可重复得分或双持球。
3. **球员状态与运动学（`src/core/simulation.ts`、`src/core/movement.ts`）**
   - `PlayerState` 记录位置 `position`、速度 `velocity`、速率 `speed`、朝向 `yaw`、`yawRate`、`longitudinalAccel`、`movementPhase`、当前锁定动作 `action`、上半身表现动作 `visual`、失衡计时 `staggerTimer` 与防守状态（`defenseBackpedal` / `recoveryChase`）。
4. **战术与传球数学（`src/core/playbook.ts`、`src/core/passing.ts`）**
   - `OFFENSE_PLAYS`（9 套）与 `DEFENSE_PLANS`（9 套）提供开球站位、路线点与区域/盯人/冲传职责；AI 防守默认保持约 75% 深区阵型权重。
   - `solvePassTrajectory` 迭代求解吊高（Lob）与平快（Bullet）提前量，`computeReceiverOpenness` 输出 `[0, 1]` 空位度供头顶指示环渲染。

---

## 4. 给 Codex 预留的独立逻辑目录与接口规范

### 4.1 预留目录与硬性边界

Codex 可在 **`src/core/`** 中演进既有规则，或在预留目录 **`src/logic/`** 中新增完全独立的纯逻辑子模块（例如：新判罚引擎、进阶防守/四分卫决策树、多回合赛事/积分系统、回放事件流记录器等）。

**`src/core/` 与 `src/logic/` 必须遵守的纯逻辑约束**：
1. **零渲染/零宿主依赖**：禁止导入 `three`、禁止访问 `window`、`document`、`localStorage`、`performance.now()` 或 DOM 事件。
2. **完全确定性**：所有随机抽取必须接受外部注入的 PRNG `rand: () => number`，禁止在逻辑层直接调用 `Math.random()`。
3. **固定步长无状态副作用**：步进函数统一接收固定 `dt`（秒），输出有限实数（`Number.isFinite`），不持有定时器（`setTimeout`/`requestAnimationFrame`）。

### 4.2 建议的数据接口规范（便于 Gemini 无缝接入）

Codex 新增的独立逻辑模块建议采用 **“输入意图 -> 固定步进 -> 只读快照 + 离散事件流”** 模式：

```ts
// 建议在 src/contracts/index.ts 或 src/logic/types.ts 中定义

export interface LogicTickInput {
  dt: number;                       // 固定步长，默认 1 / 60
  humanIntent: PlayerIntent;        // 左摇杆移动 / 冲刺 / 急停
  gestures: readonly string[];      // 本帧消费的右摇杆手势队列
  passRequest?: {
    targetIndex: number;
    charge: number;                 // 0 (Lob) ~ 1 (Bullet)
  };
}

/** 离散领域事件：供 Gemini 在表现层直接触发音效、VFX、播报弹窗或镜头特效 */
export type MatchDomainEvent =
  | { type: 'snap'; playId: string; los: number }
  | { type: 'pass_release'; qbIndex: number; targetIndex: number; charge: number }
  | { type: 'pass_complete'; receiverIndex: number; catchKind: MotionKind }
  | { type: 'pass_incomplete'; reason: 'drop' | 'deflect' | 'oob' }
  | { type: 'interception'; defenderIndex: number }
  | { type: 'flag_pull'; defenderIndex: number; carrierIndex: number; spotZ: number }
  | { type: 'flag_evade'; defenderIndex: number; carrierIndex: number }
  | { type: 'touchdown'; team: Team; scorerIndex: number; points: number }
  | { type: 'turnover'; newPossession: Team; los: number }
  | { type: 'penalty'; code: string; yards: number; against: Team };

/** 逻辑模块对外暴露的最小契约 */
export interface PureLogicModule<TState> {
  readonly state: Readonly<TState>;
  step(input: LogicTickInput): readonly MatchDomainEvent[];
  reset(seed?: number): void;
}
```

### 4.3 交付与联调流程
1. Codex 在 `feat/codex-*` 分支开发，并在 `tests/` 下补充对应纯逻辑单元测试（确保 `npm run check` 与 `npm test` 全部通过）。
2. 提交 PR 或推送分支后，通知 Gemini（`feat/gemini-visuals`）在 `src/app/match_game.ts` 中绑定 `MatchDomainEvent` 与视觉/UI 表现，完成全量回归测试后合入 `main`。
