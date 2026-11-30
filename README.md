# LivePrompter · 直播提词器

面向直播场景的提词工作台：一边滚动提词，一边常驻监听语音；说到预设关键词（楼盘名 / 卖点）时，屏幕下方自动弹出对应话术。

内置本地离线识别（Vosk）与网页语音识别两套引擎，并针对「抖音直播伴侣 / OBS 独占麦克风」给出虚拟声卡解决方案。

- 作者 / 维护者：**马鹏翔**（GitHub：[@xiaoMa-067](https://github.com/xiaoMa-067)）
- 联系邮箱：2877308395@qq.com
- 当前版本：**v1.4.1**
- 技术栈：Electron + 原生 JavaScript + Node.js（零框架前端）

---

## 一、在线体验与下载

| 入口 | 地址 |
| --- | --- |
| 官网 | https://37mocpup0e8d6gvvnwj.traesite.cn |
| 安装包下载 | https://37mocpup0e8d6gvvnwj.traesite.cn/download |
| 图文操作手册 | https://37mocpup0e8d6gvvnwj.traesite.cn/manual.html |
| 用户协议与隐私政策 | https://37mocpup0e8d6gvvnwj.traesite.cn/legal.html |

> 仓库不包含 100MB+ 的安装包（`dist/` 已在 `.gitignore` 中忽略），请从官网下载 `LivePrompter-1.4.1.exe`，或按下方「本地开发」自行打包。

## 二、主要功能

- **提词滚动**：全屏提词、速度 / 字号 / 行距可调、镜像、当前行高亮、触屏手势。
- **语音弹窗**：常驻监听，命中关键词自动弹话术，带停留进度条与独立冷却时间。
- **粘贴导入（v1.4 新增）**：稿件库 → 粘贴导入，Ctrl+V 粘贴整段话术，自动按编号切条并从标题提取关键词，预览可逐条修改。
- **账号体系（v1.4 新增）**：登录 / 注册双标签；注册需主动勾选《用户协议》《隐私政策》；原有内测账号保留，可直接登录。
- **云端备份（v1.4 新增）**：注册账号后稿件默认自动上传，网络异常时退回本地保存，可在「更多 → 云端备份」随时关闭。
- **管理后台（v1.4 新增）**：`/admin.html` 查看注册账号、协议同意时间、最近上传与稿件内容，支持导出全部数据 JSON。
- **启动体验（v1.4.1）**：启动缓冲动画；本地服务固定端口，登录状态与稿件不再丢失。

## 三、目录结构

```
electron/
  main.js          主进程：固定端口本地 http 服务、窗口、麦克风权限、置顶、剪贴板
  preload.js       安全 IPC 桥
static-server.js   零依赖静态服务器（桌面端与浏览器调试共用）
server.js          浏览器调试入口
server-app.js      官网 + 注册/登录/云端备份 API + 管理后台（Node.js 20）
src/
  index.html       页面结构（工作台 / 稿件库 / 语音监听 / 提词页 / 设置）
  styles/main.css
  js/
    config.js      云端地址与版本号
    utils.js       通用工具、Toast
    auth.js        登录 / 注册 / 本地凭据缓存
    cloud.js       注册、登录、稿件自动备份（网络异常静默降级）
    store.js       本地持久化（localStorage，自动保存 + JSON 备份）
    parser.js      话术编号解析、标题拆关键词
    matcher.js     语音文本归一化匹配、冷却调度、触发日志
    speech.js      Web Speech 引擎
    asr-local.js   Vosk 离线引擎
    asr.js         引擎门面
    audio.js       音频设备枚举 + 实时电平
    prompter.js    滚动引擎、镜像、HUD
    ui.js          各视图渲染与交互
    app.js         装配、启动缓冲与快捷键
  vendor/
    vosk.js                 Vosk WASM 运行时
    vosk-model-cn.tar.gz    中文离线模型（约 42MB）
site/
  index.html       官网首页
  manual.html      图文操作手册
  legal.html       用户协议与隐私政策
  admin.html       管理后台
  styles.css
```

## 四、本地开发

需要 Node.js 18+（推荐 20）。

```bash
npm install
npm start        # 启动桌面客户端（Electron）
npm run serve    # 浏览器调试：http://localhost:5173
npm run serve:site  # 本地预览官网与后端：http://localhost:8000
npm run dist     # 打包免安装 exe，产物在 dist/
```

> 浏览器调试请通过 `http://localhost` 访问，不要直接双击 html。Chromium 只对 localhost / HTTPS 记住麦克风授权。

## 五、云端服务与部署

`server-app.js` 是一个零框架 Node.js 20 应用，同时提供官网静态页、安装包下载、注册 / 登录 / 稿件同步接口与管理后台，可直接部署到支持 Node.js 的云平台。

| 环境变量 | 说明 | 默认值 |
| --- | --- | --- |
| `PORT` | 监听端口 | `8000` |
| `MYSQL_URL` | MySQL 连接串（`mysql://user:pass@host:3306/db`），未配置时退回临时文件存储 | 空 |
| `ADMIN_ACCOUNT` | 管理后台账号 | `Mpxsdsg` |
| `ADMIN_PASSWORD` | 管理后台密码 | `123456` |
| `APP_SECRET` | 登录令牌签名密钥，生产环境务必修改 | 内置默认值 |
| `DOWNLOAD_FILE` | 安装包相对路径 | `downloads/LivePrompter-1.4.1.exe` |

接口一览：

```
POST /api/register     注册（需 agreed: true）
POST /api/login        登录
POST /api/sync         同步稿件与设置（Bearer Token）
POST /api/admin/login  管理后台登录
GET  /api/admin/users  注册用户列表
GET  /api/admin/user   用户稿件详情
GET  /api/admin/export 导出全部数据 JSON
GET  /api/health       健康检查
GET  /download         安装包下载（支持断点续传）
```

管理后台：`/admin.html`。

## 六、麦克风被直播软件独占怎么办

用虚拟声卡把麦克风信号复制一路给提词器，直播软件照常用真麦克风：

1. 安装 **VB-Audio Virtual Cable**（vb-audio.com/Cable），重启电脑。
2. 声音设置 → 录制 → 麦克风 → 属性 → **侦听** → 勾选「侦听此设备」，播放设备选 **CABLE Input**。
3. 系统会多出录音设备 **CABLE Output**，即麦克风副本。
4. 提词器「语音监听」页选择 **CABLE Output**，说话时音量条应跳动。
5. 直播软件继续使用真实麦克风。

若提示设备被占用：CABLE Output 属性 → 高级 → 取消「允许应用程序独占控制该设备」，再重启直播软件。

## 七、快捷键（提词界面）

| 键 | 作用 | 键 | 作用 |
| --- | --- | --- | --- |
| 空格 | 播放 / 暂停 | R | 复位重新开始 |
| ↑ / ↓ | 手动上翻 / 下翻 | F | 全屏 |
| ← / → | 减速 / 加速 | M | 水平镜像 |
| PageUp / PageDown | 大段翻动 | Shift+M | 垂直镜像 |
| + / - | 字号缩放 | E / Esc | 退出提词 |
| F5 | 开始提词 | | |

## 八、数据与隐私

- 麦克风音频不上传，语音识别全部在本机完成。
- 云端仅保存注册账号（密码加盐摘要）与用户主动同步的稿件文本。
- 可随时关闭自动上传或导出全部稿件；完整条款见官网 `/legal.html`。

## 九、许可证

MIT License，详见仓库中的 `LICENSE` 文件。

---

如果这个项目对你有帮助，欢迎 Star；使用中遇到问题可以提 Issue 或邮件联系 **马鹏翔**：2877308395@qq.com。
