(async () => {
  'use strict';
  const STORAGE_KEY = 'pary:schedule:v1';
  const TIME_ZONE = 'Etc/GMT-12';
  const content = document.getElementById('content');
  const saved = document.getElementById('saved-at');
  const connection = document.getElementById('connection');
  const labels = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'];
  const text = value => typeof value === 'string' && value.length <= 300;
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const timestamp = value => finite(value) && Number.isFinite(new Date(value).getTime());
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
  const teacherNames = new Map();
  const teacherKey = value => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[\s.,]+/g, '');
  // Dynamic names are public, cached independently of accounts, and replace the entire seed.
  let directory = null;
  function validDirectory(value) {
    return Array.isArray(value) && value.length <= 1000 && value.every(teacher => teacher && text(teacher.fullName) && teacher.fullName && Array.isArray(teacher.aliases) && teacher.aliases.length <= 64 && teacher.aliases.every(text));
  }
  try {
    const cached = localStorage.getItem('pary:teachers:v1');
    if (cached && cached.length <= 500000) {
      const parsed = JSON.parse(cached);
      if (validDirectory(parsed.teachers)) directory = parsed.teachers;
    }
  } catch { /* Public storage is optional. */ }
  try {
    const response = await fetch('/api/teachers', { credentials: 'omit', cache: 'no-store' });
    if (response.ok) {
      const parsed = await response.json();
      if (validDirectory(parsed.teachers)) {
        directory = parsed.teachers;
        try { localStorage.setItem('pary:teachers:v1', JSON.stringify({ teachers: directory, updatedAt: parsed.updatedAt })); } catch { /* Optional storage. */ }
      }
    }
  } catch { /* The worker or local public catalog can still supply saved names. */ }
  if (directory === null) {
    try {
      const response = await fetch('/teachers.json', { credentials: 'omit' });
      if (response.ok) { const seed = await response.json(); if (validDirectory(seed)) directory = seed; }
    } catch { /* A missing directory must never prevent reading a saved schedule. */ }
  }
  for (const teacher of directory ?? []) {
    for (const alias of [teacher.fullName, ...teacher.aliases]) {
      const key = teacherKey(alias);
      teacherNames.set(key, teacherNames.has(key) && teacherNames.get(key) !== teacher.fullName ? null : teacher.fullName);
    }
  }
  const teacherName = value => teacherNames.get(teacherKey(value)) ?? value;
  function cleanSource(value) {
    if (!value || !['pdf', 'carryover'].includes(value.mode) || !validDate(value.sourceWeekStart) || !(value.fileName === null || text(value.fileName)) || ![null, 'upper', 'lower'].includes(value.weekType)) return undefined;
    return { mode: value.mode, sourceWeekStart: value.sourceWeekStart, fileName: value.fileName, weekType: value.weekType };
  }
  function cleanSnapshot(value) {
    if (!value || typeof value !== 'object' || !value.group || !text(value.group.id) || !text(value.group.name) || !validDate(value.weekStart) || value.published !== true || !finite(value.version) || !timestamp(value.savedAt) || !Array.isArray(value.lessons) || value.lessons.length > 100) return null;
    const zone = typeof value.timeZone === 'string' ? value.timeZone : 'Europe/Moscow';
    try { new Intl.DateTimeFormat('ru-RU', { timeZone: zone }); } catch { return null; }
    const lessons = [];
    for (const row of value.lessons) {
      if (!row || !text(row.id) || row.groupId !== value.group.id || !timestamp(row.startsAt) || !timestamp(row.endsAt) || row.startsAt >= row.endsAt || !text(row.subject) || !text(row.teacher) || !timestamp(row.updatedAt) || !['scheduled', 'cancelled'].includes(row.status) || !['onsite', 'remote'].includes(row.deliveryMode) || !(row.room === null || text(row.room)) || !(row.lessonType === null || text(row.lessonType))) return null;
      lessons.push({ id: row.id, startsAt: row.startsAt, endsAt: row.endsAt, subject: row.subject, teacher: teacherName(row.teacher), room: row.room, lessonType: row.lessonType, status: row.status, deliveryMode: row.deliveryMode });
    }
    if (zone !== TIME_ZONE) {
      const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
      const rebase = time => { const parts = Object.fromEntries(formatter.formatToParts(time).map(part => [part.type, part.value])); return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - 12 * 60 * 60_000 + ((time % 1000) + 1000) % 1000; };
      for (const lesson of lessons) { lesson.startsAt = rebase(lesson.startsAt); lesson.endsAt = rebase(lesson.endsAt); }
    }
    return { group: { id: value.group.id, name: value.group.name }, weekStart: value.weekStart, lessons, savedAt: value.savedAt, timeZone: TIME_ZONE, source: cleanSource(value.source), manual: value.manual === true };
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw || raw.length > 250000) return null;
      const parsed = JSON.parse(raw);
      if (parsed.schemaVersion !== 1 || !parsed.snapshots || typeof parsed.snapshots !== 'object') return null;
      const snapshots = Object.values(parsed.snapshots).slice(0, 8).map(cleanSnapshot).filter(Boolean);
      const initial = snapshots.find(row => `${row.group.id}:${row.weekStart}` === parsed.last) || snapshots.sort((a, b) => b.savedAt - a.savedAt)[0];
      return initial ? { initial, snapshots: snapshots.filter(row => row.group.id === initial.group.id) } : null;
    } catch { return null; }
  }
  const data = load();
  if (!data) { bindConnection(); return; }
  const timeZone = TIME_ZONE;
  const dateKey = timestamp => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(timestamp);
  const addDays = (date, days) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
  const dayIndex = date => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const today = dateKey(Date.now());
  const currentWeek = addDays(today, -dayIndex(today));
  let week = data.initial.weekStart;
  let selectedDay = week === currentWeek ? dayIndex(today) : 0;
  const motionEase = 'cubic-bezier(.32,.08,.24,1)';
  const navigationAnimations = new Map();
  let heightAnimation = null;
  let gesture = null;
  let ignoreClickUntil = 0;
  const formatDate = (date, options) => new Intl.DateTimeFormat('ru-RU', { ...options, timeZone }).format(new Date(`${date}T00:00:00Z`));
  const clock = timestamp => new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' }).format(timestamp);
  function element(tag, className, value) { const node = document.createElement(tag); if (className) node.className = className; if (value !== undefined) node.textContent = value; return node; }
  function button(label, ariaLabel, handler, className = '') { const node = element('button', className, label); node.type = 'button'; node.setAttribute('aria-label', ariaLabel); node.addEventListener('click', handler); return node; }
  function empty(title, message) { const node = element('div', 'empty'); node.append(element('h2', '', title), element('p', '', message)); return node; }
  function animateNavigation(node, frames, options, remove = false) {
    const animation = node.animate(frames, { easing: motionEase, fill: 'backwards', ...options });
    navigationAnimations.set(node, animation);
    void animation.finished.then(() => {
      if (navigationAnimations.get(node) !== animation) return;
      navigationAnimations.delete(node);
      node.style.willChange = '';
      if (remove) node.remove();
    }, () => {});
  }
  const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const selectedDate = () => addDays(week, selectedDay);
  const adjacentDate = (date, direction) => {
    const next = addDays(date, direction);
    return dayIndex(next) === 6 ? addDays(next, direction) : next;
  };
  const snapshotForDate = date => data.snapshots.find(row => row.weekStart === addDays(date, -dayIndex(date)));
  function stopAnimations() {
    for (const [node, animation] of navigationAnimations) {
      node.style.transform = getComputedStyle(node).transform;
      animation.cancel();
      node.style.willChange = '';
    }
    navigationAnimations.clear();
    if (heightAnimation) {
      const stage = content.querySelector('.offline-stage');
      if (stage) stage.style.height = `${stage.getBoundingClientRect().height}px`;
      heightAnimation.cancel();
      heightAnimation = null;
    }
  }
  function animateHeight(stage, previousHeight, targetHeight) {
    if (reducedMotion() || typeof stage.animate !== 'function' || Math.abs(previousHeight - targetHeight) <= 1) { stage.style.height = ''; return; }
    stage.style.height = `${targetHeight}px`;
    const animation = stage.animate([{ height: `${previousHeight}px` }, { height: `${targetHeight}px` }], { duration: 360, easing: motionEase });
    heightAnimation = animation;
    void animation.finished.then(() => {
      if (heightAnimation !== animation) return;
      stage.style.height = '';
      heightAnimation = null;
    }, () => {});
  }
  function releaseGesture() {
    const previous = gesture;
    gesture = null;
    if (previous) {
      previous.stage.classList.remove('is-dragging');
      if (previous.stage.hasPointerCapture?.(previous.pointerId)) previous.stage.releasePointerCapture(previous.pointerId);
    }
    return previous;
  }
  function renderNavigation(direction = 1) {
    // Reuse the neighbouring preview after a drag so releasing it never flashes
    // or restarts individual cards. Rapid taps continue from the visible pose.
    releaseGesture();
    const focusedLabel = content.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    const previousStage = content.querySelector('.offline-stage');
    const previousHeight = previousStage?.getBoundingClientRect().height || 0;
    const outgoing = previousStage ? [...previousStage.children].map(node => ({ node, transform: getComputedStyle(node).transform })) : [];
    stopAnimations();
    render();
    if (focusedLabel) [...content.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === focusedLabel)?.focus({ preventScroll: true });
    const stage = content.querySelector('.offline-stage');
    let dayContent = content.querySelector('.offline-day');
    if (!reducedMotion() && stage && dayContent && typeof dayContent.animate === 'function') {
      const width = stage.getBoundingClientRect().width;
      const preview = outgoing.find(({ node }) => node.dataset.date === selectedDate());
      if (preview) {
        dayContent.replaceWith(preview.node);
        dayContent = preview.node;
        dayContent.classList.remove('offline-day-ghost');
        dayContent.removeAttribute('aria-hidden');
        dayContent.inert = false;
      }
      const targetHeight = dayContent.offsetHeight;
      outgoing.filter(({ node }) => node !== dayContent).forEach(({ node, transform }) => {
        node.classList.add('offline-day-ghost');
        node.setAttribute('aria-hidden', 'true');
        node.inert = true;
        node.style.willChange = 'transform';
        const side = node.dataset.date > selectedDate() ? 1 : -1;
        node.style.transform = `translateX(${side * width}px)`;
        stage.insertBefore(node, dayContent);
        animateNavigation(node, [{ transform }, { transform: node.style.transform }], { duration: 360 }, true);
      });
      if (previousHeight > 0) animateHeight(stage, previousHeight, targetHeight);
      dayContent.style.willChange = 'transform';
      dayContent.style.transform = 'translateX(0px)';
      animateNavigation(dayContent, [{ transform: preview?.transform || `translateX(${direction * width}px)` }, { transform: 'translateX(0px)' }], { duration: 360 });
    }
  }
  function navigateDate(date, direction) {
    week = addDays(date, -dayIndex(date));
    selectedDay = dayIndex(date);
    renderNavigation(direction);
  }
  function transformX(node) {
    const transform = getComputedStyle(node).transform;
    if (transform === 'none') return 0;
    const values = transform.match(/^matrix(3d)?\((.+)\)$/);
    if (!values) return 0;
    return Number(values[2].split(',')[values[1] ? 12 : 4]) || 0;
  }
  function prepareDrag(current) {
    current.baseX = transformX(current.pane);
    const height = current.stage.getBoundingClientRect().height;
    stopAnimations();
    current.stage.style.height = `${height}px`;
    current.stage.classList.add('is-dragging');
    const selection = window.getSelection?.();
    if (selection?.anchorNode && current.stage.contains(selection.anchorNode)) selection.removeAllRanges();
    current.pane.style.willChange = 'transform';
    current.neighbours = [-1, 1].map(direction => {
      const date = adjacentDate(current.date, direction);
      const existing = [...current.stage.children].find(node => node !== current.pane && node.dataset.date === date);
      const pane = existing || buildDayContent(date, snapshotForDate(date));
      pane.classList.add('offline-day-ghost');
      pane.setAttribute('aria-hidden', 'true');
      pane.inert = true;
      pane.style.willChange = 'transform';
      if (!existing) current.stage.append(pane);
      return { direction, pane };
    });
    [...current.stage.children].filter(node => node !== current.pane && !current.neighbours.some(row => row.pane === node)).forEach(node => node.remove());
    current.stage.setPointerCapture?.(current.pointerId);
  }
  function applyDrag(current, offset) {
    current.offset = Math.max(-current.width * 1.08, Math.min(current.width * 1.08, offset));
    current.pane.style.transform = `translateX(${current.offset}px)`;
    current.neighbours.forEach(({ direction, pane }) => { pane.style.transform = `translateX(${current.offset + direction * current.width}px)`; });
  }
  function snapBack() {
    const current = releaseGesture();
    if (!current?.locked) return;
    stopAnimations();
    const height = current.stage.getBoundingClientRect().height;
    const settle = (pane, end, remove = false) => {
      const start = getComputedStyle(pane).transform;
      pane.style.transform = `translateX(${end}px)`;
      if (reducedMotion() || typeof pane.animate !== 'function') { if (remove) pane.remove(); pane.style.willChange = ''; return; }
      animateNavigation(pane, [{ transform: start }, { transform: pane.style.transform }], { duration: 360 }, remove);
    };
    settle(current.pane, 0);
    current.neighbours.forEach(({ direction, pane }) => settle(pane, direction * current.width, true));
    animateHeight(current.stage, height, current.pane.offsetHeight);
  }
  function bindDaySwipe(stage) {
    stage.addEventListener('pointerdown', event => {
      if (gesture && event.pointerId !== gesture.pointerId) { snapBack(); return; }
      if (navigationAnimations.size) return;
      if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0) || event.target.closest('button, a, input, textarea, select, [role="button"], [contenteditable="true"]')) return;
      const pane = stage.querySelector('.offline-day:not(.offline-day-ghost)');
      if (!pane) return;
      gesture = { pointerId: event.pointerId, stage, pane, date: pane.dataset.date, startX: event.clientX, startY: event.clientY, width: stage.getBoundingClientRect().width, locked: false, baseX: 0, offset: 0, samples: [{ x: event.clientX, time: event.timeStamp }], neighbours: [] };
    });
    stage.addEventListener('lostpointercapture', event => { if (gesture?.pointerId === event.pointerId) snapBack(); });
    stage.addEventListener('click', event => { if (performance.now() < ignoreClickUntil) { event.preventDefault(); event.stopPropagation(); } }, true);
  }
  function moveDaySwipe(event) {
    const current = gesture;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!current.locked) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.3) { releaseGesture(); return; }
      if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.3 || current.width <= 0) return;
      current.locked = true;
      prepareDrag(current);
    }
    if (event.cancelable) event.preventDefault();
    current.samples = [...current.samples.filter(sample => event.timeStamp - sample.time <= 90), { x: event.clientX, time: event.timeStamp }];
    applyDrag(current, current.baseX + dx);
  }
  function finishDaySwipe(event) {
    const current = gesture;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.locked) { releaseGesture(); return; }
    ignoreClickUntil = performance.now() + 400;
    applyDrag(current, current.baseX + event.clientX - current.startX);
    const recent = [...current.samples.filter(sample => event.timeStamp - sample.time <= 120), { x: event.clientX, time: event.timeStamp }];
    const first = recent[0];
    const last = recent[recent.length - 1];
    const velocity = first && last && last.time > first.time ? (last.x - first.x) / (last.time - first.time) : 0;
    const threshold = Math.max(48, Math.min(96, current.width * .18));
    const fast = Math.abs(current.offset) >= 30 && Math.abs(velocity) >= .35 && Math.sign(velocity) === Math.sign(current.offset);
    if (Math.abs(current.offset) >= threshold || fast) {
      const direction = current.offset < 0 ? 1 : -1;
      navigateDate(adjacentDate(current.date, direction), direction);
    } else snapBack();
  }
  function shift(delta) { week = addDays(week, delta * 7); if (selectedDay === 6) selectedDay = 0; renderNavigation(delta); }
  function render() {
    content.replaceChildren();
    const snapshot = data.snapshots.find(row => row.weekStart === week);
    saved.textContent = snapshot ? `Обновлено ${new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(snapshot.savedAt)} · данные могут измениться` : 'Для этой недели нет локальных данных.';
    content.append(element('h2', 'group', data.initial.group.name));
    const controls = element('div', 'week');
    controls.append(button('←', 'Предыдущая неделя', () => shift(-1)), element('span', 'range', `${formatDate(week, { day: 'numeric', month: 'short' })} — ${formatDate(addDays(week, 5), { day: 'numeric', month: 'short' })}`), button('→', 'Следующая неделя', () => shift(1)));
    content.append(controls, button('Сегодня', 'Вернуться к сегодняшней дате', () => {
      const selected = addDays(week, selectedDay);
      if (selected === today) return;
      week = currentWeek;
      selectedDay = dayIndex(today);
      renderNavigation(today > selected ? 1 : -1);
    }, 'today-button'));
    const days = element('div', 'days');
    labels.forEach((label, index) => {
      const date = addDays(week, index);
      const day = button('', formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' }), () => { if (selectedDay === index) return; const direction = index > selectedDay ? 1 : -1; selectedDay = index; renderNavigation(direction); }, `day${selectedDay === index ? ' selected' : ''}${date === today ? ' today' : ''}`);
      day.setAttribute('aria-pressed', String(selectedDay === index));
      if (date === today) day.setAttribute('aria-current', 'date');
      day.append(element('span', '', label), document.createTextNode(String(Number(date.slice(-2)))));
      days.append(day);
    });
    content.append(days);
    if (snapshot?.source) {
      const info = snapshot.source;
      const variant = info.weekType === 'upper' ? 'Верхняя неделя' : info.weekType === 'lower' ? 'Нижняя неделя' : '';
      content.append(element('p', 'date', `${variant}${info.mode === 'carryover' ? ` · По последнему расписанию · источник с ${formatDate(info.sourceWeekStart, { day: 'numeric', month: 'long' })}` : ''}${snapshot.manual ? ' · С ручными изменениями' : ''}`));
    }
    const stage = element('div', 'offline-stage');
    const date = selectedDate();
    const dayContent = buildDayContent(date, snapshot);
    stage.append(dayContent);
    content.append(stage);
    bindDaySwipe(stage);
  }
  function buildDayContent(date, snapshot) {
    const dayContent = element('div', 'offline-day');
    dayContent.dataset.date = date;
    dayContent.append(element('h2', 'day-title', formatDate(date, { weekday: 'long' })), element('p', 'date', formatDate(date, { day: 'numeric', month: 'long', year: 'numeric' })));
    if (dayIndex(date) === 6) {
      const sunday = empty('Сегодня воскресенье — занятий нет', 'Учебная неделя начинается в понедельник.');
      sunday.append(button('К следующей неделе', 'Открыть следующую учебную неделю', () => shift(1), 'next'));
      dayContent.append(sunday);
      return dayContent;
    }
    if (!snapshot) { dayContent.append(empty('Нет локальных данных на эту неделю', 'Подключитесь к сети и откройте эту неделю, чтобы сохранить её для просмотра офлайн.')); return dayContent; }
    const lessons = snapshot.lessons.filter(row => dateKey(row.startsAt) === date).sort((a, b) => a.startsAt - b.startsAt);
    if (!lessons.length) { dayContent.append(empty('На этот день пар нет', 'Эта неделя опубликована и сохранена на устройстве.')); return dayContent; }
    lessons.forEach(lesson => {
      const type = (lesson.lessonType || '').toLowerCase();
      const tone = type.includes('практи') ? 'practice' : type.includes('лаб') ? 'lab' : 'lecture';
      const card = element('article', `lesson lesson-${tone}${lesson.status === 'cancelled' ? ' cancelled' : ''}`);
      const time = element('div', 'time'); time.append(element('strong', '', clock(lesson.startsAt)), element('small', '', clock(lesson.endsAt)));
      const details = element('div', 'lesson-details');
      if (lesson.status === 'cancelled' || lesson.deliveryMode === 'remote') { const badges = element('div', 'badges'); badges.append(element('span', `badge${lesson.status === 'cancelled' ? ' cancel' : ''}`, lesson.status === 'cancelled' ? 'ОТМЕНЕНО' : 'ДИСТАНТ')); details.append(badges); }
      details.append(element('h3', '', lesson.subject), element('p', 'teacher', lesson.teacher));
      const descriptor = [lesson.room ? `Ауд. ${lesson.room}` : '', lesson.lessonType].filter(Boolean).join(' · ');
      if (descriptor) details.append(element('p', 'detail', descriptor));
      card.append(time, details); dayContent.append(card);
    });
    return dayContent;
  }
  window.addEventListener('pointerdown', event => { if (gesture && event.pointerId !== gesture.pointerId && event.pointerType === 'touch') snapBack(); }, true);
  window.addEventListener('pointermove', moveDaySwipe, { passive: false });
  window.addEventListener('pointerup', finishDaySwipe);
  window.addEventListener('pointercancel', event => { if (gesture?.pointerId === event.pointerId) snapBack(); });
  window.addEventListener('blur', snapBack);
  window.addEventListener('resize', snapBack);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') snapBack(); });
  render();
  bindConnection();
  function bindConnection() {
    const check = async () => {
      connection.textContent = 'Проверяем подключение…';
      try { const response = await fetch('/', { cache: 'no-store', credentials: 'same-origin' }); if (!response.ok) throw new Error(); window.location.reload(); } catch { connection.textContent = 'Сети пока нет. Сохранённое расписание доступно для чтения.'; }
    };
    document.getElementById('retry').addEventListener('click', () => { void check(); });
    window.addEventListener('online', () => { void check(); });
  }
})();
