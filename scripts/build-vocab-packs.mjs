#!/usr/bin/env node
/**
 * Build OpenDict static vocabulary pack shards & manifest.json from MIT skywind3000/ECDICT.
 *
 * Data source & license:
 *   MIT License — derived from https://github.com/skywind3000/ECDICT
 *   Raw downloads are cached strictly in OS temp dir (default: `<tmpdir>/opendict-ecdict-cache`),
 *   never inside the repository.
 *
 * Quality gates enforced (v1.2.0):
 *   - 100% pure headword lemmas (filters out inflected plurals/participles via ECDICT `exchange` `0:` & ZH markers)
 *   - 100% UK IPA phonetic coverage across all 10,900 sharded entries
 *   - 0 fabricated exam citations (`/C\d+T\d+P\d+/i`)
 *   - 0 English inflection parentheticals leaking into Chinese glosses
 *   - Honest functional chapter titles for tail chapters & explicit per-chapter `examSceneTag` / `topics`
 *   - Zero numbered placeholder titles (`（1）..（60）`) across all 5 packs (550 chapters)
 *   - Unverified collocations / examples / derivatives / aiExplanation stay honestly empty
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const BUILTIN_WORDS_PATH = path.join(REPO_ROOT, 'src', 'data', 'builtinWords.ts');
const OUT_ROOT = path.join(REPO_ROOT, 'public', 'data', 'packs');
const CACHE_DIR = process.env.ECDICT_CACHE_DIR || path.join(os.tmpdir(), 'opendict-ecdict-cache');
const MINI_CSV_PATH = path.join(CACHE_DIR, 'ecdict.mini.csv');
const SQLITE_ZIP_PATH = path.join(CACHE_DIR, 'ecdict-sqlite-28.zip');
const SQLITE_DB_PATH = path.join(CACHE_DIR, 'stardict.db');
const CANDIDATES_TSV_PATH = path.join(CACHE_DIR, 'candidates-v2.tsv');

const MINI_CSV_URL = 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.mini.csv';
const SQLITE_ZIP_URL =
  'https://github.com/skywind3000/ECDICT/releases/download/1.0.28/ecdict-sqlite-28.zip';

const LICENSE_LABEL = 'MIT (derived from skywind3000/ECDICT)';
const ALLOWED_POS = new Set([
  'vt.', 'vi.', 'v.', 'n.', 'adj.', 'adv.', 'prep.', 'conj.', 'pron.', 'phrase',
]);

// Matches src/types/index.ts BUILTIN_CHAPTER_TITLES verbatim
const BUILTIN_CHAPTER_META = [
  { chapter: 1, title: '环境与可持续发展', examBoard: '生物生态与环境能源', examSceneTag: '读 高频 35–40%', examSkills: ['reading', 'listening', 'writing'], wordCount: 20 },
  { chapter: 2, title: '科技、数据与创新', examBoard: '科技发明、媒体与工程', examSceneTag: '读 高频 25%', examSkills: ['reading', 'writing'], wordCount: 20 },
  { chapter: 3, title: '教育、认知与学术', examBoard: '教育成长与心理认知', examSceneTag: '写 Task2 第一母题', examSkills: ['writing', 'reading', 'speaking'], wordCount: 20 },
  { chapter: 4, title: '政府、法律与社会', examBoard: '政府治理、法律犯罪与公共社会', examSceneTag: '写 Task2 母题', examSkills: ['writing', 'reading'], wordCount: 20 },
  { chapter: 5, title: '医疗、公共卫生与健康', examBoard: '听力 Part 1–2 高频生活生存场景', examSceneTag: '听 P1–2 拼写', examSkills: ['listening', 'speaking'], wordCount: 20 },
];

// Ultra-basic closed-class/elementary tokens excluded from IELTS pack pools
const TRIVIAL_STOPWORDS = new Set([
  'a', 'an', 'the', 'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'i', 'me', 'my', 'mine', 'myself', 'you', 'your', 'yours', 'yourself',
  'he', 'him', 'his', 'himself', 'she', 'her', 'hers', 'herself',
  'it', 'its', 'itself', 'we', 'us', 'our', 'ours', 'ourselves',
  'they', 'them', 'their', 'theirs', 'themselves',
  'this', 'that', 'these', 'those', 'who', 'whom', 'whose', 'which', 'what',
  'do', 'does', 'did', 'done', 'doing', 'have', 'has', 'had', 'having',
  'go', 'goes', 'went', 'gone', 'going', 'ok', 'okay', 'hi', 'hey', 'bye',
  'yes', 'no', 'not', 'oh', 'ah', 'eh', 'um', 'uh', 'mr', 'mrs', 'ms', 'dr',
  'tv', 'pc', 'cd', 'dvd', 'id', 'pm', 'ad', 'bc', 'etc', 'eg', 'ie', 'vs',
  'get', 'got', 'put', 'say', 'see', 'big', 'old', 'new', 'man', 'boy', 'girl',
  'day', 'use', 'one', 'two', 'now', 'way', 'may', 'can', 'let', 'run', 'set',
  'try', 'ask', 'bad', 'buy', 'cut', 'eat', 'end', 'far', 'few', 'fun', 'hat',
  'hot', 'job', 'kid', 'lot', 'low', 'map', 'mom', 'dad', 'own', 'pay', 'red',
  'sit', 'sun', 'ten', 'top', 'win', 'yet', 'hell', 'damn', 'fuck', 'shit',
]);

// Known ECDICT translation typos fixed at build time
const KNOWN_GLOSS_FIXES = [
  ['起酌', '起作用'],
  ['，。', '。'],
];

const INFLECTION_EXCHANGE_RE = /(^|\/)0:[^/]+/;
const INFLECTION_ZH_RE = /的(?:复数|过去式|过去分词|现在分词|第三人称单数|动名词|比较级|最高级|所有格|变形|缩略)/;
const EQUALS_EN_ZH_RE = /[（(]\s*(?:等于|同|=)\s*[A-Za-z][A-Za-z\s'-]*[）)]/;

/**
 * 7 Cambridge IELTS C4–C19 high-frequency boards for ielts-core Ch.6–200 (195 chapters).
 * Each chapter carries an explicit `sceneTag`, `topic`, and optional `en`/`zh` cluster regexes.
 * Tail chapters without narrow topic regexes are honestly named functional/high-frequency groups.
 */
const CORE_BOARDS = [
  {
    key: 'bio_env',
    examBoard: '生物生态与环境能源',
    startChapter: 6,
    chapterCount: 35, // Ch.6–40 (+ Ch.1 builtin = 36 ch)
    examSkills: ['reading', 'listening', 'writing'],
    defaultTopic: 'environment',
    zhKw: /生态|生物|动物|植物|物种|森林|海洋|气候|能源|环保|污染|土壤|地质|天气|自然|农业|基因|细胞|微生物|化石|植被|水资源|排放|碳|回收|矿产|火山|地震|冰川|沙漠|河流|鸟|鱼|昆虫|树|花|草|叶|根|种子|栖息|灭绝|进化|气象|大气|臭氧|辐射|毒性|灌溉|耕作|牧场|渔业|谷物|粮食|珊瑚|湿地|沼泽|草原|山脉|海岸|岛屿|洪水|干旱|飓风|风暴/,
    enKw: /\b(ecolog|biospher|biodivers|species|animal|plant|botan|flora|fauna|forest|timber|ocean|marine|aquatic|river|lake|coast|island|climate|weather|energy|solar|wind|fuel|fossil|oil|gas|coal|nuclear|pollut|carbon|emission|greenhouse|soil|earth|rock|geolog|mineral|volcan|earthquak|glacier|desert|flood|drought|storm|rain|snow|ice|agriculture|farm|crop|harvest|wheat|grain|cattle|livestock|bird|fish|insect|mammal|reptile|wildlife|habitat|extinct|evolv|cell|gene|dna|microb|bacteri|fungi|oxygen|ozone|recycle|waste|toxic|chemical|poison|irrigation|ecosystem|nature|natural|environment|organic|sustainable|conservation|wilderness|predator|prey|migrate|seed|root|leaf|branch|flower|fruit|grass|coral|reef|wetland|swamp|mountain|valley|canyon|cave|tide|wave|hurricane|typhoon|tornado|thunder|lightning|frost|humidity)\b/i,
    chapters: [
      { title: '生态系统与生物多样性', sceneTag: '读 生物生态', topic: 'environment', en: /ecolog|biodivers|ecosystem|biospher|habitat|nature/, zh: /生态|多样性|栖息/ },
      { title: '植物生长与农业植被', sceneTag: '读 生物生态', topic: 'environment', en: /plant|botan|flora|crop|seed|leaf|root|harvest|farm|grain|wheat/, zh: /植物|农|植被|耕|种子|谷/ },
      { title: '海洋水生与湿地保护', sceneTag: '听 P4 生态', topic: 'environment', en: /ocean|marine|aquatic|coral|reef|wetland|coast|tide|river|lake|fish/, zh: /海洋|水生|湿地|珊瑚|海岸|河|湖/ },
      { title: '动物习性与物种演化', sceneTag: '读 生物生态', topic: 'environment', en: /animal|fauna|mammal|reptile|species|evolv|predator|prey|wildlife/, zh: /动物|物种|进化|野生|捕食/ },
      { title: '鸟类迁徙与昆虫生态', sceneTag: '听 P4 生态', topic: 'environment', en: /bird|insect|wing|migrat|nest|bee|ant|feather/, zh: /鸟|昆虫|迁徙|蜂|蚁/ },
      { title: '森林植被与雨林保护', sceneTag: '读 生物生态', topic: 'environment', en: /forest|timber|wood|tree|jungle|canopy|bark|moss/, zh: /森林|雨林|木材|树/ },
      { title: '气候变化与全球变暖', sceneTag: '写 环保母题', topic: 'environment', en: /climate|warm|polar|arctic|ice|glacier|temperature/, zh: /气候|变暖|冰川|极地|气温/ },
      { title: '大气污染与温室排放', sceneTag: '写 环保母题', topic: 'environment', en: /pollut|carbon|emission|greenhouse|smoke|fog|ozone|atmosphere|smog/, zh: /污染|排放|温室|臭氧|大气|烟/ },
      { title: '可再生与清洁能源', sceneTag: '读 环境能源', topic: 'environment', en: /solar|renewable|energy|turbine|wind|hydro|clean|power/, zh: /能源|可再生|清洁|太阳|风能/ },
      { title: '化石能源与资源耗竭', sceneTag: '读 环境能源', topic: 'environment', en: /fossil|coal|oil|gas|fuel|petrol|diesel|deplet|exhaust/, zh: /化石|煤|油|气|燃料|耗竭/ },
      { title: '地质地貌与自然灾害', sceneTag: '读 地质自然', topic: 'environment', en: /geolog|volcan|earthquak|rock|stone|mineral|canyon|mountain|valley|cave/, zh: /地质|火山|地震|岩石|峡谷|山/ },
      { title: '气象天气与水文循环', sceneTag: '听 P4 生态', topic: 'environment', en: /weather|storm|rain|snow|frost|thunder|lightning|hurricane|typhoon|humidity|flood|drought/, zh: /气象|天气|风暴|雨|雪|洪水|干旱/ },
      { title: '土壤侵蚀与土地荒漠化', sceneTag: '读 环境能源', topic: 'environment', en: /soil|erosion|sand|desert|clay|mud|fertile|barren/, zh: /土壤|侵蚀|沙漠|荒漠|泥/ },
      { title: '环保回收与垃圾治理', sceneTag: '写 环保母题', topic: 'environment', en: /recycle|waste|garbage|trash|dispos|landfill|plastic|compost/, zh: /回收|垃圾|废|治理/ },
      { title: '野生保护与濒危物种', sceneTag: '读 生物生态', topic: 'environment', en: /conserv|endanger|extinct|sanctuary|protect|preserve|rare/, zh: /保护|濒危|灭绝|稀/ },
      { title: '矿产资源与化学材料', sceneTag: '读 环境能源', topic: 'environment', en: /mineral|ore|metal|crystal|mine|quarry|iron|copper|acid/, zh: /矿|金属|晶体|酸/ },
      { title: '环境毒素与生态风险', sceneTag: '读 生物生态', topic: 'environment', en: /toxic|poison|pesticide|chemical|contaminat|hazard|radiat/, zh: /毒|农药|化学|放射|危害/ },
      { title: '生命细胞与基因演化', sceneTag: '读 生物生态', topic: 'environment', en: /cell|gene|dna|microb|bacteri|fungi|virus|organism|biology/, zh: /细胞|基因|微生|细菌|病毒/ },
      { title: '自然地理与地貌特征', sceneTag: '读 地质自然', topic: 'environment', en: /island|bay|cliff|shore|slope|peak|plain|meadow|swamp|desert/, zh: /岛|崖|坡|平原|草原|沼泽/ },
      { title: '农业牧业与粮食供给', sceneTag: '读 生物生态', topic: 'environment', en: /cattle|livestock|pasture|barn|irriga|plow|harvest|fertiliz|organic|grain/, zh: /牧|灌溉|肥料|有机|粮/ },
      { title: '生态能源与环保核心词', sceneTag: '读 环境能源', topic: 'environment' },
      { title: '自然观察与地理描述词', sceneTag: '读 地质自然', topic: 'environment' },
      { title: '生态学术高频通用名词', sceneTag: '读 生物生态', topic: 'environment' },
      { title: '环保与生态高频动词', sceneTag: '写 环保母题', topic: 'environment' },
      { title: '环保与自然高频形容词', sceneTag: '读 环境能源', topic: 'environment' },
      { title: '生物与地质拓展词一', sceneTag: '读 生物生态', topic: 'environment' },
      { title: '生物与地质拓展词二', sceneTag: '读 生物生态', topic: 'environment' },
      { title: '阅读高频学术核心名词', sceneTag: '读 核心高频', topic: 'general' },
      { title: '阅读高频核心动词精选', sceneTag: '读 核心高频', topic: 'general' },
      { title: '阅读高频描述形容词', sceneTag: '读 核心高频', topic: 'general' },
      { title: '学术论证高频动词汇总', sceneTag: '写 核心高频', topic: 'general' },
      { title: '学术语篇高频连接副词', sceneTag: '读 核心高频', topic: 'general' },
      { title: '高阶学术名词综合辑录', sceneTag: '读 核心高频', topic: 'general' },
      { title: '高频核心综合动词辑录', sceneTag: '读 核心高频', topic: 'general' },
      { title: '生态与综合高阶词汇', sceneTag: '读 核心高频', topic: 'general' },
    ],
  },
  {
    key: 'tech_media',
    examBoard: '科技发明、媒体与工程',
    startChapter: 41,
    chapterCount: 28, // Ch.41–68 (+ Ch.2 builtin = 29 ch)
    examSkills: ['reading', 'writing'],
    defaultTopic: 'technology',
    zhKw: /科技|技术|电子|电脑|计算|网络|软件|硬件|数据|算法|机器|自动|工程|机械|发明|制造|通信|卫星|航空|航天|天文|宇宙|行星|恒星|物理|化学|光学|声学|电流|电路|磁|雷达|激光|引擎|电机|金属|塑料|玻璃|合成|仪器|设备|工具|传感器|芯片|电池|燃料|媒体|新闻|广播|电视|出版|记者|广告|屏幕|无线|光纤|专利|实验|测量|精度|建筑|桥梁|隧道|结构|焊接|铸造|纺织|齿轮|阀门|管道/,
    enKw: /\b(tech|comput|digital|cyber|internet|network|software|hardware|data|algorithm|virtual|robot|automat|engin|mechan|machine|device|gadget|apparatus|instrument|invent|patent|manufactur|factory|industr|telecomm|signal|radar|laser|satellit|aerospac|rocket|astronom|planet|galaxy|orbit|physic|chem|optic|acoustic|sound|light|electr|circuit|current|battery|volt|magnet|motor|turbine|generator|metal|steel|iron|copper|alloy|plastic|glass|ceramic|synthetic|fiber|semiconductor|chip|sensor|screen|display|media|news|broadcast|journal|press|publish|advertis|radio|television|cinema|photo|camera|print|telegraph|wire|cable|wireless|antenna|frequency|wave|spectrum|laboratory|experiment|measure|gauge|calibr|precision|bridge|tunnel|construct|structur|weld|gear|valve|pipe|pump|hydraulic|pneumatic|steam|grid|code|program|encrypt|database|server|browser|pixel|audio|video)\b/i,
    chapters: [
      { title: '信息技术与数字计算', sceneTag: '读 科技媒体', topic: 'technology', en: /comput|digital|cyber|software|hardware|data|algorithm|code|program|database|server|browser/, zh: /计算|电脑|软件|硬件|数据|算法|网络|程序/ },
      { title: '人工智能与传感控制', sceneTag: '读 科技媒体', topic: 'technology', en: /robot|automat|sensor|virtual|intel|smart|ai|chip|semiconductor/, zh: /机器|自动|智能|传感|芯片|半导体/ },
      { title: '机械工程与工业制造', sceneTag: '读 工程发明', topic: 'technology', en: /mechan|machine|engine|motor|gear|valve|pipe|pump|weld|turbine|hydraulic|factory|manufactur|steam/, zh: /机械|工程|引擎|齿轮|阀门|泵|制造|工厂/ },
      { title: '通信网络与无线传输', sceneTag: '读 科技媒体', topic: 'technology', en: /telecomm|signal|radar|antenna|cable|wire|wireless|frequency|broadcast|transmit|network/, zh: /通信|信号|雷达|天线|无线|传输|光/ },
      { title: '航空航天与天文探索', sceneTag: '读 工程发明', topic: 'technology', en: /satellit|aerospac|rocket|astronom|planet|galaxy|orbit|comet|telescope|space/, zh: /航天|航空|天文|宇宙|行星|轨道|卫星/ },
      { title: '光学声学与精密仪器', sceneTag: '读 物理化学', topic: 'technology', en: /optic|acoustic|laser|lens|prism|mirror|instrument|apparatus|microscope|device/, zh: /光学|声学|激光|镜|仪器|设备/ },
      { title: '物理力学与电磁转换', sceneTag: '读 物理化学', topic: 'technology', en: /physic|electr|circuit|current|battery|volt|magnet|gravity|friction|momentum|wave|spectrum/, zh: /物理|电|电路|磁|重力|波|能量/ },
      { title: '化学反应与新型材料', sceneTag: '读 物理化学', topic: 'technology', en: /chem|alloy|steel|copper|plastic|glass|ceramic|synthetic|fiber|compound|element|molecule/, zh: /化学|合金|钢|塑料|玻璃|陶瓷|合成|分子/ },
      { title: '媒体传播与新闻出版', sceneTag: '写 科技媒体', topic: 'media', en: /media|news|journal|press|publish|editor|column|magazine|report|headline/, zh: /媒体|新闻|记者|出版|编辑|报/ },
      { title: '数字广告与视听媒介', sceneTag: '写 科技媒体', topic: 'media', en: /advertis|radio|television|cinema|photo|camera|video|audio|screen|display|film|image/, zh: /广告|广播|电视|电影|摄影|屏幕|图像/ },
      { title: '建筑结构与土木工程', sceneTag: '读 工程发明', topic: 'technology', en: /bridge|tunnel|construct|structur|concrete|cement|architect|beam|arch|tower/, zh: /建筑|桥梁|隧道|结构|水泥|土木/ },
      { title: '发明创造与实验方法', sceneTag: '读 工程发明', topic: 'technology', en: /invent|patent|laboratory|experiment|measure|gauge|calibr|precision|formula|hypothesis/, zh: /发明|专利|实验|测量|精度|公式/ },
      { title: '工业工艺与工具装备', sceneTag: '读 工程发明', topic: 'technology', en: /tool|blade|drill|hammer|screw|bolt|wrench|kiln|furnace|loom|weave/, zh: /工具|锻|纺织|铸|炉/ },
      { title: '印刷信息与记录介质', sceneTag: '写 科技媒体', topic: 'media', en: /print|ink|paper|type|stamp|record|tape|disc|file|document/, zh: /印刷|排版|印|纸|记录|文件/ },
      { title: '科学原理与研发核心词', sceneTag: '读 物理化学', topic: 'technology' },
      { title: '工程与材料高频名词', sceneTag: '读 工程发明', topic: 'technology' },
      { title: '科技与发明高频动词', sceneTag: '写 科技媒体', topic: 'technology' },
      { title: '科技与工程高频形容词', sceneTag: '读 科技媒体', topic: 'technology' },
      { title: '媒体传播拓展高频词', sceneTag: '写 科技媒体', topic: 'media' },
      { title: '工业技术拓展高频词', sceneTag: '读 工程发明', topic: 'technology' },
      { title: '学术实验高频通用动词', sceneTag: '读 物理化学', topic: 'technology' },
      { title: '数理技术描述形容词', sceneTag: '读 物理化学', topic: 'technology' },
      { title: '工程制造拓展名词集', sceneTag: '读 工程发明', topic: 'technology' },
      { title: '科技社会高频核心动词', sceneTag: '写 科技媒体', topic: 'technology' },
      { title: '现代科技通用核心词', sceneTag: '读 科技媒体', topic: 'technology' },
      { title: '创新研发核心动词集', sceneTag: '写 科技媒体', topic: 'technology' },
      { title: '技术变革核心形容词', sceneTag: '读 科技媒体', topic: 'technology' },
      { title: '科技工程综合高频词', sceneTag: '读 科技媒体', topic: 'technology' },
    ],
  },
  {
    key: 'history_civ',
    examBoard: '历史考古与人类文明',
    startChapter: 69,
    chapterCount: 24, // Ch.69–92 (24 ch)
    examSkills: ['reading', 'listening'],
    defaultTopic: 'culture',
    zhKw: /历史|古代|考古|文明|帝国|王朝|遗址|遗迹|文物|化石|部落|祖先|神话|传说|宗教|信仰|神庙|教堂|雕塑|绘画|艺术|音乐|乐器|戏剧|舞蹈|诗歌|文学|小说|手工艺|陶瓷|丝绸|青铜|大理石|宫殿|城堡|废墟|墓葬|碑文|手稿|档案|博物馆|遗产|传统|习俗|仪式|节日|航海|殖民|革命|封建|贵族|国王|皇帝|女王|奴隶|战争|战役|军队|武器|条约|迁徙|民族|文化|方言|古籍|哲学|古典|中世纪|文艺复兴/,
    enKw: /\b(histor|ancient|archaeolog|civiliz|empire|dynast|century|era|epoch|medieval|renaissanc|antiqu|relic|artifact|ruin|fossil|excavat|tomb|burial|monument|statue|sculpt|paint|art|artist|museum|gallery|heritage|tradition|custom|ritual|ceremon|festival|myth|legend|religion|sacred|temple|church|cathedral|mosque|priest|monk|tribe|tribal|ancestor|nomad|hunter|colon|conquer|kingdom|monarch|royal|emperor|queen|king|noble|aristocrat|feudal|peasant|slave|war|battle|army|soldier|sword|shield|cannon|treaty|voyage|explorer|navigation|caravan|manuscript|archive|chronicle|script|language|dialect|literatur|novel|poetry|poem|drama|theater|theatre|opera|music|symphon|melody|instrument|violin|piano|flute|drum|craft|pottery|ceramic|porcelain|bronze|marble|palace|castle|fortress|pyramid|philosoph|classic|folk|ethnic|cultural|prehistor)\b/i,
    chapters: [
      { title: '古代文明与帝国兴衰', sceneTag: '读 历史考古', topic: 'culture', en: /civiliz|empire|dynast|ancient|era|epoch|kingdom|monarch|emperor|royal|century/, zh: /文明|帝国|王朝|古代|王国|皇帝/ },
      { title: '考古发掘与文物遗址', sceneTag: '读 历史考古', topic: 'culture', en: /archaeolog|relic|artifact|ruin|excavat|tomb|burial|monument|pyramid|fossil|prehistor/, zh: /考古|遗址|文物|墓|遗迹|碑/ },
      { title: '宗教信仰与神话传说', sceneTag: '读 艺术文化', topic: 'culture', en: /religion|sacred|temple|church|cathedral|mosque|priest|monk|myth|legend|ritual|ceremon|soul|god/, zh: /宗教|信仰|神庙|教堂|神话|仪式|僧/ },
      { title: '建筑遗产与宫廷城堡', sceneTag: '读 历史考古', topic: 'culture', en: /palace|castle|fortress|marble|pillar|column|arch|heritage|statue/, zh: /宫殿|城堡|遗产|大理石|雕像/ },
      { title: '美术雕塑与视觉艺术', sceneTag: '读 艺术文化', topic: 'culture', en: /sculpt|paint|art|artist|canvas|brush|portrait|gallery|museum|sketch|aesthetic/, zh: /雕塑|绘画|美术|艺术|画|博物馆/ },
      { title: '古典音乐与戏剧表演', sceneTag: '读 艺术文化', topic: 'culture', en: /music|symphon|melody|instrument|violin|piano|flute|drum|drama|theater|theatre|opera|dance|chorus/, zh: /音乐|乐器|戏剧|歌剧|舞|旋律/ },
      { title: '文学经典与手稿考据', sceneTag: '读 艺术文化', topic: 'culture', en: /literatur|novel|poetry|poem|manuscript|archive|chronicle|script|author|verse|myth|epic/, zh: /文学|小说|诗|手稿|档案|史/ },
      { title: '手工艺传承与古代贸易', sceneTag: '听 P4 文明史', topic: 'culture', en: /craft|pottery|ceramic|porcelain|bronze|silk|caravan|merchant|weave|dye|clay/, zh: /手工艺|陶瓷|丝绸|青铜|商|瓷/ },
      { title: '战争冲突与外交条约', sceneTag: '读 历史考古', topic: 'culture', en: /war|battle|army|soldier|sword|shield|cannon|weapon|treaty|conquer|siege|troop/, zh: /战争|战役|军队|武器|条约|征服/ },
      { title: '航海探索与殖民历史', sceneTag: '听 P4 文明史', topic: 'culture', en: /voyage|explorer|colon|sail|fleet|compass|harbor|harbour|empire|frontier/, zh: /航海|探索|殖民|舰|船队/ },
      { title: '社会等级与历史制度', sceneTag: '读 历史考古', topic: 'culture', en: /noble|aristocrat|feudal|peasant|slave|knight|tribe|tribal|ancestor|clan|ethnic/, zh: /贵族|封建|奴隶|部落|祖先|民族/ },
      { title: '民俗传统与节日庆典', sceneTag: '读 艺术文化', topic: 'culture', en: /tradition|custom|festival|folk|celebrat|feast|carnival|parade|costume|mask/, zh: /传统|习俗|节日|民俗|庆典/ },
      { title: '哲学思想与古典文化', sceneTag: '读 艺术文化', topic: 'culture', en: /philosoph|classic|renaissanc|medieval|scholar|wisdom|logic|virtue|ethics/, zh: /哲学|古典|文艺复兴|中世纪/ },
      { title: '语言演变与文化交流', sceneTag: '听 P4 文明史', topic: 'culture', en: /language|dialect|tongue|accent|translate|alphabet|symbol|cultural/, zh: /语言|方言|文字|文化/ },
      { title: '文明史高频核心名词', sceneTag: '读 历史考古', topic: 'culture' },
      { title: '文化艺术高频形容词', sceneTag: '读 艺术文化', topic: 'culture' },
      { title: '历史演进高频动词集', sceneTag: '读 历史考古', topic: 'culture' },
      { title: '社会变迁与遗产词汇', sceneTag: '听 P4 文明史', topic: 'culture' },
      { title: '历史叙事高频副词词组', sceneTag: '读 历史考古', topic: 'culture' },
      { title: '人文社科进阶核心词', sceneTag: '读 艺术文化', topic: 'culture' },
      { title: '考古与文献高频用语', sceneTag: '读 历史考古', topic: 'culture' },
      { title: '文明交流综合核心词', sceneTag: '听 P4 文明史', topic: 'culture' },
      { title: '历史与艺术综合名词', sceneTag: '读 艺术文化', topic: 'culture' },
      { title: '人文历史综合高频词', sceneTag: '读 历史考古', topic: 'culture' },
    ],
  },
  {
    key: 'edu_psych',
    examBoard: '教育成长与心理认知',
    startChapter: 93,
    chapterCount: 28, // Ch.93–120 (+ Ch.3 builtin = 29 ch)
    examSkills: ['writing', 'reading', 'speaking'],
    defaultTopic: 'education',
    zhKw: /教育|学习|学校|学生|教师|教学|课程|大学|学院|学位|论文|学术|考试|测试|成绩|毕业|奖学金|知识|阅读|写作|思考|思维|认知|心理|大脑|神经|记忆|注意|智力|聪明|天赋|创造|想象|情绪|情感|感受|快乐|悲伤|愤怒|恐惧|焦虑|压力|自信|性格|人格|习惯|动机|兴趣|儿童|婴儿|青少年|青春期|成人|父母|家庭|养育|纪律|规则|表扬|批评|鼓励|理解|领悟|推理|逻辑|判断|意识|潜意识|行为|反应|沟通|表达|演讲|辩论|语言|语法|词汇|模仿|训练|技能|素养|公平|导师|讲师|教授|讲座|研讨|作业|学期|教材|图书馆/,
    enKw: /\b(educat|school|college|universit|academy|academic|student|pupil|teacher|tutor|professor|lecturer|lesson|course|curricul|syllabus|degree|diploma|thesis|dissertat|essay|exam|quiz|grade|score|scholar|graduat|campus|classroom|lecture|seminar|workshop|library|textbook|homework|assignment|learn|study|teach|instruct|train|skill|competenc|literac|read|write|vocabular|grammar|bilingual|cognit|mind|mental|brain|neural|neuron|memory|remember|forget|recall|attention|focus|concentrat|think|thought|reason|logic|intellect|intelligen|smart|genius|talent|gift|creativ|imagin|idea|concept|theor|psycholog|emotion|feeling|mood|happy|sad|angry|fear|anxiet|stress|depress|trauma|therapy|counsel|confiden|self-esteem|personalit|character|temperament|attitude|habit|motivat|incentiv|curios|interest|child|infant|baby|toddler|youth|adolescen|teen|parent|family|upbring|nurture|discipline|obey|praise|reward|punish|encourag|persuad|opinion|belief|value|moral|ethic|understand|comprehend|perceiv|sens|vision|hearing|dream|sleep|conscious|subconscious|behavior|behaviour|reflex|instinct|social|peer|friend|communicat|speak|speech|debate|argu|discuss|critic|analyz|analys|evaluate|reflect|assess|feedback|mentor|coach|lifelong)\b/i,
    chapters: [
      { title: '学校教育与课程设置', sceneTag: '写 Task2 教育', topic: 'education', en: /school|curricul|syllabus|course|lesson|classroom|textbook|homework|term|semester/, zh: /学校|课程|教材|作业|学期|课堂/ },
      { title: '高等教育与学术研究', sceneTag: '读 心理认知', topic: 'education', en: /universit|college|academy|academic|degree|diploma|thesis|dissertat|scholar|professor|campus|lecture|seminar/, zh: /大学|学院|学位|论文|学术|教授|研讨/ },
      { title: '儿童发展与早期教育', sceneTag: '写 Task2 教育', topic: 'education', en: /child|infant|baby|toddler|nurture|upbring|play|kindergarten|primary/, zh: /儿童|婴儿|幼儿|早教|养育/ },
      { title: '认知科学思维与推理', sceneTag: '读 心理认知', topic: 'education', en: /cognit|mind|mental|brain|reason|logic|thought|think|concept|theor|abstract/, zh: /认知|思维|推理|逻辑|概念|大脑/ },
      { title: '记忆机制与注意力', sceneTag: '读 心理认知', topic: 'education', en: /memory|remember|forget|recall|attention|focus|concentrat|remind|retain/, zh: /记忆|注意|专注|回忆|遗忘/ },
      { title: '情绪调节与心理健康', sceneTag: '读 心理认知', topic: 'health', en: /emotion|feeling|mood|happy|sad|angry|fear|anxiet|stress|depress|trauma|therapy|counsel|calm/, zh: /情绪|心理|焦虑|压力|抑郁|疗法|快乐|悲伤/ },
      { title: '性格特质与人格差异', sceneTag: '说 校园成长', topic: 'education', en: /personalit|character|temperament|attitude|confiden|shy|bold|stubborn|generous|polite/, zh: /性格|人格|态度|自信|特质/ },
      { title: '动机激励与学习习惯', sceneTag: '写 Task2 教育', topic: 'education', en: /motivat|incentiv|habit|praise|reward|punish|encourag|discipline|curios|ambit/, zh: /动机|激励|习惯|表扬|惩罚|鼓励|纪律/ },
      { title: '语言习得与读写能力', sceneTag: '写 Task2 教育', topic: 'education', en: /literac|vocabular|grammar|bilingual|read|write|essay|fluent|articulate|comprehend/, zh: /读写|词汇|语法|双语|阅读|写作|理解/ },
      { title: '智力天赋与创造潜能', sceneTag: '读 心理认知', topic: 'education', en: /intellect|intelligen|smart|genius|talent|gift|creativ|imagin|invent|brilliant/, zh: /智力|聪明|天赋|创造|想象|潜能/ },
      { title: '师生互动与考核评估', sceneTag: '写 Task2 教育', topic: 'education', en: /teacher|tutor|mentor|student|pupil|exam|quiz|grade|score|assess|feedback|evaluate/, zh: /教师|学生|导师|考试|成绩|评估|反馈/ },
      { title: '家庭养育与同伴关系', sceneTag: '说 校园成长', topic: 'society', en: /parent|family|youth|adolescen|teen|peer|friend|sibling|bond|obey/, zh: /父母|家庭|青少年|青春期|同伴|朋友/ },
      { title: '沟通表达与辩论论证', sceneTag: '说 校园成长', topic: 'education', en: /communicat|speak|speech|debate|argu|discuss|persuad|opinion|convince|critic/, zh: /沟通|表达|演讲|辩论|说服|观点/ },
      { title: '神经感知与行为反射', sceneTag: '读 心理认知', topic: 'health', en: /neural|neuron|perceiv|sens|reflex|instinct|conscious|subconscious|dream|sleep|behavior|behaviour/, zh: /神经|感知|反射|本能|意识|梦|睡眠|行为/ },
      { title: '价值观与道德培养', sceneTag: '写 Task2 教育', topic: 'education', en: /moral|ethic|value|belief|honest|virtue|conscience|ideal|principle/, zh: /道德|价值|信仰|诚实|良知|原则/ },
      { title: '教育与技能培训核心', sceneTag: '写 Task2 教育', topic: 'education' },
      { title: '心理与情绪高频形容词', sceneTag: '读 心理认知', topic: 'education' },
      { title: '认知与分析高频动词', sceneTag: '读 心理认知', topic: 'education' },
      { title: '校园与学习高频名词', sceneTag: '说 校园成长', topic: 'education' },
      { title: '教育写作高频论据词', sceneTag: '写 Task2 教育', topic: 'education' },
      { title: '性格与态度描述词集', sceneTag: '说 校园成长', topic: 'education' },
      { title: '思考与判断高频动词', sceneTag: '读 心理认知', topic: 'education' },
      { title: '心理状态拓展形容词', sceneTag: '读 心理认知', topic: 'education' },
      { title: '成长教育综合名词集', sceneTag: '写 Task2 教育', topic: 'education' },
      { title: '学习策略与方法词汇', sceneTag: '写 Task2 教育', topic: 'education' },
      { title: '人际表达高频动词集', sceneTag: '说 校园成长', topic: 'education' },
      { title: '教育心理综合形容词', sceneTag: '读 心理认知', topic: 'education' },
      { title: '认知成长高阶综合词', sceneTag: '读 心理认知', topic: 'education' },
    ],
  },
  {
    key: 'gov_law_soc',
    examBoard: '政府治理、法律犯罪与公共社会',
    startChapter: 121,
    chapterCount: 26, // Ch.121–146 (+ Ch.4 builtin = 27 ch)
    examSkills: ['writing', 'reading'],
    defaultTopic: 'government',
    zhKw: /政府|国家|政策|法律|法规|法庭|法院|法官|律师|审判|判决|犯罪|罪犯|盗窃|抢劫|谋杀|欺诈|暴力|监狱|刑罚|惩罚|警察|治安|公民|权利|义务|自由|民主|选举|投票|议会|议员|政党|政治|总统|部长|官员|行政|官僚|腐败|贿赂|税务|税收|财政|福利|补贴|养老|救济|平等|歧视|人权|正义|公正|公平|道德|伦理|责任|社会|社区|人口|老龄|移民|难民|城市|郊区|农村|贫穷|富裕|贫困|阶层|慈善|公益|志愿|抗议|游行|罢工|外交|制裁|主权|边界|宪法|条约|禁止|允许|管制|监督|审批|执照|登记|规范|制度|体制|改革|统治|权威|权力/,
    enKw: /\b(govern|state|nation|federal|public|policy|policies|law|legal|illegal|lawful|court|judge|jury|trial|verdict|lawyer|attorney|justice|injustice|statute|legislat|constitut|parliament|senat|congress|council|minister|mayor|president|official|bureaucra|administ|regulat|enforc|permit|license|licence|ban|prohibit|restrict|crime|criminal|theft|robbery|burglary|murder|homicide|fraud|corrupt|bribe|assault|violen|weapon|gang|prison|jail|penalt|punish|sentence|fine|police|officer|patrol|detective|security|safety|citizen|civil|right|freedom|liberty|democra|elect|vote|ballot|campaign|party|politic|diplom|foreign|treaty|sovereign|border|tax|taxat|fiscal|welfare|subsidy|pension|charity|donat|volunteer|benefit|equal|inequal|discriminat|racism|gender|bias|prejudice|ethic|moral|duty|obligat|responsib|societ|social|communit|neighbor|neighbour|population|demograph|elderly|aging|ageing|immigrat|migrant|refugee|urban|suburb|rural|slum|poverty|poor|wealth|rich|class|status|protest|demonstrat|strike|riot|reform|revolution|authorit|power|rule|regime|censorship|privacy|trust|integrity|accountab|transparen|oversight|audit|supervis)\b/i,
    chapters: [
      { title: '政府制度与公共行政', sceneTag: '写 Task2 政府', topic: 'government', en: /govern|federal|parliament|senat|congress|council|minister|mayor|president|official|bureaucra|administ|regime/, zh: /政府|议会|部长|总统|官员|行政|官僚|制度/ },
      { title: '法律条文与司法审判', sceneTag: '写 法律社会', topic: 'government', en: /law|legal|illegal|court|judge|jury|trial|verdict|lawyer|attorney|justice|statute|legislat|constitut/, zh: /法律|法庭|法官|律师|审判|判决|司法|宪法/ },
      { title: '犯罪行为与治安防控', sceneTag: '写 法律社会', topic: 'government', en: /crime|criminal|theft|robbery|burglary|murder|homicide|fraud|assault|violen|gang|police|detective/, zh: /犯罪|盗窃|抢劫|谋杀|欺诈|暴力|警察|治安/ },
      { title: '刑罚制度与腐败监督', sceneTag: '写 法律社会', topic: 'government', en: /prison|jail|penalt|punish|sentence|fine|corrupt|bribe|oversight|audit|supervis|enforc/, zh: /监狱|刑罚|惩罚|腐败|贿赂|监督|执法/ },
      { title: '公民权利与言论自由', sceneTag: '写 Task2 政府', topic: 'society', en: /citizen|civil|right|freedom|liberty|privacy|censorship|equal|inequal|discriminat|racism|gender/, zh: /公民|权利|自由|隐私|平等|歧视|人权/ },
      { title: '民主选举与政治参与', sceneTag: '写 Task2 政府', topic: 'government', en: /democra|elect|vote|ballot|campaign|party|politic|protest|demonstrat|strike|riot|reform/, zh: /民主|选举|投票|政党|政治|抗议|改革/ },
      { title: '公共政策与法规管制', sceneTag: '读 公共治理', topic: 'government', en: /policy|regulat|permit|license|licence|ban|prohibit|restrict|statute|rule|comply|mandat/, zh: /政策|管制|禁止|允许|执照|规范|审批/ },
      { title: '税收财政与福利保障', sceneTag: '写 Task2 政府', topic: 'government', en: /tax|fiscal|welfare|subsidy|pension|charity|donat|volunteer|benefit|relief|fund/, zh: /税|财政|福利|补贴|养老|慈善|救济/ },
      { title: '人口结构与移民融合', sceneTag: '读 公共治理', topic: 'society', en: /population|demograph|elderly|aging|immigrat|migrant|refugee|ethnic|minor|census/, zh: /人口|老龄|移民|难民|民族/ },
      { title: '城市社区与贫富阶层', sceneTag: '写 法律社会', topic: 'society', en: /urban|suburb|rural|slum|communit|neighbor|neighbour|poverty|poor|wealth|rich|class|status/, zh: /城市|郊区|农村|社区|贫困|富裕|阶层/ },
      { title: '国际关系与外交边界', sceneTag: '读 公共治理', topic: 'government', en: /diplom|foreign|treaty|sovereign|border|nation|sanction|alliance|embassy|global/, zh: /外交|条约|主权|边界|制裁|国际/ },
      { title: '伦理责任与社会信任', sceneTag: '写 法律社会', topic: 'society', en: /duty|obligat|responsib|integrity|trust|accountab|transparen|bias|prejudice|fair/, zh: /义务|责任|诚信|信任|透明|偏见|公正/ },
      { title: '治理政策高频核心名词', sceneTag: '写 Task2 政府', topic: 'government' },
      { title: '法律社会高频核心动词', sceneTag: '写 法律社会', topic: 'government' },
      { title: '公共治理高频形容词', sceneTag: '读 公共治理', topic: 'government' },
      { title: '社会议题论证常用名词', sceneTag: '写 法律社会', topic: 'society' },
      { title: '制度约束与授权动词集', sceneTag: '写 Task2 政府', topic: 'government' },
      { title: '社会现象描述形容词集', sceneTag: '写 法律社会', topic: 'society' },
      { title: '政务与秩序拓展名词集', sceneTag: '读 公共治理', topic: 'government' },
      { title: '正义公平高频表达词汇', sceneTag: '写 法律社会', topic: 'society' },
      { title: '社会变革与治理动词集', sceneTag: '写 Task2 政府', topic: 'government' },
      { title: '公共事务进阶形容词', sceneTag: '读 公共治理', topic: 'government' },
      { title: '法律秩序拓展词汇汇总', sceneTag: '写 法律社会', topic: 'government' },
      { title: '公民社会通用核心名词', sceneTag: '写 法律社会', topic: 'society' },
      { title: '政策论证通用核心动词', sceneTag: '写 Task2 政府', topic: 'government' },
      { title: '社会治理综合高阶词汇', sceneTag: '读 公共治理', topic: 'government' },
    ],
  },
  {
    key: 'biz_econ_work',
    examBoard: '商业经济、职场与全球化',
    startChapter: 147,
    chapterCount: 26, // Ch.147–172 (26 ch)
    examSkills: ['reading', 'writing', 'speaking'],
    defaultTopic: 'economy',
    zhKw: /经济|商业|贸易|市场|供需|价格|成本|利润|盈利|亏损|收入|支出|预算|财务|会计|审计|资金|资本|投资|融资|股票|证券|债券|基金|银行|信贷|贷款|利息|利率|汇率|货币|现金|付款|账单|发票|税收|债务|破产|通胀|衰退|繁荣|增长|公司|企业|集团|品牌|产品|商品|销售|零售|批发|营销|广告|顾客|客户|消费者|购买|消费|竞争|垄断|合并|收购|合作|谈判|合同|协议|条款|赔偿|工资|薪水|奖金|佣金|福利|雇佣|招聘|解雇|退休|失业|职位|职业|行业|职场|员工|老板|经理|主管|领导|晋升|效率|生产率|物流|仓库|货运|出口|进口|关税|全球|跨国/,
    enKw: /\b(econom|business|commerce|commercial|trade|trading|market|supply|demand|price|cost|expense|profit|loss|revenue|income|earn|budget|financ|account|audit|capital|fund|invest|investor|stock|share|bond|equity|bank|credit|loan|debt|borrow|lend|interest|currency|dollar|euro|pound|cash|coin|pay|payment|bill|invoice|receipt|tariff|bankrupt|inflat|deflate|recess|boom|prosper|growth|gdp|company|firm|corporat|enterprise|agency|startup|brand|product|merchandise|sell|sale|retail|wholesale|advertis|promot|customer|client|consumer|buy|purchas|shop|compet|monopol|merge|merger|acquir|acquisit|partner|negotiat|bargain|contract|agreement|deal|clause|compensat|wage|salary|bonus|commission|fee|fare|rent|employ|employer|employee|hire|recruit|resign|fire|dismiss|retire|unemploy|job|career|profession|occupat|vocation|work|worker|staff|boss|manager|executive|director|leader|supervis|promot|efficien|productiv|output|cargo|freight|export|import|global|multination|overseas|warehouse|logistics|dividend|asset|liabilit|margin|turnover|surplus|deficit|quota|slump|venture|entrepreneur|franchise|stakeholder|shareholder)\b/i,
    chapters: [
      { title: '宏观经济与增长周期', sceneTag: '读 商业经济', topic: 'economy', en: /econom|gdp|inflat|deflate|recess|boom|prosper|slump|surplus|deficit|growth|global/, zh: /经济|通胀|衰退|繁荣|增长|周期|赤字/ },
      { title: '市场供需与价格竞争', sceneTag: '读 商业经济', topic: 'economy', en: /market|supply|demand|price|compet|monopol|quota|margin|turnover/, zh: /市场|供需|价格|竞争|垄断|配额/ },
      { title: '企业管理与战略合作', sceneTag: '读 商业经济', topic: 'economy', en: /company|firm|corporat|enterprise|agency|merge|acquir|partner|executive|director|stakeholder|shareholder/, zh: /公司|企业|合并|收购|合作|主管|股东/ },
      { title: '职场招聘与雇佣关系', sceneTag: '写 Task2 职场', topic: 'economy', en: /employ|hire|recruit|resign|dismiss|retire|unemploy|worker|staff|career|profession|occupat|vocation/, zh: /雇佣|招聘|辞职|解雇|退休|失业|职业|职场/ },
      { title: '薪酬福利与成本核算', sceneTag: '写 Task2 职场', topic: 'economy', en: /wage|salary|bonus|commission|fee|fare|cost|expense|budget|compensat|income|earn/, zh: /工资|薪水|奖金|佣金|成本|预算|收入|赔偿/ },
      { title: '金融银行与信贷投资', sceneTag: '读 商业经济', topic: 'economy', en: /financ|bank|credit|loan|debt|borrow|lend|interest|capital|fund|invest|currency|cash|coin/, zh: /金融|银行|信贷|贷款|债务|投资|资金|货币/ },
      { title: '股市证券与财务审计', sceneTag: '读 商业经济', topic: 'economy', en: /stock|share|bond|equity|dividend|asset|liabilit|account|audit|profit|loss|revenue|bankrupt/, zh: /股票|证券|债券|资产|负债|会计|审计|利润|破产/ },
      { title: '国际贸易与物流仓储', sceneTag: '说 全球化', topic: 'economy', en: /trade|export|import|tariff|cargo|freight|warehouse|logistics|overseas|multination|commerce/, zh: /贸易|出口|进口|关税|货运|物流|仓库|跨国/ },
      { title: '消费营销与零售服务', sceneTag: '说 全球化', topic: 'economy', en: /brand|product|merchandise|sell|sale|retail|wholesale|customer|client|consumer|buy|purchas|bill|invoice|receipt/, zh: /品牌|商品|销售|零售|顾客|客户|消费|账单/ },
      { title: '合同谈判与创业创新', sceneTag: '写 Task2 职场', topic: 'economy', en: /negotiat|bargain|contract|agreement|deal|clause|venture|entrepreneur|startup|franchise|efficien|productiv/, zh: /谈判|合同|协议|条款|创业|效率|生产率/ },
      { title: '商业与经济高频名词', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '职场与运营高频动词', sceneTag: '写 Task2 职场', topic: 'economy' },
      { title: '商业决策高频形容词', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '财务贸易拓展核心词', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '职业发展高频名词集', sceneTag: '写 Task2 职场', topic: 'economy' },
      { title: '市场交易高频动词集', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '经济趋势描述形容词', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '管理与协作拓展词汇', sceneTag: '写 Task2 职场', topic: 'economy' },
      { title: '消费与全球化高频词', sceneTag: '说 全球化', topic: 'economy' },
      { title: '商务沟通高频动词集', sceneTag: '写 Task2 职场', topic: 'economy' },
      { title: '盈利与成本进阶词汇', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '组织与绩效核心形容词', sceneTag: '写 Task2 职场', topic: 'economy' },
      { title: '贸易与金融进阶名词', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '经济工作综合动词集', sceneTag: '读 商业经济', topic: 'economy' },
      { title: '商务职场核心副词词', sceneTag: '写 Task2 职场', topic: 'economy' },
      { title: '经济商业高阶综合词', sceneTag: '读 商业经济', topic: 'economy' },
    ],
  },
  {
    key: 'listen_life',
    examBoard: '听力 Part 1–2 高频生活生存场景',
    startChapter: 173,
    chapterCount: 28, // Ch.173–200 (+ Ch.5 builtin = 29 ch)
    examSkills: ['listening', 'speaking'],
    defaultTopic: 'general',
    zhKw: /租|房|公寓|卧室|客厅|厨房|浴室|家具|沙发|桌子|椅子|床|灯|地毯|窗帘|门|窗|酒店|旅馆|预订|旅游|旅行|度假|景点|导游|地图|交通|汽车|火车|飞机|船|地铁|公交|出租|车站|机场|航班|行李|护照|签证|票|驾照|餐厅|饭店|菜单|早餐|午餐|晚餐|食物|蔬菜|水果|肉|鱼|饮料|咖啡|茶|糖|盐|烹饪|衣服|衬衫|外套|裤子|鞋|帽|包|商店|超市|折扣|收据|邮局|包裹|信件|信封|邮票|医院|诊所|医生|护士|病人|药|疾病|感冒|发烧|咳嗽|疼痛|伤口|过敏|体检|身体|头|手|脚|眼|耳|口|鼻|心脏|营养|维生素|运动|游泳|跑步|足球|篮球|健身|俱乐部|爱好|电影|音乐会|公园|花园|宠物|猫|狗|钥匙|电话|地址|邮编|预约|申请|会员|维修|清洁|洗衣|垃圾|邻居|冰箱|微波炉|烤箱|碗|盘|杯|刀|叉|勺|颜色|形状|尺寸|重量|米|公斤/,
    enKw: /\b(rent|rental|lease|landlord|tenant|flat|apartment|dorm|house|home|room|bedroom|kitchen|bathroom|toilet|shower|balcony|garage|garden|yard|furniture|sofa|couch|table|chair|desk|bed|pillow|blanket|curtain|carpet|rug|lamp|shelf|drawer|cabinet|fridge|oven|stove|microwave|cup|glass|plate|bowl|fork|knife|spoon|kettle|hotel|hostel|motel|inn|resort|booking|reserv|reception|travel|trip|tour|tourist|journey|holiday|vacat|sightsee|guide|map|direction|compass|north|south|east|west|left|right|straight|bus|coach|train|rail|subway|tram|taxi|cab|bicycle|bike|car|truck|van|ferry|ship|boat|plane|flight|airport|station|platform|ticket|fare|luggage|baggage|suitcase|backpack|passport|visa|customs|seat|window|aisle|restaurant|cafe|bakery|menu|waiter|dish|meal|breakfast|lunch|dinner|snack|food|vegetab|fruit|meat|beef|pork|chicken|bread|butter|cheese|milk|egg|rice|sugar|salt|pepper|spice|coffee|tea|juice|wine|beer|cook|bake|fry|boil|roast|shop|store|supermarket|mall|discount|refund|clothes|shirt|dress|coat|jacket|pants|trousers|skirt|hat|shoe|boot|sock|glove|scarf|bag|wallet|umbrella|watch|ring|post|mail|parcel|package|letter|envelope|stamp|address|phone|call|doctor|nurse|dentist|clinic|hospital|pharmacy|patient|medicine|pill|tablet|drug|dose|disease|illness|cold|flu|fever|cough|pain|ache|headache|injury|wound|bruise|burn|allergy|blood|heart|lung|stomach|neck|arm|hand|finger|leg|foot|knee|eye|ear|nose|mouth|tooth|skin|bone|muscle|vitamin|diet|protein|calorie|sport|swim|run|jog|walk|tennis|soccer|football|basketball|golf|gym|fitness|club|hobby|concert|exhibition|park|zoo|pet|dog|cat|key|lock|repair|fix|clean|wash|laundry|soap|towel|brush|bucket|color|colour|circle|square|round|heavy|light|meter|metre|kilogram|gram|litre|liter|inch|mile|pound|ounce|hour|minute|second|morning|afternoon|evening|night|week|month|year|spring|summer|autumn|winter|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
    chapters: [
      { title: '租房住宿与家具设施', sceneTag: '听 租房旅游', topic: 'society', en: /rent|lease|landlord|tenant|flat|apartment|dorm|bedroom|kitchen|bathroom|shower|balcony|garage|furniture|sofa|couch|pillow|blanket|curtain|carpet|rug|lamp|shelf|drawer|cabinet/, zh: /租|房|公寓|卧室|客厅|厨房|浴室|家具|沙发|床|灯|地毯|窗帘/ },
      { title: '酒店预订与入住服务', sceneTag: '听 租房旅游', topic: 'society', en: /hotel|hostel|motel|inn|resort|booking|reserv|reception|lobby|luggage|baggage|suitcase|check/, zh: /酒店|旅馆|预订|入住|行李|前台/ },
      { title: '旅游观光与交通出行', sceneTag: '听 租房旅游', topic: 'society', en: /travel|trip|tour|tourist|journey|holiday|vacat|sightsee|guide|bus|coach|train|rail|subway|tram|taxi|cab|bicycle|bike|ferry|ship|boat/, zh: /旅游|旅行|度假|景点|导游|公交|火车|地铁|出租|船|交通/ },
      { title: '机场海关与票务护照', sceneTag: '听 租房旅游', topic: 'society', en: /plane|flight|airport|station|platform|ticket|fare|backpack|passport|visa|customs|seat|aisle/, zh: /飞机|航班|机场|车站|票|护照|签证|海关/ },
      { title: '餐饮美食与厨房用具', sceneTag: '听 P1–2 拼写', topic: 'general', en: /restaurant|cafe|bakery|menu|waiter|dish|meal|breakfast|lunch|dinner|snack|food|vegetab|fruit|meat|beef|pork|chicken|bread|butter|cheese|milk|egg|rice|sugar|salt|pepper|spice|coffee|tea|juice|wine|beer|cook|bake|fry|boil|roast|fridge|oven|stove|microwave|plate|bowl|fork|knife|spoon|kettle|cup/, zh: /餐厅|菜单|早|午|晚|食物|蔬菜|水果|肉|饮料|咖啡|茶|糖|盐|烹饪|厨|冰箱|烤箱|碗|盘|杯|刀|叉|勺/ },
      { title: '日常购物与服饰鞋帽', sceneTag: '听 P1–2 拼写', topic: 'general', en: /shop|store|supermarket|mall|discount|refund|clothes|shirt|dress|coat|jacket|pants|trousers|skirt|hat|shoe|boot|sock|glove|scarf|bag|wallet|umbrella|watch|ring/, zh: /商店|超市|折扣|衣服|衬衫|外套|裤|鞋|帽|包|伞|表/ },
      { title: '医疗就诊与身体部位', sceneTag: '听 校园医疗', topic: 'health', en: /doctor|nurse|dentist|clinic|hospital|pharmacy|patient|medicine|pill|tablet|drug|dose|blood|heart|lung|stomach|neck|arm|hand|finger|leg|foot|knee|eye|ear|nose|mouth|tooth|skin|bone|muscle/, zh: /医院|诊所|医生|护士|病人|药|身体|心脏|手|脚|眼|耳|口|鼻|牙|骨|肌/ },
      { title: '常见疾病与健康营养', sceneTag: '听 校园医疗', topic: 'health', en: /disease|illness|cold|flu|fever|cough|pain|ache|headache|injury|wound|bruise|burn|allergy|vitamin|diet|protein|calorie|health/, zh: /病|感冒|发烧|咳嗽|疼|痛|伤|过敏|营养|维生素|健康/ },
      { title: '运动健身与休闲爱好', sceneTag: '听 P1–2 拼写', topic: 'health', en: /sport|swim|run|jog|walk|tennis|soccer|football|basketball|golf|gym|fitness|club|hobby|concert|exhibition|park|zoo/, zh: /运动|游泳|跑步|球|健身|俱乐部|爱好|音乐会|展览|公园/ },
      { title: '邮局银行与日常事务', sceneTag: '听 P1–2 拼写', topic: 'society', en: /post|mail|parcel|package|letter|envelope|stamp|address|phone|call|key|lock|repair|fix|clean|wash|laundry|soap|towel|brush|bucket/, zh: /邮局|包裹|信|邮票|地址|电话|钥匙|维修|清洁|洗衣|毛巾/ },
      { title: '方位地图与时间日期', sceneTag: '听 P1–2 拼写', topic: 'general', en: /map|direction|compass|north|south|east|west|straight|spring|summer|autumn|winter|january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|hour|minute|second|month|week|morning|afternoon|evening|night/, zh: /地图|方向|东|南|西|北|春|夏|秋|冬|星期|小时|分钟|早晨|下午/ },
      { title: '颜色形状与计量单位', sceneTag: '听 P1–2 拼写', topic: 'general', en: /color|colour|circle|square|round|heavy|light|meter|metre|kilogram|gram|litre|liter|inch|mile|pound|ounce/, zh: /颜色|形状|圆形|方|重量|尺寸|米|公斤|克/ },
      { title: '宠物照料与居家生活', sceneTag: '听 P1–2 拼写', topic: 'society', en: /pet|dog|cat|garden|yard|house|home|room|window|door|desk|table|chair/, zh: /宠物|猫|狗|花园|门|窗|桌|椅/ },
      { title: '生活场景高频名词精选', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '日常高频动作动词一', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '日常高频动作动词二', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '生活描述高频形容词', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '口语交流高频副词', sceneTag: '说 日常表达', topic: 'general' },
      { title: '高频生活实用动词汇总', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '生活常用抽象名词汇总', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '高频描述性形容词汇总', sceneTag: '说 日常表达', topic: 'general' },
      { title: '核心高频综合动词一', sceneTag: '读 核心高频', topic: 'general' },
      { title: '核心高频综合动词二', sceneTag: '读 核心高频', topic: 'general' },
      { title: '核心高频综合名词一', sceneTag: '读 核心高频', topic: 'general' },
      { title: '核心高频综合名词二', sceneTag: '读 核心高频', topic: 'general' },
      { title: '核心高频综合形容词', sceneTag: '读 核心高频', topic: 'general' },
      { title: '日常高频实用表达汇总', sceneTag: '听 P1–2 拼写', topic: 'general' },
      { title: '高频核心综合词总汇', sceneTag: '读 核心高频', topic: 'general' },
    ],
  },
];

// Listening scenario clusters (60 unique chapter titles, zero placeholders)
const LISTENING_TITLES = [
  '租房公寓与房屋构件', '家具陈设与居家软装', '厨房餐具与烹饪器皿', '食材蔬果与日常饮食', '饮料甜品与餐厅菜单',
  '交通工具与道路设施', '酒店旅馆与旅游景点', '机场港口与行李票务', '服装配饰与材质面料', '鞋帽穿戴与日常护理',
  '购物商场与收银凭证', '邮局银行与预约登记', '医院诊所与日常药物', '身体部位与常见症状', '运动场馆与户外休闲',
  '音乐乐器与演出展览', '校园建筑与课堂用品', '图书资料与实验设备', '办公文具与通信设备', '时间日程与季节天气',
  '自然地貌与水岸景观', '森林花卉与园艺植物', '常见动物与昆虫鸟类', '建筑石材与木工建材', '金属矿产与手工工具',
  '颜色纹理与形状尺寸', '方位指引与空间位置', '社区活动与俱乐部设施', '维修清洁与安全防护', '家庭成员与社交称谓',
  '生活易混拼写动词', '日常高频拼写形容词', '高频双写字母易错词', '高频静音字母易错词', '日常高频名词补遗',
  '学术讲座环境与生态', '学术讲座地理与气象', '学术讲座生物与物种', '学术讲座农业与食品', '学术讲座能源与材料',
  '学术讲座物理与力学', '学术讲座化学与实验', '学术讲座工程与建筑', '学术讲座天文与航海', '学术讲座历史与考古',
  '学术讲座艺术与文物', '学术讲座教育与教学', '学术讲座心理与感知', '学术讲座社会与人口', '学术讲座商业与经济',
  '学术讲座高频名词一', '学术讲座高频名词二', '学术高频后缀拼写词', '学术高频长词拼写一', '学术高频长词拼写二',
  '易混淆元音拼写词组', '学术讲座常用动词一', '学术讲座常用动词二', '学术讲座常用形容词', '听力综合高错拼总汇',
];

const WRITING_SPEAKING_TITLES = [
  '上升增长与激增动词', '下降跌落与骤减动词', '波动稳定与达峰表达', '幅度速度精准副词', '程度显著与微弱修饰',
  '比例占比与数量对比', '比较异同与超越表达', '空间方位与相邻关系', '地图新建与改建动词', '地图拆除与迁移表达',
  '流程过滤与加热工序', '流程混合与加工转换', '流程封装与输送阶段', '图表数据与区间名词', '逻辑转折与因果衔接',
  '递进补充与总结过渡', '数据估算与精确副词', '趋势变化高频形容词', '对比分析高频形容词', '空间布局与形状描述',
  '流程环节与原料描述', '小作文核心高频动词', '小作文精准修饰副词', '图表作文常用名词集', '小作文综合同义替换',
  '大作文因果与影响动词', '大作文支持与反对表达', '大作文解决与缓解方案', '大作文问题与挑战名词', '大作文益处与弊端词汇',
  '大作文教育与成长母题', '大作文科技与媒体母题', '大作文环保与能源母题', '大作文政府与政策母题', '大作文法律与犯罪母题',
  '大作文经济与职场母题', '大作文社会与公平母题', '大作文健康与生活母题', '大作文文化与传统母题', '大作文全球化母题词汇',
  '论证观点与评价形容词', '态度立场与确定程度词', '逻辑推演与假设表达', '学术论证核心动词一', '学术论证核心动词二',
  '抽象概念高频论证名词', '正面影响与积极评价词', '负面影响与批判评价词', '措施推动与限制动词集', '改革创新与演变表达',
  '责任义务与合作动词集', '判断衡量与分析动词集', '大作文核心高分形容词', '大作文高级衔接副词集', '写作论证拓展动词精选',
  '写作论证拓展形容词集', '学术议论文高频名词一', '学术议论文高频名词二', '高分同替核心动词汇总', '议论文输出综合词汇',
  '口语人物性格正向描绘', '口语人物气质与特点词', '口语喜悦赞叹与欣赏词', '口语压力烦恼与负面感', '口语日常习惯与偏好词',
  '口语休闲体验与感受词', '口语工作学习描述表达', '口语环境氛围与地点词', '口语自然地道态度副词', '口语事件评价形容词集',
  '口语高频动态动作升级', '口语观点阐述常用动词', '口语生活场景生动描绘', '口语高频同义替换一', '口语自然高分表达总汇',
];

const FOUNDATION_TITLES_PREFIX = [
  '四级基础高频动词', '四级核心基础名词', '四级高频描述形容词', '四级日常交流动词', '四级实用场景名词',
  '四级基础动作与变化', '四级高频状态形容词', '四级基础逻辑与副词', '四级阅读常见动词', '四级听力常见名词',
  '四级高频情感与态度', '四级日常工作与生活', '四级高频抽象名词', '四级常见属性形容词', '四级综合核心补漏',
  '六级阅读核心动词', '六级进阶学术名词', '六级论证高频形容词', '六级深度理解副词', '六级社会与文化词汇',
  '六级科技与自然词汇', '六级经济与管理词汇', '六级教育与心理词汇', '六级进阶综合补漏', '基础学术过渡精选',
];
const SUB_LABELS = ['甲辑', '乙辑', '丙辑', '丁辑', '戊辑', '己辑'];

function buildDistinctTitles(prefixes, count) {
  const titles = [];
  for (let i = 0; i < count; i++) {
    const p = prefixes[i % prefixes.length];
    const round = Math.floor(i / prefixes.length);
    titles.push(round === 0 ? p : `${p}·${SUB_LABELS[(round - 1) % SUB_LABELS.length]}`);
  }
  return titles;
}

const FOUNDATION_TITLES = buildDistinctTitles(FOUNDATION_TITLES_PREFIX, 125);
const ACADEMIC_TITLES_PREFIX = [
  '学术论证高阶动词', 'Passage 3 抽象名词', '学科分析精准形容词', '学术评价与批判表达', '科研推理高阶动词',
  '人文社科高阶词汇', '自然生命高阶词汇', '工程理化高阶词汇', '法律政经高阶词汇', '文学艺术高阶词汇',
  '哲学思辨抽象名词', '逻辑严谨高阶副词', '学术修辞精准动词', '复杂状态高阶形容词', '高难长难句核心词',
  '冲 7.5+ 学术动词', '冲 7.5+ 抽象名词', '冲 7.5+ 学术形容词',
];
const ACADEMIC_TITLES = buildDistinctTitles(ACADEMIC_TITLES_PREFIX, 90);

const LISTENING_ZH_KW = /租|房|公寓|旅|酒店|预订|交通|票|行李|护照|餐|食|菜|果|饮|衣|鞋|帽|包|店|邮|医|病|药|痛|身|运|球|游|健|乐|园|宠|花|草|家具|厨|卫|色|形|重|长|宽|厚|时|日|月|季|天气|冷|热|雨|雪|风|云|声|音|电话|地址|方位|地图|图书馆|讲座|实验|课程|作业|报告|设备|材料|木|石|铁|纸|布|皮|线|绳|袋|瓶|箱|盒|工具|维修|清洁|安全|急救|保险|会员|报名|注册|活动|展览|表演|广场|街道|桥|楼|层|室|门|窗|灯|水|电|气|煤|暖/;
const LISTENING_EN_KW = /\b(book|reserv|room|flat|hostel|hotel|cabin|tent|camp|tour|trip|bus|train|ferry|port|flight|ticket|seat|bag|pack|coat|shoe|hat|shirt|skirt|sock|glove|dress|belt|boot|food|meal|cake|pie|soup|salad|bread|meat|fruit|apple|pear|orange|lemon|grape|berry|banana|tomato|potato|onion|garlic|carrot|corn|bean|pea|nut|milk|cheese|cream|yogurt|butter|egg|oil|salt|sugar|honey|jam|tea|coffee|juice|water|wine|beer|cup|mug|bowl|dish|plate|fork|spoon|knife|pan|pot|oven|stove|fridge|lamp|bulb|desk|chair|sofa|stool|bench|bed|sheet|towel|soap|brush|comb|mirror|clock|watch|bell|ring|key|lock|door|gate|wall|roof|floor|stair|hall|lift|yard|lawn|fence|pool|park|path|road|lane|street|square|tower|bridge|canal|harbor|harbour|beach|cliff|cave|hill|pond|lake|farm|barn|shed|wood|pine|oak|stone|brick|clay|sand|steel|iron|gold|silver|copper|glass|paper|card|cloth|wool|silk|cotton|leather|rubber|paint|ink|glue|tape|rope|wire|nail|screw|hammer|drill|saw|box|bin|jar|tin|can|bottle|tube|clinic|nurse|dentist|pill|cold|flu|cough|pain|ache|burn|cut|skin|bone|foot|knee|arm|hand|neck|head|face|nose|ear|eye|tooth|hair|swim|sail|row|surf|ski|skate|climb|hike|cycle|ride|jog|jump|run|kick|ball|club|team|match|race|prize|stage|show|film|movie|play|band|song|piano|drum|guitar|violin|flute|craft|sew|knit|cook|bake|wash|iron|sweep|dust|tidy|ship|post|mail|stamp|form|list|note|sign|flag|map|plan|chart|guide|rule|hour|week|month|season|autumn|winter|spring|summer|weather|wind|rain|snow|fog|mist|storm|sun|cloud|frost|ice|heat|warm|cool|cold|dry|wet|loud|soft|quiet|bright|dark|round|square|wide|narrow|thick|thin|rough|smooth|sharp|heavy|light|fresh|sweet|sour|bitter|salty|spicy)\b/i;

const WRITING_TASK1_KW = /\b(increas|decreas|rise|rose|fall|drop|climb|soar|surge|plunge|plummet|decline|dwindle|shrink|expand|grow|peak|plateau|fluctuat|stabili[sz]|level|dip|slump|rocket|doubl|tripl|halv|exceed|surpass|outnumber|overtake|account|compris|consist|constitut|represent|proportion|percent|ratio|rate|trend|figure|statistic|average|median|range|gap|margin|shift|contrast|compare|comparison|similar|identical|different|differ|distinct|whereas|while|however|nonetheless|nevertheless|furthermore|moreover|consequently|therefore|subsequently|meanwhile|adjacent|opposite|parallel|diagonal|vertical|horizontal|surround|border|locat|situat|replace|convert|transform|redevelop|renovate|demolish|construct|erect|relocate|extend|enlarge|widen|narrow|process|stage|phase|step|cycle|filter|grind|heat|cool|mix|blend|compress|extract|purify|refine|ferment|roast|dry|freeze|melt|evaporat|condens|pump|drain|pour|seal|label|package|distribute|deliver|transport|dramatic|sharp|steep|rapid|sudden|marked|significant|substantial|considerable|gradual|steady|moderate|slight|marginal|minimal|negligible|constant|consistent|erratic|volatile|trough|roughly|approximately|nearly|almost|precisely|exactly|respectively|overall|noticeably|markedly|sharply|steadily|gradually|slightly|substantially|considerably|marginally)\b/i;

const WRITING_SPEAKING_ZH_KW = /增|减|升|降|波动|趋势|比例|占比|对比|比较|显著|明显|急剧|平稳|逐渐|略微|大幅|大约|然而|因此|此外|同时|导致|引起|促成|改善|恶化|缓解|加剧|解决|影响|效应|优势|劣势|益处|弊端|反对|支持|观点|论证|结论|因素|原因|结果|措施|方案|建议|重要|关键|必要|普遍|罕见|独特|典型|传统|现代|创新|高效|便捷|舒适|方便|有趣|令人|深刻|积极|消极|有效|无效|合理|公平|公正|平等|自由|独立|自信|热情|耐心|诚实|谨慎|灵活|坚强|勇敢|友好|礼貌|负责|专注|平衡|协调|适应|克服|面临|挑战|机遇|潜力|价值|意义|目的|目标|成就|成功|失败|经验|能力|态度|习惯|生活方式|人际|沟通|合作|竞争|压力|放松|享受|欣赏|满意|失望|遗憾|惊讶|困惑|担心|希望|期待|坚持|放弃|选择|决定|改变|发展|进步|提高|促进|限制|阻止|鼓励|允许|禁止|要求|提供|满足|承担|忽视|强调|表明|显示|证明|说明|体现|反映|揭示|值得|倾向|偏爱|适合|涉及|基于|有助于/;

function normalizeWordId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractBuiltinWordIds() {
  const txt = fs.readFileSync(BUILTIN_WORDS_PATH, 'utf8');
  const start = txt.indexOf('const RAW_BUILTIN_WORDS');
  const end = txt.indexOf('const BUILTIN_WORD_ENRICHMENTS');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Could not locate RAW_BUILTIN_WORDS in src/data/builtinWords.ts');
  }
  const section = txt.slice(start, end);
  const re = /word:\s*'([^']+)',\s*chapter:\s*(\d+),\s*orderInChapter:\s*(\d+)/g;
  const ids = new Set();
  let match;
  while ((match = re.exec(section)) !== null) {
    ids.add(normalizeWordId(match[1]));
  }
  if (ids.size !== 100) {
    throw new Error(`Expected 100 builtin words in builtinWords.ts, found ${ids.size}`);
  }
  return { ids };
}

function ensureEcdictCandidates() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (fs.existsSync(CANDIDATES_TSV_PATH) && fs.statSync(CANDIDATES_TSV_PATH).size > 500_000) {
    console.log(`[cache] Reusing ${CANDIDATES_TSV_PATH}`);
    return;
  }

  if (!fs.existsSync(SQLITE_DB_PATH)) {
    if (!fs.existsSync(MINI_CSV_PATH)) {
      console.log(`[fetch] Checking ecdict.mini.csv from ${MINI_CSV_URL}`);
      execFileSync('curl', ['-sSL', '--fail', '-o', MINI_CSV_PATH, MINI_CSV_URL], { stdio: 'inherit' });
    }
    if (!fs.existsSync(SQLITE_ZIP_PATH)) {
      console.log(`[fetch] Downloading ECDICT SQLite release to ${SQLITE_ZIP_PATH}`);
      execFileSync('curl', ['-sSL', '--fail', '-o', SQLITE_ZIP_PATH, SQLITE_ZIP_URL], { stdio: 'inherit' });
    }
    console.log(`[extract] Extracting ${SQLITE_ZIP_PATH} to ${CACHE_DIR}`);
    execFileSync('unzip', ['-o', SQLITE_ZIP_PATH, '-d', CACHE_DIR], { stdio: 'inherit' });
  }
  if (!fs.existsSync(SQLITE_DB_PATH)) {
    throw new Error(`stardict.db not found at ${SQLITE_DB_PATH}`);
  }

  console.log('[export] Exporting clean lemma candidates (with exchange + phonetic) via python3 sqlite3...');
  const pyScript = `
import sqlite3, re, sys
db_path, out_path = sys.argv[1], sys.argv[2]
conn = sqlite3.connect(db_path)
cur = conn.cursor()
cur.execute("""
    SELECT word, phonetic, definition, translation, pos, collins, oxford, tag, bnc, frq, exchange
    FROM stardict
    WHERE tag IS NOT NULL AND tag != ""
      AND phonetic IS NOT NULL AND trim(phonetic) != ""
      AND (
        (" " || tag || " ") LIKE "% ielts %"
        OR (" " || tag || " ") LIKE "% toefl %"
        OR (" " || tag || " ") LIKE "% gre %"
        OR (" " || tag || " ") LIKE "% cet6 %"
        OR (" " || tag || " ") LIKE "% cet4 %"
        OR (" " || tag || " ") LIKE "% ky %"
        OR (" " || tag || " ") LIKE "% gk %"
      )
""")
rows = cur.fetchall()
conn.close()

def clean_tsv(s):
    if s is None: return ""
    return str(s).replace("\\t", " ").replace("\\r\\n", "\\\\n").replace("\\n", "\\\\n").replace("\\r", "\\\\n")

def normalize_id(raw):
    s = raw.strip().lower()
    s = re.sub(r"['’]", "", s)
    s = re.sub(r"[^a-z0-9]+", "-", s)
    s = re.sub(r"^-+|-+$", "", s)
    return s

valid_re = re.compile(r"^[a-z][a-z-]{1,34}[a-z]$")
cjk_re = re.compile(r"[\\u4e00-\\u9fff]")
infl_ex_re = re.compile(r"(^|/)0:[^/]+")
infl_zh_re = re.compile(r"的(?:复数|过去式|过去分词|现在分词|第三人称单数|动名词|比较级|最高级|所有格|变形|缩略)")
eq_en_re = re.compile(r"[（(]\\s*(?:等于|同|=)\\s*[A-Za-z][A-Za-z\\s'-]*[）)]")

kept = {}
for row in rows:
    word, phonetic, definition, translation, pos, collins, oxford, tag, bnc, frq, exchange = row
    w = (word or "").strip()
    if not valid_re.match(w):
        continue
    if exchange and infl_ex_re.search(exchange):
        continue
    tr = (translation or "").strip()
    if not tr or not cjk_re.search(tr):
        continue
    if infl_zh_re.search(tr) or eq_en_re.search(tr):
        continue
    ph = (phonetic or "").strip()
    if not ph:
        continue
    wid = normalize_id(w)
    if not wid or len(wid) < 3:
        continue
    tags = set((tag or "").split())
    col = int(collins) if collins not in (None, "") else 0
    ox = int(oxford) if oxford not in (None, "") else 0
    score = (100 if "ielts" in tags else 0) + (20 if ox else 0) + col * 5 + (10 if definition else 0)
    prev = kept.get(wid)
    if prev is None or score > prev[0]:
        kept[wid] = (score, row)

with open(out_path, "w", encoding="utf-8") as f:
    for wid, (_, row) in sorted(kept.items()):
        word, phonetic, definition, translation, pos, collins, oxford, tag, bnc, frq, exchange = row
        f.write("\\t".join([
            wid, clean_tsv(word), clean_tsv(phonetic), clean_tsv(definition),
            clean_tsv(translation), clean_tsv(pos), str(collins or 0),
            str(oxford or 0), clean_tsv(tag), str(bnc or 0), str(frq or 0), clean_tsv(exchange)
        ]) + "\\n")
print(f"Exported {len(kept)} clean lemma candidates with UK phonetics")
`;
  execFileSync('python3', ['-c', pyScript, SQLITE_DB_PATH, CANDIDATES_TSV_PATH], {
    stdio: 'inherit',
  });
}

function normalizePhonetic(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 64 || /[一-龥]/.test(s)) return '';
  let ipa = s
    .replace(/^\/+|\/+$/g, '')
    .replace(/ә/g, 'ə')
    .replace(/:/g, 'ː')
    .replace(/'/g, 'ˈ')
    .replace(/,/g, 'ˌ')
    .replace(/\.([ˈˌ]?[a-zæɑɒɔəɜɪʊʌθðʃʒŋɡɹ]+)/g, 'ˌ$1')
    .replace(/\s+/g, ' ')
    .trim();
  return ipa ? `/${ipa}/` : '';
}

function mapRawPosToken(rawPrefix) {
  const p = rawPrefix.toLowerCase().replace(/\s+/g, '').replace(/\.$/, '');
  if (p === 'vt' || p === 'v.t') return ['vt.'];
  if (p === 'vi' || p === 'v.i') return ['vi.'];
  if (p === 'vt.vi' || p === 'vi.vt') return ['vt.', 'vi.'];
  if (p === 'v' || p === 'aux') return ['v.'];
  if (p === 'n' || p === 'pl' || p === 'abbr' || p === 'num' || p === 'art') return ['n.'];
  if (p === 'a' || p === 'adj') return ['adj.'];
  if (p === 'ad' || p === 'adv') return ['adv.'];
  if (p === 'prep') return ['prep.'];
  if (p === 'conj') return ['conj.'];
  if (p === 'pron') return ['pron.'];
  if (p === 'phrase' || p === 'phr') return ['phrase'];
  return [];
}

function mapEcdictRatioPos(posStr) {
  if (!posStr) return [];
  const items = [];
  for (const part of posStr.split('/')) {
    const [k, v] = part.split(':');
    const weight = Number(v) || 0;
    const mapped =
      k === 'n' ? 'n.'
      : k === 'v' ? 'v.'
      : k === 'j' ? 'adj.'
      : k === 'r' ? 'adv.'
      : k === 'i' ? 'prep.'
      : k === 'c' ? 'conj.'
      : k === 'p' ? 'pron.'
      : null;
    if (mapped) items.push({ pos: mapped, weight });
  }
  items.sort((a, b) => b.weight - a.weight);
  return items.map((x) => x.pos);
}

function cleanMeaningText(text) {
  let out = String(text || '');
  for (const [bad, good] of KNOWN_GLOSS_FIXES) {
    out = out.split(bad).join(good);
  }
  // Remove English-only parenthetical inflection notes such as "(bear的过去分词)" or "(equal to ...)"
  out = out
    .replace(/[（(][^）)]*[A-Za-z][^）)]*(?:复数|过去|分词|动名词|单数|比较|最高|等于|缩略|variant)[^）)]*[）)]/gi, '')
    .replace(/[（(]\s*[A-Za-z][A-Za-z\s'-]*\s*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[;,，；\s]+|[;,，；\s]+$/g, '')
    .trim();
  return out;
}

function truncateGloss(text, maxLen) {
  if (text.length <= maxLen) return text;
  const parts = text.split(/[，,；;]/).map((s) => s.trim()).filter(Boolean);
  let out = '';
  for (const p of parts) {
    const candidate = out ? `${out}，${p}` : p;
    if (candidate.length > maxLen && out.length > 0) break;
    out = candidate;
  }
  return out.length > maxLen ? out.slice(0, maxLen).replace(/[，,；;（(]+$/, '') : out;
}

function parsePosMeanings(translation, posRatio, isPhrase) {
  const lines = String(translation || '')
    .split('\\n')
    .map((ln) => ln.trim())
    .filter(Boolean);

  const generalEntries = [];
  const domainEntries = [];
  const cjkRe = /[\u4e00-\u9fff]/;

  for (const ln of lines) {
    const domainMatch = /^\[([^\]]{1,8})\]\s*(.+)$/.exec(ln);
    if (domainMatch) {
      const domainLabel = domainMatch[1].trim();
      const body = cleanMeaningText(domainMatch[2]);
      if (body && cjkRe.test(body) && ['经', '法', '医', '化', '计', '建', '政', '生', '心', '理'].includes(domainLabel)) {
        domainEntries.push({ domain: domainLabel, meaning: body });
      }
      continue;
    }

    const posMatch = /^(vt\.vi\.|vi\.vt\.|v\.t\.|v\.i\.|vt\.|vi\.|v\.|n\.|adj\.|adv\.|a\.|ad\.|prep\.|conj\.|pron\.|pl\.|num\.|aux\.|abbr\.|interj\.|int\.|art\.|pref\.|phr\.)\s*(.+)$/i.exec(ln);
    if (posMatch) {
      const rawPrefix = posMatch[1];
      if (/^(interj|int|pref)\./i.test(rawPrefix)) continue;
      const tags = isPhrase ? ['phrase'] : mapRawPosToken(rawPrefix);
      const meaning = cleanMeaningText(posMatch[2]);
      if (!tags.length || !meaning || !cjkRe.test(meaning)) continue;
      const compactMeaning = truncateGloss(meaning, 58);
      if (!compactMeaning) continue;
      for (const tag of tags) {
        if (!ALLOWED_POS.has(tag)) continue;
        generalEntries.push({ pos: tag, meaning: compactMeaning });
      }
      continue;
    }

    const body = cleanMeaningText(ln);
    if (body && cjkRe.test(body) && !/^[a-zA-Z\s.,;'-]+$/.test(body)) {
      const fallbackPos = isPhrase ? 'phrase' : mapEcdictRatioPos(posRatio)[0] || 'n.';
      generalEntries.push({ pos: fallbackPos, meaning: truncateGloss(body, 58) });
    }
  }

  const merged = [];
  const byPos = new Map();
  for (const item of generalEntries) {
    if (!ALLOWED_POS.has(item.pos) || byPos.has(item.pos)) continue;
    byPos.set(item.pos, item);
    merged.push(item);
    if (merged.length >= 3) break;
  }

  if (merged.length === 0 && domainEntries.length > 0) {
    const fallbackPos = isPhrase ? 'phrase' : mapEcdictRatioPos(posRatio)[0] || 'n.';
    const d = domainEntries[0];
    merged.push({ pos: fallbackPos, meaning: truncateGloss(`（${d.domain}）${d.meaning}`, 58) });
  }

  if (merged.length === 0) return null;
  return { pos: Array.from(new Set(merged.map((m) => m.pos))), posMeanings: merged };
}

function computeFrequency({ collins, oxford, bnc, frq, tags }) {
  const ranks = [];
  if (bnc > 0) ranks.push(bnc);
  if (frq > 0) ranks.push(frq);
  const bestRank = ranks.length > 0 ? Math.min(...ranks) : 999999;

  if (oxford === 1 || collins >= 4 || bestRank <= 4000 || (collins >= 3 && tags.has('ielts'))) {
    return 'high';
  }
  if (collins >= 2 || bestRank <= 13000 || tags.has('ielts') || tags.has('cet4') || tags.has('cet6')) {
    return 'medium';
  }
  return 'low';
}

function buildLetterStructure(word) {
  const clean = word.trim();
  if (clean.includes(' ')) return clean.split(/\s+/).join(' · ');
  if (clean.includes('-')) return clean.split('-').join(' - ');
  if (clean.length <= 4) return clean;
  const parts = [];
  let buf = '';
  const isVowel = (ch) => /[aeiouy]/i.test(ch);
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buf += ch;
    const next = clean[i + 1];
    const next2 = clean[i + 2];
    if (next && next2 && isVowel(ch) && !isVowel(next) && isVowel(next2) && buf.length >= 2 && clean.length - (i + 1) >= 2) {
      parts.push(buf);
      buf = '';
    } else if (
      next && next2 && !isVowel(ch) && !isVowel(next) && ch !== next && isVowel(next2) &&
      buf.length >= 2 && clean.length - (i + 1) >= 2 &&
      !/(?:ch|sh|th|ph|wh|gh|tr|dr|br|cr|fr|gr|pr|pl|bl|cl|fl|gl|sl|st|sp|sc|sk|sm|sn|sw|qu|ck|ng)$/i.test(ch + next)
    ) {
      parts.push(buf);
      buf = '';
    } else if (next && !isVowel(ch) && ch === next && buf.length >= 2 && clean.length - (i + 1) >= 2) {
      parts.push(buf);
      buf = '';
    }
  }
  if (buf) parts.push(buf);
  if (parts.length <= 1 || parts.some((p) => p.length === 1 && parts.length > 2)) return clean;
  return parts.join(' · ');
}

function isSpellingTricky(w) {
  if (w.length < 5 || w.length > 16) return false;
  return /([a-z])\1/.test(w) || /(tion|sion|ence|ance|able|ible|eous|ious|ough|augh|ight|ph|rh|gn|kn|ps|wr|mb$|mn$|bt$)/.test(w);
}

function isAcademicWord(w, tags, rankBest) {
  return tags.has('gre') || tags.has('toefl') || (w.length >= 8 && rankBest > 4000);
}

function loadCandidates(builtinIds) {
  const raw = fs.readFileSync(CANDIDATES_TSV_PATH, 'utf8');
  const lines = raw.split('\n').filter(Boolean);
  const candidates = [];
  let skippedBuiltin = 0;
  let skippedInvalid = 0;

  for (const line of lines) {
    const cols = line.split('\t');
    if (cols.length < 12) {
      skippedInvalid++;
      continue;
    }
    const [id, word, phoneticRaw, definitionRaw, translationRaw, posRatio, collinsStr, oxfordStr, tagStr, bncStr, frqStr, exchangeRaw] = cols;
    const normId = normalizeWordId(word);
    if (!normId || normId !== id || builtinIds.has(normId)) {
      if (builtinIds.has(normId)) skippedBuiltin++;
      else skippedInvalid++;
      continue;
    }
    const cleanWord = word.trim();
    if (
      cleanWord.length < 3 ||
      /^[A-Z]/.test(cleanWord) ||
      cleanWord.includes(' ') ||
      TRIVIAL_STOPWORDS.has(cleanWord.toLowerCase()) ||
      !/^[a-z][a-z-]*[a-z]$/.test(cleanWord)
    ) {
      skippedInvalid++;
      continue;
    }
    if (exchangeRaw && INFLECTION_EXCHANGE_RE.test(exchangeRaw)) {
      skippedInvalid++;
      continue;
    }
    if (INFLECTION_ZH_RE.test(translationRaw) || EQUALS_EN_ZH_RE.test(translationRaw)) {
      skippedInvalid++;
      continue;
    }
    if (/C\d+T\d+P\d+/i.test(translationRaw) || /C\d+T\d+P\d+/i.test(definitionRaw)) {
      skippedInvalid++;
      continue;
    }

    const uk = normalizePhonetic(phoneticRaw);
    if (!uk) {
      skippedInvalid++;
      continue;
    }

    const parsed = parsePosMeanings(translationRaw, posRatio, false);
    if (!parsed) {
      skippedInvalid++;
      continue;
    }

    const tags = new Set(tagStr.split(/\s+/).filter(Boolean));
    const collins = Number(collinsStr) || 0;
    const oxford = Number(oxfordStr) || 0;
    const bnc = Number(bncStr) || 0;
    const frq = Number(frqStr) || 0;
    const frequency = computeFrequency({ collins, oxford, bnc, frq, tags });
    const searchBlobEn = `${cleanWord} ${definitionRaw.replace(/\\n/g, ' ').slice(0, 140)}`;
    const searchBlobZh = parsed.posMeanings.map((m) => m.meaning).join(' ');
    const rankBest = Math.min(bnc > 0 ? bnc : 99999, frq > 0 ? frq : 99999);
    const freqBonus = Math.max(0, 30 - Math.log10(Math.max(10, rankBest)) * 6);
    const qualityScore =
      15 + collins * 4 + (oxford ? 8 : 0) + Math.min(10, parsed.posMeanings.length * 3) + freqBonus;

    candidates.push({
      id: normId,
      word: cleanWord,
      phonetics: { uk },
      pos: parsed.pos,
      posMeanings: parsed.posMeanings,
      frequency,
      tags,
      collins,
      oxford,
      bnc,
      frq,
      qualityScore,
      letterStructure: buildLetterStructure(cleanWord),
      searchBlobEn,
      searchBlobZh,
      isSpellingTricky: isSpellingTricky(cleanWord),
      isAcademicWord: isAcademicWord(cleanWord, tags, rankBest),
    });
  }

  console.log(`[load] Loaded ${candidates.length} clean lemma candidates with 100% UK IPA (skippedBuiltin=${skippedBuiltin}, skippedInvalid=${skippedInvalid})`);
  return candidates;
}

function scoreBoard(c, board) {
  let score = 0;
  if (board.enKw.test(c.word)) score += 10;
  if (board.zhKw.test(c.searchBlobZh)) score += 8;
  if (board.enKw.test(c.searchBlobEn)) score += 4;
  return score;
}

function scoreChapterCluster(c, chDef) {
  if (!chDef.en && !chDef.zh) return 0;
  let score = 0;
  if (chDef.en && chDef.en.test(c.word)) score += 12;
  if (chDef.zh && chDef.zh.test(c.searchBlobZh)) score += 9;
  if (chDef.en && chDef.en.test(c.searchBlobEn)) score += 4;
  return score;
}

function buildCorePack(candidates) {
  const TARGET_TOTAL = 3900; // Ch.6–200 = 195 chapters × 20 words
  const usedIds = new Set();

  // Prefer genuine non-zk IELTS lemmas first; fill tiny gap (<150 words) with high-value IELTS (len>=4) / TOEFL+CET6 lemmas
  const primaryPool = candidates
    .filter((c) => c.tags.has('ielts') && !c.tags.has('zk'))
    .sort((a, b) => b.qualityScore - a.qualityScore || a.id.localeCompare(b.id));

  const poolIds = new Set(primaryPool.map((c) => c.id));
  const ieltsPool = [...primaryPool];

  if (ieltsPool.length < TARGET_TOTAL) {
    const supplementaryIelts = candidates
      .filter((c) => !poolIds.has(c.id) && c.tags.has('ielts') && c.word.length >= 4)
      .sort((a, b) => b.qualityScore - a.qualityScore || a.id.localeCompare(b.id));
    for (const c of supplementaryIelts) {
      if (ieltsPool.length >= TARGET_TOTAL) break;
      ieltsPool.push(c);
      poolIds.add(c.id);
    }
  }
  if (ieltsPool.length < TARGET_TOTAL) {
    const supplementaryAcademic = candidates
      .filter((c) => !poolIds.has(c.id) && c.tags.has('toefl') && c.tags.has('cet6') && c.word.length >= 5)
      .sort((a, b) => b.qualityScore - a.qualityScore || a.id.localeCompare(b.id));
    for (const c of supplementaryAcademic) {
      if (ieltsPool.length >= TARGET_TOTAL) break;
      ieltsPool.push(c);
      poolIds.add(c.id);
    }
  }
  if (ieltsPool.length < TARGET_TOTAL) {
    throw new Error(`Not enough clean candidates for ielts-core: ${ieltsPool.length} < ${TARGET_TOTAL}`);
  }

  // Assign exact quotas to the 7 boards
  const boardTargets = CORE_BOARDS.map((b) => ({
    board: b,
    target: b.chapterCount * 20,
    words: [],
  }));

  const scoredPool = ieltsPool.map((c) => {
    const scores = CORE_BOARDS.map((b, idx) => ({ idx, score: scoreBoard(c, b) }));
    scores.sort((a, b) => b.score - a.score || a.idx - b.idx);
    return { c, scores, bestScore: scores[0].score };
  });

  // Pass 1: strong matches (>= 8)
  scoredPool.sort((a, b) => b.bestScore - a.bestScore || b.c.qualityScore - a.c.qualityScore);
  const unassigned = [];
  for (const item of scoredPool) {
    let placed = false;
    for (const s of item.scores) {
      if (s.score < 8) break;
      const slot = boardTargets[s.idx];
      if (slot.words.length < slot.target) {
        slot.words.push({ ...item.c, _boardScore: s.score });
        usedIds.add(item.c.id);
        placed = true;
        break;
      }
    }
    if (!placed) unassigned.push(item);
  }

  // Pass 2: soft matches (>= 4)
  unassigned.sort((a, b) => b.bestScore - a.bestScore || b.c.qualityScore - a.c.qualityScore);
  const leftovers = [];
  for (const item of unassigned) {
    let placed = false;
    for (const s of item.scores) {
      if (s.score < 4) break;
      const slot = boardTargets[s.idx];
      if (slot.words.length < slot.target) {
        slot.words.push({ ...item.c, _boardScore: s.score });
        usedIds.add(item.c.id);
        placed = true;
        break;
      }
    }
    if (!placed) leftovers.push(item.c);
  }

  // Pass 3: fill remaining slots into board pools (they land honestly in general/functional tail chapters)
  leftovers.sort((a, b) => b.qualityScore - a.qualityScore || a.id.localeCompare(b.id));
  let li = 0;
  for (const slot of boardTargets) {
    while (slot.words.length < slot.target) {
      const next = leftovers[li++];
      if (!next) throw new Error(`Ran out of candidates filling board ${slot.board.examBoard}`);
      if (usedIds.has(next.id)) continue;
      slot.words.push({ ...next, _boardScore: 0 });
      usedIds.add(next.id);
    }
  }

  const words = [];
  const chaptersMeta = [...BUILTIN_CHAPTER_META];

  for (const slot of boardTargets) {
    const b = slot.board;
    // Intra-board chapter clustering: assign words best-matching each specific chapter first
    const chBuckets = b.chapters.map((chDef, idx) => ({ chDef, idx, items: [] }));
    const boardPool = [...slot.words].sort(
      (a, bItem) => (bItem._boardScore || 0) - (a._boardScore || 0) || bItem.qualityScore - a.qualityScore,
    );
    const tailPool = [];

    for (const c of boardPool) {
      let bestIdx = -1;
      let bestChScore = 0;
      for (let idx = 0; idx < b.chapters.length; idx++) {
        if (!b.chapters[idx].en && !b.chapters[idx].zh) continue;
        if (chBuckets[idx].items.length >= 20) continue;
        const sc = scoreChapterCluster(c, b.chapters[idx]);
        if (sc > bestChScore) {
          bestChScore = sc;
          bestIdx = idx;
        }
      }
      if (bestIdx !== -1 && bestChScore >= 4) {
        chBuckets[bestIdx].items.push(c);
      } else {
        tailPool.push(c);
      }
    }

    // Fill unfilled topic chapters first with best-matching remaining pool, then match POS-titled tail chapters honestly
    const isVerbWord = (c) => c.pos.some((p) => p === 'vt.' || p === 'vi.' || p === 'v.');
    const isNounWord = (c) => c.pos.includes('n.');
    const isAdjWord = (c) => c.pos.includes('adj.');
    const isAdvWord = (c) => c.pos.includes('adv.');
    const takeFromTail = (pred) => {
      const idx = tailPool.findIndex(pred);
      return idx === -1 ? null : tailPool.splice(idx, 1)[0];
    };

    for (const bucket of chBuckets) {
      const title = bucket.chDef.title;
      while (bucket.items.length < 20 && tailPool.length > 0) {
        let picked = null;
        if (title.includes('动词') && !title.includes('名词') && !title.includes('形容词')) {
          picked = takeFromTail(isVerbWord);
        } else if (title.includes('名词') && !title.includes('动词') && !title.includes('形容词')) {
          picked = takeFromTail(isNounWord);
        } else if (title.includes('形容词') && !title.includes('动词') && !title.includes('名词')) {
          picked = takeFromTail(isAdjWord);
        } else if (title.includes('副词')) {
          picked = takeFromTail(isAdvWord);
        }
        bucket.items.push(picked ?? tailPool.shift());
      }
    }

    for (let offset = 0; offset < b.chapterCount; offset++) {
      const chapter = b.startChapter + offset;
      const chDef = b.chapters[offset];
      chaptersMeta.push({
        chapter,
        title: chDef.title,
        examBoard: b.examBoard,
        examSceneTag: chDef.sceneTag,
        examSkills: b.examSkills,
        wordCount: 20,
      });

      chBuckets[offset].items.forEach((c, idx) => {
        words.push({
          id: c.id,
          word: c.word,
          packId: 'ielts-core',
          chapter,
          orderInChapter: idx + 1,
          letterStructure: c.letterStructure,
          phonetics: c.phonetics,
          pos: c.pos,
          posMeanings: c.posMeanings,
          frequency: c.frequency,
          topics: [chDef.topic || b.defaultTopic],
          examSkills: b.examSkills,
          examSceneTag: chDef.sceneTag,
          examBoard: b.examBoard,
          collocations: [],
          examples: [],
          derivatives: [],
        });
      });
    }
  }

  return {
    packId: 'ielts-core',
    name: '雅思核心',
    subtitle: '剑雅 C4–C19 七大高频板块 · 开箱离线可用',
    description:
      '默认内置主学词库。完整保留精校 Ch.1–5（100 词）原章号与进度；Ch.6–200（3,900 词）源自 MIT 开源 ECDICT，全部为带英式音标词元原形，按剑桥雅思七大高频板块编章，零编造真题题号出处。',
    builtIn: true,
    version: '1.1.0',
    license: LICENSE_LABEL,
    examSkills: ['listening', 'reading', 'writing', 'speaking'],
    totalCoveredWords: 4000,
    overlapCount: 0,
    uniqueNewWords: 4000,
    builtinIncludedWords: 100,
    chapterCount: 200,
    shardCount: 12,
    chapters: chaptersMeta,
    words,
    usedIds,
  };
}

function buildOptionalPack(candidates, globalUsedIds, config) {
  const TARGET = config.chapterCount * 20;
  const allMatching = candidates.filter((c) => config.matchPool(c));
  const overlapCount = allMatching.filter((c) => globalUsedIds.has(c.id)).length;

  const available = candidates
    .filter((c) => !globalUsedIds.has(c.id))
    .sort((a, b) => config.rank(b) - config.rank(a) || a.id.localeCompare(b.id));

  const picked = [];
  for (const c of available) {
    if (picked.length >= TARGET) break;
    if (config.prefer(c)) {
      picked.push(c);
      globalUsedIds.add(c.id);
    }
  }
  if (picked.length < TARGET) {
    for (const c of available) {
      if (picked.length >= TARGET) break;
      if (globalUsedIds.has(c.id)) continue;
      picked.push(c);
      globalUsedIds.add(c.id);
    }
  }
  if (picked.length !== TARGET) {
    throw new Error(`Pack ${config.packId} needed ${TARGET} words, got ${picked.length}`);
  }

  picked.sort((a, b) => {
    const ga = config.groupScore(a);
    const gb = config.groupScore(b);
    if (ga !== gb) return gb - ga;
    return b.qualityScore - a.qualityScore || a.id.localeCompare(b.id);
  });

  const chapters = [];
  const words = [];
  for (let ch = 1; ch <= config.chapterCount; ch++) {
    const group = config.groups.find((g) => ch >= g.start && ch <= g.end);
    const title = config.titles[ch - 1];
    chapters.push({
      chapter: ch,
      title,
      examBoard: group.examBoard,
      examSceneTag: group.examSceneTag,
      examSkills: group.examSkills,
      wordCount: 20,
    });
  }

  // Optional chapter-level semantic bucketing when keyword rules are provided
  const buckets = chapters.map(() => []);
  const remaining = [];
  if (Array.isArray(config.chapterRules) && config.chapterRules.length > 0) {
    for (const c of picked) {
      let bestIdx = -1;
      let bestSc = 0;
      for (const rule of config.chapterRules) {
        if (buckets[rule.chapter - 1].length >= 20) continue;
        let sc = 0;
        if (rule.en && rule.en.test(c.word)) sc += 12;
        if (rule.zh && rule.zh.test(c.searchBlobZh)) sc += 10;
        if (rule.en && rule.en.test(c.searchBlobEn)) sc += 4;
        if (sc > bestSc) {
          bestSc = sc;
          bestIdx = rule.chapter - 1;
        }
      }
      if (bestIdx !== -1 && bestSc >= 4) buckets[bestIdx].push(c);
      else remaining.push(c);
    }
    for (let i = 0; i < buckets.length; i++) {
      while (buckets[i].length < 20 && remaining.length > 0) {
        buckets[i].push(remaining.shift());
      }
    }
  } else {
    picked.forEach((c, i) => {
      buckets[Math.floor(i / 20)].push(c);
    });
  }

  buckets.forEach((list, bIdx) => {
    const chapter = bIdx + 1;
    const chMeta = chapters[bIdx];
    list.forEach((c, orderIdx) => {
      words.push({
        id: c.id,
        word: c.word,
        packId: config.packId,
        chapter,
        orderInChapter: orderIdx + 1,
        letterStructure: c.letterStructure,
        phonetics: c.phonetics,
        pos: c.pos,
        posMeanings: c.posMeanings,
        frequency: c.frequency,
        topics: config.defaultTopics,
        examSkills: chMeta.examSkills,
        examSceneTag: chMeta.examSceneTag,
        examBoard: chMeta.examBoard,
        collocations: [],
        examples: [],
        derivatives: [],
      });
    });
  });

  return {
    packId: config.packId,
    name: config.name,
    subtitle: config.subtitle,
    description: config.description,
    builtIn: false,
    version: '1.1.0',
    license: LICENSE_LABEL,
    examSkills: config.examSkills,
    totalCoveredWords: overlapCount + picked.length,
    overlapCount,
    uniqueNewWords: picked.length,
    builtinIncludedWords: 0,
    chapterCount: config.chapterCount,
    shardCount: config.shardCount,
    chapters,
    words,
  };
}

function splitIntoShards(pack) {
  const { shardCount, words, packId } = pack;
  const baseSize = Math.floor(words.length / shardCount);
  const remainder = words.length % shardCount;
  const shards = [];
  let offset = 0;

  for (let i = 0; i < shardCount; i++) {
    const size = baseSize + (i < remainder ? 1 : 0);
    if (size < 200 || size > 400) {
      throw new Error(`Shard size ${size} out of [200, 400] bounds for ${packId}`);
    }
    const slice = words.slice(offset, offset + size);
    offset += size;
    const num = String(i + 1).padStart(2, '0');
    const shardId = `${packId}-${num}`;
    const relPath = `${packId}/shard-${num}.json`;
    const payload = JSON.stringify({ packId, shardId, words: slice });
    const buf = Buffer.from(payload, 'utf8');
    const gz = zlib.gzipSync(buf, { level: 9 });
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    const absPath = path.join(OUT_ROOT, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, buf);

    shards.push({
      id: shardId,
      path: relPath,
      count: slice.length,
      bytes: buf.byteLength,
      compressedBytes: gz.byteLength,
      sha256,
    });
  }

  return shards;
}

function main() {
  ensureEcdictCandidates();
  const { ids: builtinIds } = extractBuiltinWordIds();
  const candidates = loadCandidates(builtinIds);

  fs.rmSync(OUT_ROOT, { recursive: true, force: true });
  fs.mkdirSync(OUT_ROOT, { recursive: true });

  const globalUsedIds = new Set(builtinIds);

  const corePack = buildCorePack(candidates);
  for (const id of corePack.usedIds) globalUsedIds.add(id);

  const listeningPack = buildOptionalPack(candidates, globalUsedIds, {
    packId: 'ielts-listening-scenarios',
    name: '听力 Part 1–4 拼写场景专项',
    subtitle: 'S1–S2 生活生存 + S3–S4 学术讲座高错拼词',
    description: '针对雅思听力听音拼写易错点筛选：涵盖租房旅游、校园医疗、日常物件以及 S3–S4 学术讲座拼写难点词。按需下载，不占安装包体积。',
    examSkills: ['listening', 'speaking'],
    chapterCount: 60,
    shardCount: 4,
    defaultTopics: ['general', 'society'],
    titles: LISTENING_TITLES,
    chapterRules: [
      { chapter: 1, en: /flat|apartment|floor|roof|wall|ceiling|door|gate|stair|hall|lift|elevator|garage|balcony|yard|lawn|fence|rent|lease|landlord|tenant|basement|attic/, zh: /房|公寓|楼|墙|屋顶|门|窗|楼梯|阳台|租/ },
      { chapter: 2, en: /chair|desk|sofa|stool|bench|bed|sheet|pillow|blanket|curtain|carpet|rug|lamp|bulb|shelf|drawer|cabinet|closet|cupboard|cushion|mattress|mirror|furniture/, zh: /家具|沙发|椅|桌|床|地毯|窗帘|灯|柜/ },
      { chapter: 3, en: /cup|mug|bowl|dish|plate|fork|spoon|knife|pan|pot|oven|stove|fridge|kettle|tray|jar|tin|jug|lid|spoon|toaster|blender/, zh: /碗|盘|杯|锅|灶|刀|叉|勺|炉|冰箱/ },
      { chapter: 4, en: /food|meal|cake|pie|soup|salad|bread|meat|beef|pork|lamb|chicken|fruit|apple|pear|orange|lemon|grape|berry|banana|tomato|potato|onion|garlic|carrot|corn|bean|pea|nut|butter|cheese|egg|salt|sugar|pepper|flour/, zh: /食|肉|果|菜|面|饭|糖|盐|豆|蛋|奶酪/ },
      { chapter: 5, en: /tea|coffee|juice|water|wine|beer|milk|cream|yogurt|honey|jam|menu|waiter|cafe|restaurant|dessert|chocolate|cookie|biscuit|sweet|sour|bitter|salty|spicy/, zh: /茶|咖啡|饮料|酒|菜单|餐厅|甜|咸|辣/ },
      { chapter: 6, en: /bus|train|ferry|tram|subway|metro|taxi|cab|bicycle|bike|coach|van|truck|road|lane|street|avenue|highway|bridge|tunnel|junction|crosswalk|platform/, zh: /车|路|桥|地铁|公交|火车|出租|街/ },
    ],
    matchPool: (c) =>
      LISTENING_ZH_KW.test(c.searchBlobZh) ||
      LISTENING_EN_KW.test(c.searchBlobEn) ||
      (c.isSpellingTricky && (c.tags.has('ielts') || c.tags.has('cet4') || c.tags.has('cet6'))),
    prefer: (c) =>
      !c.tags.has('zk') &&
      (LISTENING_ZH_KW.test(c.searchBlobZh) || LISTENING_EN_KW.test(c.searchBlobEn)) &&
      (c.tags.has('ielts') || c.tags.has('cet4') || c.tags.has('cet6') || c.tags.has('gk')),
    rank: (c) =>
      (LISTENING_ZH_KW.test(c.searchBlobZh) ? 45 : 0) +
      (LISTENING_EN_KW.test(c.searchBlobEn) ? 40 : 0) +
      (c.tags.has('ielts') ? 35 : 0) +
      (c.isSpellingTricky ? 20 : 0) +
      (c.tags.has('cet4') ? 14 : 0) +
      (c.tags.has('cet6') ? 12 : 0) +
      c.qualityScore,
    groupScore: (c) =>
      (LISTENING_EN_KW.test(c.word) ? 30 : 0) +
      (LISTENING_ZH_KW.test(c.searchBlobZh) ? 20 : 0) +
      (LISTENING_EN_KW.test(c.searchBlobEn) ? 10 : 0) +
      (c.isSpellingTricky ? 3 : 0),
    groups: [
      { start: 1, end: 35, examBoard: '听力 Part 1–2 生活生存场景', examSceneTag: '听 P1–2 拼写', examSkills: ['listening', 'speaking'] },
      { start: 36, end: 60, examBoard: '听力 Part 3–4 学术讲座高错拼词', examSceneTag: '听 P3–4 讲座', examSkills: ['listening'] },
    ],
  });

  const writingSpeakingPack = buildOptionalPack(candidates, globalUsedIds, {
    packId: 'ielts-writing-speaking',
    name: '写作 Task 1/2 十大母题 + 口语同替专项',
    subtitle: '小作文趋势对比流程图 + 大作文论证与口语表达',
    description: '聚焦雅思输出提分：涵盖 Task 1 动态趋势/对比/地图流程图高频动词副词、Task 2 十大母题论证词汇与口语自然同义替换。',
    examSkills: ['writing', 'speaking'],
    chapterCount: 75,
    shardCount: 5,
    defaultTopics: ['society', 'education'],
    titles: WRITING_SPEAKING_TITLES,
    chapterRules: [
      { chapter: 1, en: /rise|grow|climb|soar|surge|rocket|jump|boost|expand|swell|escalat|shoot|double|triple|increase|ascend|upturn|boom/, zh: /上升|增长|增加|激增|飙升|攀升|膨胀|扩大|提高/ },
      { chapter: 2, en: /fall|drop|decline|plunge|plummet|dip|slump|sink|shrink|dwindle|decrease|contract|descend|downturn|halve|diminish|fade/, zh: /下降|下跌|跌落|减少|骤减|下滑|收缩|萎缩|降低/ },
      { chapter: 3, en: /fluctuat|peak|plateau|stabili|steady|constant|level|trough|erratic|volatile|remain|unchang|flat|static|stable/, zh: /波动|稳定|平稳|达峰|峰值|持平|不变|动荡/ },
      { chapter: 4, en: /rapid|sharp|steep|sudden|swift|fast|quick|gradual|slow|steady|abrupt|brisk|dramatic|drastic|swiftly|sharply|gradually|steadily|rapidly/, zh: /急剧|迅速|突然|逐渐|缓慢|稳步|陡峭|急速/ },
      { chapter: 5, en: /significant|substantial|considerable|marked|noticeable|slight|marginal|minimal|negligible|modest|moderate|huge|vast|massive|slightly|marginally|substantially|considerably/, zh: /显著|明显|大幅|轻微|微弱|适度|巨大|略微/ },
      { chapter: 6, en: /proportion|percent|ratio|rate|share|fraction|figure|statistic|average|median|account|compris|consist|constitut|outnumber|exceed|surpass|overtake/, zh: /比例|占比|百分比|比率|平均|超过|统计|数据/ },
      { chapter: 15, en: /however|therefore|thus|hence|consequently|nonetheless|nevertheless|whereas|while|although|though|despite|moreover|furthermore|besides|meanwhile|subsequently/, zh: /然而|因此|此外|同时|尽管|但是|而且|随后|相反/ },
    ],
    matchPool: (c) =>
      WRITING_TASK1_KW.test(c.searchBlobEn) ||
      WRITING_SPEAKING_ZH_KW.test(c.searchBlobZh) ||
      (c.tags.has('ielts') && c.pos.some((p) => p === 'vt.' || p === 'vi.' || p === 'v.' || p === 'adj.' || p === 'adv.')),
    prefer: (c) =>
      !c.tags.has('zk') &&
      (WRITING_TASK1_KW.test(c.searchBlobEn) || WRITING_SPEAKING_ZH_KW.test(c.searchBlobZh)) &&
      c.pos.some((p) => p === 'vt.' || p === 'vi.' || p === 'v.' || p === 'adj.' || p === 'adv.') &&
      (c.tags.has('ielts') || c.tags.has('toefl') || c.tags.has('cet6') || c.tags.has('ky')),
    rank: (c) =>
      (WRITING_TASK1_KW.test(c.word) ? 65 : 0) +
      (WRITING_TASK1_KW.test(c.searchBlobEn) ? 35 : 0) +
      (WRITING_SPEAKING_ZH_KW.test(c.searchBlobZh) ? 28 : 0) +
      (c.tags.has('ielts') ? 30 : 0) +
      (c.pos.some((p) => p === 'vt.' || p === 'vi.' || p === 'v.' || p === 'adj.') ? 16 : 0) +
      (c.tags.has('toefl') ? 14 : 0) +
      (c.tags.has('cet6') ? 12 : 0) +
      c.qualityScore,
    groupScore: (c) =>
      (WRITING_TASK1_KW.test(c.word) ? 45 : 0) +
      (WRITING_TASK1_KW.test(c.searchBlobEn) ? 20 : 0) +
      (c.pos.includes('adv.') || c.pos.includes('adj.') ? 5 : 0),
    groups: [
      { start: 1, end: 25, examBoard: '写作 Task 1 动态趋势/对比/地图流程图', examSceneTag: '写 Task1', examSkills: ['writing'] },
      { start: 26, end: 60, examBoard: '写作 Task 2 十大母题论证词', examSceneTag: '写 Task2', examSkills: ['writing', 'speaking'] },
      { start: 61, end: 75, examBoard: '口语 Part 1–3 高频表达与形容词', examSceneTag: '说 同义替换', examSkills: ['speaking', 'writing'] },
    ],
  });

  const foundationPack = buildOptionalPack(candidates, globalUsedIds, {
    packId: 'ielts-foundation-cet',
    name: '考前底座 · 四六级基础补漏',
    subtitle: '补齐 6,000+ 有效阅读与听力基础底座',
    description: '从 MIT ECDICT 的 CET-4 / CET-6 / 考研 / 高考词表去重筛选基础高频缺口词，扫除雅思阅读与听力中的基础理解障碍。',
    examSkills: ['reading', 'listening'],
    chapterCount: 125,
    shardCount: 7,
    defaultTopics: ['general'],
    titles: FOUNDATION_TITLES,
    matchPool: (c) => c.tags.has('cet4') || c.tags.has('cet6'),
    prefer: (c) => !c.tags.has('zk') && (c.tags.has('cet4') || c.tags.has('cet6') || c.tags.has('ky') || c.tags.has('gk')),
    rank: (c) => (c.tags.has('cet4') ? 45 : 0) + (c.tags.has('cet6') ? 40 : 0) + (c.tags.has('ky') ? 20 : 0) + (c.tags.has('gk') ? 15 : 0) + c.qualityScore,
    groupScore: (c) => (c.tags.has('cet4') ? 30 : 0) + (c.tags.has('cet6') ? 15 : 0) + (c.frequency === 'high' ? 10 : 0),
    groups: [
      { start: 1, end: 55, examBoard: '四级 CET-4 核心基础补漏', examSceneTag: '底座 CET-4', examSkills: ['listening', 'reading'] },
      { start: 56, end: 105, examBoard: '六级 CET-6 进阶阅读底座', examSceneTag: '底座 CET-6', examSkills: ['reading', 'writing'] },
      { start: 106, end: 125, examBoard: '基础学术通用高频过渡', examSceneTag: '底座 通用', examSkills: ['reading', 'listening'] },
    ],
  });

  const academicPack = buildOptionalPack(candidates, globalUsedIds, {
    packId: 'ielts-academic-75',
    name: '冲 7.5+ · 阅读 Passage 3 学术高难',
    subtitle: '专攻高阶学术论证词与冷门学科表达',
    description: '筛选自 MIT ECDICT 的 TOEFL / GRE 高阶学术词，面向目标 7.5+ 考生攻克剑雅阅读 Passage 3 长难句、抽象论证与学科词。',
    examSkills: ['reading'],
    chapterCount: 90,
    shardCount: 5,
    defaultTopics: ['general', 'education'],
    titles: ACADEMIC_TITLES,
    matchPool: (c) => c.tags.has('toefl') || c.tags.has('gre'),
    prefer: (c) => !c.tags.has('zk') && (c.tags.has('toefl') || c.tags.has('gre')),
    rank: (c) => (c.tags.has('toefl') ? 35 : 0) + (c.tags.has('gre') ? 30 : 0) + (c.isAcademicWord ? 20 : 0) + c.qualityScore,
    groupScore: (c) => (c.tags.has('toefl') && c.tags.has('gre') ? 25 : 0) + (c.tags.has('toefl') ? 10 : 0),
    groups: [
      { start: 1, end: 45, examBoard: 'Passage 3 学术论证与高阶动词形容词', examSceneTag: '读 P3 论证', examSkills: ['reading', 'writing'] },
      { start: 46, end: 90, examBoard: 'Passage 3 学科进阶与高难抽象词', examSceneTag: '读 P3 7.5+', examSkills: ['reading'] },
    ],
  });

  const allPacks = [corePack, listeningPack, writingSpeakingPack, foundationPack, academicPack];
  const manifestPacks = [];

  for (const pack of allPacks) {
    const shards = splitIntoShards(pack);
    const totalBytes = shards.reduce((sum, s) => sum + s.bytes, 0);
    const totalGz = shards.reduce((sum, s) => sum + s.compressedBytes, 0);

    manifestPacks.push({
      packId: pack.packId,
      name: pack.name,
      subtitle: pack.subtitle,
      description: pack.description,
      builtIn: pack.builtIn,
      version: pack.version,
      license: pack.license,
      examSkills: pack.examSkills,
      totalCoveredWords: pack.totalCoveredWords,
      overlapCount: pack.overlapCount,
      uniqueNewWords: pack.uniqueNewWords,
      builtinIncludedWords: pack.builtinIncludedWords,
      chapterCount: pack.chapterCount,
      bytes: totalBytes,
      compressedBytes: totalGz,
      chapters: pack.chapters,
      shards,
    });

    console.log(`[pack] ${pack.packId}: unique=${pack.uniqueNewWords} chapters=${pack.chapterCount} shards=${shards.length} raw=${(totalBytes / 1024).toFixed(1)}KB gz=${(totalGz / 1024).toFixed(1)}KB`);
  }

  const manifestPath = path.join(OUT_ROOT, 'manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), source: LICENSE_LABEL, packs: manifestPacks }, null, 2) + '\n',
    'utf8',
  );
  console.log(`[done] Wrote ${manifestPath}`);
}

main();
