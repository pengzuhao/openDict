import type {
  AiCacheEntry,
  StoryPassagePayload,
  WordAnalysisPayload,
  WordParaphrasePayload,
} from '../types';

const CURATED_AT = '2025-01-01T00:00:00.000Z';

function makeCacheEntry<T>(
  type: AiCacheEntry<T>['type'],
  targetKey: string,
  payload: T,
): AiCacheEntry<T> {
  return {
    id: `${type}:${targetKey}:v1`,
    type,
    targetKey,
    version: 1,
    isActive: true,
    isLocked: false,
    origin: 'curated',
    providerLabel: 'OpenDict 离线精校示范',
    payload,
    createdAt: CURATED_AT,
  };
}

const CHAPTER_1_STORY: StoryPassagePayload = {
  title: 'The River That Learned to Breathe Again',
  subtitle: '第 1 章 20 词 B2-C1 沉浸式短篇（环境与可持续发展）',
  level: 'IELTS Band 7.5 · B2-C1',
  chapters: [1],
  targetWords: [
    'alleviate',
    'mitigate',
    'exacerbate',
    'deplete',
    'emission',
    'biodiversity',
    'sustainable',
    'contaminate',
    'erode',
    'deteriorate',
    'conserve',
    'deforestation',
    'renewable',
    'habitat',
    'resilient',
    'scarce',
    'precipitate',
    'curb',
    'pervasive',
    'thrive',
  ],
  summary:
    '一座曾因毁林与工业排放而陷入生态危机的河谷小镇，如何通过可再生能源与湿地修复重塑韧性生态。',
  paragraphs: [
    'For two decades, unchecked deforestation and pervasive industrial waste had quietly contaminated the valley’s main river. As factories kept depleting local groundwater, clean water grew scarce, and fragile riverbanks began to erode after every monsoon. Scientists warned that rising carbon emissions would further exacerbate seasonal droughts and precipitate a regional ecological collapse.',
    'When local air quality deteriorated sharply one winter, residents realised that short-term repairs were no longer enough to alleviate public anxiety. The municipal council drafted a sustainable ten-year recovery charter designed to curb heavy-vehicle emissions and mitigate flood risks along the lower basin.',
    'Instead of building concrete walls, engineers restored native marshes to conserve rainwater and rebuild lost wildlife habitat. Rooftop solar arrays and wind turbines gradually replaced coal boilers with affordable renewable power, cutting factory runoff by nearly seventy percent.',
    'Five years later, the watershed has become remarkably resilient. Migratory birds have returned to the reeds, aquatic biodiversity is rebounding, and local ecotourism now thrives alongside clean agriculture.',
  ],
  translation: [
    '二十年来，毫无节制的毁林和无处不在的工业废料悄然污染了山谷的主河道。随着工厂不断耗尽当地地下水，洁净水源变得愈发稀缺，脆弱的河岸在每次季风过后都开始受到侵蚀。科学家警告称，持续攀升的碳排放将进一步加剧季节性干旱，并骤然引发区域性生态崩溃。',
    '某年冬季当地空气质量急剧恶化后，居民们意识到权宜之计已不足以缓解公众焦虑。市议会起草了一份为期十年的可持续发展复苏宪章，旨在抑制重型车辆排放并缓和下游流域的洪水风险。',
    '工程师们没有修建水泥高墙，而是修复原生湿地以涵养雨水并重建丧失的野生动物栖息地。屋顶光伏阵列和风力发电机逐步以经济实惠的可再生能源取代燃煤锅炉，使工厂排污量削减近七成。',
    '五年之后，这片流域展现出惊人的韧性。候鸟重返芦苇荡，水生生物多样性正在回升，当地生态旅游也与清洁农业一道蓬勃发展。',
  ],
};

const CHAPTER_2_STORY: StoryPassagePayload = {
  title: 'Sensors Beneath the Glass City',
  subtitle: '第 2 章 20 词 B2-C1 沉浸式短篇（科技、数据与创新）',
  level: 'IELTS Band 7.5 · B2-C1',
  chapters: [2],
  targetWords: [
    'ubiquitous',
    'automate',
    'algorithm',
    'obsolete',
    'breakthrough',
    'innovate',
    'integrate',
    'surveillance',
    'encrypt',
    'vulnerable',
    'proliferate',
    'streamline',
    'disrupt',
    'augment',
    'feasible',
    'bandwidth',
    'calibrate',
    'synthetic',
    'leverage',
    'accelerate',
  ],
  summary:
    '一位年轻系统架构师在智慧城市试点中，如何平衡自动化算法效率与数据加密隐私边界。',
  paragraphs: [
    'In the coastal district of Harborview, connected sensors had become almost ubiquitous. Small startups continued to innovate around traffic control, deploying a predictive algorithm that could automate signal timing and streamline morning commutes. Yet as low-cost devices proliferated across every intersection, engineers discovered that older municipal servers were rapidly becoming obsolete and dangerously vulnerable to intrusion.',
    'Public debate intensified when residents questioned whether traffic cameras were quietly expanding mass surveillance. Determined to build a feasible alternative, lead architect Maya Lin sought a technical breakthrough: she designed an edge processor that could calibrate street-level congestion using synthetic anonymized datasets rather than storing raw faces.',
    'Because the system compressed readings locally, it required minimal network bandwidth and encrypted every telemetry packet before transmission. Instead of trying to disrupt municipal agencies overnight, her team worked patiently to integrate the new modules with legacy transit software.',
    'The initiative proved that cities can leverage modern analytics to accelerate clean mobility while augmenting human decision-making rather than replacing public accountability.',
  ],
  translation: [
    '在海港视野滨海区，联网传感器几乎无处不在。小型初创公司不断围绕交通控制进行创新，部署了能够使信号配时自动化并精简早高峰通勤的预测算法。然而随着低成本设备在每个路口迅速扩散，工程师们发现老旧的市政服务器正迅速过时，且极易遭受入侵攻击。',
    '当居民质疑交通摄像头是否在悄然扩大全面监控时，公众讨论愈演愈烈。首席架构师林玛雅决心打造一套切实可行的替代方案，寻求技术突破：她设计了一种边缘处理器，利用合成匿名数据集来校准街区拥堵情况，而不再存储原始人脸画面。',
    '由于该系统在本地压缩读数，它仅占用极少网络带宽，并在传输前对每一条遥测数据包进行加密。她的团队没有试图一夜之间颠覆市政机构，而是耐心地将新模块无缝整合进既有公交调度软件中。',
    '这一举措证明，城市完全可以充分利用现代数据分析来加速绿色出行，同时增强人类决策能力，而不是取代公共问责机制。',
  ],
};

const CHAPTER_1_NEWS: StoryPassagePayload = {
  title: 'Global Cities Turn to Sponge Parks as Urban Heat Intensifies',
  subtitle: '第 1 章雅思时事热点短文（IELTS Reading 风格）',
  level: 'IELTS Band 7.5–8.0 · Academic News',
  chapters: [1],
  targetWords: [
    'mitigate',
    'alleviate',
    'exacerbate',
    'emission',
    'sustainable',
    'conserve',
    'resilient',
    'curb',
    'biodiversity',
    'habitat',
    'scarce',
    'deteriorate',
  ],
  summary:
    '聚焦全球多座特大城市通过“海绵公园”与可再生微电网缓解城市热岛效应并提升气候韧性的最新进展。',
  paragraphs: [
    'Urban climatologists report that dense concrete surfaces and rising transport emissions continue to exacerbate summer heatwaves in metropolitan hubs. As groundwater reserves grow scarce and air quality deteriorates during stagnant weather, traditional drainage systems are struggling to cope with extreme rainfall.',
    'In response, municipal governments from Singapore to Rotterdam are expanding "sponge parks" to mitigate flash flooding and alleviate urban heat islands. Permeable pavements and restored wetlands conserve stormwater naturally while creating vital urban habitat that boosts local biodiversity.',
    'Policy analysts note that pairing green infrastructure with strict measures to curb car emissions offers a cost-effective, sustainable pathway toward climate-resilient cities.',
  ],
  translation: [
    '城市气候学家报告称，致密的混凝土表面与不断攀升的交通排放正持续加剧大都市圈的夏季热浪。随着地下水储备日益稀缺、静稳天气下空气质量恶化，传统排水系统已难以应对极端强降雨。',
    '作为应对，从新加坡到鹿特丹的多地市政府正在扩建“海绵公园”，以缓和突发性洪涝并缓解城市热岛效应。透水铺装和修复后的湿地能够自然涵养雨水，同时为提升本地生物多样性提供关键的城市栖息地。',
    '政策分析人士指出，将绿色基础设施与严格抑制汽车排放的措施相结合，为打造具有气候韧性的可持续城市提供了一条高性价比路径。',
  ],
};

const SERIAL_1_2_STORY: StoryPassagePayload = {
  title: 'Green Grid Chronicles · Episode 1: The Smart Watershed',
  subtitle: '第 1–2 章跨章联动连载（环境 × 科技）',
  level: 'IELTS Band 7.5–8.0 · Serial',
  chapters: [1, 2],
  episodeNumber: 1,
  targetWords: [
    'conserve',
    'contaminate',
    'emission',
    'resilient',
    'sustainable',
    'renewable',
    'mitigate',
    'alleviate',
    'algorithm',
    'calibrate',
    'encrypt',
    'integrate',
    'leverage',
    'accelerate',
    'feasible',
    'streamline',
  ],
  summary:
    '第 1 章的河谷湿地修复团队与第 2 章的架构师林玛雅联手，用加密边缘传感与智能算法守护流域与清洁电网。',
  paragraphs: [
    'Months after Harborview upgraded its street grid, Maya Lin travelled upriver to meet the hydrologists rebuilding the valley’s wetlands. Seasonal storms were still threatening to contaminate reservoirs, and manual water sampling was too slow to mitigate sudden chemical spikes.',
    'Together, the teams proved it was feasible to integrate solar-powered river probes with a lightweight forecasting algorithm. By carefully calibrating each sensor and encrypting the field logs, volunteers could streamline emergency alerts without risking data tampering.',
    'The joint project soon leveraged real-time wind and solar telemetry to balance local renewable microgrids, accelerating the shift away from diesel generators. By uniting sustainable engineering with grassroots conservation, the valley moved one step closer to a resilient future that alleviates both climate pressure and energy costs.',
  ],
  translation: [
    '海港视野完成街道网格升级数月后，林玛雅溯河而上，与正在重建河谷湿地的水文学家们会面。季节性暴雨仍随时可能污染水库，而人工取样速度过慢，难以缓和突发性的化学污染峰值。',
    '两支团队携手验证了一项可行方案：将太阳能河道探针与轻量级预测算法整合起来。通过精确校准每枚传感器并对野外日志进行加密，志愿者能够精简应急预警流程，同时避免数据遭篡改的风险。',
    '这一联合项目很快充分利用实时风光遥测数据来平衡本地可再生能源微电网，加速摆脱柴油发电机。通过将可持续工程技术与基层生态保护相结合，河谷向着既缓解气候压力又降低用能成本的韧性未来迈出了关键一步。',
  ],
};

const WORD_ANALYSES: Array<[string, WordAnalysisPayload]> = [
  [
    'alleviate',
    {
      word: 'alleviate',
      etymology: 'al- (to, 加强) + levis (light, 轻) + -ate (动词后缀) → 使负担变轻 → 缓解、减轻。',
      memoryTip: '同根词 lever（杠杆）/ elevate（举起）：用杠杆把沉重压力“变轻”，就是 alleviate。',
      derivatives: [
        { word: 'alleviation', pos: 'n.', meaning: '缓解，减轻（如 poverty alleviation 扶贫）' },
        { word: 'alleviative', pos: 'adj.', meaning: '起缓解作用的' },
      ],
      collocations: [
        { phrase: 'alleviate poverty', meaning: '缓解贫困', example: 'Vocational training helps alleviate structural poverty.' },
        { phrase: 'alleviate traffic congestion', meaning: '缓解交通拥堵', example: 'Dedicated bus lanes can alleviate traffic congestion.' },
        { phrase: 'alleviate symptoms', meaning: '缓解症状', example: 'Regular rest helps alleviate mild stress symptoms.' },
      ],
      usageWarning: '严格为及物动词 vt.，直接接抽象问题/痛苦作宾语（alleviate pain/poverty），切忌加介词。',
      ieltsContext: '雅思写作 Task 2 解决方案段（environment / society / health）绝对高频加分动词，可替换低分词 make less / reduce。',
    },
  ],
  [
    'mitigate',
    {
      word: 'mitigate',
      etymology: 'mitis (mild, soft 温和) + -igate (make, 使成为) → 使严峻后果变得温和 → 缓和、减轻。',
      memoryTip: '看到 mit- 联想 mild（温和的），多用于减轻气候变化、灾害或政策风险的负面影响。',
      derivatives: [
        { word: 'mitigation', pos: 'n.', meaning: '缓解措施（如 climate mitigation）' },
        { word: 'mitigating', pos: 'adj.', meaning: '情有可原的，起减轻作用的（mitigating factors）' },
      ],
      collocations: [
        { phrase: 'mitigate climate change', meaning: '减缓气候变化' },
        { phrase: 'mitigate the adverse impact of', meaning: '减轻……的不利影响' },
        { phrase: 'risk mitigation', meaning: '风险缓释' },
      ],
      usageWarning: 'vt. 后常接风险、影响、危害（risk / impact / effect / damage），一般不接具体实体物品。',
      ieltsContext: '气候与政策类阅读和写作 Task 2 必备核心词，与 alleviate 搭配交替使用避免重复。',
    },
  ],
  [
    'exacerbate',
    {
      word: 'exacerbate',
      etymology: 'ex- (彻底) + acerbus (bitter, harsh 尖刻/苦涩) + -ate → 让本就糟糕的情况更苦涩 → 使恶化、加剧。',
      memoryTip: '前提是“问题本来就存在”，exacerbate 强调“雪上加霜”，写作替换 make worse 的王牌动词。',
      derivatives: [{ word: 'exacerbation', pos: 'n.', meaning: '恶化，加剧' }],
      collocations: [
        { phrase: 'exacerbate inequality', meaning: '加剧不平等' },
        { phrase: 'exacerbate water shortages', meaning: '加剧水资源短缺' },
        { phrase: 'exacerbate tensions', meaning: '加剧紧张局势' },
      ],
      usageWarning: 'vt. 必须接宾语（A exacerbates B）；若想表达“某事物自己变糟”，请改用不及物动词 deteriorate。',
      ieltsContext: '雅思阅读因果逻辑题和写作原因分析段极高频词，常与 worsen / aggravate 构成同义替换考点。',
    },
  ],
  [
    'deplete',
    {
      word: 'deplete',
      etymology: 'de- (向下、去除) + plete (fill 填满，同 complete) → 把满的东西抽空 → 耗尽、大幅消耗。',
      memoryTip: '对比 complete（填满→完成）和 deplete（抽空→耗尽），一组词根记两个词。',
      derivatives: [
        { word: 'depletion', pos: 'n.', meaning: '消耗，枯竭（resource depletion）' },
        { word: 'depleted', pos: 'adj.', meaning: '枯竭的，精疲力竭的' },
      ],
      collocations: [
        { phrase: 'deplete natural resources', meaning: '耗尽自然资源' },
        { phrase: 'deplete the ozone layer', meaning: '破坏臭氧层' },
      ],
      usageWarning: 'vt. 及物动词，强调“使储备大幅减少至接近枯竭”，主语多为过度开采或人类活动。',
      ieltsContext: '环境能源话题高频词，听力 Section 4 生态讲座中常考名词形式 resource depletion 拼写。',
    },
  ],
  [
    'emission',
    {
      word: 'emission',
      etymology: 'e- (out 向外) + miss (send 送出，同 transmit) + -ion → 向外排出 → 排放（物）。',
      memoryTip: '动词 emit（排放）双写 t 变 emitted；名词 emission 记住单 m 双 s（听力填空常考拼写）。',
      derivatives: [
        { word: 'emit', pos: 'vt.', meaning: '排放，发出（光、热、气体）' },
        { word: 'emitter', pos: 'n.', meaning: '排放源，发射器' },
      ],
      collocations: [
        { phrase: 'carbon emissions', meaning: '碳排放' },
        { phrase: 'curb greenhouse gas emissions', meaning: '抑制温室气体排放' },
      ],
      usageWarning: '表示各类气体排放时在雅思文章中极常使用复数形式 emissions。',
      ieltsContext: '雅思听说读写全科高频词，尤其注意听力拼写中不要漏掉复数 s 或拼错双 s。',
    },
  ],
  [
    'deteriorate',
    {
      word: 'deteriorate',
      etymology: 'deterior (拉丁语：更差的) + -ate (动词后缀) → 变得更差 → 恶化、退化。',
      memoryTip: '记住它和 exacerbate 的黄金分工：deteriorate 是 vi.（空气质量恶化），exacerbate 是 vt.（污染使空气恶化）。',
      derivatives: [{ word: 'deterioration', pos: 'n.', meaning: '恶化，退化（mental/environmental deterioration）' }],
      collocations: [
        { phrase: 'deteriorate rapidly', meaning: '急剧恶化' },
        { phrase: 'deteriorate into', meaning: '演变成（更糟的局面）' },
      ],
      usageWarning: '高危考点：不及物动词 vi.！绝不可写 "factories deteriorate the air"，应写 "air quality deteriorates"。',
      ieltsContext: '写作语法准确性（GRA）高频失分点，正确区分 vi. 用法能直接避免中式及物误用。',
    },
  ],
  [
    'curb',
    {
      word: 'curb',
      etymology: '源自古法语 courber（弯曲、勒住马缰）→ 勒住失控趋势 → 抑制、控制。',
      memoryTip: '四字母短小精悍，比 control / limit 更地道，尤其搭配 emissions / spending / sprawl。',
      derivatives: [{ word: 'uncurbed', pos: 'adj.', meaning: '不受制约的，放任的' }],
      collocations: [
        { phrase: 'curb carbon emissions', meaning: '控制碳排放' },
        { phrase: 'impose curbs on', meaning: '对……施加限制' },
      ],
      usageWarning: '作动词是 vt. 直接接宾语；作名词常与介词 on 搭配（curbs on pollution）。',
      ieltsContext: 'Task 2 政府措施类高分精准动词，短促有力、书面感强。',
    },
  ],
  [
    'resilient',
    {
      word: 'resilient',
      etymology: 're- (back 弹回) + silire (leap 跳) + -ent → 遭重击后能迅速弹回 → 有韧性的。',
      memoryTip: '受冲击后“弹回来”，不仅指材料弹性，更常指城市、生态系统或个人的抗压恢复力。',
      derivatives: [{ word: 'resilience', pos: 'n.', meaning: '韧性，抗逆力，恢复力' }],
      collocations: [
        { phrase: 'climate-resilient infrastructure', meaning: '气候韧性基础设施' },
        { phrase: 'build resilience to shocks', meaning: '建立抗冲击韧性' },
      ],
      usageWarning: '常与介词 to 搭配：resilient to droughts / economic shocks。',
      ieltsContext: '环境、城市规划与心理健康三大雅思话题通用高分形容词。',
    },
  ],
  [
    'ubiquitous',
    {
      word: 'ubiquitous',
      etymology: '拉丁语 ubique (everywhere 到处) + -ous (形容词后缀) → 无处不在的。',
      memoryTip: '发音 /juːˈbɪkwɪtəs/，用来升级 Task 2 开头句中的 "everywhere / very common"。',
      derivatives: [{ word: 'ubiquity', pos: 'n.', meaning: '无处不在，普遍存在' }],
      collocations: [
        { phrase: 'become ubiquitous', meaning: '变得随处可见' },
        { phrase: 'ubiquitous presence of smartphones', meaning: '智能手机的无处不在' },
      ],
      usageWarning: '本身已含“到处都有”的绝对色彩，避免与 very 搭配（可写 almost ubiquitous）。',
      ieltsContext: '科技与媒体话题首段引入背景句的 7.5+ 招牌词汇。',
    },
  ],
  [
    'automate',
    {
      word: 'automate',
      etymology: 'auto- (自我) + mat- (移动/运转) + -ate → 使其自动运转 → 使自动化。',
      memoryTip: '区分 automate（动词）、automation（名词，听力常考）和 automated（形容词）。',
      derivatives: [
        { word: 'automation', pos: 'n.', meaning: '自动化' },
        { word: 'automated', pos: 'adj.', meaning: '自动化的' },
      ],
      collocations: [
        { phrase: 'automate repetitive tasks', meaning: '使重复性任务自动化' },
        { phrase: 'fear of automation', meaning: '对自动化的担忧' },
      ],
      usageWarning: 'vt. 及物动词，宾语是具体工作流程或任务（tasks / manufacturing），而非人。',
      ieltsContext: 'AI 与就业话题核心词，常与 displace / streamline 同场出现。',
    },
  ],
  [
    'obsolete',
    {
      word: 'obsolete',
      etymology: 'ob- (away 离开) + solere (be accustomed to 习惯使用) → 不再习惯使用 → 过时的、淘汰的。',
      memoryTip: '经典 8 分搭配：render sth. obsolete（使某事物彻底过时）。',
      derivatives: [{ word: 'obsolescence', pos: 'n.', meaning: '过时，淘汰（planned obsolescence 计划性报废）' }],
      collocations: [
        { phrase: 'render traditional skills obsolete', meaning: '使传统技能过时' },
        { phrase: 'technological obsolescence', meaning: '技术淘汰' },
      ],
      usageWarning: '注意拼写 -lete，不要误拼为 obselete。',
      ieltsContext: '科技更新迭代与电子垃圾（e-waste）话题高频词。',
    },
  ],
  [
    'vulnerable',
    {
      word: 'vulnerable',
      etymology: '拉丁语 vulnus (wound 伤口) + -able (易受……的) → 容易受伤的 → 脆弱的、易受攻击的。',
      memoryTip: '既可形容弱势群体（vulnerable groups），也可形容易受网络攻击的系统。',
      derivatives: [{ word: 'vulnerability', pos: 'n.', meaning: '脆弱性，安全漏洞' }],
      collocations: [
        { phrase: 'vulnerable to cyberattacks', meaning: '易受网络攻击' },
        { phrase: 'protect vulnerable populations', meaning: '保护弱势群体' },
      ],
      usageWarning: '固定搭配介词 to（be vulnerable to sth.），切勿搭配 with 或 for。',
      ieltsContext: '网络安全、气候灾害与社会福利话题跨界高频词。',
    },
  ],
  [
    'proliferate',
    {
      word: 'proliferate',
      etymology: 'proli- (offspring 后代) + fer- (bear 产生) + -ate → 像繁殖后代一样快速增长 → 激增、迅速扩散。',
      memoryTip: '比 increase quickly 更有画面感，常用于数字设备、虚假信息或快餐店的迅速蔓延。',
      derivatives: [{ word: 'proliferation', pos: 'n.', meaning: '激增，扩散（the proliferation of social media）' }],
      collocations: [
        { phrase: 'the proliferation of smartphones', meaning: '智能手机的普及激增' },
        { phrase: 'misinformation proliferates online', meaning: '虚假信息在网上迅速扩散' },
      ],
      usageWarning: '严格为不及物动词 vi.！写 "AI tools have proliferated"，不要写 "companies proliferate AI tools"。',
      ieltsContext: '阅读同义替换高频词（对应 multiply rapidly / spread widely）。',
    },
  ],
  [
    'foster',
    {
      word: 'foster',
      etymology: '古英语 fostrian (nourish 养育) → 滋养并促使其成长 → 培养、促进。',
      memoryTip: '写作中想替换 encourage / develop 培养抽象正面品质（创造力、合作、凝聚力）时首选 foster。',
      derivatives: [{ word: 'fostering', pos: 'n.', meaning: '培养，寄养' }],
      collocations: [
        { phrase: 'foster critical thinking', meaning: '培养批判性思维' },
        { phrase: 'foster social cohesion', meaning: '促进社会凝聚力' },
      ],
      usageWarning: 'vt. 后接积极抽象名词（creativity / trust / innovation），一般不用于负面事物。',
      ieltsContext: '教育、文化与社区话题写作 7+ 万能动词。',
    },
  ],
  [
    'empirical',
    {
      word: 'empirical',
      etymology: '希腊语 empeiria (experience 实验经验) + -ical → 基于实验与观察的 → 实证的。',
      memoryTip: '学术阅读中常与 theoretical（理论的）或 anecdotal（轶事传闻的）构成反义对比。',
      derivatives: [
        { word: 'empirically', pos: 'adv.', meaning: '以实证方式，通过实验观察' },
        { word: 'empiricism', pos: 'n.', meaning: '经验主义' },
      ],
      collocations: [
        { phrase: 'empirical evidence', meaning: '实证证据' },
        { phrase: 'empirical study', meaning: '实证研究' },
      ],
      usageWarning: '多作前置定语修饰 evidence / data / research / findings。',
      ieltsContext: '雅思阅读科研论证类文章核心词，常在 TRUE/FALSE/NOT GIVEN 题中作为证据依据出现。',
    },
  ],
  [
    'scrutinize',
    {
      word: 'scrutinize',
      etymology: '拉丁语 scrutari (翻找细查) + -ize → 像放大镜一样细细盘查 → 仔细审查。',
      memoryTip: '名词 scrutiny 同样高频（come under public scrutiny 受到公众审视）。',
      derivatives: [{ word: 'scrutiny', pos: 'n.', meaning: '严密审查，监督' }],
      collocations: [
        { phrase: 'closely scrutinize', meaning: '密切审查' },
        { phrase: 'under intense scrutiny', meaning: '处于严密审视之下' },
      ],
      usageWarning: 'vt. 直接接审查对象（scrutinize the data / policy），不加 into 或 at。',
      ieltsContext: '媒体监督、科研同行评审与政府问责话题高分词。',
    },
  ],
  [
    'comply',
    {
      word: 'comply',
      etymology: 'com- (完全) + ply (fill 填满，同 complete) → 完全按要求履行 → 遵守、服从。',
      memoryTip: '脑中绑定固定组合：comply WITH + 规则！绝对不能裸接宾语。',
      derivatives: [
        { word: 'compliance', pos: 'n.', meaning: '遵守，合规（in compliance with）' },
        { word: 'compliant', pos: 'adj.', meaning: '合规的，顺从的' },
      ],
      collocations: [
        { phrase: 'comply with regulations', meaning: '遵守法规' },
        { phrase: 'ensure full compliance', meaning: '确保全面合规' },
      ],
      usageWarning: '【高危 vi. 陷阱】必须写 comply with the law，不可写 comply the law（及物可用 obey / abide by）。',
      ieltsContext: '政府法律与企业监管写作极高频词，也是考官重点核查的搭配准确度词。',
    },
  ],
  [
    'subsidize',
    {
      word: 'subsidize',
      etymology: 'sub- (在下方支撑) + sid- (sit 坐，托底) + -ize → 从下方财政托底 → 补贴、资助。',
      memoryTip: '政府财政政策三剑客：tax（征税）、subsidize（补贴）、allocate（拨款）。',
      derivatives: [{ word: 'subsidy', pos: 'n.', meaning: '补贴，津贴（复数 subsidies）' }],
      collocations: [
        { phrase: 'subsidize public transport', meaning: '补贴公共交通' },
        { phrase: 'heavily subsidized', meaning: '获得高额补贴的' },
      ],
      usageWarning: '英式拼写可作 subsidise，美式作 subsidize，雅思写作全篇保持统一即可。',
      ieltsContext: '政府支出、环保转型与公共交通类写作核心论证动词。',
    },
  ],
  [
    'allocate',
    {
      word: 'allocate',
      etymology: 'al- (to) + loc (place 位置，同 location) + -ate → 把资源放到指定位置 → 分配、划拨。',
      memoryTip: '常用于政府分配预算或个人分配时间：allocate A to B。',
      derivatives: [{ word: 'allocation', pos: 'n.', meaning: '分配，拨款（budget allocation）' }],
      collocations: [
        { phrase: 'allocate funds to healthcare', meaning: '将资金划拨给医疗' },
        { phrase: 'efficient resource allocation', meaning: '高效的资源配置' },
      ],
      usageWarning: 'vt. 常用结构：allocate + 资源 + to + 目标/项目。',
      ieltsContext: '政府预算优先权类 Task 2（如“政府该投资艺术还是基建”）必用高分动词。',
    },
  ],
  [
    'sedentary',
    {
      word: 'sedentary',
      etymology: '拉丁语 sedere (sit 坐，同 session / reside) + -ary → 长期坐着的 → 久坐的。',
      memoryTip: 'sed- = sit（坐），看到 sedentary 直接条件反射搭配 sedentary lifestyle。',
      derivatives: [{ word: 'sedentariness', pos: 'n.', meaning: '久坐状态' }],
      collocations: [
        { phrase: 'sedentary lifestyle', meaning: '久坐的生活方式' },
        { phrase: 'sedentary occupation', meaning: '久坐型职业' },
      ],
      usageWarning: '注意拼写 -tary 而非 -tery。',
      ieltsContext: '健康与现代生活方式写作（肥胖、慢性病、远程办公）必考黄金词。',
    },
  ],
  [
    'detrimental',
    {
      word: 'detrimental',
      etymology: 'de- (磨掉) + tri- (rub 摩擦) + -ment + -al → 造成磨损伤害的 → 有害的、不利的。',
      memoryTip: '写作中把 bad for / harmful to 直接升级为 detrimental to，立刻提升学术语域。',
      derivatives: [{ word: 'detriment', pos: 'n.', meaning: '损害，不利（to the detriment of）' }],
      collocations: [
        { phrase: 'detrimental to mental health', meaning: '对心理健康有害' },
        { phrase: 'have a detrimental impact on', meaning: '对……产生不利影响' },
      ],
      usageWarning: '固定搭配介词 to（be detrimental to sth.）。',
      ieltsContext: '雅思写作几乎所有利弊分析题都能派上用场的 7.5+ 核心形容词。',
    },
  ],
  [
    'abstain',
    {
      word: 'abstain',
      etymology: 'abs- (away 远离) + tain (hold 抓住，同 contain/retain) → 把自己拉离诱惑 → 戒除、克制。',
      memoryTip: '和 comply 一样是典型 vi.，脑中绑定固定组合：abstain FROM + sth./doing sth.。',
      derivatives: [{ word: 'abstinence', pos: 'n.', meaning: '节制，戒除' }],
      collocations: [
        { phrase: 'abstain from smoking', meaning: '戒烟' },
        { phrase: 'abstain from voting', meaning: '投票弃权' },
      ],
      usageWarning: '【高危 vi. 陷阱】必须接介词 from（abstain from alcohol），不可直接接宾语。',
      ieltsContext: '公共卫生、成瘾行为与议会投票阅读中高频出现。',
    },
  ],
];

const WORD_PARAPHRASES: Array<[string, WordParaphrasePayload]> = [
  [
    'alleviate',
    {
      word: 'alleviate',
      pos: 'vt.',
      basicSynonyms: ['reduce', 'ease', 'lessen', 'make better'],
      advancedParaphrases: [
        {
          word: 'mitigate',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '缓和，减轻（灾害/政策风险）',
          nuance: '比 alleviate 更偏宏观风险、气候和经济后果，alleviate 更偏痛苦、拥堵与压力。',
          example: 'Green roofs can mitigate urban heat islands during peak summer months.',
        },
        {
          word: 'ameliorate',
          pos: 'vt.',
          band: 'Band 8.0+',
          meaning: '改善，改良（恶劣处境或社会条件）',
          nuance: '正式书面语，强调让本就不佳的制度或生活条件向好转变。',
          example: 'Targeted housing grants helped ameliorate living conditions in older districts.',
        },
        {
          word: 'assuage',
          pos: 'vt.',
          band: 'Band 8.0+',
          meaning: '平息，缓和（焦虑、担忧）',
          nuance: '多用于情绪、公众疑虑（assuage public concerns）。',
          example: 'Transparent safety audits were published to assuage public concerns.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'More parks can reduce air pollution and stress in big cities.',
        band8Sentence: 'Expanding urban woodland can markedly alleviate both air pollution and psychological stress.',
      },
    },
  ],
  [
    'mitigate',
    {
      word: 'mitigate',
      pos: 'vt.',
      basicSynonyms: ['reduce', 'soften', 'cut down'],
      advancedParaphrases: [
        {
          word: 'alleviate',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '缓解（负担、拥堵、痛苦）',
          nuance: '侧重减轻当前正在承受的痛感或压力。',
          example: 'Subsidized childcare helps alleviate financial pressure on young families.',
        },
        {
          word: 'cushion',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '缓冲（经济冲击或失业影响）',
          nuance: '形象化书面表达，常用于 cushion the blow / economic impact。',
          example: 'Retraining funds can cushion the economic impact of factory automation.',
        },
        {
          word: 'offset',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '抵消，弥补',
          nuance: '强调通过正向举措平衡掉既有排放或损失。',
          example: 'Reforestation alone cannot offset unchecked industrial emissions.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Governments need to reduce the bad effects of climate change.',
        band8Sentence: 'Governments must enact proactive coastal planning to mitigate the adverse effects of climate change.',
      },
    },
  ],
  [
    'exacerbate',
    {
      word: 'exacerbate',
      pos: 'vt.',
      basicSynonyms: ['make worse', 'worsen', 'increase'],
      advancedParaphrases: [
        {
          word: 'aggravate',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '加剧，使更严重',
          nuance: '与 exacerbate 几乎完全可互换，兼可表达“激怒某人”。',
          example: 'Noise pollution can aggravate sleep disorders among inner-city residents.',
        },
        {
          word: 'compound',
          pos: 'vt.',
          band: 'Band 8.0+',
          meaning: '使雪上加霜，叠加恶化',
          nuance: '强调多种负面因素叠加放大问题。',
          example: 'Aging transport infrastructure compounds the challenge of rapid urbanization.',
        },
        {
          word: 'intensify',
          pos: 'vt.',
          band: 'Band 7.0+',
          meaning: '强化，加剧（竞争、冲突、气候极端程度）',
          nuance: '中性偏强，既可用于气候现象也可用于竞争。',
          example: 'Housing shortages have intensified generational wealth divides.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Too many private cars make traffic and pollution worse.',
        band8Sentence: 'Over-reliance on private vehicles continues to exacerbate urban congestion and particulate pollution.',
      },
    },
  ],
  [
    'deplete',
    {
      word: 'deplete',
      pos: 'vt.',
      basicSynonyms: ['use up', 'run out of', 'reduce'],
      advancedParaphrases: [
        {
          word: 'exhaust',
          pos: 'vt.',
          band: 'Band 7.0+',
          meaning: '耗尽（资源或耐心）',
          nuance: '语气更彻底，指消耗至完全不剩。',
          example: 'Unregulated mining could exhaust local mineral deposits within decades.',
        },
        {
          word: 'drain',
          pos: 'vt.',
          band: 'Band 7.0+',
          meaning: '逐步耗干（财政、能源、人才）',
          nuance: '常搭配公共预算或地下水（drain public budgets）。',
          example: 'Inefficient subsidies can rapidly drain municipal budgets.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Humans are using up natural resources too fast.',
        band8Sentence: 'Unsustainable consumption patterns are rapidly depleting finite natural resources.',
      },
    },
  ],
  [
    'emission',
    {
      word: 'emission',
      pos: 'n.',
      basicSynonyms: ['waste gas', 'smoke', 'pollution'],
      advancedParaphrases: [
        {
          word: 'discharge',
          pos: 'n.',
          band: 'Band 7.5+',
          meaning: '排放物（尤指工业废水或废气）',
          nuance: '多用于液体或工业污染物排入水体/空气。',
          example: 'Inspectors tightened monitoring of chemical discharge into coastal bays.',
        },
        {
          word: 'pollutant',
          pos: 'n.',
          band: 'Band 7.5+',
          meaning: '污染物',
          nuance: '强调排放物中的具体有害物质成分。',
          example: 'Airborne pollutants pose acute risks to children’s respiratory health.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Electric buses produce less bad gas than petrol buses.',
        band8Sentence: 'Electrifying municipal bus fleets substantially cuts tailpipe emissions in dense corridors.',
      },
    },
  ],
  [
    'deteriorate',
    {
      word: 'deteriorate',
      pos: 'vi.',
      basicSynonyms: ['get worse', 'go down', 'decline'],
      advancedParaphrases: [
        {
          word: 'degrade',
          pos: 'vi.',
          band: 'Band 7.5+',
          meaning: '退化，降解（尤指土壤、生态质量）',
          nuance: '生态学术语常用，也可作 vt.。',
          example: 'Overgrazed grasslands degrade swiftly during prolonged dry spells.',
        },
        {
          word: 'decline',
          pos: 'vi.',
          band: 'Band 7.0+',
          meaning: '下降，衰退',
          nuance: '适用于数量、指标、健康状况的持续走低。',
          example: 'Pollinator populations have declined steadily across intensively farmed zones.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'If we ignore public parks, city life will get worse.',
        band8Sentence: 'Without sustained investment in green spaces, urban liveability will inevitably deteriorate.',
      },
    },
  ],
  [
    'curb',
    {
      word: 'curb',
      pos: 'vt.',
      basicSynonyms: ['control', 'limit', 'stop'],
      advancedParaphrases: [
        {
          word: 'restrain',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '抑制，约束（增长、冲动或支出）',
          nuance: '偏重制度或自律层面的克制。',
          example: 'Tighter lending rules were adopted to restrain speculative housing prices.',
        },
        {
          word: 'contain',
          pos: 'vt.',
          band: 'Band 7.0+',
          meaning: '遏制，控制住（疫情、蔓延、成本）',
          nuance: '强调把不良趋势控制在当前范围内不外溢。',
          example: 'Early testing is critical to contain seasonal respiratory outbreaks.',
        },
        {
          word: 'rein in',
          pos: 'phrase',
          band: 'Band 7.5+',
          meaning: '勒住，严格管控（开支、排放）',
          nuance: '地道书面动词短语，注意保持同级语义精准。',
          example: 'Authorities must rein in single-use packaging across delivery platforms.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Taxes can help stop people from wasting plastic.',
        band8Sentence: 'Packaging levies can effectively curb excessive single-use plastic consumption.',
      },
    },
  ],
  [
    'resilient',
    {
      word: 'resilient',
      pos: 'adj.',
      basicSynonyms: ['strong', 'tough', 'able to recover'],
      advancedParaphrases: [
        {
          word: 'robust',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '强健的，稳固的（制度、经济、体系）',
          nuance: '侧重系统本身结实耐用，resilient 侧重遭打击后的恢复力。',
          example: 'A robust healthcare network requires both funding and preventive outreach.',
        },
        {
          word: 'adaptable',
          pos: 'adj.',
          band: 'Band 7.0+',
          meaning: '适应力强的',
          nuance: '侧重随环境变化灵活调整。',
          example: 'Lifelong learning equips workers to stay adaptable amid rapid technological change.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Cities should build strong systems for bad weather.',
        band8Sentence: 'Coastal cities must invest in climate-resilient infrastructure to withstand extreme weather.',
      },
    },
  ],
  [
    'ubiquitous',
    {
      word: 'ubiquitous',
      pos: 'adj.',
      basicSynonyms: ['everywhere', 'very common', 'widespread'],
      advancedParaphrases: [
        {
          word: 'pervasive',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '无处不在的，弥漫渗透的',
          nuance: '常带有轻微中性偏负面色彩（如 pervasive advertising / pollution）。',
          example: 'Algorithmic feeds exert a pervasive influence on adolescent self-image.',
        },
        {
          word: 'omnipresent',
          pos: 'adj.',
          band: 'Band 8.0+',
          meaning: '无所不在的',
          nuance: '语气略高于 ubiquitous，适合正式议论文强调普遍性。',
          example: 'Digital screens have become an omnipresent feature of contemporary classrooms.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Smartphones are everywhere in daily life today.',
        band8Sentence: 'Smartphones have become virtually ubiquitous in both professional and domestic life.',
      },
    },
  ],
  [
    'automate',
    {
      word: 'automate',
      pos: 'vt.',
      basicSynonyms: ['use machines for', 'make automatic'],
      advancedParaphrases: [
        {
          word: 'mechanize',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '使机械化',
          nuance: '更偏传统农业/制造业的机械替代，automate 涵盖软件与 AI。',
          example: 'Twentieth-century agriculture was rapidly mechanized to lift crop yields.',
        },
        {
          word: 'streamline',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '精简并优化流程',
          nuance: '强调自动化带来的效率结果。',
          example: 'Cloud accounting tools streamline invoicing for small enterprises.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Companies use robots to do boring jobs.',
        band8Sentence: 'Logistics firms increasingly automate repetitive sorting tasks to boost accuracy.',
      },
    },
  ],
  [
    'obsolete',
    {
      word: 'obsolete',
      pos: 'adj.',
      basicSynonyms: ['old', 'out of date', 'not used anymore'],
      advancedParaphrases: [
        {
          word: 'outdated',
          pos: 'adj.',
          band: 'Band 7.0+',
          meaning: '陈旧过时的',
          nuance: '常修饰观念、课程体系或制度，程度略轻于彻底淘汰的 obsolete。',
          example: 'Rote memorization is widely viewed as an outdated educational model.',
        },
        {
          word: 'redundant',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '多余的，被裁汰的',
          nuance: '既可用于岗位被替代，也可用于不再必要的流程。',
          example: 'Self-checkout kiosks have made some routine cashier positions redundant.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'New apps have made paper maps old and useless.',
        band8Sentence: 'Real-time navigation apps have rendered traditional printed road atlases largely obsolete.',
      },
    },
  ],
  [
    'vulnerable',
    {
      word: 'vulnerable',
      pos: 'adj.',
      basicSynonyms: ['weak', 'easily hurt', 'unsafe'],
      advancedParaphrases: [
        {
          word: 'susceptible',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '易受感染/影响的（to）',
          nuance: '医疗健康与心理诱导场景极地道（susceptible to illness / misinformation）。',
          example: 'Younger viewers are particularly susceptible to subtle influencer marketing.',
        },
        {
          word: 'exposed',
          pos: 'adj.',
          band: 'Band 7.0+',
          meaning: '暴露于风险中的（to）',
          nuance: '侧重缺乏保护屏障的状态。',
          example: 'Uninsured smallholders remain highly exposed to erratic weather.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Old computers are easy to attack by hackers.',
        band8Sentence: 'Unpatched legacy servers remain acutely vulnerable to coordinated cyberattacks.',
      },
    },
  ],
  [
    'proliferate',
    {
      word: 'proliferate',
      pos: 'vi.',
      basicSynonyms: ['grow fast', 'spread quickly', 'increase'],
      advancedParaphrases: [
        {
          word: 'mushroom',
          pos: 'vi.',
          band: 'Band 7.5+',
          meaning: '如雨后春笋般迅速涌现',
          nuance: '形象生动，适合描述城市商业或线上平台的迅速扩张。',
          example: 'Short-video platforms have mushroomed across global mobile markets.',
        },
        {
          word: 'escalate',
          pos: 'vi.',
          band: 'Band 7.5+',
          meaning: '不断升级，迅速加剧',
          nuance: '多用于成本、冲突或危机程度的上升。',
          example: 'Healthcare expenditures continue to escalate in rapidly ageing nations.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Fake news is spreading very fast on social media.',
        band8Sentence: 'Unverified claims can proliferate rapidly across algorithm-driven social networks.',
      },
    },
  ],
  [
    'foster',
    {
      word: 'foster',
      pos: 'vt.',
      basicSynonyms: ['encourage', 'build', 'help grow'],
      advancedParaphrases: [
        {
          word: 'cultivate',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '潜移默化培养（习惯、品味、素养）',
          nuance: '强调长期悉心打磨个人习惯或文化氛围。',
          example: 'Arts education helps children cultivate empathy and aesthetic judgement.',
        },
        {
          word: 'nurture',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '培育，呵护（天赋、关系）',
          nuance: '更有温度，常用于 nurture young talent。',
          example: 'Mentorship schemes nurture emerging talent in underrepresented fields.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Group projects help students learn teamwork.',
        band8Sentence: 'Collaborative coursework fosters teamwork and constructive peer communication.',
      },
    },
  ],
  [
    'empirical',
    {
      word: 'empirical',
      pos: 'adj.',
      basicSynonyms: ['real', 'proven', 'fact-based'],
      advancedParaphrases: [
        {
          word: 'evidence-based',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '循证的，基于确凿证据的',
          nuance: '政策制定与医学领域极高频学术复合形容词。',
          example: 'Public health campaigns should follow evidence-based guidelines.',
        },
        {
          word: 'verifiable',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '可验证的，可核实的',
          nuance: '强调结论可以被独立第三方复现和查证。',
          example: 'Reputable journalism relies on verifiable primary sources.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Policies should be based on real facts, not guesses.',
        band8Sentence: 'Effective social policies must rest on rigorous empirical evidence rather than assumption.',
      },
    },
  ],
  [
    'scrutinize',
    {
      word: 'scrutinize',
      pos: 'vt.',
      basicSynonyms: ['check closely', 'look carefully at', 'examine'],
      advancedParaphrases: [
        {
          word: 'evaluate',
          pos: 'vt.',
          band: 'Band 7.0+',
          meaning: '评估，评判价值',
          nuance: '更偏综合打分和判断优劣，scrutinize 更偏细致查错。',
          example: 'Learners must evaluate the credibility of online statistics.',
        },
        {
          word: 'audit',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '审计，系统核查',
          nuance: '多用于财政账目、算法公平性或碳排数据核查。',
          example: 'Independent panels should audit public-sector AI models annually.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Journalists should check government spending carefully.',
        band8Sentence: 'Investigative journalists play a vital role in scrutinizing public expenditure.',
      },
    },
  ],
  [
    'comply',
    {
      word: 'comply',
      pos: 'vi.',
      basicSynonyms: ['follow', 'obey', 'stick to'],
      advancedParaphrases: [
        {
          word: 'adhere',
          pos: 'vi.',
          band: 'Band 7.5+',
          meaning: '严格遵守，坚持（to）',
          nuance: '同为不及物动词，固定搭配 adhere to + principles/guidelines。',
          example: 'Food manufacturers must adhere to strict allergen labelling standards.',
        },
        {
          word: 'conform',
          pos: 'vi.',
          band: 'Band 7.5+',
          meaning: '符合（标准/社会规范）（to）',
          nuance: '多用于产品符合技术规格或个体顺从社会规范。',
          example: 'Imported electronics must conform to national electrical safety codes.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'All companies must follow environmental rules.',
        band8Sentence: 'All industrial operators must comply with binding emissions standards.',
      },
    },
  ],
  [
    'subsidize',
    {
      word: 'subsidize',
      pos: 'vt.',
      basicSynonyms: ['pay for', 'fund', 'support with money'],
      advancedParaphrases: [
        {
          word: 'underwrite',
          pos: 'vt.',
          band: 'Band 8.0+',
          meaning: '资助，为……提供财政担保',
          nuance: '正式金融/公共政策用词，强调承担前期风险成本。',
          example: 'State innovation funds can underwrite early-stage clean-energy prototypes.',
        },
        {
          word: 'finance',
          pos: 'vt.',
          band: 'Band 7.0+',
          meaning: '为……提供资金',
          nuance: '中性正式，适合描述基建或科研项目筹资。',
          example: 'Green bonds are increasingly used to finance metropolitan rail upgrades.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'The government should pay part of the ticket price for buses.',
        band8Sentence: 'Municipal authorities should subsidize public transit fares to encourage greener commuting.',
      },
    },
  ],
  [
    'allocate',
    {
      word: 'allocate',
      pos: 'vt.',
      basicSynonyms: ['give', 'spend on', 'divide up'],
      advancedParaphrases: [
        {
          word: 'earmark',
          pos: 'vt.',
          band: 'Band 8.0+',
          meaning: '专款专用，指定拨给（for）',
          nuance: '财政预算精准高频词，强调“专门划出不可挪用”。',
          example: 'Ten percent of fuel tax revenue was earmarked for rural cycling paths.',
        },
        {
          word: 'channel',
          pos: 'vt.',
          band: 'Band 7.5+',
          meaning: '引导投入（资金/精力）至（into）',
          nuance: '动态感强，适合表达引导社会资本流向。',
          example: 'Universities are channelling more grants into interdisciplinary climate labs.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Governments should spend more money on public health.',
        band8Sentence: 'Governments should allocate a greater proportion of national budgets to preventive healthcare.',
      },
    },
  ],
  [
    'sedentary',
    {
      word: 'sedentary',
      pos: 'adj.',
      basicSynonyms: ['inactive', 'sitting too much', 'lazy'],
      advancedParaphrases: [
        {
          word: 'desk-bound',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '整日伏案的，离不开办公桌的',
          nuance: '特指现代白领/学生长时间伏案状态。',
          example: 'Desk-bound employees benefit noticeably from brief hourly walking breaks.',
        },
        {
          word: 'physically inactive',
          pos: 'phrase',
          band: 'Band 7.0+',
          meaning: '缺乏体力活动的',
          nuance: '世界卫生组织及医学报告标准表述，客观无贬义。',
          example: 'Physically inactive teenagers face higher risks of early metabolic disorders.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Sitting in offices all day is unhealthy for workers.',
        band8Sentence: 'Prolonged sedentary routines significantly elevate the risk of chronic metabolic disease.',
      },
    },
  ],
  [
    'detrimental',
    {
      word: 'detrimental',
      pos: 'adj.',
      basicSynonyms: ['bad', 'harmful', 'damaging'],
      advancedParaphrases: [
        {
          word: 'adverse',
          pos: 'adj.',
          band: 'Band 7.5+',
          meaning: '不利的，负面的（常作前置定语）',
          nuance: '常搭配 effect / impact / consequences / weather。',
          example: 'Chronic noise exposure has well-documented adverse effects on concentration.',
        },
        {
          word: 'deleterious',
          pos: 'adj.',
          band: 'Band 8.5',
          meaning: '有害的，有毒害作用的',
          nuance: '高度学术化，多见于医学与生态学研究论文。',
          example: 'Airborne fine particles exert a deleterious influence on lung development.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'Lack of sleep is very bad for students’ memory.',
        band8Sentence: 'Chronic sleep deprivation is profoundly detrimental to adolescents’ cognitive consolidation.',
      },
    },
  ],
  [
    'abstain',
    {
      word: 'abstain',
      pos: 'vi.',
      basicSynonyms: ['avoid', 'give up', 'stop doing'],
      advancedParaphrases: [
        {
          word: 'refrain',
          pos: 'vi.',
          band: 'Band 7.5+',
          meaning: '克制，忍住不做（from）',
          nuance: '同为不及物动词 + from，偏重克制冲动行为（refrain from commenting）。',
          example: 'Drivers are legally required to refrain from using handheld phones.',
        },
        {
          word: 'forgo',
          pos: 'vt.',
          band: 'Band 8.0+',
          meaning: '主动放弃（某种享受或短期利益）',
          nuance: '及物动词，适合替换主动放弃某种习惯或便利。',
          example: 'Many commuters willingly forgo private cars when rail services are reliable.',
        },
      ],
      writingUpgrade: {
        basicSentence: 'People should stop smoking to protect their lungs.',
        band8Sentence: 'Public awareness campaigns encourage young adults to abstain from tobacco entirely.',
      },
    },
  ],
];

const GLOBAL_1_2_STORY: StoryPassagePayload = {
  title: 'The Autonomous Estuary: When Ecology Meets Edge AI',
  subtitle: '已学章节全局联动故事（第 1–2 章 · 环境生态 × 科技数据）',
  level: 'IELTS Band 7.5–8.0 · Global Review',
  chapters: [1, 2],
  targetWords: [
    'alleviate',
    'mitigate',
    'exacerbate',
    'deplete',
    'emission',
    'biodiversity',
    'sustainable',
    'contaminate',
    'resilient',
    'curb',
    'ubiquitous',
    'automate',
    'algorithm',
    'obsolete',
    'breakthrough',
    'integrate',
    'encrypt',
    'vulnerable',
    'feasible',
    'accelerate',
  ],
  summary:
    '串联已学的第 1 章环境生态与第 2 章科技前沿核心词：一座滨海河口城市如何借助加密传感与边缘算法，遏制工业污染并加速生态复苏。',
  paragraphs: [
    'For decades, coastal factories had released unchecked emissions that contaminated the estuary and threatened to deplete marine biodiversity. Seasonal storms routinely exacerbated bank erosion, while outdated manual monitoring stations became obsolete and vulnerable to failure just when residents needed accurate warnings most.',
    'A genuine breakthrough arrived when environmental engineers proved it was feasible to integrate low-power acoustic buoys with a predictive coastal algorithm. Rather than expanding intrusive public surveillance, the platform encrypted every hydrological stream locally and automated real-time runoff alerts across twenty watershed checkpoints.',
    'Within three seasons, municipal teams leveraged those ubiquitous sensors to curb illegal discharge and mitigate flash-flood surges before they reached residential zones. By pairing sustainable wetland restoration with clean data infrastructure, the region accelerated its recovery, alleviated public health worries, and built a truly resilient shoreline.',
  ],
  translation: [
    '数十年来，沿海工厂毫无节制的排放污染了河口水域，并威胁耗尽海洋生物多样性。季节性风暴屡屡加剧河岸侵蚀，而老旧的人工监测站早已过时，恰在居民最需要精准预警时极易失效。',
    '真正的突破出现在环境工程师验证了一项可行方案之际：将低功耗声学浮标与沿海预测算法深度整合。该平台没有扩大侵入式公共监控，而是在本地加密每一路水文数据流，并在二十个流域监测点实现了实时径流预警自动化。',
    '短短三个季节后，市政团队借助这些无处不在的传感器成功遏制了非法排污，并在洪水冲击居民区前有效缓和了汛峰。通过将可持续湿地修复与清洁数据基础设施相结合，该地区加速了生态复苏，缓解了公众健康担忧，建成了真正具有韧性的海岸线。',
  ],
};

export const CURATED_AI_CACHE: AiCacheEntry[] = [
  makeCacheEntry('chapter_story', 'chapter:1', CHAPTER_1_STORY),
  makeCacheEntry('chapter_story', 'chapter:2', CHAPTER_2_STORY),
  makeCacheEntry('chapter_news', 'chapter:1', CHAPTER_1_NEWS),
  makeCacheEntry('global_story', 'global:1-2', GLOBAL_1_2_STORY),
  makeCacheEntry('serial_story', 'serial:1-2', SERIAL_1_2_STORY),
  ...WORD_ANALYSES.map(([wordKey, payload]) =>
    makeCacheEntry('word_analysis', wordKey, payload),
  ),
  ...WORD_PARAPHRASES.map(([wordKey, payload]) =>
    makeCacheEntry('word_paraphrase', wordKey, payload),
  ),
];
