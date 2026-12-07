# Wave 3 回放引擎与双机位接入

本波只新增 src/logic 内模块/自测/本说明，并扩充 index.ts 统一导出。
不修改主循环、渲染、模型、UI或原contracts。使用新3D快照，旧ReplayFrame仅含2D位置，
缺少球旋转/腰旗等字段，不能不经补充就作为本模块输入。
本模块负责数值数据与播放时间线；可见回放、骨骼求值和摄像机赋值仍由Gemini接线。

## 文件与接口

- replay_types.ts：ReplaySnapshot/ReplaySample/ReplayClip、四元数转换、
  replaySlerp、interpolateReplayFrames。X/Z地面、+Y向上，旋转XYZW。
  quaternionFromYaw兼容现有绕+Y的yaw；quaternionFromEuler(x,y,z)采用intrinsic XYZ，
  其他欧拉顺序请先在宿主转换，不能交换参数猜朝向。
- replay_recorder.ts：ReplayRecorder.record / frames / freezeHighlight / resume / clear，
  size/capacity/isFrozen可读。默认10秒30Hz、最多10名当前场上球员。
- replay_player.ts：ReplayPlayer.load/play/pause/replay/setSpeed/seek/seekProgress/step/sample，
  state提供playing/speed/time/duration/progress。seek单位为切片起点后的秒数，
  frame.time则保持录制时的绝对模拟时间。sample/step返回独立可消费快照。
- replay_camera.ts：broadcastReplayCamera / cinematicReplayCamera两个直接纯函数；
  ReplayCameraController封装随时间平滑跟踪和可中断切换，输出position/lookAt/fov。
- tests/replay.test.mjs：环形缓冲、时序、冻结副本、插值、腰旗链与双机位自测。

## 采样与内存约束

每个权威60Hz tick完成位置/动作求值与球跟手之后，调用record(simTime,snapshot)。
time必须严格递增、有限且非负；录制器内部按30Hz网格重采样，
不能在显示帧额外推进比赛物理，也不能为了录制把物理降成30Hz。
可接受不规则源时刻，使用相邻源快照重采样；较大缺帧只做有限次环形写入，
但无法恢复缺帧期间真正发生的动作，不应把跨暂停/换档缺口当成连续运动。

capacity=floor(seconds*sampleHz)+1（保留窗口两端），默认301帧，8秒为241帧。
配置限制0<seconds<=60、1<=sampleHz<=120、1<=maxPlayers<=64。
环形缓存覆盖旧帧，不维护无限历史；只额外保存一个最新源快照。
frames()返回按时间排序的隔离副本，不暴露内部数组。

每个快照需填写：
- segmentId：同一连续动作段/档的标识，换档重置、瞬移/重新落位时必须更换；
- players：所有当前场上球员，稳定id、世界position、rotation、motion、
  animationTime（秒）、actionSerial、leftFlag、rightFlag；
- ball：世界position、rotation；持球时ownerId必须匹配当前场上球员；
- flagChains可选扩展：left/right各4个世界节点（锚点+三节链），
  接入现有FlagSpringRig时必须提供，并在回放期间暂停实时链模拟。
  类型允许省略是为了纯原型/不带弹簧旗的宿主，不意味着精确重现旗摆。
同一动作的animationTime递增时才插值；motion/actionSerial切换或循环时间回绕，
在后一个采样点切换，不能把上一个动作时间插进下一个动作。
这不是完整的骨骼、衣摆、脱落物理或多层动画混合录像；需要相应宿主消费录制信息。
只录制当前场上阵容，不要把双方全部20人连同板凳也写入默认10人缓冲。

~~~ts
import {
  ReplayRecorder, ReplayPlayer, ReplayCameraController, quaternionFromYaw,
  type ReplaySnapshot,
} from './logic';

const recorder = new ReplayRecorder({seconds:10,sampleHz:30,maxPlayers:10});
const camera = new ReplayCameraController({sideline:1,transitionSeconds:0.65});

// 由宿主在规则/动画更新之后构造完整数值DTO：
const snapshot: ReplaySnapshot = {
  segmentId:'play-1',
  players:[{
    id:'home-O-QB',
    position:{x:0,y:0,z:17},
    rotation:quaternionFromYaw(Math.PI),
    motion:'run',animationTime:0.2,actionSerial:1,
    leftFlag:true,rightFlag:true,
    // 现有弹簧腰旗接入时另外填flagChains:{left:[4个节点],right:[4个节点]}
  }],
  ball:{position:{x:0,y:1,z:17},rotation:{x:0,y:0,z:0,w:1},ownerId:'home-O-QB'},
};
recorder.record(0,snapshot);
// 后续每个60Hz tick调用record(simTime,最新完整snapshot)。
~~~

## 精彩片段冻结

在达阵/长传接球/关键拔旗的权威事件之后，先record事件快照，再freezeHighlight。
它取最近lookback秒（默认整个录制窗口）、补精确起点和当前事件的非网格末帧，
深拷贝并递归冻结数组/坐标/旋转/旗链。输出最多capacity+2帧，不受后续录制修改影响。
调用方可持有该切片，录制器本身不维护“全部精彩片段”的增长列表。
上层若保留多段精彩片段，也应自行限制个数/释放旧片段。

~~~ts
const highlight=recorder.freezeHighlight({
  eventId:'play-1:touchdown',reason:'touchdown',
},8); // reason也可为long_catch / key_flag / custom
const player=new ReplayPlayer(highlight);
player.setSpeed(0.5);
player.play();
~~~

冻结后record返回false；resume()会清空旧缓冲并开始下一连续录制段。
若想保持比赛不断录制，可立即resume并继续记录，切片仍保持独立。
冻结不会暂停活比赛，也不会自动跳回首页/修改球权；展示回放时是否暂停由宿主决定。

该接口是事件之前的即时窗口，不包含事件之后未来帧。
如果要展示达阵后的跳泡沫池/庆祝，宿主在事件后按固定tick继续记录所需尾段，
等动作录入后再冻结；不能在达阵刚触发时冻结却声称已经录下未来庆祝。
无帧时冻结报错；只有一帧的切片可静态查看，播放状态不会假装持续运行。

## 插值播放器与回放隔离

在显示循环调用player.step(renderDt)，播放器按speed推进自身时间；
0.5x和1x均支持，也允许0<speed<=4。结束自动暂停，replay从起点再次播放。
pause后step不推进；seek(seconds)/seekProgress(0..1)即时返回该点快照，
越界自动钳制；load新切片重置播放位置并暂停。
导入切片检查时序、有限值、零四元数、预算与首末时间，拒绝损坏数据。

~~~ts
const frame=player.step(1/60); // 实际传宿主本次显示dt
const owner=frame.players.find(p=>p.id===frame.ball.ownerId);
const cameraInput={
  ball:frame.ball.position,
  carrier:owner?.position,
  players:frame.players.map(p=>p.position),
  attackDirection:-1 as const,
  goalZ:-21.25,
};
const pose=camera.update(1/60,cameraInput);
// 渲染层仅消费frame/pose：恢复模型位置、动画时间、旗可见性和球旋转。
// 世界yaw可由宿主从owner.rotation转换后传carrierYaw，避免用屏幕方向猜测。
player.pause();
const seekFrame=player.seekProgress(0.6); // UI拖拽时用返回frame立即更新画面
const seekOwner=seekFrame.players.find(p=>p.id===seekFrame.ball.ownerId);
camera.reset({...cameraInput,ball:seekFrame.ball.position,carrier:seekOwner?.position,
  players:seekFrame.players.map(p=>p.position)});
camera.switchView('cinematic'); // 或broadcast；不改播放器进度
player.play();
~~~

位置Lerp；四元数归一化后最短弧Slerp，处理q/-q同旋转及yaw跨±π。
按稳定id配对球员，不按数组索引；阵容新增/退出、旗、球权、动作切换在B帧生效，
中间帧保持A帧离散状态。segmentId变化时保持A空间姿态至B，不生成虚假的瞬移路径。
发生源数据真实换档瞬移时允许离散跳变；“连续”只针对同段连续轨迹。
普通30Hz采样在60/120Hz显示中可平滑取样，不会自行重算比赛状态。

回放显示必须停用真实AI/碰撞/拔旗/计分/统计/随机数和物理次级动画推进；
不能将回放帧再次提交到MatchStats或AnnouncementBus。
球回放由快照position/rotation独占，先解除实时grip/bind_grip/hold控制，
不能让上一持球人的手部挂接覆盖回放球坐标。
腰旗按leftFlag/rightFlag显示并用录制四节点求姿，实时弹簧暂停。
离开回放后恢复现场快照和宿主控制器，不用回放末帧覆盖比赛权威状态。

## 两个机位与切换

广播机位：根据球、持球人和可选全场球员的包围范围计算高角度边线广角，
默认侧线+X、场宽半径13.35、FOV58；阵型越展开，位置越远/越高。
近景机位：默认持球人（无持球人则球）低位追踪，FOV42；
carrierYaw控制跟拍朝向，缺省按attackDirection。接近goalZ时略向达阵区构图。
focusOverride可指定泡沫池/庆祝人物位置，实现事件近景；
该参数只影响近景，广播仍维持全场视野。

ReplayCameraController.update(dt,input)以独立显示dt跟随，
switchView保存当前机位，默认0.65秒平滑移动/转移lookAt/FOV；
中途切换从此刻位置重新起步，dt=0不会瞬切。reset(input)用于seek/进入回放。
近景和切换插值始终保持position.y高于lookAt，避免重合退化视线。
宿主提供+Y上向量，用lookAt目标点计算实际相机旋转。
这是无遮挡假设下的数学机位，不含球场建筑/角色的相机碰撞检测，
不宣称自动保证所有屏幕比例下全员可见或已经完成电影效果视觉验收。

## 自测与交付边界

~~~sh
npm run check
npm test
npx tsx --test src/logic/tests/wave2.test.mjs src/logic/tests/replay.test.mjs
~~~

新增12项回放自测覆盖：
- 100秒源时间连续录制仍为8秒/241帧；不规则源tick及小时级跳时处理有界；
- 精确精彩事件末帧、裁剪起点、冻结隔离、恢复新段、非法源帧原子拒绝；
- 播放/暂停/重播/慢动作/拖拽/结束和单帧片段；
- 30Hz源在120Hz取样连续、四元数绕回/反号、离散状态/瞬移段；
- 四节点腰旗链插值和冻结、两种机位有限且明显不同、可中断平滑切换。

本轮仅交付底层；未修改渲染/UI、未接入比赛按钮、未运行模型视觉验收，
不以纯数值测试声称最终动画、相机遮挡或移动端帧率已验收。
