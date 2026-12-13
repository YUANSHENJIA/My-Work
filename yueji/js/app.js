/* 月迹 · 照片日历
   纯前端，照片存于 IndexedDB，不上传任何服务器 */
(function () {
  'use strict';

  /* ================= 常量 ================= */
  const MONTHS_EN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const MONTHS_CN = ['一','二','三','四','五','六','七','八','九','十','十一','十二'];
  const WEEK_CN = ['日','一','二','三','四','五','六'];

  const BACKGROUNDS = [
    { id:'corridor', name:'暖光走廊', src:'assets/bg/corridor.jpg' },
    { id:'arch',     name:'混凝土拱', src:'assets/bg/arch.jpg' },
    { id:'liquid',   name:'流体深海', src:'assets/bg/liquid.jpg' },
    { id:'spiral',   name:'旋梯',     src:'assets/bg/spiral.jpg' },
    { id:'glass',    name:'玻璃层',   src:'assets/bg/glass.jpg' },
    { id:'solid',    name:'纯黑',     src:'' }
  ];

  /* ================= DOM ================= */
  const $ = (id) => document.getElementById(id);
  const bgImg = $('bgImg'), grid = $('grid'), weekdays = $('weekdays');
  const monthEn = $('monthEn'), monthCn = $('monthCn'), statNum = $('statNum');
  const picker = $('picker'), pickerDate = $('pickerDate');
  const fileCamera = $('fileCamera'), fileAlbum = $('fileAlbum'), fileBg = $('fileBg');
  const viewer = $('viewer'), viewerImg = $('viewerImg'), viewerDate = $('viewerDate');
  const bgPanel = $('bgPanel'), bgGrid = $('bgGrid');
  const film = $('film'), filmCanvas = $('filmCanvas'), filmBar = $('filmBar');
  const filmHint = $('filmHint'), filmNote = $('filmNote'), filmGo = $('filmGo');
  const filmVideo = $('filmVideo'), filmPreview = $('filmPreview');
  const statTotal = $('statTotal'), monthBlock = document.querySelector('.month-block');
  const toastEl = $('toast');

  /* ================= 状态 ================= */
  const today = new Date();
  const state = {
    y: today.getFullYear(),
    m: today.getMonth(),
    photos: new Map(),      // 'YYYY-MM-DD' -> { thumbUrl, fullUrl, thumb, full }
    bg: 'corridor',
    customUrl: null
  };
  let pendingDate = null;
  let viewerList = [];
  let viewerIdx = 0;

  /* ================= 工具 ================= */
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('on'), 1900);
  }

  function loadImg(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = src;
    });
  }

  /* ================= IndexedDB ================= */
  let db = null;

  function openDB() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no-idb'));
      const req = indexedDB.open('yueji-db', 1);
      req.onupgradeneeded = (e) => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'date' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  const store = (name, mode) => db.transaction(name, mode).objectStore(name);
  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  const Store = {
    async range(from, to) {
      const r = IDBKeyRange.bound(from, to);
      return (await reqP(store('photos', 'readonly').getAll(r))) || [];
    },
    async put(rec) { return reqP(store('photos', 'readwrite').put(rec)); },
    async del(date) { return reqP(store('photos', 'readwrite').delete(date)); },
    async count() { return reqP(store('photos', 'readonly').count()); },
    async getMeta(k) { const r = await reqP(store('meta', 'readonly').get(k)); return r ? r.v : null; },
    async setMeta(k, v) { return reqP(store('meta', 'readwrite').put({ k, v })); }
  };

  /* ================= 图片处理 ================= */
  function resizeToBlob(img, maxEdge, quality) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
  }

  async function processImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImg(url);
      const full = await resizeToBlob(img, 1600, 0.86);
      const thumb = await resizeToBlob(img, 560, 0.82);
      return { full, thumb };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function addPhoto(file, dateStr) {
    if (!file || !file.type.startsWith('image/')) { toast('请选择图片文件'); return; }
    try {
      const { full, thumb } = await processImage(file);
      await Store.put({ date: dateStr, full, thumb, ts: Date.now() });

      const old = state.photos.get(dateStr);
      if (old) { URL.revokeObjectURL(old.thumbUrl); URL.revokeObjectURL(old.fullUrl); }
      state.photos.set(dateStr, {
        thumb, full,
        thumbUrl: URL.createObjectURL(thumb),
        fullUrl: URL.createObjectURL(full)
      });
      render();
      const cell = grid.querySelector(`.cell[data-date="${dateStr}"]`);
      if (cell) { cell.classList.add('just'); setTimeout(() => cell.classList.remove('just'), 1300); }
      updateTotal();
      toast('已记录 ' + dateStr.slice(5).replace('-', ' / '));
    } catch (err) {
      console.error(err);
      toast('照片处理失败，换一张试试');
    }
  }

  /* ================= 渲染 ================= */
  function renderWeekdays() {
    weekdays.innerHTML = WEEK_CN.map((w) => `<span>${w}</span>`).join('');
  }

  function render() {
    const firstDow = new Date(state.y, state.m, 1).getDay();
    const days = new Date(state.y, state.m + 1, 0).getDate();
    const rows = Math.ceil((firstDow + days) / 7);
    const total = rows * 7;

    monthEn.textContent = MONTHS_EN[state.m];
    monthCn.textContent = `${state.y} · ${MONTHS_CN[state.m]}月`;
    statNum.textContent = state.photos.size;
    const isNow = state.y === today.getFullYear() && state.m === today.getMonth();
    monthBlock.classList.toggle('mid', !isNow);
    monthBlock.title = isNow ? '' : '点击回到本月';

    const frag = document.createDocumentFragment();
    for (let i = 0; i < total; i++) {
      const d = i - firstDow + 1;
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (d < 1 || d > days) {
        cell.classList.add('blank');
        frag.appendChild(cell);
        continue;
      }
      const dateStr = ymd(state.y, state.m, d);
      cell.dataset.date = dateStr;

      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = d;
      cell.appendChild(num);

      if (state.y === today.getFullYear() && state.m === today.getMonth() && d === today.getDate()) {
        cell.classList.add('today');
      }

      const rec = state.photos.get(dateStr);
      if (rec) {
        cell.classList.add('filled');
        const img = new Image();
        img.className = 'thumb';
        img.draggable = false;
        img.loading = 'lazy';
        img.alt = dateStr;
        img.src = rec.thumbUrl;
        cell.appendChild(img);
        cell.addEventListener('click', () => openViewer(dateStr));
      } else {
        cell.addEventListener('click', () => openPicker(dateStr));
      }
      frag.appendChild(cell);
    }
    grid.innerHTML = '';
    grid.appendChild(frag);

    // 重新触发入场动画
    grid.style.animation = 'none';
    void grid.offsetWidth;
    grid.style.animation = '';
  }

  let loadToken = 0;

  async function updateTotal() {
    if (!db) return;
    try {
      const n = await Store.count();
      statTotal.textContent = n > state.photos.size ? `· 累计 ${n} 天` : '';
    } catch (e) {}
  }

  async function loadMonth() {
    const token = ++loadToken;
    state.photos.forEach((r) => {
      URL.revokeObjectURL(r.thumbUrl);
      URL.revokeObjectURL(r.fullUrl);
    });
    state.photos.clear();

    if (db) {
      const prefix = `${state.y}-${pad(state.m + 1)}-`;
      let all = [];
      try {
        all = await Store.range(prefix + '00', prefix + '99');
      } catch (e) {
        all = [];
      }
      if (token !== loadToken) return;   // 已切换到别的月份
      all.forEach((r) => {
        state.photos.set(r.date, {
          thumb: r.thumb, full: r.full,
          thumbUrl: URL.createObjectURL(r.thumb),
          fullUrl: URL.createObjectURL(r.full)
        });
      });
    }
    render();
    updateTotal();
  }

  function goMonth(delta) {
    let m = state.m + delta, y = state.y;
    if (m < 0) { m = 11; y--; }
    if (m > 11) { m = 0; y++; }
    state.y = y; state.m = m;
    loadMonth();
  }

  /* ================= 选择照片 ================= */
  function openPicker(dateStr) {
    pendingDate = dateStr;
    pickerDate.textContent = dateStr.replace(/-/g, ' / ');
    picker.hidden = false;
  }

  $('pickCamera').addEventListener('click', () => {
    picker.hidden = true;
    fileCamera.value = '';
    fileCamera.click();
  });
  $('pickAlbum').addEventListener('click', () => {
    picker.hidden = true;
    fileAlbum.value = '';
    fileAlbum.click();
  });
  picker.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => { picker.hidden = true; });
  });
  fileCamera.addEventListener('change', () => {
    const f = fileCamera.files && fileCamera.files[0];
    if (f && pendingDate) addPhoto(f, pendingDate);
  });
  fileAlbum.addEventListener('change', () => {
    const f = fileAlbum.files && fileAlbum.files[0];
    if (f && pendingDate) addPhoto(f, pendingDate);
  });

  /* ================= 查看原图 ================= */
  function openViewer(dateStr) {
    viewerList = [...state.photos.keys()].sort();
    viewerIdx = viewerList.indexOf(dateStr);
    if (viewerIdx < 0) return;
    showViewer();
    viewer.hidden = false;
  }

  function showViewer() {
    const d = viewerList[viewerIdx];
    const rec = state.photos.get(d);
    if (!rec) return;
    viewerImg.src = rec.fullUrl;
    viewerDate.textContent = d.replace(/-/g, ' / ');
    $('viewerPrev').style.visibility = viewerIdx > 0 ? 'visible' : 'hidden';
    $('viewerNext').style.visibility = viewerIdx < viewerList.length - 1 ? 'visible' : 'hidden';
  }

  $('viewerClose').addEventListener('click', () => { viewer.hidden = true; });
  $('viewerPrev').addEventListener('click', () => { if (viewerIdx > 0) { viewerIdx--; showViewer(); } });
  $('viewerNext').addEventListener('click', () => { if (viewerIdx < viewerList.length - 1) { viewerIdx++; showViewer(); } });

  $('viewerReplace').addEventListener('click', () => {
    const d = viewerList[viewerIdx];
    if (!d) return;
    viewer.hidden = true;
    openPicker(d);
  });

  $('viewerDel').addEventListener('click', async () => {
    const d = viewerList[viewerIdx];
    if (!d) return;
    if (!confirm('删除 ' + d + ' 的照片？')) return;
    await Store.del(d);
    const rec = state.photos.get(d);
    if (rec) { URL.revokeObjectURL(rec.thumbUrl); URL.revokeObjectURL(rec.fullUrl); state.photos.delete(d); }
    viewerList = [...state.photos.keys()].sort();
    render();
    if (!viewerList.length) { viewer.hidden = true; toast('已删除'); return; }
    viewerIdx = Math.min(viewerIdx, viewerList.length - 1);
    showViewer();
    updateTotal();
    toast('已删除');
  });

  /* ================= 背景 ================= */
  function applyBg(animate) {
    const set = (src) => {
      if (!src) { bgImg.hidden = true; bgImg.removeAttribute('src'); return; }
      if (animate) {
        bgImg.classList.add('fade');
        setTimeout(() => { bgImg.src = src; bgImg.hidden = false; bgImg.classList.remove('fade'); }, 180);
      } else {
        bgImg.src = src; bgImg.hidden = false;
      }
    };
    if (state.bg === 'custom' && state.customUrl) set(state.customUrl);
    else if (state.bg === 'solid') set('');
    else {
      const b = BACKGROUNDS.find((x) => x.id === state.bg) || BACKGROUNDS[0];
      set(b.src);
    }
  }

  function renderBgPanel() {
    bgGrid.innerHTML = '';
    BACKGROUNDS.forEach((b) => {
      const btn = document.createElement('button');
      btn.className = 'bg-item' + (state.bg === b.id ? ' on' : '') + (b.id === 'solid' ? ' solid' : '');
      btn.type = 'button';
      if (b.src) {
        const im = document.createElement('img');
        im.src = b.src; im.alt = b.name;
        btn.appendChild(im);
      }
      const lb = document.createElement('span');
      lb.textContent = b.name;
      btn.appendChild(lb);
      btn.addEventListener('click', () => {
        state.bg = b.id;
        localStorage.setItem('yueji-bg', b.id);
        applyBg(true);
        renderBgPanel();
      });
      bgGrid.appendChild(btn);
    });

    if (state.customUrl) {
      const btn = document.createElement('button');
      btn.className = 'bg-item' + (state.bg === 'custom' ? ' on' : '');
      btn.type = 'button';
      const im = document.createElement('img'); im.src = state.customUrl; im.alt = '我的照片';
      const lb = document.createElement('span'); lb.textContent = '我的照片';
      btn.append(im, lb);
      btn.addEventListener('click', () => {
        state.bg = 'custom';
        localStorage.setItem('yueji-bg', 'custom');
        applyBg(true);
        renderBgPanel();
      });
      bgGrid.appendChild(btn);
    } else {
      const btn = document.createElement('button');
      btn.className = 'bg-item';
      btn.type = 'button';
      btn.style.cssText = 'display:grid;place-items:center;background:rgba(255,255,255,.04);border-style:dashed';
      const lb = document.createElement('span');
      lb.textContent = '＋ 自定义';
      lb.style.cssText = 'position:static;background:none;padding:0;font-size:10px;letter-spacing:.16em;color:rgba(255,255,255,.6)';
      btn.appendChild(lb);
      btn.addEventListener('click', () => { fileBg.value = ''; fileBg.click(); });
      bgGrid.appendChild(btn);
    }
  }

  $('bgBtn').addEventListener('click', () => { renderBgPanel(); bgPanel.hidden = false; });
  bgPanel.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => { bgPanel.hidden = true; });
  });

  fileBg.addEventListener('change', async () => {
    const f = fileBg.files && fileBg.files[0];
    if (!f) return;
    try {
      const url = URL.createObjectURL(f);
      const img = await loadImg(url);
      const blob = await resizeToBlob(img, 1400, 0.84);
      URL.revokeObjectURL(url);
      if (state.customUrl) URL.revokeObjectURL(state.customUrl);
      await Store.setMeta('bgCustom', blob);
      state.customUrl = URL.createObjectURL(blob);
      state.bg = 'custom';
      localStorage.setItem('yueji-bg', 'custom');
      applyBg(true);
      renderBgPanel();
      toast('背景已更换');
    } catch (e) {
      console.error(e);
      toast('背景设置失败');
    }
  });

  /* ================= 短片 ================= */
  const FILM = { W: 1080, H: 1440, INTRO: 2300, PER: 1650, XF: 600, OUTRO: 2100 };

  function pickMime() {
    const cands = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    if (typeof MediaRecorder === 'undefined') return null;
    for (const c of cands) {
      try { if (MediaRecorder.isTypeSupported(c)) return c; } catch (e) {}
    }
    return null;
  }

  function spacedText(ctx, text, x, y, spacing, align) {
    const chars = [...text];
    let total = 0;
    for (const c of chars) total += ctx.measureText(c).width + spacing;
    total -= spacing;
    let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
    const prevAlign = ctx.textAlign;
    ctx.textAlign = 'left';
    for (const c of chars) {
      ctx.fillText(c, cx, y);
      cx += ctx.measureText(c).width + spacing;
    }
    ctx.textAlign = prevAlign;
  }

  function drawCover(ctx, img, x, y, w, h, zoom, ox, oy) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const s = Math.max(w / iw, h / ih) * (zoom || 1);
    const dw = iw * s, dh = ih * s;
    ctx.drawImage(img, x + (w - dw) / 2 + (ox || 0), y + (h - dh) / 2 + (oy || 0), dw, dh);
  }

  function vignette(ctx, W, H, strength) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(0,0,0,${0.42 * strength})`);
    g.addColorStop(0.34, `rgba(0,0,0,${0.10 * strength})`);
    g.addColorStop(0.62, `rgba(0,0,0,${0.16 * strength})`);
    g.addColorStop(1, `rgba(0,0,0,${0.78 * strength})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const r = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.78);
    r.addColorStop(0, 'rgba(0,0,0,0)');
    r.addColorStop(1, `rgba(0,0,0,${0.4 * strength})`);
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, W, H);
  }

  async function collectFilmData() {
    const days = [...state.photos.keys()].sort();
    if (!days.length) return null;
    const items = [];
    for (const d of days) {
      const rec = state.photos.get(d);
      try {
        const img = await loadImg(rec.fullUrl);
        items.push({ date: d, day: Number(d.slice(8)), img });
      } catch (e) {}
    }
    let bgImage = null;
    if (state.bg === 'custom' && state.customUrl) {
      try { bgImage = await loadImg(state.customUrl); } catch (e) {}
    } else if (state.bg !== 'solid') {
      const b = BACKGROUNDS.find((x) => x.id === state.bg);
      if (b && b.src) { try { bgImage = await loadImg(b.src); } catch (e) {} }
    }
    return { items, bgImage };
  }

  function drawIntro(ctx, data, p, W, H) {
    const { items, bgImage } = data;
    ctx.fillStyle = '#0b0906';
    ctx.fillRect(0, 0, W, H);
    if (bgImage) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      drawCover(ctx, bgImage, 0, 0, W, H, 1.04 + p * 0.03);
      ctx.restore();
    }
    vignette(ctx, W, H, 1.05);

    const fade = Math.min(1, p / 0.28) * (p > 0.86 ? Math.max(0, (1 - p) / 0.14) : 1);
    ctx.save();
    ctx.globalAlpha = fade;

    // 细线框
    ctx.strokeStyle = 'rgba(255,255,255,.26)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(56, 56, W - 112, H - 112);

    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';

    // 月份英文
    ctx.font = '200 104px "Noto Serif SC", serif';
    spacedText(ctx, MONTHS_EN[state.m], W / 2, H / 2 - 12, 9, 'center');

    // 中英副标
    ctx.font = '300 30px "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(255,255,255,.74)';
    spacedText(ctx, `${state.y} · ${MONTHS_CN[state.m]}月`, W / 2, H / 2 + 62, 7, 'center');

    // 分隔线
    ctx.strokeStyle = 'rgba(255,255,255,.3)';
    ctx.beginPath();
    ctx.moveTo(W / 2 - 60, H / 2 + 104);
    ctx.lineTo(W / 2 + 60, H / 2 + 104);
    ctx.stroke();

    ctx.font = '300 27px "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(255,255,255,.88)';
    spacedText(ctx, `${items.length} 天`, W / 2, H / 2 + 158, 5, 'center');

    ctx.restore();
  }

  function drawPhoto(ctx, data, idx, localP, W, H) {
    const { items } = data;
    const cur = items[idx];
    const nxt = items[idx + 1];

    ctx.fillStyle = '#0b0906';
    ctx.fillRect(0, 0, W, H);

    // 当前
    const zoom = 1.05 + localP * 0.075;
    const ox = Math.sin(localP * Math.PI) * 8;
    drawCover(ctx, cur.img, 0, 0, W, H, zoom, ox, 0);

    // 交叉淡入下一张
    const xf = FILM.XF / FILM.PER;
    if (nxt && localP > 1 - xf) {
      const a = (localP - (1 - xf)) / xf;
      ctx.save();
      ctx.globalAlpha = Math.min(1, a);
      drawCover(ctx, nxt.img, 0, 0, W, H, 1.05, 0, 0);
      ctx.restore();
    }
    // 上一张残留淡出（用当前覆盖更简单，此处直接为当前不透明）
    ctx.save();
    ctx.globalAlpha = Math.min(1, localP < 0.045 ? localP / 0.045 : 1);
    ctx.restore();

    vignette(ctx, W, H, 0.92);

    // 文本
    const enter = Math.min(1, localP / 0.16);
    ctx.globalAlpha = enter;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = 'rgba(255,255,255,.74)';
    ctx.font = '300 25px "Noto Serif SC", serif';
    spacedText(ctx, MONTHS_EN[state.m].toUpperCase(), 88, H - 208, 8, 'left');

    ctx.fillStyle = '#fff';
    ctx.font = '200 176px "Noto Serif SC", serif';
    ctx.fillText(String(cur.day).padStart(2, '0'), 82, H - 62);

    ctx.globalAlpha = enter * 0.82;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,.74)';
    ctx.font = '300 25px "Noto Serif SC", serif';
    ctx.fillText(`${String(idx + 1).padStart(2, '0')} / ${String(items.length).padStart(2, '0')}`, W - 88, H - 62);
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }

  function drawOutro(ctx, data, p, W, H) {
    const { items, bgImage } = data;
    ctx.fillStyle = '#0b0906';
    ctx.fillRect(0, 0, W, H);
    if (bgImage) {
      ctx.save();
      ctx.globalAlpha = 0.8;
      drawCover(ctx, bgImage, 0, 0, W, H, 1.07);
      ctx.restore();
    }
    vignette(ctx, W, H, 1.1);

    const fade = Math.min(1, p / 0.3);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';

    ctx.font = '200 168px "Noto Serif SC", serif';
    ctx.fillText(String(items.length), W / 2, H / 2 - 10);

    ctx.font = '300 28px "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(255,255,255,.76)';
    spacedText(ctx, '天 · 记录', W / 2, H / 2 + 56, 8, 'center');

    ctx.strokeStyle = 'rgba(255,255,255,.3)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 50, H / 2 + 98);
    ctx.lineTo(W / 2 + 50, H / 2 + 98);
    ctx.stroke();

    ctx.font = '300 26px "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(255,255,255,.66)';
    spacedText(ctx, `${state.y} · ${MONTHS_CN[state.m]}月`, W / 2, H / 2 + 148, 7, 'center');
    ctx.restore();
  }

  function drawFrame(ctx, data, t) {
    const W = FILM.W, H = FILM.H;
    const n = data.items.length;
    const totalPhotos = n * FILM.PER;

    if (t < FILM.INTRO) {
      drawIntro(ctx, data, t / FILM.INTRO, W, H);
      return;
    }
    if (t < FILM.INTRO + totalPhotos) {
      const lt = t - FILM.INTRO;
      const idx = Math.min(n - 1, Math.floor(lt / FILM.PER));
      const localP = (lt - idx * FILM.PER) / FILM.PER;
      drawPhoto(ctx, data, idx, localP, W, H);
      return;
    }
    drawOutro(ctx, data, Math.min(1, (t - FILM.INTRO - totalPhotos) / FILM.OUTRO), W, H);
  }

  function playTimeline(data, onProgress) {
    const total = FILM.INTRO + data.items.length * FILM.PER + FILM.OUTRO;
    const ctx = filmCanvas.getContext('2d');
    return new Promise((resolve) => {
      const t0 = performance.now();
      function frame(now) {
        if (filmAbort) { resolve(false); return; }
        const t = now - t0;
        if (t >= total) {
          drawFrame(ctx, data, total);
          onProgress(1);
          resolve(true);
          return;
        }
        drawFrame(ctx, data, t);
        onProgress(t / total);
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  }

  let filmAbort = false;
  let filmBusy = false;

  function resetFilmView() {
    try { filmVideo.pause(); } catch (e) {}
    if (filmVideo.src) {
      URL.revokeObjectURL(filmVideo.src);
      filmVideo.removeAttribute('src');
      try { filmVideo.load(); } catch (e) {}
    }
    filmVideo.hidden = true;
    filmCanvas.hidden = false;
  }

  function fmtDur(ms) {
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
  }

  async function openFilm() {
    const days = [...state.photos.keys()];
    if (!days.length) { toast('本月还没有照片'); return; }
    film.hidden = false;
    filmAbort = false;
    filmBusy = false;
    filmGo.disabled = false;
    filmGo.textContent = '生成视频';
    filmBar.style.width = '0%';
    filmHint.textContent = '本月照片将连续播放，可导出为视频';
    const total = FILM.INTRO + days.length * FILM.PER + FILM.OUTRO;
    filmNote.textContent = `${days.length} 张照片 · ${fmtDur(total)} · 竖版 3:4 · 无音轨`;
    resetFilmView();

    // 预热字体，保证画布文字为思源宋体
    try {
      await document.fonts.load('200 104px "Noto Serif SC"');
      await document.fonts.load('300 28px "Noto Serif SC"');
    } catch (e) {}

    const data = await collectFilmData();
    if (!data || !data.items.length) { toast('照片读取失败'); film.hidden = true; return; }
    film._data = data;
    drawFrame(filmCanvas.getContext('2d'), data, FILM.INTRO + FILM.PER * 0.6);
  }

  async function generateFilm(isRecord) {
    if (filmBusy) return;
    const data = film._data;
    if (!data) return;

    if (!isRecord) {
      resetFilmView();
      filmBusy = true;
      filmAbort = false;
      filmGo.disabled = true;
      filmGo.textContent = '预览中…';
      filmHint.textContent = '正在预览';
      const ok = await playTimeline(data);
      filmBar.style.width = '0%';
      filmGo.disabled = false;
      filmGo.textContent = '生成视频';
      filmHint.textContent = '本月照片将连续播放，可导出为视频';
      filmBusy = false;
      return;
    }

    const mime = pickMime();
    if (!mime) {
      filmHint.textContent = '当前浏览器不支持视频录制';
      toast('此浏览器不支持导出，可换 Chrome 或 Safari 试试');
      return;
    }

    resetFilmView();           // canvas 必须在可见状态才能稳定捕获帧
    filmBusy = true;
    filmAbort = false;
    filmGo.disabled = true;
    filmGo.textContent = '录制中…';
    filmHint.textContent = '正在录制，请保持页面在前台';
    filmNote.textContent = '';

    const stream = filmCanvas.captureStream(30);
    const chunks = [];
    let rec;
    try {
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5000000 });
    } catch (e) {
      rec = new MediaRecorder(stream);
    }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    rec.start(250);

    await playTimeline(data, (p) => { filmBar.style.width = (p * 100).toFixed(1) + '%'; });
    await sleep(280);
    rec.stop();
    await stopped;
    try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}

    filmBusy = false;
    filmGo.disabled = false;
    filmGo.textContent = '重新生成';
    filmHint.textContent = '本月照片将连续播放，可导出为视频';

    if (filmAbort) { filmNote.textContent = '已取消'; return; }

    const type = (rec.mimeType || mime).includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(chunks, { type: rec.mimeType || mime });
    if (!blob.size) { filmNote.textContent = '录制失败，请重试'; return; }

    const name = `月迹-${state.y}-${pad(state.m + 1)}.${type}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);

    const mb = (blob.size / 1048576).toFixed(1);
    filmNote.textContent = `已保存 ${name} · ${mb} MB`;
    filmBar.style.width = '100%';

    resetFilmView();
    filmVideo.src = URL.createObjectURL(blob);
    filmVideo.hidden = false;
    filmCanvas.hidden = true;
    filmVideo.play().catch(() => {});
    filmHint.textContent = '已生成，可直接回放或重新生成';

    toast('视频已保存到下载文件夹');
  }

  $('filmBtn').addEventListener('click', openFilm);
  filmGo.addEventListener('click', () => generateFilm(true));
  filmPreview.addEventListener('click', () => generateFilm(false));
  $('filmClose').addEventListener('click', () => {
    filmAbort = true;
    film.hidden = true;
  });

  /* ================= 全局交互 ================= */
  $('prevBtn').addEventListener('click', () => goMonth(-1));
  $('nextBtn').addEventListener('click', () => goMonth(1));

  document.addEventListener('keydown', (e) => {
    if (!viewer.hidden) {
      if (e.key === 'Escape') viewer.hidden = true;
      if (e.key === 'ArrowLeft' && viewerIdx > 0) { viewerIdx--; showViewer(); }
      if (e.key === 'ArrowRight' && viewerIdx < viewerList.length - 1) { viewerIdx++; showViewer(); }
      return;
    }
    if (!film.hidden) { if (e.key === 'Escape') { filmAbort = true; film.hidden = true; } return; }
    if (!picker.hidden || !bgPanel.hidden) { if (e.key === 'Escape') { picker.hidden = true; bgPanel.hidden = true; } return; }
    if (e.key === 'ArrowLeft') goMonth(-1);
    if (e.key === 'ArrowRight') goMonth(1);
  });

  // 触摸滑动切月
  let tx0 = 0, ty0 = 0;
  document.addEventListener('touchstart', (e) => {
    tx0 = e.touches[0].clientX; ty0 = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!viewer.hidden || !film.hidden || !picker.hidden || !bgPanel.hidden) return;
    const dx = e.changedTouches[0].clientX - tx0;
    const dy = e.changedTouches[0].clientY - ty0;
    if (Math.abs(dx) > 62 && Math.abs(dx) > Math.abs(dy) * 1.7) goMonth(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* ================= 演示数据（?demo=1，仅内存，不入库） ================= */
  async function injectDemo() {
    const daysInMonth = new Date(state.y, state.m + 1, 0).getDate();
    const picks = [1, 3, 4, 5, 7, 10, 11, 13, 15, 16, 18, 20, 22, 23, 25, 27, 28];
    const palettes = [
      ['#3a2a1d', '#c98a3c', '#f0d9a8'], ['#1d2a3a', '#3c86c9', '#a8d9f0'],
      ['#2a1d3a', '#8a3cc9', '#d9a8f0'], ['#1d3a2a', '#3cc98a', '#a8f0d9'],
      ['#3a1d1d', '#c93c3c', '#f0a8a8'], ['#2b2b2b', '#8f8f8f', '#e5e5e5']
    ];
    for (let i = 0; i < picks.length; i++) {
      const d = picks[i];
      if (d > daysInMonth) continue;
      const c = document.createElement('canvas');
      c.width = 900; c.height = 1125;
      const x = c.getContext('2d');
      const [a, b, e] = palettes[i % palettes.length];
      const g = x.createLinearGradient(0, 0, c.width, c.height);
      g.addColorStop(0, a); g.addColorStop(0.55, b); g.addColorStop(1, e);
      x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
      for (let k = 0; k < 5; k++) {
        const rg = x.createRadialGradient(Math.random() * c.width, Math.random() * c.height, 0, Math.random() * c.width, Math.random() * c.height, c.width * 0.55);
        rg.addColorStop(0, 'rgba(255,255,255,.3)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = rg; x.fillRect(0, 0, c.width, c.height);
      }
      x.strokeStyle = 'rgba(255,255,255,.32)'; x.lineWidth = 6;
      for (let k = 0; k < 4; k++) {
        x.beginPath();
        x.arc(c.width * (0.2 + Math.random() * 0.6), c.height * (0.2 + Math.random() * 0.6), c.width * (0.1 + Math.random() * 0.26), 0, Math.PI * 2);
        x.stroke();
      }
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      const small = await new Promise((r) => {
        const cc = document.createElement('canvas');
        cc.width = 400; cc.height = 500;
        cc.getContext('2d').drawImage(c, 0, 0, 400, 500);
        cc.toBlob(r, 'image/jpeg', 0.8);
      });
      const date = ymd(state.y, state.m, d);
      state.photos.set(date, {
        thumb: small, full: blob,
        thumbUrl: URL.createObjectURL(small),
        fullUrl: URL.createObjectURL(blob)
      });
    }
    render();
  }

  /* ================= 启动 ================= */
  async function boot() {
    renderWeekdays();

    const savedBg = localStorage.getItem('yueji-bg');
    if (savedBg) state.bg = savedBg;

    try {
      db = await openDB();
      const custom = await Store.getMeta('bgCustom');
      if (custom) state.customUrl = URL.createObjectURL(custom);
    } catch (e) {
      console.warn('IndexedDB 不可用', e);
      toast('此环境无法保存照片，请用 http(s) 方式打开');
    }

    applyBg(false);
    await loadMonth();

    if (new URLSearchParams(location.search).has('demo')) await injectDemo();
  }

  boot();
})();
