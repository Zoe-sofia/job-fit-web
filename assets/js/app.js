/* ============================================================
   app.js — 交互、校验、渲染
   隐私约定：
   1) API Key 只存在于本模块的闭包变量中，不写 localStorage / sessionStorage，
      不进入 console，不进入 DOM 文本（输入框外），不随报告导出。
   2) 简历原文只在本页内存中；发送给模型前默认脱敏。
   3) 分析记录每次都独立追加保存：同一岗位的多次分析、同一结果的多个视角
      都是各自一条记录，只按记录 id 去重，不按岗位覆盖或合并。
      默认写入 localStorage（可关掉改为仅本标签页的 sessionStorage），可一键清除。
   ============================================================ */
(function () {
  'use strict';

  var P = window.OfferFitPrivacy;
  var E = window.OfferFitEngine;
  var IMP = window.OfferFitImport;
  var ST = window.OfferFitStore;
  var RX = window.OfferFitRecordExport;

  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var LS_CFG = 'offerfit.config.v1';
  var REC_KEY = 'offerfit.records.v1';       // 记录库：两个存储位置共用同一个键
  var LEGACY_HIST = 'offerfit.session.v1';   // 旧版会话记录，启动时一次性迁移

  var S = {
    resumeRaw: '',
    fileName: '',
    masked: true,
    shield: true,
    engine: 'local',
    engineCollapsed: false,
    apiKey: '',
    keyTouched: false,
    maskSend: true,
    keepHist: true,
    outfmt: 'detailed',
    perspective: 'candidate',
    dims: [],
    thresholds: { strong: 75, good: 60, moderate: 45 },
    hard: { location: true, experience: true, education: true, skills: true, salary: true },
    prefs: { city: '', salary: '' },
    result: null,
    resultSig: '',
    // 简历解析结果的「手动修正」：只覆盖解析值，不改简历原文
    prs: { years: '', edu: '', city: '', off: [], add: [] },
    prsTouched: { years: false, edu: false, city: false },
    prsAuto: null,
    history: [],
    histDeleted: [],
    // 批量操作：只存 id，列表重新渲染后仍保持勾选；已删除/已不存在的 id 会被过滤掉
    histPicked: [],
    histWarn: '',
    repoTried: false,
    busy: false
  };

  // 颜色一律用 CSS 变量，明暗主题下自动适配对比度
  var V = {
    strong: { label: '强匹配', color: 'var(--green)', soft: 'var(--green-soft)' },
    good: { label: '良好', color: 'var(--brand)', soft: 'var(--brand-soft)' },
    moderate: { label: '一般', color: 'var(--amber)', soft: 'var(--amber-soft)' },
    weak: { label: '偏弱', color: 'var(--orange)', soft: 'var(--orange-soft)' },
    poor: { label: '不匹配', color: 'var(--red)', soft: 'var(--red-soft)' }
  };

  /* ================= 初始化 ================= */
  function init() {
    S.dims = E.DEFAULT_DIMS.map(function (d) {
      return { key: d.key, label: d.label, weight: d.weight, on: true, hint: d.hint };
    });
    restoreConfig();
    S.history = loadStoredRecords();
    renderDims();
    bind();
    // 密码管理器可能在加载后把上次保存的密钥偷偷填回来：那等于「刷新后仍在」，
    // 也会让用户以为「改好的 Key 又变回旧的了」，所以只清自动填充的值，不动手输的
    dropAutofillKey();
    setTimeout(dropAutofillKey, 500);
    syncSettingsUI();
    syncPerspectiveUI();
    updateWeightSum();
    updateEngineUI();
    updateCounts();
    updateShield();
    syncParsed();
    syncTheme();
    renderHistory();
    loadRepoBaseline();
  }
  /* ================= 主题 ================= */
  function syncTheme() {
    var T = window.OfferFitTheme;
    var btn = $('btnTheme');
    if (!T || !btn) return;
    var dark = T.get() === 'dark';
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    btn.setAttribute('aria-label', dark ? '切换到明亮模式' : '切换到夜间模式');
    btn.title = dark ? '当前：夜间模式（点击切换）' : '当前：明亮模式（点击切换）';
  }

  function restoreConfig() {
    var raw = null;
    try { raw = localStorage.getItem(LS_CFG); } catch (e) { raw = null; }
    if (!raw) return;
    var c;
    try { c = JSON.parse(raw); } catch (e) { return; }
    if (!c || typeof c !== 'object') return;
    if (Array.isArray(c.dims)) {
      c.dims.forEach(function (saved) {
        for (var i = 0; i < S.dims.length; i++) {
          if (S.dims[i].key === saved.key) {
            if (typeof saved.weight === 'number' && saved.weight >= 0 && saved.weight <= 100) S.dims[i].weight = saved.weight;
            if (typeof saved.on === 'boolean') S.dims[i].on = saved.on;
          }
        }
      });
    }
    if (c.thresholds) {
      ['strong', 'good', 'moderate'].forEach(function (k) {
        var v = Number(c.thresholds[k]);
        if (isFinite(v) && v > 0 && v <= 100) S.thresholds[k] = v;
      });
    }
    if (c.hard) {
      Object.keys(S.hard).forEach(function (k) { if (typeof c.hard[k] === 'boolean') S.hard[k] = c.hard[k]; });
    }
    if (c.outfmt && ['detailed', 'brief', 'json'].indexOf(c.outfmt) !== -1) S.outfmt = c.outfmt;
    if (c.perspective === 'candidate' || c.perspective === 'interviewer') S.perspective = c.perspective;
    if (typeof c.maskSend === 'boolean') S.maskSend = c.maskSend;
    if (typeof c.keepHist === 'boolean') S.keepHist = c.keepHist;
  }

  function saveConfig() {
    var payload = {
      dims: S.dims.map(function (d) { return { key: d.key, weight: d.weight, on: d.on }; }),
      thresholds: S.thresholds,
      hard: S.hard,
      outfmt: S.outfmt,
      perspective: S.perspective,
      maskSend: S.maskSend,
      keepHist: S.keepHist
    };
    try { localStorage.setItem(LS_CFG, JSON.stringify(payload)); } catch (e) { /* 存储被禁用时静默降级 */ }
  }

  /* ================= 维度设置 ================= */
  function renderDims() {
    var box = $('dims');
    box.innerHTML = S.dims.map(function (d) {
      return '<div class="dimrow' + (d.on ? '' : ' is-off') + '" data-key="' + d.key + '">' +
        '<span class="dimrow__cb"><input type="checkbox" id="dim-on-' + d.key + '"' + (d.on ? ' checked' : '') +
        ' aria-label="启用' + esc(d.label) + '维度"></span>' +
        '<label class="dimrow__name" for="dim-w-' + d.key + '">' + esc(d.label) +
        '<em>' + esc(d.hint || '') + '</em></label>' +
        '<input type="number" id="dim-w-' + d.key + '" min="0" max="100" step="1" value="' + d.weight +
        '" aria-label="' + esc(d.label) + '权重">' +
        '</div>';
    }).join('');
  }

  function updateWeightSum() {
    var sum = 0, onCount = 0;
    S.dims.forEach(function (d) { if (d.on) { sum += Number(d.weight) || 0; onCount++; } });
    var el = $('wSum');
    el.textContent = '合计 ' + (Math.round(sum * 10) / 10) + (sum === 100 ? '' : ' / 100');
    el.classList.toggle('is-bad', sum !== 100 || onCount === 0);
  }

  /* ================= 事件 ================= */
  function bind() {
    // 简历输入
    var ta = $('resumeText');
    var timer = null;
    ta.addEventListener('input', function () {
      S.resumeRaw = ta.value;
      clearFieldError('resumeErr');
      clearInvalid(ta);
      updateCounts();
      updateShield();
      clearTimeout(timer);
      timer = setTimeout(function () { updatePreview(); syncParsed(); }, 180);
    });

    $('tab-paste').addEventListener('click', function () { switchTab('paste'); });
    $('tab-file').addEventListener('click', function () { switchTab('file'); });

    $('resumeFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) handleFile(f);
    });

    var dz = $('dropzone');
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      dz.addEventListener(ev, function () { dz.classList.remove('is-over'); });
    });
    dz.addEventListener('drop', function (e) {
      e.preventDefault();
      dz.classList.remove('is-over');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f); else showFileError('没有检测到文件，请重新拖拽。');
    });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('resumeFile').click(); }
    });

    // 防止拖到页面空白处时浏览器直接打开文件；输入框内仍允许拖入文本
    ['dragover', 'drop'].forEach(function (ev) {
      document.addEventListener(ev, function (e) {
        var t = e.target;
        var inField = t && t.closest && t.closest('input, textarea');
        if (!inField) e.preventDefault();
      }, false);
    });

    $('btnToggleMask').addEventListener('click', toggleMask);

    /* 解析结果可编辑：字段改动只标记「已手改」，真正重算要点按钮 */
    if ($('prsYears')) {
      $('prsYears').addEventListener('input', function () {
        S.prs.years = this.value;
        S.prsTouched.years = true;
        renderPrsNote();
      });
      $('prsEdu').addEventListener('change', function () {
        S.prs.edu = this.value;
        S.prsTouched.edu = true;
        renderPrsNote();
      });
      $('prsCity').addEventListener('input', function () {
        S.prs.city = this.value;
        S.prsTouched.city = true;
        renderPrsNote();
      });

      function addSkill() {
        var el = $('prsSkillAdd');
        var v = String(el.value || '').trim();
        if (!v) return;
        var name = E.canonicalSkill(v);
        var exists = (S.prsAuto && S.prsAuto.skills || []).some(function (s) { return s.name === name; });
        if (name && S.prs.off.indexOf(name) !== -1) {
          S.prs.off = S.prs.off.filter(function (x) { return x !== name; });
        } else if (name && !exists && S.prs.add.indexOf(name) === -1) {
          S.prs.add.push(name);
        }
        el.value = '';
        renderPrsSkills();
        renderPrsNote();
      }
      $('btnPrsAdd').addEventListener('click', addSkill);
      $('prsSkillAdd').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); addSkill(); }
      });
      $('prsSkills').addEventListener('click', function (e) {
        var restore = e.target.closest('#btnPrsRestore');
        if (restore) {
          S.prs.off = [];
          renderPrsSkills();
          renderPrsNote();
          return;
        }
        var x = e.target.closest('.chipchip__x');
        if (!x) return;
        var name = x.getAttribute('data-skill');
        if (x.getAttribute('data-added') === '1') {
          S.prs.add = S.prs.add.filter(function (n) { return n !== name; });
        } else if (S.prs.off.indexOf(name) === -1) {
          S.prs.off.push(name);
        }
        renderPrsSkills();
        renderPrsNote();
      });
      $('btnPrsReset').addEventListener('click', function () {
        syncParsed(true);
        flash(this, '已恢复自动解析');
      });
      $('btnPrsApply').addEventListener('click', applyParsed);
    }

    // 隐私遮罩：未聚焦时遮住原始输入，避免旁人一眼看到联系方式
    $('resumeText').addEventListener('focus', updateShield);
    $('resumeText').addEventListener('blur', function () { setTimeout(updateShield, 60); });
    $('taMask').addEventListener('click', function () { $('resumeText').focus(); });
    $('btnShield').addEventListener('click', function () {
      S.shield = !S.shield;
      updateShield();
    });

    $('description').addEventListener('input', function () { updateCounts(); clearFieldError('err-description'); clearInvalid(this); });
    ['jobTitle', 'company', 'location', 'salary', 'sourceUrl'].forEach(function (id) {
      $(id).addEventListener('input', function () { clearFieldError('err-' + id); clearInvalid(this); });
    });

    // 引擎切换
    $$('input[name=engine]').forEach(function (r) {
      r.addEventListener('change', function () { S.engine = r.value; updateEngineUI(); });
    });
    // 引擎折叠：收起只隐藏表单，不改变任何配置项
    $('btnEngineTog').addEventListener('click', function () { setEngineCollapsed(!S.engineCollapsed); });

    // 分析视角：只改变报告口径，不参与打分
    $$('input[name=perspective]').forEach(function (r) {
      r.addEventListener('change', function () {
        S.perspective = r.value === 'interviewer' ? 'interviewer' : 'candidate';
        saveConfig();
        syncPerspectiveUI();
        refreshPerspective();
      });
    });
    $('apiNoKey').addEventListener('change', function () {
      applyNoKeyUI(this.checked);
      clearFieldError('err-apiKey');
      markApiEdited(this.checked ? '已改为「无需密钥」：本次请求不会带上 Authorization，请重新测试连接。' : '已取消「无需密钥」：将使用输入框里的 Key，请重新测试连接。');
    });
    $('btnToggleKey').addEventListener('click', toggleKey);
    $('btnClearKey').addEventListener('click', clearKey);
    $('btnTestApi').addEventListener('click', testApi);
    ['apiBase', 'apiModel', 'apiKey'].forEach(function (id) {
      var el = $(id);
      el.addEventListener('input', function () {
        clearFieldError('err-' + id);
        clearInvalid(el);
        if (id === 'apiKey') {
          S.apiKey = el.value;
          // 一旦真的输入了密钥，就自动取消「无需密钥」：
          // 否则用户填了 Key 却仍被当作无密钥请求，只会看到 401 而不知道是被谁挡住的
          if ($('apiNoKey').checked && el.value.trim()) {
            $('apiNoKey').checked = false;
            applyNoKeyUI(false);
          }
        }
        markApiEdited(id === 'apiKey' ? '密钥已修改，请点「测试连接」验证新 Key。' : '配置已修改，请重新测试连接。');
      });
      // 浏览器自动填充 / 密码管理器可能只触发 change 不触发 input
      el.addEventListener('change', function () {
        if (id === 'apiKey') S.apiKey = el.value;
        if (id === 'apiKey' && $('apiNoKey').checked && el.value.trim()) {
          $('apiNoKey').checked = false;
          applyNoKeyUI(false);
        }
      });
    });
    // 密钥只进入闭包变量；阻止浏览器自动填充覆盖
    $('apiKey').setAttribute('autocomplete', 'new-password');
    $('apiKey').addEventListener('keydown', function () { S.keyTouched = true; });
    $('apiKey').addEventListener('paste', function () {
      var el = this;
      S.keyTouched = true;
      setTimeout(function () { S.apiKey = el.value; }, 0);
    });
    applyNoKeyUI($('apiNoKey').checked);

    // 维度
    $('dims').addEventListener('input', function (e) {
      var row = e.target.closest('.dimrow');
      if (!row) return;
      var key = row.getAttribute('data-key');
      var idx = indexOfDim(key);
      if (idx < 0) return;
      if (e.target.type === 'checkbox') {
        S.dims[idx].on = e.target.checked;
        row.classList.toggle('is-off', !e.target.checked);
      } else {
        var v = Number(e.target.value);
        S.dims[idx].weight = isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
      }
      clearFieldError('err-weights');
      updateWeightSum();
      saveConfig();
    });
    $('btnNormW').addEventListener('click', normalizeWeights);
    $('btnResetSet').addEventListener('click', function () {
      S.dims = E.DEFAULT_DIMS.map(function (d) { return { key: d.key, label: d.label, weight: d.weight, on: true, hint: d.hint }; });
      S.thresholds = { strong: 75, good: 60, moderate: 45 };
      S.hard = { location: true, experience: true, education: true, skills: true, salary: true };
      S.outfmt = 'detailed';
      S.perspective = 'candidate';
      S.maskSend = true;
      renderDims();
      syncSettingsUI();
      syncPerspectiveUI();
      updateWeightSum();
      saveConfig();
      clearFieldError('err-weights');
    });

    ['thStrong', 'thGood', 'thModerate'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        var map = { thStrong: 'strong', thGood: 'good', thModerate: 'moderate' };
        var v = Number(this.value);
        if (isFinite(v)) S.thresholds[map[id]] = Math.max(1, Math.min(100, v));
        clearFieldError('err-weights');
        saveConfig();
      });
    });
    ['hcLocation', 'hcExperience', 'hcEducation', 'hcSkills', 'hcSalary'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        var map = { hcLocation: 'location', hcExperience: 'experience', hcEducation: 'education', hcSkills: 'skills', hcSalary: 'salary' };
        S.hard[map[id]] = this.checked;
        saveConfig();
      });
    });
    $$('input[name=outfmt]').forEach(function (r) {
      r.addEventListener('change', function () {
        S.outfmt = r.value;
        saveConfig();
        if (S.result) applyFormat();
      });
    });
    $('optMaskSend').addEventListener('change', function () { S.maskSend = this.checked; saveConfig(); });
    $('optKeep').addEventListener('change', function () {
      S.keepHist = this.checked;
      saveConfig();
      // 切换存储位置：开→本机长期保存；关→仅本标签页有效。已有记录一条不丢。
      if (this.checked) S.history = ST.merge(S.history, loadStoredRecords());
      persistHistory();
      renderHistory();
      if (S.result && !hasRecordFor(S.result)) pushHistory(S.result);
    });
    ['prefCity', 'prefSalary'].forEach(function (id) {
      $(id).addEventListener('input', function () { S.prefs[id === 'prefCity' ? 'city' : 'salary'] = this.value; });
    });

    // 分析
    $('btnAnalyze').addEventListener('click', run);
    $('alertClose').addEventListener('click', hideAlert);
    $('alertList').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-target]');
      if (!b) return;
      if (needsEngineOpen(b.getAttribute('data-target'))) setEngineCollapsed(false);
      var el = $(b.getAttribute('data-target'));
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        try { el.focus({ preventScroll: true }); } catch (err) { el.focus(); }
      }
    });

    // 明暗主题
    $('btnTheme').addEventListener('click', function () {
      if (window.OfferFitTheme) window.OfferFitTheme.toggle();
      syncTheme();
    });
    try {
      var mqDark = window.matchMedia('(prefers-color-scheme: dark)');
      var onSysTheme = function () {
        if (!(window.OfferFitTheme && window.OfferFitTheme.hasChoice())) syncTheme();
      };
      if (mqDark.addEventListener) mqDark.addEventListener('change', onSysTheme);
      else if (mqDark.addListener) mqDark.addListener(onSysTheme);
    } catch (e) { /* 老浏览器忽略 */ }

    // 记录详情
    $('histList').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.histitem') : null;
      if (!b) return;
      openHist(b.getAttribute('data-id'));
    });
    $('btnHistClose').addEventListener('click', closeHist);
    $('btnHistLoad').addEventListener('click', function () { loadHist(histSel); });
    $('btnHistDel').addEventListener('click', function () { delHist(histSel); });
    $('btnHistExport').addEventListener('click', exportRecords);
    // 勾选：只更新选中集合与按钮状态，不重绘列表（避免打断滚动位置）
    $('histList').addEventListener('change', function (e) {
      var box = e.target;
      if (!box || !box.classList || !box.classList.contains('histpick')) return;
      var id = box.getAttribute('data-id');
      if (!id) return;
      var i = S.histPicked.indexOf(id);
      if (box.checked) { if (i === -1) S.histPicked.push(id); }
      else if (i !== -1) S.histPicked.splice(i, 1);
      pickMsg('');
      syncHistPickBar();
    });
    $('histSelAll').addEventListener('change', function () {
      var on = this.checked;
      S.histPicked = on ? S.history.map(function (r) { return r.id; }) : [];
      $$('.histpick').forEach(function (box) { box.checked = on; });
      pickMsg('');
      syncHistPickBar();
    });
    $('btnHistExportSel').addEventListener('click', exportPicked);
    $('btnHistDelSel').addEventListener('click', deletePicked);
    $('histDlg').addEventListener('click', function (e) { if (e.target === this) closeHist(); });
    $('histDlg').addEventListener('close', function () { histSel = null; });

    $('btnCopy').addEventListener('click', copyJSON);
    $('btnMd').addEventListener('click', downloadMd);
    $('btnClearJob').addEventListener('click', clearJob);
    $('btnClearAll').addEventListener('click', clearAll);
    $('btnClearHist').addEventListener('click', function () {
      if (!S.history.length) { flash(this, '暂无记录'); return; }
      if (!window.confirm('将删除本机保存的 ' + S.history.length + ' 条分析记录（含各视角与多次分析），操作不可撤销。\n如需留档，请先「导出 Excel」。是否继续？')) return;
      clearHistory();
      flash(this, '已清除');
    });
  }

  function switchTab(which) {
    var paste = which === 'paste';
    $('tab-paste').classList.toggle('is-on', paste);
    $('tab-file').classList.toggle('is-on', !paste);
    $('tab-paste').setAttribute('aria-selected', paste ? 'true' : 'false');
    $('tab-file').setAttribute('aria-selected', paste ? 'false' : 'true');
    $('tab-paste').tabIndex = paste ? 0 : -1;
    $('tab-file').tabIndex = paste ? -1 : 0;
    $('panel-paste').hidden = !paste;
    $('panel-file').hidden = paste;
  }

  /* ================= 分析引擎 ================= */
  // 收起后的标题行摘要：不展开也能看出当前用哪个引擎、是否已连通
  function engineSummary() {
    if (S.engine !== 'api') return '本地规则引擎 · 离线可跑 · 无需密钥';
    var el = $('apiModel');
    var model = el && el.value ? el.value.trim() : '';
    var st = $('apiStatus');
    var ok = !!(st && /is-ok/.test(st.className));
    return 'AI 模型 API' + (model ? ' · ' + model : '') + (ok ? ' · 已连通' : ' · 展开可修改配置');
  }

  function setEngineCollapsed(collapsed) {
    var mod = $('engineMod'), body = $('engineBody'), btn = $('btnEngineTog'), txt = $('btnEngineTogTxt');
    if (!mod || !body || !btn) return;
    S.engineCollapsed = !!collapsed;
    mod.classList.toggle('is-collapsed', S.engineCollapsed);
    body.hidden = S.engineCollapsed;
    btn.setAttribute('aria-expanded', S.engineCollapsed ? 'false' : 'true');
    if (txt) txt.textContent = S.engineCollapsed ? '展开' : '收起';
    syncEngineNote();
  }

  function syncEngineNote() {
    var note = $('engineSum');
    if (!note) return;
    note.textContent = S.engineCollapsed ? engineSummary() : '决定结果由谁生成，可随时切换';
  }

  // 收起状态下接口相关报错会落在隐藏区域，先展开再定位
  function needsEngineOpen(target) {
    return !!target && ['apiBase', 'apiModel', 'apiKey'].indexOf(target) !== -1;
  }

  function updateEngineUI() {
    var api = S.engine === 'api';
    $('apiBox').hidden = !api;
    $('runHint').textContent = api
      ? 'AI 模型 API · 需要密钥 · 速度取决于接口'
      : '本地引擎 · 无需密钥 · 约 1 秒完成';
    syncEngineNote();
  }

  /* ================= 分析视角 ================= */
  function pmeta() { return E.perspectiveMeta(S.perspective); }

  function syncPerspectiveUI() {
    var m = pmeta();
    $$('input[name=perspective]').forEach(function (r) { r.checked = r.value === m.key; });
    var hint = $('roleHint');
    if (hint) hint.textContent = m.desc;
    var btn = $('btnAnalyzeTxt');
    if (btn && !S.busy && S.result) btn.textContent = '按' + m.label + '重新分析';
    else if (btn && !S.busy) btn.textContent = '开始匹配分析';
  }

  // 输入指纹：视角切换时，只有输入没变才敢在已有结果上就地重算建议
  function inputSignature() {
    var resume = S.resumeRaw;
    return JSON.stringify({
      job: collectJob(),
      cfg: collectConfig(),
      prefs: { city: $('prefCity').value.trim(), salary: $('prefSalary').value.trim() },
      ov: overridesOf(),
      resume: resume.length + '|' + resume.slice(0, 32) + '|' + resume.slice(-32)
    });
  }

  // 视角重排用：把既有结果的分数事实取出来，交给引擎写措辞。
  // 切换视角只换说法，不能引入新的数字（契约第八节硬约束 1）。
  function scoreFactsOf(r) {
    if (!r) return null;
    var cm = r.confidenceMeta || {};
    var sr = r.scoreRange;
    return {
      overall: r.overallScore,
      unconstrained: r.unconstrainedScore,
      confidence: r.confidence,
      confLevel: cm.level || '',
      confLabel: cm.label || '',
      rangeText: (sr && typeof sr.low === 'number' && typeof sr.high === 'number') ? sr.low + '–' + sr.high : '',
      verdict: r.verdict || ''
    };
  }

  function refreshPerspective() {
    if (!S.result) return;
    var m = pmeta();
    if (inputSignature() !== S.resultSig) {
      $('runHint').textContent = '已切换为「' + m.label + '」，重新分析后报告会按该视角生成';
      return;
    }
    try {
      var local = E.analyze({
        resume: S.resumeRaw,
        job: collectJob(),
        prefs: { city: $('prefCity').value.trim(), salary: $('prefSalary').value.trim() },
        config: collectConfig(),
        engine: 'local',
        perspective: S.perspective,
        overrides: overridesOf(),
        scoreFacts: scoreFactsOf(S.result)
      });
      // 只换视角相关文案，分数与证据保持原样
      S.result.perspective = local.perspective;
      S.result.recommendation = local.recommendation;
      if (S.result.meta) S.result.meta.perspective = m.key;
      renderPerspective(S.result.perspective);
      $('rec').textContent = S.result.recommendation || '—';
      $('jsonOut').textContent = JSON.stringify(toContract(S.result), null, 2);
      applyFormat();
      $('runHint').textContent = (S.result.meta && S.result.meta.engine === 'api' ? 'AI 模型 · ' : '本地引擎 · ') +
        '已切换为「' + m.label + '」，建议段落已更新（分数不变）';
      // 切换视角也是一次独立分析：单独成一条记录，不覆盖原来那条
      pushHistory(S.result);
    } catch (e) {
      $('runHint').textContent = '已切换为「' + m.label + '」，重新分析后报告会按该视角生成';
    }
  }

  function toggleKey() {
    var input = $('apiKey');
    var btn = $('btnToggleKey');
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? '隐藏' : '显示';
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? '隐藏密钥' : '显示密钥');
  }

  /* ---------- API Key：任何时候都必须可编辑 ---------- */
  // 「无需密钥」只影响是否发送 Authorization，不再把输入框置灰。
  // 之前用 disabled 表达这个状态，结果是勾上之后用户点不进、也改不掉，
  // 只能去猜是哪个开关锁住了输入框。
  function applyNoKeyUI(noKey) {
    var el = $('apiKey');
    if (!el) return;
    el.disabled = false;
    el.removeAttribute('disabled');
    el.classList.toggle('is-skipped', !!noKey);
    var req = $('keyReq');
    if (req) req.style.display = noKey ? 'none' : '';
    var skip = $('keySkipNote');
    if (skip) skip.hidden = !noKey;
    var tg = $('btnToggleKey');
    if (tg) tg.disabled = false;
  }

  // 请求一律以输入框当前值为准：自动填充、程序赋值、粘贴都能读到最新值
  function keyValue() {
    var el = $('apiKey');
    if (el) S.apiKey = String(el.value || '');
    return S.apiKey;
  }

  function clearKey() {
    var el = $('apiKey');
    if (!el) return;
    el.value = '';
    S.apiKey = '';
    clearFieldError('err-apiKey');
    clearInvalid(el);
    markApiEdited('密钥已清空，请输入或粘贴新的 Key。');
    focusKey(false);
  }

  function focusKey(selectAll) {
    var el = $('apiKey');
    if (!el) return;
    if (document.activeElement !== el) {
      try { el.focus(); } catch (e) { /* 忽略 */ }
    }
    if (selectAll) { try { el.select(); } catch (e) { /* 忽略 */ } }
  }

  // 配置一改，旧的测试结论就不再成立：把「鉴权失败」这类红字换成待重测提示，
  // 否则用户改完 Key 仍盯着上一轮的 401，会以为修改没生效。
  function markApiEdited(msg) {
    var st = $('apiStatus');
    var btn = $('btnTestApi');
    if (!st || (btn && btn.disabled)) return;
    if (!String(st.textContent || '').trim()) return;
    st.textContent = msg;
    st.className = 'apistat';
  }

  // 只处理浏览器自动填充进来的值：用户自己敲的不碰
  function dropAutofillKey() {
    var el = $('apiKey');
    if (!el || !el.value || S.keyTouched) return;
    var autofilled = false;
    try { autofilled = el.matches(':-webkit-autofill'); } catch (e) { autofilled = false; }
    if (!autofilled) return;
    el.value = '';
    S.apiKey = '';
  }

  /* ================= 简历预览 / 脱敏 ================= */
  function updatePreview() {
    var raw = S.resumeRaw;
    var box = $('privacyBox');
    if (!raw || !raw.replace(/\s/g, '')) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    var m = P.mask(raw);
    var stat = m.total ? '已隐藏 ' + m.total + ' 处（' + P.describe(m.counts) + '）' : '未检测到需要隐藏的敏感信息';
    $('maskStat').textContent = stat;
    if (S.masked) {
      $('resumePreview').innerHTML = P.maskHtml(raw);
      $('maskBtnTxt').textContent = '显示原文';
      $('btnToggleMask').setAttribute('aria-pressed', 'true');
    } else {
      $('resumePreview').textContent = raw;
      $('maskBtnTxt').textContent = '隐藏敏感信息';
      $('btnToggleMask').setAttribute('aria-pressed', 'false');
    }
  }

  function updateShield() {
    var has = S.resumeRaw.replace(/\s/g, '').length > 0;
    var focused = document.activeElement === $('resumeText');
    var show = S.shield && has && !focused;
    $('taWrap').classList.toggle('is-masked', show);
    $('taMask').hidden = !show;
    var btn = $('btnShield');
    if (btn) {
      btn.setAttribute('aria-pressed', S.shield ? 'true' : 'false');
      btn.textContent = '隐私遮罩：' + (S.shield ? '开' : '关');
    }
  }

  function toggleMask() {
    S.masked = !S.masked;
    updatePreview();
  }

  function updateCounts() {
    var r = $('resumeText').value.replace(/\s/g, '').length;
    $('resumeCount').textContent = r + ' 字';
    $('resumeHint').textContent = r === 0 ? '建议 300 字以上' : (r < 80 ? '内容偏短，判断会不稳定' : (r < 300 ? '可继续补充项目细节' : '信息量足够'));
    var d = $('description').value.replace(/\s/g, '').length;
    $('descCount').textContent = d + ' 字';
  }

  /* ================= 简历解析结果（可编辑） =================
     解析出来的字段允许直接改：技能 / 年限 / 学历 / 城市。
     改完点「应用并重新计算」把修正值作为 overrides 传给引擎，
     重算只覆盖解析结论，不改简历原文，也不编造证据。 */
  var EDU_OPTS = ['', '大专', '本科', '硕士', '博士', '未识别'];

  function syncParsed(force) {
    var box = $('parsedBox');
    if (!box) return;
    var raw = S.resumeRaw;
    if (!raw || raw.replace(/\s/g, '').length < 20) {
      box.hidden = true;
      S.prsAuto = null;
      return;
    }
    var auto = E.parseResume({ resume: raw, prefs: { city: $('prefCity') ? $('prefCity').value.trim() : '' } });
    S.prsAuto = auto;
    box.hidden = false;

    // 未手动改过的字段跟随自动解析；改过的保留用户值
    if (force || !S.prsTouched.years) S.prs.years = auto.years == null ? '' : String(auto.years);
    if (force || !S.prsTouched.edu) S.prs.edu = auto.edu ? auto.edu.name : '';
    if (force || !S.prsTouched.city) S.prs.city = (auto.city && auto.city.city) || '';
    if (force) { S.prs.off = []; S.prs.add = []; S.prsTouched = { years: false, edu: false, city: false }; }

    $('prsYears').value = S.prs.years;
    $('prsEdu').value = EDU_OPTS.indexOf(S.prs.edu) === -1 ? '' : S.prs.edu;
    $('prsCity').value = S.prs.city;
    renderPrsSkills();
    renderPrsNote();
  }

  function renderPrsSkills() {
    var wrap = $('prsSkills');
    if (!wrap) return;
    var auto = (S.prsAuto && S.prsAuto.skills) || [];
    var chips = [];
    auto.forEach(function (s) {
      if (S.prs.off.indexOf(s.name) !== -1) return;
      chips.push({ name: s.name, lv: s.levelName || '', on: true });
    });
    S.prs.add.forEach(function (n) {
      chips.push({ name: n, lv: '', on: true, added: true });
    });
    var html = chips.map(function (c) {
      return '<span class="chipchip' + (c.added ? ' is-added' : '') + '">' +
        esc(c.name) + (c.lv ? '<em>' + esc(c.lv) + '</em>' : '') +
        '<button type="button" class="chipchip__x" data-skill="' + esc(c.name) + '" data-added="' + (c.added ? '1' : '0') +
        '" aria-label="移除 ' + esc(c.name) + '">×</button></span>';
    }).join('');
    if (S.prs.off.length) {
      html += '<span class="chipoff">已忽略 ' + S.prs.off.length + ' 项：' +
        S.prs.off.map(function (n) { return esc(n); }).join('、') +
        ' <button type="button" class="linkbtn" id="btnPrsRestore">恢复</button></span>';
    }
    wrap.innerHTML = html || '<span class="chipoff">未识别到技能项，可在下方手动补充。</span>';
  }

  function renderPrsNote() {
    var el = $('prsNote');
    if (!el) return;
    var bits = [];
    if (S.prsTouched.years || S.prsTouched.edu || S.prsTouched.city || S.prs.add.length || S.prs.off.length) {
      bits.push('已把你的修改作为重算输入；简历原文不会被改动。');
    } else if (S.prsAuto) {
      bits.push(S.prsAuto.yearsNote || '未能从时间区间统计年限');
      if (S.prsAuto.edu) bits.push('学历：' + S.prsAuto.edu.name);
      if (S.prsAuto.city && S.prsAuto.city.city) bits.push('城市：' + S.prsAuto.city.city + '（' + (S.prsAuto.city.source || '简历') + '）');
    }
    el.textContent = bits.join(' · ');
  }

  // 传给引擎的修正值：只带用户真的改过的字段，避免「自动解析值」被当成手动修正
  function overridesOf() {
    var ov = {};
    var y = String(S.prs.years == null ? '' : S.prs.years).trim();
    if (S.prsTouched.years && y !== '' && isFinite(Number(y))) ov.years = Number(y);
    if (S.prsTouched.edu && S.prs.edu) ov.edu = S.prs.edu;
    if (S.prsTouched.city && S.prs.city.trim()) ov.city = S.prs.city.trim();
    if (S.prs.add.length) ov.skills = S.prs.add.slice();
    if (S.prs.off.length) ov.skillsOff = S.prs.off.slice();
    return ov;
  }

  function hasOverrides() {
    var ov = overridesOf();
    return Object.keys(ov).length > 0;
  }

  // 应用修改并重新计算：有结果就重跑，没结果就当作正式分析
  function applyParsed() {
    var hasRaw = S.resumeRaw.replace(/\s/g, '').length >= 20;
    if (!hasRaw) { flash($('btnPrsApply'), '先填写简历'); return; }
    var v = validate();
    var jobReady = !v.errors.some(function (e) {
      return ['jobTitle', 'company', 'location', 'salary', 'description'].indexOf(e.target) !== -1;
    });
    if (!jobReady) {
      applyErrors(v.errors);
      showAlert(v.errors.filter(function (e) {
        return ['jobTitle', 'company', 'location', 'salary', 'description'].indexOf(e.target) !== -1;
      }));
      return;
    }
    flash($('btnPrsApply'), hasOverrides() ? '已按修正值重算' : '已按自动解析重算');
    run();
  }


  /* ================= 文件导入 ================= */
  function handleFile(file) {
    clearFieldError('fileErr');
    clearFieldError('resumeErr');
    var size = (file.size / 1024).toFixed(0) + ' KB';
    showFileInfo(esc(file.name), size + ' · 解析中…', false);
    var info = $('fileInfo');
    info.innerHTML = '<b>' + esc(file.name) + '</b><span>' + size + ' · 解析中…</span>';

    IMP.parse(file, function (page, total) {
      info.innerHTML = '<b>' + esc(file.name) + '</b><span>正在读取第 ' + page + '/' + total + ' 页…</span>';
    }).then(function (res) {
      var clean = (res.text || '').replace(/\s/g, '');
      if (clean.length < 20) {
        throw Object.assign(new Error('提取到的文字过少（' + clean.length + ' 字）。该文件可能是扫描件或图片型文档，请改用文字版导出，或直接粘贴内容。'), { code: 'thin' });
      }
      S.resumeRaw = res.text;
      S.fileName = file.name;
      $('resumeText').value = res.text;
      updateCounts();
      updatePreview();
      updateShield();
      syncParsed(true);
      info.innerHTML = '<b>' + esc(file.name) + '</b><span class="ok">已解析 ' + clean.length + ' 字' +
        (res.pages ? ' · ' + res.pages + ' 页' : '') + '</span>';
      $('resumeFile').value = '';
    }).catch(function (err) {
      S.fileName = '';
      info.innerHTML = '<b>' + esc(file.name) + '</b><span>解析失败</span>';
      showFileError(err && err.message ? err.message : '文件解析失败，请重试或改为粘贴文本。');
      $('resumeFile').value = '';
    });
  }

  function showFileInfo(name, meta) {
    var info = $('fileInfo');
    info.hidden = false;
    info.innerHTML = '<b>' + name + '</b><span>' + meta + '</span>';
  }

  function showFileError(msg) {
    var el = $('fileErr');
    el.textContent = msg;
    el.hidden = false;
  }

  /* ================= 校验 ================= */
  function collectJob() {
    return {
      jobTitle: $('jobTitle').value.trim(),
      company: $('company').value.trim(),
      location: $('location').value.trim(),
      salary: $('salary').value.trim(),
      description: $('description').value.trim(),
      companySize: $('companySize').value.trim(),
      expRequirement: $('expRequirement').value.trim(),
      eduRequirement: $('eduRequirement').value.trim(),
      skillsRequired: $('skillsRequired').value.trim(),
      benefits: $('benefits').value.trim(),
      sourceUrl: $('sourceUrl').value.trim(),
      industry: $('industry').value.trim(),
      legalEntity: $('legalEntity').value.trim()
    };
  }

  function collectConfig() {
    return {
      dims: S.dims.map(function (d) { return { key: d.key, label: d.label, weight: Number(d.weight) || 0, on: !!d.on }; }),
      thresholds: {
        strong: Number($('thStrong').value) || 75,
        good: Number($('thGood').value) || 60,
        moderate: Number($('thModerate').value) || 45
      },
      hard: S.hard
    };
  }

  function validate() {
    var errs = [];
    var job = collectJob();

    var raw = S.resumeRaw.replace(/\s/g, '');
    if (!raw) {
      errs.push({ msg: '简历内容为空：请粘贴简历全文，或上传 PDF / DOCX 文件。', target: 'resumeText' });
    } else if (raw.length < 30) {
      errs.push({ msg: '简历仅 ' + raw.length + ' 字，无法形成有效判断，请补充到 300 字以上。', target: 'resumeText' });
    }

    if (!job.jobTitle) errs.push({ msg: '请填写岗位名称。', target: 'jobTitle' });
    else if (job.jobTitle.length < 2) errs.push({ msg: '岗位名称至少要 2 个字。', target: 'jobTitle' });
    if (!job.company) errs.push({ msg: '请填写公司名称（用于核对招聘主体）。', target: 'company' });
    if (!job.location) errs.push({ msg: '请填写工作地点，地点是硬性条件之一。', target: 'location' });
    if (!job.salary) errs.push({ msg: '请填写薪资范围；若未知可填「面议」，该项将标记为无法判断。', target: 'salary' });

    var dLen = job.description.replace(/\s/g, '').length;
    if (!dLen) errs.push({ msg: '岗位描述为空：请粘贴 JD 原文（职责 + 任职要求）。', target: 'description' });
    else if (dLen < 40) errs.push({ msg: '岗位描述仅 ' + dLen + ' 字，信息不足（建议 40 字以上，包含职责与要求）。', target: 'description' });

    if (job.sourceUrl && !/^https?:\/\/[^\s]+\.[^\s]+/i.test(job.sourceUrl)) {
      errs.push({ msg: '岗位来源链接格式不正确，需以 http:// 或 https:// 开头。', target: 'sourceUrl' });
    }

    if (S.engine === 'api') {
      var base = $('apiBase').value.trim();
      var model = $('apiModel').value.trim();
      var noKey = $('apiNoKey').checked;
      if (!base) errs.push({ msg: '请填写模型接口地址（Base URL）。', target: 'apiBase' });
      else if (!/^https?:\/\/[^\s]+$/i.test(base)) errs.push({ msg: '接口地址需为完整的 http(s) URL，例如 https://api.openai.com/v1。', target: 'apiBase' });
      if (!model) errs.push({ msg: '请填写模型名称，例如 gpt-4o-mini 或 deepseek-chat。', target: 'apiModel' });
      if (!noKey && !keyValue().trim()) errs.push({ msg: '请填写 API Key，或勾选「该接口无需密钥」。', target: 'apiKey' });
    }

    var onDims = S.dims.filter(function (d) { return d.on; });
    var wSum = onDims.reduce(function (a, d) { return a + (Number(d.weight) || 0); }, 0);
    if (!onDims.length) errs.push({ msg: '至少要启用一个匹配维度。', target: 'dims' });
    else if (wSum <= 0) errs.push({ msg: '已启用维度的权重合计为 0，请至少给一个维度分配权重。', target: 'dims' });

    var th = { strong: Number($('thStrong').value), good: Number($('thGood').value), moderate: Number($('thModerate').value) };
    if (!(th.strong > th.good && th.good > th.moderate)) {
      errs.push({ msg: '阈值必须严格递减：强匹配 > 良好 > 一般（当前 ' + th.strong + ' / ' + th.good + ' / ' + th.moderate + '）。', target: 'thStrong' });
    } else if (th.strong > 100 || th.moderate < 1) {
      errs.push({ msg: '阈值需在 1–100 之间。', target: 'thStrong' });
    }

    return { ok: errs.length === 0, errors: errs };
  }

  function clearErrors() {
    $$('.err').forEach(function (el) { el.hidden = true; el.textContent = ''; });
    $$('[aria-invalid=true]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
  }

  function clearFieldError(id) {
    var el = $(id);
    if (el) { el.hidden = true; el.textContent = ''; }
  }

  function clearInvalid(el) { if (el && el.removeAttribute) el.removeAttribute('aria-invalid'); }

  function invalidate(target) {
    var el = $(target);
    if (!el) return;
    if (target.indexOf('err-') === 0) return;
    if (el.type === 'radio' || el.type === 'checkbox') return;
    el.setAttribute('aria-invalid', 'true');
    var errId = 'err-' + target;
    var errEl = $(errId) || (target === 'resumeText' ? $('resumeErr') : null);
    if (errEl) {
      errEl.textContent = '';
      var msg = messagesFor(target);
      if (msg) { errEl.textContent = msg; errEl.hidden = false; }
    }
  }

  var MSG_MAP = {};
  function messagesFor(target) {
    return MSG_MAP[target] || '';
  }

  function showAlert(errors) {
    var bar = $('alertBar');
    $('alertTitle').textContent = '还有 ' + errors.length + ' 项需要处理，分析未开始';
    $('alertList').innerHTML = errors.map(function (e) {
      var btn = e.target ? '<button type="button" data-target="' + esc(e.target) + '">定位</button>' : '';
      return '<li>' + esc(e.msg) + ' ' + btn + '</li>';
    }).join('');
    bar.hidden = false;
    bar.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function hideAlert() { $('alertBar').hidden = true; }

  function applyErrors(errors) {
    clearErrors();
    errors.forEach(function (e) {
      if (!e.target) return;
      MSG_MAP[e.target] = e.msg;
      if (e.target === 'resumeText' && $('panel-paste').hidden) switchTab('paste');
      if (needsEngineOpen(e.target)) setEngineCollapsed(false);
      if (e.target === 'dims') {
        var wErr = $('err-weights');
        wErr.textContent = e.msg;
        wErr.hidden = false;
        return;
      }
      invalidate(e.target);
    });
    var first = errors[0];
    var focusId = first && first.target === 'dims' ? 'dims' : (first ? first.target : null);
    if (focusId) {
      var el = $(focusId);
      if (el) {
        try { el.focus({ preventScroll: true }); } catch (err) { /* 容器不可聚焦时忽略 */ }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  /* ================= 执行分析 ================= */
  function run() {
    if (S.busy) return;
    hideAlert();
    MSG_MAP = {};
    var v = validate();
    if (!v.ok) {
      applyErrors(v.errors);
      showAlert(v.errors);
      return;
    }
    clearErrors();
    $('results').hidden = true;
    syncDisclaimer();

    var job = collectJob();
    var cfg = collectConfig();
    var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    setBusy(true);

    if (S.engine === 'api') {
      runApi(job, cfg, t0);
    } else {
      $('runHint').textContent = '本地引擎计算中…';
      var prefs = { city: $('prefCity').value.trim(), salary: $('prefSalary').value.trim() };
      setTimeout(function () {
        try {
          var r = E.analyze({
            resume: S.resumeRaw, job: job, prefs: prefs, config: cfg,
            engine: 'local', perspective: S.perspective, overrides: overridesOf()
          });
          finish(r, t0);
        } catch (err) {
          setBusy(false);
          showAlert([{ msg: '分析过程出错：' + (err && err.message ? err.message : '未知错误') + '。请检查输入内容后重试。', target: 'resumeText' }]);
        }
      }, 140);
    }
  }

  function apiEndpoint(base) {
    var b = String(base || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(b)) return b;
    return b + '/chat/completions';
  }

  // 把 content / content 数组 / 分片消息统一拼成文本
  function joinParts(c) {
    if (c == null) return '';
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) {
      var s = '';
      for (var i = 0; i < c.length; i++) {
        var p = c[i];
        if (typeof p === 'string') { s += p; continue; }
        if (p && typeof p.text === 'string') s += p.text;
        else if (p && typeof p.content === 'string') s += p.content;
      }
      return s;
    }
    if (typeof c === 'object' && typeof c.text === 'string') return c.text;
    return '';
  }

  // 兼容 Chat Completions / Responses / Anthropic / Ollama / 推理模型
  function extractText(data) {
    var out = { text: '', reasoning: '', finish: '' };
    if (!data || typeof data !== 'object') return out;
    var ch = data.choices && data.choices[0];
    if (ch) {
      out.finish = ch.finish_reason || '';
      var msg = ch.message || ch.delta || {};
      out.text = joinParts(msg.content != null ? msg.content : ch.text);
      if (!out.text) out.reasoning = joinParts(msg.reasoning_content || msg.reasoning);
    }
    if (!out.text && typeof data.output_text === 'string') out.text = data.output_text;
    if (!out.text && Array.isArray(data.output)) {
      data.output.forEach(function (o) {
        (o && Array.isArray(o.content) ? o.content : []).forEach(function (c) {
          if (c && typeof c.text === 'string') out.text += c.text;
        });
      });
    }
    if (!out.text && Array.isArray(data.content)) out.text = joinParts(data.content);
    if (!out.text && typeof data.response === 'string') out.text = data.response;
    if (!out.text && data.message && typeof data.message.content === 'string') out.text = data.message.content;
    out.text = String(out.text || '').trim();
    out.reasoning = String(out.reasoning || '').trim();
    return out;
  }

  // 少数网关即使 stream:false 也会返回 SSE，这里兜底拼装
  function parseBody(raw) {
    var text = String(raw || '').trim();
    if (!text) return null;
    if (text.charAt(0) === '{' || text.charAt(0) === '[') {
      try { return JSON.parse(text); } catch (e) { /* 继续尝试 SSE */ }
    }
    if (/^data:/.test(text)) {
      var acc = '', reason = '', finish = '';
      text.split(/\r?\n/).forEach(function (line) {
        var m = /^data:[ \t]*(.*)$/.exec(line);
        if (!m) return;
        var payload = m[1].trim();
        if (!payload || payload === '[DONE]') return;
        var obj;
        try { obj = JSON.parse(payload); } catch (e) { return; }
        var ch = obj.choices && obj.choices[0];
        if (!ch) return;
        var d = ch.delta || ch.message || {};
        acc += joinParts(d.content);
        var rs = joinParts(d.reasoning_content || d.reasoning);
        if (rs) reason += rs;
        if (ch.finish_reason) finish = ch.finish_reason;
      });
      return { choices: [{ message: { content: acc, reasoning_content: reason }, finish_reason: finish }], _sse: true };
    }
    return null;
  }

  function callApi(messages, timeoutSec, maxTokens) {
    var endpoint = apiEndpoint($('apiBase').value);
    var model = $('apiModel').value.trim();
    var key = keyValue().trim();
    var noKey = $('apiNoKey').checked;
    var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    if (key && !noKey) headers.Authorization = 'Bearer ' + key;

    function friendly(msg, status) {
      var e = new Error(msg);
      e.friendly = true;
      if (status) e.status = status;
      return e;
    }

    // withTokens / withTemp 用于参数被拒时的降级重试
    function post(withTokens, withTemp) {
      return new Promise(function (resolve, reject) {
        var body = { model: model, messages: messages, stream: false };
        if (withTokens && maxTokens) body.max_tokens = maxTokens;
        if (withTemp) body.temperature = 0.2;
        var ctl = null, timer = null;
        try { ctl = new AbortController(); } catch (e) { ctl = null; }
        var init = {
          method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store',
          referrerPolicy: 'no-referrer', headers: headers, body: JSON.stringify(body)
        };
        if (ctl) { init.signal = ctl.signal; timer = setTimeout(function () { ctl.abort(); }, timeoutSec * 1000); }
        fetch(endpoint, init).then(function (res) {
          return res.text().then(function (raw) { return { res: res, raw: raw }; });
        }).then(function (o) {
          if (timer) clearTimeout(timer);
          resolve(o);
        }).catch(function (err) {
          if (timer) clearTimeout(timer);
          reject(err);
        });
      });
    }

    function httpError(o) {
      var detail = '';
      try {
        var j = JSON.parse(o.raw);
        if (j && j.error) detail = typeof j.error === 'string' ? j.error : (j.error.message || '');
      } catch (e) { /* 非 JSON 错误页 */ }
      if (!detail && o.raw) detail = String(o.raw).slice(0, 180);
      var hint;
      if (o.res.status === 401 || o.res.status === 403) hint = '鉴权失败：请检查 API Key 是否有效、是否具备该模型权限。';
      else if (o.res.status === 404) hint = '接口不存在：请确认 Base URL（通常以 /v1 结尾）与模型名称。';
      else if (o.res.status === 429) hint = '请求被限流，请稍后重试或降低调用频率。';
      else if (o.res.status === 400) hint = '请求参数不被接口接受' + (detail ? '：' + detail : '，请检查模型名称与请求格式。');
      else if (o.res.status >= 500) hint = '服务端异常，请稍后重试或更换模型。';
      else hint = '接口返回异常状态。';
      var e = friendly('模型接口调用失败（HTTP ' + o.res.status + '）。' + hint, o.res.status);
      e.detail = String(detail).toLowerCase();
      return e;
    }

    return post(true, true).then(function (o) {
      if (o.res.ok) return o;
      var err = httpError(o);
      var d = err.detail || '';
      // 新版推理模型不接受 max_tokens / temperature：自动降级重试一次
      var retryable = o.res.status === 400 &&
        (d.indexOf('max_tokens') !== -1 || d.indexOf('max_completion_tokens') !== -1 || d.indexOf('temperature') !== -1);
      if (!retryable) throw err;
      return post(false, false).then(function (o2) {
        if (o2.res.ok) return o2;
        throw httpError(o2);
      });
    }).then(function (o) {
      var data = parseBody(o.raw);
      if (!data) throw friendly('接口返回的不是 JSON，也不是 SSE 流，无法解析。请确认 Base URL 指向 OpenAI 兼容的 /chat/completions 接口。');
      if (data.error) {
        var m = typeof data.error === 'string' ? data.error : (data.error.message || '');
        throw friendly('接口返回错误：' + (m || '未知错误'));
      }
      var ex = extractText(data);
      if (ex.text) return ex.text;
      if (ex.reasoning) {
        var re = friendly('接口已连通，但模型只返回了推理内容、没有正文（推理模型的常见表现）。把 max_tokens 调大，或换用非推理模型即可。');
        re.reasoningOnly = true;
        throw re;
      }
      var fin = ex.finish ? '（finish_reason = ' + ex.finish + '）' : '';
      throw friendly('接口返回 200，但没有可用的文本' + fin + '。已依次尝试解析 message.content、content 数组、reasoning_content、output_text，均为空。常见原因：max_tokens 过小被截断、模型不支持该协议、或网关返回了非标准结构。');
    }).catch(function (err) {
      if (err && err.friendly) throw err;
      if (err && (err.name === 'AbortError' || /abort/i.test(err.message || ''))) {
        throw friendly('请求超时（' + timeoutSec + ' 秒）。可改用本地引擎，或换用响应更快的模型。');
      }
      throw friendly('网络请求失败：无法访问该接口。常见原因是接口未开启跨域（CORS），或地址不可达。建议改用本地引擎，或使用同源中转地址。');
    });
  }

  function runApi(job, cfg, t0) {
    $('runHint').textContent = '正在请求模型…';
    var resumeForModel = S.maskSend ? P.maskPlain(S.resumeRaw) : S.resumeRaw;
    if (!resumeForModel.replace(/\s/g, '')) {
      setBusy(false);
      showAlert([{ msg: '脱敏后简历内容为空，请关闭「发送前脱敏」或检查简历。', target: 'resumeText' }]);
      return;
    }
    var messages = E.buildPrompt(resumeForModel, job, cfg, S.perspective);
    // 输出格式不合规时，追加一条强硬约束再请求一次（只重试一次）
    var STRICT = {
      role: 'system',
      content: '上一次输出不是单个合法的 JSON 对象。请严格只输出一个 JSON 对象：' +
        '不要 Markdown 代码块、不要任何解释或前后缀文字、不要在对象之后再输出第二个对象；' +
        '字符串内部不要出现未转义的换行，数组与对象元素之间不要留尾随逗号。'
    };

    function attempt(extra) {
      return callApi(extra ? messages.concat([extra]) : messages, 120).then(function (content) {
        var data = E.extractJSON(content);
        E.validateContract(data);
        var prefs = { city: $('prefCity').value.trim(), salary: $('prefSalary').value.trim() };
        var local = E.analyze({
          resume: S.resumeRaw, job: job, prefs: prefs, config: cfg,
          engine: 'local', perspective: S.perspective, overrides: overridesOf()
        });
        var r = normalizeApiResult(data, local, job, cfg);
        finish(r, t0);
      });
    }

    attempt(null).catch(function (err) {
      var msg = (err && err.message) || '';
      var formatIssue = /JSON|解析|Unexpected|position|截断|对象|契约|结构/.test(msg);
      if (!formatIssue) throw err;
      $('runHint').textContent = '模型输出格式异常，正在要求它只返回 JSON 并重试…';
      return attempt(STRICT).catch(function () { throw err; });
    }).catch(function (err) {
      setBusy(false);
      $('runHint').textContent = 'AI 模型 API · 需要密钥 · 速度取决于接口';
      var extra = '';
      var authFail = !!(err && (err.status === 401 || err.status === 403)) || /鉴权失败/.test(err.message || '');
      if (authFail) extra = ' 已选中密钥框，换成有效的 Key（或勾选「无需密钥」）后可直接重试，不需要重新填其他字段。';
      else if (/跨域|CORS|网络请求失败/i.test(err.message || '')) extra = ' 也可以直接点「开始匹配分析」并切回本地引擎。';
      else if (/JSON|解析|Unexpected|position|截断|对象|契约|结构/.test(err.message || '')) extra = ' 已自动重试一次；若仍失败，可换用输出更稳定的模型，或先切回本地引擎得到结果。';
      showAlert([{ msg: (err && err.message ? err.message : '模型调用失败') + extra }]);
      if (authFail) focusKey(true);
    });
  }

  // 模型只负责措辞：结构、badge 与分数仍以本地计算结果为准，
  // 避免模型换了视角就把结论说岔（例如把「慎推进」写成「强烈推荐」）。
  function mergePerspective(local, api) {
    if (!local) return null;
    var out = JSON.parse(JSON.stringify(local));
    if (!api || typeof api !== 'object') return out;
    if (typeof api.headline === 'string' && api.headline.trim()) out.headline = api.headline.trim();
    if (typeof api.summary === 'string' && api.summary.trim()) out.summary = api.summary.trim();
    var byKey = {};
    (Array.isArray(api.sections) ? api.sections : []).forEach(function (s) {
      if (s && s.key) byKey[s.key] = s;
    });
    out.sections = out.sections.map(function (sec) {
      var s = byKey[sec.key];
      if (!s || !Array.isArray(s.items)) return sec;
      var items = s.items.filter(function (x) {
        return x && typeof x.text === 'string' && x.text.trim();
      }).slice(0, 6).map(function (x) {
        return {
          text: String(x.text).trim(),
          tag: String(x.tag || '').slice(0, 8),
          note: String(x.note || '').trim()
        };
      });
      if (!items.length) return sec;
      return {
        key: sec.key,
        title: (s.title && String(s.title).trim()) || sec.title,
        hint: sec.hint,
        items: items
      };
    });
    return out;
  }

  /* 模型生成的 summary 长度不可控，且习惯复述分数、区间、封顶值与免责句，
     而这些界面已单独渲染。这里做确定性收口：丢掉复述句，最多留 2 句，不改写事实。 */
  var SUMMARY_CLICHE = /不是录用概率|不预测面试|基于规则的匹配提示|匹配区间|置信度|封顶|综合评分为|匹配度为\s*\d/;
  function tidySummary(text) {
    var raw = String(text || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    var sents = [], buf = '';
    for (var i = 0; i < raw.length; i++) {
      var ch = raw.charAt(i);
      buf += ch;
      if (ch === '。' || ch === '！' || ch === '？') { sents.push(buf.trim()); buf = ''; }
    }
    if (buf.trim()) sents.push(buf.trim());
    var kept = [];
    for (var j = 0; j < sents.length && kept.length < 2; j++) {
      if (SUMMARY_CLICHE.test(sents[j])) continue;
      kept.push(sents[j]);
    }
    var out = kept.join('');
    if (!out) return '';
    if (out.length > 118) out = out.slice(0, 116).replace(/[，、；：]$/, '') + '…';
    return out;
  }

  function normalizeApiResult(data, local, job, cfg) {
    var dims = (data.dimensions || []).map(function (d, i) {
      var key = ['technical', 'experience', 'behavior', 'career'].indexOf(d.key) !== -1 ? d.key
        : (local.dimensions[i] ? local.dimensions[i].key : 'technical');
      return {
        key: key,
        label: d.label || (local.dimensions[i] ? local.dimensions[i].label : '维度'),
        score: d.score === null || d.score === undefined ? null : Math.round(Number(d.score)),
        weight: Number(d.weight) || 0,
        note: d.note || '',
        evidence: Array.isArray(d.evidence) ? d.evidence.filter(Boolean) : []
      };
    });
    if (!dims.length) dims = local.dimensions;

    var th = (cfg && cfg.thresholds) || S.thresholds;
    // 硬性条件一律以本地规则为准：模型只负责措辞，不能自己认定「门槛过没过」。
    // 曾直接采信模型的 hardConstraints，模型漏判 fail 时封顶不生效——界面显示 74 分，
    // 文案却按本地规则写着「已按规则封顶」，同一个面板里出现两套事实（契约第五、七节）。
    var hardList = E.resolveHardConstraints(local.hardConstraints, data.hardConstraints);
    var hardFails = hardList.filter(function (h) { return h.status === 'fail'; });
    // 与本地引擎同一口径：总分为全维度加权分，硬性条件 fail 时以 44 为上限（只降不升）
    var unc = E.unconstrainedOf(dims);
    var base = unc.score != null ? unc.score : Math.round(E.clampScore(data.overallScore));
    var overall = hardFails.length ? Math.min(base, E.HARD_FAIL_SCORE) : base;
    var summary = tidySummary(data.summary) || tidySummary(local.summary) || '';

    // 置信度与匹配区间一律按本地事实重算：模型的自评不参与，避免「模型说很确定」就变高
    var lm = local.meta || {};
    var ci = E.confidenceOf({
      dims: dims,
      wKnown: dims.reduce(function (a, d) { return (d.score != null && d.weight > 0) ? a + d.weight : a; }, 0),
      total: lm.skillTotal || 0,
      matched: lm.skillMatched || 0,
      job: job,
      jdYears: lm.jdYears,
      jdEdu: lm.jdEdu,
      years: lm.years,
      edu: lm.edu,
      city: lm.city
    });
    var scoreRange = E.rangeOf(overall, ci.width, hardFails.length > 0);

    return {
      overallScore: overall,
      unconstrainedScore: unc.score == null ? null : base,
      scoreMeta: {
        contract: data.skillVersion || E.CONTRACT_VERSION,
        capMode: 'min',
        hardCapApplied: hardFails.length > 0,
        hardCap: E.HARD_FAIL_SCORE,
        hardFail: hardFails.map(function (h) { return h.label; }),
        unconstrained: {
          basis: 'all-dims',
          score: unc.score == null ? null : base,
          includedKeys: unc.includedKeys,
          includedLabels: unc.includedLabels,
          excludedKeys: unc.excludedKeys,
          effectiveWeight: unc.effectiveWeight
        }
      },
      confidence: ci.score,
      confidenceMeta: {
        level: ci.level,
        label: ci.label,
        tone: ci.tone,
        desc: ci.desc,
        weightCoverage: ci.weightCoverage,
        reasons: ci.reasons,
        rangeWidth: scoreRange.width,
        source: 'local'
      },
      scoreRange: scoreRange,
      scoreNote: '分数是「基于规则的匹配提示」，不是录用概率，也不预测面试结果。',
      verdict: E.verdictOf(overall, th),
      recommendation: data.recommendation || local.recommendation || '',
      summary: summary,
      dimensions: dims,
      hardConstraints: hardList,
      strengths: (data.strengths || []).filter(Boolean),
      gaps: (data.gaps || []).filter(Boolean),
      risks: (data.risks || []).filter(Boolean),
      advice: (data.advice || []).filter(Boolean),
      perspective: mergePerspective(local.perspective, data.perspective),
      fitPoints: local.fitPoints,
      skills: local.skills,
      evidence: (data.evidence || []).slice(0, 3),
      meta: Object.assign({}, local.meta, {
        engine: 'api',
        masked: S.maskSend,
        perspective: S.perspective,
        model: $('apiModel').value.trim(),
        note: '叙述与评分由模型生成；技能矩阵、硬性项与视角结构由本地规则同步核验，用于交叉检查。'
      }),
      generatedAt: data.generatedAt || new Date().toISOString(),
      skillVersion: data.skillVersion || E.CONTRACT_VERSION
    };
  }

  function setBusy(busy) {
    S.busy = busy;
    var btn = $('btnAnalyze');
    btn.disabled = busy;
    btn.setAttribute('aria-busy', busy ? 'true' : 'false');
    $('btnAnalyzeTxt').textContent = busy ? (S.engine === 'api' ? '模型分析中…' : '分析中…') : '开始匹配分析';
    var sp = btn.querySelector('.spin');
    if (busy && !sp) {
      sp = document.createElement('span');
      sp.className = 'spin';
      sp.setAttribute('aria-hidden', 'true');
      btn.insertBefore(sp, btn.firstChild);
    } else if (!busy && sp) {
      sp.remove();
      $('runHint').textContent = S.engine === 'api' ? 'AI 模型 API · 需要密钥 · 速度取决于接口' : '本地引擎 · 无需密钥 · 约 1 秒完成';
    }
  }

  function finish(r, t0) {
    var ms = ((window.performance && performance.now ? performance.now() : Date.now()) - t0);
    r.job = collectJob();
    S.result = r;
    S.resultSig = inputSignature();
    setBusy(false);
    syncPerspectiveUI();
    $('runHint').textContent = (r.meta.engine === 'api' ? 'AI 模型 · ' : '本地引擎 · ') + pmeta().label +
      ' · 完成，用时 ' + (ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s');
    render(r);
    var res = $('results');
    res.hidden = false;
    applyFormat();
    res.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try { res.focus({ preventScroll: true }); } catch (e) { res.focus(); }
    // 每次分析都落一条独立记录（不覆盖同岗位的旧记录）
    pushHistory(r);
    syncDisclaimer();
  }

  /* ================= 渲染 ================= */
  function render(r) {
    var v = V[r.verdict] || V.moderate;
    var ring = $('ring');
    ring.style.setProperty('--v', v.color);
    ring.setAttribute('aria-label', '匹配度 ' + r.overallScore + ' 分，' + v.label);
    $('scoreNum').textContent = '0';
    var p = 0;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        ring.style.setProperty('--p', String(r.overallScore));
        $('scoreNum').textContent = String(r.overallScore);
      });
    });

    var vd = $('verdict');
    vd.textContent = v.label;
    vd.style.setProperty('--v', v.color);
    vd.style.background = v.soft;
    vd.style.color = v.color;

    // 置信度：百分比与档位合并成一枚徽章（原来两个徽章说同一件事）
    var cm = r.confidenceMeta || {};
    var confEl = $('conf');
    var lvEl = $('confLevel');
    if (lvEl && cm.label) {
      confEl.hidden = true;
      lvEl.hidden = false;
      lvEl.textContent = cm.label + (r.confidence != null ? ' · ' + r.confidence + '%' : '');
      lvEl.className = 'conf conf--lv is-' + (cm.tone || 'warn');
      lvEl.title = (cm.desc || '') +
        (cm.reasons && cm.reasons.length ? '\n导致置信度下降：\n· ' + cm.reasons.join('\n· ') : '');
    } else {
      if (confEl) {
        confEl.hidden = false;
        confEl.textContent = '置信度 ' + (r.confidence != null ? r.confidence + '%' : '—');
      }
      if (lvEl) lvEl.hidden = true;
    }

    // 匹配区间与不封顶综合分并列成两张读数卡：数字只在这里出现，正文不再复述
    var sr = r.scoreRange;
    var rngEl = $('scoreRange');
    if (rngEl) {
      if (sr && typeof sr.low === 'number' && typeof sr.high === 'number') {
        rngEl.hidden = false;
        $('rangeLow').textContent = String(sr.low);
        $('rangeHigh').textContent = String(sr.high);
        $('rangeDesc').textContent = '±' + sr.width + ' 分 · ' +
          (cm.level === 'high' ? '证据较齐全' : (cm.level === 'low' ? '证据不足，区间偏宽' : '部分信息缺失'));
      } else {
        rngEl.hidden = true;
      }
    }

    var whyBox = $('whyBlock');
    if (whyBox) {
      var reasons = (cm.reasons || []).slice(0, 4);
      $('confWhy').innerHTML = reasons.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
      whyBox.hidden = reasons.length === 0;
    }
    var noteEl = $('scoreNote');
    if (noteEl) noteEl.textContent = r.scoreNote || '分数是「基于规则的匹配提示」，不是录用概率，也不预测面试结果。';

    $('rec').textContent = r.recommendation || '—';
    $('sum').textContent = r.summary || '';

    // 双评分：主分数可能被硬性条件封顶，副分数是同一套加权但不封顶的值
    var sm = r.scoreMeta || {};
    var unc = r.unconstrainedScore;
    var altEl = $('scoreAlt');
    var uncN = $('scoreAltNum'), uncD = $('scoreAltDesc');
    var capNote = sm.hardCapApplied ? ' · 主分已封顶' : '';
    // 未触发封顶时两个数必然相同，第二张卡只是重复主分，直接收起
    if (altEl) altEl.hidden = (unc != null && unc === r.overallScore);
    var metEl = document.querySelector('.metrics');
    if (metEl) metEl.classList.toggle('metrics--single', !!(altEl && altEl.hidden));
    if (unc == null) {
      uncN.textContent = '—';
      uncN.className = 'metric__num is-null';
      uncD.textContent = '缺乏可比证据，暂不计算' + capNote;
    } else {
      uncN.textContent = String(unc);
      uncN.className = 'metric__num';
      uncN.style.color = unc >= 75 ? 'var(--green)' : unc >= 60 ? 'var(--brand)' : unc >= 45 ? 'var(--amber)' : 'var(--orange)';
      uncD.textContent = '全维度加权，不含硬性门槛' + capNote;
    }

    var m = r.meta || {};
    // 底部只保留无法从上方推出的元信息；技能覆盖 / 经验 / 硬性条件已在读数卡与依据区出现
    $('kpis').innerHTML = '引擎 <b>' + (m.engine === 'api' ? 'AI 模型' : '本地规则') + '</b>' + (m.masked ? ' · 已脱敏' : '');

    // 主要差距：硬性门槛未通过项在前，其余用缺技能补齐，明细仍在下方技能矩阵
    var gapBox = $('gapBlock');
    if (gapBox) {
      var gapNames = [];
      (r.hardConstraints || []).forEach(function (h) {
        if (h.status === 'fail' && gapNames.indexOf(h.label) === -1) gapNames.push(h.label);
      });
      gapNames = gapNames.slice(0, 2);
      (r.skills || []).forEach(function (s) {
        if (gapNames.length >= 4) return;
        if (s.status !== 'missing' && s.status !== 'partial') return;
        if (gapNames.indexOf(s.name) === -1) gapNames.push(s.name);
      });
      $('gapSkills').innerHTML = gapNames.map(function (n) { return '<span class="gapskill">' + esc(n) + '</span>'; }).join('');
      gapBox.hidden = gapNames.length === 0;
    }

    // 维度
    $('dimList').innerHTML = r.dimensions.map(function (d) {
      var sc = d.score;
      var color = sc == null ? 'var(--ink-3)' : (sc >= 75 ? 'var(--green)' : sc >= 60 ? 'var(--brand)' : sc >= 45 ? 'var(--amber)' : 'var(--red)');
      var ev = (d.evidence || []).slice(0, 2).map(function (e) { return '<span>' + esc(clip(safe(e), 60)) + '</span>'; }).join('');
      return '<div class="dimitem">' +
        '<div class="dimitem__top"><b>' + esc(d.label) + '</b>' +
        '<span class="wt">权重 ' + d.weight + '</span>' +
        '<span class="dimitem__sc" style="color:' + color + '">' + (sc == null ? '证据不足' : sc) + '</span></div>' +
        '<div class="bar"><i data-w="' + (sc == null ? 0 : sc) + '" style="background:' + color + '"></i></div>' +
        '<p class="dimitem__note">' + esc(d.note || '') + '</p>' +
        (ev ? '<div class="dimitem__ev">' + ev + '</div>' : '') +
        '</div>';
    }).join('');
    $$('#dimList .bar i').forEach(function (el) {
      var w = el.getAttribute('data-w');
      requestAnimationFrame(function () { requestAnimationFrame(function () { el.style.width = w + '%'; }); });
    });

    // 硬性条件
    var stText = { pass: '通过', flag: '存疑', fail: '不通过', unknown: '未知' };
    $('hcList').innerHTML = r.hardConstraints.map(function (h) {
      return '<li><span class="st st--' + h.status + '">' + (stText[h.status] || '未知') + '</span>' +
        '<b>' + esc(h.label) + '</b><span class="nt">' + esc(h.note) + '</span></li>';
    }).join('') || '<li><span class="nt">未启用硬性条件校验。</span></li>';

    // 风险
    $('riskList').innerHTML = (r.risks || []).map(function (x) { return '<li>' + esc(safe(x)) + '</li>'; }).join('')
      || '<li>未识别到显著风险。</li>';

    // 技能
    var tagMap = { matched: ['tag--ok', '有实践'], partial: ['tag--part', '仅关键词'], missing: ['tag--miss', '缺失'] };
    $('skillStat').textContent = m.skillTotal
      ? '共 ' + m.skillTotal + ' 项 · 有实践 ' + m.skillMatched + ' · 仅关键词 ' + m.skillPartial + ' · 缺失 ' + m.skillMissing
      : '未提取到技能项';
    $('skillBody').innerHTML = (r.skills || []).map(function (s) {
      var t = tagMap[s.status] || tagMap.missing;
      var lvGap = (s.jdLevel && s.resLevel && s.jdLevel - s.resLevel >= 2);
      if (lvGap) t = ['tag--part', '层级不足'];
      var ev = s.evidence ? esc(safe(clip(s.evidence, 110))) : '<span style="color:var(--ink-3)">简历中未检索到相关关键词</span>';
      // 缺失项的 note 与证据占位重复，只在手动修正过时才另起一行说明
      if (s.note && (s.status !== 'missing' || s.manual)) {
        ev += '<br><span class="tnote">' + esc(safe(clip(s.note, 120))) + '</span>';
      }
      return '<tr><td>' + esc(s.name) +
        (s.level ? '<em class="lvtag">' + esc(s.level) + '</em>' : '') +
        '</td><td>' + ev + '</td>' +
        '<td><span class="tag ' + t[0] + '">' + t[1] + '</span></td></tr>';
    }).join('') || '<tr><td colspan="3" style="color:var(--ink-3)">岗位未提供可比的技能要求。</td></tr>';

    // 契合点 / 缺口
    $('fitList').innerHTML = (r.fitPoints || []).map(function (f) {
      return '<li><b>要求</b>：' + esc(clip(safe(f.req), 90)) + '<br><span class="qt">' + esc(clip(safe(f.ev), 110)) + '</span></li>';
    }).join('') || '<li>暂无可对齐的经验条目。</li>';

    $('gapList').innerHTML = (r.gaps || []).map(function (g) { return '<li>' + esc(safe(g)) + '</li>'; }).join('')
      || '<li>未发现显著缺口。</li>';

    // 建议
    $('adviceList').innerHTML = (r.advice || []).map(function (a) { return '<li>' + esc(safe(a)) + '</li>'; }).join('')
      || '<li>暂无额外建议。</li>';

    // 视角（求职者 / 面试官）
    renderPerspective(r.perspective);

    // JSON
    $('jsonOut').textContent = JSON.stringify(toContract(r), null, 2);

    var rn = $('resNote');
    if (m.note) { rn.textContent = m.note; rn.hidden = false; }
    else { rn.textContent = ''; rn.hidden = true; }
  }

  function renderPerspective(pv) {
    var box = $('perspectivePanel');
    if (!box) return;
    if (!pv) { box.hidden = true; return; }
    var m = E.perspectiveMeta(pv.role);
    $('pvTopic').textContent = pv.roleLabel || m.label;
    $('pvTopic').setAttribute('data-role', m.key);
    $('pvTopic').title = m.desc;

    var tone = V[(pv.badge && pv.badge.tone)] || V.moderate;
    var b = $('pvBadge');
    b.textContent = (pv.badge && pv.badge.label) || '—';
    b.style.color = tone.color;
    b.style.background = tone.soft;

    $('pvHeadline').textContent = pv.headline || '';
    $('pvSummary').textContent = pv.summary || '';

    $('pvSections').innerHTML = (pv.sections || []).map(function (sec) {
      var items = (sec.items || []).map(function (it) {
        return '<li class="pvitem">' +
          (it.tag ? '<span class="pvtag">' + esc(it.tag) + '</span>' : '') +
          '<div class="pvitem__b">' +
          '<p class="pvitem__t">' + esc(safe(it.text)) + '</p>' +
          (it.note ? '<p class="pvitem__n">' + esc(safe(it.note)) + '</p>' : '') +
          '</div></li>';
      }).join('');
      return '<section class="pvsec">' +
        '<h4>' + esc(sec.title) + '</h4>' +
        (sec.hint ? '<p class="pvsec__h">' + esc(sec.hint) + '</p>' : '') +
        '<ul class="pvlist">' + items + '</ul></section>';
    }).join('');
    box.hidden = false;
  }

  function applyFormat() {
    var detailed = S.outfmt === 'detailed';
    var json = S.outfmt === 'json';
    var role = (S.result && S.result.perspective && S.result.perspective.role) || S.perspective;
    var isInterviewer = role === 'interviewer';
    $('skillPanel').hidden = !detailed;
    // 「改进建议」是写给求职者的，面试官视角下收起（数据仍保留在 JSON 里）
    $('advicePanel').hidden = !detailed || isInterviewer;
    $('fitGrid').hidden = !detailed;
    $('jsonPanel').hidden = !json;
    $('perspectivePanel').hidden = json || !S.result;
    var note = S.result && S.result.meta && S.result.meta.note;
    $('resNote').hidden = !note;
  }

  function toContract(r) {
    return {
      overallScore: r.overallScore,
      unconstrainedScore: r.unconstrainedScore == null ? null : r.unconstrainedScore,
      scoreMeta: r.scoreMeta || null,
      confidence: r.confidence,
      confidenceMeta: r.confidenceMeta || null,
      scoreRange: r.scoreRange || null,
      scoreNote: r.scoreNote || '',
      verdict: r.verdict,
      recommendation: r.recommendation,
      summary: r.summary,
      dimensions: r.dimensions.map(function (d) {
        return { key: d.key, label: d.label, score: d.score, weight: d.weight, note: safe(d.note), evidence: (d.evidence || []).map(safe) };
      }),
      hardConstraints: r.hardConstraints.map(function (h) {
        return { label: h.label, status: h.status, note: h.note };
      }),
      strengths: (r.strengths || []).map(safe),
      gaps: (r.gaps || []).map(safe),
      risks: (r.risks || []).map(safe),
      advice: (r.advice || []).map(safe),
      perspective: r.perspective ? {
        role: r.perspective.role,
        roleLabel: r.perspective.roleLabel,
        badge: r.perspective.badge || null,
        headline: safe(r.perspective.headline),
        summary: safe(r.perspective.summary),
        sections: (r.perspective.sections || []).map(function (s) {
          return {
            key: s.key,
            title: s.title,
            hint: s.hint || '',
            items: (s.items || []).map(function (it) {
              return { text: safe(it.text), tag: it.tag || '', note: safe(it.note) };
            })
          };
        })
      } : null,
      evidence: r.evidence || [],
      skillMatrix: (r.skills || []).map(function (s) {
        return {
          name: s.name, status: s.status,
          jdLevel: s.jdLevel || 0, resLevel: s.resLevel || 0, level: s.level || '',
          evidence: s.evidence, note: s.note, source: s.source || '',
          manual: !!s.manual
        };
      }),
      generatedAt: r.generatedAt,
      skillVersion: r.skillVersion
    };
  }

  /* ================= 导出 ================= */
  function copyJSON() {
    if (!S.result) return;
    var text = JSON.stringify(toContract(S.result), null, 2);
    var done = function () { flash($('btnCopy'), '已复制'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else fallback();

    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { flash($('btnCopy'), '复制失败'); }
      document.body.removeChild(ta);
    }
  }

  function flash(btn, text) {
    var old = btn.getAttribute('data-old') || btn.innerHTML;
    btn.setAttribute('data-old', old);
    btn.textContent = text;
    setTimeout(function () { btn.innerHTML = old; }, 1600);
  }

  function downloadMd() {
    if (!S.result) return;
    var r = S.result;
    var job = r.job || collectJob();
    var L = [];
    L.push('# 岗位匹配分析报告', '');
    L.push('- 岗位：' + job.jobTitle + ' @ ' + job.company);
    L.push('- 地点：' + job.location + '　薪资：' + job.salary);
    L.push('- 匹配度：' + r.overallScore + '/100（' + (V[r.verdict] || V.moderate).label + '，置信度 ' + r.confidence + '%' +
      ((r.confidenceMeta && r.confidenceMeta.label) ? '（' + r.confidenceMeta.label + '）' : '') + '）');
    if (r.scoreRange) {
      L.push('- 匹配区间：' + r.scoreRange.low + '–' + r.scoreRange.high + '（±' + r.scoreRange.width + ' 分）');
    }
    L.push('- 说明：分数是基于规则的匹配提示，不是录用概率，也不预测面试结果。');
    if (r.confidenceMeta && r.confidenceMeta.reasons && r.confidenceMeta.reasons.length) {
      L.push('- 置信度影响因素：' + r.confidenceMeta.reasons.join('；'));
    }
    L.push('- 分析视角：' + ((r.perspective && r.perspective.roleLabel) || '求职者视角') + '（视角只影响建议措辞，不参与打分）');
    L.push('- 不考虑硬性条件约束的综合评分：' + (r.unconstrainedScore == null ? '无法计算（维度证据不足）' : r.unconstrainedScore + '/100') +
      '（全维度加权，未应用硬性条件封顶）');
    L.push('- 引擎：' + (r.meta.engine === 'api' ? 'AI 模型（' + (r.meta.model || '') + '）' : '本地规则') + (r.meta.masked ? '，简历已脱敏' : ''));
    L.push('- 生成时间：' + new Date(r.generatedAt).toLocaleString('zh-CN'));
    L.push('', '## 结论', r.recommendation, '', r.summary, '');

    var pv = r.perspective;
    if (pv) {
      L.push('## ' + (pv.roleLabel || '视角建议') + (pv.badge && pv.badge.label ? '：' + pv.badge.label : ''), '');
      if (pv.headline) L.push('**' + pv.headline + '**', '');
      if (pv.summary) L.push(pv.summary, '');
      (pv.sections || []).forEach(function (s) {
        L.push('### ' + s.title, '');
        (s.items || []).forEach(function (it) {
          L.push('- ' + (it.tag ? '【' + it.tag + '】' : '') + it.text + (it.note ? '　—　' + it.note : ''));
        });
        L.push('');
      });
    }
    L.push('## 维度评分', '| 维度 | 分数 | 权重 | 说明 |', '| --- | --- | --- | --- |');
    r.dimensions.forEach(function (d) {
      L.push('| ' + d.label + ' | ' + (d.score == null ? '证据不足' : d.score) + ' | ' + d.weight + ' | ' + cell(d.note) + ' |');
    });
    L.push('', '## 硬性条件');
    r.hardConstraints.forEach(function (h) {
      L.push('- [' + ({ pass: '通过', flag: '存疑', fail: '不通过', unknown: '未知' }[h.status]) + '] ' + h.label + '：' + h.note);
    });
    L.push('', '## 技能匹配明细', '| 要求项 | 判定 | 简历证据 |', '| --- | --- | --- |');
    (r.skills || []).forEach(function (s) {
      L.push('| ' + s.name + ' | ' + ({ matched: '有实践', partial: '仅关键词', missing: '缺失' }[s.status]) + ' | ' +
        cell(s.evidence || '未检索到') + ' |');
    });
    L.push('', '## 经验契合点');
    (r.fitPoints || []).forEach(function (f) { L.push('- 要求：' + f.req + '　→　' + f.ev); });
    L.push('', '## 能力缺口');
    (r.gaps || []).forEach(function (g) { L.push('- ' + g); });
    L.push('', '## 风险提示');
    (r.risks || []).forEach(function (x) { L.push('- ' + x); });
    L.push('', '## 改进建议');
    (r.advice || []).forEach(function (a, i) { L.push((i + 1) + '. ' + a); });
    L.push('', '---', '> 由 OfferFit 在浏览器本地生成。简历与密钥未上传至任何服务器；若使用 AI 模式，' +
      (r.meta.masked ? '发送内容已脱敏。' : '发送内容未脱敏。') +
      ' 视角只组织建议的表达方式，匹配度与维度分与视角无关。');

    var roleShort = (pv && pv.role === 'interviewer') ? '面试官视角' : '求职者视角';
    var name = '匹配分析_' + roleShort + '_' + (job.company || '公司') + '_' + (job.jobTitle || '岗位') + '_' +
      new Date().toISOString().slice(0, 10) + '.md';
    name = name.replace(/[\\/:*?"<>|]/g, '_');
    var blob = new Blob([P.maskPlain(L.join('\n'))], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function cell(s) { return String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }

  /* ================= 岗位分析记录（追加式，永不覆盖） ================= */
  var HIST_MAX = ST.MAX_RECORDS;
  var histSel = null;   // 当前打开的记录 id

  var JOB_KEYS = ['jobTitle', 'company', 'location', 'salary', 'description', 'companySize',
    'expRequirement', 'eduRequirement', 'skillsRequired', 'benefits', 'sourceUrl', 'industry', 'legalEntity'];

  var ST_TEXT = { pass: '通过', flag: '存疑', fail: '不通过', unknown: '未知' };
  var TAG_MAP = { matched: ['tag--ok', '有实践'], partial: ['tag--part', '仅关键词'], missing: ['tag--miss', '缺失'] };

  // 存进记录库的完整结果（不含简历原文，证据已脱敏）
  function serializePerspective(pv) {
    if (!pv) return null;
    return {
      role: pv.role,
      roleLabel: pv.roleLabel,
      badge: pv.badge || null,
      headline: safe(pv.headline),
      summary: safe(pv.summary),
      sections: (pv.sections || []).map(function (s) {
        return {
          key: s.key,
          title: s.title,
          hint: s.hint || '',
          items: (s.items || []).map(function (it) {
            return { text: safe(it.text), tag: it.tag || '', note: safe(it.note) };
          })
        };
      })
    };
  }

  function serializeResult(r) {
    return {
      overallScore: r.overallScore,
      unconstrainedScore: r.unconstrainedScore == null ? null : r.unconstrainedScore,
      scoreMeta: r.scoreMeta || null,
      confidence: r.confidence,
      confidenceMeta: r.confidenceMeta || null,
      scoreRange: r.scoreRange || null,
      scoreNote: r.scoreNote || '',
      verdict: r.verdict,
      recommendation: r.recommendation || '',
      summary: r.summary || '',
      dimensions: (r.dimensions || []).map(function (d) {
        return {
          key: d.key, label: d.label, score: d.score, weight: d.weight,
          note: safe(d.note), evidence: (d.evidence || []).map(safe)
        };
      }),
      hardConstraints: (r.hardConstraints || []).map(function (h) {
        return { label: h.label, status: h.status, note: safe(h.note) };
      }),
      strengths: (r.strengths || []).map(safe),
      gaps: (r.gaps || []).map(safe),
      risks: (r.risks || []).map(safe),
      advice: (r.advice || []).map(safe),
      perspective: serializePerspective(r.perspective),
      fitPoints: (r.fitPoints || []).map(function (f) { return { req: safe(f.req), ev: safe(f.ev) }; }),
      skills: (r.skills || []).map(function (x) {
        return {
          name: x.name, status: x.status,
          jdLevel: x.jdLevel || 0, resLevel: x.resLevel || 0, level: x.level || '',
          evidence: safe(x.evidence || ''), note: safe(x.note || ''),
          source: x.source || '', manual: !!x.manual
        };
      }),
      evidence: (r.evidence || []).map(safe),
      meta: r.meta || {},
      generatedAt: r.generatedAt,
      skillVersion: r.skillVersion
    };
  }

  /* ---------------- 存储读写 ---------------- */
  // 同一个键读两处：开着「保存记录」写 localStorage，关掉只写 sessionStorage
  function readRecordPayloads() {
    var out = [];
    try { var a = window.localStorage.getItem(REC_KEY); if (a) out.push(a); } catch (e) { /* 存储被禁用 */ }
    try { var b = window.sessionStorage.getItem(REC_KEY); if (b && out.indexOf(b) === -1) out.push(b); } catch (e) { /* 忽略 */ }
    return out;
  }

  function loadStoredRecords() {
    var records = [];
    var deleted = [];
    readRecordPayloads().forEach(function (raw) {
      var parsed = ST.parseStore(raw);
      records = ST.merge(records, parsed.records);
      parsed.deleted.forEach(function (id) { if (deleted.indexOf(id) === -1) deleted.push(id); });
    });
    // 旧版会话记录（纯数组）一次性迁移，迁完即删，避免重复计入
    try {
      var legacy = window.sessionStorage.getItem(LEGACY_HIST);
      if (legacy) {
        records = ST.merge(records, ST.parseStore(legacy).records);
        window.sessionStorage.removeItem(LEGACY_HIST);
      }
    } catch (e) { /* 忽略 */ }
    S.histDeleted = deleted;
    return records.filter(function (r) { return deleted.indexOf(r.id) === -1; });
  }

  function persistHistory() {
    var payload = JSON.stringify(ST.toStore(S.history, S.histDeleted));
    var primary = S.keepHist ? window.localStorage : window.sessionStorage;
    var ok = false;
    try { primary.setItem(REC_KEY, payload); ok = true; } catch (e) { ok = false; }
    if (!ok) {
      // 配额不足：只从最旧的开始丢，直到写得下；至少保留最新 20 条
      var keep = S.history.slice();
      var dropped = 0;
      while (!ok && keep.length > 20) {
        var cut = Math.min(keep.length - 20, Math.max(1, Math.ceil(keep.length * 0.2)));
        keep = keep.slice(0, keep.length - cut);
        dropped += cut;
        try {
          primary.setItem(REC_KEY, JSON.stringify(ST.toStore(keep, S.histDeleted)));
          ok = true;
        } catch (e) { ok = false; }
      }
      if (ok) {
        S.history = keep;
        S.histWarn = '本机存储空间不足，最早的 ' + dropped + ' 条记录未能写入；建议先导出 Excel 再清理。';
      } else {
        S.histWarn = '本机存储不可用，本次记录只保留在页面内存中，刷新后会丢失。';
      }
    } else {
      S.histWarn = '';
    }
    // 开启保存时把会话副本并回本机，避免两处各留一份；
    // 关闭时不动本机副本——记录不会因为「关掉保存」而消失。
    if (S.keepHist) {
      try { window.sessionStorage.removeItem(REC_KEY); } catch (e) { /* 忽略 */ }
    }
  }

  /* ---------------- 仓库基线（data/records.json） ----------------
     静态站点没有后端，把仓库里的 records.json 当只读基线：
     启动时按 id 合并进本机记录，谁也不少。file:// 下跳过，离线照常可用。 */
  function loadRepoBaseline() {
    if (S.repoTried) return;
    S.repoTried = true;
    var proto = window.location && window.location.protocol;
    if (proto !== 'http:' && proto !== 'https:') return;
    if (typeof window.fetch !== 'function') return;
    window.fetch('data/records.json', { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data) return;
        var parsed = ST.parseStore(data);
        parsed.deleted.forEach(function (id) { if (S.histDeleted.indexOf(id) === -1) S.histDeleted.push(id); });
        var base = parsed.records.filter(function (r) { return S.histDeleted.indexOf(r.id) === -1; });
        if (!base.length) return;
        var before = S.history.length;
        S.history = ST.merge(S.history, base);
        if (S.history.length !== before) {
          persistHistory();
          renderHistory();
        }
      })
      .catch(function () { /* 没有基线文件就只显示本机记录 */ });
  }

  /* ---------------- 写入 ---------------- */
  // 追加一条：同岗位的旧记录一条不删，切换视角也单独成条
  function pushHistory(r, at) {
    var rec = ST.makeRecord({
      job: r.job || collectJob(),
      prefs: { city: $('prefCity').value.trim(), salary: $('prefSalary').value.trim() },
      result: serializeResult(r),
      at: at || new Date().toISOString(),
      meta: { source: 'local' }
    });
    var res = ST.append(S.history, rec, { max: HIST_MAX });
    if (!res.added) return;
    S.history = res.records;
    persistHistory();
    renderHistory();
  }

  // 当前结果是否已经存过（同一份结果不重复追加）
  function hasRecordFor(r) {
    if (!r) return false;
    var role = (r.perspective && r.perspective.role) || S.perspective;
    return S.history.some(function (h) {
      return h.role === role && h.result && h.result.generatedAt &&
        r.generatedAt && h.result.generatedAt === r.generatedAt;
    });
  }

  function findHist(id) {
    if (!id) return null;
    return ST.find(S.history, id);
  }

  /* 免责声明：只要有分析结果或记录就展示
     （刷新后结果区会隐藏、记录仍在，说明文字也应一并保留，不能只跟着结果走） */
  function syncDisclaimer() {
    var el = $('disclaimer');
    if (!el) return;
    el.hidden = !(S.result || (S.history && S.history.length));
  }

  /* ---------------- 渲染 ---------------- */
  function fmtAt(iso, withYear) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '时间未知';
    var opt = withYear
      ? { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
      : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
    return d.toLocaleString('zh-CN', opt);
  }

  function renderHistory() {
    var card = $('historyCard');
    var list = $('histList');
    var statEl = $('histStat');
    var warnEl = $('histWarn');
    if (!card || !list) return;

    S.history = ST.normalize(S.history);
    var groups = ST.byJob(S.history);
    // 勾选只认当前列表里还存在的 id：删除、清空或切换存储后不会留下幽灵选中
    S.histPicked = S.histPicked.filter(function (id) {
      return S.history.some(function (r) { return r.id === id; });
    });

    $('optKeep').checked = S.keepHist;
    if (warnEl) { warnEl.hidden = !S.histWarn; warnEl.textContent = S.histWarn || ''; }

    if (!groups.length) {
      card.hidden = true;
      list.innerHTML = '';
      if (statEl) statEl.textContent = '';
      syncHistPickBar();
      syncDisclaimer();
      return;
    }
    card.hidden = false;

    var st = ST.stats(S.history);
    if (statEl) {
      statEl.textContent = '共 ' + st.total + ' 条记录 · ' + st.jobs + ' 个岗位 · 求职者 ' + st.candidate +
        ' 条 / 面试官 ' + st.interviewer + ' 条 · ' +
        (S.keepHist ? '已保存在本机浏览器' : '仅本次标签页有效');
    }

    list.innerHTML = groups.map(function (g) {
      var head = '<li class="histgroup">' +
        '<div class="histgroup__head">' +
        '<span class="histgroup__t">' + esc(g.jobTitle || '未命名岗位') +
        '<em>' + esc(g.company || '未知公司') + '</em></span>' +
        '<span class="histgroup__m">' + g.count + ' 次分析 · 求职者 ' + g.candidate +
        ' / 面试官 ' + g.interviewer +
        (g.best ? ' · 最高 ' + g.best.score + ' 分' : '') +
        ' · 最近 ' + esc(fmtAt(g.latestAt)) + '</span>' +
        '</div><ul class="histgroup__list">';
      var rows = g.records.map(function (h) {
        var v = V[h.result.verdict] || V.moderate;
        var eng = (h.result.meta && h.result.meta.engine === 'api') ? 'AI 模型' : '本地引擎';
        var loc = [h.job.location, h.job.salary].filter(Boolean).join(' · ');
        var sr = h.result.scoreRange;
        var rangeTxt = (sr && typeof sr.low === 'number' && typeof sr.high === 'number') ? ' · ' + sr.low + '–' + sr.high : '';
        var cmm = h.result.confidenceMeta || {};
        var lvTxt = cmm.level === 'low' ? ' · 低置信' : '';
        return '<li class="histrow">' +
          '<label class="histrow__pick" title="勾选后可批量导出或删除">' +
          '<input type="checkbox" class="histpick" data-id="' + esc(h.id) + '"' +
          (S.histPicked.indexOf(h.id) !== -1 ? ' checked' : '') +
          ' aria-label="选择「' + esc(g.jobTitle || '未命名岗位') + '」第 ' + h.seq + ' 次分析（' + esc(h.roleLabel) + '）">' +
          '</label>' +
          '<button type="button" class="histitem" data-id="' + esc(h.id) + '">' +
          '<span class="histitem__role histitem__role--' + (h.role === 'interviewer' ? 'iv' : 'cd') + '">' +
          (h.role === 'interviewer' ? '面试官' : '求职者') + '</span>' +
          '<span class="histitem__main">' +
          '<span class="histitem__t">第 ' + h.seq + ' 次分析 · ' + esc(h.roleLabel) + '</span>' +
          '<span class="histitem__m">' +
          '<span>' + esc(fmtAt(h.at)) + '</span>' +
          '<span>' + esc(eng) + '</span>' +
          (h.badge ? '<span>' + esc(h.badge) + '</span>' : '') +
          (loc ? '<span>' + esc(loc) + '</span>' : '') +
          '</span></span>' +
          '<span class="histitem__sc"><b style="color:' + v.color + '">' +
          (h.result.overallScore == null ? '—' : h.result.overallScore) +
          '</b><em>' + v.label + esc(rangeTxt) + esc(lvTxt) + '</em></span>' +
          '</button></li>';
      }).join('');
      return head + rows + '</ul></li>';
    }).join('');
    syncHistPickBar();
    syncDisclaimer();
  }

  /* ---------------- 批量勾选 ---------------- */
  // 选中数即操作范围：未选中时按钮禁用并给出提示，避免「点了没反应」
  function syncHistPickBar() {
    var bar = $('histBar');
    var all = $('histSelAll');
    var cnt = $('histSelCnt');
    var expBtn = $('btnHistExportSel');
    var delBtn = $('btnHistDelSel');
    var total = S.history.length;
    var sel = S.histPicked.length;

    if (bar) bar.hidden = total === 0;
    if (cnt) {
      cnt.textContent = sel === 0
        ? '未选择记录 · 勾选左侧方框后可批量导出或删除'
        : '已选 ' + sel + ' 条 / 共 ' + total + ' 条';
    }
    if (all) {
      all.checked = total > 0 && sel === total;
      all.indeterminate = sel > 0 && sel < total;
      all.disabled = total === 0;
    }
    [expBtn, delBtn].forEach(function (btn) {
      if (!btn) return;
      btn.disabled = sel === 0;
      btn.title = sel === 0 ? '先勾选记录再操作' : '作用于已选的 ' + sel + ' 条记录';
    });
  }

  // 结果反馈：条上直接显示一行，几秒后自动收起（比按钮闪一下更好读）
  var pickMsgTimer = 0;
  function pickMsg(text) {
    var el = $('histPickMsg');
    if (!el) return;
    el.textContent = text || '';
    if (pickMsgTimer) clearTimeout(pickMsgTimer);
    if (!text) return;
    pickMsgTimer = setTimeout(function () { el.textContent = ''; }, 4000);
  }

  // 按当前列表顺序取出勾选的记录（顺序稳定，导出表里的行序可预期）
  function pickedRecords() {
    return S.history.filter(function (r) { return S.histPicked.indexOf(r.id) !== -1; });
  }

  // 只导出勾选的记录：deleted 置空，避免局部导出把整库的删除墓碑带出去
  function exportPicked() {
    var picked = pickedRecords();
    if (!picked.length) { pickMsg('未选择记录，先勾选要导出的条目'); return; }
    if (!RX || typeof RX.build !== 'function') { pickMsg('导出组件未加载，请刷新页面后重试'); return; }
    var payload = ST.toStore(picked, [], {
      note: 'OfferFit 岗位分析记录（仅包含勾选的 ' + picked.length + ' 条）。字段与顺序同整库导出，可直接回读。'
    });
    payload.exportedAt = new Date().toISOString();
    var built;
    try {
      built = RX.build(payload);
    } catch (err) {
      pickMsg('生成失败：' + ((err && err.message) || '未知错误'));
      return;
    }
    var blob = new Blob([built.bytes], { type: RX.MIME });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = RX.fileName(payload).replace(/\.xlsx$/, '') + '-selected-' + picked.length + '.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    pickMsg('已导出所选 ' + picked.length + ' 条记录');
  }

  // 批量删除：二次确认 → 一次滤掉 → 记删除墓碑 → 刷新列表并反馈
  function deletePicked() {
    var ids = S.histPicked.slice();
    if (!ids.length) { pickMsg('未选择记录，先勾选要删除的条目'); return; }
    if (!window.confirm('将删除勾选的 ' + ids.length + ' 条分析记录（同岗位其他记录不受影响），操作不可撤销。\n' +
      '如需留档，请先「导出所选」或「导出 Excel」。是否继续？')) return;
    var before = S.history.length;
    S.history = ST.removeMany(S.history, ids);
    ids.forEach(function (id) { if (S.histDeleted.indexOf(id) === -1) S.histDeleted.push(id); });
    S.histPicked = [];
    if (!S.history.length) S.histWarn = '';
    persistHistory();
    renderHistory();
    pickMsg('已删除所选 ' + (before - S.history.length) + ' 条记录');
  }

  function histDetailHtml(h) {
    var j = h.job || {};
    var r = h.result || {};
    var v = V[r.verdict] || V.moderate;
    var m = r.meta || {};
    var out = [];

    // 1) 岗位信息（全字段，未填写也保留位置并以「—」占位，保证排版整齐）
    var EMPTY = '<span class="dmuted">—</span>';
    var rows = [
      ['岗位名称', j.jobTitle], ['公司名称', j.company],
      ['工作地点', j.location], ['薪资范围', j.salary],
      ['公司规模', j.companySize], ['经验要求', j.expRequirement],
      ['学历要求', j.eduRequirement], ['行业', j.industry],
      ['福利', j.benefits], ['法人 / 招聘主体', j.legalEntity]
    ];

    out.push('<section class="dsec"><h4>岗位信息</h4><dl class="kv">');
    rows.forEach(function (x) {
      out.push('<div><dt>' + esc(x[0]) + '</dt><dd>' + (x[1] ? esc(x[1]) : EMPTY) + '</dd></div>');
    });
    out.push('<div class="kv--full"><dt>技能要求</dt><dd>' + (j.skillsRequired ? esc(j.skillsRequired) : EMPTY) + '</dd></div>');
    var url = String(j.sourceUrl || '');
    var safeUrl = (url.indexOf('http://') === 0 || url.indexOf('https://') === 0) ? url : '';
    out.push('<div class="kv--full"><dt>岗位来源</dt><dd>' +
      (url
        ? (safeUrl ? '<a href="' + esc(safeUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>' : esc(url))
        : EMPTY) +
      '</dd></div>');
    out.push('</dl>');
    if (j.description) {
      out.push('<details class="dmore"><summary>岗位描述 JD 原文（' + j.description.length + ' 字）</summary>' +
        '<pre class="djd">' + esc(j.description) + '</pre></details>');
    }
    out.push('</section>');

    // 2) 结论
    var cm = r.confidenceMeta || {};
    var sr = r.scoreRange;
    out.push('<section class="dsec"><h4>匹配结论</h4><div class="dscore">' +
      '<b style="color:' + v.color + '">' + (r.overallScore == null ? '—' : r.overallScore) + '</b>' +
      '<span>匹配度 / 100</span><span class="dtag" style="color:' + v.color + ';background:' + v.soft + '">' + v.label + '</span>' +
      '<span>置信度 ' + (r.confidence == null ? '—' : r.confidence + '%') +
      (cm.label ? '（' + esc(cm.label) + '）' : '') + '</span></div>');
    if (sr && typeof sr.low === 'number' && typeof sr.high === 'number') {
      out.push('<p class="drange">匹配区间 <b>' + sr.low + '–' + sr.high + '</b>' +
        '<span>±' + sr.width + ' 分 · ' + esc(cm.desc || '按证据完整度展开') + '</span></p>');
    }
    if (cm.reasons && cm.reasons.length) {
      out.push('<ul class="bullets dconfwhy">');
      cm.reasons.slice(0, 4).forEach(function (x) { out.push('<li>' + esc(x) + '</li>'); });
      out.push('</ul>');
    }
    out.push('<p class="dhint">' + esc(r.scoreNote || '分数是「基于规则的匹配提示」，不是录用概率。') + '</p>');
    var uncWhy = r.unconstrainedScore == null
      ? (r.scoreMeta ? '各维度证据不足，不计算' : '该记录生成于旧版本，未包含此分值')
      : '全维度加权，未应用硬性条件封顶，不受硬性条件失败影响';
    out.push('<p class="dalt">不考虑硬性条件约束的综合评分<b>' +
      (r.unconstrainedScore == null ? '—' : r.unconstrainedScore) + '</b>' +
      '<span>' + uncWhy + '</span></p>');
    if (r.recommendation) out.push('<p class="drec">' + esc(r.recommendation) + '</p>');
    if (r.summary) out.push('<p class="dsum">' + esc(r.summary) + '</p>');
    out.push('</section>');

    // 2.5) 视角建议（求职者 / 面试官）
    if (r.perspective && (r.perspective.sections || []).length) {
      var pv = r.perspective;
      var pvTone = V[(pv.badge && pv.badge.tone)] || V.moderate;
      out.push('<section class="dsec"><h4>' + esc(pv.roleLabel || '视角建议') + '</h4>');
      out.push('<p class="drec">' + esc(pv.headline || '') +
        (pv.badge && pv.badge.label
          ? ' <span class="dtag" style="color:' + pvTone.color + ';background:' + pvTone.soft + '">' + esc(pv.badge.label) + '</span>'
          : '') +
        '</p>');
      if (pv.summary) out.push('<p class="dsum">' + esc(pv.summary) + '</p>');
      pv.sections.forEach(function (s) {
        out.push('<h5 class="dsub">' + esc(s.title) + '</h5><ul class="bullets">');
        (s.items || []).forEach(function (it) {
          out.push('<li>' + (it.tag ? '<b>' + esc(it.tag) + '</b> · ' : '') + esc(it.text) +
            (it.note ? '<br><span class="qt">' + esc(it.note) + '</span>' : '') + '</li>');
        });
        out.push('</ul>');
      });
      out.push('</section>');
    }

    // 3) 维度
    if ((r.dimensions || []).length) {
      out.push('<section class="dsec"><h4>维度评分</h4><div class="dimlist">');
      r.dimensions.forEach(function (d) {
        var sc = d.score;
        var color = sc == null ? 'var(--ink-3)' : (sc >= 75 ? 'var(--green)' : sc >= 60 ? 'var(--brand)' : sc >= 45 ? 'var(--amber)' : 'var(--red)');
        var ev = (d.evidence || []).map(function (e) { return '<span>' + esc(e) + '</span>'; }).join('');
        out.push('<div class="dimitem">' +
          '<div class="dimitem__top"><b>' + esc(d.label) + '</b>' +
          '<span class="wt">权重 ' + d.weight + '</span>' +
          '<span class="dimitem__sc" style="color:' + color + '">' + (sc == null ? '证据不足' : sc) + '</span></div>' +
          '<div class="bar"><i style="width:' + (sc == null ? 0 : sc) + '%;background:' + color + '"></i></div>' +
          (d.note ? '<p class="dimitem__note">' + esc(d.note) + '</p>' : '') +
          (ev ? '<div class="dimitem__ev">' + ev + '</div>' : '') +
          '</div>');
      });
      out.push('</div></section>');
    }

    // 4) 硬性条件
    if ((r.hardConstraints || []).length) {
      out.push('<section class="dsec"><h4>硬性条件</h4><ul class="hclist">');
      r.hardConstraints.forEach(function (x) {
        out.push('<li><span class="st st--' + x.status + '">' + (ST_TEXT[x.status] || '未知') + '</span>' +
          '<b>' + esc(x.label) + '</b><span class="nt">' + esc(x.note || '') + '</span></li>');
      });
      out.push('</ul></section>');
    }

    // 5) 技能明细
    if ((r.skills || []).length) {
      out.push('<section class="dsec"><h4>技能匹配明细</h4><div class="tablewrap"><table class="tbl">' +
        '<thead><tr><th scope="col">要求项</th><th scope="col">简历证据</th><th scope="col">判定</th></tr></thead><tbody>');
      r.skills.forEach(function (x) {
        var t = TAG_MAP[x.status] || TAG_MAP.missing;
        out.push('<tr><td>' + esc(x.name) + '</td><td>' +
          (x.evidence ? esc(x.evidence) : '<span class="dmuted">未检索到相关关键词</span>') +
          '</td><td><span class="tag ' + t[0] + '">' + t[1] + '</span></td></tr>');
      });
      out.push('</tbody></table></div></section>');
    }

    // 6) 契合点
    if ((r.fitPoints || []).length) {
      out.push('<section class="dsec"><h4>经验契合点</h4><ul class="bullets">');
      r.fitPoints.forEach(function (f) {
        out.push('<li><b>要求</b>：' + esc(f.req || '') + '<br><span class="qt">' + esc(f.ev || '') + '</span></li>');
      });
      out.push('</ul></section>');
    }

    // 7) 缺口
    if ((r.gaps || []).length) {
      out.push('<section class="dsec"><h4>能力缺口</h4><ul class="bullets bullets--gap">');
      r.gaps.forEach(function (x) { out.push('<li>' + esc(x) + '</li>'); });
      out.push('</ul></section>');
    }

    // 8) 风险
    if ((r.risks || []).length) {
      out.push('<section class="dsec"><h4>风险提示</h4><ul class="bullets bullets--risk">');
      r.risks.forEach(function (x) { out.push('<li>' + esc(x) + '</li>'); });
      out.push('</ul></section>');
    }

    // 9) 建议
    if ((r.advice || []).length) {
      out.push('<section class="dsec"><h4>改进建议</h4><ol class="advice">');
      r.advice.forEach(function (x) { out.push('<li>' + esc(x) + '</li>'); });
      out.push('</ol></section>');
    }

    // 10) 元信息
    out.push('<section class="dsec"><h4>记录与元信息</h4><dl class="kv">' +
      '<div><dt>记录编号</dt><dd class="mono">' + esc(h.id) + '</dd></div>' +
      '<div><dt>分析视角</dt><dd>' + esc(h.roleLabel || (r.perspective && r.perspective.roleLabel) || '求职者视角') + '</dd></div>' +
      '<div><dt>该岗位第</dt><dd>' + (function () {
        var no = ST.ordinal(S.history, h);
        return no ? '第 ' + no + ' 次分析' : '—';
      })() + '</dd></div>' +
      '<div><dt>生成时间</dt><dd>' + esc(fmtAt(h.at, true)) + '</dd></div>' +
      '<div><dt>引擎</dt><dd>' + (m.engine === 'api' ? 'AI 模型' + (m.model ? '（' + esc(m.model) + '）' : '') : '本地规则引擎') + '</dd></div>' +
      '<div><dt>发送前脱敏</dt><dd>' + (m.masked ? '已脱敏' : '未脱敏') + '</dd></div>' +
      '<div><dt>契约版本</dt><dd>' + esc(r.skillVersion || E.CONTRACT_VERSION) + '</dd></div>' +
      (h.prefs && (h.prefs.city || h.prefs.salary)
        ? '<div class="kv--full"><dt>求职偏好</dt><dd>' + esc([h.prefs.city, h.prefs.salary].filter(Boolean).join(' · ')) + '</dd></div>'
        : '') +
      '</dl></section>');

    return out.join('');
  }

  function openHist(id) {
    var h = findHist(id);
    if (!h) return;
    histSel = h.id;
    var no = ST.ordinal(S.history, h);
    $('histDlgTitle').textContent = (h.jobTitle || '未命名岗位') + ' · ' + (h.company || '');
    $('histDlgSub').textContent = (h.roleLabel || '求职者视角') +
      (no ? ' · 该岗位第 ' + no + ' 次分析' : '') +
      ' · 生成于 ' + fmtAt(h.at, true) +
      '　·　点击「载入到表单」可把岗位信息填回输入区重新分析';
    $('histDlgBody').innerHTML = histDetailHtml(h);
    var dlg = $('histDlg');
    if (dlg.showModal) { if (!dlg.open) dlg.showModal(); }
    else { dlg.setAttribute('open', ''); }
  }

  function closeHist() {
    var dlg = $('histDlg');
    if (!dlg) return;
    if (dlg.open && dlg.close) dlg.close();
    else dlg.removeAttribute('open');
    histSel = null;
  }

  function loadHist(id) {
    var h = findHist(id);
    if (!h) return;
    JOB_KEYS.forEach(function (k) {
      var el = $(k);
      if (el) el.value = h.job[k] || '';
    });
    if (h.prefs) {
      $('prefCity').value = h.prefs.city || '';
      $('prefSalary').value = h.prefs.salary || '';
    }
    // 记录里用的视角一并带回，避免「载入后视角对不上」
    S.perspective = h.role === 'interviewer' ? 'interviewer' : 'candidate';
    saveConfig();
    syncPerspectiveUI();
    // 若该记录用了手动修正的解析字段，一并带回，保证载入后重算口径一致
    var ov = h.result && h.result.meta && h.result.meta.overrides;
    syncParsed(true);
    if (ov && typeof ov === 'object') {
      if (ov.years != null) { S.prs.years = String(ov.years); S.prsTouched.years = true; }
      if (ov.edu) { S.prs.edu = ov.edu; S.prsTouched.edu = true; }
      if (ov.city) { S.prs.city = ov.city; S.prsTouched.city = true; }
      if (Array.isArray(ov.skills)) S.prs.add = ov.skills.slice();
      if (Array.isArray(ov.skillsOff)) S.prs.off = ov.skillsOff.slice();
      $('prsYears').value = S.prs.years;
      $('prsEdu').value = EDU_OPTS.indexOf(S.prs.edu) === -1 ? '' : S.prs.edu;
      $('prsCity').value = S.prs.city;
      renderPrsSkills();
      renderPrsNote();
    }
    updateCounts();
    closeHist();
    var target = $('jobTitle');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    }
  }

  // 删一条：只删这一条，同岗位其他记录不受影响；记进 deleted 防止仓库基线把它带回来
  function delHist(id) {
    var h = findHist(id);
    if (!h) return;
    S.history = ST.remove(S.history, h.id);
    if (S.histDeleted.indexOf(h.id) === -1) S.histDeleted.push(h.id);
    persistHistory();
    closeHist();
    renderHistory();
  }

  // 清空全部记录：整批删除，同时把这些 id 记为已删除
  function clearHistory() {
    S.history.forEach(function (h) {
      if (S.histDeleted.indexOf(h.id) === -1) S.histDeleted.push(h.id);
    });
    S.history = [];
    S.histPicked = [];
    S.histWarn = '';
    persistHistory();
    closeHist();
    renderHistory();
  }

  // 导出全部记录为 Excel：字段、顺序、内容与原 JSON 导出逐项一致，只换载体
  // 「分析记录」表的列顺序 = record 的键顺序；数组字段各自成表，行序即数组顺序。
  function exportRecords() {
    if (!S.history.length) { flash($('btnHistExport'), '暂无记录'); return; }
    if (!RX || typeof RX.build !== 'function') { flash($('btnHistExport'), '导出组件未加载'); return; }
    var payload = ST.toStore(S.history, S.histDeleted, {
      note: 'OfferFit 岗位分析记录。每条记录独立保存岗位快照、视角、生成时间与完整分析结果；可放回仓库 data/records.json 作为基线。'
    });
    payload.exportedAt = new Date().toISOString();
    var built;
    try {
      built = RX.build(payload);
    } catch (err) {
      flash($('btnHistExport'), '生成失败：' + ((err && err.message) || '未知错误'));
      return;
    }
    var blob = new Blob([built.bytes], { type: RX.MIME });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = RX.fileName(payload);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    flash($('btnHistExport'), '已导出 ' + S.history.length + ' 条');
  }

  /* ================= 清除 ================= */
  // 只清岗位信息：简历、分析配置、历史记录、已出的结果都不动
  function clearJob() {
    JOB_KEYS.forEach(function (k) {
      var el = $(k);
      if (el) el.value = '';
    });
    hideAlert();
    clearErrors();
    MSG_MAP = {};
    updateCounts();
    var btn = $('btnClearJob');
    if (btn) flash(btn, '已清空岗位信息');
    var first = $('jobTitle');
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ } }
  }

  function clearAll() {
    if (!window.confirm('将清空简历、岗位信息、分析结果、全部分析记录与本地配置，操作不可撤销。\n如需留档，请先在记录区「导出 Excel」。API Key 会立即从内存中移除。是否继续？')) return;

    S.resumeRaw = '';
    S.fileName = '';
    S.apiKey = '';
    S.keyTouched = false;
    S.result = null;
    S.resultSig = '';
    S.history = [];
    S.masked = true;
    S.shield = true;

    ['resumeText', 'jobTitle', 'company', 'location', 'salary', 'description', 'companySize',
      'expRequirement', 'eduRequirement', 'skillsRequired', 'benefits', 'sourceUrl',
      'industry', 'legalEntity', 'apiBase', 'apiModel', 'apiKey', 'prefCity', 'prefSalary'
    ].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    $('resumeFile').value = '';
    $('apiKey').type = 'password';
    $('btnToggleKey').textContent = '显示';
    $('fileInfo').hidden = true;
    $('privacyBox').hidden = true;
    $('results').hidden = true;
    closeHist();
    $('apiStatus').textContent = '';
    $('apiStatus').className = 'apistat';
    hideAlert();
    clearErrors();
    MSG_MAP = {};

    try { localStorage.removeItem(LS_CFG); } catch (e) {}
    try { localStorage.removeItem(REC_KEY); } catch (e) {}
    try { sessionStorage.removeItem(REC_KEY); } catch (e) {}
    try { sessionStorage.removeItem(LEGACY_HIST); } catch (e) {}

    S.dims = E.DEFAULT_DIMS.map(function (d) { return { key: d.key, label: d.label, weight: d.weight, on: true, hint: d.hint }; });
    S.thresholds = { strong: 75, good: 60, moderate: 45 };
    S.hard = { location: true, experience: true, education: true, skills: true, salary: true };
    S.outfmt = 'detailed';
    S.perspective = 'candidate';
    S.maskSend = true;
    S.keepHist = true;
    S.histDeleted = [];
    S.histPicked = [];
    S.histWarn = '';
    S.engine = 'local';
    S.prefs = { city: '', salary: '' };
    S.prs = { years: '', edu: '', city: '', off: [], add: [] };
    S.prsTouched = { years: false, edu: false, city: false };
    S.prsAuto = null;
    if ($('parsedBox')) $('parsedBox').hidden = true;
    $$('input[name=engine]').forEach(function (r) { r.checked = r.value === 'local'; });
    syncEngineNote();
    $('apiNoKey').checked = false;
    applyNoKeyUI(false);
    switchTab('paste');
    renderDims();
    syncSettingsUI();
    syncPerspectiveUI();
    updateWeightSum();
    updateCounts();
    updateShield();
    renderHistory();
    $('runHint').textContent = S.engine === 'api' ? 'AI 模型 API · 需要密钥 · 速度取决于接口' : '本地引擎 · 无需密钥 · 约 1 秒完成';

    var btn = $('btnClearAll');
    flash(btn, '已清除');
  }

  function syncSettingsUI() {
    $('thStrong').value = S.thresholds.strong;
    $('thGood').value = S.thresholds.good;
    $('thModerate').value = S.thresholds.moderate;
    $('hcLocation').checked = S.hard.location;
    $('hcExperience').checked = S.hard.experience;
    $('hcEducation').checked = S.hard.education;
    $('hcSkills').checked = S.hard.skills;
    $('hcSalary').checked = S.hard.salary;
    $('optMaskSend').checked = S.maskSend;
    $('optKeep').checked = S.keepHist;
    $$('input[name=outfmt]').forEach(function (r) { r.checked = r.value === S.outfmt; });
    $$('input[name=perspective]').forEach(function (r) { r.checked = r.value === S.perspective; });
  }

  function normalizeWeights() {
    var onDims = S.dims.filter(function (d) { return d.on; });
    var sum = onDims.reduce(function (a, d) { return a + (Number(d.weight) || 0); }, 0);
    if (!onDims.length) { $('err-weights').textContent = '请先启用至少一个维度。'; $('err-weights').hidden = false; return; }
    if (sum <= 0) {
      var each = Math.floor(100 / onDims.length);
      onDims.forEach(function (d, i) { d.weight = each + (i === 0 ? 100 - each * onDims.length : 0); });
    } else {
      var acc = 0;
      onDims.forEach(function (d, i) {
        var w = i === onDims.length - 1 ? 100 - acc : Math.round((Number(d.weight) / sum) * 100);
        d.weight = Math.max(0, w);
        acc += d.weight;
      });
    }
    renderDims();
    updateWeightSum();
    saveConfig();
    clearFieldError('err-weights');
  }

  /* ================= 工具 ================= */
  function esc(s) { return P.escapeHtml(s); }
  // 渲染前再过一遍脱敏，确保结论/证据里不会出现联系方式
  function safe(s) { return P.maskPlain(String(s == null ? '' : s)); }
  function clip(s, n) {
    s = String(s || '').replace(/\s+/g, ' ');
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function indexOfDim(key) {
    for (var i = 0; i < S.dims.length; i++) { if (S.dims[i].key === key) return i; }
    return -1;
  }

  /* ================= 测试连接 ================= */
  function testApi() {
    var base = $('apiBase').value.trim();
    var model = $('apiModel').value.trim();
    var noKey = $('apiNoKey').checked;
    var st = $('apiStatus');
    clearFieldError('err-apiBase');
    clearFieldError('err-apiModel');
    clearFieldError('err-apiKey');
    var bad = [];
    if (!base) bad.push({ id: 'err-apiBase', el: 'apiBase', msg: '请填写接口地址。' });
    else if (!/^https?:\/\//i.test(base)) bad.push({ id: 'err-apiBase', el: 'apiBase', msg: '地址需以 http:// 或 https:// 开头。' });
    if (!model) bad.push({ id: 'err-apiModel', el: 'apiModel', msg: '请填写模型名称。' });
    if (!noKey && !keyValue().trim()) bad.push({ id: 'err-apiKey', el: 'apiKey', msg: '请填写 API Key。' });
    if (bad.length) {
      bad.forEach(function (b) {
        var el = $(b.id);
        el.textContent = b.msg;
        el.hidden = false;
        $(b.el).setAttribute('aria-invalid', 'true');
      });
      st.textContent = '配置不完整，无法测试。';
      st.className = 'apistat is-bad';
      if (!noKey && !keyValue().trim()) focusKey(false);
      return;
    }

    st.textContent = '正在连接…';
    st.className = 'apistat is-busy';
    $('btnTestApi').disabled = true;

    // 留足 max_tokens：推理模型会先消耗一部分在思维链上
    callApi([{ role: 'user', content: '这是连通性测试，请只回复两个字：可用' }], 25, 256).then(function (txt) {
      var shown = String(txt).replace(/\s+/g, ' ').trim().slice(0, 24) || '（空）';
      st.textContent = '连接正常，模型已响应：' + shown;
      st.className = 'apistat is-ok';
      // 配置已验证通过，收起表单给下面的设置让出空间；摘要行会保留「已连通」
      setEngineCollapsed(true);
    }).catch(function (err) {
      if (err && err.reasoningOnly) {
        st.textContent = '连接正常：模型有响应，只是没有输出正文（推理模型特性），正式分析不受影响。';
        st.className = 'apistat is-ok';
        setEngineCollapsed(true);
        return;
      }
      // 鉴权失败时把光标送回密钥框并全选：直接打字就是替换，不用先想办法把旧值删掉
      var authFail = !!(err && (err.status === 401 || err.status === 403));
      st.textContent = (err && err.message ? err.message : '测试失败，请检查配置。') +
        (authFail ? ' 下面已选中密钥框，直接输入或粘贴新的 Key，再点「测试连接」即可。' : '');
      st.className = 'apistat is-bad';
      if (authFail) focusKey(true);
    }).then(function () {
      $('btnTestApi').disabled = false;
    });
  }

  // 启动
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
