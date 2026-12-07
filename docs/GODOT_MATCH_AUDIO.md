# Godot 原始赛场配音接入网页版

本轮开始先执行 git fetch origin，核对 main、feat/gemini-visuals、feat/codex-logic。开发基于最新整合版本 aaaf309（已包含 Gemini a45af53），没有退回旧 main。后续每轮先同步的流程写入根 AGENTS.md。

## 来源与路由

assets/audio/match 下36个Godot OGG原录音原样复制至 public/assets/audio/match，同时生成MP3备用格式。source.json记录源文件SHA256与时长；总运行文件约3.3MB。没有重新配音、变调或修改原Godot资源。

src/core/match_recordings.ts 保留 scripts/game_audio.gd 的分类和变体。QB snap仅允许male：snap_1、snap_2、greeting轮换；female返回空列表，暂不借用男声。后续女性QB声音在此添加女性资源路由，其他比赛公告/氛围不按触发球员性别变调。

比赛事件接入开球、接球/长传接球、高抛、推进过首攻线、拔旗撕带、未完成传球、死球哨声、达阵/附加分与防守成功。判罚录音已收录，只有真实判罚调用才播放，没有为了音频新增判罚。开局集合、换档准备、防守助威与开赛/进攻/防守/附加分防守氛围由比赛上下文调度。

## 浏览器后端

RecordedMatchAudio.unlock由用户pointerdown/keydown解锁Web Audio，未解锁不自动播放。OGG获取/解码失败尝试同名MP3。首次资源异步加载后检查暂停/场景代次，禁止关闭页面或进入回放后再补播过期声音。

同类提示有节流、声部上限6，氛围按原Godot的20%相对音量播放。上下文切换只更换氛围，不取消刚触发的QB开球口令；自然结束清理声部。暂停、切后台、回放、销毁停止播放，恢复后重新接入当前氛围。

沿用设置中的“赛场音效”滑杆同时控制录音与原移动合成音效，音乐滑杆独立。原有缺少真实录音的冲刺/摔倒仍保留原合成提示，不把它们称为本轮移植录音。实际比赛的拔旗/达阵改用原始录音，避免与旧合成声重复。

## 验收

- npm run check；npm test：61/61；npx vite build通过。
- 来源检查：36个OGG逐一SHA256匹配、MP3存在、目录分类无缺失。
- 数值/后端测试：男QB路由、女QB静默、双方QB事件仅一次、攻防氛围选择、异步解码与暂停竞态、音量0、上下文变化不吞开球声。
- 浏览器 tools/audio_acceptance.html：36/36成功解码、峰值非零，失败0；男性QB实际开始snap_1约0.53秒；女性QB请求false、播放数不增加；接球catch_1约1秒、达阵touchdown_1约4秒；暂停后声部为0。
- 正式比赛 ?audioAudit=1 自动比赛记录实际启动了 huddle_1、pregame、ready、snap_1、ambience_1、flag、lob_1、catch_1、whistle_1，无音频加载错误。该参数只输出开发日志，默认游戏不输出验收日志。
- 以上为浏览器解码、音频源实际启动及事件行为验证；未声称手机真机音量平衡或人工逐句审听全部录音。
