# Halide Darkroom — 安装与使用指南

本指南介绍如何在 **Windows** 与 **macOS** 平台的 **Adobe Photoshop 24.4+** 中一键安装、加载与使用 **Halide Darkroom** 胶片模拟面板。

---

## 1. 环境要求

| 项目 | 最低要求 |
| :--- | :--- |
| **Adobe Photoshop** | `24.4.0` 及以上（仅需安装 Photoshop 本体，支持 RGB 8 位/通道 与 16 位/通道 文档） |
| **Node.js** | `18.18+` / `20+`（仅从源码重新构建安装包时需要，普通用户无需安装） |

---

## 2. 一键双击安装（推荐，仅需 Photoshop 本体）

无需安装 Creative Cloud Desktop、无需安装 UXP Developer Tool、无需配置任何开发环境，打开 `dist/Halide-Darkroom-安装包/` 文件夹直接双击对应系统的单文件安装器即可自动将插件植入 Photoshop 的 `Plug-ins/HalideDarkroom/` 目录：

- **Windows**：双击 `dist/Halide-Darkroom-安装包/双击我安装.bat`
  - 自动从注册表、运行中的 Photoshop 进程以及各盘符常见路径查找本机所有 Photoshop 安装目录；
  - 若未自动检测到，会弹出目录选择窗口供手动指定 Photoshop 安装文件夹；
  - 若目标 `Plug-ins` 目录需要管理员权限，会自动弹出 UAC 授权提示。
- **macOS**：双击 `dist/Halide-Darkroom-安装包/双击我安装.command`
  - 自动扫描 `/Applications/Adobe Photoshop *` 安装目录（未检测到时弹出文件夹选择框，写入需要权限时弹出系统授权框）。

安装完成后，启动（或完全重启）Photoshop，在顶部菜单栏选择：

**增效工具 (Plugins) → Halide Darkroom → Halide Darkroom**

即可打开暗房面板。

### 一键卸载

- **Windows**：双击 `dist/Halide-Darkroom-安装包/双击我卸载.bat`
- **macOS**：双击 `dist/Halide-Darkroom-安装包/双击我卸载.command`

卸载后重启 Photoshop 即可完全移除插件。

---

## 3. 备选安装方式（`.ccx` / 开发者工具）

- **通过 `.ccx` 安装**：若电脑已安装 Adobe Creative Cloud Desktop，也可直接双击 `dist/halide-darkroom.ccx` 安装。
- **开发调试加载**：使用 Adobe UXP Developer Tool（UDT）点击 **Add Plugin...** 选择 `dist/uxp-plugin/manifest.json`，再点击 **Load**（或 **Load & Watch**）。

---

## 4. 从源码构建安装包

在项目目录 `halide-darkroom/` 下运行：

```bash
# 安装依赖
npm install

# 启动独立浏览器暗房预览（无需打开 Photoshop）
npm run dev:lab

# 构建 Photoshop 插件目录 (dist/uxp-plugin/)
npm run build:uxp

# 生成 .ccx 与 Win/macOS 独立版一键双击安装/卸载器 (dist/)
npm run pack:all
```

---

## 5. 使用流程

1. 在 Photoshop 中打开一张 **RGB** 图像（8 位或 16 位/通道），并在图层面板中选中需要处理的**普通像素图层**。
   - 若选中的是已锁定的背景图层，请先点击图层右侧的锁图标解锁。
   - 若选中的是智能对象、调整图层或文字层，请先将其栅格化或切换至目标像素图层。
2. 在 Halide Darkroom 面板中：
   - **选择胶卷**：在底部横向胶卷暗盒栏通过分类筛选（**全部 / 彩负 / 电影 / 反转 / 黑白**）与滚轮/左右箭头浏览切换 19 款预设胶卷风格（含 Azure 100VS、Silky 800 / 炮塔 800 等）。
   - **调整曝光 (EV)**：拖动或滚动曝光标尺（`-3.0` ~ `+3.0 EV`），双击归零。
   - **精细暗房控制**：按需展开 **显影**、**光学**、**颗粒** 抽屉微调冷暖色温、对比度、饱和度、迫冲/迫降、高光柔化、暗部黑位、光晕、柔光、暗角、镜头柔化、细腻银盐颗粒、画幅比例（135 / 半格 / 120）以及胶片扫描黑边与专属边码。
   - **原图对比与构图框线**：按住对比按钮（或 `Space` / `\` 键）查看原图；点击分屏按钮拖动中线左右对比。
3. 点击主按钮 **「应用到当前图层」**，插件会以全分辨率渲染并**直接覆盖当前选中图层**。整个过程在历史记录中合并为单一撤销步骤，可随时 `Ctrl+Z` / `Cmd+Z` 撤回。
4. **参数回读**：应用完成后，当前图层的配方参数会自动保存在 PSD/PSB 文件中。下次重新选中该图层时，面板会自动恢复上次的参数设置。

---

## 6. 常见问题排查

| 现象 | 原因与解决方法 |
| :--- | :--- |
| **双击 `.bat` 后没有找到 Photoshop** | 请在弹出的文件夹选择窗口中手动选择包含 `Photoshop.exe` 的安装目录（例如 `D:\Adobe\Adobe Photoshop 2024`）。 |
| **提示 macOS “无法打开，因为来自身份不明的开发者”** | 右键点击 `.command` 文件 → 选择 **打开** → 再次确认打开；或在终端运行 `bash dist/Halide-Darkroom-安装包/双击我安装.command`。 |
| **安装后重启 Photoshop 仍看不到插件** | 确认 Photoshop 版本 ≥ `24.4.0`，并检查 `<Photoshop 安装目录>/Plug-ins/HalideDarkroom/manifest.json` 是否存在。 |
| **提示“不支持 32 位文档”或“非 RGB 模式”** | 请在 Photoshop 菜单 **图像 → 模式** 中将文档转换为 **RGB 颜色（8 位/通道 或 16 位/通道）**。 |
| **提示“背景图层或已锁定” / “不是普通像素图层”** | 请先解锁背景图层，或对智能对象/文字/调整图层执行栅格化，再选中该图层点击应用。 |
| **点击「应用到当前图层」无响应** | 请先按 `Enter` 或 `Esc` 退出 Photoshop 当前的裁剪、文字编辑或自由变换状态，再重试。 |
