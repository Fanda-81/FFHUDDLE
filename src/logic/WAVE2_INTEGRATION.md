# Wave 2 集成约定

本波基于 feat/codex-logic 的 Wave 1 继续开发。只修改 src/logic，
未修改现有主循环、战术预设、渲染/UI、音频资源或设备探测宿主。
index.ts 统一导出全部接口；本目录各文件顶部包含输入/输出与最小调用示例。
下面逻辑需要 Gemini 在集成分支接入，不会自行改变当前游戏表现。

## 生命周期与身份

每次页面启动创建一份 PlayerNames，并把同一实例交给统计和播报系统。
输入每名球员的稳定 id、默认 name、number（0..99）、gender（male/female）、team。
使用 Wave 1 阵容的持久 id，不能使用当前场上数组索引。

PlayerNames.rename(id,name) 只修改实例内 Map，默认名不变。
支持1..24个Unicode码点，首尾去空白、NFC规范化，拒绝控制字符/空名。
get/list返回隔离副本；reset(id?)恢复默认名；subscribe返回退订函数。
宿主收到改名事件后用 textContent 等纯文本方式更新正在显示的姓名。
绝不把这些改名数据混入已有外观存档；不注入任何持久化适配器。
刷新/关闭页面后新建实例，自动还原初始默认名。新比赛可继续沿用本页改名。

~~~ts
import {PlayerNames,AnnouncementBus,MatchStats} from './logic';

const names = new PlayerNames([
  {id:'home-O-QB',name:'四分卫',number:12,gender:'female',team:'home'},
  {id:'home-O-X',name:'接球手',number:8,gender:'male',team:'home'},
  // 实际提供双方20名球员
]);
const bus = new AnnouncementBus(names);
const stats = new MatchStats(names,bus); // 每场新建stats和bus，names沿用当前页面会话

const unsubscribe = names.subscribe(player => {
  // 用player.id定位现有长播报/结算表行，以纯文本更新player.name。
});
names.rename('home-O-X','阿星');

stats.consume({id:'play1:release',type:'pass_attempt',passId:'pass1',passerId:'home-O-QB'});
stats.consume({id:'play1:complete',type:'pass_complete',passId:'pass1',receiverId:'home-O-X',yards:12});
const notices = bus.drain(); // 每tick消费；含id/name/number/gender/team/action
const rows = stats.finish(); // 确认没有尚未解决的传球后，于比赛结束调用
// stats.snapshot()可重读实时姓名；bus.resolve(notice)可重解正在显示的旧播报。
unsubscribe();
~~~

## 统计与关键播报

MatchStats.consume(event) 只接权威规则成功事件；id必须在整场内唯一。
同id重放返回false，不重复累计；同passId的第二个attempt/第二次结果会报错。
pass_attempt对应真正出手（不是点击按钮），结果必须指向同一passId。
拦截先用pass_incomplete解决该传球，再提交interception给防守者。
非法事件校验在修改对应统计前完成；比赛结束后拒绝新的统计事件。

snapshot/finish对每名注册球员输出完整结构，包括未上场的零数据球员：
passAttempts、passCompletions、completionRate（0..1）、passingYards、
receptions、receivingYards、rushingYards、advancementYards、
touchdowns、flagPulls、interceptions，以及当前身份字段。
touchdowns统计得分者，不额外给传球者加达阵。
advancementYards是本人接球推进+跑球推进，不重复加QB传球码数。

yards输入有正负，使用有向净推进，不是每帧累计路径长度。
netYards(startZ,endZ,direction,unitsPerYard=0.85)提供现有世界单位转换；
一次已转换的码数不能重复除以0.85。
接球时提交一次pass_complete，yards为出手点到接球点的净推进。
后续YAC使用receiving_gain事件，传入同一passId及该次新增的有向净码数，
会同步增加QB passingYards、接球者receivingYards/advancementYards，
不增加完成次数/接球次数、不重复接球播报，也不能把YAC当rush混记。
每个增量使用不同id；同id重放不重复累计。也可在档结束时统一提交YAC净增量。
没有先完成的passId会拒绝receiving_gain。

接球/达阵/拔旗/拦截会自动向AnnouncementBus发布同id播报。
若在接球瞬间提前publish，使用与最终complete相同的事件id，保证不重复播报。
Wave 1每条flag_pulled事件分别记一次拔旗，dead_ball不再记一次；
使用“档号:动作序号:左右侧”一类稳定唯一id。

AnnouncementBus采用发布/拉取队列，避免依赖界面事件或宿主定时器。
publish(eventId,playerId,action)去重；drain返回姓名、号码、动作类型，
以及建议holdSeconds（接球/拔旗4秒、拦截6秒、达阵7秒）与priority。
长停留、替换优先级和布局由UI执行；超过64条仅淘汰旧播报，不影响统计。
队列在drain时读取当前名字；已显示的通知可用resolve刷新。
建议只有MatchStats维护权威统计，不能根据音效播放成功与否推断比赛事件。

## 音频命令路由

AudioRouter输入catalog，资源ID由Gemini填入真实男/女音频；模块没有虚构默认文件。
支持 sprint / flag / touchdown / fall，两种gender均需配置，
缺资源或未知gender报错，避免女声缺失时悄悄回退到男声。
主题音乐不随球员性别切换。

~~~ts
import {AudioRouter} from './logic';
const audio = new AudioRouter({
  sprint: {male:'male-sprint',female:'female-sprint'},
  flag: {male:'male-flag',female:'female-flag'},
  touchdown: {male:'male-cheer',female:'female-cheer'},
  fall: {male:'male-fall',female:'female-fall'},
});
audio.setVolume('music',0.4);
audio.setVolume('sfx',0.8);
audio.playMusic('theme-track');
audio.effect('flag',names.get('home-O-QB'),0.7);
audio.step(1/60);
for (const command of audio.drain()) {
  // play/stop/volume -> 宿主现有音频后端；按channel连接两个独立增益总线。
}
~~~

默认同种音效跨所有球员/性别共享0.12秒节流；最多6个同时活动SFX。
effect第三参数是该音效的有效声音时长（秒），应传真实资源时长；
默认0.7秒，到期发送stop，不能给长欢呼沿用0.7秒而截断。
step(dt)推进有效时间，无墙钟/定时器；暂停时不推进，
宿主也应暂停实际音频，恢复时让两者同步。音频播放被浏览器拒绝时，
宿主处理解锁，不靠逻辑模块绕过用户交互。
volume命令必须作用到整个channel（包含已播放声音）；music和sfx相互独立。
SFX为0时不发播放命令；音乐可静音但继续时间线。
stopAll停止所有已登记声部，比赛重置/销毁时调用；固定tick排空commands。

## 战术编辑与复用边界

已核对网页src/contracts的Tactic/TacticRoute/PlaybookPort和core/playbook的
OffensePlaySpec、buildRouteWaypoints；也参考原Godot的playbook.gd、
tactic_routes.gd和tactical_play_data.gd的预设/坐标机制。
当前网页运行库是RouteId命名预设，没有可直接搬出的完整拖拽编辑器。

TacticEditor implements PlaybookPort，save/list保持既有调用签名。
EditableTactic仅在原Tactic上增加可选formation（id -> 世界Vec2）。
原有id/side/name/routes/playerId/waypoints字段不改名、不改变含义。
所有API读写隔离副本，保存读取仅在本实例内，不读写磁盘。
addRoute、insertNode、moveNode、removeNode、setFormation执行原子校验：
有限坐标、界内、整数索引、单玩家单路线、每路线至多256节点，
相邻节点间距至少0.001世界单位；空路线允许保留，表示站定。
拖拽越界默认抛错保留原值；需要贴边拖拽时，宿主先用clampTacticPoint钳制。

fromOffensePlay(play,slotPlayerIds,los,direction)直接调用既有路线生成器，
沿用0.85码制缩放、LOS、攻向与镜像约定，把全部9套进攻预设转成可编辑世界坐标。
转换结果是Tactic，不是OffensePlaySpec；自定义折线无法无损反推单个RouteId。
宿主需让比赛主循环按Tactic.routes走自定义点，保留原预设用于普通模式。
若场地布局变化或换半场，应从预设重新生成或显式转换世界坐标，
不能将已生成世界坐标再按码数/方向乘一次。

~~~ts
import {TacticEditor,fromOffensePlay,clampTacticPoint} from './logic';
import {OFFENSE_PLAYS} from './core/playbook';
const editor=new TacticEditor(fromOffensePlay(
  OFFENSE_PLAYS[0],
  {QB:'home-O-QB',C:'home-O-C',X:'home-O-X',Y:'home-O-Y',Z:'home-O-Z'},
  17,-1,
));
editor.moveNode('home-O-X',0,clampTacticPoint({x:3,z:10}));
editor.insertNode('home-O-X',1,{x:4,z:8});
editor.removeNode('home-O-X',1);
editor.setFormation('home-O-QB',{x:0,z:19});
editor.save(editor.snapshot());
const loaded=editor.load(OFFENSE_PLAYS[0].id);
~~~

阵型起点修改不会静默平移整条世界路线；需要整体移动时宿主显式编辑各节点。
防守可直接使用side:'defense'的Tactic进行同样的节点/阵型编辑；
区域职责、盯人目标和blitzers继续属于既有DefensePlan，不被此折线编辑器篡改。

## 性能策略

detectMobile/choosePerformancePolicy只接收DeviceHints，不访问设备或浏览器对象。
宿主采集mobile、userAgent、platform、maxTouchPoints、pointerCoarse、
memoryGB、logicalCores，允许缺失；显式mobile优先于启发式识别。
支持触屏Mac平台iPad线索。信息缺失的移动设备保守选mobile-low，
移动设备内存<=4GB或逻辑核心<=4同样选low，否则mid；这些是策略阈值，不是硬件实测。
桌面默认desktop；第二参数可显式覆盖tier用于调试/用户选择。

每档策略都保留最高球员/球场几何和贴图、完整角色动画求值率、原生UI分辨率、
固定simulationHz=60。surroundings字段只作用于周边装饰、观众、粒子与周边贴图/阴影：
low移除装饰/观众/周边粒子，周边贴图上限512且无周边阴影；
mid移除装饰/观众，保留周边粒子，贴图上限1024、周边阴影512；
desktop保留周边内容，贴图上限4096、周边阴影2048。
不能把surroundings.textureMaxSize或shadowMapSize套到球员/球场主资源，
不能用本策略降低物理频率、角色精度或全部画布分辨率。
本策略不宣称已完成移动端FPS或真机画质验收。

## 验证

~~~sh
npm run check
npm test
npx tsx --test src/logic/tests/wave2.test.mjs
~~~

新增自测放在src/logic/tests内，遵守本波只改纯逻辑目录的边界。
现有npm test的glob只包括根tests，所以CI/联调需显式追加第三条命令。
自测覆盖统计去重/负码数/事务拒绝、改名生命周期与即时名字解析、
音频性别/节流/声部预算/独立音量、战术编辑/保存隔离/全部进攻预设双向转换、
性能策略不变项与纯逻辑依赖扫描。尚未实施UI、音频播放或渲染接线。
