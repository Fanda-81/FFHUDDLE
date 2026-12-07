# 新足球模型、球款与开球（2026-12-07）

本轮仅修改足球及关联运动、拖尾和更衣室球款入口。

- 指定 NFL ball.fbx 转换为 public/assets/football/nfl_ball.glb；源文件只读，SHA256 见 source.json。模型原长约 27.59cm，运行时统一长轴为 +Z、长度 28.5cm，直径约 17.3cm。模型约 53KB，三个运行贴图各 1024px。
- loadFootball(style?) 返回 Group，保持原接口；setFootballStyle(group,id) 修改单个球；setBallStyle(id)/subscribeBallStyle(fn) 同步比赛与更衣室。六款：Wilson FLAG 参考款、原 NFL、冰白蓝、烈焰红、荧光绿、荧光青。偏好使用独立 ff-ball-style 键保存。
- FLAG 款参考用户 FF.png 的深棕皮革、黑系鞋带、双白带、金色字样，以程序纹理绘制并保留源模型法线。属于参考图风格实现，未宣称官方授权纹理或一比一复刻；不是将源 NFL 印花误称新 FLAG 款。
- 荧光款使用独立发光颜色和发光纹理，可在夜场保持可见；没有新增全场灯光或全屏 Bloom。
- 更衣室球款入口位于右侧首项，球在球员脚边；即时更新比赛球，男女共用。
- 中锋完整源片段事件对应 70 帧开始、80 帧出手（30Hz），比赛 snap 以 1.0 倍速播放。出手前球持续取中锋双手世界坐标，出手后冻结释放点并在 0.22 秒内飞向 QB 实时手部位置。接到前禁止传球/自动交递；规则 owner 保持 QB 作为开球接收方身份，视觉实际球在中锋手中。无需改变原攻防和传球规则。
- 持球仍在角色动画求值之后逐帧跟手；传球释放和回放由各自位置系统独占，不新增挂接节点。回放继续记录实际展示球坐标和旋转。
- PassTrail 使用 24×8 个顶点的管状截面，依据轨迹切线构建正交基，水平/垂直飞行均有体积，复用 GPU 缓冲，衰减后清理。没有修改庆祝特效。

调用示例：

    import {loadFootball, setBallStyle} from './src/render/football';
    const ball = await loadFootball('flag');
    scene.add(ball);
    setBallStyle('neon-lime'); // 已订阅的比赛和更衣室即时更新

验证：npm run check；npm test（51/51）；npx vite build。
新增 tests/ball.test.ts 验证双向开球接收锁、连续时间线、真实导出模型尺寸比例、立体拖尾容量及有限数值、配色事件总线。
浏览器实际查看了更衣室脚边模型、FLAG 款、荧光青即时切换和比赛开球前场景。测试结果不代表新动作美术验收或真机性能验收。
