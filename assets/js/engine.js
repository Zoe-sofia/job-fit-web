/* ============================================================
   engine.js — 本地规则分析引擎
   输出结构对齐 job-fit@1.4.0 契约：
   技术 30 / 经验 25 / 协作 15 / 方向 30，硬性条件不参与加权。
   双评分口径：
   - overallScore：全部启用维度加权（按已知权重归一化）；任一硬性条件 fail 时以 44 分为上限（只降不升）。
   - unconstrainedScore：同一套全维度加权分，但不施加硬性门槛封顶，因此不受硬性条件失败影响；
     无可用维度时为 null。
   匹配区间（1.4.0 新增）：分数不再是单点，scoreRange 给出 [low, high]；
   confidence 是「证据支撑度」（权重覆盖 + 规则命中 + 字段完整度），
   证据越少区间越宽，并标明「规则匹配提示 ≠ 录用概率」。
   同义词 / 等级（1.4.0 新增）：EQUIV 归并中英写法与行业缩写，LEVELS 比较技能层级；
   英文词按词边界匹配，Java 与 JavaScript 严格区分。
   双视角：同一份证据、同一套分数，按使用者的身份（求职者 / 面试官）产出不同的建议段落。
   视角只影响措辞与建议组织，绝不参与打分。
   所有计算在浏览器内存中完成。
   ============================================================ */
window.OfferFitEngine = (function () {
  'use strict';

  var SKILLS = [
    // 语言
    { n: 'JavaScript', a: ['javascript', 'js'], cat: '语言' },
    { n: 'TypeScript', a: ['typescript', 'ts'], cat: '语言' },
    { n: 'Python', a: ['python'], cat: '语言' },
    { n: 'Java', a: ['java'], cat: '语言' },
    { n: 'Golang', a: ['golang', 'go 语言', 'go语言'], cat: '语言' },
    { n: 'C++', a: ['c++'], cat: '语言' },
    { n: 'C#', a: ['c#', '.net'], cat: '语言' },
    { n: 'PHP', a: ['php'], cat: '语言' },
    { n: 'Ruby', a: ['ruby'], cat: '语言' },
    { n: 'Rust', a: ['rust'], cat: '语言' },
    { n: 'Kotlin', a: ['kotlin'], cat: '语言' },
    { n: 'Swift', a: ['swift'], cat: '语言' },
    { n: 'Shell', a: ['shell', 'bash'], cat: '语言' },
    { n: 'SQL', a: ['sql'], cat: '语言' },

    // 前端
    { n: 'React', a: ['react'], cat: '前端' },
    { n: 'Vue', a: ['vue'], cat: '前端' },
    { n: 'Angular', a: ['angular'], cat: '前端' },
    { n: 'Next.js', a: ['next.js', 'nextjs'], cat: '前端' },
    { n: 'Nuxt', a: ['nuxt'], cat: '前端' },
    { n: 'HTML/CSS', a: ['html', 'css'], cat: '前端' },
    { n: 'Sass/Less', a: ['sass', 'scss', 'less'], cat: '前端' },
    { n: 'Tailwind', a: ['tailwind'], cat: '前端' },
    { n: 'Webpack', a: ['webpack'], cat: '前端' },
    { n: 'Vite', a: ['vite'], cat: '前端' },
    { n: '小程序', a: ['小程序', 'miniprogram'], cat: '前端' },
    { n: 'Flutter', a: ['flutter'], cat: '前端' },
    { n: 'React Native', a: ['react native'], cat: '前端' },
    { n: '微前端', a: ['微前端', 'qiankun'], cat: '前端' },
    { n: '数据可视化', a: ['数据可视化', 'echarts', 'd3.js', 'd3'], cat: '前端' },
    { n: '响应式布局', a: ['响应式', 'responsive'], cat: '前端' },
    { n: '无障碍', a: ['无障碍', 'a11y', 'accessibility'], cat: '前端' },
    { n: 'Three.js', a: ['three.js', 'threejs'], cat: '前端' },

    // 后端
    { n: 'Node.js', a: ['node.js', 'nodejs', 'node'], cat: '后端' },
    { n: 'Spring Boot', a: ['spring boot', 'springboot', 'spring'], cat: '后端' },
    { n: 'Django', a: ['django'], cat: '后端' },
    { n: 'Flask', a: ['flask'], cat: '后端' },
    { n: 'FastAPI', a: ['fastapi'], cat: '后端' },
    { n: 'Express', a: ['express'], cat: '后端' },
    { n: 'NestJS', a: ['nestjs'], cat: '后端' },
    { n: 'gRPC', a: ['grpc'], cat: '后端' },
    { n: 'REST API', a: ['rest', 'restful'], cat: '后端' },
    { n: 'GraphQL', a: ['graphql'], cat: '后端' },
    { n: '微服务', a: ['微服务', 'microservice'], cat: '后端' },
    { n: '消息队列', a: ['消息队列', 'kafka', 'rabbitmq', 'rocketmq'], cat: '后端' },
    { n: '高并发', a: ['高并发'], cat: '后端' },
    { n: '分布式', a: ['分布式'], cat: '后端' },
    { n: '性能优化', a: ['性能优化', '性能调优', '压测'], cat: '后端' },
    { n: '架构设计', a: ['架构设计', '系统设计', '技术方案'], cat: '后端' },

    // 数据 / 存储
    { n: 'MySQL', a: ['mysql'], cat: '数据' },
    { n: 'PostgreSQL', a: ['postgresql', 'postgres', 'pg'], cat: '数据' },
    { n: 'Oracle', a: ['oracle'], cat: '数据' },
    { n: 'MongoDB', a: ['mongodb'], cat: '数据' },
    { n: 'Redis', a: ['redis'], cat: '数据' },
    { n: 'Elasticsearch', a: ['elasticsearch', 'elastic search'], cat: '数据' },
    { n: 'Hive', a: ['hive'], cat: '数据' },
    { n: 'ClickHouse', a: ['clickhouse'], cat: '数据' },
    { n: 'Spark', a: ['spark'], cat: '数据' },
    { n: 'Flink', a: ['flink'], cat: '数据' },
    { n: 'Hadoop', a: ['hadoop'], cat: '数据' },
    { n: '数据库设计', a: ['数据库设计', '数据建模', '表结构设计'], cat: '数据' },
    { n: '分库分表', a: ['分库分表'], cat: '数据' },

    // 云 / 运维
    { n: 'Docker', a: ['docker'], cat: '运维' },
    { n: 'Kubernetes', a: ['kubernetes', 'k8s'], cat: '运维' },
    { n: 'Linux', a: ['linux', 'ubuntu', 'centos'], cat: '运维' },
    { n: 'Nginx', a: ['nginx'], cat: '运维' },
    { n: 'CI/CD', a: ['ci/cd', 'jenkins', 'gitlab ci', '持续集成', '持续交付'], cat: '运维' },
    { n: '云服务', a: ['aws', '阿里云', '腾讯云', 'azure', 'gcp'], cat: '运维' },
    { n: '监控告警', a: ['prometheus', 'grafana', '监控告警', 'zabbix'], cat: '运维' },
    { n: 'Git', a: ['git'], cat: '运维' },

    // 数据 / 业务分析
    { n: '数据分析', a: ['数据分析', '数据洞察', '归因分析'], cat: '分析' },
    { n: '指标体系', a: ['指标体系', '北极星指标'], cat: '分析' },
    { n: 'A/B 测试', a: ['a/b测试', 'ab测试', 'a/b test', 'abtest'], cat: '分析' },
    { n: '用户增长', a: ['用户增长', '增长策略', '拉新'], cat: '分析' },
    { n: '数据仓库', a: ['数据仓库', '数仓'], cat: '分析' },
    { n: 'ETL', a: ['etl', '数据清洗', '数据管道'], cat: '分析' },
    { n: 'BI 工具', a: ['tableau', 'power bi', 'powerbi', 'finebi', '帆软', 'bi报表', 'bi 报表'], cat: '分析' },
    { n: 'Excel', a: ['excel', 'vlookup', '数据透视'], cat: '分析' },
    { n: 'Pandas', a: ['pandas', 'numpy'], cat: '分析' },
    { n: '机器学习', a: ['机器学习', 'machine learning', 'sklearn'], cat: '分析' },
    { n: '深度学习', a: ['深度学习', 'pytorch', 'tensorflow'], cat: '分析' },
    { n: '大模型', a: ['大模型', 'llm', 'gpt', 'prompt 工程', 'prompt工程', 'rag'], cat: '分析' },
    { n: 'NLP', a: ['nlp', '自然语言处理'], cat: '分析' },
    { n: '推荐系统', a: ['推荐系统', '推荐算法'], cat: '分析' },
    { n: '埋点', a: ['埋点', '神策', 'growingio'], cat: '分析' },

    // 产品 / 运营 / 项目
    { n: '需求分析', a: ['需求分析', '需求调研', '需求评审'], cat: '产品' },
    { n: 'PRD', a: ['prd', '需求文档', '产品文档'], cat: '产品' },
    { n: '原型设计', a: ['axure', 'figma', '墨刀', '原型图', '原型设计'], cat: '产品' },
    { n: '项目管理', a: ['项目管理', '项目推进', '项目交付', 'pmp'], cat: '产品' },
    { n: '敏捷开发', a: ['敏捷', 'scrum', '迭代管理'], cat: '产品' },
    { n: '用户研究', a: ['用户研究', '用户访谈', '用户调研'], cat: '产品' },
    { n: '竞品分析', a: ['竞品分析', '行业分析'], cat: '产品' },
    { n: '用户运营', a: ['用户运营', '社群运营', '私域'], cat: '运营', core: false },
    { n: '内容运营', a: ['内容运营', '新媒体', '公众号'], cat: '运营', core: false },
    { n: '活动策划', a: ['活动策划', '活动运营'], cat: '运营', core: false },
    { n: 'SEO/SEM', a: ['seo', 'sem', '信息流投放', '投放优化'], cat: '运营' },
    { n: '转化率优化', a: ['转化率', '留存率', 'gmv'], cat: '运营', core: false },
    { n: '客户成功', a: ['客户成功', '客户维护', '客诉'], cat: '运营', core: false },
    { n: '售前支持', a: ['售前', '方案讲解', '招投标', '投标'], cat: '运营' },

    // 供应链 / 职能
    { n: '生产计划', a: ['生产计划', '排产', '主生产计划', 'mps'], cat: '供应链' },
    { n: '物料计划', a: ['物料计划', 'mrp', '物料需求'], cat: '供应链' },
    { n: '库存管理', a: ['库存管理', '库存周转', '安全库存'], cat: '供应链' },
    { n: '采购管理', a: ['采购', '供应商管理', '询价'], cat: '供应链', core: false },
    { n: '成本控制', a: ['成本控制', '降本', '成本核算'], cat: '供应链' },
    { n: '精益生产', a: ['精益生产', '6s', '六西格玛', 'ie 改善'], cat: '供应链' },
    { n: '质量管理', a: ['质量管理', 'qc', 'qa', 'iso9001'], cat: '供应链' },
    { n: 'ERP 系统', a: ['erp', 'sap', '用友', '金蝶', 'mes'], cat: '供应链' },
    { n: '仓储管理', a: ['仓储管理', '仓库管理', 'wms'], cat: '供应链', core: false },
    { n: '物流管理', a: ['物流管理', '运输管理', '配送管理', 'tms'], cat: '供应链', core: false },
    { n: '财务管理', a: ['财务报表', '预算管理', '成本分析', '总账'], cat: '职能' },
    { n: '人力资源', a: ['人力资源', '招聘', '薪酬绩效', '培训体系'], cat: '职能', core: false },
    { n: '法务合规', a: ['法务', '合规', '合同审核'], cat: '职能', core: false },

    // 软技能
    { n: '跨部门协作', a: ['跨部门', '跨团队', '协同'], cat: '协作' },
    { n: '沟通表达', a: ['沟通', '汇报', '表达'], cat: '协作' },
    { n: '团队管理', a: ['团队管理', '带团队', '小组负责人', '管理团队'], cat: '协作' },
    { n: '推动落地', a: ['推动', '落地', 'owner 意识', 'owner意识'], cat: '协作' },
    { n: '抗压能力', a: ['抗压', '高强度'], cat: '协作' },
    { n: '学习能力', a: ['学习能力', '快速学习', '自学'], cat: '协作' },
    { n: '结果导向', a: ['结果导向', '目标导向', '拿结果'], cat: '协作' }
  ];

  /* ---------------- 同义词 / 技能等价词表 ----------------
     解决的问题：同一个能力被写成不同样子（中英混写、行业缩写、别称），
     规则匹配会把它当成两项不同的要求，命中率被无端低估。
     三条约束：
     1) 只归并「同一能力的不同写法」，不做上下位包含 ——
        「数据分析」不等于「数据仓库」，写了数仓不能算会分析；
     2) 纯英文词一律按词边界匹配：Java 不会命中 JavaScript，
        SQL 不会命中 MySQL —— 这条在 indexOfTerm 里实现，不靠词表自觉；
     3) 真有歧义的缩写（PM / QA）不写进词表，交给 AMBIG 按上下文判定，
        判不出上下文就不计分：宁可不给分，也不乱给分。
  */
  var EQUIV = {
    // 语言 / 框架：中英混写与版本别名
    'JavaScript': ['js', 'es6', 'es2015', 'ecmascript', 'java script'],
    'TypeScript': ['ts'],
    'Java': ['java se', 'javaee', 'java ee', 'jdk'],
    'Python': ['py'],
    'C#': ['.net core', 'dotnet'],
    'SQL': ['t-sql', 'pl/sql'],
    'Vue': ['vue.js', 'vuejs', 'vue3', 'vue2'],
    'React': ['react.js', 'reactjs'],
    'Node.js': ['node js'],
    'Spring Boot': ['springcloud', 'spring cloud'],
    'HTML/CSS': ['h5', 'html5', 'css3'],
    '小程序': ['微信小程序', 'wechat miniprogram'],
    '数据可视化': ['可视化', 'bi 可视化', '看板搭建'],
    '性能优化': ['构建优化', '加载优化', '首屏优化', '打包优化'],

    // 分析 / 数据
    '数据分析': ['data analytics', 'data analysis', '业务分析', '经营分析', '数据洞察'],
    '指标体系': ['kpi', 'okr', '指标拆解', '指标体系建设'],
    'A/B 测试': ['ab test', 'a/b experiment', '对照实验', 'ab实验'],
    '用户增长': ['growth', '增长策略', '拉新留存'],
    '数据仓库': ['data warehouse', '数仓建模', 'dw'],
    'ETL': ['elt', '数据集成', '数据同步'],
    'BI 工具': ['bi', '商业智能', '报表开发', 'bi报表'],
    '机器学习': ['ml', 'machine learning'],
    '深度学习': ['dl', 'deep learning'],
    '大模型': ['aigc', 'genai', '生成式 ai', 'ai 应用'],
    '埋点': ['事件埋点', '数据采集'],

    // 产品 / 项目
    '需求分析': ['business analysis', '需求梳理', '需求拆解'],
    'PRD': ['产品需求文档', '需求规格'],
    '原型设计': ['高保真原型', '交互设计'],
    '项目管理': ['project management', 'pmp', '项目管控', '项目统筹', '项目推进'],
    '敏捷开发': ['agile', 'scrum master', '迭代管理'],
    '竞品分析': ['market research', '竞对分析'],

    // 供应链 / 制造（行业缩写密集区）
    '生产计划': ['production planning', 's&op', '产销协同', '需求计划'],
    '物料计划': ['material planning', 'mrp ii', '物料需求计划'],
    '库存管理': ['inventory management', '库存周转率', '周转天数', '安全库存'],
    '采购管理': ['procurement', 'sourcing', '供应商开发'],
    '成本控制': ['cost control', '降本增效', 'cost down'],
    '精益生产': ['lean', 'lean manufacturing', 'tps', 'ie改善'],
    '质量管理': ['quality management', 'spc', '8d', 'fmea', '质量体系'],
    'ERP 系统': ['erp系统', 'sap mm', 'sap pp', 'oracle erp', '用友u8', '金蝶云'],
    '财务管理': ['finance', 'fp&a', '财务分析'],
    '人力资源': ['hr', 'hrbp', '招聘管理'],

    // 软技能
    '跨部门协作': ['cross-functional', '跨职能', '协同推进'],
    '沟通表达': ['communication', '沟通协调', '表达能力'],
    '团队管理': ['team management', '团队建设', '人员管理'],
    '推动落地': ['执行力', '落地能力', 'owner 意识'],
    '抗压能力': ['stress resistance', '抗压性强'],
    '学习能力': ['self-learning', '快速上手'],
    '结果导向': ['result-oriented', '目标达成']
  };

  // 把等价写法并进技能词表：后续「JD 提取 / 简历证据」都自动覆盖到
  SKILLS.forEach(function (s) {
    var ex = EQUIV[s.n];
    if (!ex) return;
    for (var i = 0; i < ex.length; i++) {
      if (s.a.indexOf(ex[i]) === -1) s.a.push(ex[i]);
    }
  });

  /* 歧义缩写：同一串字母指向不同能力，必须看上下文；判不出来就不计分。
     这也是「PM」不被当成「项目管理」默认命中的原因。 */
  var AMBIG = [
    {
      term: 'pm',
      map: [
        { skill: '项目管理', ctx: ['项目', '交付', '排期', '里程碑', '进度', '预算', '协同', '上线'] },
        { skill: '需求分析', ctx: ['需求', 'prd', '产品', '用户', '原型', '版本'] }
      ]
    }
  ];

  /* 技能层级：只比较「简历与 JD 都明确写出程度」的情况，没写就不比较，
     避免把「没写等级」误判成「等级不够」。 */
  var LEVELS = [
    { v: 4, name: '精通', words: ['精通', '专家级', '深度掌握', 'expert', 'master', 'advanced'] },
    { v: 3, name: '熟练', words: ['熟练', 'proficient', 'strong'] },
    { v: 2, name: '熟悉', words: ['熟悉', '掌握', '会用', 'familiar', 'solid'] },
    { v: 1, name: '了解', words: ['了解', '接触过', '有概念', '入门', 'basic', 'beginner'] }
  ];
  var LEVEL_NAME = { 1: '了解', 2: '熟悉', 3: '熟练', 4: '精通' };

  var SOFT_KEYS = ['跨部门协作', '沟通表达', '团队管理', '推动落地', '抗压能力', '学习能力', '结果导向'];

  var CITIES = ['北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '苏州', '天津', '重庆',
    '长沙', '郑州', '合肥', '青岛', '宁波', '东莞', '佛山', '厦门', '福州', '济南', '大连', '沈阳',
    '无锡', '珠海', '中山', '惠州', '昆明', '南昌', '贵阳', '南宁', '石家庄', '太原', '哈尔滨', '长春',
    '常州', '温州', '嘉兴', '香港', '澳门', '台北'];

  var CTX = ['负责', '参与', '主导', '独立', '开发', '搭建', '设计', '实现', '优化', '维护', '上线', '推动',
    '完成', '撰写', '编写', '管理', '带领', '落地', '重构', '交付', '使用', '基于', '通过', '产出',
    '提升', '降低', '增长', '制定', '统筹', '协调', '跟进', '审核', '分析', '复盘'];

  var TITLE_RE = /([\u4e00-\u9fa5A-Za-z]{2,10}?)(工程师|专员|经理|主管|总监|专家|架构师|分析师|设计师|顾问|助理|研究员)/g;

  /* ---------------- 基础工具 ---------------- */
  function lower(s) { return String(s == null ? '' : s).toLowerCase(); }

  function isAscii(t) { return /^[\x00-\x7F]+$/.test(t); }

  function indexOfTerm(hayLower, term, from) {
    if (!term) return -1;
    var t = isAscii(term) ? term.toLowerCase() : term;
    if (!t) return -1;
    var idx;
    var start = from || 0;
    while ((idx = hayLower.indexOf(t, start)) !== -1) {
      if (!isAscii(t)) return idx;
      var before = idx === 0 ? '' : hayLower.charAt(idx - 1);
      var after = hayLower.charAt(idx + t.length) || '';
      var okB = !/[a-z0-9]/.test(before);
      // 短缩写不能吃进「Node.js / Next.js」这类带点号的技术名：js ≠ Node.js
      if (t.length <= 3 && before === '.') okB = false;
      var okA = !/[a-z0-9]/.test(after);
      if (okB && okA) return idx;
      start = idx + t.length;
    }
    return -1;
  }

  /**
   * 在所有出现位置中优先选择带行为动词的句子作为证据，
   * 避免「岗位名称里出现了关键词」被当成实践经验。
   */
  function bestEvidence(raw, lowerRaw, aliases) {
    var first = null;
    for (var a = 0; a < aliases.length; a++) {
      var from = 0, idx, guard = 0;
      while ((idx = indexOfTerm(lowerRaw, aliases[a], from)) !== -1 && guard < 12) {
        guard++;
        var s = sentenceAt(raw, idx);
        if (!first) first = { sentence: s, at: idx };
        if (hasCtx(s)) return { sentence: s, strong: true, at: idx };
        from = idx + Math.max(1, aliases[a].length);
      }
    }
    return first ? { sentence: first.sentence, strong: false, at: first.at } : null;
  }

  function splitList(s) {
    return String(s == null ? '' : s).split(/[，,、;；\n|\/]+/).map(function (x) { return x.trim(); })
      .filter(function (x) { return x.length > 0 && x.length < 40; });
  }

  function sentenceAt(raw, idx) {
    if (idx < 0) return '';
    var start = 0, end = raw.length, i;
    for (i = idx; i >= 0; i--) { if (/[。！？；\n]/.test(raw.charAt(i))) { start = i + 1; break; } }
    for (i = idx; i < raw.length; i++) { if (/[。！？；\n]/.test(raw.charAt(i))) { end = i; break; } }
    return raw.slice(start, end).replace(/\s+/g, ' ').trim();
  }

  function clip(s, n) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  // 「技能：A、B、C」这类清单行不构成实践证据
  function isListLike(s) {
    if (/^(技能|专业技能|技术栈|技能清单|核心技能|IT技能|计算机技能)[:：]?/.test(s)) return true;
    if ((s.match(/、/g) || []).length >= 3 && s.length < 72) return true;
    return false;
  }

  function hasCtx(s) {
    if (isListLike(s)) return false;
    for (var i = 0; i < CTX.length; i++) { if (s.indexOf(CTX[i]) !== -1) return true; }
    return false;
  }

  function lineAt(raw, idx) {
    var s = raw.lastIndexOf('\n', idx);
    var e = raw.indexOf('\n', idx);
    return raw.slice(s + 1, e === -1 ? raw.length : e);
  }

  /* ---------------- 技能层级：只读「写出来的程度」 ---------------- */
  // 取同一句话里离技能词最近的程度词；技能清单行（「精通 Vue、React…」）
  // 整行共用开头那一个程度词，这是简历里最常见的写法。
  function levelNear(text, idx) {
    if (idx < 0) return 0;
    // 窗口不跨行：下一行的「精通 SQL」不能被算成上一行技能的等级
    var ls = text.lastIndexOf('\n', idx);
    var le = text.indexOf('\n', idx);
    if (le < 0) le = text.length;
    var s = Math.max(ls + 1, idx - 32), e = Math.min(le, idx + 32);
    var win = lower(text.slice(s, e));
    var best = 0, bestDist = 1e9;
    LEVELS.forEach(function (L) {
      L.words.forEach(function (w) {
        var p = win.indexOf(lower(w));
        if (p < 0) return;
        var dist = Math.abs((s + p + w.length) - idx);
        if (dist < bestDist || (dist === bestDist && L.v > best)) { bestDist = dist; best = L.v; }
      });
    });
    if (best) return best;
    var line = lineAt(text, idx);
    if (!isListLike(line)) return 0;
    var lv = 0;
    var ll = lower(line);
    LEVELS.forEach(function (L) {
      L.words.forEach(function (w) { if (ll.indexOf(lower(w)) !== -1 && L.v > lv) lv = L.v; });
    });
    return lv;
  }

  /* ---------------- 歧义缩写：按句子上下文消解 ---------------- */
  function ambigHits(raw, lowerRaw) {
    var out = [];
    AMBIG.forEach(function (a) {
      var from = 0, idx, guard = 0;
      while ((idx = indexOfTerm(lowerRaw, a.term, from)) !== -1 && guard < 6) {
        guard++;
        var sent = lower(sentenceAt(raw, idx));
        for (var i = 0; i < a.map.length; i++) {
          var hitCtx = a.map[i].ctx.some(function (c) { return sent.indexOf(lower(c)) !== -1; });
          if (hitCtx) {
            out.push({ skill: a.map[i].skill, term: a.term, sentence: sentenceAt(raw, idx), at: idx });
            break;
          }
        }
        from = idx + a.term.length;
      }
    });
    return out;
  }

  /* ---------------- 词典匹配 ---------------- */
  function dictEntriesFor(name) {
    var ln = lower(name).replace(/\s+/g, '');
    for (var i = 0; i < SKILLS.length; i++) {
      var s = SKILLS[i];
      if (lower(s.n).replace(/\s+/g, '') === ln) return s;
      for (var j = 0; j < s.a.length; j++) {
        if (s.a[j].replace(/\s+/g, '') === ln) return s;
      }
    }
    // 允许「Vue.js」「React 开发」之类
    for (var k = 0; k < SKILLS.length; k++) {
      if (ln.indexOf(lower(SKILLS[k].n).replace(/\s+/g, '')) !== -1 && ln.length <= SKILLS[k].n.length + 6) return SKILLS[k];
    }
    return null;
  }

  // 用户手写的技能名 → 词典规范名（认不出来就原样保留，仍然参与比较）
  function canonicalSkill(name) {
    var t = String(name == null ? '' : name).trim();
    if (!t) return '';
    var e = dictEntriesFor(t);
    return e ? e.n : t;
  }

  function aliasesOf(name, entry) {
    var a = [];
    if (entry) { a = a.concat(entry.a, [entry.n]); }
    a.push(name);
    var seen = {}, out = [];
    a.forEach(function (x) {
      var k = lower(x);
      if (x && !seen[k]) { seen[k] = 1; out.push(x); }
    });
    return out;
  }

  /* ---------------- 简历事实抽取 ---------------- */
  function mergeIntervals(list) {
    if (!list.length) return [];
    list.sort(function (a, b) { return a[0] - b[0]; });
    var out = [list[0]];
    for (var i = 1; i < list.length; i++) {
      var last = out[out.length - 1];
      if (list[i][0] <= last[1]) last[1] = Math.max(last[1], list[i][1]);
      else out.push(list[i]);
    }
    return out;
  }

  function resumeYears(raw) {
    var now = new Date();
    var nowM = now.getFullYear() * 12 + now.getMonth();
    var re = /(\d{4})\s*[.\-/年]\s*(\d{1,2})(?!\d)\s*月?\s*[-–—~至到]\s*(?:(\d{4})\s*[.\-/年]\s*(\d{1,2})(?!\d)\s*月?|至今|今|现在|present|now)/gi;
    var intervals = [], m;
    while ((m = re.exec(raw)) !== null) {
      var line = lineAt(raw, m.index);
      if (/(教育|学校|大学|学院|学历|就读|毕业|硕士|本科|博士|高中|GPA)/.test(line)) continue;
      var startM = parseInt(m[1], 10) * 12 + (parseInt(m[2], 10) - 1);
      var endM = m[3] ? parseInt(m[3], 10) * 12 + (parseInt(m[4], 10) - 1) : nowM;
      if (endM > startM && startM > 1970 * 12 && endM <= nowM + 12) {
        intervals.push([startM, Math.min(endM, nowM)]);
      }
    }
    var years = 0, span = null;
    if (intervals.length) {
      var merged = mergeIntervals(intervals);
      var total = 0;
      merged.forEach(function (iv) { total += iv[1] - iv[0]; });
      years = total / 12;
      span = { from: merged[0][0], to: merged[merged.length - 1][1] };
    }
    var explicit = 0, mm;
    var rex = /(\d{1,2}(?:\.\d)?)\s*年(?:以上)?(?:的)?(?:工作|从业|相关)?经验/g;
    while ((mm = rex.exec(raw)) !== null) {
      var v = parseFloat(mm[1]);
      if (v > explicit && v < 45) explicit = v;
    }
    years = Math.max(years, explicit);
    if (!years) return { years: null, note: '简历中未识别到可统计的工作年限' };
    var note = '按简历时间区间合并统计约 ' + (Math.round(years * 10) / 10) + ' 年';
    if (explicit && explicit >= years) note = '简历自述约 ' + explicit + ' 年经验';
    return { years: Math.round(years * 10) / 10, note: note };
  }

  var EDU_RANK = { '不限': 0, '大专': 1, '专科': 1, '本科': 2, '学士': 2, '硕士': 3, '研究生': 3, 'MBA': 3, '博士': 4 };
  var EDU_NAME = ['不限', '大专', '本科', '硕士', '博士'];

  function parseEdu(s) {
    var t = String(s || '');
    if (!t.trim()) return null;
    if (t.indexOf('不限') !== -1) return { rank: 0, name: '不限' };
    var best = null;
    Object.keys(EDU_RANK).forEach(function (k) {
      if (t.indexOf(k) !== -1 && (best === null || EDU_RANK[k] > best.rank)) best = { rank: EDU_RANK[k], name: k };
    });
    if (!best) return null;
    if (best.rank === 3 && best.name === '研究生') best.name = '硕士';
    if (best.rank === 2 && best.name === '学士') best.name = '本科';
    if (best.rank === 1 && best.name === '专科') best.name = '大专';
    return best;
  }

  function parseSalary(s) {
    var t = String(s || '').replace(/\s/g, '');
    if (!t || /面议|不限|待定/.test(t)) return null;
    var unit = 1; // 结果统一为 K/月
    var annual = /年|年薪/.test(t) && !/月/.test(t);
    var m = t.match(/(\d+(?:\.\d+)?)\s*[-~—至]\s*(\d+(?:\.\d+)?)(k|K|千|万|w|W)?/);
    var one = t.match(/(\d+(?:\.\d+)?)\s*(k|K|千|万|w|W)(?:以上|\+)?/);
    var lo, hi, u;
    if (m) { lo = parseFloat(m[1]); hi = parseFloat(m[2]); u = m[3] || ''; }
    else if (one) { lo = hi = parseFloat(one[1]); u = one[2]; }
    else {
      var plain = t.match(/(\d{4,6})/);
      if (!plain) return null;
      lo = hi = parseFloat(plain[1]); u = '元';
    }
    if (u === '万' || u === 'w' || u === 'W') { lo *= 10; hi *= 10; unit = 1; }
    else if (u === '元') { lo /= 1000; hi /= 1000; }
    else if (annual) { unit = 1; }
    if (annual) { lo = lo / 12; hi = hi / 12; }
    if (hi < lo) { var tmp = lo; lo = hi; hi = tmp; }
    if (hi > 1000) { lo /= 1000; hi /= 1000; } // 元/月 未带单位
    return { min: Math.round(lo * 10) / 10, max: Math.round(hi * 10) / 10 };
  }

  function parseYearsRange(s) {
    var t = String(s || '');
    if (!t.trim()) return null;
    if (/不限|无要求|应届|在校/.test(t)) return { min: 0, max: null, raw: t };
    var m = t.match(/(\d{1,2}(?:\.\d)?)\s*[-~—至]\s*(\d{1,2}(?:\.\d)?)\s*年/);
    if (m) return { min: parseFloat(m[1]), max: parseFloat(m[2]), raw: t };
    var a = t.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上|\+|及以上)/);
    if (a) return { min: parseFloat(a[1]), max: null, raw: t };
    var b = t.match(/(\d{1,2})\s*[-~—至]\s*(\d{1,2})\s*年/);
    if (b) return { min: parseFloat(b[1]), max: parseFloat(b[2]), raw: t };
    var c = t.match(/(\d{1,2})\s*年/);
    if (c) return { min: parseFloat(c[1]), max: null, raw: t };
    return null;
  }

  function findCity(s) {
    var t = String(s || '');
    for (var i = 0; i < CITIES.length; i++) { if (t.indexOf(CITIES[i]) !== -1) return CITIES[i]; }
    return null;
  }

  function resumeCity(raw, prefCity) {
    if (prefCity && prefCity.trim()) {
      var p = findCity(prefCity) || prefCity.trim();
      return { city: p, source: '期望城市' };
    }
    var m = String(raw).match(/(现居|现住|所在地|期望城市|期望工作地|意向城市|居住地|所在城市)\s*[:：]?\s*([^\n，。;；|]{2,14})/);
    if (m) {
      var c = findCity(m[2]);
      if (c) return { city: c, source: m[1] };
    }
    var c2 = findCity(raw.slice(0, 400));
    if (c2) return { city: c2, source: '简历首段' };
    return { city: null, source: '' };
  }

  function resumeEdu(raw) {
    var best = null;
    var scan = String(raw);
    for (var i = 0; i < 2; i++) {
      var s = scan;
      if (i === 1) break;
      Object.keys(EDU_RANK).forEach(function (k) {
        if (k === '不限' || k === 'MBA') return;
        if (s.indexOf(k) !== -1 && (best === null || EDU_RANK[k] > best.rank)) best = { rank: EDU_RANK[k], name: k };
      });
    }
    if (!best) return null;
    if (best.rank === 2) best.name = '本科';
    if (best.rank === 3) best.name = '硕士';
    if (best.rank === 1) best.name = '大专';
    if (best.rank === 4) best.name = '博士';
    return best;
  }

  /* ---------------- 技能矩阵 ----------------
     ov（可选）：用户在「简历解析结果」里手动改过的内容
       ov.skills     用户确认具备（简历原文没写清楚的）
       ov.skillsOff  用户确认不具备（按缺失处理）
     手动修正只覆盖判定结果，不改简历原文，也不编造证据。 */
  function buildSkills(job, resumeRaw, ov) {
    ov = ov || {};
    var addSet = {}, offSet = {};
    (ov.skills || []).forEach(function (n) {
      var k = canonicalSkill(n);
      if (k) addSet[lower(k).replace(/\s+/g, '')] = 1;
    });
    (ov.skillsOff || []).forEach(function (n) {
      var k = canonicalSkill(n);
      if (k) offSet[lower(k).replace(/\s+/g, '')] = 1;
    });

    var jdRaw = String(job.description || '');
    var jdLower = lower(jdRaw);
    var resumeLower = lower(resumeRaw);
    var picked = [], seen = {};

    function push(name, source, entry) {
      var key = lower(entry ? entry.n : name).replace(/\s+/g, '');
      if (!key || seen[key]) return;
      seen[key] = 1;
      picked.push({ name: entry ? entry.n : name, entry: entry || null, source: source });
    }

    splitList(job.skillsRequired).forEach(function (n) { push(n, '筛选条件', dictEntriesFor(n)); });

    var jdHits = [];
    SKILLS.forEach(function (s) {
      if (s.core === false) return;
      if (SOFT_KEYS.indexOf(s.n) !== -1) return;
      var hit = -1;
      for (var i = 0; i < s.a.length; i++) { hit = indexOfTerm(jdLower, s.a[i]); if (hit >= 0) break; }
      if (hit < 0) hit = indexOfTerm(jdLower, s.n);
      if (hit >= 0) jdHits.push({ s: s, at: hit });
    });
    // 歧义缩写按上下文补一次（PM → 项目管理 / 需求分析）
    ambigHits(jdRaw, jdLower).forEach(function (a) {
      var entry = dictEntriesFor(a.skill);
      if (!entry) return;
      if (!jdHits.some(function (h) { return h.s.n === entry.n; })) jdHits.push({ s: entry, at: a.at });
    });
    jdHits.sort(function (a, b) { return a.at - b.at; });
    jdHits.slice(0, 18).forEach(function (h) { push(h.s.n, 'JD 提取', h.s); });

    var ambResume = ambigHits(resumeRaw, resumeLower);

    var items = picked.slice(0, 24).map(function (p) {
      var key = lower(p.name).replace(/\s+/g, '');
      var aliases = aliasesOf(p.name, p.entry);

      // JD 侧层级：只看 JD 原文里该技能附近写的程度词
      var jdAt = -1;
      for (var i = 0; i < aliases.length && jdAt < 0; i++) jdAt = indexOfTerm(jdLower, aliases[i]);
      var jdLevel = jdAt >= 0 ? levelNear(jdRaw, jdAt) : 0;

      var hit = bestEvidence(resumeRaw, resumeLower, aliases);
      var fromAmbig = '';
      if (!hit) {
        for (var j = 0; j < ambResume.length; j++) {
          if (ambResume[j].skill !== p.name) continue;
          hit = { sentence: ambResume[j].sentence, strong: hasCtx(ambResume[j].sentence), at: ambResume[j].at };
          fromAmbig = ambResume[j].term.toUpperCase();
          break;
        }
      }

      var row = {
        name: p.name,
        status: 'missing',
        evidence: '',
        note: '简历中未检索到该技能关键词',
        source: p.source,
        jdLevel: jdLevel,
        resLevel: 0,
        level: ''
      };

      if (hit) {
        row.resLevel = levelNear(resumeRaw, hit.at);
        row.status = hit.strong ? 'matched' : 'partial';
        row.evidence = clip(hit.sentence, 96);
        row.note = hit.strong ? '有使用场景描述' : '仅出现关键词，缺少实践上下文';
        if (fromAmbig) row.note += '（简历写的是缩写 ' + fromAmbig + '，已按上下文对齐）';
        if (jdLevel && row.resLevel) {
          var gap = jdLevel - row.resLevel;
          if (gap >= 2) {
            row.status = 'partial';
            row.level = LEVEL_NAME[row.resLevel] + ' / 要求' + LEVEL_NAME[jdLevel];
            row.note += '；层级差 ' + gap + ' 级：JD 要求' + LEVEL_NAME[jdLevel] + '，简历体现为' + LEVEL_NAME[row.resLevel];
          } else if (gap === 1) {
            row.level = LEVEL_NAME[row.resLevel] + ' / 要求' + LEVEL_NAME[jdLevel];
            row.note += '；层级略低：JD 要求' + LEVEL_NAME[jdLevel] + '，简历为' + LEVEL_NAME[row.resLevel] + '，可在面试中补齐';
          } else {
            row.level = LEVEL_NAME[row.resLevel] + (jdLevel ? ' / 要求' + LEVEL_NAME[jdLevel] : '');
            row.note += '；层级达标（' + LEVEL_NAME[row.resLevel] + '）';
          }
        } else if (row.resLevel) {
          row.level = LEVEL_NAME[row.resLevel];
        } else if (jdLevel) {
          row.level = '要求' + LEVEL_NAME[jdLevel];
        }
      }

      // 手动修正优先级最高：用户说的算，但要留痕
      if (addSet[key]) {
        if (row.status === 'missing') {
          row.status = 'matched';
          row.evidence = '你手动确认具备该技能（简历原文未提取到直接描述）';
          row.note = '手动补充：按你的确认计入，建议在简历里补一条带结果的证据';
          row.manual = true;
        } else {
          row.manual = true;
          row.note += '；已按你的确认视为具备';
        }
      }
      if (offSet[key]) {
        row.status = 'missing';
        row.evidence = '';
        row.note = '你手动移除：按不具备处理';
        row.manual = true;
        row.level = '';
      }
      return row;
    });
    return items;
  }

  /* ---------------- 职业方向 ---------------- */
  function bigrams(s) {
    var t = String(s || '').replace(/[\s·、,，/（）()\-—|]/g, '');
    var out = [];
    for (var i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
    return out;
  }

  function titleSim(a, b) {
    var A = bigrams(a), B = bigrams(b);
    if (!A.length || !B.length) return 0;
    var set = {}, hit = 0;
    B.forEach(function (x) { set[x] = 1; });
    A.forEach(function (x) { if (set[x]) hit++; });
    return hit / Math.max(A.length, B.length);
  }

  var TITLE_SUFFIX = /(高级|资深|初级|中级|首席|实习|senior|junior|sr\.?|jr\.?|lead)/gi;
  var ROLE_SUFFIX = /(工程师|专员|经理|主管|总监|专家|架构师|分析师|设计师|顾问|研究员|实习生|助理)$/;

  function cleanTitle(t) {
    return String(t || '').replace(TITLE_SUFFIX, '').replace(ROLE_SUFFIX, '').trim();
  }

  function resumeTitles(raw) {
    var out = [], set = {}, m;
    TITLE_RE.lastIndex = 0;
    while ((m = TITLE_RE.exec(raw)) !== null && out.length < 14) {
      var t = (m[1] + m[2]).trim();
      if (t.length < 3 || set[t]) continue;
      set[t] = 1;
      out.push(t);
    }
    return out;
  }

  /* ---------------- 双评分口径：常量与工具 ---------------- */
  // 硬性条件未通过时的匹配度上限（只降不升：取 min(加权分, 44)）
  var HARD_FAIL_SCORE = 44;

  var CONTRACT_VERSION = 'job-fit@1.4.0';

  // 视角元信息：UI 的选项文案与报告抬头都以这里为准
  var PERSPECTIVES = [
    {
      key: 'candidate',
      label: '求职者视角',
      optionLabel: '我是求职者',
      optionHint: '看优势、差距、改简历与投递',
      desc: '面向投递决策：重点给出匹配优势、能力差距、简历优化方向、投递与面试准备建议。'
    },
    {
      key: 'interviewer',
      label: '面试官视角',
      optionLabel: '我是面试官',
      optionHint: '看胜任度、证据、风险与提问',
      desc: '面向筛选决策：重点给出候选人胜任度、岗位匹配证据、风险点与面试提问建议。'
    }
  ];

  function normPerspective(p) {
    var k = String(p || '');
    return k === 'interviewer' ? 'interviewer' : 'candidate';
  }

  function perspectiveMeta(p) {
    var k = normPerspective(p);
    for (var i = 0; i < PERSPECTIVES.length; i++) {
      if (PERSPECTIVES[i].key === k) return PERSPECTIVES[i];
    }
    return PERSPECTIVES[0];
  }

  function clampScore(v) {
    v = Number(v);
    if (!isFinite(v)) return 0;
    return Math.max(0, Math.min(100, v));
  }

  // 「不考虑硬性条件约束的综合评分」：全部启用维度按已知权重归一化，
  // 只是不施加硬性门槛的封顶 —— 因此天然不受硬性条件失败影响。
  function unconstrainedOf(dims) {
    var sum = 0, w = 0, incKeys = [], incLabels = [];
    (dims || []).forEach(function (d) {
      if (!d) return;
      var wt = Number(d.weight) || 0;
      if (d.score == null || wt <= 0) return;
      sum += Number(d.score) * wt;
      w += wt;
      incKeys.push(d.key);
      incLabels.push(d.label || d.key);
    });
    return {
      score: w > 0 ? Math.round(clampScore(sum / w)) : null,
      includedKeys: incKeys,
      includedLabels: incLabels,
      excludedKeys: [],
      effectiveWeight: Math.round(w * 10) / 10
    };
  }

  // 硬性条件以本地规则为准：模型只负责措辞，不负责认定「门槛过没过」（契约第七节）。
  // 本地有判定就直接用本地；本地为空时才退回模型给的列表，避免「模型漏判 → 封顶形同虚设」。
  function resolveHardConstraints(localList, apiList) {
    function pick(list) {
      var out = [];
      (Array.isArray(list) ? list : []).forEach(function (h) {
        if (!h || typeof h !== 'object') return;
        if (!STATUS[h.status]) return;
        out.push({ label: String(h.label || '条件'), status: h.status, note: String(h.note || '') });
      });
      return out;
    }
    var local = pick(localList);
    return local.length ? local : pick(apiList);
  }

  /* ---------------- 置信度与匹配区间 ----------------
     confidence 回答的是「这个分数有多少证据支撑」，不是「模型有多自信」。
     三组来源：维度权重覆盖、规则命中数量（技能项 / 带证据项）、
     JD 与简历的字段完整度。任一来源缺失都会降低置信度并放宽匹配区间。
     区间 = 单点分 ± 不确定度：证据越少，区间越宽，用来提醒「别把 1 分当成定论」。 */
  var CONF_LEVELS = {
    high: { key: 'high', label: '高置信度', tone: 'ok', desc: '关键字段基本齐全，区间较窄' },
    medium: { key: 'medium', label: '中置信度', tone: 'warn', desc: '部分字段或要求缺失，区间已放宽' },
    low: { key: 'low', label: '低置信度', tone: 'bad', desc: '规则命中少或信息缺失较多，结果只作方向参考' }
  };

  function confidenceOf(ctx) {
    ctx = ctx || {};
    var job = ctx.job || {};
    var dims = ctx.dims || [];
    var scored = dims.filter(function (d) { return d && d.score != null; }).length;
    var total = Number(ctx.total) || 0;
    var matched = Number(ctx.matched) || 0;
    var wKnown = Number(ctx.wKnown) || 0;
    var desc = String(job.description || '');
    var jdHasReq = /要求|任职|资格|职责|工作内容|你将/.test(desc);
    var jdYears = ctx.jdYears || null;
    var jdEdu = ctx.jdEdu || null;

    // 权重合计 100：缺哪一项，就从置信度里扣掉对应的份额
    var checks = [
      { ok: wKnown >= 99, w: 16, miss: '有维度缺少可评分的证据（权重覆盖 ' + Math.round(wKnown) + '%）' },
      { ok: scored >= 3, w: 10, miss: '只有 ' + scored + ' 个维度能评分' },
      { ok: total >= 6, w: 16, miss: 'JD 可拆解的技能要求只有 ' + total + ' 项，规则命中面偏窄' },
      { ok: total > 0 && matched >= 2 && (matched / Math.max(1, total)) >= 0.6, w: 14,
        miss: '带实践证据的技能只有 ' + matched + '/' + total + ' 项（覆盖 ' + Math.round(matched / Math.max(1, total) * 100) + '%，未过 60% 线）' },
      { ok: jdHasReq, w: 10, miss: 'JD 未包含「任职要求」段落，需求侧信息不完整' },
      { ok: !!jdYears, w: 8, miss: 'JD 未写明经验年限' },
      { ok: !!jdEdu, w: 6, miss: 'JD 未标注学历要求' },
      { ok: !!(job.skillsRequired && String(job.skillsRequired).trim()), w: 4, miss: '未填写「技能筛选」列表' },
      { ok: ctx.years != null, w: 8, miss: '简历未识别到工作年限' },
      { ok: !!ctx.edu, w: 4, miss: '简历未识别到学历' },
      { ok: !!(ctx.city && ctx.city.city), w: 4, miss: '简历未识别到所在城市' }
    ];
    var score = 0, reasons = [];
    checks.forEach(function (c) { if (c.ok) score += c.w; else reasons.push(c.miss); });
    score = Math.max(0, Math.min(100, score));

    var level = score >= 82 ? CONF_LEVELS.high : (score >= 58 ? CONF_LEVELS.medium : CONF_LEVELS.low);
    // 不确定度：证据满 → ±4；证据极缺 → ±22，向上取整避免出现「±8.4」这类数字
    var width = Math.round(Math.max(4, Math.min(22, 4 + (100 - score) * 0.19)));

    return {
      score: score,
      level: level.key,
      label: level.label,
      tone: level.tone,
      desc: level.desc,
      weightCoverage: Math.round(wKnown),
      reasons: reasons,
      width: width
    };
  }

  // 匹配区间：以单点分为中心，按不确定度向两侧展开；硬性条件封顶时上界不超过封顶值
  function rangeOf(overall, width, capApplied) {
    var w = Math.max(0, Number(width) || 0);
    var score = Number(overall) || 0;
    var low = Math.round(Math.max(0, score - w));
    var high = Math.round(Math.min(100, score + w));
    if (capApplied) high = Math.min(high, HARD_FAIL_SCORE);
    if (low > score) low = Math.round(score);
    if (high < score) high = Math.round(score);
    return { low: low, high: high, width: Math.round(w) };
  }

  /* ---------------- 双视角建议 ----------------
     视角只改变「怎么讲」，不改变「多少分」：
     分数、维度、硬性条件、技能矩阵全部在视角之前算完，这里只读取结果做组织。 */

  function pvItem(text, tag, note) {
    return { text: String(text || ''), tag: String(tag || ''), note: String(note || '') };
  }

  function pvSection(key, title, hint, items) {
    return {
      key: key,
      title: title,
      hint: hint || '',
      items: (items || []).filter(function (x) { return x && x.text; })
    };
  }

  function moneyRange(p) { return p ? (p.min + '–' + p.max + 'K') : ''; }

  function skillNames(list, n) {
    return (list || []).slice(0, n || 3).map(function (s) { return s.name; });
  }

  function hasHardLabel(list, label) {
    return (list || []).some(function (h) { return h.label === label; });
  }

  function joinedOr(list, fallback) {
    return list && list.length ? list.join('、') : (fallback || '');
  }

  /* ---------- 求职者视角：投不投、怎么改、面试怎么答 ---------- */
  function candidateView(c) {
    var meta = perspectiveMeta('candidate');
    var matchedSkills = c.skills.filter(function (s) { return s.status === 'matched'; });
    var partialSkills = c.partialList || [];
    var missing = c.missing || [];
    var topMissing = skillNames(missing, 3);
    var failLabels = c.failed.map(function (f) { return f.label; });

    /* 1. 匹配优势 */
    var adv = [];
    matchedSkills.slice(0, 3).forEach(function (s) {
      adv.push(pvItem('「' + s.name + '」有可引用的实践证据', '强证据', clip(s.evidence || '简历原文中有对应描述', 90)));
    });
    if (c.expScore != null && c.expScore >= 78 && c.jdYears && c.years != null) {
      adv.push(pvItem('经验年限落在岗位区间内', '年限达标',
        '简历约 ' + c.years + ' 年，岗位要求 ' + (c.jdYears.raw || (c.jdYears.min + ' 年以上')) + '。'));
    }
    if (c.bestSim >= 0.5 && c.bestTitle) {
      adv.push(pvItem('既往头衔与目标岗位同属一个职能序列', '方向一致',
        '简历「' + c.bestTitle + '」→ 岗位「' + (c.job.jobTitle || '目标岗位') + '」，转岗成本低。'));
    }
    if (c.industryMatch === 1) {
      adv.push(pvItem('具备岗位所在行业的背景', '行业对口', '简历中出现「' + c.job.industry + '」相关关键词。'));
    }
    if (!adv.length) {
      adv.push(pvItem('暂未找到可直接引用的强证据', '待补',
        '先把项目里的「场景 / 你的动作 / 结果数字」写清楚，再回来看匹配度。'));
    }

    /* 2. 能力差距：门槛 → 缺失 → 半匹配 → 待确认 */
    var gaps = [];
    c.failed.forEach(function (f) {
      gaps.push(pvItem('硬门槛未通过：' + f.label, '门槛', f.note));
    });
    missing.slice(0, 3).forEach(function (s, i) {
      gaps.push(pvItem('缺少「' + s.name + '」的证据', '缺口', i === 0
        ? 'JD 有要求但简历未出现；有相关经历就补一条带结果的证据，确实没有就用可迁移能力说明，不要虚构。'
        : '同为 JD 明确要求，按岗位要求的先后顺序依次补。'));
    });
    if (partialSkills.length) {
      gaps.push(pvItem('「' + skillNames(partialSkills, 4).join('」「') + '」只有关键词，没有使用场景', '半匹配',
        '这类写法在初筛里约等于「只听过」，面试官会直接判定为不了解；至少挑 1–2 项补成项目里的句子。'));
    }
    c.flagged.forEach(function (f) {
      gaps.push(pvItem('需要确认：' + f.label, '待确认', f.note));
    });
    if (!gaps.length) {
      gaps.push(pvItem('未发现显著能力缺口', '良好', '接下来把精力放在项目深度与业务结果的表达上。'));
    }

    /* 3. 简历优化方向 */
    var rs = [];
    if (failLabels.length) {
      rs.push(pvItem('门槛项不要指望靠措辞绕过', '先处理',
        '把简历能证明的部分写到最清楚即可；' + joinedOr(failLabels) + '属于规则门槛，改简历不解决，要靠内推或换岗位。'));
    }
    if (missing.length) {
      rs.push(pvItem('把「' + skillNames(missing, 3).join('」「') + '」从「没提到」变成「有证据」', '优先',
        '写法：在 X 项目中用这些技能做了 Y，结果是 Z（带一个数字）。没有真实经历就跳过，不要编。'));
    }
    if (partialSkills.length) {
      rs.push(pvItem('把只在技能栏出现的项移到项目段落', '优先',
        '涉及：' + skillNames(partialSkills, 4).join('、') + '。技能清单里的名词不构成证据。'));
    }
    if (c.total && c.coverage < 0.7) {
      rs.push(pvItem('按 JD 顺序重排技能栏与项目顺序', '建议',
        '把岗位最靠前的 3 项要求放到最显眼位置，提升初筛关键词命中率（当前覆盖 ' +
        Math.round(c.coverage * 100) + '%）。'));
    }
    rs.push(pvItem('替换泛化表述', '建议',
      '「负责相关工作」→「负责 X 系统的 Y 模块，指标从 A 到 B」；每条经历至少留一个可核对的数字。'));
    rs = rs.slice(0, 5);

    /* 4. 投递建议 */
    var ap = [];
    if (c.confLevel === 'low') {
      ap.push(pvItem('先补信息再看分：当前是低置信度', '信息不足',
        '匹配区间 ' + c.rangeText + '，说明结论还不够稳。把简历的年限 / 学历 / 技能写清楚，或补全 JD 的任职要求，再跑一次决定投不投。'));
    }
    if (failLabels.length) {
      ap.push(pvItem('不要把它当作主投岗位', '策略',
        '先解决 ' + joinedOr(failLabels) + '；本岗位可尝试内推或直接沟通，确认是否可放宽，否则优先投门槛相近的。'));
    } else if (c.verdict === 'strong') {
      ap.push(pvItem('优先投递，尽量 24 小时内发出', '优先', '同时找内推加速：这类岗位简历量大，早投早筛。'));
    } else if (c.verdict === 'good') {
      ap.push(pvItem('补强后立刻投', '可投',
        '先补 ' + (topMissing.length ? '「' + topMissing.join('」「') + '」' : '项目量化描述') + ' 的证据，避免初筛被关键词刷掉。'));
    } else if (c.verdict === 'moderate') {
      ap.push(pvItem('谨慎投，先改简历', '谨慎', '缺口明显，改简历的收益大于立刻硬投；改完重新跑一次再决定。'));
    } else {
      ap.push(pvItem('暂不作为主投目标', '暂缓', '能力面差距较大，先补核心技能，或换门槛与方向更接近的岗位。'));
    }
    if (c.unconstrained != null && failLabels.length && c.unconstrained >= 60) {
      ap.push(pvItem('能力面够得上，值得争取一次沟通', '机会',
        '不考虑门槛时综合 ' + c.unconstrained + ' 分。适合走内推、求职信或 HR 直聊，把「能力够」这件事说清楚。'));
    }
    if (c.jobPay) {
      ap.push(pvItem('薪资口径：岗位 ' + moneyRange(c.jobPay),
        c.prefTarget ? '谈薪' : '薪资',
        c.prefTarget
          ? ('你的期望 ' + c.prefTarget + 'K，' + (c.jobPay.max >= c.prefTarget * 0.95
            ? '区间可覆盖，谈薪时按上限靠。' : '上限偏低，谈薪空间有限，可把总包与其他福利一起谈。'))
          : '填写「期望月薪」后可以得到更准的薪资匹配判断。'));
    }
    if (c.flagged.length) {
      ap.push(pvItem('提前准备可解释项', '沟通',
        '涉及：' + c.flagged.map(function (f) { return f.label; }).join('、') +
        '。主动给出方案（到岗时间、薪资弹性、异地安排），比等对方问更好。'));
    }
    if (!c.job.sourceUrl || !c.job.legalEntity) {
      ap.push(pvItem('投递前核实招聘主体', '风控',
        '补齐来源链接与法人信息；外包 / 派遣岗位要先确认劳动关系归属。'));
    }
    ap = ap.slice(0, 5);

    /* 5. 面试准备 */
    var pp = [];
    matchedSkills.slice(0, 2).forEach(function (s) {
      pp.push(pvItem('准备「' + s.name + '」的 2 分钟案例', '必答',
        '结构：背景 → 你的动作 → 结果数字 → 复盘。可引用的简历证据：' + clip(s.evidence || s.name, 80)));
    });
    if (missing.length) {
      pp.push(pvItem('预设「不熟 ' + missing[0].name + ' 怎么上手」的回答', '防守',
        '给学习路径与替代经验（同类技术、相邻问题），不要说「我可以学」就结束。'));
    }
    if (partialSkills.length) {
      pp.push(pvItem('把「' + partialSkills[0].name + '」讲到能落地', '补强',
        '面试官一定会追问：哪个项目、你负责哪部分、最难的问题是什么。答不出细节会被判为「只了解」。'));
    }
    if (c.bestSim < 0.5) {
      pp.push(pvItem('准备转岗 / 跨行的动机说明', '动机',
        '讲清能力迁移路径与已做的准备，别只说「想试试」。'));
    }
    if (c.softInJd && c.softInJd.length) {
      pp.push(pvItem('准备一个「' + c.softInJd[0].n + '」的具体例子', '软技能',
        'JD 明确提到这一点；用一件有阻力、有你推动、有结果的事回答。'));
    }
    pp.push(pvItem('准备 2 个反问', '反问',
      '团队当前最急需解决的问题、这个岗位半年内的成功标准——两个问题都能试探岗位真实需求。'));
    pp = pp.slice(0, 6);

    /* 结论抬头 */
    var badge, headline;
    if (failLabels.length) {
      badge = { tone: 'weak', label: '先解决门槛' };
      headline = '门槛卡在「' + joinedOr(failLabels) + '」：' +
        (c.unconstrained != null ? '能力面 ' + c.unconstrained + ' 分，' : '') +
        '走常规初筛大概率被筛掉，但值得换一条路径争取。';
    } else if (c.verdict === 'strong') {
      badge = { tone: 'strong', label: '优先投递' };
      headline = '能力与门槛都过关，属于优先投递区间；接下来比的是投递速度与表达质量。';
    } else if (c.verdict === 'good') {
      badge = { tone: 'good', label: '补强后投递' };
      headline = '整体匹配良好' +
        (topMissing.length ? '，补上「' + topMissing.slice(0, 2).join('」「') + '」的证据会更稳。' : '，可直接投递。');
    } else if (c.verdict === 'moderate') {
      badge = { tone: 'moderate', label: '谨慎投递' };
      headline = '能力面存在明显缺口，改简历的收益大于立刻硬投；先补最关键的 1–2 项。';
    } else {
      badge = { tone: 'poor', label: '暂缓投递' };
      headline = '当前简历与岗位要求差距较大，建议先补核心能力，或换一个方向更接近的岗位。';
    }

    // 视角摘要只说「先做什么」，门槛/缺口的具体名字已在 headline 与下方清单里，不重复
    var summary = failLabels.length
      ? '先解决这个门槛，再谈措辞优化；下面按改动收益从大到小排列。'
      : (topMissing.length
        ? '缺口集中在「' + topMissing.slice(0, 2).join('」「') + '」，补它们的证据比改措辞更有效；下面按收益从大到小排列。'
        : '核心要求已覆盖，重点是把成果写具体；下面按收益从大到小排列。');

    return {
      role: 'candidate',
      roleLabel: meta.label,
      badge: badge,
      headline: headline,
      summary: summary,
      sections: [
        pvSection('advantages', '匹配优势', '面试和简历里优先讲的点', adv),
        pvSection('gaps', '能力差距', '按影响从大到小排列', gaps),
        pvSection('resume', '简历优化方向', '按「改了收益最大」排序', rs),
        pvSection('apply', '投递建议', '投不投、怎么投、怎么谈', ap),
        pvSection('prep', '面试准备建议', '把证据讲成故事', pp)
      ]
    };
  }

  /* ---------- 面试官视角：胜任度、证据、风险、提问 ---------- */
  function interviewerView(c) {
    var meta = perspectiveMeta('interviewer');
    var matchedSkills = c.skills.filter(function (s) { return s.status === 'matched'; });
    var partialSkills = c.partialList || [];
    var missing = c.missing || [];
    var failLabels = c.failed.map(function (f) { return f.label; });
    var flagLabels = c.flagged.map(function (f) { return f.label; });

    /* 1. 岗位匹配证据 */
    var ev = [];
    (c.fitPoints || []).slice(0, 4).forEach(function (f) {
      ev.push(pvItem('JD：' + clip(f.req, 88), '已对齐', '简历：' + clip(f.ev, 96)));
    });
    var used = {};
    (c.fitPoints || []).forEach(function (f) { used[f.req] = 1; });
    matchedSkills.slice(0, 3).forEach(function (s) {
      if (ev.length >= 5) return;
      ev.push(pvItem('要求项「' + s.name + '」', '有实践', clip(s.evidence || '简历中有对应描述', 96)));
    });
    if (c.years != null && c.jdYears) {
      ev.push(pvItem('经验年限：约 ' + c.years + ' 年', '可核对',
        '岗位要求 ' + (c.jdYears.raw || (c.jdYears.min + ' 年以上')) + '。'));
    }
    if (!ev.length) {
      ev.push(pvItem('缺乏可核对的匹配证据', '信息不足',
        '简历未提供与 JD 要求对应的具体经历，建议先做一轮电话初筛确认。'));
    }

    /* 2. 风险点 */
    var rk = [];
    if (c.confLevel === 'low') {
      rk.push(pvItem('信息不足，结论置信度低（匹配区间 ' + c.rangeText + '）', '中影响',
        '简历或 JD 的关键字段缺失，建议先补齐再判断，避免用半份信息做筛选决定。'));
    }
    c.failed.forEach(function (f) {
      rk.push(pvItem('硬门槛不满足：' + f.label, '高影响', f.note));
    });
    c.flagged.forEach(function (f) {
      rk.push(pvItem('需确认：' + f.label, '中影响', f.note));
    });
    if (partialSkills.length) {
      rk.push(pvItem('「' + skillNames(partialSkills, 4).join('」「') + '」仅关键词，无场景', '中影响',
        '简历只列了名词，无法判断深度；需面试验证，可能只是「听过」。'));
    }
    if (c.expScore != null && c.expScore <= 70 && c.years != null && c.jdYears && c.years > (c.jdYears.max || 0) + 4) {
      rk.push(pvItem('资历高于岗位区间', '中影响',
        '经验约 ' + c.years + ' 年，可能带来职级 / 薪资预期落差与留存风险。'));
    }
    if (c.total > 14) {
      rk.push(pvItem('JD 要求项过多（' + c.total + ' 项）', '低影响',
        '存在一人多岗或 JD 与实际工作不符的可能，建议面试时核对真实职责边界。'));
    }
    if (!c.job.sourceUrl && !c.job.legalEntity) {
      rk.push(pvItem('岗位信息不完整', '低影响',
        '缺少来源链接与招聘主体，建议先核实岗位与劳动关系归属，再进入面试流程。'));
    }
    if (!rk.length) {
      rk.push(pvItem('未识别到显著风险', '低影响', '仍建议在面试中核对职责边界与团队实际情况。'));
    }

    /* 3. 面试提问建议 */
    var qs = [];
    missing.slice(0, 2).forEach(function (s) {
      qs.push(pvItem('岗位要用「' + s.name + '」，请讲一次你从零上手陌生技术的经历：当时缺什么、多久能独立产出？',
        '验证缺口', '观察点：学习路径是否具体、有无可验证产出；对应简历缺口「' + s.name + '」。'));
    });
    partialSkills.slice(0, 2).forEach(function (s) {
      qs.push(pvItem('简历写到「' + s.name + '」，请说明具体在哪个项目、你负责哪部分、最难的问题是什么？',
        '验证深度', '观察点：能否说出细节与取舍；只背概念则记为「仅了解」。'));
    });
    if (c.bestTitle) {
      qs.push(pvItem('在「' + c.bestTitle + '」这段经历里，你是主导还是参与？团队多少人、哪些决策由你做？',
        '确认职责', '观察点：区分个人贡献与团队成果，避免把团队成绩算成个人成绩。'));
    }
    if (c.bestSim < 0.6) {
      qs.push(pvItem('从「' + (c.bestTitle || '过往方向') + '」转到「' + (c.job.jobTitle || '本岗位') + '」，哪些能力可直接迁移、哪些要从头学？',
        '确认方向', '观察点：迁移路径是否清楚、对岗位的认知是否停留在字面。'));
    }
    if (c.softInJd && c.softInJd.length) {
      qs.push(pvItem('JD 提到「' + c.softInJd[0].n + '」，请举一个具体例子：阻力在哪、你怎么推动、结果如何？',
        '行为面', '观察点：是否有主动性与复盘，而不是只描述流程。'));
    }
    if (flagLabels.length) {
      qs.push(pvItem('确认到岗时间、工作地点与薪资预期是否与岗位一致？',
        '确认条件', '涉及：' + joinedOr(flagLabels) + '；这三项在 offer 阶段最容易翻车。'));
    }
    if (!qs.length) {
      qs.push(pvItem('请挑一个你最满意的项目，讲清目标、你的角色、关键取舍与最终结果。',
        '通用', '观察点：结构化表达与结果意识。'));
    }

    /* 胜任度抬头 */
    var badge, headline;
    if (failLabels.length) {
      badge = { tone: 'weak', label: '门槛不符，慎推进' };
    } else if (c.verdict === 'strong') {
      badge = { tone: 'strong', label: '推荐进入面试' };
    } else if (c.verdict === 'good') {
      badge = { tone: 'good', label: '可以进入面试' };
    } else if (c.verdict === 'moderate') {
      badge = { tone: 'moderate', label: '需重点验证' };
    } else {
      badge = { tone: 'poor', label: '不建议推进' };
    }

    var strongest = matchedSkills.length
      ? '最强证据是「' + matchedSkills[0].name + '」的实践经历'
      : '缺少可直接验证的核心技能证据';
    var biggest = failLabels.length
      ? '最大风险是「' + joinedOr(failLabels) + '」不满足'
      : (flagLabels.length ? '最大不确定项是「' + joinedOr(flagLabels) + '」'
        : (partialSkills.length ? '最大不确定项是「' + partialSkills[0].name + '」只有关键词'
          : '暂未发现显著风险'));
    headline = '候选人匹配度 ' + c.overall + ' 分（区间 ' + (c.rangeText || '—') + '，' +
      (c.confLabel || '置信度') + ' ' + c.confidence + '%），' +
      strongest + '，' + biggest + '。';

    // 维度分与硬性条件在上方读数与维度面板里，这里不再复述，只说明清单怎么用
    var summary = '分数与门槛判定见上方读数与维度面板；这里按「先验证什么、再决定是否推进」排列，每个问题都附观察点。';

    return {
      role: 'interviewer',
      roleLabel: meta.label,
      badge: badge,
      headline: headline,
      summary: summary,
      sections: [
        pvSection('evidence', '岗位匹配证据', '逐条对齐 JD 要求与简历事实', ev),
        pvSection('risks', '风险点', '按影响从高到低', rk),
        pvSection('questions', '面试提问建议', '每个问题都附观察点', qs)
      ]
    };
  }

  function buildPerspective(role, ctx) {
    return normPerspective(role) === 'interviewer' ? interviewerView(ctx) : candidateView(ctx);
  }

  /* ---------------- 简历解析（供「解析结果可编辑」面板使用） ----------------
     只输出「可被改写的结构化字段」，原文不会被改：面板改的是解析结论，
     点「应用并重新计算」时通过 overrides 传回 analyze。 */
  function detectedSkills(raw) {
    var out = [], seen = {};
    var rl = lower(raw);
    SKILLS.forEach(function (s) {
      var key = lower(s.n);
      if (seen[key]) return;
      var hit = -1;
      for (var i = 0; i < s.a.length && hit < 0; i++) hit = indexOfTerm(rl, s.a[i]);
      if (hit < 0) hit = indexOfTerm(rl, s.n);
      if (hit < 0) return;
      seen[key] = 1;
      var lv = levelNear(raw, hit);
      out.push({ name: s.n, at: hit, level: lv, levelName: LEVEL_NAME[lv] || '', category: s.cat || '' });
    });
    out.sort(function (a, b) { return a.at - b.at; });
    return out.slice(0, 30);
  }

  function parseResume(input) {
    input = input || {};
    var resume = String(input.resume || '');
    var ry = resumeYears(resume);
    var edu = resumeEdu(resume);
    var city = resumeCity(resume, input.prefs && input.prefs.city);
    return {
      years: ry.years,
      yearsNote: ry.note,
      edu: edu,
      city: city,
      skills: detectedSkills(resume)
    };
  }

  /* ---------------- 主流程 ---------------- */
  function analyze(input) {
    var job = input.job || {};
    var resume = String(input.resume || '');
    var prefs = input.prefs || {};
    var cfg = input.config || {};
    var dimsCfg = cfg.dims || [];
    var th = cfg.thresholds || { strong: 75, good: 60, moderate: 45 };
    var hard = cfg.hard || {};
    var role = normPerspective(input.perspective);
    var resumeLower = lower(resume);
    // 用户在「简历解析结果」里手动改过的字段：只覆盖解析值，不改简历原文
    var ov = input.overrides || {};

    /* --- 技能 --- */
    var skills = buildSkills(job, resume, ov);
    var total = skills.length;
    var matched = skills.filter(function (s) { return s.status === 'matched'; }).length;
    var partial = skills.filter(function (s) { return s.status === 'partial'; }).length;
    var partialList = skills.filter(function (s) { return s.status === 'partial'; });
    var missing = skills.filter(function (s) { return s.status === 'missing'; });
    var coverage = total ? (matched + partial * 0.5) / total : 0;

    /* --- 经验 --- */
    var jdYears = parseYearsRange(job.expRequirement) || parseYearsRange(job.description || '');
    var ry = resumeYears(resume);
    if (ov.years !== undefined && ov.years !== null && String(ov.years).trim() !== '') {
      var ovY = Number(ov.years);
      if (isFinite(ovY) && ovY >= 0 && ovY <= 60) {
        ry = { years: Math.round(ovY * 10) / 10, note: '按你在解析结果里修正的值：约 ' + (Math.round(ovY * 10) / 10) + ' 年经验', manual: true };
      }
    }

    /* --- 学历 / 地点 / 薪资 --- */
    var jdEdu = parseEdu(job.eduRequirement) || parseEdu(job.description || '');
    if (jdEdu && jdEdu.rank === 0) jdEdu = null;
    var rEdu = resumeEdu(resume);
    if (ov.edu !== undefined && ov.edu !== null && String(ov.edu).trim() !== '') {
      var ovEduTxt = String(ov.edu).trim();
      var ovEdu = parseEdu(ovEduTxt);
      if (ovEduTxt === '未识别' || ovEduTxt === '未知') rEdu = null;
      else if (ovEdu && ovEdu.rank > 0) rEdu = { rank: ovEdu.rank, name: ovEdu.name, manual: true };
    }
    var rc = resumeCity(resume, prefs.city);
    if (ov.city !== undefined && ov.city !== null && String(ov.city).trim() !== '') {
      var ovCityTxt = String(ov.city).trim();
      rc = { city: findCity(ovCityTxt) || ovCityTxt, source: '你在解析结果里填写', manual: true };
    }
    var jobCity = findCity(job.location) || String(job.location || '').trim() || null;
    var jobPay = parseSalary(job.salary);
    var prefPay = parseSalary(prefs.salary);
    var prefTarget = prefPay ? prefPay.min : null;

    /* --- 维度评分 --- */
    var dimNotes = {};

    var techScore = null;
    if (total > 0) {
      techScore = Math.round(20 + 76 * coverage);
      techScore = Math.max(12, Math.min(97, techScore));
      dimNotes.technical = '共识别 ' + total + ' 项要求，' + matched + ' 项有实践证据、' + partial +
        ' 项仅关键词、' + missing.length + ' 项未出现。';
    } else {
      dimNotes.technical = '岗位未提供技能关键词，JD 中也未提取到可比对的技能项，技术维度无法评分。';
    }

    var expScore = null, expNote = '';
    if (jdYears && ry.years != null) {
      var minY = jdYears.min, maxY = jdYears.max;
      if (ry.years >= minY) {
        if (maxY != null && ry.years > maxY + 4) {
          expScore = 70;
          expNote = '经验约 ' + ry.years + ' 年，高于岗位区间 ' + minY + '–' + maxY + ' 年较多，可能存在资历过高或薪资不匹配的问题。';
        } else {
          expScore = Math.min(96, Math.round(86 + Math.min(8, (ry.years - minY) * 1.5)));
          expNote = '经验约 ' + ry.years + ' 年，落在岗位要求（' + (jdYears.raw || (minY + ' 年以上')) + '）区间内。';
        }
      } else {
        var gapY = minY - ry.years;
        expScore = Math.max(24, Math.round(86 - gapY * 19));
        expNote = '经验约 ' + ry.years + ' 年，低于岗位门槛 ' + minY + ' 年约 ' + (Math.round(gapY * 10) / 10) + ' 年。';
      }
    } else if (!jdYears) {
      expNote = '岗位未写明经验年限要求，经验维度不打分（不臆测）。';
    } else {
      expNote = '简历未提供可统计的工作时间区间，经验维度不打分。';
    }

    var softInJd = [];
    SOFT_KEYS.forEach(function (k) {
      for (var i = 0; i < SKILLS.length; i++) {
        if (SKILLS[i].n !== k) continue;
        for (var j = 0; j < SKILLS[i].a.length; j++) {
          if (indexOfTerm(lower(job.description || ''), SKILLS[i].a[j]) >= 0) { softInJd.push(SKILLS[i]); break; }
        }
      }
    });
    var behScore = null, behNote = '';
    if (softInJd.length) {
      var softHit = softInJd.filter(function (s) {
        return s.a.some(function (al) { return indexOfTerm(resumeLower, al) >= 0; });
      });
      var softCov = softHit.length / softInJd.length;
      behScore = Math.round(42 + 52 * softCov);
      behNote = 'JD 提及 ' + softInJd.length + ' 项协作/特质要求，简历中可对应 ' + softHit.length + ' 项。' +
        (softCov < 0.5 ? '这类描述主观性强，分数仅供参考。' : '');
    } else {
      behNote = '岗位描述未提及协作方式或团队文化，按契约标记为无法判断。';
    }

    var titles = resumeTitles(resume);
    var coreTitle = cleanTitle(job.jobTitle) || job.jobTitle || '';
    if (coreTitle.length < 2) coreTitle = job.jobTitle || '';
    var bestSim = 0, bestTitle = '';
    titles.forEach(function (t) {
      var ct = cleanTitle(t) || t;
      var s = titleSim(coreTitle, ct);
      // 目标职能被完整包含在既往头衔中（如「计划经理」vs「生产计划专员」）
      if (coreTitle.length >= 2 && ct.indexOf(coreTitle) !== -1) s = Math.max(s, 0.56 + 0.44 * s);
      if (s > bestSim) { bestSim = s; bestTitle = t; }
    });
    var industryMatch = 0, industryNote = '';
    if (job.industry && job.industry.trim()) {
      var parts = splitList(job.industry);
      var hits = parts.filter(function (p) { return p.length >= 2 && resumeLower.indexOf(lower(p)) !== -1; });
      industryMatch = hits.length ? 1 : 0;
      industryNote = hits.length ? '行业关键词命中：' + hits.join('、') + '。' : '简历中未见「' + job.industry + '」相关行业经历。';
    } else {
      industryMatch = 0.5;
      industryNote = '岗位未填写行业，行业维度按中性处理。';
    }
    var careerScore = Math.round(34 + 42 * bestSim + 16 * industryMatch);
    careerScore = Math.max(22, Math.min(95, careerScore));
    var titleDesc;
    if (!bestTitle) {
      titleDesc = '简历中未识别到明确的岗位头衔，职能重合度无法充分判断。';
    } else if (bestSim >= 0.85) {
      titleDesc = '简历中「' + bestTitle + '」与目标岗位「' + job.jobTitle + '」属于同一职能序列，方向衔接自然。';
    } else {
      titleDesc = '简历中「' + bestTitle + '」与目标岗位「' + job.jobTitle + '」的职能重合度约 ' + Math.round(bestSim * 100) + '%。';
    }
    var careerNote = titleDesc + industryNote;

    var dimDefs = [
      { key: 'technical', fallbackLabel: '技术技能', score: techScore, note: dimNotes.technical, weight: 30 },
      { key: 'experience', fallbackLabel: '经验匹配', score: expScore, note: expNote, weight: 25 },
      { key: 'behavior', fallbackLabel: '协作特质', score: behScore, note: behNote, weight: 15 },
      { key: 'career', fallbackLabel: '职业方向', score: careerScore, note: careerNote, weight: 30 }
    ];

    var techEvidence = skills.filter(function (s) { return s.status === 'matched'; })
      .slice(0, 3).map(function (s) { return s.name + '：' + s.evidence; });
    if (ry.years != null) techEvidence.push(ry.note);
    var dimEvidence = {
      technical: techEvidence,
      experience: ry.note ? [ry.note] : [],
      behavior: softInJd.slice(0, 3).map(function (s) { return 'JD 要求：' + s.n; }),
      career: bestTitle ? ['简历头衔：' + bestTitle] : []
    };

    var dims = [], wKnown = 0, wScore = 0;
    dimDefs.forEach(function (d) {
      var c = null;
      for (var i = 0; i < dimsCfg.length; i++) { if (dimsCfg[i].key === d.key) { c = dimsCfg[i]; break; } }
      var enabled = c ? c.on !== false : true;
      var weight = c ? Number(c.weight) : d.weight;
      if (!isFinite(weight) || weight < 0) weight = 0;
      var label = (c && c.label && c.label.trim()) ? c.label.trim() : d.fallbackLabel;
      var score = enabled ? d.score : null;
      if (score != null && weight > 0) { wKnown += weight; wScore += score * weight; }
      dims.push({
        key: d.key, label: label,
        score: score != null ? Math.round(score) : null,
        weight: weight,
        note: enabled ? d.note : '该维度已关闭，不参与计算。',
        evidence: enabled ? (dimEvidence[d.key] || []) : []
      });
    });

    // 全部启用维度的加权分（未封顶）= 「不考虑硬性条件约束的综合评分」的原始值
    var weightedScore = wKnown > 0 ? wScore / wKnown : 0;
    var unconstrained = unconstrainedOf(dims);

    // 置信度：权重覆盖 + 规则命中 + 字段完整度，三者共同决定「这个分数有多可信」
    var ci = confidenceOf({
      dims: dims, wKnown: wKnown, total: total, matched: matched,
      job: job, jdYears: jdYears, jdEdu: jdEdu,
      years: ry.years, edu: rEdu, city: rc
    });
    var confidence = ci.score;

    /* --- 硬性条件 --- */
    var hcs = [];
    if (hard.location !== false) {
      if (!jobCity) hcs.push({ label: '工作地点', status: 'unknown', note: '岗位未填写工作地点。' });
      else if (!rc.city) hcs.push({ label: '工作地点', status: 'unknown', note: '未提供期望城市，简历中也未识别到现居城市（岗位：' + jobCity + '）。' });
      else if (rc.city === jobCity) hcs.push({ label: '工作地点', status: 'pass', note: '期望/现居「' + rc.city + '」与岗位地点一致。' });
      else hcs.push({ label: '工作地点', status: 'flag', note: '岗位在「' + jobCity + '」，你的期望/现居为「' + rc.city + '」，需确认异地或搬迁意愿。' });
    }
    if (hard.experience !== false) {
      if (!jdYears) hcs.push({ label: '经验年限', status: 'unknown', note: '岗位未标注经验要求。' });
      else if (ry.years == null) hcs.push({ label: '经验年限', status: 'unknown', note: '简历未提供可统计的年限。' });
      else {
        var shortBy = jdYears.min - ry.years;
        if (shortBy <= 0) hcs.push({ label: '经验年限', status: 'pass', note: '要求 ' + (jdYears.raw || jdYears.min + ' 年以上') + '，实际约 ' + ry.years + ' 年。' });
        else if (shortBy < 1) hcs.push({ label: '经验年限', status: 'flag', note: '距门槛差约 ' + (Math.round(shortBy * 12)) + ' 个月，可用项目深度弥补。' });
        else hcs.push({ label: '经验年限', status: 'fail', note: '要求 ' + (jdYears.raw || jdYears.min + ' 年以上') + '，实际约 ' + ry.years + ' 年，差 ' + (Math.round(shortBy * 10) / 10) + ' 年。' });
      }
    }
    if (hard.education !== false) {
      if (!jdEdu) hcs.push({ label: '学历门槛', status: 'unknown', note: '岗位未标注学历要求。' });
      else if (!rEdu) hcs.push({ label: '学历门槛', status: 'unknown', note: '简历中未识别到学历信息（岗位要求：' + jdEdu.name + '）。' });
      else if (rEdu.rank >= jdEdu.rank) hcs.push({ label: '学历门槛', status: 'pass', note: '要求 ' + EDU_NAME[jdEdu.rank] + '，简历为 ' + rEdu.name + '。' });
      else hcs.push({ label: '学历门槛', status: 'fail', note: '要求 ' + EDU_NAME[jdEdu.rank] + '，简历为 ' + rEdu.name + '，通常为硬性门槛。' });
    }
    if (hard.skills !== false) {
      if (!total) hcs.push({ label: '核心技能覆盖', status: 'unknown', note: '未提取到可比的技能项。' });
      else if (coverage >= 0.6) hcs.push({ label: '核心技能覆盖', status: 'pass', note: '覆盖 ' + matched + '/' + total + ' 项（含部分匹配计 0.5）。' });
      else if (coverage >= 0.35) hcs.push({ label: '核心技能覆盖', status: 'flag', note: '仅覆盖 ' + Math.round(coverage * 100) + '%，面试前需补齐 ' + missing.slice(0, 3).map(function (s) { return s.name; }).join('、') + ' 的说明。' });
      else hcs.push({ label: '核心技能覆盖', status: 'fail', note: '覆盖率仅 ' + Math.round(coverage * 100) + '%，与岗位核心要求差距较大。' });
    }
    if (hard.salary !== false) {
      if (!jobPay) hcs.push({ label: '薪资期望', status: 'unknown', note: '岗位薪资为「' + (job.salary || '未填写') + '」，无法量化比对。' });
      else if (!prefTarget) hcs.push({ label: '薪资期望', status: 'unknown', note: '未填写期望月薪，岗位区间约 ' + jobPay.min + '–' + jobPay.max + 'K。' });
      else if (jobPay.max >= prefTarget * 0.95) hcs.push({ label: '薪资期望', status: 'pass', note: '岗位 ' + jobPay.min + '–' + jobPay.max + 'K，覆盖期望 ' + prefTarget + 'K。' });
      else if (jobPay.max >= prefTarget * 0.8) hcs.push({ label: '薪资期望', status: 'flag', note: '岗位上限 ' + jobPay.max + 'K 略低于期望 ' + prefTarget + 'K，可谈空间有限。' });
      else hcs.push({ label: '薪资期望', status: 'fail', note: '岗位上限 ' + jobPay.max + 'K 明显低于期望 ' + prefTarget + 'K。' });
    }

    var failed = hcs.filter(function (h) { return h.status === 'fail'; });
    var flagged = hcs.filter(function (h) { return h.status === 'flag'; });

    // 硬性条件未通过 → 匹配度以 44 分为上限（只降不升：min(加权分, 44)，
    // 原始加权分本就低于 44 时保持原分，不抬高）
    var hardCapApplied = failed.length > 0;
    var capped = Math.round(clampScore(weightedScore));
    var overall = hardCapApplied ? Math.min(capped, HARD_FAIL_SCORE) : capped;

    // 匹配区间：同一条规则在不同信息完整度下的合理波动范围
    var scoreRange = rangeOf(overall, ci.width, hardCapApplied);
    var rangeText = scoreRange.low + '–' + scoreRange.high;

    var verdict = verdictOf(overall, th);

    /* --- 结论文案：同一组事实，按视角换成对应的决策语言 --- */
    var topMissing = missing.slice(0, 4).map(function (s) { return s.name; });
    var failLabelText = failed.map(function (f) { return f.label; }).join('、');
    var rec;
    if (role === 'interviewer') {
      if (failed.length) {
        rec = '谨慎推进：' + failLabelText + '未通过硬性门槛，匹配度已按规则封顶；如岗位可放宽，建议先电话确认再安排面试。';
      } else if (verdict === 'strong') {
        rec = '建议进入面试：核心要求覆盖良好，面试重点放在项目深度与结果核验上。';
      } else if (verdict === 'good') {
        rec = '可以进入面试：主要条件匹配，建议围绕' + (topMissing.length ? topMissing.slice(0, 2).join('、') : '项目细节') + '设计 1–2 个验证问题。';
      } else if (verdict === 'moderate') {
        rec = '建议先电话初筛：存在明显缺口，需确认关键能力是否可迁移后再决定是否面谈。';
      } else {
        rec = '暂不建议推进：与岗位核心要求差距较大，可留档备选。';
      }
    } else if (failed.length) {
      rec = '暂不建议优先投递：' + failLabelText +
        '未通过硬性条件，匹配度已按规则封顶。';
    } else if (verdict === 'strong') {
      rec = '建议优先投递：核心要求覆盖良好，简历可直接投递，仅需微调关键词。';
    } else if (verdict === 'good') {
      rec = '可以投递：主要条件匹配，建议先补强' + (topMissing.length ? topMissing.slice(0, 2).join('、') : '项目量化描述') + '后再投。';
    } else if (verdict === 'moderate') {
      rec = '可尝试投递：存在明显缺口，建议针对性改写简历并准备缺口解释。';
    } else {
      rec = '暂不建议投递：与岗位核心要求差距较大，投入产出比偏低。';
    }

    /* --- 摘要：只写判断依据，最多两句；分数、区间、置信度、封顶值由界面单独渲染 --- */
    var sumParts = [];
    if (total) sumParts.push('岗位列出的 ' + total + ' 项技能中 ' + matched + ' 项能找到实践证据');
    if (ry.years != null) {
      sumParts.push(jdYears
        ? '相关经验约 ' + ry.years + ' 年，岗位要求 ' + (jdYears.raw || jdYears.min + ' 年以上')
        : '相关经验约 ' + ry.years + ' 年');
    }
    if (failed.length) sumParts.push('主要卡在' + failLabelText + '这一硬性门槛上');
    else if (flagged.length) sumParts.push('需确认：' + flagged.map(function (f) { return f.label; }).join('、'));
    var summary = sumParts.length
      ? sumParts.join('；') + '。'
      : '简历与该岗位的可比信息不足，结论仅供参考。';

    /* --- 优势 / 缺口 --- */
    var strengths = [];
    skills.filter(function (s) { return s.status === 'matched'; }).slice(0, 4).forEach(function (s) {
      strengths.push(s.name + '：' + (s.evidence || '简历中有对应描述'));
    });
    if (expScore != null && expScore >= 80) strengths.push('经验年限与岗位要求吻合（约 ' + ry.years + ' 年）');
    if (bestSim >= 0.5) strengths.push('岗位职能与既往头衔高度接近（' + bestTitle + '）');
    if (industryMatch === 1) strengths.push('具备「' + job.industry + '」相关行业背景');
    if (!strengths.length) strengths.push('暂未发现可直接引用到该岗位的强证据，建议补充项目细节后重新分析。');

    var gaps = [];
    missing.slice(0, 6).forEach(function (s) { gaps.push(s.name + ' 未在简历中出现'); });
    skills.filter(function (s) { return s.status === 'partial'; }).slice(0, 3).forEach(function (s) {
      gaps.push(s.name + ' 仅有词条提及，缺少使用场景与结果');
    });
    hcs.forEach(function (h) {
      if (h.status === 'fail' || h.status === 'flag') gaps.push(h.label + '：' + h.note);
    });
    if (!gaps.length) gaps.push('未发现显著缺口；面试重点应放在项目深度与业务结果的追问上。');

    /* --- 风险 --- */
    var risks = [];
    hcs.forEach(function (h) {
      if (h.status === 'fail') risks.push('硬性门槛不通过 — ' + h.label + '：' + h.note);
      else if (h.status === 'flag') risks.push('需确认 — ' + h.label + '：' + h.note);
    });
    if (total > 14) risks.push('岗位列出 ' + total + ' 项技能要求，可能存在一人多岗或 JD 与实际工作不符的情况。');
    if (!job.sourceUrl) risks.push('未提供岗位来源链接，建议核实岗位真实性与招聘主体。');
    if (job.company && !job.legalEntity) risks.push('未填写招聘主体（法人），外包/派遣岗位建议先确认劳动关系归属。');
    if (!jdYears) risks.push('岗位未写明经验年限，薪资与职级区间可能弹性较大。');
    if (job.description && !/要求|任职|资格/.test(job.description)) risks.push('JD 未包含「任职要求」段落，需求侧信息不完整，结论置信度下降。');
    if (!risks.length) risks.push('未识别到显著风险；仍建议核实公司近期经营与团队情况。');

    /* --- 经验契合点 --- */
    var fitPoints = [];
    if (expScore != null && expScore >= 78 && jdYears && ry.years != null) {
      fitPoints.push({ req: '岗位要求 ' + (jdYears.raw || jdYears.min + ' 年以上') + ' 经验', ev: '简历时间线合计约 ' + ry.years + ' 年' });
    }
    var jdLines = String(job.description || '').split(/[\n。；;]/).map(function (x) { return x.trim(); })
      .filter(function (x) { return x.length >= 8 && x.length <= 120; });
    var jdLineLower = jdLines.map(lower);
    var usedSkills = {};
    for (var si = 0; si < skills.length && fitPoints.length < 4; si++) {
      var sk = skills[si];
      if (sk.status !== 'matched' || usedSkills[sk.name]) continue;
      for (var li = 0; li < jdLines.length; li++) {
        var entry = dictEntriesFor(sk.name);
        var aliases = aliasesOf(sk.name, entry);
        var inJd = aliases.some(function (al) { return indexOfTerm(jdLineLower[li], al) >= 0; });
        if (inJd && /要求|负责|熟悉|具备|掌握|经验|能力/.test(jdLines[li])) {
          fitPoints.push({ req: jdLines[li], ev: sk.evidence || ('简历提到 ' + sk.name) });
          usedSkills[sk.name] = 1;
          break;
        }
      }
    }
    if (!fitPoints.length) fitPoints.push({ req: '岗位要求未拆解出可比对的条目', ev: '建议补充 JD 原文后再分析' });

    /* --- 改进建议 --- */
    var advice = [];
    missing.slice(0, 3).forEach(function (s) {
      advice.push('针对「' + s.name + '」补一条证据：在项目段落写清场景、你的具体动作和可量化结果（如「用 ' + s.name + ' 将 X 从 A 降到 B」）；确实没有实践时，不要虚构，改用可迁移能力说明。');
    });
    skills.filter(function (s) { return s.status === 'partial'; }).slice(0, 2).forEach(function (s) {
      advice.push('「' + s.name + '」目前只出现在技能清单里，建议移到项目描述中并补一句结果，避免被判定为只知道名词。');
    });
    if (failed.length) advice.push('先解决硬性门槛：' + failed.map(function (f) { return f.label; }).join('、') + '。若确实不满足，优先投递门槛相近的岗位，或通过内推争取放宽。');
    if (flagged.length) advice.push('提前准备可解释项：' + flagged.map(function (f) { return f.label; }).join('、') + '，在沟通中主动给出方案（如到岗时间、薪资弹性）。');
    if (total && coverage < 0.7) advice.push('按 JD 顺序重排简历技能栏，把岗位最靠前的要求放到最显眼位置，提升初筛关键词命中率。');
    advice.push('投递前用岗位名称与核心技能替换简历里的泛化表述（如「负责相关工作」→「负责 X 系统的 Y 模块」）。');
    advice = advice.slice(0, 6);

    /* --- 双视角建议：分数已定，这里只决定「对谁说什么」 --- */
    // 切换视角时由调用方传入既有结果的分数事实：措辞必须与上方读数一致，不能一边显示 74 一边写 44
    var facts = (input.scoreFacts && typeof input.scoreFacts === 'object') ? input.scoreFacts : null;
    function pickFact(key, fallback) {
      var v = facts ? facts[key] : null;
      return v == null || v === '' ? fallback : v;
    }
    var perspective = buildPerspective(role, {
      job: job,
      skills: skills,
      missing: missing,
      partialList: partialList,
      total: total,
      matched: matched,
      partial: partial,
      coverage: coverage,
      hcs: hcs,
      failed: failed,
      flagged: flagged,
      years: ry.years,
      jdYears: jdYears,
      expScore: expScore,
      techScore: techScore,
      behScore: behScore,
      careerScore: careerScore,
      bestTitle: bestTitle,
      bestSim: bestSim,
      industryMatch: industryMatch,
      softInJd: softInJd,
      overall: pickFact('overall', overall),
      unconstrained: pickFact('unconstrained', unconstrained.score),
      confidence: pickFact('confidence', confidence),
      confLevel: pickFact('confLevel', ci.level),
      confLabel: pickFact('confLabel', ci.label),
      confReasons: ci.reasons,
      rangeText: pickFact('rangeText', rangeText),
      verdict: pickFact('verdict', verdict),
      jobPay: jobPay,
      prefTarget: prefTarget,
      jobCity: jobCity,
      rc: rc,
      rEdu: rEdu,
      jdEdu: jdEdu
    });

    var generatedAt = new Date().toISOString();
    return {
      overallScore: overall,
      unconstrainedScore: unconstrained.score,
      scoreMeta: {
        contract: CONTRACT_VERSION,
        // 封顶模式：只降不升（min(加权分, 44)）
        capMode: 'min',
        hardCapApplied: hardCapApplied,
        hardCap: HARD_FAIL_SCORE,
        hardFail: failed.map(function (f) { return f.label; }),
        unconstrained: {
          basis: 'all-dims',
          score: unconstrained.score,
          includedKeys: unconstrained.includedKeys,
          includedLabels: unconstrained.includedLabels,
          excludedKeys: unconstrained.excludedKeys,
          effectiveWeight: unconstrained.effectiveWeight
        }
      },
      confidence: confidence,
      confidenceMeta: {
        level: ci.level,
        label: ci.label,
        tone: ci.tone,
        desc: ci.desc,
        weightCoverage: ci.weightCoverage,
        reasons: ci.reasons,
        rangeWidth: scoreRange.width
      },
      scoreRange: scoreRange,
      scoreNote: '分数是「基于规则的匹配提示」，不是录用概率，也不预测面试结果。',
      verdict: verdict,
      recommendation: rec,
      summary: summary,
      dimensions: dims,
      hardConstraints: hcs,
      strengths: strengths,
      gaps: gaps,
      risks: risks,
      fitPoints: fitPoints,
      skills: skills,
      advice: advice,
      perspective: perspective,
      meta: {
        skillCoverage: total ? Math.round(coverage * 100) : null,
        skillTotal: total,
        skillMatched: matched,
        skillPartial: partial,
        skillMissing: missing.length,
        years: ry.years,
        yearsNote: ry.note,
        jdYears: jdYears,
        jdEdu: jdEdu,
        edu: rEdu,
        city: rc,
        salary: jobPay,
        engine: input.engine || 'local',
        masked: !!input.masked,
        perspective: role,
        overrides: input.overrides && Object.keys(input.overrides).length ? input.overrides : null,
        thresholds: th
      },
      evidence: strengths.slice(0, 3),
      generatedAt: generatedAt,
      skillVersion: CONTRACT_VERSION
    };
  }

  function verdictOf(score, th) {
    th = th || { strong: 75, good: 60, moderate: 45 };
    if (score >= th.strong) return 'strong';
    if (score >= th.good) return 'good';
    if (score >= th.moderate) return 'moderate';
    if (score >= Math.max(30, th.moderate - 15)) return 'weak';
    return 'poor';
  }

  /* ---------------- 模型调用：提示词与契约校验 ---------------- */
  function buildPrompt(resumeText, job, cfg, perspective) {
    var th = (cfg && cfg.thresholds) || { strong: 75, good: 60, moderate: 45 };
    var dims = (cfg && cfg.dims ? cfg.dims : []).filter(function (d) { return d.on !== false; })
      .map(function (d) { return d.label + '(' + d.key + ') 权重 ' + d.weight; }).join('；');
    var pmeta = perspectiveMeta(perspective);
    var isInterviewer = pmeta.key === 'interviewer';

    var roleRules = isInterviewer ? [
      '写作对象是招聘方 / 面试官：用第三人称描述候选人（「候选人」「该候选人」），不要出现「你」。',
      'perspective 的三个 section 依次为：evidence「岗位匹配证据」、risks「风险点」、questions「面试提问建议」。',
      '每个提问必须可直接照读，并在 note 里写清观察点（回答里出现什么算通过、什么算红旗）。',
      '胜任度只表达「是否值得进入下一轮」，不做录用决定，不给薪资谈判建议。'
    ] : [
      '写作对象是求职者本人：用第二人称或中性表述，结论必须能直接指导「投不投、怎么改简历、面试怎么准备」。',
      'perspective 的五个 section 依次为：advantages「匹配优势」、gaps「能力差距」、resume「简历优化方向」、apply「投递建议」、prep「面试准备建议」。',
      '每条建议要落到可执行动作（改哪一句、准备哪个案例、跟谁沟通），不要写「提升综合能力」这类空话。',
      '不评判求职者的性格或态度，不承诺录用概率。'
    ];

    var jobLines = [
      '岗位名称：' + job.jobTitle,
      '公司名称：' + job.company,
      '工作地点：' + job.location,
      '薪资范围：' + job.salary,
      job.companySize ? '公司规模：' + job.companySize : '',
      job.expRequirement ? '经验要求：' + job.expRequirement : '',
      job.eduRequirement ? '学历要求：' + job.eduRequirement : '',
      job.skillsRequired ? '技能要求：' + job.skillsRequired : '',
      job.benefits ? '福利：' + job.benefits : '',
      job.industry ? '行业：' + job.industry : '',
      job.legalEntity ? '招聘主体：' + job.legalEntity : '',
      job.sourceUrl ? '来源链接：' + job.sourceUrl : '',
      '',
      '岗位描述：',
      job.description
    ].filter(Boolean).join('\n');

    var system = [
      '你是严谨的招聘匹配分析师。只使用候选人简历中的确认事实与岗位描述中的明确要求，禁止臆测。',
      '能力与意愿分开评估；关键词命中不等于具备该技能的实践经验，必须结合上下文判断。',
      '不得编造公司文化，信息不足时标记 unknown。',
      '所有面向用户的文字（recommendation、summary、label、note、strengths、gaps、risks 等）必须使用简体中文。',
      '仅输出一个 JSON 对象，不要输出 markdown 代码块、解释或前后缀文字。',
      'JSON 结构必须严格为：',
      '{"overallScore":number,"unconstrainedScore":number|null,"confidence":number,"verdict":"strong|good|moderate|weak|poor","recommendation":string,"summary":string,' +
      '"scoreRange":{"low":number,"high":number,"width":number},"confidenceMeta":{"level":"high|medium|low","label":string,"reasons":string[]},' +
      '"dimensions":[{"key":"technical|experience|behavior|career","label":string,"score":number|null,"weight":number,"note":string,"evidence":string[]}],' +
      '"hardConstraints":[{"label":string,"status":"pass|flag|fail|unknown","note":string}],' +
      '"strengths":string[],"gaps":string[],"risks":string[],"advice":string[],' +
      '"perspective":{"role":"' + pmeta.key + '","headline":string,"summary":string,"badge":{"label":string},' +
      '"sections":[{"key":string,"title":string,"items":[{"text":string,"tag":string,"note":string}]}]},' +
      '"generatedAt":"ISO-8601","skillVersion":"' + CONTRACT_VERSION + '"}',
      '评分规则：overallScore 为 0-100 的加权总分，按已启用维度权重加权；某维度 score 为 null 时按其余已知权重重新归一化。' +
      '任一项硬性条件 status 为 fail 时，overallScore 取 min(加权总分, ' + HARD_FAIL_SCORE + ')（只降不升）。',
      'confidence 为 0-100 的「证据置信度」：综合维度权重覆盖、可拆解的技能要求数量、JD 与简历关键字段（年限 / 学历 / 城市 / 技能筛选）的完整度；' +
      '信息缺失就扣分，不要因为「看起来合理」给高分。',
      'scoreRange 为匹配区间：以 overallScore 为中心、按证据完整度向两侧展开（证据不足时更宽），low ≤ overallScore ≤ high；' +
      '硬性条件封顶时 high 不得超过 ' + HARD_FAIL_SCORE + '。',
      'confidenceMeta.level：≥82 为 high，≥58 为 medium，其余为 low；reasons 用中文列出导致置信度下降的具体原因（最多 4 条，没有则为空数组）。',
      'summary 用 1–2 句、60 字内说明判断依据（技能证据、经验年限、硬性门槛），' +
      '不要出现任何分数、匹配区间、置信度百分比或封顶值，也不要写免责句——这些由界面单独展示，重复会互相打架。' +
      '不得使用「录用概率」「通过率」「录用机会」这类表述。',
      'unconstrainedScore 为「不考虑硬性条件约束的综合评分」：与 overallScore 使用同一套全维度加权计算，' +
      '只是不施加硬性门槛封顶，因此任何硬性条件 fail 都不得影响该分值；没有任何维度可评分时输出 null。',
      '判定阈值：strong ≥ ' + th.strong + '，good ≥ ' + th.good + '，moderate ≥ ' + th.moderate + '，更低为 weak/poor。',
      '启用的维度与权重：' + (dims || '技术30/经验25/协作15/方向30') + '。硬性条件（地点、经验、学历、技能覆盖、薪资）只做通过/存疑/不通过判断，不计入加权。',
      '本次报告的使用者：' + pmeta.label + '。' + pmeta.desc,
      roleRules.join('\n'),
      'perspective 内部要求：headline 用一句话点明核心矛盾或结论；summary 用 2–3 句说明依据；' +
      '每个 section 的 items 不超过 6 条，tag 不超过 6 个字（如「强证据」「缺口」「验证深度」），note 写观察点或可执行动作。' +
      'sections 的 key 与顺序必须与上面指定的一致，标题用中文。',
      '视角只改变措辞与建议组织：无论选择哪种视角，overallScore、unconstrainedScore、dimensions、hardConstraints、verdict ' +
      '必须完全一致，不得因视角调整分数、维度分或判定，也不得新增简历中没有的事实。'
    ].join('\n');

    var user = [
      '【岗位信息】', jobLines, '',
      '【候选人简历】', resumeText
    ].join('\n');

    return [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];
  }

  /* ---------------- 模型输出的 JSON 提取与修复 ----------------
     真实接口返回常见这些形态，直接 indexOf('{')~lastIndexOf('}') 粗切会失败：
       1) 对象后面又追加了解释文字，且文字里带括号 → 切片把尾随内容带进来；
       2) 连续输出两个 JSON 对象 → 报 "Unexpected non-whitespace character after JSON"；
       3) Markdown 代码块、行内注释、尾随逗号、智能引号；
       4) 字符串里带裸换行（模型手写多行文本）；
       5) 被 max_tokens 截断，括号没有闭合。
     这里改为：按括号配平切出所有顶层候选 → 逐个解析 → 失败则修复后重试 →
     最后按契约特征挑最像结果的那个，避免误取模型输出的“示例结构”。 */

  // 去掉 BOM、零宽字符与代码块围栏
  function stripNoise(s) {
    return String(s == null ? '' : s)
      .replace(/\uFEFF/g, '')
      .replace(/[\u200B-\u200D\u2060]/g, '')
      .replace(/```[A-Za-z0-9_+-]*/g, '')
      .trim();
  }

  // 按括号配平切出所有顶层 {...}（跳过字符串内的括号），未闭合的尾部也作为候选
  function jsonCandidates(s) {
    var out = [], depth = 0, start = -1, inStr = false, esc = false, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === '{' || c === '[') {
        if (depth === 0) start = c === '{' ? i : -1;
        depth++;
      } else if (c === '}' || c === ']') {
        if (depth > 0) {
          depth--;
          if (depth === 0 && start !== -1) { out.push(s.slice(start, i + 1)); start = -1; }
        }
      }
    }
    if (depth > 0 && start !== -1) out.push(s.slice(start));
    return out;
  }

  // 只转义字符串内部的裸控制字符，避免改写正常的转义序列
  function escapeCtlInStrings(t) {
    var out = '', inStr = false, esc = false, i, c, code;
    for (i = 0; i < t.length; i++) {
      c = t.charAt(i);
      code = t.charCodeAt(i);
      if (inStr) {
        if (esc) { esc = false; out += c; continue; }
        if (c === '\\') { esc = true; out += c; continue; }
        if (c === '"') { inStr = false; out += c; continue; }
        if (code < 0x20) {
          out += c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t'
            : '\\u' + ('000' + code.toString(16)).slice(-4);
          continue;
        }
        out += c; continue;
      }
      if (c === '"') { inStr = true; }
      out += c;
    }
    return out;
  }

  // 弯引号只在「结构位置」转成 ASCII 引号：字符串内部的中文引号（如 “用户增长”）
  // 必须原样保留，否则会把值截断成非法 JSON。
  function fixQuoteMarks(t) {
    var out = '', inStr = false, esc = false, i, c, rest;
    for (i = 0; i < t.length; i++) {
      c = t.charAt(i);
      if (inStr) {
        if (esc) { esc = false; out += c; continue; }
        if (c === '\\') { esc = true; out += c; continue; }
        if (c === '"') { inStr = false; out += c; continue; }
        if (c === '\u201d') {
          rest = t.slice(i + 1).match(/^\s*([:,}\]])/);
          if (rest) { inStr = false; out += '"'; continue; }
        }
        out += c; continue;
      }
      if (c === '"') { inStr = true; out += c; continue; }
      if (c === '\u201c' || c === '\u201d') { inStr = true; out += '"'; continue; }
      out += c;
    }
    return out;
  }

  function repairJSON(t) {
    var s = fixQuoteMarks(t)
      .replace(/,(\s*[}\]])/g, '$1')
      .replace(/:\s*(True|False|None)\b/g, function (m, w) {
        return ': ' + (w === 'True' ? 'true' : w === 'False' ? 'false' : 'null');
      })
      .replace(/:\s*(-?\d+(?:\.\d+)?)\s*分/g, ': $1');
    return escapeCtlInStrings(s);
  }

  // 截断补全：闭合未结束的字符串与括号，并把残缺的键值补成 null
  function autoClose(t) {
    var inStr = false, esc = false, stack = [], i, c;
    for (i = 0; i < t.length; i++) {
      c = t.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === '{' || c === '[') stack.push(c);
      else if (c === '}' || c === ']') stack.pop();
    }
    if (!stack.length && !inStr) return null;
    var s = t;
    if (inStr) s += '"';
    s = s.replace(/[,\s]+$/, '');
    if (/:\s*$/.test(s)) s += 'null';
    s = s.replace(/,\s*$/, '');
    for (i = stack.length - 1; i >= 0; i--) s += stack[i] === '{' ? '}' : ']';
    return s;
  }

  // 契约特征打分：用来在多个候选里挑出真正的分析结果，而不是模型抄回的示例结构
  function scoreCandidate(c) {
    var sc = 0;
    if (/"overallScore"\s*:\s*-?\d/.test(c)) sc += 4;
    if (/"dimensions"\s*:\s*\[/.test(c)) sc += 2;
    if (/"hardConstraints"\s*:\s*\[/.test(c)) sc += 2;
    if (/"verdict"\s*:\s*"/.test(c)) sc += 1;
    if (/"strengths"\s*:\s*\[/.test(c)) sc += 1;
    return sc;
  }

  // 截断抢救：从后往前的逗号处回退，截到「完整值」再闭合括号
  function salvageTruncated(c) {
    var cuts = [], inStr = false, esc = false, depth = 0, i, ch;
    for (i = 0; i < c.length; i++) {
      ch = c.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') depth--;
      else if (ch === ',' && depth > 0) cuts.push(i);
    }
    cuts = cuts.slice(-80).reverse();
    for (i = 0; i < cuts.length; i++) {
      var closed = autoClose(repairJSON(c.slice(0, cuts[i])));
      if (!closed) continue;
      var o = null;
      try { o = asObject(JSON.parse(repairJSON(closed))); } catch (e) { o = null; }
      if (o) return o;
    }
    return null;
  }

  function asObject(v) {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null;
  }

  function extractJSON(text) {
    var raw = String(text == null ? '' : text);
    var s = stripNoise(raw);

    // 1) 整体就是合法 JSON（最快路径）
    try { var direct = asObject(JSON.parse(s)); if (direct) return direct; } catch (e) { /* 继续切分 */ }

    // 2) 按括号配平切出候选，逐个尝试：原样 → 修复 → 截断补全
    var cands = jsonCandidates(s);
    if (!cands.length) {
      throw new Error('模型输出中没有找到 JSON 对象（只返回了解释性文字）。');
    }

    var hits = [];
    cands.forEach(function (c, idx) {
      var fixed = repairJSON(c);
      var tries = [c, fixed];
      var closed = autoClose(fixed);
      // 截断补全后再清一次尾随逗号，避免补出的 } 前留下 ",}"
      if (closed) { tries.push(closed); tries.push(repairJSON(closed)); }
      for (var k = 0; k < tries.length; k++) {
        var o = null;
        try { o = asObject(JSON.parse(tries[k])); } catch (e) { o = null; }
        if (o) { hits.push({ obj: o, score: scoreCandidate(tries[k]), len: tries[k].length, idx: idx }); break; }
      }
    });

    if (hits.length) {
      hits.sort(function (a, b) { return (b.score - a.score) || (b.len - a.len) || (a.idx - b.idx); });
      return hits[0].obj;
    }

    // 3) 截断抢救：只在候选里找，避免把说明文字当 JSON
    var longFirst = cands.slice().sort(function (a, b) { return b.length - a.length; });
    for (var q = 0; q < longFirst.length; q++) {
      var salv = salvageTruncated(longFirst[q]);
      if (salv && scoreCandidate(JSON.stringify(salv)) > 0) return salv;
    }

    // 3) 全部失败：给出能指导下一步的提示，而不是原始英文异常
    var tail = jsonCandidates(s).slice(-1)[0] || s;
    var hint = '模型返回的内容无法解析为单个 JSON 对象。';
    if (/}\s*\{/.test(s) || /]\s*\{/.test(s)) hint = '模型连续输出了多段 JSON，已尝试逐段解析仍失败。';
    else if (!/[}\]]\s*$/.test(tail)) hint = 'JSON 似乎被截断（结尾缺少闭合括号），通常是 max_tokens 不足或输出中断。';
    throw new Error(hint + '已自动尝试括号配平、尾随逗号、智能引号与截断补全，仍无法解析。');
  }

  var STATUS = { pass: 1, flag: 1, fail: 1, unknown: 1 };
  var VERDICTS = { strong: 1, good: 1, moderate: 1, weak: 1, poor: 1 };

  function validateContract(data) {
    var errs = [];
    if (!data || typeof data !== 'object') throw new Error('返回内容不是对象');
    var score = Number(data.overallScore);
    if (!isFinite(score) || score < 0 || score > 100) errs.push('overallScore 缺失或不在 0-100');
    var conf = Number(data.confidence);
    if (!isFinite(conf) || conf < 0 || conf > 100) errs.push('confidence 缺失或不在 0-100');
    // unconstrainedScore 为可选字段：缺失/为 null 时由本地按维度重算，存在时必须合法
    if (data.unconstrainedScore !== undefined && data.unconstrainedScore !== null) {
      var un = Number(data.unconstrainedScore);
      if (!isFinite(un) || un < 0 || un > 100) errs.push('unconstrainedScore 不在 0-100');
    }
    // scoreRange / confidenceMeta 为 1.4.0 新增字段：缺失或结构不对时由本地重算，不判失败
    if (data.scoreRange !== undefined && data.scoreRange !== null) {
      var sr = data.scoreRange;
      var lo = Number(sr && sr.low), hi = Number(sr && sr.high);
      if (!sr || typeof sr !== 'object' || !isFinite(lo) || !isFinite(hi) || lo < 0 || hi > 100 || lo > hi) {
        errs.push('scoreRange 非法（需 low ≤ high，且都在 0-100）');
      }
    }
    if (data.confidenceMeta !== undefined && data.confidenceMeta !== null) {
      var cm = data.confidenceMeta;
      if (typeof cm !== 'object' || Array.isArray(cm)) errs.push('confidenceMeta 必须是对象');
      else if (cm.level !== undefined && ['high', 'medium', 'low'].indexOf(cm.level) === -1) errs.push('confidenceMeta.level 取值非法');
    }
    if (!VERDICTS[data.verdict]) errs.push('verdict 取值非法');
    if (!Array.isArray(data.dimensions) || !data.dimensions.length) errs.push('dimensions 为空');
    else {
      data.dimensions.forEach(function (d, i) {
        if (!d || typeof d !== 'object') { errs.push('dimensions[' + i + '] 非法'); return; }
        if (d.score !== null && (!isFinite(Number(d.score)) || Number(d.score) < 0 || Number(d.score) > 100)) errs.push('dimensions[' + i + '].score 非法');
        if (!isFinite(Number(d.weight))) errs.push('dimensions[' + i + '].weight 非法');
      });
    }
    if (!Array.isArray(data.hardConstraints)) errs.push('hardConstraints 缺失');
    else data.hardConstraints.forEach(function (h, i) {
      if (!h || !STATUS[h.status]) errs.push('hardConstraints[' + i + '].status 非法');
    });
    ['strengths', 'gaps'].forEach(function (k) {
      if (!Array.isArray(data[k])) errs.push(k + ' 必须是数组');
    });
    // perspective 为 1.3.0 新增字段：旧结果或模型漏写时不判失败，由本地兜底
    if (data.perspective !== undefined && data.perspective !== null) {
      var p = data.perspective;
      if (typeof p !== 'object' || Array.isArray(p)) errs.push('perspective 必须是对象');
      else {
        if (p.role !== undefined && p.role !== 'candidate' && p.role !== 'interviewer') errs.push('perspective.role 取值非法');
        if (p.sections !== undefined) {
          if (!Array.isArray(p.sections)) errs.push('perspective.sections 必须是数组');
          else p.sections.forEach(function (s, i) {
            if (!s || typeof s !== 'object') { errs.push('perspective.sections[' + i + '] 非法'); return; }
            if (s.items !== undefined && !Array.isArray(s.items)) errs.push('perspective.sections[' + i + '].items 必须是数组');
          });
        }
      }
    }
    if (errs.length) throw new Error('返回结构不符合契约：' + errs.slice(0, 3).join('；'));
    return data;
  }

  return {
    analyze: analyze,
    buildPrompt: buildPrompt,
    buildPerspective: buildPerspective,
    extractJSON: extractJSON,
    validateContract: validateContract,
    verdictOf: verdictOf,
    perspectiveMeta: perspectiveMeta,
    PERSPECTIVES: PERSPECTIVES,
    CONTRACT_VERSION: CONTRACT_VERSION,
    HARD_FAIL_SCORE: HARD_FAIL_SCORE,
    clampScore: clampScore,
    unconstrainedOf: unconstrainedOf,
    resolveHardConstraints: resolveHardConstraints,
    parseResume: parseResume,
    detectedSkills: detectedSkills,
    confidenceOf: confidenceOf,
    rangeOf: rangeOf,
    canonicalSkill: canonicalSkill,
    CONF_LEVELS: CONF_LEVELS,
    LEVEL_NAME: LEVEL_NAME,
    EQUIV: EQUIV,
    parseSalary: parseSalary,
    parseYearsRange: parseYearsRange,
    resumeYears: resumeYears,
    parseEdu: parseEdu,
    DEFAULT_DIMS: [
      { key: 'technical', label: '技术技能', weight: 30, on: true, hint: '硬技能覆盖与深度' },
      { key: 'experience', label: '经验匹配', weight: 25, on: true, hint: '年限、职责量级' },
      { key: 'behavior', label: '协作特质', weight: 15, on: true, hint: 'JD 中的软性要求' },
      { key: 'career', label: '职业方向', weight: 30, on: true, hint: '职能与行业连续性' }
    ]
  };
})();
