# 服务器中文字体（勿提交字体文件）

排版与拖拽微调依赖本机字体度量。Windows 本机一般有宋体 / 黑体 / 雅黑 / 楷体 / 仿宋；Linux 服务器默认没有这些文件，会出现：

- 选楷体报「服务器未安装所选字体」
- 同一拖拽位置本地能过、线上报零交叉失败

## 推荐做法：把本机字体拷到本目录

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

装包后拖拽结果仍可能与 Windows 本地略有差异；要行为一致，优先拷贝上表中的 Windows 字体文件。
