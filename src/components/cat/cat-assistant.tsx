'use client';

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Image from 'next/image';
import { EyeOff, Send, X } from 'lucide-react';
import { addDays, dateKey, formatDate, weekStart } from '@/domain/dates';
import { answerChanges, answerDayQuestion, answerNextLesson, CAT_PUBLICATION_EVENT, catQuestions, recognizeCatQuestion, type CatQuestion } from '@/domain/cat-schedule';
import type { Change } from '@/domain/types';
import { CAT_MAX_FEEDINGS, catStage, type CatProgress } from '@/domain/cat-progress';
import { api, errorMessage } from '@/lib/api/client';
import './cat-assistant.css';

async function answerQuestion(question: CatQuestion, groupId: string, signal: AbortSignal): Promise<string> {
  function checkGroup(actual: string) {
    if (groupId !== actual) throw new Error('Группа изменилась. Откройте расписание и повторите вопрос.');
  }

  if (question === 'next') {
    const overview = await api.scheduleOverview(signal);
    checkGroup(overview.groupId);
    return answerNextLesson(overview);
  }
  if (question === 'month') {
    const month = await api.catMonth(signal);
    checkGroup(month.groupId);
    const label = formatDate(`${month.month}-01`, { month: 'long', year: 'numeric' });
    return `${label} · завершённых пар по расписанию — ${month.completed}. С отметкой «Был» — ${month.present}.`;
  }
  if (question === 'changes') {
    const { changes } = await api.changes(signal);
    return answerChanges(changes.filter(change => change.groupId === groupId));
  }

  const offset = question.startsWith('tomorrow-') ? 1 : 0;
  const relevantWeek = (now: number) => weekStart(addDays(dateKey(now), offset));
  let schedule = await api.schedule(relevantWeek(Date.now()), signal);
  const serverWeek = relevantWeek(schedule.serverNow);
  if (schedule.weekStart !== serverWeek) schedule = await api.schedule(serverWeek, signal);
  checkGroup(schedule.group.id);
  return answerDayQuestion(question, schedule);
}

type CatState = { mood: 'idle' | 'thinking' | 'speaking' | 'happy' | 'error'; text: string; question?: CatQuestion };
const idle: CatState = { mood: 'idle', text: '' };
const restPose = '/mascots/schedule-cat-rest.webp';
const poses = { idle: restPose, thinking: '/mascots/schedule-cat-think.webp', speaking: '/mascots/schedule-cat-speak.webp', happy: '/mascots/schedule-cat-speak.webp', error: restPose };

export function CatAssistant({ groupId, onHide }: { groupId: string; onHide: () => void }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<CatState>(idle);
  const [questionText, setQuestionText] = useState('');
  const [progress, setProgress] = useState<CatProgress | null>(null);
  const [careNotice, setCareNotice] = useState('');
  const [feeding, setFeeding] = useState(false);
  const [retryFeed, setRetryFeed] = useState(false);
  const active = useRef<AbortController | null>(null);
  const feedingLock = useRef(false);
  const feedingRequest = useRef<string | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (open) title.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    const tellChanges = (event: Event) => {
      const detail = (event as CustomEvent<{ groupId: string; changes: Change[] }>).detail;
      if (detail?.groupId !== groupId) return;
      active.current?.abort();
      active.current = null;
      setOpen(true);
      setState({ mood: 'speaking', text: answerChanges(detail.changes, true), question: 'changes' });
    };
    window.addEventListener(CAT_PUBLICATION_EVENT, tellChanges);
    return () => window.removeEventListener(CAT_PUBLICATION_EVENT, tellChanges);
  }, [groupId]);
  useEffect(() => {
    const request = new AbortController();
    api.catProgress(request.signal).then(value => {
      if (!request.signal.aborted) {
        setProgress(current => current && current.fed > value.fed ? current : value);
        setCareNotice(current => current === 'Не удалось загрузить корм и рост. Откройте панель ещё раз.' ? '' : current);
      }
    }).catch(() => { if (!request.signal.aborted) setCareNotice('Не удалось загрузить корм и рост. Откройте панель ещё раз.'); });
    return () => request.abort();
  }, [open]);

  function close() {
    active.current?.abort();
    active.current = null;
    setOpen(false);
    setState(idle);
    setCareNotice('');
    launcher.current?.focus({ preventScroll: true });
  }

  function handleKey(event: KeyboardEvent) {
    if (open && event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }

  async function ask(question: CatQuestion) {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setState({ mood: 'thinking', text: 'Кот думает…', question });
    try {
      const [text] = await Promise.all([
        answerQuestion(question, groupId, request.signal),
        new Promise(resolve => window.setTimeout(resolve, 320)),
      ]);
      if (!request.signal.aborted && active.current === request) setState({ mood: 'speaking', text, question });
    } catch (error) {
      if (!request.signal.aborted && active.current === request) setState({ mood: 'error', text: errorMessage(error), question });
    } finally {
      if (active.current === request) active.current = null;
    }
  }

  function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!questionText.trim()) return;
    const question = recognizeCatQuestion(questionText);
    if (question) {
      setQuestionText('');
      void ask(question);
      return;
    }
    active.current?.abort();
    active.current = null;
    setState({ mood: 'speaking', text: 'Спроси меня о текущей или следующей паре, расписании на сегодня и завтра, числе пар за месяц или изменениях.' });
  }

  async function feed() {
    if (!progress || (!progress.food && !feedingRequest.current) || feedingLock.current) return;
    feedingLock.current = true;
    setFeeding(true);
    setCareNotice('');
    const requestId = feedingRequest.current ?? crypto.randomUUID();
    feedingRequest.current = requestId;
    try {
      const next = await api.feedCat(requestId);
      feedingRequest.current = null;
      setRetryFeed(false);
      setProgress(next);
      if (next.fed > progress.fed) {
        if (!active.current) setState({ mood: 'happy', text: 'Мур! Спасибо за корм.' });
        setCareNotice(next.fed === CAT_MAX_FEEDINGS ? 'Кот вырос до максимальной стадии.' : 'Кот съел порцию корма.');
      } else setCareNotice('Следующую порцию можно получить за отметку «Был».');
    } catch {
      setRetryFeed(true);
      setCareNotice('Не удалось проверить кормление. Попробуйте ещё раз.');
    } finally {
      feedingLock.current = false;
      setFeeding(false);
    }
  }

  const stage = catStage(progress?.fed ?? 0);

  return <aside className="cat-widget" aria-label="Кот-помощник" data-growth={stage.id} onKeyDown={handleKey}>
    <button ref={launcher} type="button" className="cat-launcher" aria-label={open ? 'Свернуть кота-помощника' : 'Открыть кота-помощника'}
      aria-expanded={open} aria-controls="cat-assistant-panel" onClick={() => open ? close() : setOpen(true)}>
      <Image src={restPose} alt="" width={56} height={54} unoptimized />
    </button>
    <section id="cat-assistant-panel" className="cat-panel" aria-labelledby="cat-assistant-title" hidden={!open}>
      <header className="cat-panel-header">
        <h2 id="cat-assistant-title" ref={title} tabIndex={-1}>Кот-помощник</h2>
        <button type="button" className="cat-icon-button" aria-label="Скрыть кота" title="Скрыть кота" onClick={onHide}><EyeOff size={17} aria-hidden="true" /></button>
        <button type="button" className="cat-icon-button" aria-label="Свернуть панель" onClick={close}><X size={19} aria-hidden="true" /></button>
      </header>
      <div className="cat-dialogue" data-mood={state.mood}>
        <Image className="cat-character" src={poses[state.mood]} alt="" width={72} height={72} unoptimized />
        <p className="cat-answer" role="status" aria-atomic="true">{state.text || 'Что подсказать по расписанию?'}</p>
      </div>
      <form className="cat-question-form" onSubmit={submitQuestion}>
        <input type="text" aria-label="Вопрос коту" placeholder="Спроси о расписании" value={questionText} maxLength={160} onChange={event => setQuestionText(event.target.value)} />
        <button type="submit" className="cat-icon-button" aria-label="Отправить вопрос" disabled={!questionText.trim()}><Send size={17} aria-hidden="true" /></button>
      </form>
      <div className="cat-questions">
        {catQuestions.map(question => <button key={question.id} type="button" className="cat-question"
          data-selected={state.question === question.id} onClick={() => void ask(question.id)}>{question.label}</button>)}
      </div>
      <section className="cat-care" aria-label="Уход за котом">
        {progress && <>
          <div className="cat-care-stats"><strong>{stage.label}</strong><span className="cat-food-count"><Image src="/mascots/cat-food.webp" alt="" width={21} height={21} unoptimized />Корм · {progress.food}</span></div>
          <progress aria-label="Рост кота" max={CAT_MAX_FEEDINGS} value={progress.fed} />
          <div className="cat-care-stats"><span>{progress.fed} / {CAT_MAX_FEEDINGS}</span><span>Пар с отметкой «Был» · {progress.attended}</span></div>
          <button type="button" className="cat-question cat-feed" onClick={() => void feed()}
            disabled={feeding || progress.fed >= CAT_MAX_FEEDINGS || (!progress.food && !retryFeed)}>
            {feeding ? 'Кормим…' : progress.fed >= CAT_MAX_FEEDINGS ? 'Кот вырос' : 'Покормить кота'}
          </button>
        </>}
        {careNotice && <p className="cat-care-message" role="status">{careNotice}</p>}
        {progress?.food === 0 && progress.fed < CAT_MAX_FEEDINGS && !careNotice && <p className="cat-care-message">Отметьте «Был» на паре, чтобы получить корм.</p>}
      </section>
    </section>
  </aside>;
}
