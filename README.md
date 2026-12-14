# 摸鱼单词 · shanbei-moyu-desktop

> 工作摸鱼时间也能背单词 —— 一个为「上班间隙」打造的扇贝单词桌面客户端。

![screenshot](docs/images/study.png)

不想为了背 10 个单词打开手机或网页？摸鱼单词常驻系统托盘，**一张 400px 的小卡片**贴在屏幕角落，全局热键呼出、老板键瞬隐，窗口伪装成「备忘录」。学习进度实时同步回你的扇贝账号，手机上的打卡一样不少。

## 特性

- 🐟 **为摸鱼而生**：无边框迷你词卡、不占任务栏、窗口标题显示「备忘录」、关闭即缩到托盘
- ⌨️ **全局热键**：`Alt+Shift+B` 任意界面呼出/隐藏，`Esc` 瞬间隐藏（老板键）
- 📚 **完整学习流**：新词/复习、认识/不认识/拼写、答错的词像官方一样在轮末重现、自动发音
- 🔄 **进度同步**：与官方 Web 端逐字节同构的同步协议（真实抓包校准），做完手机上即可见打卡
- 📦 **绿色免安装**：单个 exe（~8MB），不写注册表、无安装痕迹，放 U 盘里都行
- 🪶 **轻量**：Tauri 2 + WebView2，无 Electron，内存占用与一个浏览器标签页相当

## 安装

**方式一：下载现成的 exe（推荐）**

到 [Releases](../../releases) 下载 `shanbei-moyu-desktop.exe`，双击运行。唯一依赖是 WebView2 运行时（Windows 10 1803+ 一般自带，Win11 必有）。

**方式二：从源码构建**

见下方「开发」一节。

## 使用

1. **登录（Cookie 导入）**：扇贝的登录接口带阿里云人机验证，桌面端过不去，所以用 Cookie——
   - 浏览器打开 `web.shanbay.com` 并登录
   - `F12` → `Network` → 刷新页面
   - 点任意 `apiv3.shanbay.com` 请求，复制请求头里 `Cookie:` 后面的整串
   - 粘贴进登录框导入（关键字段 `auth_token` + `csrftoken`，JWT 有效期数年，一次导入长期免登录）
2. **背单词**：新词先显示单词回想释义，复习词先显示释义回想单词
   - `Space` 显示答案 → `1` 认识 / `2` 不认识 / `3` 拼写
   - 每答 10 题自动同步一次进度，结束后再同步一次
3. **摸鱼快捷键**
   - `Alt+Shift+B`：全局显示/隐藏（老板键）
   - `Esc`：瞬间隐藏
   - 顶栏「钉」：切换窗口置顶

> Cookie 只保存在本机 `%APPDATA%\com.moyuwords.app\cookies.json`，不会上传到任何服务器（除扇贝官方 API 外本程序不发起任何网络请求）。

## 工作原理

学习接口的响应是自定义 `bays4` 加密（Base64 符号表随机重映射 + 自定义 PRNG），本项目内嵌了官方 Web 客户端使用的同一份解密脚本并做了回环测试。完整的协议逆向笔记见 [docs/protocol.md](docs/protocol.md)。

```
src/
├── bays4.js     # 响应解密器（官方脚本，回环测试覆盖）
├── api.js       # 接口封装：自动解密 data 字段
├── study.js     # 学习会话：队列、答题、同步载荷（官方语义对齐）
├── main.js      # UI 控制器：视图切换、词卡循环、老板键
└── index.html / styles.css
src-tauri/src/
├── api.rs       # reqwest + Cookie 持久化 + X-CSRFToken + 412 重试
└── lib.rs       # 托盘、全局热键、窗口管理
```

## 开发

环境：Node 20+、Rust（MSVC 工具链）、VS Build Tools（C++ 工作负载 + Windows SDK）、WebView2。

```bash
git clone https://github.com/shs928/shanbei-moyu-desktop.git
cd shanbei-moyu-desktop
npm install
```

**Windows 上用项目自带的脚本启动**（自动加载 MSVC 环境，避免 Git Bash 的 `link` 遮蔽问题）：

```bat
dev.cmd        :: 开发模式（热重载 + devtools）
build.cmd      :: release 构建 → src-tauri\target\release\shanbei-moyu-desktop.exe
cargo-build.cmd :: 仅 cargo debug 构建
```

在 CMD/PowerShell 里也可以直接 `npm run tauri dev`。国内网络建议给 cargo 配 [rsproxy](https://rsproxy.cn) 镜像。

```bash
npm test   # bays4 解密回环测试
```

调试工具（网络探测、CDP 驱动等）在 [tools/](tools/)，逆向笔记在 [docs/protocol.md](docs/protocol.md)。

## 免责声明

- 本项目为**个人学习用途**的非官方工具，与扇贝（南京贝湾信息科技有限公司）没有任何关联
- 仅复用扇贝官方 Web 客户端使用的公开接口，仅操作你自己的账号数据
- 使用第三方客户端理论上违反服务条款，由此产生的账号风险由使用者自行承担
- 请勿将其用于任何商业用途；如有官方要求，将停止分发

## License

[MIT](LICENSE) —— 其中 `src/bays4.js` 为扇贝官方 Web 客户端内嵌脚本的原始拷贝（互操作性目的），其权利归原作者所有。
