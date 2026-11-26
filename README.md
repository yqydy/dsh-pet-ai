# AI 娘桌宠 · dsh-pet-ai-girls

## 当前入口：八角色正眼 Q 版 + Seedance 动作 v3

八位角色采用已确认的正眼立绘，并配有同一造型的侧面、背面、独立悬空姿势和绿幕首帧。每位角色的 17 条动作配方都按性格编排，包括表情、姿态、节奏和收势。

**先做[挥手、跳跃、点按三条试样](prompts/chibi-v3/PILOT-DEEPSEEK.md)**，再使用[八角色136条双模式提示词](prompts/chibi-v3/README.md)。已备好[17段官方动作MP4](reference/motion-dsh-pet/README.md)，有视频参考入口时可同时上传角色图与动作片段。

[八位角色正面原图](reference/chibi-v2/fronts/) · [三视图](reference/chibi-v2/turnarounds/) · [动作诊断与使用指南](docs/SEEDANCE-V3-ACTIONS.md)

按用户上传的小桌宠参考，重新绘制8个角色为**约2头身、短手短脚、柔和手绘线条**；每人有正侧背与独立悬空姿势。
136条动作提示词对照[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)实际配方重写，保留当前17类配置映射。

![8角色两头身v2](docs/screenshots/chibi-v2-all8.png)

- [重绘说明、上游逐项对照与样片使用顺序](docs/CHIBI-V2-REVISION.md)
- [每角色17条Seedance v3提示词](prompts/chibi-v3/README.md)：仅图片、图片＋动作视频两种入口各选一版
- [136条结构化任务](prompts/chibi-v3/jobs.json)与[完整合集](prompts/chibi-v3/ALL-PROMPTS.md)
- [v2立绘、三视图、悬空姿势与绿幕首帧](reference/chibi-v2/)
- [从生成视频到精修抠像、归一化、验收与打包](docs/MAKE-CHIBI-PET.md)
- [128像素高度效果预览](docs/screenshots/chibi-v2-small.png)

**[八位角色的 153 条绿幕动作素材](video/chibi-v2/)**。其中[大肥鱼](video/chibi-v2/deepseek/)有 34 条，其余角色各有 17 条。规格为 1280×720、24 fps 的绿幕 MP4，可用于预览和抠像。GLM 使用新版睁眼立绘和配套[绿幕首帧](reference/chibi-v2/firstframes/glm.png)。

上游成片使用 PR 手工抠像。可按指南精修并导入带 Alpha 通道的母版，以获得接近上游的透明边缘。

插件 v2.1.3 在 DeepSeek Harness 中自行打开透明桌宠窗口。大肥鱼已补齐「小动作」与「点击回应」中的 17 个缺项，可在右键菜单点播。生成用的首帧和文案见[补充提示词](prompts/chibi-v3/supplement/README.md)。

把 [GenderSwapAI · AI 拟人角色图鉴](https://genderswapai.com/zh-TW/ai-gijinka) 里 8 位 AI 娘的立绘，做成了
**独立的透明动画桌宠**，并打包成一个可安装的 DSH 插件。

- 8 位角色：**DeepSeek 娘 / GPT 娘 / Claude 娘 / Grok 娘 / Gemini 娘 / Kimi 娘 / GLM 娘 / Qwen 娘**
- **同一时间只显示 1 只**（默认 DeepSeek 娘），可用 `/petgirl` 命令、图鉴页按钮或 API **自由切换**，选择会持久化
- 大肥鱼有 **34 个透明动画**，其余七位角色各有 **17 个**。
- 素材规格与 dsh-pet 原生素材一致：**640×360 / 24fps / VP9-alpha webm**，共 **153 个动画文件**
- 附带 **立绘 + 三视图图鉴页**（8 角色 × 立绘/三视图，灯箱浏览，纯本地资源）
- 插件直接播放包内素材。角色在同一个桌面窗口内切换，默认待机时的可见身高约 156 个逻辑像素。

> 角色形象版权：原角色设计 **ZipZipPipe**（DeepSeek 娘原角色：上善无形），
> 来源 [genderswapai.com](https://genderswapai.com/zh-TW/ai-gijinka)，授权 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hant)。
> 本项目为非官方同人二创，仅供个人欣赏与学习，请勿商用。详见 [NOTICE.md](NOTICE.md)。

> 仓库：<https://github.com/yqydy/dsh-pet-ai> · 代码 MIT · 角色素材 CC BY-NC-SA 4.0

---

## 怎么玩

- **切换角色**：右键桌宠的「切换角色」菜单、图鉴页按钮，或在 DSH 中输入 `/petgirl qwen`。选择会保存，重开仍显示同一角色。
- **互动**：单击随机播放点击回应。按住拖动会播放悬空动画。右键「播放动作」可点播当前角色的动作，也可从「彩蛋」直接播放挥手、转圈、伸懒腰或开心跳。
- **右键功能**：余额、天气、碎碎念、对话、配图、睡觉或叫醒、显示位置、重载和回原位。缺素材的动作保留灰色槽位，省略「时节」分类。
- **显示位置**：支持仅桌面、仅网页、两者和都不。隐藏后用 `/petgirl show` 恢复桌面显示。
- **工作状态**：桌宠会响应 DSH 会话中的思考、工具执行、等待确认和任务结束事件。
- **图鉴**：右键桌宠选择「打开角色图鉴」，或访问 `http://127.0.0.1:<DSH 端口>/dsh-pet-ai-girls/`。

## 8 位角色

| 角色 | id / 前缀 | 特征 | 登场动画 |
| --- | --- | --- | --- |
| DeepSeek 娘 | `girl-deepseek` | 蓝发鲸鱼娘、黑白女仆裙、爱吃白米饭 | 34 个，含 5 个点击回应及 15 个补充小动作 |
| GPT 娘 | `girl-gpt` | 白发龙娘、龙角与翅膀、白色礼服、蓝色小团子 | 17 个 |
| Claude 娘 | `girl-claude` | 橙发 + 花朵发饰、黑橙长裙、手不释卷 | 17 个 |
| Grok 娘 | `girl-grok` | 金发黑礼服、黑色大十字戟、傲娇毒舌 | 17 个 |
| Gemini 娘 | `girl-gemini` | 蓝紫渐变发、猫耳、异色瞳、星星装饰 | 17 个 |
| Kimi 娘 | `girl-kimi` | 银紫长发、非对称女仆装、安静可靠 | 17 个 |
| GLM 娘 | `girl-glm` | 黑发狐耳、黑白女仆裙、小恶魔毒舌 | 17 个 |
| Qwen 娘 | `girl-qwen` | 蓝发圆发饰、团扇、蓝紫衣裙、温婉古风 | 17 个 |

角色对话提示词和工作状态文案见 `plugin/packs/girl-<id>-config.json`。

---

## 仓库结构

```text
dsh-pet-ai/
├─ plugin/                     可安装的独立 DSH 插件
│  ├─ index.js                 DSH 命令、图鉴服务和角色状态
│  ├─ desktop/                 桌面窗口、动画播放和右键菜单
│  ├─ visual/                  Q 版图鉴、网页桌宠和工具面板
│  └─ packs/                   8 套角色配置和 153 个透明 WebM
├─ reference/chibi-v2/         Q 版立绘、三视图和动画首帧
├─ reference/motion-dsh-pet/   动作参考视频
├─ video/chibi-v2/             153 条 Seedance 绿幕动作素材
├─ prompts/chibi-v3/           八位角色的动作提示词
├─ tools/                      视频转换、图鉴构建和验证工具
├─ docs/                       制作说明、Q 版预览和验证记录
├─ LICENSE                     代码 MIT
└─ NOTICE.md                   素材署名和授权
```

---

## 安装（新机器或重新安装）

使用 DeepSeek Harness 自带的 CLI，把下列路径替换为安装包的实际位置。也可把 `file:` 后的路径换成仓库中 `plugin/` 的目录。

~~~powershell
dsh plugin --profile desktop add 'file:E:/path/to/dsh-pet-ai-girls-2.1.3.tgz'
~~~

如从 v1.x 升级，在同一个 profile 中移除之前单独安装的 `dsh-pet`，然后重新启动 DeepSeek Harness。只需在仍安装旧插件的 profile 运行移除命令。

~~~powershell
dsh plugin --profile desktop remove dsh-pet
~~~

在 Windows x64 或 ARM64 上，插件使用本机 Electron 运行时。如果没有可用运行时，首次启动会下载并校验 Electron。其他平台可使用 `DSH_PET_AI_ELECTRON_PATH` 指定 Electron 可执行文件。

角色选择保存在 `$DSH_HOME/dsh-pet-ai-girls/state.json`。要卸载本插件，运行 `dsh plugin --profile desktop remove dsh-pet-ai-girls` 后重新启动。

制作或替换某一位角色的动画，见 [视频转换与打包指南](docs/MAKE-CHIBI-PET.md)。

## 验证与截图

运行 `node tools/test_host.mjs` 检查空白用户目录、角色切换、图鉴和插件状态。通过 DeepSeek Harness 启动桌宠后，可在本机访问 `/dsh-pet-ai-girls/health` 检查窗口和动画播放状态。

第一版的长身立绘、三视图和实机预览可在历史提交查看。需要复现早期程序动画时，从该提交检出源码和素材。[查看旧版提交](https://github.com/yqydy/dsh-pet-ai/tree/39f6ba51f91f3ae5919d2f52128c3a18a25b9239)

## 已知限制

- 更新插件后需重启 DeepSeek Harness。视频制作工具需要 Python、Pillow、NumPy 和支持 VP9 的 FFmpeg。
- 角色素材遵循 CC BY-NC-SA 4.0。详见 [署名与授权](NOTICE.md)。
