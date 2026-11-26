# AI 娘桌宠 · dsh-pet-ai-girls

DeepSeek Harness 独立桌宠插件。插件直接播放随包提供的 8 位角色，共 153 个透明 WebM。大肥鱼有 34 个动画，其余七位各有 17 个。默认在桌面显示当前一个角色。

## 安装和升级

使用 DeepSeek Harness 自带 CLI，填写插件目录或安装包的实际路径。

~~~powershell
dsh plugin --profile desktop add 'file:E:/path/to/dsh-pet-ai-girls-2.1.3.tgz'
~~~

从 v1.x 升级时，如原先安装了配套的 `dsh-pet`，在同一个 profile 运行 `dsh plugin --profile desktop remove dsh-pet`。完成后退出并重新打开 DeepSeek Harness。

Windows x64 和 ARM64 首次启动时会使用本机 Electron，或自行下载并校验 Electron。也可用 `DSH_PET_AI_ELECTRON_PATH` 指定可执行文件。

## 使用

- 左键点宠物播放回应，按住拖动时播放悬空动画。
- 右键可换角色、点播当前角色的动作、打开图鉴或移回右下角。右键「彩蛋」可直接播放挥手、转圈、伸懒腰或开心跳。
- 右键也可查余额及天气、碎碎念、对话、配图、睡觉或叫醒、重载配置。菜单按原版分类保留缺素材的动作槽位，省略「时节」。余额支持 DeepSeek 账号和 API Key、OpenCode Go、Command Code。对话和碎碎念使用 DSH 当前选定的模型。
- 「显示位置」支持仅网页、仅桌面、两者和都不。选「都不」后可用 `/petgirl show` 恢复。
- 在 DSH 中输入 `/petgirl` 查看角色，输入 `/petgirl qwen` 或点图鉴页按钮切换。
- 角色选择保存在 `$DSH_HOME/dsh-pet-ai-girls/state.json`，下次打开继续显示这一位。
- 默认待机画面的角色可见高度为 156 个逻辑像素。各角色按素材自身的透明边界计算缩放。

卸载使用 `dsh plugin --profile desktop remove dsh-pet-ai-girls`，随后重新启动 DeepSeek Harness。

原角色设计署名、素材来源和授权见 [NOTICE.md](NOTICE.md)。
