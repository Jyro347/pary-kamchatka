'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const ease = 'cubic-bezier(.32,.08,.24,1)';

/** Keep the actual outgoing DOM until it fades; interrupt from its current pose. */
export function MotionSwap({ motionKey, children, direction = 1, axis = 'x', className = '', keepMounted = false }: {
  motionKey: string;
  children: ReactNode;
  direction?: number;
  axis?: 'x' | 'y';
  className?: string;
  keepMounted?: boolean;
}) {
  const [scene, setScene] = useState({ active: motionKey, items: [{ key: motionKey, children }] });
  const stage = useRef<HTMLDivElement>(null);
  const running = useRef(new Map<HTMLElement, Animation>());
  const started = useRef(new WeakSet<HTMLElement>());
  const heightAnimation = useRef<Animation | null>(null);

  // Updating props on the active keyed panel preserves its component state.
  const current = scene.items.find(item => item.key === motionKey);
  if (scene.active !== motionKey || current?.children !== children) {
    setScene({ active: motionKey, items: current
      ? scene.items.map(item => item.key === motionKey ? { key: motionKey, children } : item)
      : [...scene.items, { key: motionKey, children }] });
  }

  useLayoutEffect(() => {
    const container = stage.current;
    if (!container) return;
    const panes = Array.from(container.children) as HTMLElement[];
    const incoming = panes.find(pane => pane.dataset.current === 'true');
    if (!incoming) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let measured = -1;

    const resize = () => {
      const target = incoming.offsetHeight;
      if (target === measured) return;
      measured = target;
      const from = container.getBoundingClientRect().height;
      heightAnimation.current?.cancel();
      container.style.height = `${target}px`;
      if (from > 0 && Math.abs(from - target) > 1 && !reduced.matches) {
        heightAnimation.current = container.animate([{ height: `${from}px` }, { height: `${target}px` }], {
          duration: 480, easing: ease,
        });
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(incoming);

    const exits: Promise<Animation>[] = [];
    for (const pane of panes) {
      const active = pane === incoming;
      const style = getComputedStyle(pane);
      const fresh = !started.current.has(pane);
      const opacity = fresh ? '0' : style.opacity;
      const transform = fresh ? `translate${axis.toUpperCase()}(${direction * 14}px)` : style.transform;
      running.current.get(pane)?.cancel();
      started.current.add(pane);
      pane.style.opacity = active ? '1' : '0';
      pane.style.transform = active ? 'none' : `translate${axis.toUpperCase()}(${-direction * 10}px)`;
      if (reduced.matches || (!active && Number(opacity) <= .001)) continue;
      const animation = pane.animate([
        { opacity, transform },
        { opacity: active ? 1 : 0, transform: pane.style.transform },
      ], { duration: active ? 480 : 220, delay: active && panes.length > 1 && fresh ? 80 : 0, easing: ease, fill: 'backwards' });
      running.current.set(pane, animation);
      void animation.finished.then(() => {
        if (running.current.get(pane) === animation) running.current.delete(pane);
      }, () => {});
      if (!active) exits.push(animation.finished);
    }
    // This also handles a rapid reversal: the retained panel fades in from its
    // actual opacity/position, without recreating a fully opaque old snapshot.
    void Promise.all(exits).then(() => {
      if (!disposed && !keepMounted) setScene(value => value.active === motionKey
        ? { ...value, items: value.items.filter(item => item.key === motionKey) } : value);
    }, () => {});

    return () => { disposed = true; observer.disconnect(); };
  }, [motionKey, direction, axis, keepMounted]);

  useLayoutEffect(() => () => {
    running.current.forEach(animation => animation.cancel());
    running.current.clear();
    heightAnimation.current?.cancel();
  }, []);

  return <div ref={stage} className={`motion-stage ${className}`}>
    {scene.items.map(item => <div key={item.key} className="motion-pane" data-current={item.key === motionKey}
      aria-hidden={item.key !== motionKey || undefined} inert={item.key !== motionKey}>
      {item.children}
    </div>)}
  </div>;
}
