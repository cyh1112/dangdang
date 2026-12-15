# 当当小黑猫

当当是一个面向 macOS 的开源桌面宠物，基于 [KuroCat](https://github.com/qianyiai/KuroCat) 开发。桌面角色固定为金眼黑猫，猫牌默认叫「当当」。可以在设置里切换 2D 和 3D，调整大小、音量和鼠标穿透。

## 和当当互动

| 操作 | 效果 |
| --- | --- |
| 移动鼠标 | 当当的眼睛会跟着光标转动。 |
| 用鼠标来回摸头或挠下巴 | 连续冒到第 5 颗爱心时，头顶会弹出「我爱你喵！」。 |
| 抓住当当快速来回晃 | 当当被甩晕时会说「好晕喵！」。 |
| 把当当往屏幕左侧或右侧推 | 当当可以躲到屏幕边缘探头，往回拖就能把它拉出来。 |

右键点击当当，头顶会出现五个快捷按钮，依次是 **出海钓鱼、喂猫条、猫猫钢琴厅、逗猫棒、设置**。开启鼠标穿透后，按住 `Option` 可以临时互动，点「解锁」可以恢复正常操作。

键盘或鼠标有操作就会开始计时。连续活动满 25 分钟，当当会冒爱心并说一次「快来陪我玩嘛！」。无操作超过 3 分钟后，下一次操作会重新开始计时。提醒只读取系统提供的活动时间。

## 钓鱼和喂猫条

- **出海钓鱼**。可以用鼠标抛竿、收线，把钓到的鱼放进鱼缸。
- **喂猫条**。把猫条移到当当嘴边，按住鼠标左键喂它。鸡肉、三文鱼、龙虾三种口味都可以无限喂，吃完一管时当当会说「我爱你喵！」。

## 逗猫棒

在「互动」页点「逗猫棒」右侧的下拉箭头，可预览并选择花、羽毛（默认）或老鼠。右键快捷菜单也会使用上次选择的样式。

在 macOS 的 3D 模式下，右键选择「逗猫棒」，移动鼠标引导当当追逐、潜行和飞扑。扑中时，当当会说「你太慢了！」。扑空后有一半的机会坐下来舔毛 3～5 秒，再继续追。按 `Esc` 或点「退出」返回桌面。

## 猫猫钢琴厅

钢琴底部菜单分为两行。第一行有播放或暂停、下一首、退出，以及 3D 的视角切换或 2D 的拖动按钮。第二行从左到右是 **歌单、切换模式、音游**。

- **纯听歌**。当当自动弹奏选中的曲目。
- **打字成曲**。普通按键会按曲谱推进一组音符，敲键的快慢决定演奏节奏。启用自动伴奏时，停手约 1.65 秒后当当会继续弹。
- **自由弹奏**。可以用鼠标点琴键。
- **节奏音游**。按音符落下的时机击键。默认 4K 键位为 `H`、`J`、`K`、`L`，也可以切换 2K、6K 或其他键位。

macOS 上，切到其他应用后继续「打字成曲」需要在系统设置的「隐私与安全性 → 辅助功能」里授权当当。后台按键只向钢琴发送推进曲谱的信号，切换模式或退出钢琴厅会关闭这项监听。音游在当当窗口内接收按键。 [Apple 的后台按键权限说明](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/MonitoringEvents/MonitoringEvents.html)

## 从源码运行

在 macOS 上准备 Node.js 和 npm、Rust 工具链以及 Xcode Command Line Tools。 [Tauri 环境准备指南](https://v2.tauri.app/start/prerequisites/#macos)

~~~bash
git clone https://github.com/cyh1112/dangdang.git
cd dangdang
npm ci
npm run tauri:dev -- --config '{"identifier":"com.kurocat.pointer-test"}'
~~~

也可以构建一个可直接打开的调试版 App。

~~~bash
npm run tauri:build -- --debug --bundles app --config '{"identifier":"com.kurocat.pointer-test"}'
open "src-tauri/target/debug/bundle/macos/当当.app"
~~~

调试版设置保存在 `~/Library/Application Support/kuro-cat-pet-debug/`。

### 打包 macOS 安装盘

~~~bash
npm run tauri:build -- --bundles dmg
~~~

默认安装盘对应当前 Rust 构建架构，输出到 `src-tauri/target/release/bundle/dmg/`。如需同时支持 Apple 芯片和 Intel Mac，可安装两种 Rust 目标并构建通用包。 [Tauri DMG 打包说明](https://v2.tauri.app/distribute/dmg/) · [Tauri 构建参数](https://v2.tauri.app/reference/cli/)

~~~bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run tauri:build -- --target universal-apple-darwin --bundles dmg
~~~

通用安装盘输出到 `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`。面向其他用户分发时，签名和公证流程见 [Tauri 的 macOS 签名文档](https://v2.tauri.app/distribute/sign/macos/)。

## 源码入口

| 路径 | 职责 |
| --- | --- |
| [src/main.ts](src/main.ts) | 桌宠互动、模式切换和对话气泡。 |
| [src/catEngine.ts](src/catEngine.ts) / [src/catEngine3d.ts](src/catEngine3d.ts) | 2D 和 3D 动画。 |
| [src/piano/](src/piano/) | 演奏、歌单和节奏音游。 |
| [src-tauri/src/](src-tauri/src/) | 桌面窗口、原生输入和本地设置。 |

## 许可证与致谢

当当沿用 [MIT 许可证](LICENSE)。感谢 [KuroCat 原项目及其贡献者](https://github.com/qianyiai/KuroCat) 提供桌宠、渲染和互动功能。钢琴音色的署名与授权信息见 [素材说明](src/assets/audio/piano/ATTRIBUTION.txt)。
