# Halide Darkroom

Adobe Photoshop（`24.4+`，Windows / macOS）胶片暗房插件，内置 **19 款预设胶卷风格**（含 **Azure 100VS / E100VS**、**Silky 800 / 炮塔 800**、Sunburst 200、Silky 400、Pastel 160、Vivid 100、AmberMax 400、Retro 200、Breeze 200、Emerald 400、Urban Neg 400、Cinema 250D、Tungsten 800T、Velvet 50、TrueChrome 100F、Chrome 100、Street 400 BW、Mono 400 BW、Silver 100 BW），支持分类筛选（**全部 / 彩负 / 电影 / 反转 / 黑白**）、横向暗盒滑动选择器、曝光标尺、冷暖色温/对比度/饱和度实时调节、细腻银盐颗粒、19 款专属胶片扫描黑边与边码、光晕/柔光/暗角控制与原图对比，可直接覆盖当前选中像素图层并保存参数快照。

## 直接安装（普通用户）

1. 前往本仓库 **Releases** 页面下载 `Halide-Darkroom-v1.3.0-Installer.zip` 并解压。
2. 无需安装 Creative Cloud Desktop 或开发者工具，直接双击安装：
   - **Windows**：双击 `双击我安装.bat`
   - **macOS**：双击 `双击我安装.command`
3. 重启 Photoshop，在顶部菜单 **增效工具 → Halide Darkroom** 打开面板。
4. 选中一个已解锁的普通像素图层，调整胶片与参数后点击 **「应用到当前图层」** 即可覆盖生效（可随时 `Ctrl+Z` / `Cmd+Z` 撤销）。

**卸载**：Windows 双击 `双击我卸载.bat`，macOS 双击 `双击我卸载.command`，重启 Photoshop 即可移除。

## 本地开发与构建

```bash
# 安装依赖
npm install

# 启动独立浏览器暗房预览（无需打开 Photoshop）
npm run dev:lab

# 类型检查与全量构建
npm run typecheck
npm run build

# 生成 .ccx 与 Win/macOS 一键双击安装包 (dist/Halide-Darkroom-安装包/)
npm run pack:all

# 运行自动化校验
npm run verify
```

详细说明见 [docs/INSTALL_AND_DEBUG.md](docs/INSTALL_AND_DEBUG.md)。
