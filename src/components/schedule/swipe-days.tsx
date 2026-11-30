'use client';

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { addDays, dayIndex } from '@/domain/dates';
import './swipe-days.css';

const ease = 'cubic-bezier(.22,.7,.2,1)';
const duration = 390;

/** The day strip contains Monday–Saturday; a swipe crosses Sunday in one step. */
export function adjacentStudyDay(date: string, direction: -1 | 1): string {
  const next = addDays(date, direction);
  return dayIndex(next) === 6 ? addDays(next, direction) : next;
}

type Gesture = {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastAt: number;
  velocity: number;
  offset: number;
  width: number;
  axis: 'pending' | 'horizontal' | 'vertical';
};

/** The three actual panels follow the pointer; React changes the date only once. */
export function SwipeDays({ date, renderDay, onNavigate }: {
  date: string;
  renderDay: (date: string) => ReactNode;
  onNavigate: (date: string) => void;
}) {
  const [displayDate, setDisplayDate] = useState(date);
  const stage = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const animation = useRef<Animation | null>(null);
  const heightAnimation = useRef<Animation | null>(null);
  const frame = useRef<number | null>(null);
  const sequence = useRef(0);
  const suppressClickUntil = useRef(0);
  const committedDate = useRef<string | null>(null);
  const gestureFinish = useRef(false);
  const heightDate = useRef(displayDate);
  const previousDisplayDate = useRef(displayDate);
  const dateRef = useRef(date);
  const onNavigateRef = useRef(onNavigate);
  const resetRef = useRef<() => void>(() => {});
  const pendingMoveRef = useRef<(event: PointerEvent) => void>(() => {});

  const external = date !== displayDate;
  const direction = date > displayDate ? 1 : -1;
  const panels = external
    ? [{ date: displayDate, position: 0 }, { date, position: direction }]
    : [{ date: adjacentStudyDay(displayDate, -1), position: -1 }, { date: displayDate, position: 0 }, { date: adjacentStudyDay(displayDate, 1), position: 1 }];

  function reducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function stopAnimation() {
    const element = track.current;
    if (!element) return;
    // Freeze the actual pose before cancelling an interrupted finish.
    const transform = getComputedStyle(element).transform;
    animation.current?.cancel();
    animation.current = null;
    element.style.transform = transform;
  }

  function move(offset: number) {
    if (track.current) track.current.style.transform = `translate3d(${offset}px,0,0)`;
  }

  function releaseCapture(id: number) {
    const element = stage.current;
    if (element?.hasPointerCapture(id)) element.releasePointerCapture(id);
  }

  function resizeStage(targetDate: string) {
    const container = stage.current;
    const pane = container?.querySelector<HTMLElement>('[data-pager-date="' + targetDate + '"]');
    if (!container || !pane) return;
    const target = pane.offsetHeight;
    const from = container.getBoundingClientRect().height;
    heightAnimation.current?.cancel();
    heightAnimation.current = null;
    container.style.height = `${target}px`;
    if (Math.abs(from - target) > 1 && from > 0 && !reducedMotion() && typeof container.animate === 'function') {
      const next = container.animate([{ height: `${from}px` }, { height: `${target}px` }], { duration, easing: ease });
      heightAnimation.current = next;
      void next.finished.then(() => { if (heightAnimation.current === next) heightAnimation.current = null; }, () => {});
    }
  }

  function finish(offset: number, complete?: () => void, targetDate = displayDate) {
    const element = track.current;
    if (!element) return;
    const id = ++sequence.current;
    stopAnimation();
    const from = getComputedStyle(element).transform;
    heightDate.current = targetDate;
    resizeStage(targetDate);
    move(offset);
    if (reducedMotion() || typeof element.animate !== 'function') {
      complete?.();
      return;
    }
    const next = element.animate([{ transform: from }, { transform: `translate3d(${offset}px,0,0)` }], {
      duration, easing: ease, fill: 'backwards',
    });
    animation.current = next;
    void next.finished.then(() => {
      if (sequence.current !== id) return;
      animation.current = null;
      complete?.();
    }, () => {});
  }

  function resetGesture() {
    const current = gesture.current;
    if (!current) {
      if (gestureFinish.current) { gestureFinish.current = false; finish(0); }
      return;
    }
    gesture.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    stage.current?.classList.remove('swipe-days-dragging');
    releaseCapture(current.id);
    if (current.axis === 'horizontal') {
      suppressClickUntil.current = performance.now() + 500;
      finish(0);
    }
  }
  useLayoutEffect(() => {
    dateRef.current = date;
    onNavigateRef.current = onNavigate;
    resetRef.current = resetGesture;
    pendingMoveRef.current = pointerMove;
  });

  useLayoutEffect(() => {
    const element = track.current;
    if (!element) return;
    const rebase = previousDisplayDate.current !== displayDate;
    previousDisplayDate.current = displayDate;
    if (gesture.current) resetRef.current();
    if (committedDate.current === date) {
      committedDate.current = null;
      sequence.current++;
      animation.current?.cancel();
      animation.current = null;
      element.style.transform = 'none';
      return;
    }
    if (date === displayDate) {
      if (!rebase && animation.current) { gestureFinish.current = false; finish(0); return; }
      sequence.current++;
      animation.current?.cancel();
      animation.current = null;
      element.style.transform = 'none';
      return;
    }
    const targetDate = date;
    gestureFinish.current = false;
    finish(-direction * (stage.current?.clientWidth || 1), () => {
      if (dateRef.current === targetDate) setDisplayDate(targetDate);
    }, targetDate);
    // A data refresh must update panel contents without restarting their motion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, displayDate]);

  useLayoutEffect(() => {
    const container = stage.current;
    const current = container?.querySelector<HTMLElement>('[data-pager-date="' + displayDate + '"]');
    if (!container || !current) return;
    const resize = () => { if (heightDate.current === displayDate) resizeStage(displayDate); };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(current);
    return () => observer.disconnect();
    // Contents may refresh during a slide; ResizeObserver only measures the
    // active panel and never restarts the horizontal animation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayDate]);

  useEffect(() => {
    const transitions = sequence;
    const additionalPointer = (event: PointerEvent) => {
      if (event.pointerType === 'touch' && gesture.current && gesture.current.id !== event.pointerId) resetRef.current();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') resetRef.current(); };
    const interrupted = () => resetRef.current();
    const releasedOutside = (event: PointerEvent) => {
      // Pending gestures have no capture yet. A mouse release outside the day
      // must not leave that pointer waiting and consume the next gesture.
      if (gesture.current?.id === event.pointerId) resetRef.current();
    };
    const movedOutside = (event: PointerEvent) => {
      if (gesture.current?.axis === 'pending' && !(event.target instanceof Node && stage.current?.contains(event.target))) pendingMoveRef.current(event);
    };
    window.addEventListener('pointerdown', additionalPointer, true);
    window.addEventListener('pointermove', movedOutside, { passive: false });
    window.addEventListener('pointerup', releasedOutside);
    window.addEventListener('pointercancel', releasedOutside);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', interrupted);
    window.addEventListener('resize', interrupted);
    return () => {
      window.removeEventListener('pointerdown', additionalPointer, true);
      window.removeEventListener('pointermove', movedOutside);
      window.removeEventListener('pointerup', releasedOutside);
      window.removeEventListener('pointercancel', releasedOutside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', interrupted);
      window.removeEventListener('resize', interrupted);
      transitions.current++;
      animation.current?.cancel();
      heightAnimation.current?.cancel();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!event.isPrimary || gesture.current) { resetGesture(); return; }
    if (animation.current || external) return;
    // A fresh tap is allowed immediately after the drag settles. Only the
    // synthetic click belonging to that original drag needs suppression.
    suppressClickUntil.current = 0;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input,textarea,select,a,[contenteditable="true"],button:not(.lesson-card):not([data-day-swipe-card]),[role="slider"]')) return;
    gesture.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY,
      lastX: event.clientX, lastAt: event.timeStamp, velocity: 0, offset: 0,
      width: stage.current?.clientWidth || 1, axis: 'pending' };
  }

  function pointerMove(event: ReactPointerEvent<HTMLDivElement> | PointerEvent) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId || current.axis === 'vertical') return;
    const x = event.clientX - current.startX;
    const y = event.clientY - current.startY;
    if (current.axis === 'pending') {
      if (Math.max(Math.abs(x), Math.abs(y)) < 10) return;
      if (Math.abs(y) > Math.abs(x)) { current.axis = 'vertical'; return; }
      if (Math.abs(x) < Math.abs(y) * 1.25) return;
      current.axis = 'horizontal';
      stage.current?.setPointerCapture(event.pointerId);
      stage.current?.classList.add('swipe-days-dragging');
      if (event.pointerType === 'mouse') window.getSelection()?.removeAllRanges();
      suppressClickUntil.current = performance.now() + 500;
    }
    if (event.cancelable) event.preventDefault();
    const elapsed = event.timeStamp - current.lastAt;
    if (elapsed > 0) current.velocity = (event.clientX - current.lastX) / elapsed;
    current.lastX = event.clientX;
    current.lastAt = event.timeStamp;
    current.offset = Math.max(-current.width, Math.min(current.width, x));
    if (reducedMotion()) return;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (gesture.current === current) move(current.offset);
    });
  }

  function pointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    gesture.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    stage.current?.classList.remove('swipe-days-dragging');
    releaseCapture(current.id);
    if (current.axis !== 'horizontal') return;
    suppressClickUntil.current = performance.now() + 500;
    // Browsers can coalesce the final move into pointerup. Use its actual
    // position while preserving flick velocity when release has not moved.
    const elapsed = event.timeStamp - current.lastAt;
    const finalDelta = event.clientX - current.lastX;
    if (elapsed > 0 && Math.abs(finalDelta) > .5) {
      current.velocity = finalDelta / elapsed;
      current.lastAt = event.timeStamp;
    }
    current.offset = Math.max(-current.width, Math.min(current.width, event.clientX - current.startX));
    const distance = Math.abs(current.offset);
    const velocity = event.timeStamp - current.lastAt < 90 ? current.velocity : 0;
    const threshold = Math.min(70, current.width * .23);
    const confirms = distance >= threshold || (distance >= 30 && Math.abs(velocity) >= .35 && Math.sign(velocity) === Math.sign(current.offset));
    if (!confirms) { finish(0); return; }
    const nextDirection = current.offset < 0 ? 1 : -1;
    const targetDate = adjacentStudyDay(displayDate, nextDirection);
    gestureFinish.current = true;
    finish(-nextDirection * current.width, () => {
      gestureFinish.current = false;
      committedDate.current = targetDate;
      setDisplayDate(targetDate);
      onNavigateRef.current(targetDate);
    }, targetDate);
  }

  return <div ref={stage} className="swipe-days-stage" onPointerDown={pointerDown} onPointerMove={pointerMove}
    onPointerUp={pointerUp} onPointerCancel={event => { if (gesture.current?.id === event.pointerId) resetGesture(); }}
    onLostPointerCapture={event => { if (event.target === event.currentTarget && gesture.current?.id === event.pointerId) resetGesture(); }}
    onClickCapture={event => {
      if (event.detail > 0 && performance.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation(); }
    }}>
    <div ref={track} className="swipe-days-track">
      {panels.map(panel => <div key={panel.date} className="swipe-days-pane" data-pager-date={panel.date}
        style={{ transform: `translate3d(${panel.position * 100}%,0,0)` }}
        aria-hidden={panel.date !== displayDate || undefined} inert={panel.date !== displayDate}>
        {renderDay(panel.date)}
      </div>)}
    </div>
  </div>;
}
