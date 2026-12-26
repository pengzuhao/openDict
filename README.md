# OpenDict

**本地优先、开源、Mobile-First（支持 Capacitor 一键打包 iOS & Android）的雅思核心词学习应用**：融合雅思哥式高频分章背词与听写、精细 `vt.`/`vi.` 词性用法警示，以及 BYOK（自带密钥）AI 深度词义拆解、同义替换与情境故事 / 完形填空。

- **零账号、零订阅**：所有词库、复习记录与 AI 缓存均存储在本地 IndexedDB（Dexie），无需注册即可离线学习。
- **开箱即用**：内置 100 个雅思核心高频词（第 1–5 章）与精校离线 AI 示范内容，未配置 API Key 也可完整体验故事、新闻与词义拆解。
- **支持大词库扩展**：自带 CSV / TXT / JSON 预检（Dry-Run）导入向导，流畅承载 3,400+ 完整雅思核心词表。

---

## 30 秒快速开始

环境要求：Node.js 20+（推荐 22）与 `pnpm`。

```bash
pnpm install && pnpm dev
```

启动后在浏览器访问 `http://localhost:5173`。

### 在手机上通过局域网 Wi-Fi 直接体验

```bash
pnpm dev --host
```

终端会打印局域网 IP（如 `http://192.168.x.x:5173`），手机与电脑连接同一 Wi-Fi 后直接打开即可体验 Mobile-First 底部导航与触控交互。

---

## iOS & Android 原生应用打包（Capacitor 7）

OpenDict 使用相对资源路径（`base: './'`）与 `capacitor.config.ts`（`appId: com.opendict.app`），可直接封装为原生 App。

首次添加原生工程前，按需安装对应平台包（Mac 需 Xcode，Android 需 Android Studio）：

```bash
pnpm add @capacitor/ios @capacitor/android
```

核心 3 步构建并同步到原生工程：

```bash
pnpm build
pnpm cap:add:ios && pnpm cap:add:android
pnpm cap:sync
```

随后打开对应 IDE 运行真机或模拟器：

```bash
pnpm cap:open:ios      # 在 Xcode 中打开 iOS 工程
pnpm cap:open:android  # 在 Android Studio 中打开 Android 工程
```

> 后续修改前端代码后，只需执行 `pnpm cap:sync` 即可重新构建 `dist/` 并同步到已创建的 `ios/`、`android/` 目录。

---

## 核心特性

- **100 精校内置词 + 3,400+ 词库预检导入**：内置 5 个高频雅思主题章节（环境、科技、教育、政府、医疗），支持 CSV / TXT / JSON 拖拽或粘贴导入，导入前执行 Dry-Run 预检，自动识别重复词、章节区间、缺词性条目与行级报错。
- **精细 `vt.`/`vi.` 词性标签与用法警示**：区分及物动词（`vt.`）、不及物动词（`vi.`）及复合词性（`vt.&vi.`），高亮常考介词搭配与直加宾语陷阱，避免雅思写作与口语误用。
- **英音 / 美音双发音 + 离线兜底**：支持 UK / US 切换与自动朗读，在线词典音频不可达时无缝回退至浏览器 Web Speech API。
- **BYOK AI 引擎 + 版本锁定缓存**：
  - 支持 **OpenAI 兼容接口**（OpenAI / DeepSeek / OpenRouter / 硅基流动）、**Google Gemini**、以及免密钥的本地 **Ollama**（`http://127.0.0.1:11434/v1`）。
  - 所有 AI 生成结果（词源拆解、Band 7/8 同义替换、章节短篇、双语新闻、跨章连载）按版本持久化至本地缓存，支持「锁定满意版本」与多版本切换，避免重复消耗 Token。
  - 内置离线精校示范，零配置也可即刻体验完整 AI 学习流。
- **多模式练习与 SM-2 间隔重复**：
  - **AI 语境工坊**：章节故事、雅思新闻与跨章连载支持一键转为 **完形填空（Cloze）**。
  - **听写与反向回忆**：内置音频听写（Dictation）与释义 / 同义替换反向回忆（Reverse Recall），错词自动收拢至生词本。
  - **今日学习队列**：基于 SM-2 算法自动安排到期复习与新词，桌面端支持快捷键（`Space` 显示释义、`1`/`2`/`3` 分别标记忘记/模糊/认识、`a` 朗读发音）。
- **本地存储与隐私优先备份**：数据保存在浏览器 IndexedDB；导出 JSON 全量备份时**默认自动剥离 API Key**（仅在手动勾选时包含），并支持一键导出 CSV 词表。

---

## 词库导入格式速查

项目 `examples/` 目录提供可直接导入测试的样本文件：

### 1. CSV（[`examples/ielts-sample.csv`](examples/ielts-sample.csv)）

标准 RFC 4180 CSV，首行为字段名（`word` 与 `meaning` 为核心字段，其余可选）：

```csv
word,pos,meaning,englishDef,pattern,collocations,example,uk,us,chapter,isHighFreq,topics
adapt,vt.&vi.,"使适应，改编 (to); 适应新环境","to adjust to new conditions or modify for a new use","vt. + sth. / vi. + to sth.","adapt to climate change; adapt quickly","Coastal towns must adapt to rising sea levels over the coming decades.",/əˈdæpt/,/əˈdæpt/,6,true,environment;society
allocate,vt.,"分配，划拨（资金或时间）","to distribute resources or duties for a specific purpose","vt. + funds to sth.","allocate resources; budget allocation","Universities should allocate more funding to open-access laboratories.",/ˈæləkeɪt/,/ˈæləkeɪt/,4,true,government;economy
```

### 2. TXT（[`examples/ielts-sample.txt`](examples/ielts-sample.txt)）

支持 Tab 分隔、竖线 `|` 分隔或行内词性解析，以 `#` 开头的注释行会自动忽略：

```text
# Tab 分隔：单词 <Tab> 词性 <Tab> 中文释义 <Tab> 例句（可选）
bolster	vt.	加强，支撑，巩固	Public investment can bolster regional employment during recessions.

# 竖线分隔：单词 | 词性 | 中文释义 | 例句（可选）
endorse | vt. | 公开赞同，背书 | Medical associations endorsed the new school nutrition guidelines.
```

### 3. JSON 全量备份

在应用「设置 → 数据导入与备份」中导出的 `.json` 文件包含词库、SM-2 复习进度、生词本、AI 版本缓存与测验记录，可直接在新设备导入恢复。

---

## 验证与开发命令

本地一键质量门禁（依次运行 TypeScript 严格检查、Vitest 单元测试、Vite 生产构建与 `./assets/` 相对路径检查、Playwright 移动端 390×844 + 桌面端 1280×800 双视口 E2E）：

```bash
./scripts/verify.sh
```

快速模式（跳过 Playwright E2E，适合日常开发迭代）：

```bash
./scripts/verify.sh --fast
```

常用单项命令：

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动本地开发服务器（`http://localhost:5173`） |
| `pnpm typecheck` | 运行 `tsc --noEmit` 类型检查 |
| `pnpm test:unit` | 运行 Vitest 单元测试与大词库性能测试 |
| `pnpm build` | 构建生产包到 `dist/` |
| `pnpm test:e2e` | 运行 Playwright 双视口 E2E 测试（需先执行 `pnpm build`） |

---

## 常见问题与排查

### 1. 浏览器直连 Ollama 或自建 AI 接口报 CORS / 网络错误

浏览器出于安全策略会拦截跨域请求。使用本地 Ollama 时，需允许前端来源（如 `http://localhost:5173`）跨域访问：

```bash
OLLAMA_ORIGINS="*" ollama serve
```

若使用第三方中转或企业内网接口，请确认目标服务响应头包含 `Access-Control-Allow-Origin`，或使用支持浏览器 CORS 的 OpenAI 兼容网关 / Capacitor 原生打包运行。

### 2. iOS Safari 清理缓存导致学习进度丢失

iOS Safari 可能会在设备存储紧张或长期未访问时回收 PWA / 网页的 IndexedDB 数据。建议：
- 定期在「设置」中点击导出 **JSON 全量备份**（默认不含 API Key，可放心存至 iCloud / 备忘录 / Git 私有仓）；
- 如长期在 iPhone 上使用，推荐通过上方 Capacitor 步骤打包为原生 iOS App，或使用桌面浏览器定期同步备份文件。

### 3. 首次运行 Playwright E2E 提示缺少 Chromium

在本地首次执行 `./scripts/verify.sh` 前，如尚未安装 Playwright 浏览器内核，可执行：

```bash
pnpm exec playwright install chromium
```

---

## 项目结构

```text
openDict/
├── src/
│   ├── core/          # SM-2 复习算法、vt./vi. 词性解析、导入导出、BYOK AI 客户端与完形填空引擎
│   ├── data/          # 100 个内置雅思高频词与离线精校 AI 示范缓存
│   ├── db/            # Dexie IndexedDB 数据库定义与初始化种子
│   ├── components/    # 单词卡、音频朗读、AI 版本控制、导入向导与测验面板
│   └── pages/         # 今日学习、章节词表、生词本、AI 语境工坊、设置页
├── examples/          # CSV / TXT 示例词表
├── scripts/verify.sh  # 四重自动化验收脚本
├── tests/             # Vitest 单元测试与 Playwright 双视口 E2E 测试
└── capacitor.config.ts
```

---

## 开源协议

基于 [MIT License](LICENSE) 开源。
