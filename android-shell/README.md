# Float 小手机 · 安卓壳（FloatShell）

一个极薄的安卓 App 壳：全屏 WebView 直接加载你自己的线上站点，外加一个**不依赖 Google 服务**的
离线推送长连接。目标用户：安卓机上收不到 Web Push 的用户
（国行机无 GMS、或所在网络到不了 Google 推送服务器）。

## 它解决什么

| 能力 | 网页版（安卓 Chrome） | 安卓壳 |
| --- | --- | --- |
| 页面功能 | ✅ | ✅ 完全一致（加载同一网页） |
| 离线推送 | 依赖 FCM（需 GMS + 能连 Google） | ✅ 自建 Supabase Realtime 长连接，无 GMS 也能收 |
| 网页更新 | 自动 | ✅ 同样自动（壳只是浏览器，部署即生效） |

推送链路：`push-generate` 边缘函数生成完离线消息后，除了发 Web Push，
还会向 Supabase Realtime 的个人频道 `shellpush:<userId>` 广播一份；
壳内前台服务保持一条 WebSocket 长连接订阅该频道，收到即弹系统通知。
设置页的「测试」按钮走同一条链路，可直接验证。

## 一键构建（GitHub Actions）

仓库已带工作流 `.github/workflows/android-shell.yml`：

1. 默认加载 `https://velvety-crostata-c3e4cf.netlify.app/`。如果以后更换域名，
   可在仓库 **Settings → Secrets and variables → Actions → Variables** 设置
   `SHELL_SITE_URL`，或手动运行工作流时填写 `site_url` 覆盖默认值。
2. GitHub 仓库页 → **Actions** → **Build Android Shell APK** → **Run workflow**。
   （改动 `android-shell/**` 并推到 `main` 或 `my-own-version` 也会自动触发。）
3. 工作流会生成递增版本号、用固定密钥签名 APK，并将其发布到 GitHub **Releases**。安装新版后，App 会定期检查发布版本；发现更新时在 App 内提示，确认后下载并交给 Android 系统安装。

### 固定签名密钥（必需）

Android 只允许同一签名密钥的 APK 覆盖安装。**如果要更新当前已安装的 Android Studio/Gradle Debug APK，不要新建密钥库**，必须复用当初构建它的那台电脑上的 debug keystore。默认位置是 `%USERPROFILE%\.android\debug.keystore`；标准默认值为 alias `androiddebugkey`，keystore 密码和 key 密码均为 `android`。若构建时用了自定义签名，则必须使用那份原始 keystore 及其原凭据。

**当前这份旧 APK 的历史记录显示它来自 GitHub Actions 的 `float-shell-debug` Artifact。** Actions 临时构建机生成的 debug keystore 不会随 APK 一起保存；若当时没有另行导出并保管该 keystore，就无法让新签名 APK 覆盖这份旧包。附件 APK 中的证书指纹不能还原私钥。不要把新的固定密钥误认为与这份旧包相同。

可在原构建电脑的 PowerShell 检查并生成 Base64（只在本机操作，不要把文件或输出发到聊天中）：

```powershell
$debugKey = "$env:USERPROFILE\.android\debug.keystore"
Test-Path $debugKey
[Convert]::ToBase64String([IO.File]::ReadAllBytes($debugKey))
```

只有全新安装、且不需要覆盖已有 APK 时，才按下面命令生成一份新的固定密钥库：

```bash
keytool -genkeypair -v -keystore shell.keystore -alias floatshell \
  -keyalg RSA -keysize 2048 -validity 10000
```

Windows PowerShell 可用下面的命令生成 Secret 所需的 Base64：

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("shell.keystore"))
```

在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加四项：

| Secret | 内容 |
| --- | --- |
| `SHELL_KEYSTORE_BASE64` | 上面 base64 输出 |
| `SHELL_KEYSTORE_PASSWORD` | 密钥库密码 |
| `SHELL_KEY_ALIAS` | `floatshell`（或你起的别名） |
| `SHELL_KEY_PASSWORD` | 密钥密码 |

每次工作流构建都会使用这同一密钥签名并递增 `versionCode`。未配置密钥时工作流会失败，不会发布不可升级的 APK。不要把 keystore、密码或 Base64 内容提交到 Git。

### 旧版 APK 的签名迁移

更新器会在安装前校验包名、版本号和签名。复用旧 APK 的原始签名密钥时，新版可直接覆盖安装并保留应用数据，无需删除旧版。签名不一致时会停止安装并保留当前 APK 及其数据，不会自动卸载或清除数据。若原签名密钥已经丢失，Android 不允许新签名覆盖，任何更新器都无法绕过；此时必须保留旧版并先迁移/备份数据。

## 安装与首次设置

1. 把 APK 传到手机（微信文件传输助手 / 网盘 / 数据线均可），点开安装，
   系统提示「未知来源」时允许本次安装。
2. 打开 App → 正常登录账号。
3. 允许**通知权限**（首次启动会弹）。
4. 保活（收推送的关键，尤其国产 ROM）：
   - 系统设置里把「小手机」加入**电池优化白名单 / 无限制后台**；
   - 允许**自启动**（小米/华为/OPPO/vivo 在各自的手机管家里）;
   - 最近任务里把它**锁定**（下拉卡片 → 锁），避免一键清理杀掉。
5. 通知栏会有一条「小手机 · 后台连接」的常驻小通知——这是长连接保活的
   代价。不想看到可以长按它 → 把「后台连接」这个通知渠道关掉显示，
   **不要关「角色消息」渠道**。

设置 → 离线推送里点「测试」：杀掉后台，约 6 秒后应收到系统通知即为连通。

## 数据存放与迁移

壳内网页数据（聊天记录、角色等）存在 App 自己的 WebView 沙箱里，
和手机浏览器**不互通**。从浏览器搬家：

- 浏览器里 设置 → 数据管理 → **导出备份**，壳里同一入口**导入**；
- 或两边都登录同一账号，用**云端备份**过渡。

卸载 App 会清掉壳内数据，卸载前记得先导出或云备份。

## 更新模型

- **网页功能更新**：零成本。壳加载的是线上站点，Netlify 一部署，壳里即刻生效。
- **APK 更新**：改动 `android-shell/**` 后，Actions 自动构建并发布 GitHub Release。固定签名 APK 的版本检查会在 App 启动或回到前台时运行（间隔最多 6 小时）；用户确认后由 Android 系统执行覆盖安装，应用数据保持不变。首次安装更新可能需要在系统设置中允许 Float 安装未知来源应用。

## 实现速览

```
android-shell/
├── app/src/main/java/app/floatphone/shell/
│   ├── MainActivity.kt   # 全屏 WebView：站内导航/外链/文件选择/下载/返回键
│   ├── PushService.kt    # 前台服务：借 WebView Cookie 取配置 → WS 长连接订阅 shellpush:<userId>
│   └── BootReceiver.kt   # 开机自启
└── ...gradle 工程
```

- 壳的 UA 追加了 ` FloatShell/<版本>`，网页可借 `window.AndroidShell`
  或 UA 识别壳环境；桥上有 `getVersion()` / `openAppSettings()` /
  `requestIgnoreBatteryOptimization()` 三个方法。
- 推送服务首次连上后会向站点注册一条合成订阅（endpoint `shell:<userId>`），
  用途是让离线消息排期的「账号已订阅」门控放行；服务端对它只做
  Realtime 广播，不做 Web Push 投递。
- 壳内设置页的「离线推送」开关由壳自动接管（显示为已开启且不可关），
  Web Push 在 WebView 里本来就不可用。

## 服务端前提

- Supabase 项目已按 `docs/push-supabase.sql` 配好离线推送（pg_cron + 边缘函数）。
- `supabase/functions/push-generate/index.ts` 需要是包含 shellpush 广播的最新版
  （改动后需重新部署边缘函数）。
- Realtime 广播用 service key 直接调 HTTP API，无需额外建表或改配置。
