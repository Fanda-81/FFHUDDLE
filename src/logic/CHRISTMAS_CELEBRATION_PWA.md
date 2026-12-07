# PWA 可行性与圣诞达阵泡沫池庆祝（Codex → Gemini）

协作事项：https://github.com/Fanda-81/FFHUDDLE/issues/1
本交付基于feat/codex-logic；Codex只新增逻辑/测试/文档。
Gemini负责池体、动画资产、特效、UI和主循环接线；下文明确区分已实现数值接口与待做视觉。

## PWA评估：可行，先交付可安装在线游戏

2026-12-07评估，基于当前分支文件与公开平台说明，不代表线上站点/真机安装已验收。
添加桌面不要求把Three.js改写原生程序；PWA可用桌面图标和standalone窗口启动。
Chrome/Edge等支持浏览器的安装体验，与iOS Safari分享→添加到主屏幕的路径不同。
iOS遇到“作为Web App打开”选项时保持开启；任意网页元素自动全屏不应作为安装前提。
来源：
- https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
- https://support.apple.com/en-az/guide/iphone/iphea86e5236/26/ios/26

当前仓库已有：
- manifest.json：name/short_name/start_url/scope/standalone/landscape偏好；
- 192/512图标及180 Apple图标，目前F字占位，正式视觉由Gemini替换；
- pwa-client.ts：用户手势全屏请求和SW注册接口；
- pwa.config.mjs：构建注入manifest/iOS元信息，生成按构建hash的SW预缓存；
- sw.js：导航网络优先、离线外壳、有限小缓存；等待安全时机更新；
- pwa-check.mjs：构建产物自检。

尚需Gemini集成：生产入口调用registerGameServiceWorker（生产HTTPS下），
选择pwa.config.mjs构建，而不是只跑现有普通build。
桌面安装按钮在支持安装事件的宿主做能力检测；iOS使用明确的手动添加说明。
不能把页面触摸触发Fullscreen与standalone安装混为同一功能。

### 资源与离线策略

当前逻辑分支public/assets共15个文件，合计60,375,701字节（约60.4MB十进制）：
- player-runtime.glb：27,654,940字节；
- player-female-runtime.glb：26,817,384字节；
- football.glb：4,084,464字节。
这是分支静态文件大小，不是下载传输量、解码内存或当前线上完整包体测量。

现有SW不批量缓存GLB等大资源，所以“外壳可离线”不等于“完整比赛可离线”。
推荐分阶段：
1. 第一阶段：可安装、在线比赛，离线时可靠提示；先完成生产安装、触摸、音频恢复验收。
2. 第二阶段：用户主动选择下载离线资源。由宿主生成版本化资源清单，
   指定最小比赛资源集、下载进度/取消/失败重试、校验后再标记可离线。
3. 后续才考虑更换压缩资源或拆分动作/模型；必须验证贴图、男女动作与号码等功能，
   不以PWA包装宣称已有帧率/小包体改善。

Cache API/存储配额和持久性受平台策略影响，不能承诺安装后数据永久保留。
可对离线资源使用storage.estimate/persist能力检测及错误处理；
这些浏览器调用由宿主实现。玩家自定义名字仍严格纯内存，不能顺带持久化。
来源：https://webkit.org/blog/14403/updates-to-storage-policy/

### 发布验收清单（待Gemini执行，不是已完成项）

- HTTPS与子目录base/scope/start_url一致；图标尺寸正确，manifest/SW MIME正确；
- 生产页面确实注册SW、可从独立图标启动；正式图标替换占位；
- Android Chrome与iPhone Safari各验证添加/安装/首启/二次启动；
- 横竖切换/安全区/暂停恢复/触摸/音频用户激活正常；
- 关闭网络分别验证“已缓存外壳”和“比赛资源未缓存”的真实提示；
- 旧版本保持运行，安全死球时更新，无比赛中强刷或资源混用；
- sw.js建议Cache-Control:no-cache；离线资源可清理且容量失败可恢复；
- 桌面安装不伪装成已经上架商店，不承诺iOS强制横屏或永久后台运行。

## 圣诞主题视觉分镜（Gemini执行）

每次正式达阵都触发，不依赖星级、性别、自动/手动控制或哪支队伍得分。
附加分成功不是一次新touchdown，不能重复庆祝或重复加分。

1. 达阵瞬间（约0..0.8秒叠加进行）：得分端灯带从两角向中心追光，
   端区亮出礼物丝带/雪花图案，短铃声＋对应性别欢呼。避免盖住号码/得分播报。
2. 得分者＋最近两名同队场上球员跑向得分端泡沫池；其他人保留死球姿态。
   三条落点横向分开，得分者居中，两位队友左右各1.8世界单位。
3. 全员到池边后聚拢0.3秒，预备起跳0.25秒；得分者先跳，
   两位队友依次错开0.18秒，形成可看清的三次动作节奏。
4. 约0.9秒腾空：挥臂/屈膝、前跃入池；镜头切近景，
   轨迹归数值控制，动作只负责局部姿态，禁止双重根位移。
5. 每人落入泡沫面只触发一次白色泡沫块/少量彩纸扩散、池沿轻微弹动和泡沫音。
   入池后约1.1秒泡沫中举手/探头，然后结束或进入精彩回放。
6. 低配保留池体、三人完整动作和入池事件，减周边粒子数量/阴影/灯效，
   不降低球员主体精度、旗判定或物理步长；不做每泡沫块真实刚体仿真。
   泡沫块使用有上限的复用/实例化池，由Gemini定渲染预算。

美术：红绿白软包边、糖杖纹角柱、温暖灯串和低矮礼物盒；
池体作为庆祝区域，不侵占比赛边界、不影响达阵线判定。
两端造型一致，按得分方向选池，换半场后仍正确。

### 池体世界坐标契约

christmasFoamPools()返回两端池：
- 中心(x=0,z=±34)，宽8、深4，泡沫表面y=0.5；
- 近侧起跳池沿z=±31.6，比赛外边界为±29.75；
- 落点z=±33.7，横向为0、-1.8、+1.8；
- 三人根位置从真实落点跑到各自池沿，不瞬移到固定起跑点。
默认池子整个纵深在场外。池沿和落点空间由Gemini按同一数据建模，
若视觉池体改位置，必须把相同FoamPool配置注入控制器，不各写一组常量。

庆祝路径是无遮挡假设的数值直线，不是人群/建筑导航。
场外通道应由Gemini保持净空；需要障碍路径时另做导航适配，不能让模型穿看台。
只用此控制器驱动庆祝模型，不把场外目标提交到比赛场内bounds钳制器。

## 已实现独立逻辑接口

touchdown_celebration.ts导出：
- christmasFoamPools / DEFAULT_CELEBRATION；
- TouchdownCelebration.start(request)：唯一touchdown ID、scorerId、attackDirection、
  同一时刻场上players（id/team/position/eligible）；选择最近两名可参与同队队友。
  距离相同按稳定id字典顺序，不使用随机；对手永远不入选。
- step(dt)：固定步进，输出actors、events、active；state含duration/participantIds/pool。
- actors包含世界position、yaw、phase、motionCue、animationProgress、phaseProgress。
  animationProgress为0..1单次动作片段进度；phaseProgress为各阶段进度。
  motionSeconds提供当前动作经过秒数，speed提供跑动速度；跑步循环须按motionSeconds/步频求值，不能把整段跑来压成一个慢速跑步周期。
- motionCue：run / cheer / jump_into_foam / foam_react / idle。
  jump_into_foam覆盖预备＋腾空，同一动作连续播放，不在离地时重新起播。
- events：christmas_touchdown（一次）、jump_start（三次）、foam_impact（三次）、
  celebration_finished（一次）；这些都不修改比分、球权、统计。
- skip()：直接结束并返回skipped完成事件，不伪造三次泡沫/得分/音效；
  reset()仅在新比赛清空去重记录。

eligible=false用于尚在飞扑/完整Recover过程的球员。
不足两名可参与队友或得分者未恢复时start明确报错，宿主先等待完整恢复再提交；
不要中断Recover或改用对手凑人数。等待期间仍保留已确认比分与待处理TD事件。
相同eventId再次start返回false；庆祝未结束时不能同时启动第二段。

~~~ts
import {TouchdownCelebration,christmasFoamPools} from './logic';
const celebration=new TouchdownCelebration(christmasFoamPools());

// Gemini在权威touchdown事件时捕获当时scorer/team/攻向；不要在endPlay换权后反查。
celebration.start({
  eventId:'match1:play8:td',kind:'touchdown',scorerId:'home-O-X',attackDirection:-1,
  players:[
    {id:'home-O-X',team:'home',position:{x:2,y:0,z:-22}},
    {id:'home-O-Y',team:'home',position:{x:4,y:0,z:-20}},
    {id:'home-O-C',team:'home',position:{x:0,y:0,z:-18}},
    // 实际传当时所有场上球员，不只进攻三个人
  ],
});
const {actors,events,active}=celebration.step(1/60);
// actor.motionCue映射已审核男/女本地姿态片段；position/yaw只由该控制器写一次。
// foam_impact -> 有限泡沫粒子/池沿反应；christmas_touchdown -> 得分端灯光+铃声。
// celebration_finished -> 恢复下一档/附加分、或进入回放。事件不可再写比分。
~~~

## 主循环/动作/回放集成注意

当前core/match.endPlay先冻结球员并可能改los/extra/possession，
现有dead阶段又会自动落位，所以必须在Gemini分支添加明确的庆祝门控：
先捕获权威TD身份/攻向，比分只记一次；控制器active期间暂停dead计时/lineup，
不再用普通AI、角色移动bounds、物理碰撞、旧celebrate姿态同时争写位置。
任意一端、主客队及拦截回攻达阵都按scorer实际team和本次攻向计算。

新动作须先在目标男女蒙皮上逐项预览。
不能把数值抛物线冒充已制作跳入动作，也不能默认把原扑倒/物理揉团替代起跳。
新动画名称/动作资源登记由Gemini在自己的分支维护，源文件不覆盖；
保留真实屈膝、腾空和入池阶段，跑→预备→跳入→泡沫反应对齐事件帧。
跳入为局部姿态片段，世界位移只用actors.position。
球与腰旗由Gemini明确控制：不得双持球/双旗控制器，入池不可再次触发拔旗。
现有AudioRouter没有foam/sleigh专用cue，相关资源/非人声播放应由表现层适配，
不要把新音效键强塞到现有性别路由枚举导致运行时缺资源。

回放要在庆祝尾段录入之后冻结；Wave 3默认10秒窗口不保证涵盖最远队友跑来全过程，
可预先配置seconds=min(60,足够的前摇＋跑来＋入池时长)，例如20秒，
或保留得分精彩片段与庆祝片段各一段，按显式顺序播放。
庆祝不应更换segmentId（连续真实跑跳），重新落位时才换；
球员motionCue/actionSerial、球/旗世界姿态按回放契约录入。
近景镜头focusOverride可指向pool.center上方人物/入池位置。
skip后直接进入合法落位/界面转场，不把控制器“done”的最终池内位置当作瞬移动画播放。

## 进度与验证

Codex已完成：确定性3人控制器、双端池坐标、动作请求/粒子事件接口、
5项庆祝自测、PWA资源评估与此交接文档。尚未完成：实际池模型/动作/粒子、
主循环入口、正式PWA生产接线、真机安装与视觉验收（Gemini责任范围）。

自测：
npm run check
npm test
npx tsx --test src/logic/tests/wave2.test.mjs src/logic/tests/replay.test.mjs src/logic/tests/celebration.test.mjs

PWA构建核对（使用现有已准备资源，不重写模型）：
npx vite build --config pwa.config.mjs --base /FFHUDDLE/
node pwa-check.mjs
