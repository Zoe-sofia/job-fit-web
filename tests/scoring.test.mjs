/*
 * 评分口径测试：匹配区间 / 置信度 / 同义词与等级 / 解析结果可编辑
 * 与 smoke.test.mjs 一样在 Node 的 vm 里加载浏览器版 engine.js，无需依赖。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function load() {
  const ctx = createContext({ console, setTimeout, clearTimeout });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  for (const f of ['assets/js/privacy.js', 'assets/js/engine.js']) {
    runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  return ctx.OfferFitEngine;
}

const CFG = {
  dims: [
    { key: 'technical', weight: 30, on: true },
    { key: 'experience', weight: 25, on: true },
    { key: 'behavior', weight: 15, on: true },
    { key: 'career', weight: 30, on: true }
  ],
  thresholds: { strong: 75, good: 60, moderate: 45 },
  hard: { location: true, experience: true, education: true, skills: true, salary: true }
};

// 信息齐全：JD 有任职要求段 + 年限 + 学历 + 技能筛选；简历有年限 / 学历 / 城市 / 多段实践
const FULL_JOB = {
  jobTitle: '高级前端工程师',
  company: 'ZZ网络科技有限公司',
  location: '深圳',
  salary: '25-40K',
  description: `岗位职责：
1. 负责核心业务前端架构设计与性能优化
2. 与产品、后端协作推进需求落地
任职要求：
1. 本科及以上学历，3-5 年前端经验
2. 精通 Vue / React，熟悉 TypeScript
3. 熟悉 Webpack 构建与性能优化，了解 Node.js`,
  skillsRequired: 'Vue, React, TypeScript, Webpack, 性能优化',
  expRequirement: '3-5 年',
  eduRequirement: '本科'
};

const FULL_RESUME = `张三  现居深圳
2018.09-2022.06  XX大学 计算机科学与技术 本科
2022.07-2025.11  YY科技有限公司  前端工程师
负责电商中台订单模块：使用 Vue3 + TypeScript 重构订单页，首屏从 2.4s 降至 0.9s
搭建前端监控体系，线上报错率下降 60%
精通 Vue 与 TypeScript，熟练使用 Webpack 做构建优化
与产品、后端、测试跨部门协作，主导 3 次大版本发布`;

// 信息稀薄：JD 只有一句话、没有年限/学历/技能筛选；简历只有一句话
const THIN_JOB = {
  jobTitle: '前端工程师',
  company: '某公司',
  location: '深圳',
  salary: '面议',
  description: '招前端，会 Vue 就行。'
};
const THIN_RESUME = '做过一些前端页面，写过 Vue。';

test('匹配区间包含单点分，且信息不足时区间更宽、置信度更低', () => {
  const E = load();
  const full = E.analyze({ job: FULL_JOB, resume: FULL_RESUME, prefs: { city: '深圳', salary: '30K' }, config: CFG });
  const thin = E.analyze({ job: THIN_JOB, resume: THIN_RESUME, prefs: {}, config: CFG });

  [full, thin].forEach((r) => {
    assert.ok(r.scoreRange && typeof r.scoreRange.low === 'number' && typeof r.scoreRange.high === 'number');
    assert.ok(r.scoreRange.low <= r.overallScore, '区间下界不得高于单点分');
    assert.ok(r.scoreRange.high >= r.overallScore, '区间上界不得低于单点分');
    assert.ok(r.scoreRange.low >= 0 && r.scoreRange.high <= 100);
  });

  assert.ok(full.confidence > thin.confidence, `信息齐全时置信度应更高：${full.confidence} vs ${thin.confidence}`);
  assert.ok(full.scoreRange.width < thin.scoreRange.width, `信息不足时区间应更宽：${full.scoreRange.width} vs ${thin.scoreRange.width}`);
  assert.equal(full.confidenceMeta.level, 'high');
  assert.equal(thin.confidenceMeta.level, 'low');
  assert.equal(thin.confidenceMeta.label, '低置信度');
  assert.ok(thin.confidenceMeta.reasons.length > 0, '低置信度必须给出具体原因');
});

test('免责只落在一处：summary 只写依据，数字由界面渲染', () => {
  const E = load();
  const r = E.analyze({ job: FULL_JOB, resume: FULL_RESUME, prefs: { city: '深圳', salary: '30K' }, config: CFG });
  assert.match(r.scoreNote, /规则/);
  assert.match(r.scoreNote, /不是录用概率/);
  assert.match(r.scoreNote, /不预测面试结果/);

  // summary 不再复述分数 / 区间 / 置信度 / 封顶，也不再带免责句
  assert.doesNotMatch(r.summary, /基于规则的匹配提示/);
  assert.doesNotMatch(r.summary, /不是录用概率/);
  assert.doesNotMatch(r.summary, /匹配区间/);
  assert.doesNotMatch(r.summary, /置信度/);
  assert.doesNotMatch(r.summary, /封顶/);
  assert.doesNotMatch(r.summary, new RegExp(String(r.overallScore) + '\\s*分'));

  // 最多两句，避免一段长文
  const sentences = r.summary.split(/[。！？]/).filter((s) => s.trim());
  assert.ok(sentences.length <= 2, `summary 应不超过两句：${r.summary}`);
});

test('硬性条件封顶时，区间上界不超过 44', () => {
  const E = load();
  const r = E.analyze({
    job: { ...FULL_JOB, eduRequirement: '博士' },
    resume: FULL_RESUME,
    prefs: { city: '深圳', salary: '30K' },
    config: CFG
  });
  assert.equal(r.scoreMeta.hardCapApplied, true);
  assert.ok(r.scoreRange.high <= E.HARD_FAIL_SCORE, `区间上界应被封顶：${r.scoreRange.high}`);
  assert.ok(r.scoreRange.low <= r.overallScore);
});

test('同义词：中英写法互通（数据分析 ≈ Data Analytics）', () => {
  const E = load();
  const job = {
    jobTitle: '数据分析师',
    company: 'BB',
    location: '上海',
    salary: '20-30K',
    description: '任职要求：\n1. 熟悉 Data Analytics，能独立完成归因分析\n2. 熟悉 SQL，3 年以上经验',
    skillsRequired: 'Data Analytics, SQL',
    expRequirement: '3 年以上',
    eduRequirement: '本科'
  };
  const resume = `李四  上海
2018.09-2022.06 某大学 统计学 本科
2019.07-2025.06 某电商公司 数据分析师
负责用户增长的数据分析，独立完成归因分析与 A/B 测试复盘，熟练使用 SQL 取数`;
  const r = E.analyze({ job, resume, prefs: { city: '上海', salary: '25K' }, config: CFG });
  const da = r.skills.find((s) => s.name === '数据分析');
  assert.ok(da, '应把 Data Analytics 归到「数据分析」这一项');
  assert.equal(da.status, 'matched');
  assert.ok(r.meta.skillCoverage >= 100, `覆盖应为 100%，实际 ${r.meta.skillCoverage}`);
});

test('同义词：行业缩写 S&OP 归到生产计划，且不误伤其他项', () => {
  const E = load();
  const job = {
    jobTitle: '供应链计划专员',
    company: 'CC',
    location: '广州',
    salary: '12-18K',
    description: '任职要求：\n1. 熟悉 S&OP 流程与需求计划\n2. 3 年以上制造业计划经验',
    expRequirement: '3 年以上',
    eduRequirement: '本科'
  };
  const resume = `王五  广州
2016.09-2020.06 某大学 物流管理 本科
2020.07-2025.06 某家电公司 计划专员
负责月度产销协同（S&OP）会议，输出需求计划并跟进排产，缺料率下降 30%`;
  const r = E.analyze({ job, resume, prefs: { city: '广州' }, config: CFG });
  const pp = r.skills.find((s) => s.name === '生产计划');
  assert.ok(pp && pp.status === 'matched', 'S&OP 应命中「生产计划」且有实践证据');
});

test('歧义缩写 PM 按上下文判定，判不出来不计分', () => {
  const E = load();
  const projectJob = {
    jobTitle: '项目经理',
    company: 'DD',
    location: '深圳',
    salary: '20-30K',
    description: '任职要求：\n1. 有 PM 经验，能推动跨部门项目交付与排期\n2. 3 年以上经验',
    expRequirement: '3 年以上',
    eduRequirement: '本科'
  };
  const resume = `赵六  深圳
2018.07-2025.06 某公司 项目经理
作为 PM 负责项目排期与交付，推动跨部门协同
本科`;
  const hit = E.analyze({ job: projectJob, resume, prefs: { city: '深圳' }, config: CFG });
  assert.equal(hit.skills.find((s) => s.name === '项目管理').status, 'matched', '项目语境下 PM → 项目管理');

  // 没有任何上下文词：PM 不应被算成任何技能
  const bare = E.analyze({
    job: { ...projectJob, description: '任职要求：\n1. 有 PM 经验\n2. 3 年以上经验' },
    resume,
    prefs: { city: '深圳' },
    config: CFG
  });
  assert.equal(bare.skills.filter((s) => s.name === '项目管理').length, 0, '上下文不足时不应强行判定');
});

test('Java 与 JavaScript 严格区分（双向都不互相命中）', () => {
  const E = load();
  // JD 要 Java，简历只有 JavaScript
  const r1 = E.analyze({
    job: {
      jobTitle: 'Java 后端工程师', company: 'EE', location: '深圳', salary: '20-30K',
      description: '任职要求：\n1. 精通 Java，熟悉 Spring Boot\n2. 3 年以上经验',
      skillsRequired: 'Java', expRequirement: '3 年以上', eduRequirement: '本科'
    },
    resume: '某公司 前端工程师\n负责用 JavaScript 开发管理后台，熟悉 ES6 与 CSS\n本科',
    prefs: { city: '深圳' }, config: CFG
  });
  assert.equal(r1.skills.find((s) => s.name === 'Java').status, 'missing', 'JavaScript 不得当成 Java');

  // JD 要 JavaScript，简历只有 Java
  const r2 = E.analyze({
    job: {
      jobTitle: '前端工程师', company: 'FF', location: '深圳', salary: '20-30K',
      description: '任职要求：\n1. 精通 JavaScript，熟悉 React\n2. 3 年以上经验',
      skillsRequired: 'JavaScript', expRequirement: '3 年以上', eduRequirement: '本科'
    },
    resume: '某公司 后端工程师\n负责 Java 服务开发，熟悉 Spring Boot 与 MySQL\n本科',
    prefs: { city: '深圳' }, config: CFG
  });
  assert.equal(r2.skills.find((s) => s.name === 'JavaScript').status, 'missing', 'Java 不得当成 JavaScript');
});

test('技能层级：JD 要精通、简历写了了解 → 降为半匹配并说明层级差', () => {
  const E = load();
  const r = E.analyze({
    job: {
      jobTitle: '前端工程师', company: 'GG', location: '深圳', salary: '20-30K',
      description: '任职要求：\n1. 精通 Vue，熟悉 TypeScript\n2. 3 年以上经验',
      skillsRequired: 'Vue', expRequirement: '3 年以上', eduRequirement: '本科'
    },
    resume: '某公司 前端\n了解 Vue，做过两个简单页面\n本科',
    prefs: { city: '深圳' }, config: CFG
  });
  const vue = r.skills.find((s) => s.name === 'Vue');
  assert.equal(vue.jdLevel, 4);
  assert.equal(vue.resLevel, 1);
  assert.equal(vue.status, 'partial', '层级差 ≥2 应降为半匹配');
  assert.match(vue.note, /层级差/);
  assert.match(vue.level, /了解/);
});

test('解析结果可编辑：年限 / 学历 / 城市 / 技能作为 overrides 参与重算', () => {
  const E = load();
  const base = {
    job: FULL_JOB,
    resume: '某公司 前端\n负责页面开发\n',
    prefs: {},
    config: CFG
  };
  const before = E.analyze(base);
  assert.equal(before.meta.years, null, '原文没有时间区间，应识别为未知');
  assert.equal(before.hardConstraints.find((h) => h.label === '经验年限').status, 'unknown');

  const after = E.analyze({
    ...base,
    overrides: { years: 4, edu: '本科', city: '深圳', skills: ['Vue', 'TypeScript'] }
  });
  assert.equal(after.meta.years, 4);
  assert.match(after.meta.yearsNote, /修正/);
  assert.equal(after.hardConstraints.find((h) => h.label === '经验年限').status, 'pass');
  assert.equal(after.hardConstraints.find((h) => h.label === '学历门槛').status, 'pass');
  assert.equal(after.hardConstraints.find((h) => h.label === '工作地点').status, 'pass');
  assert.equal(after.skills.find((s) => s.name === 'Vue').status, 'matched');
  assert.ok(after.overallScore > before.overallScore, '补全信息后分数应上升');
  assert.deepEqual(
    Object.keys(after.meta.overrides).sort().join(','),
    'city,edu,skills,years',
    '修正值要随结果留痕，便于记录与导出复现'
  );
});

test('解析结果可编辑：手动移除的技能按缺失处理', () => {
  const E = load();
  const r = E.analyze({
    job: FULL_JOB,
    resume: FULL_RESUME,
    prefs: { city: '深圳', salary: '30K' },
    config: CFG,
    overrides: { skillsOff: ['Vue'] }
  });
  const vue = r.skills.find((s) => s.name === 'Vue');
  assert.equal(vue.status, 'missing');
  assert.match(vue.note, /手动移除/);
});

test('parseResume 输出可编辑字段（年限 / 学历 / 城市 / 技能及层级）', () => {
  const E = load();
  const p = E.parseResume({ resume: FULL_RESUME, prefs: {} });
  assert.ok(p.years > 3 && p.years < 4.5, `应统计出约 3.3 年，实际 ${p.years}`);
  assert.equal(p.edu.name, '本科');
  assert.equal(p.city.city, '深圳');
  assert.ok(p.skills.length >= 4);
  assert.ok(p.skills.every((s) => s.name && typeof s.level === 'number'));
  const vue = p.skills.find((s) => s.name === 'Vue');
  assert.equal(vue.level, 4, '「精通 Vue」应识别为精通');
  assert.equal(vue.levelName, '精通');
});

test('同义词表不制造上下位误判：只写数仓不算会数据分析', () => {
  const E = load();
  const r = E.analyze({
    job: {
      jobTitle: '数据分析师', company: 'HH', location: '上海', salary: '20-30K',
      description: '任职要求：\n1. 熟悉数据分析与归因分析\n2. 3 年以上经验',
      skillsRequired: '数据分析', expRequirement: '3 年以上', eduRequirement: '本科'
    },
    resume: '某公司 数仓工程师\n负责数据仓库建模与 ETL 调度\n本科',
    prefs: { city: '上海' }, config: CFG
  });
  assert.equal(r.skills.find((s) => s.name === '数据分析').status, 'missing', '数仓经验不能自动等同数据分析');
});

/* ---------------- AI 模式：硬性条件与视角文案的口径一致性 ---------------- */

// 大专 + 缺少核心技能：本地规则会判定硬性条件未通过
const LOW_EDU_RESUME = `张三  现居深圳
2019.09-2022.06  XX职业技术学院  计算机应用  大专
2022.07-2025.11  YY科技有限公司  运营专员
负责日常数据整理与社群维护，使用 Excel 做周报
与产品、设计协作推进活动上线`;

test('硬性条件以本地规则为准：模型漏判 fail 时封顶不被绕过', () => {
  const E = load();
  const local = E.analyze({
    job: FULL_JOB, resume: LOW_EDU_RESUME,
    prefs: { city: '深圳', salary: '30K' }, config: CFG
  });
  assert.ok(local.scoreMeta.hardCapApplied, '本地应判定至少一项硬性条件未通过');
  assert.ok(local.overallScore <= E.HARD_FAIL_SCORE, '封顶后主分不得超过 44');

  // 模型自报「全部通过」：不得据此取消封顶（契约第五、七节）
  const apiList = local.hardConstraints.map((h) => ({ label: h.label, status: 'pass', note: '' }));
  const resolved = E.resolveHardConstraints(local.hardConstraints, apiList);
  assert.equal(resolved.length, local.hardConstraints.length);
  assert.ok(resolved.some((h) => h.status === 'fail'), '必须以本地判定为准');
  assert.deepEqual(resolved.map((h) => h.status), local.hardConstraints.map((h) => h.status),
    '整体采用本地判定，不逐项与模型混用');

  // 本地一条都没有时，才退回模型结果（避免门槛形同虚设）
  assert.equal(E.resolveHardConstraints([], apiList).length, local.hardConstraints.length);
  assert.ok(E.resolveHardConstraints([], apiList).every((h) => h.status === 'pass'));

  // 非法状态被丢弃，不进入渲染
  assert.equal(E.resolveHardConstraints([{ label: 'X', status: 'nope' }], []).length, 0);
  assert.equal(E.resolveHardConstraints(null, null).length, 0);
});

test('切换视角只改措辞：视角文案复用传入的分数事实，不引入新数字', () => {
  const E = load();
  const base = E.analyze({
    job: FULL_JOB, resume: LOW_EDU_RESUME,
    prefs: { city: '深圳', salary: '30K' }, config: CFG, perspective: 'interviewer'
  });
  const facts = { overall: 74, confidence: 48, confLevel: 'low', confLabel: '低置信度', rangeText: '60–88', verdict: 'good' };
  const pv = E.analyze({
    job: FULL_JOB, resume: LOW_EDU_RESUME,
    prefs: { city: '深圳', salary: '30K' }, config: CFG, perspective: 'interviewer', scoreFacts: facts
  });

  // 分数事实不得被改写：传入的只是措辞素材
  assert.equal(pv.overallScore, base.overallScore, '视角重排不得改变主分');
  assert.equal(pv.unconstrainedScore, base.unconstrainedScore);
  assert.deepEqual(pv.scoreRange, base.scoreRange);
  assert.equal(pv.confidence, base.confidence);

  // 抬头引用的是传入的那组数字，与上方读数一致
  assert.match(pv.perspective.headline, /候选人匹配度 74 分/);
  assert.match(pv.perspective.headline, /60–88/);
  assert.match(pv.perspective.headline, /低置信度 48%/);
  assert.doesNotMatch(pv.perspective.headline, new RegExp('候选人匹配度 ' + base.overallScore + ' 分'),
    '抬头不能出现与读数不一致的第二个分数');
  assert.equal(pv.perspective.role, 'interviewer');
  assert.ok(pv.perspective.sections.length >= 3);
});
