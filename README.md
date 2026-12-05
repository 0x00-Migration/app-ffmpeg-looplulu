# FFmpeg 媒体工坊 · Star Hunter

在 Dopame OS 上使用 FFmpeg 查看、转码和剪切本地视频。自带一段约 6 秒、带声音的测试视频，验收可以离线完成。

## 核心功能怎么验

| 清单项目 | 操作 | 可见结果 |
| --- | --- | --- |
| 打开视频并读取信息 | 点「使用内置视频」，或点「选择本机视频」选仓库里的 `public/sample.mp4` | 显示时长、分辨率、视频及音频编码 |
| 选另一种格式并实时显示进度 | 内置视频源为 MP4。在「输出格式」选 MOV，点「转换视频格式」并观察进度，完成后点「播放结果」 | 中间百分比持续更新，MOV 成品可以播放和保存 |
| 按起止时间剪切 | 起点填 1，终点填 3，点「剪出这一段」，完成后点「播放结果」 | 得到约 2 秒的 MP4 文件 |
| 提取音轨 | 点「提取 MP3」，完成后点「播放结果」或「保存结果」 | 得到可播放的 MP3 文件 |

内置视频的转码按源视频速度读入，便于观察实时进度。用户选取的普通文件以程序实际能达到的速度处理。

验收「数据不丢」时，先做完转码、剪切和提取音轨，再把「输出格式」切换为 MP4。完全退出应用再打开，界面会恢复源视频、输出格式和之前的三条结果。可在「最近处理结果」中逐条选择并播放，再使用同一个源视频完成第二轮处理。

## 新功能 · 转码前后对比

转换内置 MP4 为 MOV 后，展开「查看转码前后对比」。同一张表能看到两份实际文件的封装、编码、分辨率、时长、体积和体积变化比例。转换结果由 FFprobe 重新测量，便于确认封装或编码是否符合预期。

## 总管 AI

页面给文件选择、输出格式、起止时间、进度、播放和保存控件提供可读的名称。可交给总管以下任务：

> 打开 FFmpeg 媒体工坊，使用内置视频，读出视频时长、分辨率和编码。把它转为 MOV，读取中间进度并播放结果。再剪出第 1 秒到第 3 秒，随后提取原视频里的 MP3。

应用声明四个直接调用。允许省略 `sourceId`，此时使用当前选中的视频或内置样例。

```sh
acdev action ffmpeg-looplulu inspect_media '{"sourceId":"sample"}'
acdev action ffmpeg-looplulu convert_video '{"sourceId":"sample","format":"mov"}'
acdev action ffmpeg-looplulu trim_video '{"sourceId":"sample","start":1,"end":3}'
acdev action ffmpeg-looplulu extract_audio '{"sourceId":"sample"}'
```

## 上游、改动和打包

- 上游是 [FFmpeg 6.1.1](https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz)。随包使用 [ffmpeg-static b6.1.1](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1) 的 FFmpeg 和 FFprobe。对应构建的许可证与版本说明原样随包提供。
- 独立界面通过同源 API 请求 Bun 后端，后端直接调用随包的本地程序。没有现场需另行安装的服务，输入和输出都保存在 Dopame 应用数据目录。
- Linux x86_64 上运行 `bun install --frozen-lockfile`、`acdev check --platform linux`、`acdev build`。构建时联网下载经过校验的发行文件，安装后用内置样例离线运行。
- 拿到重新打包生成的应用后，直接在 Dopame 安装并打开「FFmpeg 媒体工坊」，无需另外安装 FFmpeg。界面面向 150 MB 以内、时长可读取的本机视频，支持 MP4、MOV、WebM、MKV、AVI 等常见封装。界面提供 MOV、MP4、WebM 转码、按时段剪出 MP4 和提取 MP3。WebM 预览取决于运行环境的解码支持，无法预览时可直接保存成品。
- 测试视频由 FFmpeg 测试图案和正弦波生成。开发使用 Codex 辅助。
