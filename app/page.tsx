"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

type ThemeMode = "dark" | "bright";
type BlockSource = "local" | "todoist";
type TodoItem = { id: string; text: string; done: boolean };

type Block = {
  id: string;
  title: string;
  day: number; // 0=월 ... 6=일
  startMin: number; // inclusive
  endMin: number; // exclusive
  source: BlockSource;
  colorKey: keyof typeof LOCAL_STYLES;
  externalId?: string; // todoist:<id>
  todos: TodoItem[];
};

const DAY_LABELS = ["월", "화", "수", "목", "금", "토", "일"] as const;

const START_HOUR = 6;
const END_HOUR = 24;

const ROW_MIN = 30;
const CELL_MIN = 5;
const COLS = ROW_MIN / CELL_MIN; // 6
const MIN_BLOCK_MIN = 10; // 최소 10분

const CELL_PX = 16;
const GAP_PX = 3;

const LOCAL_STYLES = {
  pink: {
    fill: "bg-pink-300/25 border-pink-300/45 shadow-[0_0_14px_rgba(236,72,153,0.22)]",
    text: "text-pink-50",
  },
  cyan: {
    fill: "bg-cyan-300/22 border-cyan-300/45 shadow-[0_0_14px_rgba(34,211,238,0.22)]",
    text: "text-cyan-50",
  },
  lime: {
    fill: "bg-lime-300/20 border-lime-300/45 shadow-[0_0_14px_rgba(163,230,53,0.22)]",
    text: "text-lime-50",
  },
  violet: {
    fill: "bg-violet-300/22 border-violet-300/45 shadow-[0_0_14px_rgba(167,139,250,0.22)]",
    text: "text-violet-50",
  },
  amber: {
    fill: "bg-amber-300/20 border-amber-300/45 shadow-[0_0_14px_rgba(252,211,77,0.22)]",
    text: "text-amber-50",
  },
} as const;

const LOCAL_COLOR_KEYS = Object.keys(LOCAL_STYLES) as (keyof typeof LOCAL_STYLES)[];

const TODOIST_STYLE = {
  fill: "bg-white/20 border-white/55 shadow-[0_0_18px_rgba(255,255,255,0.33)]",
  text: "text-white",
} as const;

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}
function pad2(n: number) {
  return String(n).padStart(2, "0");
}
function minToHHMM(m: number) {
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${pad2(hh)}:${pad2(mm)}`;
}
function hhmmToMin(s: string) {
  const [hh, mm] = s.split(":").map((x) => parseInt(x, 10));
  if (Number.isNaN(hh) || Number.isNaN(mm)) return 0;
  return Math.max(0, Math.min(1439, hh * 60 + mm));
}
function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function startOfWeekMonday(d: Date) {
  const x = new Date(d);
  const day = x.getDay(); // 0=일,1=월,...6=토
  const diff = day === 0 ? -6 : 1 - day;
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() + diff);
  return x;
}
function ymd(d: Date) {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  return `${y}-${m}-${dd}`;
}
function weekKey(d: Date) {
  return `week:${ymd(startOfWeekMonday(d))}`;
}
function first3Chars(s: string) {
  return Array.from((s ?? "").trim()).slice(0, 3).join("") || "···";
}

const BASE_MIN = START_HOUR * 60;
const END_MIN = END_HOUR * 60;

function clamp(min: number) {
  return Math.max(BASE_MIN, Math.min(END_MIN, min));
}
function snap5(min: number) {
  const c = clamp(min);
  return BASE_MIN + Math.round((c - BASE_MIN) / CELL_MIN) * CELL_MIN;
}
function minuteToIndex(min: number) {
  return Math.floor((snap5(min) - BASE_MIN) / CELL_MIN);
}
function indexToMinute(idx: number) {
  return BASE_MIN + idx * CELL_MIN;
}
function indexToRowCol(idx: number) {
  const row = Math.floor(idx / COLS);
  const col = idx % COLS;
  return { row, col };
}

type DragSel =
  | null
  | { active: boolean; day: number; idxA: number; idxB: number; pointerId: number };

// Todoist 응답이 어떤 형태로 오든 “분(minute)”으로 최대한 뽑기
function parseDurationMinutes(task: any): number | null {
  const direct = task?.duration_minutes ?? task?.durationMinutes;
  if (typeof direct === "number" && direct > 0) return direct;
  if (typeof direct === "string") {
    const n = parseFloat(direct);
    if (Number.isFinite(n) && n > 0) return n;
  }

  // duration 객체 {amount, unit}
  const d = task?.duration ?? task?._raw_duration;
  if (d && typeof d === "object") {
    const amountRaw = d.amount;
    const unit = d.unit;
    const amount =
      typeof amountRaw === "number"
        ? amountRaw
        : typeof amountRaw === "string"
          ? parseFloat(amountRaw)
          : NaN;
    if (!Number.isFinite(amount) || amount <= 0) return null;
    if (unit === "minute") return amount;
    if (unit === "day") return amount * 1440;
  }

  // duration 숫자 + duration_unit
  if (typeof task?.duration === "number") {
    const unit = task?.duration_unit;
    if (unit === "minute") return task.duration;
    if (unit === "day") return task.duration * 1440;
  }

  return null;
}

function parseDueString(task: any): string | null {
  // 우리가 만든 proxy면 due는 string일 가능성이 높음
  if (typeof task?.due === "string") return task.due;

  // 혹시 원본 형태면
  const due = task?.due;
  if (typeof due?.datetime === "string") return due.datetime;
  if (typeof due?.date === "string") return due.date;

  if (typeof task?.due_datetime === "string") return task.due_datetime;
  return null;
}

export default function Home() {
  const [theme, setTheme] = useState<ThemeMode>("dark");
  useEffect(() => {
    const saved = localStorage.getItem("planner:theme");
    if (saved === "bright" || saved === "dark") setTheme(saved);
  }, []);
  useEffect(() => {
    localStorage.setItem("planner:theme", theme);
  }, [theme]);

  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [dragSel, setDragSel] = useState<DragSel>(null);
  const [importMsg, setImportMsg] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);

  const weekStart = useMemo(() => startOfWeekMonday(anchorDate), [anchorDate]);
  const key = useMemo(() => weekKey(anchorDate), [anchorDate]);

  const totalMin = (END_HOUR - START_HOUR) * 60;
  const rowCount = Math.floor(totalMin / ROW_MIN);
  const colCount = COLS;
  const gridHeight = rowCount * CELL_PX + (rowCount - 1) * GAP_PX;
  const gridWidth = colCount * CELL_PX + (colCount - 1) * GAP_PX;
  const maxIndex = rowCount * colCount - 1;

  useEffect(() => {
    const raw = localStorage.getItem(key);
    if (!raw) {
      setBlocks([]);
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      setBlocks(Array.isArray(parsed) ? parsed : []);
    } catch {
      setBlocks([]);
    }
  }, [key]);

  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(blocks));
  }, [blocks, key]);

  const blockById = useMemo(() => {
    const m = new Map<string, Block>();
    for (const b of blocks) m.set(b.id, b);
    return m;
  }, [blocks]);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return blockById.get(selectedId) ?? null;
  }, [selectedId, blockById]);

  const blocksByDay = useMemo(() => {
    const map: Record<number, Block[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
    for (const b of blocks) map[b.day].push(b);
    for (let d = 0; d < 7; d++) map[d].sort((a, b) => a.startMin - b.startMin);
    return map;
  }, [blocks]);

  const cellOwner = useMemo(() => {
    const owner = new Map<string, string>(); // "day-idx" -> blockId
    const ordered = [
      ...blocks.filter((b) => b.source === "local"),
      ...blocks.filter((b) => b.source === "todoist"),
    ];
    for (const b of ordered) {
      const sIdx = Math.max(0, Math.min(maxIndex, minuteToIndex(b.startMin)));
      const eIdx = Math.max(0, Math.min(maxIndex, minuteToIndex(b.endMin) - 1));
      for (let idx = Math.min(sIdx, eIdx); idx <= Math.max(sIdx, eIdx); idx++) {
        owner.set(`${b.day}-${idx}`, b.id);
      }
    }
    return owner;
  }, [blocks, maxIndex]);

  function openNewFromRange(day: number, idxA: number, idxB: number) {
    const a = Math.max(0, Math.min(maxIndex, Math.min(idxA, idxB)));
    const b = Math.max(0, Math.min(maxIndex, Math.max(idxA, idxB)));

    const span = b - a + 1;
    const fixedB = span < 2 ? Math.min(maxIndex, a + 1) : b;

    const startMin = indexToMinute(a);
    const endMin = Math.max(startMin + MIN_BLOCK_MIN, indexToMinute(fixedB + 1));

    const colorKey = LOCAL_COLOR_KEYS[(blocks.length + day + a) % LOCAL_COLOR_KEYS.length];

    const newId = uid();
    setBlocks((prev) => [
      ...prev,
      {
        id: newId,
        title: "",
        day,
        startMin,
        endMin,
        source: "local",
        colorKey,
        todos: [],
      },
    ]);
    setSelectedId(newId);
  }

  async function importFromTodoist() {
    setImportMsg("Todoist에서 읽는 중...");
    try {
      const res = await fetch("/api/todoist/tasks", { method: "GET" });
      const raw = await res.text();
      if (!res.ok) throw new Error(raw.slice(0, 260));

      const data = JSON.parse(raw);
      const tasks: any[] = Array.isArray(data?.tasks) ? data.tasks : Array.isArray(data) ? data : [];

      const start = startOfWeekMonday(anchorDate);
      const end = addDays(start, 7);

      let missingDuration = 0;
      let usedDuration = 0;

      const imported: Block[] = [];

      for (const t of tasks) {
        const dueStr = parseDueString(t);
        if (!dueStr) continue;
        if (!dueStr.includes("T")) continue;

        const dt = new Date(dueStr);
        if (dt < start || dt >= end) continue;

        const dayIndex = (() => {
          const js = dt.getDay(); // 0=일
          return js === 0 ? 6 : js - 1; // 월=0
        })();

        const mins = dt.getHours() * 60 + dt.getMinutes();
        const startMin = snap5(mins);

        const durMinMaybe = parseDurationMinutes(t);
        const durMin = durMinMaybe ?? 60;

        if (durMinMaybe == null) missingDuration += 1;
        else usedDuration += 1;

        const endMin = snap5(
          Math.min(END_MIN, Math.max(startMin + MIN_BLOCK_MIN, startMin + durMin))
        );

        imported.push({
          id: uid(),
          title: String(t.content ?? ""),
          day: dayIndex,
          startMin,
          endMin,
          source: "todoist",
          colorKey: "pink",
          externalId: `todoist:${String(t.id)}`,
          todos: [],
        });
      }

      // ✅ 핵심: 기존 Todoist 블록을 "업데이트(교체)" 한다. duration 반영이 여기서 해결됨.
      setBlocks((prev) => {
        const todosByExt = new Map<string, TodoItem[]>();
        for (const b of prev) {
          if (b.source === "todoist" && b.externalId) todosByExt.set(b.externalId, b.todos ?? []);
        }

        const nonTodoist = prev.filter((b) => b.source !== "todoist");

        const refreshedTodoist = imported.map((nb) => {
          const keep = nb.externalId ? todosByExt.get(nb.externalId) : undefined;
          return keep ? { ...nb, todos: keep } : nb;
        });

        return [...nonTodoist, ...refreshedTodoist];
      });

      setImportMsg(
        `Todoist ${imported.length}개 반영됨. duration 사용 ${usedDuration}개, duration 미검출 ${missingDuration}개(60분 처리).`
      );
    } catch (e: any) {
      setImportMsg(`Todoist 가져오기 실패: ${e?.message ?? "unknown error"}`);
    }
  }

  const weekTitle = useMemo(() => {
    const end = addDays(weekStart, 6);
    return `${ymd(weekStart)} ~ ${ymd(end)}`;
  }, [weekStart]);

  const shell =
    theme === "dark"
      ? "text-zinc-50 bg-[radial-gradient(1200px_600px_at_20%_-10%,rgba(34,211,238,0.22),transparent_60%),radial-gradient(900px_500px_at_90%_0%,rgba(236,72,153,0.18),transparent_55%),radial-gradient(900px_500px_at_40%_110%,rgba(163,230,53,0.16),transparent_55%),linear-gradient(to_bottom,rgba(10,10,20,1),rgba(3,3,10,1))]"
      : "text-zinc-900 bg-[radial-gradient(1100px_600px_at_20%_-10%,rgba(34,211,238,0.16),transparent_60%),radial-gradient(900px_500px_at_90%_0%,rgba(236,72,153,0.12),transparent_55%),radial-gradient(900px_500px_at_40%_110%,rgba(163,230,53,0.10),transparent_55%),linear-gradient(to_bottom,rgba(250,250,255,1),rgba(255,255,255,1))]";

  const panel =
    theme === "dark"
      ? "border-white/10 bg-white/5 backdrop-blur"
      : "border-black/10 bg-black/5 backdrop-blur";

  const subtleText = theme === "dark" ? "text-zinc-200/70" : "text-zinc-700/70";
  const border = theme === "dark" ? "border-white/10" : "border-black/10";
  const cellBase =
    theme === "dark"
      ? "bg-white/0 border-white/10 hover:border-white/25"
      : "bg-black/0 border-black/10 hover:border-black/25";

  return (
    <main className={`min-h-screen ${shell}`}>
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Nayoung!</h1>
            <div className={`mt-2 text-sm ${subtleText}`}>{weekTitle}</div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              className={`rounded-2xl border px-4 py-2 text-sm font-semibold hover:opacity-90 ${panel}`}
              onClick={() => setAnchorDate((d) => addDays(d, -7))}
            >
              ← 지난 주
            </button>
            <button
              className={`rounded-2xl border px-4 py-2 text-sm font-semibold hover:opacity-90 ${panel}`}
              onClick={() => setAnchorDate(new Date())}
            >
              이번 주
            </button>
            <button
              className={`rounded-2xl border px-4 py-2 text-sm font-semibold hover:opacity-90 ${panel}`}
              onClick={() => setAnchorDate((d) => addDays(d, 7))}
            >
              다음 주 →
            </button>

            <button
              className={`rounded-2xl border px-4 py-2 text-sm font-semibold hover:opacity-90 ${panel}`}
              onClick={() => setTheme((t) => (t === "dark" ? "bright" : "dark"))}
            >
              {theme === "dark" ? "Bright" : "Dark"}
            </button>

            <button
              className={
                theme === "dark"
                  ? "rounded-2xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/15 shadow-[0_0_18px_rgba(255,255,255,0.12)]"
                  : "rounded-2xl border border-black/20 bg-black/5 px-4 py-2 text-sm font-semibold hover:bg-black/10 shadow-[0_0_18px_rgba(0,0,0,0.06)]"
              }
              onClick={importFromTodoist}
            >
              Todoist 가져오기
            </button>
          </div>
        </div>

        {importMsg && (
          <div className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${panel}`}>
            {importMsg}
          </div>
        )}

        <div className={`mt-8 rounded-3xl border ${panel} overflow-hidden`}>
          <div className="flex items-stretch border-b border-white/10">
            <div style={{ width: 78 }} className={`px-3 py-3 text-xs font-semibold ${subtleText}`}>
              TIME
            </div>
            <div className="flex-1 overflow-x-auto">
              <div className="flex min-w-[840px]">
                {DAY_LABELS.map((lab, i) => {
                  const d = addDays(weekStart, i);
                  return (
                    <div key={lab} className="flex-1 px-3 py-3">
                      <div className="text-sm font-semibold">
                        {lab}{" "}
                        <span className={theme === "dark" ? "text-zinc-200/60 text-xs" : "text-zinc-700/60 text-xs"}>
                          ({d.getMonth() + 1}/{d.getDate()})
                        </span>
                      </div>
                      <div className={theme === "dark" ? "text-[11px] text-zinc-200/50" : "text-[11px] text-zinc-700/50"}>

                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex">
            <div style={{ width: 78 }} className={`px-2 py-3 border-r ${border}`}>
              <div style={{ display: "flex", flexDirection: "column", gap: GAP_PX }}>
                {Array.from({ length: rowCount }).map((_, r) => {
                  const m = BASE_MIN + r * ROW_MIN;
                  const isHour = m % 60 === 0;
                  return (
                    <div
                      key={r}
                      style={{ height: CELL_PX, lineHeight: `${CELL_PX}px` }}
                      className={
                        isHour
                          ? theme === "dark"
                            ? "text-xs text-zinc-200/80"
                            : "text-xs text-zinc-800/80"
                          : theme === "dark"
                            ? "text-xs text-zinc-200/45"
                            : "text-xs text-zinc-800/45"
                      }
                    >
                      {isHour ? `${pad2(m / 60)}:00` : ""}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-x-auto">
              <div className="flex min-w-[840px] px-3 py-3 gap-6">
                {Array.from({ length: 7 }).map((_, day) => (
                  <DayGrid
                    key={day}
                    theme={theme}
                    day={day}
                    rowCount={rowCount}
                    colCount={colCount}
                    gridWidth={gridWidth}
                    gridHeight={gridHeight}
                    cellBaseClass={`${cellBase} ${border}`}
                    blocks={blocksByDay[day]}
                    cellOwner={cellOwner}
                    dragSel={dragSel}
                    setDragSel={setDragSel}
                    onCreateFromRange={(a, b) => openNewFromRange(day, a, b)}
                    onOpenBlock={(id) => setSelectedId(id)}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 모달: 투두 추가/체크 */}
        {selected && (
          <BlockModal
            theme={theme}
            block={selected}
            onClose={() => setSelectedId(null)}
            onDelete={() => {
              setBlocks((p) => p.filter((b) => b.id !== selected.id));
              setSelectedId(null);
            }}
            onSave={(patch) => {
              setBlocks((p) => p.map((b) => (b.id === selected.id ? { ...b, ...patch } : b)));
              setSelectedId(null);
            }}
          />
        )}
      </div>
    </main>
  );
}

function DayGrid(props: {
  theme: ThemeMode;
  day: number;
  rowCount: number;
  colCount: number;
  gridWidth: number;
  gridHeight: number;
  cellBaseClass: string;
  blocks: Block[];
  cellOwner: Map<string, string>;
  dragSel: DragSel;
  setDragSel: React.Dispatch<React.SetStateAction<DragSel>>;
  onCreateFromRange: (idxA: number, idxB: number) => void;
  onOpenBlock: (id: string) => void;
}) {
  const {
    theme,
    day,
    rowCount,
    colCount,
    gridWidth,
    gridHeight,
    cellBaseClass,
    blocks,
    cellOwner,
    dragSel,
    setDragSel,
    onCreateFromRange,
    onOpenBlock,
  } = props;

  const ref = useRef<HTMLDivElement | null>(null);

  function idxFromClient(clientX: number, clientY: number): number | null {
    const el = ref.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;

    const strideX = CELL_PX + GAP_PX;
    const strideY = CELL_PX + GAP_PX;

    let col = Math.floor(x / strideX);
    let row = Math.floor(y / strideY);

    col = Math.max(0, Math.min(colCount - 1, col));
    row = Math.max(0, Math.min(rowCount - 1, row));

    return row * colCount + col;
  }

  function isSelectedIdx(idx: number) {
    if (!dragSel?.active) return false;
    if (dragSel.day !== day) return false;
    const a = Math.min(dragSel.idxA, dragSel.idxB);
    const b = Math.max(dragSel.idxA, dragSel.idxB);
    return idx >= a && idx <= b;
  }

  function blockSegments(b: Block) {
    const maxIdx = rowCount * colCount - 1;
    const sIdx = Math.max(0, Math.min(maxIdx, minuteToIndex(b.startMin)));
    const eIdx = Math.max(0, Math.min(maxIdx, minuteToIndex(b.endMin) - 1));
    const start = Math.min(sIdx, eIdx);
    const end = Math.max(sIdx, eIdx);

    const { row: sr, col: sc } = indexToRowCol(start);
    const { row: er, col: ec } = indexToRowCol(end);

    const segs: Array<{ row: number; c0: number; c1: number; isFirst: boolean }> = [];
    for (let r = sr; r <= er; r++) {
      const c0 = r === sr ? sc : 0;
      const c1 = r === er ? ec : colCount - 1;
      segs.push({ row: r, c0, c1, isFirst: r === sr });
    }
    return segs;
  }

  return (
    <div style={{ width: gridWidth }} className="relative">
      {/* 배경 그리드 */}
      <div
        ref={ref}
        className="relative"
        style={{
          width: gridWidth,
          height: gridHeight,
          display: "grid",
          gridTemplateColumns: `repeat(${colCount}, ${CELL_PX}px)`,
          gridAutoRows: `${CELL_PX}px`,
          gap: `${GAP_PX}px`,
          touchAction: "none",
          userSelect: "none",
        }}
        onPointerDown={(e) => {
          const idx = idxFromClient(e.clientX, e.clientY);
          if (idx == null) return;

          const ownerId = cellOwner.get(`${day}-${idx}`);
          if (ownerId) {
            onOpenBlock(ownerId);
            return;
          }

          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          setDragSel({ active: true, day, idxA: idx, idxB: idx, pointerId: e.pointerId });
        }}
        onPointerMove={(e) => {
          if (!dragSel?.active) return;
          if (dragSel.pointerId !== e.pointerId) return;
          if (dragSel.day !== day) return;

          const idx = idxFromClient(e.clientX, e.clientY);
          if (idx == null) return;

          setDragSel((d) => (d ? { ...d, idxB: idx } : d));
        }}
        onPointerUp={(e) => {
          if (!dragSel?.active) return;
          if (dragSel.pointerId !== e.pointerId) return;
          if (dragSel.day !== day) return;

          const a = dragSel.idxA;
          const b = dragSel.idxB;
          setDragSel(null);
          onCreateFromRange(a, b);
        }}
        onPointerCancel={() => setDragSel(null)}
      >
        {Array.from({ length: rowCount }).flatMap((_, r) =>
          Array.from({ length: colCount }).map((__, c) => {
            const idx = r * colCount + c;
            const selected = isSelectedIdx(idx);
            return (
              <div
                key={`${r}-${c}`}
                className={[
                  "rounded-[6px] border transition",
                  cellBaseClass,
                  selected ? (theme === "dark" ? "ring-2 ring-white/40" : "ring-2 ring-black/25") : "",
                ].join(" ")}
              />
            );
          })
        )}
      </div>

      {/* 블록 오버레이 */}
      <div className="pointer-events-none absolute inset-0">
        {blocks.map((b) => {
          const segs = blockSegments(b);
          const style = b.source === "todoist" ? TODOIST_STYLE : LOCAL_STYLES[b.colorKey];
          const done = (b.todos ?? []).filter((t) => t.done).length;
          const total = (b.todos ?? []).length;

          return (
            <React.Fragment key={b.id}>
              {segs.map((s, i) => {
                const x = s.c0 * (CELL_PX + GAP_PX);
                const y = s.row * (CELL_PX + GAP_PX);
                const cells = s.c1 - s.c0 + 1;
                const w = cells * CELL_PX + (cells - 1) * GAP_PX;
                const h = CELL_PX;

                return (
                  <button
                    key={`${b.id}-${i}`}
                    className={[
                      "pointer-events-auto absolute rounded-[6px] border",
                      style.fill,
                      b.source === "todoist" ? "border-dashed" : "border-solid",
                    ].join(" ")}
                    style={{ left: x, top: y, width: w, height: h }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onOpenBlock(b.id);
                    }}
                    title={`${minToHHMM(b.startMin)}~${minToHHMM(b.endMin)} · ${b.title}`}
                  >
                    {s.isFirst && (
                      <div className={`absolute inset-0 flex flex-col items-center justify-center leading-none ${style.text}`}>
                        <div className="text-[10px] font-semibold">{first3Chars(b.title)}</div>
                        {total > 0 && <div className="mt-[1px] text-[9px] opacity-80">{done}/{total}</div>}
                      </div>
                    )}
                  </button>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

function BlockModal(props: {
  theme: ThemeMode;
  block: Block;
  onClose: () => void;
  onDelete: () => void;
  onSave: (patch: Partial<Block>) => void;
}) {
  const { theme, block, onClose, onDelete, onSave } = props;

  const [title, setTitle] = useState(block.title ?? "");
  const [start, setStart] = useState(minToHHMM(block.startMin));
  const [end, setEnd] = useState(minToHHMM(block.endMin));
  const [todos, setTodos] = useState<TodoItem[]>(block.todos ?? []);
  const [newTodo, setNewTodo] = useState("");

  const panel =
    theme === "dark"
      ? "border-white/10 bg-white/5 backdrop-blur text-zinc-50"
      : "border-black/10 bg-black/5 backdrop-blur text-zinc-900";

  const locked = block.source === "todoist";

  function addTodo() {
    const t = newTodo.trim();
    if (!t) return;
    setTodos((p) => [...p, { id: uid(), text: t, done: false }]);
    setNewTodo("");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-6">
      <div className={`w-full max-w-lg rounded-3xl border p-6 shadow-xl ${panel}`}>
        <div className="flex items-center justify-between">
          <div className="text-lg font-semibold">{locked ? "Todoist 블록" : "블록"}</div>
          <button className={`rounded-xl border px-3 py-1 text-sm hover:opacity-90 ${panel}`} onClick={onClose}>
            닫기
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <div className="text-sm font-semibold">제목</div>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={locked}
              className={`mt-2 w-full rounded-2xl border px-4 py-3 text-sm outline-none disabled:opacity-60 ${panel}`}
              placeholder="블록 이름"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-sm font-semibold">시작</div>
              <input
                type="time"
                step={CELL_MIN * 60}
                value={start}
                onChange={(e) => setStart(e.target.value)}
                disabled={locked}
                className={`mt-2 w-full rounded-2xl border px-3 py-3 text-sm outline-none disabled:opacity-60 ${panel}`}
              />
            </div>
            <div>
              <div className="text-sm font-semibold">끝</div>
              <input
                type="time"
                step={CELL_MIN * 60}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                disabled={locked}
                className={`mt-2 w-full rounded-2xl border px-3 py-3 text-sm outline-none disabled:opacity-60 ${panel}`}
              />
            </div>
          </div>

          <div className={`rounded-2xl border p-4 ${panel}`}>
            <div className="text-sm font-semibold">체크리스트</div>

            <div className="mt-3 flex gap-2">
              <input
                value={newTodo}
                onChange={(e) => setNewTodo(e.target.value)}
                className={`flex-1 rounded-2xl border px-3 py-2 text-sm outline-none ${panel}`}
                placeholder="투두 추가..."
                onKeyDown={(e) => {
                  if (e.key === "Enter") addTodo();
                }}
              />
              <button
                onClick={addTodo}
                className={theme === "dark" ? "rounded-2xl bg-white/90 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-white" : "rounded-2xl bg-black/90 px-4 py-2 text-sm font-semibold text-white hover:bg-black"}
              >
                추가
              </button>
            </div>

            <div className="mt-3 space-y-2">
              {todos.length === 0 && <div className="text-xs opacity-70">아직 없음.</div>}
              {todos.map((t) => (
                <div key={t.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={t.done}
                    onChange={() => setTodos((p) => p.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))}
                    className="h-4 w-4 accent-cyan-300"
                  />
                  <div className={`flex-1 text-sm ${t.done ? "line-through opacity-60" : ""}`}>{t.text}</div>
                  <button
                    className={`rounded-xl border px-2 py-1 text-xs hover:opacity-90 ${panel}`}
                    onClick={() => setTodos((p) => p.filter((x) => x.id !== t.id))}
                  >
                    삭제
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between gap-2">
          <button
            className={theme === "dark" ? "rounded-2xl border border-red-300/30 bg-red-200/10 px-4 py-2 text-sm font-semibold text-red-50 hover:bg-red-200/15" : "rounded-2xl border border-red-900/20 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-500/15"}
            onClick={onDelete}
          >
            삭제
          </button>

          <div className="flex gap-2">
            <button className={`rounded-2xl border px-4 py-2 text-sm font-semibold hover:opacity-90 ${panel}`} onClick={onClose}>
              취소
            </button>
            <button
              className={theme === "dark" ? "rounded-2xl bg-white/90 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-white" : "rounded-2xl bg-black/90 px-4 py-2 text-sm font-semibold text-white hover:bg-black"}
              onClick={() => {
                const s = snap5(hhmmToMin(start));
                const eRaw = snap5(hhmmToMin(end));
                const e = Math.max(s + MIN_BLOCK_MIN, eRaw);

                onSave({
                  title: locked ? block.title : title.trim(),
                  startMin: locked ? block.startMin : s,
                  endMin: locked ? block.endMin : e,
                  todos,
                });
              }}
            >
              저장
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}