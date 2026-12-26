# OpenDict

**本地优先、开源、Mobile-First（支持 PWA 离线主屏安装与 Capacitor 7 一键打包 iOS & Android）的雅思核心词学习应用**：围绕 **20 词分章两阶段学习闭环**、**9 项标准单词属性**、**AI 抽查计划**、**章末双故事 / 已学全局故事与完形填空**，以及**后台三源交叉校验词库发布台**打造完整的个人词汇工作流。

> **📱 iPhone / Android 一键离线使用（推荐 PWA 安装）**
>
> 直接打开在线版：**<https://pengzuhao.github.io/openDict/>**
>
> - **iPhone / iPad（Safari 2 步安装）**：
>   1. 使用 **Safari** 打开 `https://pengzuhao.github.io/openDict/`，点击底部工具栏的 **「分享」** 按钮（带向上箭头的方框）；
>   2. 向下滑动点击 **「添加到主屏幕」** → 右上角 **「添加」**，即可像原生 App 一样从桌面全屏启动并离线背词。
>   - 详细图文操作、AI 私密激活、数据防丢与云同步恢复请见：[iPhone 完整使用指南（docs/IPHONE_USER_GUIDE.md）](./docs/IPHONE_USER_GUIDE.md)
> - **Android（Chrome / Edge）**：打开链接后点击页面顶部的 **「安装到桌面」** 提示，或浏览器菜单中的 **「安装应用」** 即可。

- **零账号、零订阅**：词库、学习进度、生词本与 AI 缓存全部存储在本地 IndexedDB（Dexie），无需注册即可离线学习。
- **开箱即用**：内置 100 个精校雅思核心词（5 章 × 20 词）与离线 AI 示范内容，未配置 API Key 也可完整体验学习、故事与抽查流程。
- **可扩展词库体系**：支持 CSV / TXT / JSON 预检（Dry-Run）批量导入 3,400+ 词表，也支持通过后台发布台按 20 词/章持续扩充标准词条。

---

## 30 秒快速开始

环境要求：Node.js 20+（推荐 22）与 `pnpm`。

```bash
pnpm install && pnpm dev
```

启动后在浏览器访问 `http://localhost:5173`。如需一键后台启停（支持手机局域网直连，日志自动写入 `.run/vite.log`）：

```bash
./scripts/start.sh   # 启动本地服务（默认 0.0.0.0:5173，可通过 PORT=5174 覆盖）
./scripts/stop.sh    # 优雅停止本地服务
```

### 在手机上通过局域网 Wi-Fi 直接体验

```bash
pnpm dev --host
```

终端会打印局域网地址（如 `http://192.168.x.x:5173`），手机与电脑连接同一 Wi-Fi 后直接打开即可体验 Mobile-First 底部导航与触控交互。

---

## 核心特性（V1）

### 1. 两阶段学习闭环（章节学习 → 生词本二次分级）

- **阶段一 · 20 词章节学习**：词库按 **20 词/章** 组织；学习时逐词完成精学，支持一键点击「**加入生词本**」收拢重点词，并通过「**已学习**」推进章节完成度。
- **阶段二 · 生词本复习与二次标记**：生词本内置 SM-2 间隔重复调度，复习时进行二次记忆评级——「**忘记 / 模糊 / 认识**」，自动计算下次复习间隔；桌面端支持快捷键（`Space` 展开释义、`1`/`2`/`3` 评级、`a` 朗读发音）。

### 2. 9 项标准单词属性

每张单词卡与词条详情页统一呈现 9 项标准结构化字段：

| # | 属性 | 说明 |
| --- | --- | --- |
| 1 | 单词字母组成 | 音节 / 词根词缀拆分展示，辅助拼写记忆 |
| 2 | 英音 / 美音发音 | UK / US 音标与双口音朗读，离线自动回退至 Web Speech API |
| 3 | 精细词性 | 覆盖 `vt.` / `vi.` / `n.` / `adj.` / `adv.` / `prep.`，高亮及物/不及物搭配警示 |
| 4 | 词频分级 | **低（Low）/ 中（Medium）/ 高（High）** 三档词频徽章 |
| 5 | 释义 | 按词性分组的中文释义与英文释义 |
| 6 | 高频词组 | 雅思写作与口语常用固定搭配与释义 |
| 7 | 例句用法 | 语境例句及中文翻译，强化真实用法迁移 |
| 8 | 词性派生 | 同族派生词列表，支持逐词点按发音 |
| 9 | AI 释义 | 词源拆解、同义替换与易错辨析，支持多版本切换与版本锁定缓存 |

### 3. AI 抽查计划（3 大主动回忆模式）

在「故事与抽查 → AI 抽查计划」中，系统结合已学章节与生词本自动编排抽查任务，覆盖 3 种模式：

- **听音拼写（Audio-to-Spelling）**：播放英/美音发音，拼写目标单词；
- **看英释义（English-to-Meaning）**：根据英文单词完成词义辨析与回忆；
- **看义拼写（Meaning-to-Spelling）**：根据中文释义与语境提示反向拼写英文单词。

抽查中的错词会自动回流至生词本，形成「学习 → 抽查 → 错词巩固」闭环。

### 4. 章末双 AI 故事 + 已学全局故事与完形填空

- **章末双故事**：完成或进入任意 20 词章节后，可生成两类专属语境阅读——**用法串联故事（Usage-Linked Story）**（围绕本章节词组与 `vt.`/`vi.` 用法串联）与**时事新闻故事（Current-Affairs Story）**（贴近雅思阅读与写作语境）。
- **已学全局故事（Learned-Chapters Global Story）**：聚合所有已学章节核心词生成跨章节连贯故事，持续激活长时记忆。
- **一键完形填空（Cloze）与版本锁定**：上述故事均支持一键转为完形填空测试，并按版本持久化到 IndexedDB，支持锁定满意版本避免重复消耗 Token。

### 5. 后台词库发布台（Admin Word Publishing Console）

通过顶部栏入口进入「后台词库发布台」，提供端到端词条采集、校验与编章能力：

- **持久化总开关（默认关闭）**：GitHub 开源词库检索功能提供持久化开关且**默认 OFF**，避免未经授权的外网请求；开启后通过本地 Vite 中间件（`server/publishPipelinePlugin.ts`）代理检索候选词。
- **三源交叉校验**：自动并行查询 **Free Dictionary**、**Wiktionary** 与 **Datamuse** 三个公开词典数据源，比对音标、词性、释义与例句并输出一致性结论。
- **9 属性可视化编辑器 + 20 词编章发布**：逐项补全与审核 9 项标准单词属性，满编或按组整理后以 **20 词/章** 规格一键发布至本地词库。

### 6. BYOK AI 主备自动容灾路由与可吊销私密激活链接（v3）

- **主备自动容灾路由与按厂商独立保存密钥（零服务器、大陆直连）**：内置一键预设（推荐主通道 **魔搭 ModelScope `Qwen/Qwen3.8-Flash-Next`** + 备用通道 **魔搭备选 `deepseek-ai/DeepSeek-V4.1-Flash` 或 百度千帆 `ernie-5.5-flash-preview`**，同时支持 DeepSeek、Google Gemini 与本地免密 **Ollama**）。每个厂商独立保存各自的 API Key（已存厂商亮绿点、切换自动回填互不覆盖）；开启「限额/故障自动切换备用通道」后，主通道遇到 `429` 限额、`5xx` 或超时时浏览器自动无缝切至备用通道，并支持独立测试主/备连通性。
- **v3 可吊销永久私密激活链接（`#cfg=`）与管理列表**：在「设置 → BYOK AI 模型配置」点击「**生成私密激活链接**」，默认自动生成 **12 位高熵随机强口令**（最低要求 8 位），通过 **PBKDF2-SHA256（60 万轮）+ AES-256-GCM 29 字节头部 AAD 绑定**在浏览器本地加密编码进 URL `#cfg=` 片段（`#` 井号后的内容绝不发给服务器，且默认**不勾选** GitHub 私有云同步以防分享好友时误传个人进度）。所有已签发链接均记录在「**已签发激活链接管理**」卡片中，支持备注识别与随时一键「**吊销失效 / 恢复生效**」——开启在线吊销清单后，仅将不含任何密钥的随机 `inv_*` 编号同步至公开 `opendict-revocations.json` Gist，未解锁链接会被立即拦截，已激活设备下次联网启动也会自动清除共享密钥。
- **生产严格 CSP 与隐私优先备份**：生产构建自动注入零内联脚本的严格 **Content Security Policy (CSP)**；支持 CSV 导出与 JSON 全量备份，导出 JSON 时**默认自动剥离全部厂商的 API Key（含主通道、备用通道及按厂商密钥库）以及 GitHub Token**（仅在手动勾选时包含）。

### 7. GitHub 私有 Secret Gist 云同步（$0 免费 · 换机/清缓存防丢）

- **零自建服务器、仅自己可见**：在「设置管理 → GitHub 私有 Gist 云同步」中填入仅勾选 `gist` 权限的 GitHub Personal Access Token (classic)，即可将词库、章节初学状态、生词本二次标记、SRS 进度、AI 缓存与抽查计划双向同步至严格私有的 Secret Gist（`public: false`）。
- **绝对不上传密钥**：同步文件 `opendict-sync.json` 在上传前强制剔除所有 AI API Key 与 GitHub Token；采用基于时间戳的智能合并策略，避免多设备切换时覆盖更新的本地进度。
- **持久化存储与无感自动同步**：启动时自动调用 `navigator.storage.persist()` 申请系统持久存储保护；开启自动同步后，背词完成 4 秒防抖静默同步，并在切后台（`visibilitychange`）时自动保底同步。
- **v3 `#cfg=` 换机一键恢复**：生成加密激活链接时，发给朋友默认不勾选云同步；同步给自己的新手机时勾选「同时打包我的 GitHub 私有云同步」，解锁后直接点击「**立即从云端拉回全部数据**」，30 秒完成配置 + 进度全量迁移。

---

## iOS & Android 原生应用打包（Capacitor 7）

OpenDict 使用相对资源路径（`base: './'`）与 `capacitor.config.ts`（`appId: com.opendict.app`），可直接封装为原生 App。

首次添加原生工程前，按需安装对应平台包（Mac 需 Xcode，Android 需 Android Studio）：

```bash
pnpm add @capacitor/ios @capacitor/android
```

构建并同步到原生工程：

```bash
pnpm build
pnpm cap:add:ios && pnpm cap:add:android
pnpm cap:sync
```

打开原生 IDE 运行真机或模拟器：

```bash
pnpm cap:open:ios      # 在 Xcode 中打开 iOS 工程
pnpm cap:open:android  # 在 Android Studio 中打开 Android 工程
```

> 后续修改前端代码后，只需执行 `pnpm cap:sync` 即可重新构建 `dist/` 并同步到已创建的 `ios/`、`android/` 目录。

---

## 词库导入格式速查

项目 `examples/` 目录提供可直接导入测试的样本文件：

### 1. CSV（[`examples/ielts-sample.csv`](examples/ielts-sample.csv)）

标准 RFC 4180 CSV，首行为字段名（`word` 与 `meaning` 为必填，其余可选，完整支持 9 属性字段扩展）：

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

在应用「设置与管理 → 数据导入与备份」中导出的 `.json` 文件包含词库、两阶段学习进度、生词本、AI 版本缓存与抽查记录，可直接在新设备导入恢复。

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
| `pnpm dev` | 启动本地开发服务器与后台发布台代理插件（`http://localhost:5173`） |
| `pnpm typecheck` | 运行 `tsc --noEmit` 严格类型检查 |
| `pnpm test:unit` | 运行 Vitest 单元测试（含抽查引擎、发布管道与大词库性能测试） |
| `pnpm build` | 构建生产包到 `dist/` |
| `pnpm test:e2e` | 运行 Playwright 双视口 E2E 测试（需先执行 `pnpm build`） |

---

## 常见问题与排查

### 1. 浏览器直连 Ollama 或自建 AI 接口报 CORS / 网络错误

使用本地 Ollama 时，请允许前端来源跨域访问：

```bash
OLLAMA_ORIGINS="*" ollama serve
```

若使用第三方中转或企业内网接口，请确认目标服务返回 `Access-Control-Allow-Origin` 响应头，或通过 Capacitor 打包原生应用运行。

### 2. 后台词库发布台的 GitHub 检索与三源校验未生效

- 请先确认在「后台词库发布台」中已手动打开 GitHub 检索开关（出于隐私与限流保护，该开关默认持久化为关闭状态）；
- 检索与三源交叉校验依赖 `pnpm dev` 启动的本地 Vite 中间件插件（`server/publishPipelinePlugin.ts`），纯静态文件托管环境下仅支持本地 9 属性手动编辑与离线词库管理。

### 3. iOS Safari 清理缓存导致学习进度丢失

iOS Safari 在存储紧张时可能回收网页 IndexedDB 数据。建议定期在「设置与管理」导出 **JSON 全量备份**（默认不含 API Key），或通过上方 Capacitor 流程打包为原生 iOS App 使用。

### 4. 首次运行 Playwright E2E 提示缺少 Chromium

```bash
pnpm exec playwright install chromium
```

---

## 项目结构

```text
openDict/
├── public/
│   ├── manifest.webmanifest       # PWA Web App Manifest（相对路径适配 GitHub Pages）
│   ├── sw.js                      # 离线 Service Worker（App Shell + 静态资源缓存）
│   └── icons/                     # Apple Touch Icon (180) 与 PWA PNG 图标 (192 / 512 / maskable)
├── server/
│   └── publishPipelinePlugin.ts   # Vite 本地中间件：GitHub 词库检索与三源交叉校验代理
├── src/
│   ├── core/                      # 两阶段 SRS 调度、9 属性导入导出、AI 抽查引擎、发布管道、BYOK AI 与完形填空
│   ├── data/                      # 100 个内置精校词（5 章 × 20 词）与离线 AI 示范缓存
│   ├── db/                        # Dexie IndexedDB 数据库定义与初始化种子
│   ├── components/
│   │   ├── admin/                 # 后台开关控制与 9 属性词条草稿编辑器
│   │   ├── word/                  # 9 项标准单词属性卡、词性/词频徽章、发音与详情抽屉
│   │   ├── quiz/                  # AI 抽查计划（3 模式）、章末双故事/全局故事与完形填空面板
│   │   └── import/                # CSV / TXT / JSON Dry-Run 预检导入向导
│   └── pages/                     # 今日学习、章节词库、生词本、故事与抽查、设置与管理、后台词库发布台
├── examples/                      # CSV / TXT 示例词表
├── scripts/verify.sh              # 四重自动化验收脚本
├── tests/                         # Vitest 单元测试与 Playwright 双视口 E2E 测试
└── capacitor.config.ts
```

---

## 开源协议

基于 [MIT License](LICENSE) 开源。
