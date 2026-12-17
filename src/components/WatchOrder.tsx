'use client';

import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import styles from '@/app/dashboard.module.css';

type Divider = { id: string; title: string; position: number };
type Item = { code: string };
type Drag = { pointer: number; from: number; y: number; started: boolean };
const DRAG_THRESHOLD = 5;
const orderKey = (group: string) => 'stockOrder_' + group;
const dividerKey = (user: string, group: string) => JSON.stringify(['watch-sections', user, group]);

function read(key: string): unknown[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function ordered<T extends Item>(items: T[], group: string) {
  const ranks = new Map(read(orderKey(group)).map((code, i) => [code, i]));
  return [...items].sort((a, b) => (ranks.get(a.code) ?? Infinity) - (ranks.get(b.code) ?? Infinity));
}

export default function WatchOrder<T extends Item>({
  items,
  user,
  group,
  selected,
  render,
}: {
  items: T[];
  user: string;
  group: string;
  selected: string;
  render: (item: T) => ReactNode;
}) {
  const storage = dividerKey(user, group);
  const [sections, setSections] = useState(() =>
    read(storage).filter(
      (d): d is Divider =>
        !!d &&
        typeof d === 'object' &&
        'title' in d &&
        typeof d.title === 'string' &&
        'id' in d &&
        typeof d.id === 'string' &&
        'position' in d &&
        typeof d.position === 'number',
    ),
  );
  const [order, setOrder] = useState(() => ordered(items, group).map((s) => s.code));
  const [target, setTarget] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [error, setError] = useState(false);
  const stocks = new Map(items.map((s) => [s.code, s]));
  const rows: (T | Divider)[] = [...new Set([...order, ...stocks.keys()])].flatMap(
    (code) => stocks.get(code) ?? [],
  );
  for (const section of sections) rows.splice(section.position, 0, section);

  function save(next: typeof rows) {
    const codes: string[] = [],
      dividers: Divider[] = [];
    next.forEach((row, position) => {
      if ('code' in row) codes.push(row.code);
      else dividers.push({ ...row, position });
    });
    try {
      localStorage.setItem(orderKey(group), JSON.stringify(codes));
      localStorage.setItem(storage, JSON.stringify(dividers));
      setError(false);
    } catch {
      setError(true);
    }
    setOrder(codes);
    setSections(dividers);
  }

  function edit(section?: Divider) {
    const title = window.prompt('섹터 이름', section?.title ?? '')?.trim();
    if (!title) return;
    const next = [...rows];
    if (section) next[rows.indexOf(section)] = { ...section, title };
    else {
      const at = rows.findIndex((r) => 'code' in r && r.code === selected);
      next.splice(at < 0 ? rows.length : at, 0, { id: crypto.randomUUID(), title, position: 0 });
    }
    save(next);
  }

  function move(from: number, to: number) {
    if (from === to || from < 0 || from >= rows.length || to < 0 || to >= rows.length) return;
    const next = [...rows];
    next.splice(to, 0, ...next.splice(from, 1));
    save(next);
  }

  function locate(y: number) {
    const elements = root.current?.querySelectorAll<HTMLElement>('[data-watch-item]');
    if (!elements?.length) return null;
    for (let i = 0; i < elements.length; i++) {
      if (y < elements[i].getBoundingClientRect().bottom) return i;
    }
    return elements.length - 1;
  }

  function startDrag(e: PointerEvent, from: number, grip: boolean) {
    if (e.button !== 0 || !e.isPrimary) return;
    if (!grip && e.pointerType !== 'mouse') return;
    drag.current = { pointer: e.pointerId, from, y: e.clientY, started: false };
    // Capture touch from the handle; the mouse is captured once this is a drag, not a click.
    if (grip && e.pointerType !== 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
  }

  function trackDrag(e: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (state?.pointer !== e.pointerId) return;
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      endDrag(e, false);
      return;
    }
    const box = e.currentTarget;
    if (!state.started) {
      if (Math.abs(e.clientY - state.y) < DRAG_THRESHOLD) return;
      state.started = true;
      // Touch already has capture on the grip. Transferring it would fire lostpointercapture there.
      if (e.pointerType === 'mouse') box.setPointerCapture(e.pointerId);
      suppressClick.current = true;
    }
    const scroller = box.scrollHeight > box.clientHeight ? box : box.closest('main');
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      if (e.clientY < rect.top + 24) scroller.scrollTop -= 14;
      if (e.clientY > rect.bottom - 24) scroller.scrollTop += 14;
    }
    setTarget(locate(e.clientY));
  }

  function endDrag(e: PointerEvent, commit: boolean) {
    const state = drag.current;
    if (state?.pointer !== e.pointerId) return;
    drag.current = null;
    setTarget(null);
    const rect = root.current?.getBoundingClientRect();
    if (!commit || !state.started || !rect || e.clientX < rect.left || e.clientX > rect.right) return;
    move(state.from, locate(e.clientY) ?? state.from);
  }

  return (
    <>
      <div className={styles.arrange}>
        <span>행 또는 ⠿ 드래그로 이동</span>
        <button onClick={() => edit()} title="선택한 종목 위에 섹터 추가">
          ＋ 섹터 구분선
        </button>
      </div>
      {error && <p role="alert">이 브라우저에 순서를 저장하지 못했습니다.</p>}
      <div ref={root} className={styles.scroll}
        onPointerDownCapture={() => {
          drag.current = null;
          suppressClick.current = false;
          setTarget(null);
        }}
        onPointerMove={trackDrag}
        onPointerUp={(e) => endDrag(e, true)}
        onPointerCancel={(e) => endDrag(e, false)}
        onLostPointerCapture={(e) => endDrag(e, false)}
        onDragStart={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          if (e.detail && suppressClick.current) {
            e.stopPropagation();
            e.preventDefault();
            suppressClick.current = false;
          }
        }}
      >
        {rows.map((row, index) => {
          const stock = 'code' in row;
          return (
            <div
              key={stock ? row.code : row.id}
              data-watch-item
              className={stock ? styles.stockItem : styles.sectionItem}
              data-target={target === index}
              onPointerDown={stock ? (e) => startDrag(e, index, false) : undefined}
            >
              <button
                className={styles.grip}
                aria-label={(stock ? row.code : row.title) + ' 순서 이동'}
                title="드래그 또는 위아래 방향키로 이동"
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                  e.preventDefault();
                  move(index, index + (e.key === 'ArrowUp' ? -1 : 1));
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  startDrag(e, index, true);
                }}
              >
                ⠿
              </button>
              {stock ? (
                render(row)
              ) : (
                <>
                  <button className={styles.sectionTitle} onClick={() => edit(row)} title="섹터 이름 변경">
                    {row.title}
                  </button>
                  <button
                    aria-label={row.title + ' 구분선 삭제'}
                    onClick={() => {
                      if (window.confirm('종목은 그대로 두고 구분선만 삭제할까요?'))
                        save(rows.filter((r) => r !== row));
                    }}
                  >
                    ×
                  </button>
                </>
              )}
            </div>
          );
        })}
        {!items.length && <p>종목을 검색한 뒤 ‘관심 추가’를 눌러보세요.</p>}
      </div>
    </>
  );
}
