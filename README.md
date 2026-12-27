# 耳语调音 · ASMR Comfort

戴耳机听 ASMR 时，一键把手机输出的频率曲线调到「刚刚好」的那一点。
触发音、舔耳 · 口腔音、人声、综合 · 沉浸、自定义，还有术力口 · 听歌、高清臻音 · 细节，
再配上 3D 环绕 · 空间——换一种听的内容，就换一条曲线。

一个 Android 全局调音工具：不改听歌 App 的设置、不装模块、不 Root、不联网、不登录、不收集数据。

- **展示页**：https://xinglight7.github.io/asmr-comfort/
- **直接下载 APK**：https://xinglight7.github.io/asmr-comfort/downloads/asmr-comfort.apk
- **最新 Release**：https://github.com/xinglight7/asmr-comfort/releases/tag/latest-apk

当前版本：**v1.3**（versionCode 4），包名 `com.dsh.asmr`，Android 9（API 28）及以上，targetSdk 33。

## 功能

- **七种模式（预设曲线）**：十个频段 32 Hz / 64 Hz / 125 Hz / 250 Hz / 500 Hz / 1 kHz / 2 kHz / 4 kHz / 8 kHz / 16 kHz
  - 触发音：敲击、刷麦、刮擦、捏泡泡；两头微抬、高频细节亮（8k +3、16k +2.5）
  - 舔耳 · 口腔音：提低频厚度（64–250 Hz +3~+4），削一点高频（8k −2、16k −3）
  - 人声：抬清晰度（1–2 kHz +2.5~+3），砍低频（32–64 Hz −3~−4）
  - 综合 · 沉浸：轻微「微笑曲线」，不偏科
  - 术力口 · 听歌（v1.1）：低频收干净（32–125 Hz −2~−0.5），人声区提亮（1–4 kHz +1.5~+2.5），高齿音收一点（8k +0.5、16k +1）
  - 高清臻音 · 细节（v1.3）：高频提亮（2k +2、4k +2.5、8k +3、16k +2.5），低频略收（32–125 Hz −1~−0.5）
  - 自定义：在曲线上拖动频段，或两侧 − / + 每次 0.5 dB；在任意预设上改动会自动切到「自定义」并保留其余频段
- **3D 环绕 · 空间（v1.2）**：系统 Virtualizer 虚拟环绕（开关 + 0–100% 强度）与系统 PresetReverb 预设混响（关闭 / 小房间 / 中厅 / 大音乐厅）
- **高清臻音的自动搭配（v1.3）**：选中时若还没开过环绕，会自动配 45% 3D 环绕 + 小房间混响并提示；已调过环绕则不覆盖；机型不支持时只切曲线
- **听感控制**：媒体音量（与音量键同步，显示百分比）、左右平衡（±100，偏的一边最多衰减 40 dB）、限幅器（默认开）、小声补偿（默认开，音量低于 60% 时把低频和高频补回来，满量约 +2 dB）
- **系统快捷**：勿扰模式（优先勿扰 / 全部恢复）、系统声音设置、通知栏常驻（「耳语调音 · 舒适音效运行中」，随时点「停止」）、耳机检测（外放提醒；蓝牙 LDAC / aptX 提示）
- **开启后的行为**：回到桌面 / 切到别的 App 调音继续；通知栏「停止」、关主开关或从最近任务划掉则停止并释放音效

## 使用方式

1. 安装 `asmr-comfort.apk`（Android 9+，允许安装未知来源应用）。
2. 打开 App，插好耳机（页面顶部会显示检测到的输出设备）。
3. 选一个模式，按自己口味拖曲线 / 调平衡 / 开 3D 环绕。
4. 点右上「开启」（Android 13+ 首次会问通知权限，允许后通知栏有「停止」）。
5. 切到听 ASMR 的 App 即可；不听了用通知栏「停止」或回到 App 关闭。

## 技术实现

- **全局调音**：`DynamicsProcessing` 挂在音频会话 0（全局输出混音）上——10 段 EQ + 输入增益（前级 / 左右平衡）+ 限幅器，帧长 20 ms。
  - 提升频段时自动降低前级（`-(最大提升 + 0.8) dB`），留出余量不削波。
  - 失败时退回旧版 `Equalizer`（按手机自带频段近似，左右平衡不可用）；再不行标记「全局调音不可用」。
- **环绕 / 混响**：`Virtualizer` + `PresetReverb`，同样挂在全局 session 0；机型不开放时标「不可用」，不假装生效。
- **保活**：前台服务 `ComfortService`（`FOREGROUND_SERVICE`），不播放声音、不需要麦克风。
- **界面**：`MainActivity` 是 WebView 容器，本地页面 `assets/index.html`（单文件 HTML + CSS + JS，无第三方依赖），通过 `JavascriptInterface`（`Native` / `AndroidBridge`）与原生调音核心交互；配置只存本机 `localStorage`。
- **权限**：`MODIFY_AUDIO_SETTINGS`、`FOREGROUND_SERVICE`、`POST_NOTIFICATIONS`（Android 13+）。
- **构建**：`build-apk.sh` 免 Gradle 构建（`aapt2` + `javac` + `d8` + `zipalign` + `apksigner`）。
- **CI**：`.github/workflows/build.yml`，push `main` / `v*` 标签 / 手动运行都会构建、校验签名与包信息、上传 artifact、更新 `latest-apk` Release，并把 APK 同步到 `docs/downloads/`（`[skip ci]`，不循环触发）。

## 本地构建

```bash
export KS_PATH=/path/to/keystore.jks   # 切勿提交到仓库
export KS_PASS=*** KEY_ALIAS=*** KEY_PASS=***
bash ./build-apk.sh
```

GitHub Actions 使用仓库 Secrets：`ASMR_KS_B64`（keystore 的 base64）、`ASMR_KS_PASS`、`ASMR_KEY_ALIAS`、`ASMR_KEY_PASS`。
未配置 `ASMR_KS_B64` 时工作流会直接失败，不会改用临时签名。

## 隐私边界

- 不申请网络权限、不联网、无账号、无统计 SDK、不录麦克风、不播放声音。
- 模式、曲线、音量、平衡、环绕等设置只存本机 WebView 的 `localStorage`（键 `asmr-comfort.v1`）。
- `AndroidManifest.xml` 里 `allowBackup="false"`、`fullBackupContent="false"`，不参与系统自动备份。
- 卸载 App 或清除数据会丢失本地设置。

## 已知限制

- 全局音效是 Android 的弃用但仍可用接口，机型 / ROM 差异很大；个别机型会拒绝，App 会明确显示「全局调音不可用」而不是假装生效。
- 蓝牙走 LDAC / aptX 时部分机型会绕过系统调音，切到 AAC / SBC 通常正常。
- 极少数机型 `DynamicsProcessing` 的左右平衡单声道增益不可用，App 会提示并退回整体前级。
- 网易云的「沉浸环绕声」「超清母带」「臻音全景声」「高清臻音」等是网易云自己的解码 / 算法（还要 SVIP），第三方 App 没法借用。这里的 3D 环绕是系统 Virtualizer + 预设混响，高清臻音是系统全局混音上的频响整形 + 自动搭配环绕——只能把已有的高频提亮，不能真正还原丢失的高频，也不能突破音源码率 / 采样率。
- 预设曲线是按常见 ASMR 素材的听感经验调的，不是万能，可以在任意模式基础上微调。

## 版本与更新说明

### v1.3（versionCode 4）— 当前版本

- 新增：「高清臻音 · 细节」模式（高频提亮：2k +2、4k +2.5、8k +3、16k +2.5；低频略收 32–125 Hz −1~−0.5）。
- 新增：选中「高清臻音」时若还没开过环绕，自动配 45% 3D 环绕 + 小房间混响并提示；已调过环绕不覆盖；机型不支持时只切曲线。

### v1.2（versionCode 3）

- 新增：「3D 环绕 · 空间」——系统 Virtualizer 虚拟环绕（开关 + 0–100% 强度）与系统 PresetReverb 预设混响（关闭 / 小房间 / 中厅 / 大音乐厅），全局生效并记住设置；不可用的机型标注不可用。

### v1.1（versionCode 2）

- 新增：「术力口 · 听歌」模式——低频收干净、人声区提亮、高齿音收一点；覆盖安装可保留原设置。

### v1.0（versionCode 1）

- 首个版本：DynamicsProcessing 全局 10 段 EQ（旧版 Equalizer 回退）、触发音 / 舔耳 · 口腔音 / 人声 / 综合 · 沉浸 / 自定义 五种模式、媒体音量、左右平衡、限幅器、小声补偿、勿扰模式、系统声音设置、通知栏常驻、耳机检测、深浅色主题。

## 目录

```
.
├── app/src/main/
│   ├── assets/index.html                  # 界面与逻辑（单文件）
│   ├── java/com/dsh/asmr/
│   │   ├── AudioCore.java                 # 调音核心（DynamicsProcessing / Equalizer / Virtualizer / PresetReverb）
│   │   ├── ComfortService.java            # 前台服务保活 + 通知栏「停止」
│   │   └── MainActivity.java              # WebView 容器与 JS 桥
│   ├── res/                               # 图标与主题
│   └── AndroidManifest.xml
├── build-apk.sh                           # 免 Gradle 构建脚本
├── tests/                                 # 页面逻辑测试与截图冒烟脚本
├── design/                                # 界面截图与图标原图
├── docs/                                  # GitHub Pages 展示页与下载产物
│   ├── index.html
│   ├── style.css
│   ├── assets/                            # 展示页配图（WebP）与图标
│   └── downloads/asmr-comfort.apk
└── .github/workflows/build.yml
```
