# 服务器中文字体（勿提交字体文件）

排版与拖拽微调依赖本机字体度量。Windows 本机一般有宋体 / 黑体 / 雅黑 / 楷体 / 仿宋；Linux 服务器默认没有这些文件，会出现：

- 选楷体报「服务器未安装所选字体」
- 同一拖拽位置本地能过、线上报零交叉失败

## 推荐部署：自动安装开源中文字体

后端镜像自动运行安装脚本，再从 Noto Serif CJK 合集中提取简体中文 SC 字体，避免默认选中日文字形；通过 FONT_PATH 指定该单字体文件，无需手动复制本机字体：

```bash
docker build -t semantic-sand-api .
docker run --rm -p 127.0.0.1:8000:8000 semantic-sand-api
```

此镜像只包含后端，默认用 `start_backend.py --no-reload` 启动 2 个 API 进程；前端及 HTTPS 代理需按现有部署方式配置。上面是临时验收命令，正式部署还需为账号等 SQLite 数据配置持久化，不要直接依赖容器可写层。进程数可用 `SEMANTIC_SAND_WORKERS` 调整。

非容器 Debian/Ubuntu 部署：先执行 `sudo bash deploy/install-fonts.sh`，再启动后端。安装脚本必须在实际服务器运行；GitHub CI 安装成功不代表服务器已经安装。

启动时检查默认字体文件可读取且包含必需中文字符；失败则停止启动并给出配置指引。`GET /api/fonts` 返回实际可加载字体，回退字体会显示为“实际字体（替代宋体/楷体等）”，不保证与 Windows 原字体外观一致。SVG 转路径、PDF 嵌入字体已配置。

若要本地与线上保持度量一致，两边须显式设置相同字体文件的 `FONT_PATH`；仅字号相同并不能保证相同排版。默认字号仍为10.5pt、线宽0.5pt。

## 使用已有字体文件

只复制你有权在目标环境使用的字体；不要把 Windows 字体直接公开提交或打包分发。默认镜像不复制 `fonts/` 中的字体二进制。

在 Windows 资源管理器打开 `C:\Windows\Fonts`，复制下列文件到仓库的 `fonts/`：

| 文件 | 界面选项 |
| --- | --- |
| `simsun.ttc` | 宋体 |
| `simhei.ttf` | 黑体 |
| `msyh.ttc` | 微软雅黑 |
| `simkai.ttf` | 楷体 |
| `simfang.ttf` | 仿宋 |

然后重启后端。也可用环境变量指定单一回退字体：

```bash
export FONT_PATH=/path/to/simsun.ttc
```

`fonts/` 下的 `*.ttc` / `*.ttf` / `*.otf` 已在 `.gitignore` 中，请勿把字体二进制提交进仓库。

## 备选：系统包（度量与 Windows 不完全一致）

```bash
# Debian / Ubuntu
sudo apt-get update
sudo apt-get install -y fonts-noto-cjk fonts-arphic-ukai fonts-arphic-uming
sudo fc-cache -fv

# 或运行仓库脚本
bash deploy/install-fonts.sh
```

装包后拖拽结果仍可能与 Windows 本地略有差异；要行为一致，应让两边使用同一份明确指定的字体文件。

## 本轮验证范围

本机已通过6项字体相关检查、真实Uvicorn启动/API字体检查，以及E-R和用例图共6份PNG/SVG/PDF真实渲染。PNG可解码且中文目视正常；SVG无text节点、使用路径；PDF包含FontFile2字体嵌入。验收图为本地临时产物，不入库。

当前机器未安装Docker，Linux容器构建、SC字体提取及线上渲染尚未实测。部署时必须实际构建镜像并检查启动日志和/api/fonts，不能把本机Windows宋体的渲染结果当成Linux通过。直接在Linux装系统包时，若也需要单独的SC字体文件，可在项目依赖安装后以有字体目录写权限的身份运行deploy/prepare-font.py，再将FONT_PATH指向生成的NotoSerifCJKsc-Regular.otf。
