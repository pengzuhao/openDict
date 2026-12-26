import type {
  IeltsTopic,
  PosMeaning,
  PosTag,
  WordCollocationItem,
  WordDerivative,
  WordEntry,
  WordExampleItem,
  WordFrequency,
} from '../types';

const SEED_TIMESTAMP = '2025-01-01T00:00:00.000Z';
const SEED_DUE_DATE = '2025-01-01';

interface RawBuiltinWord {
  word: string;
  chapter: number;
  orderInChapter: number;
  isHighFreq: boolean;
  frequency?: WordFrequency;
  letterStructure?: string;
  topics: IeltsTopic[];
  uk: string;
  us: string;
  posMeanings: PosMeaning[];
  collocations?: WordCollocationItem[];
  examples?: WordExampleItem[];
  derivatives?: WordDerivative[];
  aiExplanation?: string;
}

interface BuiltinWordEnrichment {
  letterStructure: string;
  frequency: WordFrequency;
  collocations: WordCollocationItem[];
  examples: WordExampleItem[];
  derivatives: WordDerivative[];
  aiExplanation: string;
}

function makeWord(raw: RawBuiltinWord): WordEntry {
  const pos: PosTag[] = Array.from(new Set(raw.posMeanings.map((m) => m.pos)));
  const id = raw.word
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const enrichment = BUILTIN_WORD_ENRICHMENTS[id];
  const frequency: WordFrequency =
    enrichment?.frequency ?? raw.frequency ?? (raw.isHighFreq ? 'high' : 'medium');
  const collocations: WordCollocationItem[] =
    enrichment?.collocations ??
    raw.collocations ??
    raw.posMeanings
      .flatMap((m) => m.collocations ?? [])
      .slice(0, 3)
      .map((phrase) => ({ phrase, meaning: '' }));
  const examples: WordExampleItem[] =
    enrichment?.examples ??
    raw.examples ??
    raw.posMeanings
      .filter((m) => Boolean(m.example))
      .slice(0, 2)
      .map((m) => ({ sentence: m.example!, translation: '' }));

  return {
    id,
    word: raw.word,
    chapter: raw.chapter,
    orderInChapter: raw.orderInChapter,
    letterStructure: enrichment?.letterStructure ?? raw.letterStructure ?? raw.word,
    frequency,
    isHighFreq: frequency === 'high',
    topics: raw.topics,
    pos,
    posMeanings: raw.posMeanings,
    phonetics: { uk: raw.uk, us: raw.us },
    collocations,
    examples,
    derivatives: enrichment?.derivatives ?? raw.derivatives ?? [],
    aiExplanation: enrichment?.aiExplanation ?? raw.aiExplanation,
    learnedInChapter: false,
    bookStatus: 'new',
    inWordbook: false,
    srs: {
      reps: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      dueDate: SEED_DUE_DATE,
      lapses: 0,
    },
    source: 'builtin',
    publishedBy: 'builtin',
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  };
}

const RAW_BUILTIN_WORDS: RawBuiltinWord[] = [
  // ==================== Chapter 1: Environment & Sustainability (20 words) ====================
  {
    word: 'alleviate',
    chapter: 1,
    orderInChapter: 1,
    isHighFreq: true,
    topics: ['environment', 'society'],
    uk: '/əˈliːvieɪt/',
    us: '/əˈliːvieɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '缓解，减轻（痛苦、污染或压力）',
        englishDef: 'to make pain, a problem, or suffering less severe',
        pattern: 'vt. + sth. (directly, no prep.)',
        collocations: ['alleviate poverty', 'alleviate urban heat', 'alleviate traffic congestion'],
        example: 'Expanding urban green corridors can significantly alleviate air pollution.',
      },
    ],
  },
  {
    word: 'mitigate',
    chapter: 1,
    orderInChapter: 2,
    isHighFreq: true,
    topics: ['environment', 'government'],
    uk: '/ˈmɪtɪɡeɪt/',
    us: '/ˈmɪtɪɡeɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '缓和，减轻（灾害、风险或负面影响）',
        englishDef: 'to make something harmful, unpleasant, or bad less severe',
        pattern: 'vt. + the impact/risk of sth.',
        collocations: ['mitigate climate change', 'mitigate environmental risks', 'mitigate the effects'],
        example: 'Coastal wetlands help mitigate the destructive impact of storm surges.',
      },
    ],
  },
  {
    word: 'exacerbate',
    chapter: 1,
    orderInChapter: 3,
    isHighFreq: true,
    topics: ['environment', 'society'],
    uk: '/ɪɡˈzæsəbeɪt/',
    us: '/ɪɡˈzæsərbeɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '使恶化，加剧（已有问题）',
        englishDef: 'to make an existing problem, bad situation, or negative feeling worse',
        pattern: 'vt. + a problem/crisis',
        collocations: ['exacerbate water shortages', 'exacerbate inequality', 'exacerbate global warming'],
        example: 'Prolonged droughts have exacerbated freshwater shortages across southern regions.',
      },
    ],
  },
  {
    word: 'deplete',
    chapter: 1,
    orderInChapter: 4,
    isHighFreq: true,
    topics: ['environment', 'economy'],
    uk: '/dɪˈpliːt/',
    us: '/dɪˈpliːt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '耗尽，大幅减少（自然资源或储备）',
        englishDef: 'to reduce something by a large amount so that not enough is left',
        pattern: 'vt. + natural resources/reserves',
        collocations: ['deplete fossil fuels', 'deplete the ozone layer', 'deplete groundwater'],
        example: 'Overfishing continues to deplete marine fish stocks faster than they can recover.',
      },
    ],
  },
  {
    word: 'emission',
    chapter: 1,
    orderInChapter: 5,
    isHighFreq: true,
    topics: ['environment', 'technology'],
    uk: '/iˈmɪʃn/',
    us: '/iˈmɪʃn/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '排放；排放物（尤指废气、温室气体）',
        englishDef: 'the release of gas, heat, light, or pollutants into the air',
        pattern: 'n. [C/U] carbon/greenhouse gas emissions',
        collocations: ['curb carbon emissions', 'zero-emission vehicles', 'industrial emissions'],
        example: 'Strict fuel standards are required to cut carbon emissions from freight transport.',
      },
    ],
  },
  {
    word: 'biodiversity',
    chapter: 1,
    orderInChapter: 6,
    isHighFreq: true,
    topics: ['environment'],
    uk: '/ˌbaɪəʊdaɪˈvɜːsəti/',
    us: '/ˌbaɪoʊdaɪˈvɜːrsəti/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '生物多样性',
        englishDef: 'the variety of plant and animal life in a particular habitat or the world',
        pattern: 'n. [U] loss/conservation of biodiversity',
        collocations: ['biodiversity loss', 'preserve biodiversity', 'marine biodiversity'],
        example: 'Protecting old-growth forests is essential for maintaining regional biodiversity.',
      },
    ],
  },
  {
    word: 'sustainable',
    chapter: 1,
    orderInChapter: 7,
    isHighFreq: true,
    topics: ['environment', 'economy'],
    uk: '/səˈsteɪnəbl/',
    us: '/səˈsteɪnəbl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '可持续的；环保且能长期维持的',
        englishDef: 'able to continue over a period of time without causing environmental damage',
        pattern: 'adj. + development/agriculture/energy',
        collocations: ['sustainable development', 'sustainable practices', 'environmentally sustainable'],
        example: 'Cities must invest in sustainable public transit to reduce car dependency.',
      },
    ],
  },
  {
    word: 'contaminate',
    chapter: 1,
    orderInChapter: 8,
    isHighFreq: true,
    topics: ['environment', 'health'],
    uk: '/kənˈtæmɪneɪt/',
    us: '/kənˈtæmɪneɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '污染，弄脏（水源、土壤或食物）',
        englishDef: 'to make a substance or place dirty or unsafe by adding a harmful material',
        pattern: 'vt. + sth. (with sth.)',
        collocations: ['contaminate drinking water', 'contaminated soil', 'chemical contamination'],
        example: 'Untreated agricultural runoff can contaminate local rivers with nitrates.',
      },
    ],
  },
  {
    word: 'erode',
    chapter: 1,
    orderInChapter: 9,
    isHighFreq: true,
    topics: ['environment', 'society'],
    uk: '/ɪˈrəʊd/',
    us: '/ɪˈroʊd/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '侵蚀（土壤/岩石）；逐渐削弱（信任/价值）',
        englishDef: 'to gradually destroy or wear away surface rock, soil, or confidence',
        pattern: 'vt. + soil/coastlines/public trust',
        collocations: ['erode fertile topsoil', 'erode public confidence'],
        example: 'Heavy rainfall rapidly erodes exposed hillsides after logging.',
      },
      {
        pos: 'vi.',
        meaning: '受侵蚀，风化，逐渐磨损',
        englishDef: 'to gradually wear away due to wind, water, or time',
        pattern: 'vi. (no direct object)',
        collocations: ['cliffs erode gradually', 'coastlines erode'],
        example: 'Without protective mangroves, sandy shorelines erode dramatically each decade.',
      },
    ],
  },
  {
    word: 'deteriorate',
    chapter: 1,
    orderInChapter: 10,
    isHighFreq: true,
    topics: ['environment', 'health'],
    uk: '/dɪˈtɪəriəreɪt/',
    us: '/dɪˈtɪriəreɪt/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '恶化，变糟，退化（注意：不及物动词）',
        englishDef: 'to become progressively worse in quality or condition',
        pattern: 'vi. + into sth. (never "deteriorate sth.")',
        collocations: ['air quality deteriorates', 'deteriorate rapidly', 'deteriorate into crisis'],
        example: 'Urban air quality tends to deteriorate sharply during winter temperature inversions.',
      },
    ],
  },
  {
    word: 'conserve',
    chapter: 1,
    orderInChapter: 11,
    isHighFreq: true,
    topics: ['environment'],
    uk: '/kənˈsɜːv/',
    us: '/kənˈsɜːrv/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '节约，保护（自然资源或文化遗产）',
        englishDef: 'to protect and prevent the wasteful use of a valuable resource',
        pattern: 'vt. + water/energy/wildlife',
        collocations: ['conserve water', 'conserve energy', 'conserve natural habitats'],
        example: 'Smart irrigation sensors help farmers conserve up to thirty percent of their water.',
      },
    ],
  },
  {
    word: 'deforestation',
    chapter: 1,
    orderInChapter: 12,
    isHighFreq: true,
    topics: ['environment'],
    uk: '/ˌdiːˌfɒrɪˈsteɪʃn/',
    us: '/ˌdiːˌfɔːrɪˈsteɪʃn/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '滥伐森林，毁林',
        englishDef: 'the clearing or cutting down of forests over a wide area',
        pattern: 'n. [U] halt/combat deforestation',
        collocations: ['tropical deforestation', 'halt deforestation', 'deforestation rates'],
        example: 'Rampant deforestation not only destroys habitats but also accelerates carbon release.',
      },
    ],
  },
  {
    word: 'renewable',
    chapter: 1,
    orderInChapter: 13,
    isHighFreq: true,
    topics: ['environment', 'technology'],
    uk: '/rɪˈnjuːəbl/',
    us: '/rɪˈnuːəbl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '可再生的，可更新的',
        englishDef: 'capable of being replaced naturally and not depleted when used',
        pattern: 'adj. + energy/resources',
        collocations: ['renewable energy sources', 'renewable power grid'],
        example: 'Transitioning to renewable electricity has lowered long-term generation costs.',
      },
      {
        pos: 'n.',
        meaning: '可再生能源（常用复数 renewables）',
        englishDef: 'natural energy sources such as wind or solar power',
        pattern: 'n. [pl.] invest in renewables',
        collocations: ['shift to renewables', 'share of renewables'],
        example: 'Solar and wind renewables now supply nearly half of the country’s power.',
      },
    ],
  },
  {
    word: 'habitat',
    chapter: 1,
    orderInChapter: 14,
    isHighFreq: true,
    topics: ['environment'],
    uk: '/ˈhæbɪtæt/',
    us: '/ˈhæbɪtæt/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '栖息地，自然生境',
        englishDef: 'the natural home or environment of an animal, plant, or organism',
        pattern: 'n. [C/U] natural/fragile habitat',
        collocations: ['natural habitat', 'habitat destruction', 'habitat fragmentation'],
        example: 'Highway expansion often leads to severe habitat fragmentation for migratory species.',
      },
    ],
  },
  {
    word: 'resilient',
    chapter: 1,
    orderInChapter: 15,
    isHighFreq: true,
    topics: ['environment', 'society'],
    uk: '/rɪˈzɪliənt/',
    us: '/rɪˈzɪliənt/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '有韧性的，抗冲击的，能迅速恢复的',
        englishDef: 'able to recover quickly from difficult conditions or environmental shocks',
        pattern: 'adj. + to sth.',
        collocations: ['climate-resilient infrastructure', 'resilient ecosystems', 'resilient to drought'],
        example: 'Planners are designing flood-resilient neighborhoods along vulnerable riverbanks.',
      },
    ],
  },
  {
    word: 'scarce',
    chapter: 1,
    orderInChapter: 16,
    isHighFreq: false,
    topics: ['environment', 'economy'],
    uk: '/skeəs/',
    us: '/skers/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '稀缺的，匮乏的，不足的',
        englishDef: 'insufficient for the demand; available only in small quantities',
        pattern: 'adj. + resources / become scarce',
        collocations: ['scarce resources', 'water scarcity', 'increasingly scarce'],
        example: 'Clean freshwater is becoming increasingly scarce in rapidly growing arid cities.',
      },
    ],
  },
  {
    word: 'precipitate',
    chapter: 1,
    orderInChapter: 17,
    isHighFreq: false,
    topics: ['environment', 'economy'],
    uk: '/prɪˈsɪpɪteɪt/',
    us: '/prɪˈsɪpɪteɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '促成，骤然引发（危机或重大变化）',
        englishDef: 'to cause an undesirable event or situation to happen suddenly or sooner',
        pattern: 'vt. + a crisis/collapse',
        collocations: ['precipitate an ecological crisis', 'precipitate a decline'],
        example: 'Rising ocean temperatures can precipitate widespread coral bleaching events.',
      },
    ],
  },
  {
    word: 'curb',
    chapter: 1,
    orderInChapter: 18,
    isHighFreq: true,
    topics: ['environment', 'government'],
    uk: '/kɜːb/',
    us: '/kɜːrb/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '抑制，控制，限制（不良增长或排放）',
        englishDef: 'to restrain or keep something harmful under control',
        pattern: 'vt. + emissions/consumption/waste',
        collocations: ['curb carbon emissions', 'curb plastic waste', 'curb urban sprawl'],
        example: 'Congestion charges were introduced to curb peak-hour vehicle emissions.',
      },
      {
        pos: 'n.',
        meaning: '限制措施，约束',
        englishDef: 'a check or restraint on something',
        pattern: 'n. [C] curbs on sth.',
        collocations: ['impose curbs on pollution', 'strict curbs'],
        example: 'Environmentalists demanded tighter curbs on industrial discharge.',
      },
    ],
  },
  {
    word: 'pervasive',
    chapter: 1,
    orderInChapter: 19,
    isHighFreq: false,
    topics: ['environment', 'society'],
    uk: '/pəˈveɪsɪv/',
    us: '/pərˈveɪsɪv/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '无处不在的，弥漫的，影响深远的',
        englishDef: 'spreading widely throughout an area or group of people',
        pattern: 'adj. + influence/pollution/problem',
        collocations: ['pervasive plastic pollution', 'pervasive impact'],
        example: 'Microplastics have become a pervasive threat throughout oceanic food chains.',
      },
    ],
  },
  {
    word: 'thrive',
    chapter: 1,
    orderInChapter: 20,
    isHighFreq: true,
    topics: ['environment', 'economy'],
    uk: '/θraɪv/',
    us: '/θraɪv/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '茁壮成长，繁荣兴盛（不及物动词）',
        englishDef: 'to grow, develop, or succeed vigorously',
        pattern: 'vi. + in/on sth.',
        collocations: ['thrive in harsh climates', 'ecosystems thrive', 'thrive on innovation'],
        example: 'Native wildflowers began to thrive again once pesticide spraying stopped.',
      },
    ],
  },

  // ==================== Chapter 2: Technology, Data & Innovation (20 words) ====================
  {
    word: 'ubiquitous',
    chapter: 2,
    orderInChapter: 1,
    isHighFreq: true,
    topics: ['technology', 'society'],
    uk: '/juːˈbɪkwɪtəs/',
    us: '/juːˈbɪkwɪtəs/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '无处不在的，随处可见的',
        englishDef: 'seeming to be present or found everywhere at once',
        pattern: 'adj. + technology/smartphones/presence',
        collocations: ['ubiquitous smartphones', 'become ubiquitous', 'ubiquitous connectivity'],
        example: 'Contactless payment terminals have become ubiquitous in modern retail stores.',
      },
    ],
  },
  {
    word: 'automate',
    chapter: 2,
    orderInChapter: 2,
    isHighFreq: true,
    topics: ['technology', 'economy'],
    uk: '/ˈɔːtəmeɪt/',
    us: '/ˈɔːtəmeɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '使自动化，用机器自动处理',
        englishDef: 'to convert a process or task to largely automatic operation',
        pattern: 'vt. + tasks/production/workflows',
        collocations: ['automate routine tasks', 'automated assembly lines'],
        example: 'Warehouses increasingly automate inventory sorting to cut delivery times.',
      },
    ],
  },
  {
    word: 'algorithm',
    chapter: 2,
    orderInChapter: 3,
    isHighFreq: true,
    topics: ['technology', 'media'],
    uk: '/ˈælɡərɪðəm/',
    us: '/ˈælɡərɪðəm/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '算法，计算规则',
        englishDef: 'a set of mathematical rules followed by a computer to solve a problem',
        pattern: 'n. [C] recommendation/search algorithm',
        collocations: ['algorithmic bias', 'recommendation algorithm', 'train an algorithm'],
        example: 'Social media algorithms often prioritize sensational content over balanced journalism.',
      },
    ],
  },
  {
    word: 'obsolete',
    chapter: 2,
    orderInChapter: 4,
    isHighFreq: true,
    topics: ['technology', 'economy'],
    uk: '/ˌɒbsəˈliːt/',
    us: '/ˌɑːbsəˈliːt/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '过时的，淘汰的，废弃的',
        englishDef: 'no longer used because something newer and more effective exists',
        pattern: 'adj. / render sth. obsolete',
        collocations: ['render obsolete', 'obsolete hardware', 'rapidly become obsolete'],
        example: 'Streaming platforms quickly rendered physical video rental shops obsolete.',
      },
    ],
  },
  {
    word: 'breakthrough',
    chapter: 2,
    orderInChapter: 5,
    isHighFreq: true,
    topics: ['technology', 'health'],
    uk: '/ˈbreɪkθruː/',
    us: '/ˈbreɪkθruː/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '重大突破，突破性进展',
        englishDef: 'a sudden, dramatic, and important discovery or development',
        pattern: 'n. [C] a breakthrough in sth.',
        collocations: ['scientific breakthrough', 'make a breakthrough', 'technological breakthrough'],
        example: 'Solid-state batteries could represent a major breakthrough in energy storage.',
      },
    ],
  },
  {
    word: 'innovate',
    chapter: 2,
    orderInChapter: 6,
    isHighFreq: true,
    topics: ['technology', 'economy'],
    uk: '/ˈɪnəveɪt/',
    us: '/ˈɪnəveɪt/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '创新，革新（常不接宾语）',
        englishDef: 'to introduce new ideas, methods, or products',
        pattern: 'vi. + in sth.',
        collocations: ['constantly innovate', 'innovate in green tech'],
        example: 'Small startups often innovate faster than heavily layered corporations.',
      },
      {
        pos: 'vt.',
        meaning: '创新（某产品或流程）',
        englishDef: 'to invent or make changes to an existing product or process',
        pattern: 'vt. + new solutions/services',
        collocations: ['innovate digital workflows', 'innovate sustainable packaging'],
        example: 'Engineers collaborated to innovate low-power microchips for rural sensors.',
      },
    ],
  },
  {
    word: 'integrate',
    chapter: 2,
    orderInChapter: 7,
    isHighFreq: true,
    topics: ['technology', 'education'],
    uk: '/ˈɪntɪɡreɪt/',
    us: '/ˈɪntɪɡreɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '整合，将……融入',
        englishDef: 'to combine two or more elements so that they work effectively together',
        pattern: 'vt. + A into/with B',
        collocations: ['integrate AI into healthcare', 'seamlessly integrate'],
        example: 'Schools are learning how to integrate digital simulations into science labs.',
      },
      {
        pos: 'vi.',
        meaning: '融合，融入群体或系统',
        englishDef: 'to fit in smoothly with a group or larger system',
        pattern: 'vi. + into/with sth.',
        collocations: ['integrate with existing systems', 'integrate smoothly'],
        example: 'Open-source modules integrate smoothly with existing local databases.',
      },
    ],
  },
  {
    word: 'surveillance',
    chapter: 2,
    orderInChapter: 8,
    isHighFreq: true,
    topics: ['technology', 'government'],
    uk: '/sɜːˈveɪləns/',
    us: '/sɜːrˈveɪləns/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '监控，监视，严密观察',
        englishDef: 'close observation of people or places, especially by authorities or cameras',
        pattern: 'n. [U] under surveillance / mass surveillance',
        collocations: ['mass surveillance', 'digital surveillance', 'surveillance cameras'],
        example: 'Critics warn that pervasive facial surveillance threatens individual privacy.',
      },
    ],
  },
  {
    word: 'encrypt',
    chapter: 2,
    orderInChapter: 9,
    isHighFreq: false,
    topics: ['technology'],
    uk: '/ɪnˈkrɪpt/',
    us: '/ɪnˈkrɪpt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '加密（数据、信息）',
        englishDef: 'to convert information into a secret code to prevent unauthorized access',
        pattern: 'vt. + data/messages',
        collocations: ['encrypt sensitive data', 'end-to-end encryption'],
        example: 'Modern messaging applications encrypt user conversations by default.',
      },
    ],
  },
  {
    word: 'vulnerable',
    chapter: 2,
    orderInChapter: 10,
    isHighFreq: true,
    topics: ['technology', 'society'],
    uk: '/ˈvʌlnərəbl/',
    us: '/ˈvʌlnərəbl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '脆弱的，易受攻击/伤害的',
        englishDef: 'exposed to the possibility of being attacked, harmed, or exploited',
        pattern: 'adj. + to sth.',
        collocations: ['vulnerable to cyberattacks', 'vulnerable populations', 'security vulnerability'],
        example: 'Outdated hospital networks remain highly vulnerable to ransomware attacks.',
      },
    ],
  },
  {
    word: 'proliferate',
    chapter: 2,
    orderInChapter: 11,
    isHighFreq: true,
    topics: ['technology', 'media'],
    uk: '/prəˈlɪfəreɪt/',
    us: '/prəˈlɪfəreɪt/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '激增，迅速扩散（不及物动词）',
        englishDef: 'to increase rapidly in number or spread widely',
        pattern: 'vi. (never takes direct object)',
        collocations: ['misinformation proliferates', 'devices proliferate rapidly'],
        example: 'Connected smart-home gadgets have proliferated across urban households.',
      },
    ],
  },
  {
    word: 'streamline',
    chapter: 2,
    orderInChapter: 12,
    isHighFreq: false,
    topics: ['technology', 'economy'],
    uk: '/ˈstriːmlaɪn/',
    us: '/ˈstriːmlaɪn/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '精简，优化（流程使更高效）',
        englishDef: 'to make an organization or system more efficient by simplifying processes',
        pattern: 'vt. + operations/procedures',
        collocations: ['streamline administrative tasks', 'streamline supply chains'],
        example: 'Digital customs portals have streamlined cross-border freight clearance.',
      },
    ],
  },
  {
    word: 'disrupt',
    chapter: 2,
    orderInChapter: 13,
    isHighFreq: true,
    topics: ['technology', 'economy'],
    uk: '/dɪsˈrʌpt/',
    us: '/dɪsˈrʌpt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '颠覆（传统行业）；打断，扰乱',
        englishDef: 'to drastically alter an industry or interrupt normal operation',
        pattern: 'vt. + industries/supply chains',
        collocations: ['disrupt traditional markets', 'disruptive technology', 'disrupt daily routines'],
        example: 'Generative software tools are poised to disrupt traditional creative workflows.',
      },
    ],
  },
  {
    word: 'augment',
    chapter: 2,
    orderInChapter: 14,
    isHighFreq: false,
    topics: ['technology', 'education'],
    uk: '/ɔːɡˈment/',
    us: '/ɔːɡˈment/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '增强，扩充，辅助提升',
        englishDef: 'to make something greater by adding to or enhancing it',
        pattern: 'vt. + human capabilities/income',
        collocations: ['augment human intelligence', 'augmented reality', 'augment existing data'],
        example: 'Diagnostic AI should augment clinicians’ judgment rather than replace doctors.',
      },
    ],
  },
  {
    word: 'feasible',
    chapter: 2,
    orderInChapter: 15,
    isHighFreq: true,
    topics: ['technology', 'government'],
    uk: '/ˈfiːzəbl/',
    us: '/ˈfiːzəbl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '可行的，行得通的',
        englishDef: 'possible and practical to do easily or conveniently',
        pattern: 'adj. / economically/technically feasible',
        collocations: ['economically feasible', 'technically feasible', 'a feasible alternative'],
        example: 'Large-scale desalination is becoming economically feasible in coastal deserts.',
      },
    ],
  },
  {
    word: 'bandwidth',
    chapter: 2,
    orderInChapter: 16,
    isHighFreq: false,
    topics: ['technology', 'media'],
    uk: '/ˈbændwɪdθ/',
    us: '/ˈbændwɪdθ/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '带宽；信息传输容量',
        englishDef: 'the capacity for data transfer of an electronic communications system',
        pattern: 'n. [U] high/limited bandwidth',
        collocations: ['high-bandwidth networks', 'consume bandwidth', 'limited bandwidth'],
        example: 'Rural clinics still struggle with insufficient bandwidth for live video consultations.',
      },
    ],
  },
  {
    word: 'calibrate',
    chapter: 2,
    orderInChapter: 17,
    isHighFreq: false,
    topics: ['technology', 'education'],
    uk: '/ˈkælɪbreɪt/',
    us: '/ˈkælɪbreɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '校准，精确调整（仪器或参数）',
        englishDef: 'to adjust or mark an instrument carefully for accurate measurement',
        pattern: 'vt. + sensors/models',
        collocations: ['calibrate instruments', 'carefully calibrated', 'calibrate algorithms'],
        example: 'Researchers must calibrate air-quality sensors weekly to avoid measurement drift.',
      },
    ],
  },
  {
    word: 'synthetic',
    chapter: 2,
    orderInChapter: 18,
    isHighFreq: true,
    topics: ['technology', 'environment'],
    uk: '/sɪnˈθetɪk/',
    us: '/sɪnˈθetɪk/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '合成的，人造的，非天然的',
        englishDef: 'made by chemical synthesis or artificial means rather than occurring naturally',
        pattern: 'adj. + materials/fibres/media',
        collocations: ['synthetic fabrics', 'synthetic fuels', 'synthetic media'],
        example: 'Synthetic aviation fuels may help cut long-haul flight emissions.',
      },
    ],
  },
  {
    word: 'leverage',
    chapter: 2,
    orderInChapter: 19,
    isHighFreq: true,
    topics: ['technology', 'economy'],
    uk: '/ˈliːvərɪdʒ/',
    us: '/ˈlevərɪdʒ/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '充分利用，借力发挥（资源或优势）',
        englishDef: 'to use something to maximum strategic advantage',
        pattern: 'vt. + data/technology/resources',
        collocations: ['leverage big data', 'leverage renewable resources'],
        example: 'Municipal grids now leverage predictive analytics to balance peak power loads.',
      },
      {
        pos: 'n.',
        meaning: '影响力，杠杆作用，筹码',
        englishDef: 'power or influence used to achieve a desired outcome',
        pattern: 'n. [U] gain/use leverage',
        collocations: ['bargaining leverage', 'economic leverage'],
        example: 'Consumer advocacy groups gained stronger leverage over data-privacy standards.',
      },
    ],
  },
  {
    word: 'accelerate',
    chapter: 2,
    orderInChapter: 20,
    isHighFreq: true,
    topics: ['technology', 'environment'],
    uk: '/əkˈseləreɪt/',
    us: '/əkˈseləreɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '加速，加快（进程或转型）',
        englishDef: 'to cause a process or development to happen faster',
        pattern: 'vt. + the transition/growth',
        collocations: ['accelerate digital transformation', 'accelerate innovation'],
        example: 'Remote work policies accelerated the adoption of cloud collaboration tools.',
      },
      {
        pos: 'vi.',
        meaning: '加速，增速',
        englishDef: 'to begin to move or happen more quickly',
        pattern: 'vi. (no direct object)',
        collocations: ['pace of change accelerates', 'growth accelerates'],
        example: 'Battery innovation has accelerated dramatically over the past five years.',
      },
    ],
  },

  // ==================== Chapter 3: Education, Cognition & Academia (20 words) ====================
  {
    word: 'curriculum',
    chapter: 3,
    orderInChapter: 1,
    isHighFreq: true,
    topics: ['education'],
    uk: '/kəˈrɪkjələm/',
    us: '/kəˈrɪkjələm/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '课程体系，全部课程（复数 curricula）',
        englishDef: 'the subjects comprising a course of study in a school or university',
        pattern: 'n. [C] national/core curriculum',
        collocations: ['school curriculum', 'broaden the curriculum', 'extracurricular activities'],
        example: 'Many educators argue that financial literacy should be added to the core curriculum.',
      },
    ],
  },
  {
    word: 'pedagogy',
    chapter: 3,
    orderInChapter: 2,
    isHighFreq: false,
    topics: ['education'],
    uk: '/ˈpedəɡɒdʒi/',
    us: '/ˈpedəɡoʊdʒi/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '教学法，教育学理论',
        englishDef: 'the method and practice of teaching, especially as an academic subject',
        pattern: 'n. [U] modern/student-centred pedagogy',
        collocations: ['innovative pedagogy', 'pedagogical approach'],
        example: 'Interactive pedagogy encourages students to question assumptions rather than memorize facts.',
      },
    ],
  },
  {
    word: 'cognitive',
    chapter: 3,
    orderInChapter: 3,
    isHighFreq: true,
    topics: ['education', 'health'],
    uk: '/ˈkɒɡnətɪv/',
    us: '/ˈkɑːɡnətɪv/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '认知的，思维理解的',
        englishDef: 'relating to mental processes such as perception, memory, and reasoning',
        pattern: 'adj. + development/load/skills',
        collocations: ['cognitive development', 'cognitive load', 'cognitive decline'],
        example: 'Bilingual upbringing has been linked to stronger cognitive flexibility in childhood.',
      },
    ],
  },
  {
    word: 'foster',
    chapter: 3,
    orderInChapter: 4,
    isHighFreq: true,
    topics: ['education', 'society'],
    uk: '/ˈfɒstə(r)/',
    us: '/ˈfɔːstər/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '培养，促进，鼓励（能力、氛围或合作）',
        englishDef: 'to encourage the development of something desirable',
        pattern: 'vt. + creativity/cooperation/critical thinking',
        collocations: ['foster critical thinking', 'foster a sense of community', 'foster innovation'],
        example: 'Project-based assessments foster teamwork and independent problem-solving.',
      },
    ],
  },
  {
    word: 'cultivate',
    chapter: 3,
    orderInChapter: 5,
    isHighFreq: true,
    topics: ['education', 'culture'],
    uk: '/ˈkʌltɪveɪt/',
    us: '/ˈkʌltɪveɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '培养（习惯/素养/兴趣）；耕作',
        englishDef: 'to try to acquire or develop a quality, skill, or relationship over time',
        pattern: 'vt. + a habit/skill/appreciation',
        collocations: ['cultivate reading habits', 'cultivate cultural awareness'],
        example: 'Libraries play a vital role in helping children cultivate lifelong reading habits.',
      },
    ],
  },
  {
    word: 'literacy',
    chapter: 3,
    orderInChapter: 6,
    isHighFreq: true,
    topics: ['education', 'media'],
    uk: '/ˈlɪtərəsi/',
    us: '/ˈlɪtərəsi/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '读写能力；（某领域的）基本素养',
        englishDef: 'the ability to read and write, or competence in a specified area',
        pattern: 'n. [U] digital/media/financial literacy',
        collocations: ['adult literacy rates', 'digital literacy', 'media literacy'],
        example: 'Media literacy training equips teenagers to evaluate online sources critically.',
      },
    ],
  },
  {
    word: 'empirical',
    chapter: 3,
    orderInChapter: 7,
    isHighFreq: true,
    topics: ['education', 'technology'],
    uk: '/ɪmˈpɪrɪkl/',
    us: '/ɪmˈpɪrɪkl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '实证的，基于实验观察的',
        englishDef: 'based on observation, measurement, or experiment rather than pure theory',
        pattern: 'adj. + evidence/research/data',
        collocations: ['empirical evidence', 'empirical study', 'empirical findings'],
        example: 'Education policies should be grounded in empirical evidence rather than ideology.',
      },
    ],
  },
  {
    word: 'hypothesis',
    chapter: 3,
    orderInChapter: 8,
    isHighFreq: true,
    topics: ['education'],
    uk: '/haɪˈpɒθəsɪs/',
    us: '/haɪˈpɑːθəsɪs/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '假设，假说（复数 hypotheses）',
        englishDef: 'a proposed explanation made on limited evidence as a starting point for investigation',
        pattern: 'n. [C] test/support/refute a hypothesis',
        collocations: ['formulate a hypothesis', 'test a hypothesis', 'working hypothesis'],
        example: 'Longitudinal trials were conducted to test the team’s initial hypothesis.',
      },
    ],
  },
  {
    word: 'scrutinize',
    chapter: 3,
    orderInChapter: 9,
    isHighFreq: true,
    topics: ['education', 'media'],
    uk: '/ˈskruːtənaɪz/',
    us: '/ˈskruːtənaɪz/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '仔细审查，细致检查',
        englishDef: 'to examine or inspect something closely and thoroughly',
        pattern: 'vt. + data/claims/policies',
        collocations: ['scrutinize research methodology', 'closely scrutinize', 'under scrutiny'],
        example: 'Peer reviewers scrutinize every statistical assumption before publication.',
      },
    ],
  },
  {
    word: 'comprehend',
    chapter: 3,
    orderInChapter: 10,
    isHighFreq: true,
    topics: ['education'],
    uk: '/ˌkɒmprɪˈhend/',
    us: '/ˌkɑːmprɪˈhend/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '理解，领会（复杂概念或语篇）',
        englishDef: 'to grasp mentally; to understand completely',
        pattern: 'vt. + complex concepts/nuances',
        collocations: ['fully comprehend', 'reading comprehension', 'comprehend abstract ideas'],
        example: 'Visual diagrams help novices comprehend complex thermodynamic cycles.',
      },
    ],
  },
  {
    word: 'assimilate',
    chapter: 3,
    orderInChapter: 11,
    isHighFreq: false,
    topics: ['education', 'culture'],
    uk: '/əˈsɪməleɪt/',
    us: '/əˈsɪməleɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '吸收，消化（信息或知识）',
        englishDef: 'to take in and fully understand information or ideas',
        pattern: 'vt. + new information/vocabulary',
        collocations: ['assimilate complex knowledge', 'assimilate ideas rapidly'],
        example: 'Spaced repetition helps learners assimilate academic vocabulary into long-term memory.',
      },
      {
        pos: 'vi.',
        meaning: '融入（新文化或群体）',
        englishDef: 'to adapt and become integrated into a wider society or culture',
        pattern: 'vi. + into sth.',
        collocations: ['assimilate into local culture', 'cultural assimilation'],
        example: 'Exchange students often assimilate quickly when they join campus clubs.',
      },
    ],
  },
  {
    word: 'proficient',
    chapter: 3,
    orderInChapter: 12,
    isHighFreq: true,
    topics: ['education'],
    uk: '/prəˈfɪʃnt/',
    us: '/prəˈfɪʃnt/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '熟练的，精通的',
        englishDef: 'competent or highly skilled in doing or using something',
        pattern: 'adj. + in/at sth.',
        collocations: ['proficient in English', 'language proficiency', 'highly proficient'],
        example: 'Graduates who are proficient in data analysis enjoy wider career mobility.',
      },
    ],
  },
  {
    word: 'aptitude',
    chapter: 3,
    orderInChapter: 13,
    isHighFreq: false,
    topics: ['education'],
    uk: '/ˈæptɪtjuːd/',
    us: '/ˈæptɪtuːd/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '天资，天赋，潜能',
        englishDef: 'a natural ability or talent to do or learn something well',
        pattern: 'n. [C/U] aptitude for sth.',
        collocations: ['natural aptitude for music', 'aptitude test', 'academic aptitude'],
        example: 'Standardized aptitude tests rarely capture a student’s creative persistence.',
      },
    ],
  },
  {
    word: 'disseminate',
    chapter: 3,
    orderInChapter: 14,
    isHighFreq: true,
    topics: ['education', 'media'],
    uk: '/dɪˈsemɪneɪt/',
    us: '/dɪˈsemɪneɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '传播，散布（知识、研究成果或信息）',
        englishDef: 'to spread information, knowledge, or ideas widely',
        pattern: 'vt. + information/findings/knowledge',
        collocations: ['disseminate research findings', 'widely disseminated'],
        example: 'Open-access journals allow universities to disseminate scientific discoveries globally.',
      },
    ],
  },
  {
    word: 'plagiarism',
    chapter: 3,
    orderInChapter: 15,
    isHighFreq: true,
    topics: ['education'],
    uk: '/ˈpleɪdʒərɪzəm/',
    us: '/ˈpleɪdʒərɪzəm/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '剽窃，学术抄袭',
        englishDef: 'the practice of taking someone else’s work or ideas and passing them off as one’s own',
        pattern: 'n. [U] commit/detect plagiarism',
        collocations: ['academic plagiarism', 'plagiarism detection', 'avoid plagiarism'],
        example: 'Proper citation workshops help undergraduates avoid unintentional plagiarism.',
      },
    ],
  },
  {
    word: 'interdisciplinary',
    chapter: 3,
    orderInChapter: 16,
    isHighFreq: true,
    topics: ['education', 'technology'],
    uk: '/ˌɪntəˈdɪsəplɪnəri/',
    us: '/ˌɪntərˈdɪsəplɪneri/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '跨学科的',
        englishDef: 'combining or involving two or more academic disciplines or fields of study',
        pattern: 'adj. + research/approach/team',
        collocations: ['interdisciplinary research', 'interdisciplinary collaboration'],
        example: 'Solving climate challenges requires interdisciplinary teams of engineers and economists.',
      },
    ],
  },
  {
    word: 'deduce',
    chapter: 3,
    orderInChapter: 17,
    isHighFreq: false,
    topics: ['education'],
    uk: '/dɪˈdjuːs/',
    us: '/dɪˈduːs/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '推断，演绎得出',
        englishDef: 'to arrive at a conclusion by reasoning from available evidence',
        pattern: 'vt. + sth. from sth.',
        collocations: ['deduce from context', 'logical deduction', 'deduce the meaning'],
        example: 'Skilled readers can often deduce unfamiliar meanings from surrounding clues.',
      },
    ],
  },
  {
    word: 'collaborate',
    chapter: 3,
    orderInChapter: 18,
    isHighFreq: true,
    topics: ['education', 'economy'],
    uk: '/kəˈlæbəreɪt/',
    us: '/kəˈlæbəreɪt/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '合作，协作（不及物动词，须接介词 with/on）',
        englishDef: 'to work jointly with others on an activity or project',
        pattern: 'vi. + with sb. on sth.',
        collocations: ['collaborate with peers', 'collaborate on research', 'close collaboration'],
        example: 'Universities increasingly collaborate with municipal laboratories on clean water.',
      },
    ],
  },
  {
    word: 'eloquent',
    chapter: 3,
    orderInChapter: 19,
    isHighFreq: false,
    topics: ['education', 'culture'],
    uk: '/ˈeləkwənt/',
    us: '/ˈeləkwənt/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '雄辩的，表达流畅且有说服力的',
        englishDef: 'fluent, persuasive, and expressive in speaking or writing',
        pattern: 'adj. + speaker/argument/essay',
        collocations: ['eloquent speech', 'eloquent defence', 'eloquently expressed'],
        example: 'She delivered an eloquent argument for preserving minority languages.',
      },
    ],
  },
  {
    word: 'rigorous',
    chapter: 3,
    orderInChapter: 20,
    isHighFreq: true,
    topics: ['education', 'government'],
    uk: '/ˈrɪɡərəs/',
    us: '/ˈrɪɡərəs/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '严谨的，严格的，缜密的',
        englishDef: 'extremely thorough, careful, and strictly adhering to high standards',
        pattern: 'adj. + testing/standards/methodology',
        collocations: ['rigorous analysis', 'rigorous academic standards', 'rigorous peer review'],
        example: 'New medicines must undergo rigorous clinical trials before approval.',
      },
    ],
  },

  // ==================== Chapter 4: Government, Law & Society (20 words) ====================
  {
    word: 'comply',
    chapter: 4,
    orderInChapter: 1,
    isHighFreq: true,
    topics: ['government', 'society'],
    uk: '/kəmˈplaɪ/',
    us: '/kəmˈplaɪ/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '遵守，服从（高危易错：不及物，绝不可写 comply the rule）',
        englishDef: 'to act in accordance with a rule, regulation, or request',
        pattern: 'vi. + with sth. (must use "with")',
        collocations: ['comply with regulations', 'comply with safety standards', 'strict compliance'],
        example: 'All factories must comply with updated wastewater emission regulations.',
      },
    ],
  },
  {
    word: 'legislate',
    chapter: 4,
    orderInChapter: 2,
    isHighFreq: true,
    topics: ['government'],
    uk: '/ˈledʒɪsleɪt/',
    us: '/ˈledʒɪsleɪt/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '立法，制定法律',
        englishDef: 'to make or enact formal laws',
        pattern: 'vi. + against/for/on sth.',
        collocations: ['legislate against discrimination', 'legislate on data privacy'],
        example: 'Parliaments were urged to legislate swiftly on algorithmic transparency.',
      },
      {
        pos: 'vt.',
        meaning: '通过立法规定（某项措施）',
        englishDef: 'to establish or mandate something by passing a law',
        pattern: 'vt. + reforms/protections',
        collocations: ['legislate mandatory labelling', 'legislate wage floors'],
        example: 'The council voted to legislate stricter noise limits for overnight flights.',
      },
    ],
  },
  {
    word: 'subsidize',
    chapter: 4,
    orderInChapter: 3,
    isHighFreq: true,
    topics: ['government', 'economy'],
    uk: '/ˈsʌbsɪdaɪz/',
    us: '/ˈsʌbsɪdaɪz/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '补贴，资助（常指政府财政补贴）',
        englishDef: 'to support an organization, industry, or activity financially',
        pattern: 'vt. + public transit/renewable energy',
        collocations: ['subsidize public transport', 'government subsidies', 'heavily subsidized'],
        example: 'Governments can subsidize commuter rail fares to discourage private car use.',
      },
    ],
  },
  {
    word: 'allocate',
    chapter: 4,
    orderInChapter: 4,
    isHighFreq: true,
    topics: ['government', 'economy'],
    uk: '/ˈæləkeɪt/',
    us: '/ˈæləkeɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '分配，划拨（资金、预算或资源）',
        englishDef: 'to distribute resources, money, or duties for a specific purpose',
        pattern: 'vt. + funds/resources to sth.',
        collocations: ['allocate funding to education', 'resource allocation', 'allocate budget'],
        example: 'Municipalities should allocate a larger share of their budget to preventive healthcare.',
      },
    ],
  },
  {
    word: 'enforce',
    chapter: 4,
    orderInChapter: 5,
    isHighFreq: true,
    topics: ['government'],
    uk: '/ɪnˈfɔːs/',
    us: '/ɪnˈfɔːrs/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '执行，强制实施（法律、禁令）',
        englishDef: 'to compel observance of or compliance with a law or rule',
        pattern: 'vt. + laws/regulations/bans',
        collocations: ['strictly enforce laws', 'law enforcement', 'enforce speed limits'],
        example: 'Environmental laws achieve little unless local agencies strictly enforce them.',
      },
    ],
  },
  {
    word: 'deter',
    chapter: 4,
    orderInChapter: 6,
    isHighFreq: true,
    topics: ['government', 'society'],
    uk: '/dɪˈtɜː(r)/',
    us: '/dɪˈtɜːr/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '威慑，阻止，使打消念头',
        englishDef: 'to discourage someone from doing something by instilling fear of consequences',
        pattern: 'vt. + sb. from doing sth.',
        collocations: ['deter crime', 'deter drivers from speeding', 'effective deterrent'],
        example: 'Heavier fines alone rarely deter repeat offenders without rehabilitation programs.',
      },
    ],
  },
  {
    word: 'consensus',
    chapter: 4,
    orderInChapter: 7,
    isHighFreq: true,
    topics: ['government', 'society'],
    uk: '/kənˈsensəs/',
    us: '/kənˈsensəs/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '共识，普遍一致的意见',
        englishDef: 'a general agreement among a group of people or experts',
        pattern: 'n. [U/sing.] reach a consensus on sth.',
        collocations: ['scientific consensus', 'reach a consensus', 'broad consensus'],
        example: 'There is broad consensus among urban planners that walkable streets boost wellbeing.',
      },
    ],
  },
  {
    word: 'accountable',
    chapter: 4,
    orderInChapter: 8,
    isHighFreq: true,
    topics: ['government', 'society'],
    uk: '/əˈkaʊntəbl/',
    us: '/əˈkaʊntəbl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '负有责任的，须作出解释的',
        englishDef: 'required or expected to justify actions or decisions; responsible',
        pattern: 'adj. + to sb. for sth.',
        collocations: ['hold accountable', 'public accountability', 'accountable to citizens'],
        example: 'Independent audits help hold public officials accountable for infrastructure spending.',
      },
    ],
  },
  {
    word: 'disparity',
    chapter: 4,
    orderInChapter: 9,
    isHighFreq: true,
    topics: ['society', 'economy'],
    uk: '/dɪˈspærəti/',
    us: '/dɪˈspærəti/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '差距，悬殊，不平等',
        englishDef: 'a great and often unfair difference between two groups or levels',
        pattern: 'n. [C/U] disparity between A and B / in sth.',
        collocations: ['income disparity', 'regional disparities', 'narrow the disparity'],
        example: 'Targeted rural scholarships aim to narrow the educational disparity between regions.',
      },
    ],
  },
  {
    word: 'marginalize',
    chapter: 4,
    orderInChapter: 10,
    isHighFreq: true,
    topics: ['society', 'government'],
    uk: '/ˈmɑːdʒɪnəlaɪz/',
    us: '/ˈmɑːrdʒɪnəlaɪz/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '使边缘化，排斥（弱势群体）',
        englishDef: 'to treat a person, group, or concept as insignificant or peripheral',
        pattern: 'vt. + minority/vulnerable groups',
        collocations: ['marginalized communities', 'economically marginalized'],
        example: 'Cashless-only services risk further marginalizing elderly residents without smartphones.',
      },
    ],
  },
  {
    word: 'cohesion',
    chapter: 4,
    orderInChapter: 11,
    isHighFreq: true,
    topics: ['society', 'culture'],
    uk: '/kəʊˈhiːʒn/',
    us: '/koʊˈhiːʒn/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '凝聚力，团结，紧密结合',
        englishDef: 'the state of forming a united and harmonious whole',
        pattern: 'n. [U] social/community cohesion',
        collocations: ['social cohesion', 'strengthen community cohesion'],
        example: 'Accessible neighbourhood parks and libraries strengthen social cohesion in diverse cities.',
      },
    ],
  },
  {
    word: 'advocate',
    chapter: 4,
    orderInChapter: 12,
    isHighFreq: true,
    topics: ['government', 'society'],
    uk: '/ˈædvəkeɪt/',
    us: '/ˈædvəkeɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '提倡，公开支持，主张（直接接宾语，不加 for）',
        englishDef: 'to publicly recommend or support a policy or course of action',
        pattern: 'vt. + sth. / doing sth.',
        collocations: ['advocate policy reform', 'advocate stricter standards'],
        example: 'Many economists advocate taxing carbon rather than imposing rigid quotas.',
      },
      {
        pos: 'n.',
        meaning: '倡导者，拥护者',
        englishDef: 'a person who publicly supports or recommends a particular cause',
        pattern: 'n. [C] an advocate of/for sth.',
        collocations: ['a staunch advocate of', 'consumer advocates'],
        example: 'Advocates of four-day workweeks cite improvements in staff retention.',
      },
    ],
  },
  {
    word: 'implement',
    chapter: 4,
    orderInChapter: 13,
    isHighFreq: true,
    topics: ['government', 'economy'],
    uk: '/ˈɪmplɪment/',
    us: '/ˈɪmplɪment/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '实施，贯彻，落实（计划或政策）',
        englishDef: 'to put a decision, plan, or agreement into practical effect',
        pattern: 'vt. + policies/reforms/measures',
        collocations: ['implement reforms', 'effectively implement', 'policy implementation'],
        example: 'Cities need sustained funding to implement long-term flood-defence plans.',
      },
    ],
  },
  {
    word: 'regulate',
    chapter: 4,
    orderInChapter: 14,
    isHighFreq: true,
    topics: ['government', 'economy'],
    uk: '/ˈreɡjuleɪt/',
    us: '/ˈreɡjuleɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '监管，规范，控制',
        englishDef: 'to control or supervise an activity or industry by means of rules',
        pattern: 'vt. + industries/advertising/markets',
        collocations: ['strictly regulate', 'regulate online advertising', 'regulatory framework'],
        example: 'Lawmakers are debating how to regulate targeted advertising aimed at children.',
      },
    ],
  },
  {
    word: 'transparent',
    chapter: 4,
    orderInChapter: 15,
    isHighFreq: true,
    topics: ['government', 'media'],
    uk: '/trænsˈpærənt/',
    us: '/trænsˈpærənt/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '公开透明的；透明的',
        englishDef: 'open to public scrutiny; easy to perceive or detect without hidden motives',
        pattern: 'adj. + governance/pricing/process',
        collocations: ['transparent decision-making', 'fiscal transparency'],
        example: 'Transparent procurement rules significantly reduce the risk of public corruption.',
      },
    ],
  },
  {
    word: 'civic',
    chapter: 4,
    orderInChapter: 16,
    isHighFreq: false,
    topics: ['government', 'society'],
    uk: '/ˈsɪvɪk/',
    us: '/ˈsɪvɪk/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '公民的，市民的，市政的',
        englishDef: 'relating to a city, town, or the duties and participation of citizens',
        pattern: 'adj. + duty/engagement/pride',
        collocations: ['civic engagement', 'civic responsibility', 'civic amenities'],
        example: 'Community volunteering nurtures civic engagement among young adults.',
      },
    ],
  },
  {
    word: 'bureaucracy',
    chapter: 4,
    orderInChapter: 17,
    isHighFreq: false,
    topics: ['government'],
    uk: '/bjʊəˈrɒkrəsi/',
    us: '/bjʊˈrɑːkrəsi/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '官僚体制，繁琐行政程序',
        englishDef: 'an excessively complicated administrative procedure or system of officials',
        pattern: 'n. [U/C] cut/reduce bureaucracy',
        collocations: ['excessive bureaucracy', 'bureaucratic red tape'],
        example: 'Small businesses frequently complain that excessive bureaucracy slows licensing.',
      },
    ],
  },
  {
    word: 'amend',
    chapter: 4,
    orderInChapter: 18,
    isHighFreq: false,
    topics: ['government'],
    uk: '/əˈmend/',
    us: '/əˈmend/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '修订，修改（法律、条文或协议）',
        englishDef: 'to make minor formal changes to improve a text, law, or agreement',
        pattern: 'vt. + legislation/a clause/the constitution',
        collocations: ['amend the law', 'constitutional amendment', 'amend existing rules'],
        example: 'Parliament agreed to amend housing tenancy laws to protect long-term renters.',
      },
    ],
  },
  {
    word: 'prevail',
    chapter: 4,
    orderInChapter: 19,
    isHighFreq: true,
    topics: ['society', 'culture'],
    uk: '/prɪˈveɪl/',
    us: '/prɪˈveɪl/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '盛行，普遍存在；占上风（不及物动词）',
        englishDef: 'to be widespread in a particular area or to prove more powerful',
        pattern: 'vi. + in/over sth.',
        collocations: ['prevail over short-term interests', 'prevailing attitudes'],
        example: 'Evidence-based reasoning must prevail over unverified rumours during emergencies.',
      },
    ],
  },
  {
    word: 'notwithstanding',
    chapter: 4,
    orderInChapter: 20,
    isHighFreq: false,
    topics: ['government', 'general'],
    uk: '/ˌnɒtwɪðˈstændɪŋ/',
    us: '/ˌnɑːtwɪθˈstændɪŋ/',
    posMeanings: [
      {
        pos: 'prep.',
        meaning: '尽管，虽然（正式书面语，相当于 despite）',
        englishDef: 'in spite of; without being prevented by',
        pattern: 'prep. + noun/gerund',
        collocations: ['notwithstanding these challenges', 'notwithstanding initial opposition'],
        example: 'Notwithstanding budgetary constraints, the municipality preserved free library access.',
      },
      {
        pos: 'adv.',
        meaning: '尽管如此，仍然',
        englishDef: 'nevertheless; in spite of that',
        pattern: 'adv. (clause-initial or final)',
        collocations: ['opposition notwithstanding'],
        example: 'The timeline was ambitious; the engineers delivered the bridge on schedule notwithstanding.',
      },
    ],
  },

  // ==================== Chapter 5: Health, Medicine & Wellbeing (20 words) ====================
  {
    word: 'sedentary',
    chapter: 5,
    orderInChapter: 1,
    isHighFreq: true,
    topics: ['health', 'society'],
    uk: '/ˈsedntri/',
    us: '/ˈsednteri/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '久坐的，缺乏体力活动的',
        englishDef: 'tending to spend much time seated and physically inactive',
        pattern: 'adj. + lifestyle/occupation',
        collocations: ['sedentary lifestyle', 'sedentary office work'],
        example: 'A sedentary lifestyle markedly elevates the risk of cardiovascular disease.',
      },
    ],
  },
  {
    word: 'chronic',
    chapter: 5,
    orderInChapter: 2,
    isHighFreq: true,
    topics: ['health'],
    uk: '/ˈkrɒnɪk/',
    us: '/ˈkrɑːnɪk/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '慢性的，长期持续的，积重难返的',
        englishDef: 'persisting for a long time or constantly recurring',
        pattern: 'adj. + illness/fatigue/shortage',
        collocations: ['chronic illness', 'chronic stress', 'chronic sleep deprivation'],
        example: 'Ageing societies face rising healthcare costs driven by chronic conditions.',
      },
    ],
  },
  {
    word: 'diagnose',
    chapter: 5,
    orderInChapter: 3,
    isHighFreq: true,
    topics: ['health'],
    uk: '/ˌdaɪəɡˈnəʊz/',
    us: '/ˌdaɪəɡˈnoʊz/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '诊断（疾病或问题根源）',
        englishDef: 'to identify the nature of an illness or problem by examining symptoms',
        pattern: 'vt. + sb. with sth. / diagnose sth.',
        collocations: ['diagnose early', 'be diagnosed with diabetes', 'accurate diagnosis'],
        example: 'Routine screening enables doctors to diagnose hypertension before complications arise.',
      },
    ],
  },
  {
    word: 'epidemic',
    chapter: 5,
    orderInChapter: 4,
    isHighFreq: true,
    topics: ['health', 'society'],
    uk: '/ˌepɪˈdemɪk/',
    us: '/ˌepɪˈdemɪk/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '流行病；迅速蔓延的不良现象',
        englishDef: 'a widespread occurrence of an infectious disease or social problem',
        pattern: 'n. [C] an epidemic of sth.',
        collocations: ['global epidemic', 'obesity epidemic', 'contain an epidemic'],
        example: 'Public health officials warned of a growing epidemic of adolescent sleep loss.',
      },
      {
        pos: 'adj.',
        meaning: '流行性的，大范围蔓延的',
        englishDef: 'spreading rapidly among many people in a community',
        pattern: 'adj. + proportions/disease',
        collocations: ['reach epidemic proportions'],
        example: 'Short-sightedness has reached near-epidemic levels among screen-heavy teenagers.',
      },
    ],
  },
  {
    word: 'immunize',
    chapter: 5,
    orderInChapter: 5,
    isHighFreq: false,
    topics: ['health'],
    uk: '/ˈɪmjunaɪz/',
    us: '/ˈɪmjunaɪz/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '使免疫，给……接种疫苗',
        englishDef: 'to make a person or animal immune to infection, typically by vaccination',
        pattern: 'vt. + sb. against sth.',
        collocations: ['immunize children against measles', 'mass immunization'],
        example: 'Community clinics launched mobile units to immunize vulnerable elders against flu.',
      },
    ],
  },
  {
    word: 'longevity',
    chapter: 5,
    orderInChapter: 6,
    isHighFreq: true,
    topics: ['health', 'society'],
    uk: '/lɒnˈdʒevəti/',
    us: '/lɔːnˈdʒevəti/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '长寿，寿命；持久性',
        englishDef: 'long life or long existence and service',
        pattern: 'n. [U] promote/increase longevity',
        collocations: ['human longevity', 'promote longevity', 'longevity research'],
        example: 'Balanced nutrition and strong social ties are closely associated with longevity.',
      },
    ],
  },
  {
    word: 'malnutrition',
    chapter: 5,
    orderInChapter: 7,
    isHighFreq: true,
    topics: ['health', 'society'],
    uk: '/ˌmælnjuːˈtrɪʃn/',
    us: '/ˌmælnuːˈtrɪʃn/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '营养不良',
        englishDef: 'lack of proper nutrition caused by insufficient or unbalanced food intake',
        pattern: 'n. [U] combat/suffer from malnutrition',
        collocations: ['childhood malnutrition', 'combat malnutrition', 'severe malnutrition'],
        example: 'School meal programmes remain one of the most effective ways to reduce malnutrition.',
      },
    ],
  },
  {
    word: 'prescribe',
    chapter: 5,
    orderInChapter: 8,
    isHighFreq: true,
    topics: ['health'],
    uk: '/prɪˈskraɪb/',
    us: '/prɪˈskraɪb/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '开（药/处方）；规定，指示',
        englishDef: 'to advise and authorize the use of a medicine or treatment',
        pattern: 'vt. + medication/exercise (for sb.)',
        collocations: ['prescribe antibiotics', 'prescription drugs', 'over-prescribe'],
        example: 'Doctors are cautioned not to prescribe antibiotics for mild viral infections.',
      },
    ],
  },
  {
    word: 'rehabilitate',
    chapter: 5,
    orderInChapter: 9,
    isHighFreq: false,
    topics: ['health', 'society'],
    uk: '/ˌriːəˈbɪlɪteɪt/',
    us: '/ˌriːəˈbɪlɪteɪt/',
    posMeanings: [
      {
        pos: 'vt.',
        meaning: '使康复；使（失足者）重返社会',
        englishDef: 'to restore someone to health or normal life through therapy or training',
        pattern: 'vt. + patients/offenders',
        collocations: ['rehabilitate stroke patients', 'physical rehabilitation'],
        example: 'Specialized physiotherapists help rehabilitate athletes after knee surgery.',
      },
    ],
  },
  {
    word: 'susceptible',
    chapter: 5,
    orderInChapter: 10,
    isHighFreq: true,
    topics: ['health', 'environment'],
    uk: '/səˈseptəbl/',
    us: '/səˈseptəbl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '易受感染的，易受影响的',
        englishDef: 'likely or liable to be influenced or harmed by a particular thing',
        pattern: 'adj. + to sth.',
        collocations: ['susceptible to infection', 'highly susceptible to stress'],
        example: 'Sleep-deprived individuals are far more susceptible to seasonal respiratory viruses.',
      },
    ],
  },
  {
    word: 'symptom',
    chapter: 5,
    orderInChapter: 11,
    isHighFreq: true,
    topics: ['health'],
    uk: '/ˈsɪmptəm/',
    us: '/ˈsɪmptəm/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '症状；征兆，表象',
        englishDef: 'a physical or mental feature indicating a condition of disease or underlying issue',
        pattern: 'n. [C] symptoms of sth.',
        collocations: ['relieve symptoms', 'early symptoms', 'symptom of a wider problem'],
        example: 'Persistent headaches can be an early symptom of chronic dehydration.',
      },
    ],
  },
  {
    word: 'therapeutic',
    chapter: 5,
    orderInChapter: 12,
    isHighFreq: false,
    topics: ['health'],
    uk: '/ˌθerəˈpjuːtɪk/',
    us: '/ˌθerəˈpjuːtɪk/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '治疗的，有疗效的，舒缓身心的',
        englishDef: 'relating to the healing of disease or having a calming, restorative effect',
        pattern: 'adj. + benefits/effect/value',
        collocations: ['therapeutic benefits', 'therapeutic gardening', 'therapeutic intervention'],
        example: 'Spending quiet time in woodland parks offers measurable therapeutic benefits.',
      },
    ],
  },
  {
    word: 'contagious',
    chapter: 5,
    orderInChapter: 13,
    isHighFreq: true,
    topics: ['health'],
    uk: '/kənˈteɪdʒəs/',
    us: '/kənˈteɪdʒəs/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '传染性的，易传播的',
        englishDef: 'spread from one person or organism to another by direct or indirect contact',
        pattern: 'adj. + disease/virus',
        collocations: ['highly contagious', 'contagious illness', 'contagious enthusiasm'],
        example: 'Improved classroom ventilation significantly slows the spread of contagious illnesses.',
      },
    ],
  },
  {
    word: 'detrimental',
    chapter: 5,
    orderInChapter: 14,
    isHighFreq: true,
    topics: ['health', 'environment'],
    uk: '/ˌdetrɪˈmentl/',
    us: '/ˌdetrɪˈmentl/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '有害的，不利的（高频写作替换 harmful）',
        englishDef: 'tending to cause harm or damage',
        pattern: 'adj. + to sth.',
        collocations: ['detrimental to mental health', 'detrimental effect', 'profoundly detrimental'],
        example: 'Excessive ultra-processed food consumption is detrimental to metabolic health.',
      },
    ],
  },
  {
    word: 'fatigue',
    chapter: 5,
    orderInChapter: 15,
    isHighFreq: true,
    topics: ['health'],
    uk: '/fəˈtiːɡ/',
    us: '/fəˈtiːɡ/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '疲劳，疲惫，倦怠',
        englishDef: 'extreme tiredness resulting from mental or physical exertion or illness',
        pattern: 'n. [U] mental/chronic/compassion fatigue',
        collocations: ['chronic fatigue', 'eye fatigue', 'combat driver fatigue'],
        example: 'Long shifts without rest breaks cause severe cognitive fatigue among medical staff.',
      },
      {
        pos: 'vt.',
        meaning: '使极度疲劳',
        englishDef: 'to cause someone to feel exhausted',
        pattern: 'vt. + sb.',
        collocations: ['fatigued by constant travel'],
        example: 'Continuous screen notifications quickly fatigue the human attention span.',
      },
    ],
  },
  {
    word: 'hygiene',
    chapter: 5,
    orderInChapter: 16,
    isHighFreq: true,
    topics: ['health'],
    uk: '/ˈhaɪdʒiːn/',
    us: '/ˈhaɪdʒiːn/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '卫生，保健习惯',
        englishDef: 'conditions or practices conducive to maintaining health and preventing disease',
        pattern: 'n. [U] personal/food/sleep hygiene',
        collocations: ['personal hygiene', 'sleep hygiene', 'hygiene standards'],
        example: 'Practising good sleep hygiene includes avoiding bright screens before bedtime.',
      },
    ],
  },
  {
    word: 'metabolism',
    chapter: 5,
    orderInChapter: 17,
    isHighFreq: false,
    topics: ['health'],
    uk: '/məˈtæbəlɪzəm/',
    us: '/məˈtæbəlɪzəm/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '新陈代谢',
        englishDef: 'the chemical processes inside living cells that convert food into energy',
        pattern: 'n. [U/C] boost/slow metabolism',
        collocations: ['metabolic rate', 'boost metabolism', 'healthy metabolism'],
        example: 'Regular strength training helps maintain a healthy resting metabolism with age.',
      },
    ],
  },
  {
    word: 'obesity',
    chapter: 5,
    orderInChapter: 18,
    isHighFreq: true,
    topics: ['health', 'society'],
    uk: '/əʊˈbiːsəti/',
    us: '/oʊˈbiːsəti/',
    posMeanings: [
      {
        pos: 'n.',
        meaning: '肥胖症',
        englishDef: 'the medical condition of being grossly overweight to an unhealthy degree',
        pattern: 'n. [U] tackle/childhood obesity',
        collocations: ['childhood obesity', 'tackle obesity', 'rising obesity rates'],
        example: 'Clear front-of-pack sugar labels are part of national campaigns to curb obesity.',
      },
    ],
  },
  {
    word: 'preventive',
    chapter: 5,
    orderInChapter: 19,
    isHighFreq: true,
    topics: ['health', 'government'],
    uk: '/prɪˈventɪv/',
    us: '/prɪˈventɪv/',
    posMeanings: [
      {
        pos: 'adj.',
        meaning: '预防性的，防患未然的',
        englishDef: 'designed to keep something undesirable such as illness from occurring',
        pattern: 'adj. + healthcare/measures/medicine',
        collocations: ['preventive healthcare', 'preventive measures', 'preventive screening'],
        example: 'Investing in preventive healthcare saves far more money than emergency treatment.',
      },
    ],
  },
  {
    word: 'abstain',
    chapter: 5,
    orderInChapter: 20,
    isHighFreq: false,
    topics: ['health', 'society'],
    uk: '/əbˈsteɪn/',
    us: '/əbˈsteɪn/',
    posMeanings: [
      {
        pos: 'vi.',
        meaning: '戒除，克制；弃权（不及物动词，须接 from）',
        englishDef: 'to restrain oneself from doing or enjoying something voluntarily',
        pattern: 'vi. + from sth./doing sth.',
        collocations: ['abstain from smoking', 'abstain from alcohol', 'abstain from voting'],
        example: 'Patients recovering from liver inflammation are advised to abstain from alcohol completely.',
      },
    ],
  },
];

const BUILTIN_WORD_ENRICHMENTS: Record<string, BuiltinWordEnrichment> = {
  // ==================== Chapter 1 (20 words) ====================
  alleviate: {
    letterStructure: 'al · le · vi · ate (al- 加强 + levis 轻 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'alleviate poverty', meaning: '缓解贫困' },
      { phrase: 'alleviate urban heat', meaning: '缓解城市热岛效应' },
      { phrase: 'alleviate traffic congestion', meaning: '缓解交通拥堵' },
    ],
    examples: [
      {
        sentence: 'Expanding urban green corridors can significantly alleviate air pollution.',
        translation: '扩建城市生态绿廊能够显著缓解空气污染。',
        note: '及物动词 vt.，直接接抽象问题作宾语',
      },
      {
        sentence: 'Targeted childcare subsidies help alleviate financial strain on young families.',
        translation: '精准托育补贴有助于减轻年轻家庭的经济压力。',
      },
    ],
    derivatives: [
      { word: 'alleviation', pos: 'n.', meaning: '缓解，减轻（如 poverty alleviation）' },
      { word: 'alleviative', pos: 'adj.', meaning: '起缓解作用的' },
    ],
    aiExplanation: '词根 levis=轻（同 lever 杠杆），表示把沉重压力变轻；雅思写作 Task 2 替换 reduce/ease 的绝对高频加分 vt.。',
  },
  mitigate: {
    letterStructure: 'mit · i · gate (mitis 温和 + -igate 使成为)',
    frequency: 'high',
    collocations: [
      { phrase: 'mitigate climate change', meaning: '减缓气候变化' },
      { phrase: 'mitigate environmental risks', meaning: '降低环境风险' },
      { phrase: 'mitigate the adverse effects', meaning: '缓和不利影响' },
    ],
    examples: [
      {
        sentence: 'Coastal wetlands help mitigate the destructive impact of storm surges.',
        translation: '滨海湿地有助于缓和风暴潮带来的破坏性冲击。',
        note: '常与 impact / risk / damage 搭配',
      },
      {
        sentence: 'Early warning sirens can mitigate casualties during flash floods.',
        translation: '早期预警警报能够在山洪暴发时减少人员伤亡。',
      },
    ],
    derivatives: [
      { word: 'mitigation', pos: 'n.', meaning: '缓和措施，减灾（climate mitigation）' },
      { word: 'mitigating', pos: 'adj.', meaning: '起减轻作用的（mitigating factors）' },
    ],
    aiExplanation: '词根 mit- 联想 mild（温和的），多用于缓和气候灾害、政策风险等宏观负面后果，与 alleviate 交替使用避免重复。',
  },
  exacerbate: {
    letterStructure: 'ex · ac · er · bate (ex- 彻底 + acerbus 苦涩/尖刻 + -ate)',
    frequency: 'high',
    collocations: [
      { phrase: 'exacerbate water shortages', meaning: '加剧水资源短缺' },
      { phrase: 'exacerbate inequality', meaning: '加剧不平等' },
      { phrase: 'exacerbate global warming', meaning: '加剧全球变暖' },
    ],
    examples: [
      {
        sentence: 'Prolonged droughts have exacerbated freshwater shortages across southern regions.',
        translation: '持续干旱加剧了南部地区的淡水短缺。',
        note: 'vt. 强调“原有问题雪上加霜”',
      },
      {
        sentence: 'Unchecked housing speculation can exacerbate generational wealth gaps.',
        translation: '不受制约的房产投机会进一步拉大代际财富差距。',
      },
    ],
    derivatives: [
      { word: 'exacerbation', pos: 'n.', meaning: '恶化，加剧' },
    ],
    aiExplanation: '严格及物动词 vt.（A exacerbates B），替换 make worse 的 7.5+ 核心动词；若表达事物自身恶化请用 vi. deteriorate。',
  },
  deplete: {
    letterStructure: 'de · plete (de- 去除 + plete 填满，反义 complete)',
    frequency: 'high',
    collocations: [
      { phrase: 'deplete fossil fuels', meaning: '耗尽化石燃料' },
      { phrase: 'deplete the ozone layer', meaning: '破坏臭氧层' },
      { phrase: 'deplete groundwater reserves', meaning: '耗尽地下水储备' },
    ],
    examples: [
      {
        sentence: 'Overfishing continues to deplete marine fish stocks faster than they can recover.',
        translation: '过度捕捞正以超出恢复能力的速度持续耗尽海洋鱼类资源。',
      },
      {
        sentence: 'Intensive monoculture farming gradually depletes essential soil nutrients.',
        translation: '高强度单一作物种植会逐步耗竭土壤关键养分。',
      },
    ],
    derivatives: [
      { word: 'depletion', pos: 'n.', meaning: '枯竭，消耗（resource depletion）' },
      { word: 'depleted', pos: 'adj.', meaning: '枯竭的，耗尽的' },
    ],
    aiExplanation: '对比 complete（填满→完成）与 deplete（抽空→耗尽），听力 Section 4 生态讲座常考名词 resource depletion 拼写。',
  },
  emission: {
    letterStructure: 'e · mis · sion (e- 向外 + miss 送出 + -ion 名词)',
    frequency: 'high',
    collocations: [
      { phrase: 'curb carbon emissions', meaning: '控制碳排放' },
      { phrase: 'zero-emission vehicles', meaning: '零排放车辆' },
      { phrase: 'industrial emissions', meaning: '工业废气排放' },
    ],
    examples: [
      {
        sentence: 'Strict fuel standards are required to cut carbon emissions from freight transport.',
        translation: '必须实施严格的燃油标准以削减货运交通的碳排放。',
      },
      {
        sentence: 'Methane emissions from landfills contribute disproportionately to near-term warming.',
        translation: '垃圾填埋场的甲烷排放对短期气候变暖造成了不成比例的影响。',
      },
    ],
    derivatives: [
      { word: 'emit', pos: 'vt.', meaning: '排放，发出（气体/光/热）' },
      { word: 'emitter', pos: 'n.', meaning: '排放源，排放国' },
    ],
    aiExplanation: '注意拼写单 m 双 s（emission），在雅思阅读与写作指温室气体排放时通常用复数 emissions。',
  },
  biodiversity: {
    letterStructure: 'bi · o · di · ver · si · ty (bio- 生命 + diverse 多样 + -ity)',
    frequency: 'high',
    collocations: [
      { phrase: 'biodiversity loss', meaning: '生物多样性丧失' },
      { phrase: 'preserve biodiversity', meaning: '保护生物多样性' },
      { phrase: 'marine biodiversity', meaning: '海洋生物多样性' },
    ],
    examples: [
      {
        sentence: 'Protecting old-growth forests is essential for maintaining regional biodiversity.',
        translation: '保护原始森林对维持区域生物多样性至关重要。',
      },
      {
        sentence: 'Urban pollinator gardens can measurably enhance local insect biodiversity.',
        translation: '城市传粉花园能够显著提升本地昆虫的生物多样性。',
      },
    ],
    derivatives: [
      { word: 'biodiverse', pos: 'adj.', meaning: '生物多样性丰富的' },
      { word: 'diversity', pos: 'n.', meaning: '多样性' },
    ],
    aiExplanation: '不可数名词，雅思环境生态类阅读与写作必考核心术语，常与 ecosystem / habitat 同场出现。',
  },
  sustainable: {
    letterStructure: 'sus · tain · a · ble (sus- 在下 + tain 支撑 + -able 可……的)',
    frequency: 'high',
    collocations: [
      { phrase: 'sustainable development', meaning: '可持续发展' },
      { phrase: 'sustainable practices', meaning: '可持续做法' },
      { phrase: 'environmentally sustainable', meaning: '环境可持续的' },
    ],
    examples: [
      {
        sentence: 'Cities must invest in sustainable public transit to reduce car dependency.',
        translation: '城市必须投资可持续的公共交通，以降低对私家车的依赖。',
      },
      {
        sentence: 'Without sustainable water management, arid basins face recurring shortages.',
        translation: '若缺乏可持续的水资源管理，干旱流域将面临反复缺水。',
      },
    ],
    derivatives: [
      { word: 'sustainability', pos: 'n.', meaning: '可持续性' },
      { word: 'sustain', pos: 'vt.', meaning: '维持，支撑' },
      { word: 'unsustainable', pos: 'adj.', meaning: '不可持续的' },
    ],
    aiExplanation: '词根 tain=握持/支撑，指既满足当下需求又不透支未来的模式；写作中搭配 development / growth / agriculture 极自然。',
  },
  contaminate: {
    letterStructure: 'con · tam · i · nate (con- 共同 + tam 接触 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'contaminate drinking water', meaning: '污染饮用水' },
      { phrase: 'contaminated soil', meaning: '受污染的土壤' },
      { phrase: 'chemical contamination', meaning: '化学污染' },
    ],
    examples: [
      {
        sentence: 'Untreated agricultural runoff can contaminate local rivers with nitrates.',
        translation: '未经处理的农业径流会使硝酸盐污染当地河道。',
      },
      {
        sentence: 'Leaking storage tanks contaminated groundwater beneath the former industrial site.',
        translation: '渗漏的储罐污染了原工业园区下方的地下水。',
      },
    ],
    derivatives: [
      { word: 'contamination', pos: 'n.', meaning: '污染，沾染' },
      { word: 'contaminant', pos: 'n.', meaning: '污染物，杂质' },
    ],
    aiExplanation: '比 pollute 更强调有毒/有害物质混入洁净水体、食物或土壤中，常与介词 with 搭配（contaminate A with B）。',
  },
  erode: {
    letterStructure: 'e · rode (e- 向外 + rodere 啃咬 → 慢慢磨掉)',
    frequency: 'medium',
    collocations: [
      { phrase: 'erode fertile topsoil', meaning: '侵蚀肥沃表土' },
      { phrase: 'erode public confidence', meaning: '削弱公众信任' },
      { phrase: 'coastlines erode gradually', meaning: '海岸线逐渐侵蚀' },
    ],
    examples: [
      {
        sentence: 'Heavy rainfall rapidly erodes exposed hillsides after logging.',
        translation: '砍伐林木后，强降雨会迅速侵蚀裸露的山坡。',
        note: '兼具 vt. 与 vi. 用法',
      },
      {
        sentence: 'Without protective mangroves, sandy shorelines erode dramatically each decade.',
        translation: '若没有红树林防护，沙质海岸线每十年都会剧烈退蚀。',
      },
    ],
    derivatives: [
      { word: 'erosion', pos: 'n.', meaning: '侵蚀，水土流失（soil erosion）' },
      { word: 'erosive', pos: 'adj.', meaning: '侵蚀性的' },
    ],
    aiExplanation: '既可具体指风雨侵蚀土壤海岸（soil erosion），也可抽象用于写作“削弱公众信任”（erode public trust）。',
  },
  deteriorate: {
    letterStructure: 'de · te · ri · o · rate (deterior 更差的 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'air quality deteriorates', meaning: '空气质量恶化' },
      { phrase: 'deteriorate rapidly', meaning: '急剧恶化' },
      { phrase: 'deteriorate into crisis', meaning: '演变成危机' },
    ],
    examples: [
      {
        sentence: 'Urban air quality tends to deteriorate sharply during winter temperature inversions.',
        translation: '冬季逆温天气下，城市空气质量往往急剧恶化。',
        note: '高危考点：不及物动词 vi.，不可直接接宾语',
      },
      {
        sentence: 'Without regular maintenance, historic stone bridges deteriorate within decades.',
        translation: '若缺乏定期养护，古石桥在数十年内便会风化损毁。',
      },
    ],
    derivatives: [
      { word: 'deterioration', pos: 'n.', meaning: '恶化，退化' },
    ],
    aiExplanation: '【高频语法易错点】deteriorate 是 vi.，切勿写 "cars deteriorate the air"，正确写法是 "air quality deteriorates"。',
  },
  conserve: {
    letterStructure: 'con · serve (con- 共同 + serv 保持/守卫)',
    frequency: 'high',
    collocations: [
      { phrase: 'conserve water', meaning: '节约用水' },
      { phrase: 'conserve energy', meaning: '节约能源' },
      { phrase: 'conserve natural habitats', meaning: '保护自然栖息地' },
    ],
    examples: [
      {
        sentence: 'Smart irrigation sensors help farmers conserve up to thirty percent of their water.',
        translation: '智能灌溉传感器帮助农户节约高达三成的农业用水。',
      },
      {
        sentence: 'Insulating older homes is an economical way to conserve winter heating energy.',
        translation: '为老旧住宅加装保温层是节约冬季采暖能耗的经济之举。',
      },
    ],
    derivatives: [
      { word: 'conservation', pos: 'n.', meaning: '生态保护，资源节约' },
      { word: 'conservationist', pos: 'n.', meaning: '自然资源保护主义者' },
    ],
    aiExplanation: '区分 conserve（强调“节俭使用、避免浪费”自然资源）与 preserve（强调“原封不动封存”古迹或物种）。',
  },
  deforestation: {
    letterStructure: 'de · for · es · ta · tion (de- 去除 + forest 森林 + -ation)',
    frequency: 'medium',
    collocations: [
      { phrase: 'tropical deforestation', meaning: '热带雨林砍伐' },
      { phrase: 'halt deforestation', meaning: '遏制毁林' },
      { phrase: 'deforestation rates', meaning: '森林砍伐率' },
    ],
    examples: [
      {
        sentence: 'Rampant deforestation not only destroys habitats but also accelerates carbon release.',
        translation: '猖獗的毁林行为不仅摧毁栖息地，还加速碳排放释放。',
      },
    ],
    derivatives: [
      { word: 'deforest', pos: 'vt.', meaning: '砍伐森林' },
      { word: 'reforestation', pos: 'n.', meaning: '重新造林，退耕还林' },
    ],
    aiExplanation: '记住前缀对比：deforestation（毁林）vs. reforestation（重造林）vs. afforestation（荒地植树造林）。',
  },
  renewable: {
    letterStructure: 're · new · a · ble (re- 再次 + new 新 + -able 可……的)',
    frequency: 'high',
    collocations: [
      { phrase: 'renewable energy sources', meaning: '可再生能源' },
      { phrase: 'renewable power grid', meaning: '可再生能源电网' },
      { phrase: 'shift to renewables', meaning: '转向可再生能源' },
    ],
    examples: [
      {
        sentence: 'Transitioning to renewable electricity has lowered long-term generation costs.',
        translation: '向可再生电力转型降低了长期发电成本。',
      },
      {
        sentence: 'Solar and wind renewables now supply nearly half of the country’s power.',
        translation: '太阳能和风能等可再生能源如今供应了该国近一半的电力。',
      },
    ],
    derivatives: [
      { word: 'renew', pos: 'vt.', meaning: '更新，续期' },
      { word: 'non-renewable', pos: 'adj.', meaning: '不可再生的（如化石燃料）' },
    ],
    aiExplanation: '作形容词修饰 energy/resources，复数名词 renewables 在雅思能源类阅读中直接指代“风光水等可再生能源”。',
  },
  habitat: {
    letterStructure: 'hab · i · tat (habit 居住 + -at 场所)',
    frequency: 'medium',
    collocations: [
      { phrase: 'natural habitat', meaning: '自然栖息地' },
      { phrase: 'habitat destruction', meaning: '栖息地破坏' },
      { phrase: 'habitat fragmentation', meaning: '栖息地碎片化' },
    ],
    examples: [
      {
        sentence: 'Highway expansion often leads to severe habitat fragmentation for migratory species.',
        translation: '高速公路扩建往往导致迁徙物种面临严重的栖息地碎片化。',
      },
    ],
    derivatives: [
      { word: 'inhabit', pos: 'vt.', meaning: '栖居于，居住在' },
      { word: 'inhabitant', pos: 'n.', meaning: '居民，栖息动物' },
    ],
    aiExplanation: '来自拉丁语“它居住于此”，与 inhabit（居住）同源；雅思听力生态题常考 natural habitat 拼写。',
  },
  resilient: {
    letterStructure: 're · sil · i · ent (re- 弹回 + silire 跳跃 + -ent)',
    frequency: 'medium',
    collocations: [
      { phrase: 'climate-resilient infrastructure', meaning: '气候韧性基础设施' },
      { phrase: 'resilient ecosystems', meaning: '具恢复力的生态系统' },
      { phrase: 'resilient to drought', meaning: '耐旱的，抗旱能力强的' },
    ],
    examples: [
      {
        sentence: 'Planners are designing flood-resilient neighborhoods along vulnerable riverbanks.',
        translation: '规划师正沿脆弱河岸设计具备抗洪韧性的社区。',
      },
      {
        sentence: 'Diverse crop varieties make smallholder farms far more resilient to erratic weather.',
        translation: '多样化作物品种让小农户在面对极端天气时更具抗风险韧性。',
      },
    ],
    derivatives: [
      { word: 'resilience', pos: 'n.', meaning: '韧性，恢复力，抗逆力' },
      { word: 'resiliently', pos: 'adv.', meaning: '有韧性地' },
    ],
    aiExplanation: '受重击后能迅速“弹回来”，常接介词 to（resilient to shocks），环境规划与心理健康话题通用的高分形容词。',
  },
  scarce: {
    letterStructure: 'scarce (古法语 escars 稀少的，单音节词)',
    frequency: 'low',
    collocations: [
      { phrase: 'scarce resources', meaning: '稀缺资源' },
      { phrase: 'increasingly scarce', meaning: '愈发稀缺' },
      { phrase: 'water scarcity', meaning: '水资源匮乏' },
    ],
    examples: [
      {
        sentence: 'Clean freshwater is becoming increasingly scarce in rapidly growing arid cities.',
        translation: '在快速扩张的干旱城市中，洁净淡水正变得日益稀缺。',
      },
    ],
    derivatives: [
      { word: 'scarcity', pos: 'n.', meaning: '稀缺，短缺（resource scarcity）' },
      { word: 'scarcely', pos: 'adv.', meaning: '几乎不，简直没有' },
    ],
    aiExplanation: '注意区分 scarce（供应不足、难以获得）与 rare（罕见珍稀）；其名词 scarcity 在经济和环境议论文中极实用。',
  },
  precipitate: {
    letterStructure: 'pre · cip · i · tate (pre- 向前 + capit 头 + -ate → 一头栽下去)',
    frequency: 'low',
    collocations: [
      { phrase: 'precipitate an ecological crisis', meaning: '骤然引发一场生态危机' },
      { phrase: 'precipitate a decline', meaning: '加速引发衰退' },
    ],
    examples: [
      {
        sentence: 'Rising ocean temperatures can precipitate widespread coral bleaching events.',
        translation: '海水温度升高会骤然引发大范围珊瑚白化事件。',
      },
    ],
    derivatives: [
      { word: 'precipitation', pos: 'n.', meaning: '降水量，降雨（地理/气候阅读高频）' },
    ],
    aiExplanation: '高阶 8 分动词，表示“使坏事突然提前爆发”；其名词 precipitation 在气候地理类阅读中常意为“降水”。',
  },
  curb: {
    letterStructure: 'curb (单音节，源自勒住马缰 courber)',
    frequency: 'high',
    collocations: [
      { phrase: 'curb carbon emissions', meaning: '抑制碳排放' },
      { phrase: 'curb plastic waste', meaning: '遏制塑料垃圾' },
      { phrase: 'impose curbs on pollution', meaning: '对污染施加限制' },
    ],
    examples: [
      {
        sentence: 'Congestion charges were introduced to curb peak-hour vehicle emissions.',
        translation: '征收拥堵费旨在抑制高峰时段的机动车排放。',
      },
      {
        sentence: 'Environmentalists demanded tighter curbs on industrial discharge.',
        translation: '环保人士要求对工业排污施加更严格的限制。',
      },
    ],
    derivatives: [
      { word: 'uncurbed', pos: 'adj.', meaning: '不受制约的，放任的' },
    ],
    aiExplanation: '四字母短小精悍的 7.5+ 写作动词，比 control/limit 更地道书面，尤其擅长搭配 emissions / spending / sprawl。',
  },
  pervasive: {
    letterStructure: 'per · va · sive (per- 贯穿 + vad 走 + -ive 形容词)',
    frequency: 'low',
    collocations: [
      { phrase: 'pervasive plastic pollution', meaning: '无处不在的塑料污染' },
      { phrase: 'pervasive influence', meaning: '潜移默化的广泛影响' },
    ],
    examples: [
      {
        sentence: 'Microplastics have become a pervasive threat throughout oceanic food chains.',
        translation: '微塑料已成为渗透整个海洋食物链的普遍威胁。',
      },
    ],
    derivatives: [
      { word: 'pervade', pos: 'vt.', meaning: '弥漫，遍及，渗透' },
      { word: 'pervasiveness', pos: 'n.', meaning: '普遍性，渗透性' },
    ],
    aiExplanation: '与 ubiquitous 近义，但 pervasive 更强调“弥漫渗透且往往带有隐忧或深远影响”（如污染、商业广告）。',
  },
  thrive: {
    letterStructure: 'thrive (古诺斯语 thrifask 抓住机会成长，单音节)',
    frequency: 'medium',
    collocations: [
      { phrase: 'thrive in harsh climates', meaning: '在严酷气候中茁壮生长' },
      { phrase: 'ecosystems thrive', meaning: '生态系统繁荣兴盛' },
      { phrase: 'thrive on innovation', meaning: '依靠创新蓬勃发展' },
    ],
    examples: [
      {
        sentence: 'Native wildflowers began to thrive again once pesticide spraying stopped.',
        translation: '停止喷洒农药后，本土野花再度茁壮生长。',
      },
    ],
    derivatives: [
      { word: 'thriving', pos: 'adj.', meaning: '蓬勃发展的，欣欣向荣的' },
    ],
    aiExplanation: '不及物动词 vi.，常接 in / on；其形容词 thriving（a thriving local economy）非常适合雅思写作结尾升华句。',
  },

  // ==================== Chapter 2 (20 words) ====================
  ubiquitous: {
    letterStructure: 'u · biq · ui · tous (拉丁语 ubique 到处 + -ous 形容词)',
    frequency: 'high',
    collocations: [
      { phrase: 'ubiquitous smartphones', meaning: '随处可见的智能手机' },
      { phrase: 'become ubiquitous', meaning: '变得无处不在' },
      { phrase: 'ubiquitous connectivity', meaning: '泛在网络连接' },
    ],
    examples: [
      {
        sentence: 'Contactless payment terminals have become ubiquitous in modern retail stores.',
        translation: '非接触式支付终端在现代零售门店中已无处不在。',
      },
      {
        sentence: 'Short-form video apps are now virtually ubiquitous among school-aged youths.',
        translation: '短视频应用如今在学龄青少年群体中几乎随处可见。',
      },
    ],
    derivatives: [
      { word: 'ubiquity', pos: 'n.', meaning: '无处不在，普遍存在' },
      { word: 'ubiquitously', pos: 'adv.', meaning: '无处不在地' },
    ],
    aiExplanation: '科技与媒体话题开头背景句的 7.5+ 王牌词，直接升级 everywhere / very common；避免用 very 修饰（可用 virtually）。',
  },
  automate: {
    letterStructure: 'au · to · mate (auto- 自我 + mat 运转 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'automate routine tasks', meaning: '使常规任务自动化' },
      { phrase: 'automated assembly lines', meaning: '自动化装配线' },
      { phrase: 'workplace automation', meaning: '职场自动化' },
    ],
    examples: [
      {
        sentence: 'Warehouses increasingly automate inventory sorting to cut delivery times.',
        translation: '仓储中心日益采用自动化分拣以缩短配送时间。',
      },
    ],
    derivatives: [
      { word: 'automation', pos: 'n.', meaning: '自动化（听力与阅读高频词）' },
      { word: 'automated', pos: 'adj.', meaning: '自动化的' },
    ],
    aiExplanation: 'vt. 宾语多为具体流程或重复性工作（tasks / workflows），而非人；AI 与就业议论文必用核心动词。',
  },
  algorithm: {
    letterStructure: 'al · go · rithm (源自花拉子米 Al-Khwarizmi 姓氏演变)',
    frequency: 'high',
    collocations: [
      { phrase: 'algorithmic bias', meaning: '算法偏见' },
      { phrase: 'recommendation algorithm', meaning: '推荐算法' },
      { phrase: 'train an algorithm', meaning: '训练算法模型' },
    ],
    examples: [
      {
        sentence: 'Social media algorithms often prioritize sensational content over balanced journalism.',
        translation: '社交媒体算法常常将耸人听闻的内容置于平衡客观的新闻报道之上。',
      },
    ],
    derivatives: [
      { word: 'algorithmic', pos: 'adj.', meaning: '算法的，由算法驱动的' },
    ],
    aiExplanation: '科技、媒体与伦理话题高频名词，注意拼写不要漏掉字母 h（-rithm），搭配 algorithmic bias 极具当代学术感。',
  },
  obsolete: {
    letterStructure: 'ob · so · lete (ob- 远离 + solere 习惯使用 → 不再使用)',
    frequency: 'high',
    collocations: [
      { phrase: 'render sth. obsolete', meaning: '使某事物彻底过时' },
      { phrase: 'obsolete hardware', meaning: '被淘汰的硬件' },
      { phrase: 'planned obsolescence', meaning: '计划性报废' },
    ],
    examples: [
      {
        sentence: 'Streaming platforms quickly rendered physical video rental shops obsolete.',
        translation: '流媒体平台迅速让实体音像租赁店彻底成为过去。',
        note: '黄金 8 分句型：render + 宾语 + obsolete',
      },
    ],
    derivatives: [
      { word: 'obsolescence', pos: 'n.', meaning: '过时，淘汰' },
    ],
    aiExplanation: '牢记 8 分地道结构 render traditional skills obsolete，注意拼写结尾是 -lete 而非 -selete。',
  },
  breakthrough: {
    letterStructure: 'break · through (break 突破 + through 穿过)',
    frequency: 'high',
    collocations: [
      { phrase: 'scientific breakthrough', meaning: '科学突破' },
      { phrase: 'make a breakthrough', meaning: '取得重大突破' },
      { phrase: 'technological breakthrough', meaning: '技术突破' },
    ],
    examples: [
      {
        sentence: 'Solid-state batteries could represent a major breakthrough in energy storage.',
        translation: '固态电池有望成为储能领域的重大突破。',
      },
    ],
    derivatives: [
      { word: 'break through', pos: 'phrase', meaning: '突破，冲破障碍' },
    ],
    aiExplanation: '可数名词，常与介词 in 搭配（a breakthrough in medical imaging），科技与科研资助类写作高频词。',
  },
  innovate: {
    letterStructure: 'in · no · vate (in- 进入 + nov 新 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'constantly innovate', meaning: '持续创新' },
      { phrase: 'innovate in green tech', meaning: '在绿色科技领域创新' },
      { phrase: 'foster innovation', meaning: '鼓励创新' },
    ],
    examples: [
      {
        sentence: 'Small startups often innovate faster than heavily layered corporations.',
        translation: '小型初创企业往往比层级繁复的大公司创新更快。',
      },
      {
        sentence: 'Engineers collaborated to innovate low-power microchips for rural sensors.',
        translation: '工程师通力合作，研发出适用于乡村传感器的低功耗芯片。',
      },
    ],
    derivatives: [
      { word: 'innovation', pos: 'n.', meaning: '创新，革新' },
      { word: 'innovative', pos: 'adj.', meaning: '富有创意的，创新的' },
      { word: 'innovator', pos: 'n.', meaning: '创新者' },
    ],
    aiExplanation: '词根 nov=新（同 novel 新颖的 / renovate 翻新），在雅思文章中多作 vi. 使用（innovate in + 领域）。',
  },
  integrate: {
    letterStructure: 'in · te · grate (integer 完整 + -ate → 融为一体)',
    frequency: 'high',
    collocations: [
      { phrase: 'integrate AI into healthcare', meaning: '将人工智能融入医疗' },
      { phrase: 'seamlessly integrate', meaning: '无缝整合' },
      { phrase: 'integrate with existing systems', meaning: '与既有系统集成' },
    ],
    examples: [
      {
        sentence: 'Schools are learning how to integrate digital simulations into science labs.',
        translation: '学校正探索如何将数字仿真实验融入理科实验室教学。',
      },
      {
        sentence: 'Open-source modules integrate smoothly with existing local databases.',
        translation: '开源模块能够与现有的本地数据库顺畅集成。',
      },
    ],
    derivatives: [
      { word: 'integration', pos: 'n.', meaning: '整合，融合（social integration）' },
      { word: 'integrated', pos: 'adj.', meaning: '综合的，一体化的' },
    ],
    aiExplanation: '记住介词搭配 integrate A into B（将 A 融入 B），既可用于科技系统集成，也可用于移民社会融合话题。',
  },
  surveillance: {
    letterStructure: 'sur · veil · lance (sur- 在上方 + veiller 看守 + -ance)',
    frequency: 'high',
    collocations: [
      { phrase: 'mass surveillance', meaning: '大规模监控' },
      { phrase: 'digital surveillance', meaning: '数字监控' },
      { phrase: 'under surveillance', meaning: '处于监视之下' },
    ],
    examples: [
      {
        sentence: 'Critics warn that pervasive facial surveillance threatens individual privacy.',
        translation: '批评者警告称，无处不在的人脸监控威胁个人隐私。',
      },
    ],
    derivatives: [
      { word: 'surveil', pos: 'vt.', meaning: '监视，监控' },
    ],
    aiExplanation: '不可数名词，注意拼写 -veill- 双 l；隐私与公共安全平衡类 Task 2 的核心必考词汇。',
  },
  encrypt: {
    letterStructure: 'en · crypt (en- 使进入 + crypt 隐藏/地窖)',
    frequency: 'medium',
    collocations: [
      { phrase: 'encrypt sensitive data', meaning: '加密敏感数据' },
      { phrase: 'end-to-end encryption', meaning: '端到端加密' },
    ],
    examples: [
      {
        sentence: 'Modern messaging applications encrypt user conversations by default.',
        translation: '现代即时通讯应用默认对用户的聊天记录进行加密。',
      },
    ],
    derivatives: [
      { word: 'encryption', pos: 'n.', meaning: '加密技术' },
      { word: 'decrypt', pos: 'vt.', meaning: '解密' },
    ],
    aiExplanation: '词根 crypt=隐藏（同 cryptic 晦涩神秘的），反义词 decrypt（解密），信息安全话题精准动词。',
  },
  vulnerable: {
    letterStructure: 'vul · ner · a · ble (vulnus 伤口 + -able 易受……的)',
    frequency: 'high',
    collocations: [
      { phrase: 'vulnerable to cyberattacks', meaning: '易受网络攻击' },
      { phrase: 'vulnerable populations', meaning: '弱势群体' },
      { phrase: 'security vulnerability', meaning: '安全漏洞' },
    ],
    examples: [
      {
        sentence: 'Outdated hospital networks remain highly vulnerable to ransomware attacks.',
        translation: '陈旧的医院网络依然极易遭受勒索软件攻击。',
        note: '固定搭配介词 to',
      },
    ],
    derivatives: [
      { word: 'vulnerability', pos: 'n.', meaning: '脆弱性，安全漏洞' },
      { word: 'invulnerable', pos: 'adj.', meaning: '无懈可击的，不易受伤的' },
    ],
    aiExplanation: '固定搭配 be vulnerable to sth.，跨界通杀网络安全（脆弱系统）、气候变化（沿海居民）与社会福利（弱势群体）。',
  },
  proliferate: {
    letterStructure: 'pro · lif · er · ate (proli 后代 + fer 产生 + -ate)',
    frequency: 'medium',
    collocations: [
      { phrase: 'misinformation proliferates', meaning: '虚假信息迅速扩散' },
      { phrase: 'devices proliferate rapidly', meaning: '设备迅速普及激增' },
      { phrase: 'the proliferation of', meaning: '……的激增与蔓延' },
    ],
    examples: [
      {
        sentence: 'Connected smart-home gadgets have proliferated across urban households.',
        translation: '联网智能家居设备已在城市家庭中迅速普及开来。',
        note: '严格不及物动词 vi.',
      },
    ],
    derivatives: [
      { word: 'proliferation', pos: 'n.', meaning: '激增，快速扩散' },
    ],
    aiExplanation: '严格 vi.！写 "AI apps have proliferated"，切忌加直接宾语；比 increase fast 更具学术精准度。',
  },
  streamline: {
    letterStructure: 'stream · line (stream 流线 + line 线条 → 减少阻力)',
    frequency: 'medium',
    collocations: [
      { phrase: 'streamline administrative tasks', meaning: '精简行政事务' },
      { phrase: 'streamline supply chains', meaning: '优化精简供应链' },
    ],
    examples: [
      {
        sentence: 'Digital customs portals have streamlined cross-border freight clearance.',
        translation: '数字化海关门户大幅精简了跨境货运清关流程。',
      },
    ],
    derivatives: [
      { word: 'streamlined', pos: 'adj.', meaning: '精简高效的，流线型的' },
    ],
    aiExplanation: '本义是设计流线型船体以减阻，引申为“砍掉冗余步骤让流程更高效”，企业管理与数字政务写作极地道。',
  },
  disrupt: {
    letterStructure: 'dis · rupt (dis- 分开 + rupt 断裂，同 interrupt)',
    frequency: 'high',
    collocations: [
      { phrase: 'disrupt traditional markets', meaning: '颠覆传统市场' },
      { phrase: 'disruptive technology', meaning: '颠覆性技术' },
      { phrase: 'disrupt daily routines', meaning: '打乱日常生活规律' },
    ],
    examples: [
      {
        sentence: 'Generative software tools are poised to disrupt traditional creative workflows.',
        translation: '生成式软件工具势必将颠覆传统的创意工作流程。',
      },
    ],
    derivatives: [
      { word: 'disruption', pos: 'n.', meaning: '中断，扰乱，行业颠覆' },
      { word: 'disruptive', pos: 'adj.', meaning: '颠覆性的，破坏性的' },
    ],
    aiExplanation: '词根 rupt=断裂（同 abrupt / bankrupt）；在科技商业语境常指“颠覆创新”，在交通/睡眠语境指“中断扰乱”。',
  },
  augment: {
    letterStructure: 'aug · ment (aug 增加，同 auction + -ment)',
    frequency: 'low',
    collocations: [
      { phrase: 'augment human intelligence', meaning: '增强人类智能' },
      { phrase: 'augmented reality', meaning: '增强现实（AR）' },
      { phrase: 'augment existing data', meaning: '扩充现有数据' },
    ],
    examples: [
      {
        sentence: 'Diagnostic AI should augment clinicians’ judgment rather than replace doctors.',
        translation: '辅助诊断人工智能应当增强临床医生的判断力，而非取代医生。',
      },
    ],
    derivatives: [
      { word: 'augmentation', pos: 'n.', meaning: '增强，扩充' },
    ],
    aiExplanation: '讨论 AI 与人类协同（augment rather than replace）时的 8 分核心动词，语气比 increase/improve 更有学术深度。',
  },
  feasible: {
    letterStructure: 'fea · si · ble (法语 faire 做 + -ible 可……的)',
    frequency: 'medium',
    collocations: [
      { phrase: 'economically feasible', meaning: '经济上可行的' },
      { phrase: 'technically feasible', meaning: '技术上可行的' },
      { phrase: 'a feasible alternative', meaning: '切实可行的替代方案' },
    ],
    examples: [
      {
        sentence: 'Large-scale desalination is becoming economically feasible in coastal deserts.',
        translation: '大规模海水淡化在沿海沙漠地区正变得具备经济可行性。',
      },
    ],
    derivatives: [
      { word: 'feasibility', pos: 'n.', meaning: '可行性（feasibility study）' },
      { word: 'infeasible', pos: 'adj.', meaning: '不可行的' },
    ],
    aiExplanation: '替换 possible 的高分形容词，尤其常与副词 economically / politically / technically 搭配评估政策方案。',
  },
  bandwidth: {
    letterStructure: 'band · width (band 频带 + width 宽度)',
    frequency: 'low',
    collocations: [
      { phrase: 'high-bandwidth networks', meaning: '高带宽网络' },
      { phrase: 'consume bandwidth', meaning: '消耗带宽' },
      { phrase: 'limited bandwidth', meaning: '有限的带宽' },
    ],
    examples: [
      {
        sentence: 'Rural clinics still struggle with insufficient bandwidth for live video consultations.',
        translation: '乡村诊所仍面临带宽不足的难题，难以支撑实时视频会诊。',
      },
    ],
    derivatives: [
      { word: 'broadband', pos: 'n.', meaning: '宽带网络' },
    ],
    aiExplanation: '既指通信网络的数据传输容量，在现代职场英语中也常比喻个人或团队的“精力余量”。',
  },
  calibrate: {
    letterStructure: 'cal · i · brate (calibre 口径/标准 + -ate 动词)',
    frequency: 'low',
    collocations: [
      { phrase: 'calibrate instruments', meaning: '校准仪器' },
      { phrase: 'carefully calibrated', meaning: '经过精密校准的' },
      { phrase: 'calibrate algorithms', meaning: '校准算法参数' },
    ],
    examples: [
      {
        sentence: 'Researchers must calibrate air-quality sensors weekly to avoid measurement drift.',
        translation: '研究人员必须每周校准空气质量传感器，以防止读数漂移。',
      },
    ],
    derivatives: [
      { word: 'calibration', pos: 'n.', meaning: '校准，刻度标定' },
    ],
    aiExplanation: '源自标定仪器刻度，在科研实验与公共政策语境中指“精细调校参数以求精准平衡”。',
  },
  synthetic: {
    letterStructure: 'syn · thet · ic (syn- 共同 + thet 放置 + -ic → 合成的)',
    frequency: 'medium',
    collocations: [
      { phrase: 'synthetic fabrics', meaning: '合成纤维织物' },
      { phrase: 'synthetic fuels', meaning: '合成燃料' },
      { phrase: 'synthetic media', meaning: '合成媒体（AI 生成内容）' },
    ],
    examples: [
      {
        sentence: 'Synthetic aviation fuels may help cut long-haul flight emissions.',
        translation: '合成航空燃料有望帮助削减长途航班的碳排放。',
      },
    ],
    derivatives: [
      { word: 'synthesize', pos: 'vt.', meaning: '合成，综合归纳' },
      { word: 'synthesis', pos: 'n.', meaning: '合成物，综合分析' },
    ],
    aiExplanation: '比 artificial 更具科技与化工学术感，常与 natural（天然的）构成雅思阅读反义对照。',
  },
  leverage: {
    letterStructure: 'lev · er · age (lever 杠杆 + -age 名词/动词化)',
    frequency: 'medium',
    collocations: [
      { phrase: 'leverage big data', meaning: '充分利用大数据' },
      { phrase: 'leverage renewable resources', meaning: '借力利用可再生资源' },
      { phrase: 'bargaining leverage', meaning: '谈判筹码' },
    ],
    examples: [
      {
        sentence: 'Municipal grids now leverage predictive analytics to balance peak power loads.',
        translation: '市政电网如今充分利用预测分析来平衡用电高峰负荷。',
      },
      {
        sentence: 'Consumer advocacy groups gained stronger leverage over data-privacy standards.',
        translation: '消费者权益组织在数据隐私标准制定中获得了更大话语权。',
      },
    ],
    derivatives: [
      { word: 'lever', pos: 'n.', meaning: '杠杆，调控手段' },
    ],
    aiExplanation: '注意英美发音差异（UK /ˈliːvərɪdʒ/，US /ˈlevərɪdʒ/），作 vt. 升级 use 表达“战略性地借力放大成效”。',
  },
  accelerate: {
    letterStructure: 'ac · cel · er · ate (ac- 向 + celer 快 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'accelerate digital transformation', meaning: '加速数字化转型' },
      { phrase: 'accelerate innovation', meaning: '加快创新步伐' },
      { phrase: 'pace of change accelerates', meaning: '变革步伐加快' },
    ],
    examples: [
      {
        sentence: 'Remote work policies accelerated the adoption of cloud collaboration tools.',
        translation: '远程办公政策加速了云端协作工具的普及。',
      },
      {
        sentence: 'Battery innovation has accelerated dramatically over the past five years.',
        translation: '过去五年间，电池技术创新大幅提速。',
      },
    ],
    derivatives: [
      { word: 'acceleration', pos: 'n.', meaning: '加速，加速度' },
      { word: 'accelerator', pos: 'n.', meaning: '加速器，油门' },
    ],
    aiExplanation: '兼具 vt. 与 vi. 用法，反义词 decelerate（减速）；写作中替换 speed up 的必备高频学术动词。',
  },

  // ==================== Chapter 3 (20 words) ====================
  curriculum: {
    letterStructure: 'cur · ric · u · lum (curr 跑/进程 + -iculum → 学习进程)',
    frequency: 'high',
    collocations: [
      { phrase: 'school curriculum', meaning: '学校课程体系' },
      { phrase: 'broaden the curriculum', meaning: '拓宽课程设置' },
      { phrase: 'extracurricular activities', meaning: '课外活动' },
    ],
    examples: [
      {
        sentence: 'Many educators argue that financial literacy should be added to the core curriculum.',
        translation: '许多教育者主张应将金融素养纳入核心课程体系。',
      },
    ],
    derivatives: [
      { word: 'curricular', pos: 'adj.', meaning: '课程的' },
      { word: 'extracurricular', pos: 'adj.', meaning: '课外的' },
    ],
    aiExplanation: '拉丁词源复数常为 curricula（也可作 curriculums），区分 curriculum（整套课程体系）与 syllabus（单科教学大纲）。',
  },
  pedagogy: {
    letterStructure: 'ped · a · go · gy (ped 儿童 + agog 引导 + -y)',
    frequency: 'low',
    collocations: [
      { phrase: 'innovative pedagogy', meaning: '创新教学法' },
      { phrase: 'student-centred pedagogy', meaning: '以学生为中心的教学法' },
    ],
    examples: [
      {
        sentence: 'Interactive pedagogy encourages students to question assumptions rather than memorize facts.',
        translation: '互动式教学法鼓励学生质疑假设，而非死记硬背事实。',
      },
    ],
    derivatives: [
      { word: 'pedagogical', pos: 'adj.', meaning: '教学法的，教育学的' },
    ],
    aiExplanation: '教育类高分书面词，指系统化的“教学法与教育理念”，适合替换 teaching methods 提升学术语域。',
  },
  cognitive: {
    letterStructure: 'cog · ni · tive (co- 共同 + gnit 认识 + -ive 形容词)',
    frequency: 'high',
    collocations: [
      { phrase: 'cognitive development', meaning: '认知发展' },
      { phrase: 'cognitive load', meaning: '认知负荷' },
      { phrase: 'cognitive decline', meaning: '认知能力衰退' },
    ],
    examples: [
      {
        sentence: 'Bilingual upbringing has been linked to stronger cognitive flexibility in childhood.',
        translation: '双语成长环境与儿童期更强的认知灵活性密切相关。',
      },
    ],
    derivatives: [
      { word: 'cognition', pos: 'n.', meaning: '认知，认识能力' },
      { word: 'recognize', pos: 'vt.', meaning: '认出，承认' },
    ],
    aiExplanation: '词根 gn=知道/认识（同 recognize / ignore），横跨教育心理学与老龄化健康两大雅思高频话题。',
  },
  foster: {
    letterStructure: 'fos · ter (古英语 fostrian 养育/滋养)',
    frequency: 'high',
    collocations: [
      { phrase: 'foster critical thinking', meaning: '培养批判性思维' },
      { phrase: 'foster a sense of community', meaning: '培养社区归属感' },
      { phrase: 'foster innovation', meaning: '促进创新' },
    ],
    examples: [
      {
        sentence: 'Project-based assessments foster teamwork and independent problem-solving.',
        translation: '项目制评估有助于培养团队协作与独立解决问题的能力。',
      },
    ],
    derivatives: [
      { word: 'fostering', pos: 'n.', meaning: '培养，寄养' },
    ],
    aiExplanation: '雅思写作 7+ 万能正面动词，专门用来替代 encourage / develop，后接积极抽象品质（creativity / trust / cohesion）。',
  },
  cultivate: {
    letterStructure: 'cul · ti · vate (cult 耕作/培养 + -ivate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'cultivate reading habits', meaning: '培养阅读习惯' },
      { phrase: 'cultivate cultural awareness', meaning: '培养文化意识' },
      { phrase: 'cultivate empathy', meaning: '培养同理心' },
    ],
    examples: [
      {
        sentence: 'Libraries play a vital role in helping children cultivate lifelong reading habits.',
        translation: '图书馆在帮助儿童养成终身阅读习惯方面发挥着至关重要的作用。',
      },
    ],
    derivatives: [
      { word: 'cultivation', pos: 'n.', meaning: '培养，耕作栽培' },
      { word: 'cultivated', pos: 'adj.', meaning: '有教养的，开垦的' },
    ],
    aiExplanation: '本义为精耕细作，引申为“潜移默化地长期培养习惯、品味或情操”，与 foster 搭配使用丰富教育写作动词。',
  },
  literacy: {
    letterStructure: 'lit · er · a · cy (liter 文字 + -acy 状态/能力)',
    frequency: 'high',
    collocations: [
      { phrase: 'adult literacy rates', meaning: '成人识字率' },
      { phrase: 'digital literacy', meaning: '数字素养' },
      { phrase: 'media literacy', meaning: '媒介素养' },
    ],
    examples: [
      {
        sentence: 'Media literacy training equips teenagers to evaluate online sources critically.',
        translation: '媒介素养培训使青少年能够以批判性眼光甄别网络信息源。',
      },
    ],
    derivatives: [
      { word: 'literate', pos: 'adj.', meaning: '识字的，有某方面素养的' },
      { word: 'illiteracy', pos: 'n.', meaning: '文盲，缺乏素养' },
    ],
    aiExplanation: '除传统“读写识字率”外，现代雅思写作极高频考察复合概念 digital / media / financial literacy。',
  },
  empirical: {
    letterStructure: 'em · pir · i · cal (希腊语 empeiria 实验经验 + -ical)',
    frequency: 'high',
    collocations: [
      { phrase: 'empirical evidence', meaning: '实证证据' },
      { phrase: 'empirical study', meaning: '实证研究' },
      { phrase: 'empirical findings', meaning: '实证发现' },
    ],
    examples: [
      {
        sentence: 'Education policies should be grounded in empirical evidence rather than ideology.',
        translation: '教育政策应当建立在实证证据之上，而非凭空理念。',
      },
    ],
    derivatives: [
      { word: 'empirically', pos: 'adv.', meaning: '以实证方式' },
      { word: 'empiricism', pos: 'n.', meaning: '经验主义' },
    ],
    aiExplanation: '科研阅读核心词，常与 theoretical（理论的）或 anecdotal（传闻轶事的）形成反义对照，作定语修饰 evidence / data。',
  },
  hypothesis: {
    letterStructure: 'hy · poth · e · sis (hypo- 在下 + thesis 放置 → 前提假说)',
    frequency: 'high',
    collocations: [
      { phrase: 'formulate a hypothesis', meaning: '提出假说' },
      { phrase: 'test a hypothesis', meaning: '检验假设' },
      { phrase: 'working hypothesis', meaning: '工作假设' },
    ],
    examples: [
      {
        sentence: 'Longitudinal trials were conducted to test the team’s initial hypothesis.',
        translation: '研究团队开展了纵向追踪试验以验证最初的假说。',
      },
    ],
    derivatives: [
      { word: 'hypothesize', pos: 'v.', meaning: '假设，假定' },
      { word: 'hypothetical', pos: 'adj.', meaning: '假设的，假想的' },
    ],
    aiExplanation: '注意不规则复数形式 hypotheses（/haɪˈpɒθəsiːz/），听力学术讨论 Section 3 与阅读科研类文章常客。',
  },
  scrutinize: {
    letterStructure: 'scru · ti · nize (拉丁语 scrutari 细查 + -ize 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'scrutinize research methodology', meaning: '细致审查研究方法' },
      { phrase: 'closely scrutinize', meaning: '严密审视' },
      { phrase: 'under public scrutiny', meaning: '处于公众严密监督之下' },
    ],
    examples: [
      {
        sentence: 'Peer reviewers scrutinize every statistical assumption before publication.',
        translation: '同行评审专家在论文发表前会仔细审查每一项统计假设。',
      },
    ],
    derivatives: [
      { word: 'scrutiny', pos: 'n.', meaning: '严密审查，细察监督' },
    ],
    aiExplanation: '及物动词 vt. 直接接审查对象（不加 into/at），比 check carefully 更具权威与学术批判色彩。',
  },
  comprehend: {
    letterStructure: 'com · pre · hend (com- 全部 + prehend 抓住 → 彻底领悟)',
    frequency: 'high',
    collocations: [
      { phrase: 'fully comprehend', meaning: '充分理解' },
      { phrase: 'reading comprehension', meaning: '阅读理解' },
      { phrase: 'comprehend abstract ideas', meaning: '理解抽象概念' },
    ],
    examples: [
      {
        sentence: 'Visual diagrams help novices comprehend complex thermodynamic cycles.',
        translation: '可视化图表有助于初学者理解复杂的热力学循环。',
      },
    ],
    derivatives: [
      { word: 'comprehension', pos: 'n.', meaning: '理解力' },
      { word: 'comprehensive', pos: 'adj.', meaning: '全面的，综合性的（注意区分词义！）' },
    ],
    aiExplanation: '【高频易混】comprehend=理解，但派生形容词 comprehensive 意为“全面详尽的”，意为“可理解的”是 comprehensible。',
  },
  assimilate: {
    letterStructure: 'as · sim · i · late (as- 趋向 + simil 相似 + -ate)',
    frequency: 'medium',
    collocations: [
      { phrase: 'assimilate complex knowledge', meaning: '吸收消化复杂知识' },
      { phrase: 'assimilate into local culture', meaning: '融入当地文化' },
      { phrase: 'cultural assimilation', meaning: '文化同化/融合' },
    ],
    examples: [
      {
        sentence: 'Spaced repetition helps learners assimilate academic vocabulary into long-term memory.',
        translation: '间隔重复法帮助学习者将学术词汇吸收进长期记忆。',
      },
      {
        sentence: 'Exchange students often assimilate quickly when they join campus clubs.',
        translation: '交换生加入校园社团后往往能迅速融入当地生活。',
      },
    ],
    derivatives: [
      { word: 'assimilation', pos: 'n.', meaning: '吸收，同化融合' },
    ],
    aiExplanation: '词根 simil=相似（同 similar）；作 vt. 指“消化吸收知识”，作 vi. + into 指“文化融入”。',
  },
  proficient: {
    letterStructure: 'pro · fi · cient (pro- 向前 + fic 做 + -ient → 做得出色)',
    frequency: 'high',
    collocations: [
      { phrase: 'proficient in English', meaning: '精通英语' },
      { phrase: 'language proficiency', meaning: '语言熟练度' },
      { phrase: 'highly proficient', meaning: '高度熟练的' },
    ],
    examples: [
      {
        sentence: 'Graduates who are proficient in data analysis enjoy wider career mobility.',
        translation: '精通数据分析的毕业生拥有更广阔的职业流动空间。',
      },
    ],
    derivatives: [
      { word: 'proficiency', pos: 'n.', meaning: '熟练，精通水平' },
      { word: 'proficiently', pos: 'adv.', meaning: '熟练地' },
    ],
    aiExplanation: '升级 good at 的 7+ 核心形容词，固定搭配介词 in 或 at（be proficient in + 技能/语言）。',
  },
  aptitude: {
    letterStructure: 'ap · ti · tude (apt 适合/灵巧 + -itude 性质)',
    frequency: 'medium',
    collocations: [
      { phrase: 'natural aptitude for music', meaning: '与生俱来的音乐天赋' },
      { phrase: 'aptitude test', meaning: '能力倾向测验' },
      { phrase: 'academic aptitude', meaning: '学术潜质' },
    ],
    examples: [
      {
        sentence: 'Standardized aptitude tests rarely capture a student’s creative persistence.',
        translation: '标准化能力倾向测试很少能衡量学生的创造力与毅力。',
      },
    ],
    derivatives: [
      { word: 'apt', pos: 'adj.', meaning: '恰当的，有……倾向的' },
    ],
    aiExplanation: '注意区分 aptitude（天资潜能，常接 for）与 attitude（态度，常接 towards），仅差一字母，拼写勿混。',
  },
  disseminate: {
    letterStructure: 'dis · sem · i · nate (dis- 四散 + semin 种子 + -ate → 播撒)',
    frequency: 'medium',
    collocations: [
      { phrase: 'disseminate research findings', meaning: '传播研究成果' },
      { phrase: 'widely disseminated', meaning: '广泛传播的' },
      { phrase: 'disseminate information', meaning: '传播信息' },
    ],
    examples: [
      {
        sentence: 'Open-access journals allow universities to disseminate scientific discoveries globally.',
        translation: '开放获取期刊使高校能够将科学发现传播至全球。',
      },
    ],
    derivatives: [
      { word: 'dissemination', pos: 'n.', meaning: '传播，推广' },
    ],
    aiExplanation: '词根 semin=种子（同 seminar 研讨会），像播撒种子一样传播知识或公共健康信息，比 spread 更正式。',
  },
  plagiarism: {
    letterStructure: 'pla · gia · rism (plagiary 抄袭者 + -ism 行为)',
    frequency: 'medium',
    collocations: [
      { phrase: 'academic plagiarism', meaning: '学术抄袭' },
      { phrase: 'plagiarism detection', meaning: '查重，抄袭检测' },
      { phrase: 'avoid plagiarism', meaning: '避免剽窃' },
    ],
    examples: [
      {
        sentence: 'Proper citation workshops help undergraduates avoid unintentional plagiarism.',
        translation: '规范引用工作坊有助于本科生避免无意识的学术抄袭。',
      },
    ],
    derivatives: [
      { word: 'plagiarize', pos: 'v.', meaning: '抄袭，剽窃' },
      { word: 'plagiarist', pos: 'n.', meaning: '抄袭者' },
    ],
    aiExplanation: '不可数名词，雅思听力 Section 3 学术写作指导与高等教育讨论高频考点词。',
  },
  interdisciplinary: {
    letterStructure: 'in · ter · dis · ci · pli · na · ry (inter- 相互 + discipline 学科 + -ary)',
    frequency: 'medium',
    collocations: [
      { phrase: 'interdisciplinary research', meaning: '跨学科研究' },
      { phrase: 'interdisciplinary collaboration', meaning: '跨学科合作' },
    ],
    examples: [
      {
        sentence: 'Solving climate challenges requires interdisciplinary teams of engineers and economists.',
        translation: '应对气候挑战需要由工程师与经济学家组成的跨学科团队。',
      },
    ],
    derivatives: [
      { word: 'discipline', pos: 'n.', meaning: '学科；纪律' },
      { word: 'multidisciplinary', pos: 'adj.', meaning: '多学科的' },
    ],
    aiExplanation: '由 inter-（之间）+ discipline（学科）构成，在高等教育课程改革与科研创新话题中极能体现 7.5+ 学术词汇量。',
  },
  deduce: {
    letterStructure: 'de · duce (de- 向下 + duc 引导 → 推导出结论)',
    frequency: 'low',
    collocations: [
      { phrase: 'deduce from context', meaning: '根据上下文推断' },
      { phrase: 'logical deduction', meaning: '逻辑推演' },
      { phrase: 'deduce the meaning', meaning: '推知含义' },
    ],
    examples: [
      {
        sentence: 'Skilled readers can often deduce unfamiliar meanings from surrounding clues.',
        translation: '熟练的阅读者往往能从周边线索推断出陌生词汇的含义。',
      },
    ],
    derivatives: [
      { word: 'deduction', pos: 'n.', meaning: '推论，演绎；扣除额' },
      { word: 'deductive', pos: 'adj.', meaning: '演绎推理的' },
    ],
    aiExplanation: '词根 duc=引导（同 induce / produce），常用结构 deduce A from B，强调严密的逻辑推理而非瞎猜。',
  },
  collaborate: {
    letterStructure: 'col · lab · o · rate (col- 共同 + labor 劳动 + -ate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'collaborate with peers', meaning: '与同伴协作' },
      { phrase: 'collaborate on research', meaning: '合作开展研究' },
      { phrase: 'close collaboration', meaning: '紧密合作' },
    ],
    examples: [
      {
        sentence: 'Universities increasingly collaborate with municipal laboratories on clean water.',
        translation: '高校日益与市政实验室合作推进洁净水技术研究。',
        note: 'vi. + with sb. on sth.',
      },
    ],
    derivatives: [
      { word: 'collaboration', pos: 'n.', meaning: '合作，协作' },
      { word: 'collaborative', pos: 'adj.', meaning: '协作的，合作的' },
    ],
    aiExplanation: '不及物动词 vi.，牢记双介词结构 collaborate WITH sb. ON sth.，职场、科研与教育话题高频加分词。',
  },
  eloquent: {
    letterStructure: 'el · o · quent (e- 向外 + loqu 说话 + -ent)',
    frequency: 'low',
    collocations: [
      { phrase: 'eloquent speech', meaning: '雄辩的演讲' },
      { phrase: 'eloquent defence', meaning: '有力的辩护' },
      { phrase: 'eloquently expressed', meaning: '表达得极具感染力' },
    ],
    examples: [
      {
        sentence: 'She delivered an eloquent argument for preserving minority languages.',
        translation: '她就保护少数群体语言发表了极具说服力的雄辩论述。',
      },
    ],
    derivatives: [
      { word: 'eloquence', pos: 'n.', meaning: '口才，雄辩' },
      { word: 'eloquently', pos: 'adv.', meaning: '雄辩地，流畅动人地' },
    ],
    aiExplanation: '词根 loqu=说（同 colloquial 口语的），形容口头或书面表达兼具流畅度与说服力，口语人物题与文化阅读亮眼词。',
  },
  rigorous: {
    letterStructure: 'rig · or · ous (rig 僵硬/严厉 + -or + -ous)',
    frequency: 'medium',
    collocations: [
      { phrase: 'rigorous analysis', meaning: '严谨的分析' },
      { phrase: 'rigorous academic standards', meaning: '严格的学术标准' },
      { phrase: 'rigorous peer review', meaning: '严密的同行评审' },
    ],
    examples: [
      {
        sentence: 'New medicines must undergo rigorous clinical trials before approval.',
        translation: '新药在获批上市前必须经过严谨的临床试验。',
      },
    ],
    derivatives: [
      { word: 'rigour', pos: 'n.', meaning: '严谨，严密（美式 rigor）' },
      { word: 'rigorously', pos: 'adv.', meaning: '严格地，缜密地' },
    ],
    aiExplanation: '比 strict 更强调“缜密、经得起科学推敲”，修饰 testing / standards / screening 时极地道。',
  },

  // ==================== Chapter 4 (20 words) ====================
  comply: {
    letterStructure: 'com · ply (com- 完全 + ply 填满 → 完整履行)',
    frequency: 'high',
    collocations: [
      { phrase: 'comply with regulations', meaning: '遵守法规' },
      { phrase: 'comply with safety standards', meaning: '符合安全标准' },
      { phrase: 'strict compliance', meaning: '严格合规' },
    ],
    examples: [
      {
        sentence: 'All factories must comply with updated wastewater emission regulations.',
        translation: '所有工厂都必须遵守更新后的废水排放法规。',
        note: '【高危 vi.】必须加 with，不可写 comply the law',
      },
    ],
    derivatives: [
      { word: 'compliance', pos: 'n.', meaning: '遵守，合规（in compliance with）' },
      { word: 'compliant', pos: 'adj.', meaning: '合规的，顺从的' },
    ],
    aiExplanation: '写作语法准确度（GRA）重点核查词：必须配介词 with（comply with rules），及物替代词可用 obey 或 follow。',
  },
  legislate: {
    letterStructure: 'leg · is · late (leg 法律 + lat 提出 → 立法)',
    frequency: 'high',
    collocations: [
      { phrase: 'legislate against discrimination', meaning: '立法禁止歧视' },
      { phrase: 'legislate on data privacy', meaning: '就数据隐私立法' },
      { phrase: 'enact legislation', meaning: '颁布法规' },
    ],
    examples: [
      {
        sentence: 'Parliaments were urged to legislate swiftly on algorithmic transparency.',
        translation: '议会受到敦促，需迅速就算法透明度问题开展立法。',
      },
      {
        sentence: 'The council voted to legislate stricter noise limits for overnight flights.',
        translation: '议会投票通过立法，对夜间航班实施更严格的噪声限制。',
      },
    ],
    derivatives: [
      { word: 'legislation', pos: 'n.', meaning: '法律，法规（不可数名词！）' },
      { word: 'legislative', pos: 'adj.', meaning: '立法的' },
      { word: 'legislator', pos: 'n.', meaning: '立法者，议员' },
    ],
    aiExplanation: '词根 leg=法律（同 legal）；特别注意名词 legislation 为不可数名词，绝不可加 s 写成 legislations。',
  },
  subsidize: {
    letterStructure: 'sub · si · dize (sub- 在下 + sid 坐/托底 + -ize)',
    frequency: 'high',
    collocations: [
      { phrase: 'subsidize public transport', meaning: '补贴公共交通' },
      { phrase: 'government subsidies', meaning: '政府财政补贴' },
      { phrase: 'heavily subsidized', meaning: '获得高额补贴的' },
    ],
    examples: [
      {
        sentence: 'Governments can subsidize commuter rail fares to discourage private car use.',
        translation: '政府可通过补贴通勤铁路票价来减少私家车出行。',
      },
    ],
    derivatives: [
      { word: 'subsidy', pos: 'n.', meaning: '补贴，津贴（复数 subsidies）' },
    ],
    aiExplanation: '政府财政政策三剑客（tax / subsidize / allocate）之一，英式可拼 subsidise，全篇写作保持英美拼写一致即可。',
  },
  allocate: {
    letterStructure: 'al · lo · cate (al- 向 + loc 位置 + -ate → 划拨归位)',
    frequency: 'high',
    collocations: [
      { phrase: 'allocate funding to education', meaning: '将资金划拨给教育' },
      { phrase: 'resource allocation', meaning: '资源配置' },
      { phrase: 'allocate budget', meaning: '分配预算' },
    ],
    examples: [
      {
        sentence: 'Municipalities should allocate a larger share of their budget to preventive healthcare.',
        translation: '市政府应将更大比例的财政预算划拨给预防性医疗保健。',
      },
    ],
    derivatives: [
      { word: 'allocation', pos: 'n.', meaning: '分配，拨款' },
    ],
    aiExplanation: '常见固定结构 allocate + 资源/预算 + to + 目标，政府支出优先权类 Task 2 写作高频得分动词。',
  },
  enforce: {
    letterStructure: 'en · force (en- 使 + force 力量 → 强制执行)',
    frequency: 'high',
    collocations: [
      { phrase: 'strictly enforce laws', meaning: '严格执法' },
      { phrase: 'law enforcement', meaning: '执法部门/执法行动' },
      { phrase: 'enforce speed limits', meaning: '执行限速规定' },
    ],
    examples: [
      {
        sentence: 'Environmental laws achieve little unless local agencies strictly enforce them.',
        translation: '若地方机构不严格执法，环保法律便难以奏效。',
      },
    ],
    derivatives: [
      { word: 'enforcement', pos: 'n.', meaning: '执行，强制实施' },
      { word: 'enforceable', pos: 'adj.', meaning: '可强制执行的' },
    ],
    aiExplanation: '区分 implement（落实政策/计划）与 enforce（依靠强制力执行法律/禁令），精准搭配能直接拉开写作词汇分差。',
  },
  deter: {
    letterStructure: 'de · ter (de- 远离 + terr 恐惧 → 吓阻)',
    frequency: 'high',
    collocations: [
      { phrase: 'deter crime', meaning: '威慑犯罪' },
      { phrase: 'deter drivers from speeding', meaning: '震慑司机避免超速' },
      { phrase: 'effective deterrent', meaning: '有效的威慑手段' },
    ],
    examples: [
      {
        sentence: 'Heavier fines alone rarely deter repeat offenders without rehabilitation programs.',
        translation: '若缺乏矫治改造项目，仅靠加重罚款很少能震慑惯犯。',
        note: '常用结构：deter sb. from doing sth.',
      },
    ],
    derivatives: [
      { word: 'deterrent', pos: 'n.', meaning: '威慑因素，遏制手段' },
      { word: 'deterrence', pos: 'n.', meaning: '威慑作用' },
    ],
    aiExplanation: '注意过去式双写 r（deterred），犯罪惩罚类 Task 2 必备核心词，与 deterrent（威慑物）联动记忆。',
  },
  consensus: {
    letterStructure: 'con · sen · sus (con- 共同 + sens 感觉/意见 + -us)',
    frequency: 'high',
    collocations: [
      { phrase: 'scientific consensus', meaning: '科学共识' },
      { phrase: 'reach a consensus', meaning: '达成共识' },
      { phrase: 'broad consensus', meaning: '广泛共识' },
    ],
    examples: [
      {
        sentence: 'There is broad consensus among urban planners that walkable streets boost wellbeing.',
        translation: '城市规划师普遍达成共识：适宜步行的街道能够提升居民福祉。',
      },
    ],
    derivatives: [
      { word: 'consensual', pos: 'adj.', meaning: '双方同意的，基于共识的' },
    ],
    aiExplanation: '注意拼写是 con-SEN-sus（同 sense 意见），切勿误拼成 concensus；引导公众普遍观点极自然。',
  },
  accountable: {
    letterStructure: 'ac · count · a · ble (account 交代/账目 + -able 须承担的)',
    frequency: 'high',
    collocations: [
      { phrase: 'hold sb. accountable', meaning: '追究某人责任' },
      { phrase: 'public accountability', meaning: '公共问责机制' },
      { phrase: 'accountable to citizens', meaning: '对公民负责' },
    ],
    examples: [
      {
        sentence: 'Independent audits help hold public officials accountable for infrastructure spending.',
        translation: '独立审计有助于就基建开支向公职人员落实问责。',
        note: '经典结构：hold sb. accountable for sth.',
      },
    ],
    derivatives: [
      { word: 'accountability', pos: 'n.', meaning: '问责制，责任担当' },
    ],
    aiExplanation: '比 responsible 更强调“必须接受公开监督并承担后果”，结构 hold ... accountable for 是政府与企业治理类 7.5+ 表达。',
  },
  disparity: {
    letterStructure: 'dis · par · i · ty (dis- 不 + par 平等 + -ity 名词)',
    frequency: 'high',
    collocations: [
      { phrase: 'income disparity', meaning: '收入差距' },
      { phrase: 'regional disparities', meaning: '地区发展差距' },
      { phrase: 'narrow the disparity', meaning: '缩小差距' },
    ],
    examples: [
      {
        sentence: 'Targeted rural scholarships aim to narrow the educational disparity between regions.',
        translation: '面向乡村的定向奖学金旨在缩小地区间的教育差距。',
      },
    ],
    derivatives: [
      { word: 'disparate', pos: 'adj.', meaning: '截然不同的，迥异的' },
      { word: 'parity', pos: 'n.', meaning: '平等，同等地位' },
    ],
    aiExplanation: '词根 par=平等（同 compare / parity），比 gap 更正式且自带“不公平悬殊”的学术语境色彩。',
  },
  marginalize: {
    letterStructure: 'mar · gi · nal · ize (margin 边缘 + -al + -ize 动词)',
    frequency: 'medium',
    collocations: [
      { phrase: 'marginalized communities', meaning: '边缘化群体/社区' },
      { phrase: 'economically marginalized', meaning: '在经济上被边缘化的' },
    ],
    examples: [
      {
        sentence: 'Cashless-only services risk further marginalizing elderly residents without smartphones.',
        translation: '纯无现金服务可能会使没有智能手机的老年居民进一步被边缘化。',
      },
    ],
    derivatives: [
      { word: 'marginalization', pos: 'n.', meaning: '边缘化' },
      { word: 'marginal', pos: 'adj.', meaning: '微小的，边缘的' },
    ],
    aiExplanation: '由 margin（页边/边缘）派生而来，数字鸿沟、老龄化与社会公平议论文中的高分精准动词。',
  },
  cohesion: {
    letterStructure: 'co · he · sion (co- 共同 + hes 黏附 + -ion)',
    frequency: 'medium',
    collocations: [
      { phrase: 'social cohesion', meaning: '社会凝聚力' },
      { phrase: 'strengthen community cohesion', meaning: '增强社区凝聚力' },
    ],
    examples: [
      {
        sentence: 'Accessible neighbourhood parks and libraries strengthen social cohesion in diverse cities.',
        translation: '便捷可达的社区公园和图书馆能够增强多元城市的社会凝聚力。',
      },
    ],
    derivatives: [
      { word: 'cohesive', pos: 'adj.', meaning: '有凝聚力的，紧密结合的' },
      { word: 'cohere', pos: 'vi.', meaning: '连贯一致，黏合' },
    ],
    aiExplanation: '词根 hes=黏着（同 adhere 坚持），既是雅思写作评分标准之一（Coherence and Cohesion），也是社会社区类高频词。',
  },
  advocate: {
    letterStructure: 'ad · vo · cate (ad- 向 + voc 呼喊 + -ate → 公开呼吁)',
    frequency: 'high',
    collocations: [
      { phrase: 'advocate policy reform', meaning: '倡导政策改革' },
      { phrase: 'a staunch advocate of', meaning: '……的坚定倡导者' },
      { phrase: 'consumer advocates', meaning: '消费者权益倡导者' },
    ],
    examples: [
      {
        sentence: 'Many economists advocate taxing carbon rather than imposing rigid quotas.',
        translation: '许多经济学家主张征收碳税，而非设定僵化的配额。',
        note: '作 vt. 直接接宾语或动名词，切忌写 advocate for doing',
      },
      {
        sentence: 'Advocates of four-day workweeks cite improvements in staff retention.',
        translation: '四天工作制的倡导者援引了员工留存率提升作为论据。',
      },
    ],
    derivatives: [
      { word: 'advocacy', pos: 'n.', meaning: '倡导，公开支持' },
    ],
    aiExplanation: '注意动词与名词发音重音不同（v. /-keɪt/，n. /-kət/）；作动词直接接 sth./doing sth.，作名词配 of/for。',
  },
  implement: {
    letterStructure: 'im · ple · ment (im- 进入 + ple 填满 + -ment → 落实到位)',
    frequency: 'high',
    collocations: [
      { phrase: 'implement reforms', meaning: '实施改革' },
      { phrase: 'effectively implement', meaning: '有效落实' },
      { phrase: 'policy implementation', meaning: '政策执行' },
    ],
    examples: [
      {
        sentence: 'Cities need sustained funding to implement long-term flood-defence plans.',
        translation: '城市需要持续资金支持以落实长期防洪规划。',
      },
    ],
    derivatives: [
      { word: 'implementation', pos: 'n.', meaning: '实施，执行落地' },
    ],
    aiExplanation: '替换 carry out 的 7+ 高频学术动词，常搭配 policies / strategies / reforms / measures。',
  },
  regulate: {
    letterStructure: 'reg · u · late (reg 规则/引导 + -ulate 动词)',
    frequency: 'high',
    collocations: [
      { phrase: 'strictly regulate', meaning: '严格监管' },
      { phrase: 'regulate online advertising', meaning: '规范网络广告' },
      { phrase: 'regulatory framework', meaning: '监管框架' },
    ],
    examples: [
      {
        sentence: 'Lawmakers are debating how to regulate targeted advertising aimed at children.',
        translation: '立法者正在探讨如何监管面向儿童的定向广告。',
      },
    ],
    derivatives: [
      { word: 'regulation', pos: 'n.', meaning: '法规，规章制度' },
      { word: 'regulatory', pos: 'adj.', meaning: '监管的，管理的' },
      { word: 'regulator', pos: 'n.', meaning: '监管机构' },
    ],
    aiExplanation: '政府治理市场、媒体、食品与 AI 的核心动词，派生形容词 regulatory framework 是 7.5+ 高频政策短语。',
  },
  transparent: {
    letterStructure: 'trans · par · ent (trans- 穿过 + par 显现 + -ent → 透光可见)',
    frequency: 'medium',
    collocations: [
      { phrase: 'transparent decision-making', meaning: '公开透明的决策过程' },
      { phrase: 'fiscal transparency', meaning: '财政透明度' },
    ],
    examples: [
      {
        sentence: 'Transparent procurement rules significantly reduce the risk of public corruption.',
        translation: '公开透明的采购规则能显著降低公共领域的腐败风险。',
      },
    ],
    derivatives: [
      { word: 'transparency', pos: 'n.', meaning: '透明度，公开性' },
      { word: 'transparently', pos: 'adv.', meaning: '透明地，公开地' },
    ],
    aiExplanation: '由物理意义“透明的”引申为政府、定价与算法的“公开可审视”，与 accountable 构成黄金治理词组。',
  },
  civic: {
    letterStructure: 'civ · ic (civ 公民/城市 + -ic 形容词)',
    frequency: 'low',
    collocations: [
      { phrase: 'civic engagement', meaning: '公民参与' },
      { phrase: 'civic responsibility', meaning: '公民责任' },
      { phrase: 'civic amenities', meaning: '市政公共设施' },
    ],
    examples: [
      {
        sentence: 'Community volunteering nurtures civic engagement among young adults.',
        translation: '社区志愿服务能够培育年轻人的公民参与意识。',
      },
    ],
    derivatives: [
      { word: 'civil', pos: 'adj.', meaning: '公民的，民事的，有礼貌的' },
      { word: 'citizen', pos: 'n.', meaning: '公民，市民' },
    ],
    aiExplanation: '与 citizen 同源，特指与城市公共事务或公民义务相关的概念（civic duty / civic pride）。',
  },
  bureaucracy: {
    letterStructure: 'bu · reau · cra · cy (bureau 办公机构 + -cracy 统治体系)',
    frequency: 'low',
    collocations: [
      { phrase: 'excessive bureaucracy', meaning: '过度繁琐的官僚程序' },
      { phrase: 'bureaucratic red tape', meaning: '官僚繁文缛节' },
    ],
    examples: [
      {
        sentence: 'Small businesses frequently complain that excessive bureaucracy slows licensing.',
        translation: '小微企业经常抱怨繁琐的行政官僚程序拖慢了审批发证速度。',
      },
    ],
    derivatives: [
      { word: 'bureaucratic', pos: 'adj.', meaning: '官僚主义的，程序繁琐的' },
      { word: 'bureaucrat', pos: 'n.', meaning: '官僚，行政官员' },
    ],
    aiExplanation: '词根 -cracy 表示“体制/统治”（同 democracy），注意法语借词拼写 bureau-，常带轻微贬义指低效审批流程。',
  },
  amend: {
    letterStructure: 'a · mend (a- 去除 + mend 瑕疵 → 修正完善)',
    frequency: 'medium',
    collocations: [
      { phrase: 'amend the law', meaning: '修订法律' },
      { phrase: 'constitutional amendment', meaning: '宪法修正案' },
      { phrase: 'amend existing rules', meaning: '修改现行规则' },
    ],
    examples: [
      {
        sentence: 'Parliament agreed to amend housing tenancy laws to protect long-term renters.',
        translation: '议会同意修订住房租赁法以保护长期租客权益。',
      },
    ],
    derivatives: [
      { word: 'amendment', pos: 'n.', meaning: '修正案，修订条款' },
    ],
    aiExplanation: '特指对法律条文、合同或正式文件的“正式修订完善”，比 change 更具法律和政策正式语感。',
  },
  prevail: {
    letterStructure: 'pre · vail (pre- 居先 + vail 强壮/价值 → 占上风)',
    frequency: 'medium',
    collocations: [
      { phrase: 'prevail over short-term interests', meaning: '战胜短期利益' },
      { phrase: 'prevailing attitudes', meaning: '普遍盛行的态度' },
    ],
    examples: [
      {
        sentence: 'Evidence-based reasoning must prevail over unverified rumours during emergencies.',
        translation: '在突发事件期间，循证理性必须战胜未经证实的谣言。',
      },
    ],
    derivatives: [
      { word: 'prevalent', pos: 'adj.', meaning: '普遍存在的，盛行的' },
      { word: 'prevalence', pos: 'n.', meaning: '流行程度，患病率' },
    ],
    aiExplanation: '不及物动词 vi.，搭配 prevail over（战胜）或形容词 prevailing / prevalent（普遍盛行的）。',
  },
  notwithstanding: {
    letterStructure: 'not · with · stand · ing (not 不 + withstand 阻挡 → 不受阻挡)',
    frequency: 'low',
    collocations: [
      { phrase: 'notwithstanding these challenges', meaning: '尽管存在这些挑战' },
      { phrase: 'notwithstanding initial opposition', meaning: '尽管起初遭遇反对' },
    ],
    examples: [
      {
        sentence: 'Notwithstanding budgetary constraints, the municipality preserved free library access.',
        translation: '尽管面临预算紧张，市政府仍保留了免费图书馆服务。',
      },
      {
        sentence: 'The timeline was ambitious; the engineers delivered the bridge on schedule notwithstanding.',
        translation: '工期颇具挑战性；尽管如此，工程师们依然按期交付了大桥。',
      },
    ],
    derivatives: [
      { word: 'withstand', pos: 'vt.', meaning: '抵挡，经受住' },
    ],
    aiExplanation: '高阶正式让步介词/副词，等价于 despite / nevertheless；雅思阅读学术长难句常见，写作偶尔点缀一次可显功底。',
  },

  // ==================== Chapter 5 (20 words) ====================
  sedentary: {
    letterStructure: 'sed · en · ta · ry (sed 坐，同 session + -entary)',
    frequency: 'high',
    collocations: [
      { phrase: 'sedentary lifestyle', meaning: '久坐的生活方式' },
      { phrase: 'sedentary office work', meaning: '久坐型办公室工作' },
    ],
    examples: [
      {
        sentence: 'A sedentary lifestyle markedly elevates the risk of cardiovascular disease.',
        translation: '久坐不动的生活方式会显著增加心血管疾病的发病风险。',
      },
    ],
    derivatives: [
      { word: 'sedentariness', pos: 'n.', meaning: '久坐状态' },
    ],
    aiExplanation: '词根 sed=坐（同 reside 居住），看到 sedentary 条件反射搭配 sedentary lifestyle，健康与远程办公写作必考词。',
  },
  chronic: {
    letterStructure: 'chron · ic (chron 时间，同 synchronize + -ic)',
    frequency: 'high',
    collocations: [
      { phrase: 'chronic illness', meaning: '慢性疾病' },
      { phrase: 'chronic stress', meaning: '长期慢性压力' },
      { phrase: 'chronic sleep deprivation', meaning: '长期睡眠不足' },
    ],
    examples: [
      {
        sentence: 'Ageing societies face rising healthcare costs driven by chronic conditions.',
        translation: '老龄化社会正面临由慢性病推高的医疗支出压力。',
      },
    ],
    derivatives: [
      { word: 'chronically', pos: 'adv.', meaning: '长期地，慢性地' },
      { word: 'chronicle', pos: 'n.', meaning: '编年史，纪事' },
    ],
    aiExplanation: '词根 chron=时间，指“长期持续难愈的”，与 acute（急性的）正好反义；不仅形容疾病，也可修饰 funding shortage。',
  },
  diagnose: {
    letterStructure: 'di · ag · nose (dia- 穿透 + gno 认识 → 查明病因)',
    frequency: 'high',
    collocations: [
      { phrase: 'diagnose early', meaning: '早期诊断' },
      { phrase: 'be diagnosed with diabetes', meaning: '被诊断患有糖尿病' },
      { phrase: 'accurate diagnosis', meaning: '精准诊断' },
    ],
    examples: [
      {
        sentence: 'Routine screening enables doctors to diagnose hypertension before complications arise.',
        translation: '常规筛查使医生能够在并发症出现前诊断出高血压。',
      },
    ],
    derivatives: [
      { word: 'diagnosis', pos: 'n.', meaning: '诊断（复数 diagnoses）' },
      { word: 'diagnostic', pos: 'adj.', meaning: '诊断性的' },
    ],
    aiExplanation: '牢记被动搭配 be diagnosed WITH + 疾病，医疗科技与预防筛查话题高频核心动词。',
  },
  epidemic: {
    letterStructure: 'ep · i · dem · ic (epi- 在……之中 + dem 民众 + -ic)',
    frequency: 'high',
    collocations: [
      { phrase: 'global epidemic', meaning: '全球性流行病' },
      { phrase: 'obesity epidemic', meaning: '肥胖症蔓延潮' },
      { phrase: 'contain an epidemic', meaning: '遏制疫情蔓延' },
    ],
    examples: [
      {
        sentence: 'Public health officials warned of a growing epidemic of adolescent sleep loss.',
        translation: '公共卫生官员警告称，青少年睡眠不足正演变为日益蔓延的普遍问题。',
      },
      {
        sentence: 'Short-sightedness has reached near-epidemic levels among screen-heavy teenagers.',
        translation: '在长时间使用电子屏幕的青少年中，近视率已接近流行病级别。',
      },
    ],
    derivatives: [
      { word: 'pandemic', pos: 'n.', meaning: '全球大流行病（pan- 全部）' },
      { word: 'epidemiology', pos: 'n.', meaning: '流行病学' },
    ],
    aiExplanation: '区分 epidemic（区域性流行/喻指不良现象蔓延）与 pandemic（跨洲全球大流行）；词根 dem=人民（同 democracy）。',
  },
  immunize: {
    letterStructure: 'im · mu · nize (im- 免除 + mun 负担/感染 + -ize)',
    frequency: 'medium',
    collocations: [
      { phrase: 'immunize children against measles', meaning: '为儿童接种麻疹疫苗' },
      { phrase: 'mass immunization', meaning: '大规模免疫接种' },
    ],
    examples: [
      {
        sentence: 'Community clinics launched mobile units to immunize vulnerable elders against flu.',
        translation: '社区诊所派出流动医疗车，为体弱长者接种流感疫苗。',
      },
    ],
    derivatives: [
      { word: 'immunization', pos: 'n.', meaning: '免疫接种' },
      { word: 'immune', pos: 'adj.', meaning: '免疫的，不受影响的（to）' },
      { word: 'immunity', pos: 'n.', meaning: '免疫力，豁免权' },
    ],
    aiExplanation: '搭配介词 against（immunize sb. against a disease），公共卫生预防医疗话题精准词汇。',
  },
  longevity: {
    letterStructure: 'lon · gev · i · ty (long 长 + ev 时代/生命 + -ity)',
    frequency: 'high',
    collocations: [
      { phrase: 'human longevity', meaning: '人类寿命' },
      { phrase: 'promote longevity', meaning: '促进长寿' },
      { phrase: 'longevity research', meaning: '长寿医学研究' },
    ],
    examples: [
      {
        sentence: 'Balanced nutrition and strong social ties are closely associated with longevity.',
        translation: '均衡营养与紧密的社会联结与长寿密切相关。',
      },
    ],
    derivatives: [
      { word: 'prolong', pos: 'vt.', meaning: '延长（寿命/时间）' },
    ],
    aiExplanation: '不可数名词，替换 long life 的 7.5+ 书面词；除指人类寿命外，也可指建筑、产品或职业生涯的“持久度”。',
  },
  malnutrition: {
    letterStructure: 'mal · nu · tri · tion (mal- 坏/不足 + nutri 营养 + -tion)',
    frequency: 'high',
    collocations: [
      { phrase: 'childhood malnutrition', meaning: '儿童营养不良' },
      { phrase: 'combat malnutrition', meaning: '抗击营养不良' },
      { phrase: 'severe malnutrition', meaning: '严重营养不良' },
    ],
    examples: [
      {
        sentence: 'School meal programmes remain one of the most effective ways to reduce malnutrition.',
        translation: '校园营养餐项目仍是减少营养不良最有效的举措之一。',
      },
    ],
    derivatives: [
      { word: 'malnourished', pos: 'adj.', meaning: '营养不良的' },
      { word: 'nutritious', pos: 'adj.', meaning: '富有营养的' },
    ],
    aiExplanation: '前缀 mal- 表示“不良、失调”（同 malfunction 故障），既可指吃不饱，也可指饮食结构失衡导致的隐性营养不良。',
  },
  prescribe: {
    letterStructure: 'pre · scribe (pre- 预先 + scrib 写 → 开具处方)',
    frequency: 'high',
    collocations: [
      { phrase: 'prescribe antibiotics', meaning: '开具抗生素' },
      { phrase: 'prescription drugs', meaning: '处方药' },
      { phrase: 'over-prescribe', meaning: '过度开药' },
    ],
    examples: [
      {
        sentence: 'Doctors are cautioned not to prescribe antibiotics for mild viral infections.',
        translation: '医生受到警示，不应为轻微病毒感染开具抗生素。',
      },
    ],
    derivatives: [
      { word: 'prescription', pos: 'n.', meaning: '处方，药方' },
      { word: 'prescriptive', pos: 'adj.', meaning: '规定性的，指示性的' },
    ],
    aiExplanation: '词根 scrib=写（同 describe / subscribe），注意区分 prescribe（开药/规定）与 proscribe（明令禁止）。',
  },
  rehabilitate: {
    letterStructure: 're · ha · bil · i · tate (re- 重新 + habil 具备能力 + -ate)',
    frequency: 'medium',
    collocations: [
      { phrase: 'rehabilitate stroke patients', meaning: '帮助中风患者康复' },
      { phrase: 'physical rehabilitation', meaning: '身体康复治疗' },
      { phrase: 'rehabilitate offenders', meaning: '矫治罪犯重返社会' },
    ],
    examples: [
      {
        sentence: 'Specialized physiotherapists help rehabilitate athletes after knee surgery.',
        translation: '专业物理治疗师帮助运动员在膝盖手术后恢复机能。',
      },
    ],
    derivatives: [
      { word: 'rehabilitation', pos: 'n.', meaning: '康复，改造复原' },
    ],
    aiExplanation: '一词通杀两大雅思常考场景：医疗康复（patients）与犯罪矫治（offenders，重返社会）。',
  },
  susceptible: {
    letterStructure: 'sus · cep · ti · ble (sus- 在下 + cept 接受 + -ible → 易接受影响)',
    frequency: 'high',
    collocations: [
      { phrase: 'susceptible to infection', meaning: '易受感染' },
      { phrase: 'highly susceptible to stress', meaning: '极易受压力影响' },
    ],
    examples: [
      {
        sentence: 'Sleep-deprived individuals are far more susceptible to seasonal respiratory viruses.',
        translation: '睡眠不足的人群远更容易感染季节性呼吸道病毒。',
        note: '固定搭配介词 to',
      },
    ],
    derivatives: [
      { word: 'susceptibility', pos: 'n.', meaning: '易感性，敏感度' },
    ],
    aiExplanation: '与 vulnerable to 是绝佳同义替换对；医学语境讲“易感病”，媒体语境讲“易受广告/虚假信息诱导”。',
  },
  symptom: {
    letterStructure: 'symp · tom (sym- 共同 + ptom 落下 → 伴随出现的征兆)',
    frequency: 'high',
    collocations: [
      { phrase: 'relieve symptoms', meaning: '缓解症状' },
      { phrase: 'early symptoms', meaning: '早期症状' },
      { phrase: 'symptom of a wider problem', meaning: '更深层问题的表象' },
    ],
    examples: [
      {
        sentence: 'Persistent headaches can be an early symptom of chronic dehydration.',
        translation: '持续性头痛可能是长期慢性缺水的早期症状。',
      },
    ],
    derivatives: [
      { word: 'symptomatic', pos: 'adj.', meaning: '有症状的，作为征兆的' },
      { word: 'asymptomatic', pos: 'adj.', meaning: '无症状的' },
    ],
    aiExplanation: '除医学症状外，雅思写作善用比喻义 a symptom of deeper structural issues（深层结构性问题的表象）。',
  },
  therapeutic: {
    letterStructure: 'ther · a · peu · tic (therap 治疗 + -eutic 形容词)',
    frequency: 'low',
    collocations: [
      { phrase: 'therapeutic benefits', meaning: '疗愈益处' },
      { phrase: 'therapeutic gardening', meaning: '园艺疗愈' },
      { phrase: 'therapeutic intervention', meaning: '治疗干预' },
    ],
    examples: [
      {
        sentence: 'Spending quiet time in woodland parks offers measurable therapeutic benefits.',
        translation: '在林地公园度过宁静时光能带来可量化的身心疗愈益处。',
      },
    ],
    derivatives: [
      { word: 'therapy', pos: 'n.', meaning: '疗法，心理治疗' },
      { word: 'therapist', pos: 'n.', meaning: '治疗师' },
    ],
    aiExplanation: '由 therapy 派生，既指医疗疗效，也常用于表达音乐、园艺、自然散步对心理健康的“舒缓疗愈效果”。',
  },
  contagious: {
    letterStructure: 'con · ta · gious (con- 共同 + tag 接触 + -ious)',
    frequency: 'medium',
    collocations: [
      { phrase: 'highly contagious', meaning: '高度传染性的' },
      { phrase: 'contagious illness', meaning: '传染病' },
      { phrase: 'contagious enthusiasm', meaning: '富有感染力的热情' },
    ],
    examples: [
      {
        sentence: 'Improved classroom ventilation significantly slows the spread of contagious illnesses.',
        translation: '改善教室通风能显著减缓传染病的传播速度。',
      },
    ],
    derivatives: [
      { word: 'contagion', pos: 'n.', meaning: '接触传染，蔓延扩散' },
    ],
    aiExplanation: '词根 tag=接触（同 contact），本义强调接触传染，比喻义常形容情绪、笑声或热情极具感染力。',
  },
  detrimental: {
    letterStructure: 'det · ri · men · tal (de- 磨损 + tri 摩擦 + -ment + -al)',
    frequency: 'high',
    collocations: [
      { phrase: 'detrimental to mental health', meaning: '对心理健康有害' },
      { phrase: 'detrimental effect', meaning: '不利影响' },
      { phrase: 'profoundly detrimental', meaning: '极其有害的' },
    ],
    examples: [
      {
        sentence: 'Excessive ultra-processed food consumption is detrimental to metabolic health.',
        translation: '过度摄入超加工食品对代谢健康十分有害。',
        note: '固定搭配介词 to',
      },
    ],
    derivatives: [
      { word: 'detriment', pos: 'n.', meaning: '损害，不利（to the detriment of）' },
      { word: 'detrimentally', pos: 'adv.', meaning: '有害地' },
    ],
    aiExplanation: '雅思写作几乎所有利弊题通用的 7.5+ 核心词，直接升级 bad for / harmful to，固定配介词 to。',
  },
  fatigue: {
    letterStructure: 'fa · tigue (法语借词，拉丁语 fatigare 使疲倦)',
    frequency: 'medium',
    collocations: [
      { phrase: 'chronic fatigue', meaning: '慢性疲劳' },
      { phrase: 'eye fatigue', meaning: '眼部疲劳' },
      { phrase: 'combat driver fatigue', meaning: '预防驾驶员疲劳' },
    ],
    examples: [
      {
        sentence: 'Long shifts without rest breaks cause severe cognitive fatigue among medical staff.',
        translation: '缺乏休息的长时间轮班会导致医护人员出现严重的认知疲劳。',
      },
      {
        sentence: 'Continuous screen notifications quickly fatigue the human attention span.',
        translation: '不间断的屏幕推送通知会迅速耗竭人类的注意力。',
      },
    ],
    derivatives: [
      { word: 'fatigued', pos: 'adj.', meaning: '精疲力竭的' },
    ],
    aiExplanation: '不可数名词，比 tiredness 更正式且偏医学/职业健康语境（mental fatigue / screen fatigue）。',
  },
  hygiene: {
    letterStructure: 'hy · giene (希腊健康女神 Hygieia 演变)',
    frequency: 'medium',
    collocations: [
      { phrase: 'personal hygiene', meaning: '个人卫生' },
      { phrase: 'sleep hygiene', meaning: '睡眠卫生习惯' },
      { phrase: 'hygiene standards', meaning: '卫生标准' },
    ],
    examples: [
      {
        sentence: 'Practising good sleep hygiene includes avoiding bright screens before bedtime.',
        translation: '养成良好的睡眠卫生习惯包括睡前避免直视高亮屏幕。',
      },
    ],
    derivatives: [
      { word: 'hygienic', pos: 'adj.', meaning: '卫生的，洁净的' },
      { word: 'unhygienic', pos: 'adj.', meaning: '不卫生的' },
    ],
    aiExplanation: '注意拼写 hy-GIENE（ie 顺序易错），除饮食与个人卫生外，sleep hygiene（科学睡眠习惯）是近年阅读新宠。',
  },
  metabolism: {
    letterStructure: 'me · tab · o · lism (meta- 变化 + bol 投掷 + -ism)',
    frequency: 'low',
    collocations: [
      { phrase: 'metabolic rate', meaning: '代谢率' },
      { phrase: 'boost metabolism', meaning: '促进新陈代谢' },
      { phrase: 'healthy metabolism', meaning: '健康的代谢机能' },
    ],
    examples: [
      {
        sentence: 'Regular strength training helps maintain a healthy resting metabolism with age.',
        translation: '规律的力量训练有助于随着年龄增长维持健康的基础代谢水平。',
      },
    ],
    derivatives: [
      { word: 'metabolic', pos: 'adj.', meaning: '新陈代谢的' },
      { word: 'metabolize', pos: 'vt.', meaning: '使代谢分解' },
    ],
    aiExplanation: '营养、运动与医学阅读常见术语，注意形容词形式 metabolic（如 metabolic rate / metabolic disorder）。',
  },
  obesity: {
    letterStructure: 'o · be · si · ty (obese 肥胖的 + -ity 名词)',
    frequency: 'high',
    collocations: [
      { phrase: 'childhood obesity', meaning: '儿童肥胖症' },
      { phrase: 'tackle obesity', meaning: '应对肥胖问题' },
      { phrase: 'rising obesity rates', meaning: '攀升的肥胖率' },
    ],
    examples: [
      {
        sentence: 'Clear front-of-pack sugar labels are part of national campaigns to curb obesity.',
        translation: '清晰的包装正面含糖标识是全国控肥行动的重要一环。',
      },
    ],
    derivatives: [
      { word: 'obese', pos: 'adj.', meaning: '过度肥胖的' },
    ],
    aiExplanation: '雅思健康、糖税与快餐广告类写作必考核心词，名词不可数，搭配 curb / tackle / combat 极为自然。',
  },
  preventive: {
    letterStructure: 'pre · ven · tive (pre- 提前 + vent 来 + -ive → 防患未然)',
    frequency: 'high',
    collocations: [
      { phrase: 'preventive healthcare', meaning: '预防性医疗保健' },
      { phrase: 'preventive measures', meaning: '预防措施' },
      { phrase: 'preventive screening', meaning: '预防性体检筛查' },
    ],
    examples: [
      {
        sentence: 'Investing in preventive healthcare saves far more money than emergency treatment.',
        translation: '投资预防性医疗保健比事后急诊救治能节省多得多的开支。',
      },
    ],
    derivatives: [
      { word: 'prevent', pos: 'vt.', meaning: '预防，阻止' },
      { word: 'prevention', pos: 'n.', meaning: '预防，防控' },
      { word: 'preventative', pos: 'adj.', meaning: '预防性的（英式常见变体）' },
    ],
    aiExplanation: '政府医疗预算类写作高频论点词：preventive care（治未病）与 curative treatment（事后治疗）形成经典对比。',
  },
  abstain: {
    letterStructure: 'ab · stain (abs- 远离 + tain 握住 → 自我克制远离)',
    frequency: 'low',
    collocations: [
      { phrase: 'abstain from smoking', meaning: '戒烟' },
      { phrase: 'abstain from alcohol', meaning: '戒酒' },
      { phrase: 'abstain from voting', meaning: '投票弃权' },
    ],
    examples: [
      {
        sentence: 'Patients recovering from liver inflammation are advised to abstain from alcohol completely.',
        translation: '处于肝炎康复期的患者被建议彻底戒酒。',
        note: '【高危 vi.】必须搭配介词 from',
      },
    ],
    derivatives: [
      { word: 'abstinence', pos: 'n.', meaning: '戒除，节制' },
      { word: 'abstention', pos: 'n.', meaning: '弃权（投票）' },
    ],
    aiExplanation: '与 comply 一样是典型 vi. 陷阱词，必须接介词 from（abstain from sth./doing sth.），绝不可直接接宾语。',
  },
};

export const BUILTIN_WORDS: WordEntry[] = RAW_BUILTIN_WORDS.map(makeWord);
