(function (root, make) {
  const api = make();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CNState = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const empty = () => ({version:1, studied:{}, records:{}, stars:{}, drafts:{}, clocks:{}, savedNotes:{}, dailyActivity:{}});
  const iso = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v) && Number.isFinite(Date.parse(v));
  const dateKey = k => typeof k === 'string' && /^\d{4}-\d\d-\d\d$/.test(k);
  const validNoteItem = item => object(item)
    && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 64
    && typeof item.text === 'string' && item.text.trim().length > 0 && item.text.length <= 2000
    && iso(item.createdAt);

  const validOptionKeys = q => {
    if (Array.isArray(q?.options) && q.options.length) {
      const keys = q.options
        .map(o => (typeof o === 'string' ? o : o?.key))
        .filter(k => typeof k === 'string' && /^[A-D]$/.test(k));
      if (keys.length) return new Set(keys);
    }
    if (Array.isArray(q?.optionsHtml) && q.optionsHtml.length) {
      const keys = q.optionsHtml
        .map((_, i) => String.fromCharCode(65 + i))
        .filter(k => /^[A-D]$/.test(k));
      if (keys.length) return new Set(keys);
    }
    return new Set(['A', 'B', 'C', 'D']);
  };

  const recordIdentity = r => `${r.hash}|${r.at}|${r.reviewVersion || ''}`;
  const canonical = v => JSON.stringify(v);
  const sortRecords = entries => entries.sort((a, b) => a.at.localeCompare(b.at) || canonical(a).localeCompare(canonical(b)));
  const sortObjectKeys = obj => {
    const out = {};
    for (const key of Object.keys(obj || {}).sort()) out[key] = obj[key];
    return out;
  };

  function validateState(value, known) {
    if (!object(value) || value.version !== 1 || !object(value.studied) || !object(value.records) || !object(value.stars) || (value.drafts !== undefined && !object(value.drafts))) throw Error('记录格式不匹配');
    if (value.clocks !== undefined && (!object(value.clocks) || Object.entries(value.clocks).some(([k,v]) => !/^(studied|stars|drafts|records)\//.test(k) || typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) || !iso(v)))) throw Error('同步时间字段无效');
    if (value.savedNotes !== undefined && !object(value.savedNotes)) throw Error('知识点收藏字段无效');
    if (value.dailyActivity !== undefined && !object(value.dailyActivity)) throw Error('每日作答统计无效');
    for (const [chapter, learned] of Object.entries(value.studied)) if (!/^[1-7]$/.test(chapter) || typeof learned !== 'boolean') throw Error('已学章节字段无效');
    for (const [id, starred] of Object.entries(value.stars)) if (!known.has(id) || typeof starred !== 'boolean') throw Error('收藏字段无效');
    for (const [id, draft] of Object.entries(value.drafts || {})) if (!known.has(id) || typeof draft !== 'string' || draft.length > 1_000_000) throw Error('草稿字段无效');
    const savedNotes = {};
    for (const [id, entry] of Object.entries(value.savedNotes || {})) {
      if (!known.has(id) || !object(entry) || !iso(entry.updatedAt) || !Array.isArray(entry.items) || entry.items.length > 50 || !entry.items.every(validNoteItem)) {
        throw Error(`知识点收藏字段无效：${id}`);
      }
      savedNotes[id] = {
        updatedAt: entry.updatedAt,
        items: entry.items.map(item => ({id: item.id, text: item.text, createdAt: item.createdAt})),
      };
    }
    const dailyActivity = {};
    for (const [day, count] of Object.entries(value.dailyActivity || {})) {
      if (!dateKey(day) || !Number.isSafeInteger(count) || count < 0 || count > 100_000) {
        throw Error(`每日作答统计无效：${day}`);
      }
      // 显式 0 与缺省语义等价，规范化丢弃 0 以保证合并满足严格交换律与幂等性。
      if (count > 0) dailyActivity[day] = count;
    }
    const records = {};
    for (const [id, entries] of Object.entries(value.records)) {
      if (!known.has(id) || !Array.isArray(entries) || entries.length > 10_000) throw Error(`题目记录无效：${id}`);
      const q = known.get(id);
      const dedup = new Map();
      for (const r of entries) {
        if (!object(r) || !/^[a-f0-9]{64}$/.test(r.hash) || !/^(?:[A-D]|self-right|self-wrong)$/.test(r.answer) || typeof r.correct !== 'boolean' || !iso(r.at)) throw Error(`作答字段无效：${id}`);
        if (r.hash === q.hash && q.grading === 'auto' && /^[A-D]$/.test(r.answer)) {
          if (!validOptionKeys(q).has(r.answer)) throw Error(`作答字段无效：${id}`);
          if (r.correct !== (r.answer === q.answer)) throw Error(`判分字段不一致：${id}`);
        }
        if (r.answer === 'self-right' && !r.correct || r.answer === 'self-wrong' && r.correct) throw Error(`自评字段不一致：${id}`);
        if (r.reviewVersion !== undefined && !/^recheck-\d{8}$/.test(r.reviewVersion)) throw Error(`审核版本无效：${id}`);
        const clean = {
          hash: r.hash,
          answer: r.answer,
          correct: r.correct,
          at: r.at,
          ...(r.reviewVersion !== undefined ? {reviewVersion: r.reviewVersion} : {}),
        };
        const key = recordIdentity(clean);
        const existing = dedup.get(key);
        if (!existing || canonical(clean) > canonical(existing)) dedup.set(key, clean);
      }
      records[id] = sortRecords([...dedup.values()]);
    }
    return {
      version: 1,
      studied: sortObjectKeys(value.studied),
      records: sortObjectKeys(records),
      stars: sortObjectKeys(value.stars),
      drafts: sortObjectKeys(value.drafts || {}),
      clocks: sortObjectKeys(value.clocks || {}),
      savedNotes: sortObjectKeys(savedNotes),
      dailyActivity: sortObjectKeys(dailyActivity),
    };
  }

  function validateExport(payload, known) {
    if (!object(payload) || payload.format !== 'cn-exercises-v1') throw Error('导出文件格式不匹配');
    return validateState(payload.state, known);
  }

  function merge(current, incoming) {
    const result = structuredClone(current);
    result.clocks ||= {};
    result.savedNotes ||= {};
    result.dailyActivity ||= {};
    for (const [day, count] of Object.entries(result.dailyActivity)) {
      if (!Number.isSafeInteger(count) || count <= 0) delete result.dailyActivity[day];
    }
    const newer = (key, a, b) => {
      const ca = current.clocks?.[key] || '', cb = incoming.clocks?.[key] || '';
      return cb > ca || cb === ca && canonical(b) > canonical(a);
    };
    const allRecordIds = new Set([...Object.keys(result.records || {}), ...Object.keys(incoming.records || {})]);
    for (const id of allRecordIds) {
      const all = new Map();
      for (const r of (result.records[id] || [])) {
        const key = recordIdentity(r), existing = all.get(key);
        if (!existing || canonical(r) > canonical(existing)) all.set(key, r);
      }
      for (const r of (incoming.records[id] || [])) {
        const key = recordIdentity(r), existing = all.get(key);
        const clockKey = `records/${id}/${key}`;
        if (!existing || newer(clockKey, existing, r)) all.set(key, structuredClone(r));
      }
      result.records[id] = sortRecords([...all.values()]);
    }
    for (const group of ['studied','stars','drafts']) {
      result[group] ||= {};
      for (const [id, value] of Object.entries(incoming[group] || {})) {
        if (!(id in result[group]) || newer(`${group}/${id}`,result[group][id],value)) result[group][id] = value;
      }
    }
    for (const [id, entry] of Object.entries(incoming.savedNotes || {})) {
      const existing = result.savedNotes[id];
      if (!existing || entry.updatedAt > existing.updatedAt || (entry.updatedAt === existing.updatedAt && canonical(entry) > canonical(existing))) {
        result.savedNotes[id] = structuredClone(entry);
      }
    }
    for (const [day, count] of Object.entries(incoming.dailyActivity || {})) {
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      const prev = result.dailyActivity[day] || 0;
      if (count > prev) result.dailyActivity[day] = count;
    }
    for (const [key,value] of Object.entries(incoming.clocks || {})) if (value > (result.clocks[key] || '')) result.clocks[key] = value;
    return {
      version: 1,
      studied: sortObjectKeys(result.studied),
      records: sortObjectKeys(result.records),
      stars: sortObjectKeys(result.stars),
      drafts: sortObjectKeys(result.drafts),
      clocks: sortObjectKeys(result.clocks),
      savedNotes: sortObjectKeys(result.savedNotes),
      dailyActivity: sortObjectKeys(result.dailyActivity),
    };
  }

  function stampChanges(state, previous) {
    state.clocks ||= {};
    state.savedNotes ||= {};
    state.dailyActivity ||= {};
    const last = Object.values(state.clocks).reduce((n,s) => Math.max(n,Date.parse(s)||0),0);
    const at = new Date(Math.max(Date.now(),last+1)).toISOString();
    for (const group of ['studied','stars','drafts']) for (const [id,v] of Object.entries(state[group] || {})) {
      if (JSON.stringify(v) !== JSON.stringify(previous[group]?.[id])) state.clocks[`${group}/${id}`] = at;
    }
    for (const [id,entries] of Object.entries(state.records)) for (const r of entries) {
      const identity = v => `${v.hash}|${v.at}|${v.reviewVersion || ''}`;
      const old = (previous.records[id] || []).find(v => identity(v) === identity(r));
      if (JSON.stringify(old) !== JSON.stringify(r)) state.clocks[`records/${id}/${identity(r)}`] = at;
    }
    return state;
  }

  function currentRecord(q, review, entries = []) {
    if (review?.status === 'disputed') return null;
    const mode = review?.scoring || q.grading;
    const optKeys = mode === 'auto' ? validOptionKeys(q) : null;
    return entries.findLast(r => r.hash === q.hash &&
      (mode === 'self' ? /^self-(right|wrong)$/.test(r.answer) : (/^[A-D]$/.test(r.answer) && optKeys.has(r.answer))) &&
      (review?.status !== 'corrected' || r.reviewVersion === review.recheckId)) || null;
  }

  return {empty, validateState, validateExport, merge, currentRecord, stampChanges};
});
