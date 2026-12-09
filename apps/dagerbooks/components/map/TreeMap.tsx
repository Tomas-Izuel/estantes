"use client";

import { type CSSProperties, type ReactNode, forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { LineDisc } from "@/components/ui/LineDisc";
import type { Recommendation } from "@/lib/catalog/schema";
import { buildDecisionTree } from "@/lib/catalog/tree";
import { REC_DOT } from "@/lib/design/recommendation";
import { LEVEL_LABELS } from "@/lib/labels";
import type { Density } from "@/lib/density";
import type { ExplorerNode, Selection } from "@/lib/state/explorer";
import type { MapHandle, MapLine, MapNodeMeta } from "./types";
import styles from "./TreeMap.module.css";

export interface TreeMapProps {
  nodes: readonly MapNodeMeta[];
  explorerNodes: readonly ExplorerNode[];
  lines: readonly MapLine[];
  activeTopic: string | null;
  selection: Selection | null;
  /** Niveles de recomendación activos: los demás se atenúan. */
  activeRecs: readonly Recommendation[];
  recLabels: Record<Recommendation, { label: string; description: string }>;
  read: ReadonlySet<string>;
  onSelect(id: string | null): void;
  onTopic(topicId: string | null): void;
  insets?: { right?: number; bottom?: number };
  safe?: { top?: number; right?: number };
  density: Density;
}

/** Lo abierto del árbol: una línea y, dentro de ella, el camino de libros elegidos. */
interface OpenPath {
  line: string | null;
  ids: string[];
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Mismo factor que `--density-k` en tokens.css: separa las columnas. */
const DENSITY_K: Record<Density, number> = { compacta: 1, media: 1.25, aireada: 1.5 };
/** Anchos de columna en px, iguales a TreeMap.module.css (escritorio / teléfono). */
const COL = { wide: { root: 128, line: 432, book: 256 }, narrow: { root: 112, line: 240, book: 216 } };

/**
 * Vista Árbol: el mapa como árbol de decisiones, sin Km 0. La raíz pregunta de qué querés leer;
 * cada línea es una rama, se abre en los libros con los que arranca y cada libro en lo que desbloquea.
 * Solo queda abierta la rama del camino elegido: el resto del árbol se lee a un tercio de tinta.
 */
export const TreeMap = forwardRef<MapHandle, TreeMapProps>(function TreeMap(
  { nodes, explorerNodes, lines, activeTopic, selection, activeRecs, recLabels, read, onSelect, onTopic, insets, safe, density },
  ref,
) {
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const tree = useMemo(
    () => buildDecisionTree(explorerNodes, new Set(nodes.filter((n) => n.entry).map((n) => n.id))),
    [explorerNodes, nodes],
  );
  const lineById = useMemo(() => new Map(lines.map((l) => [l.topicId, l])), [lines]);
  const recOf = useMemo(() => new Map(explorerNodes.map((n) => [n.id, n.recommendation])), [explorerNodes]);
  const selectedId = selection?.id ?? null;

  const [open, setOpen] = useState<OpenPath>(() =>
    selectedId
      ? { line: byId.get(selectedId)?.topicId ?? null, ids: tree.chainTo(selectedId) }
      : { line: activeTopic, ids: [] },
  );
  // Lo que llega de afuera (búsqueda, panel, cartelera) abre el árbol hasta ahí; lo que sale de un
  // click en el árbol ya está abierto. Cerrar el panel deja la rama como estaba.
  const [seen, setSeen] = useState({ selectedId, activeTopic });
  if (seen.selectedId !== selectedId || seen.activeTopic !== activeTopic) {
    setSeen({ selectedId, activeTopic });
    let nextOpen = open;
    if (selectedId && selectedId !== seen.selectedId && open.ids.at(-1) !== selectedId) {
      nextOpen = { line: byId.get(selectedId)?.topicId ?? null, ids: tree.chainTo(selectedId) };
    } else if (activeTopic !== seen.activeTopic && activeTopic !== open.line && !(selectedId && open.ids.at(-1) === selectedId)) {
      nextOpen = { line: activeTopic, ids: [] };
    }
    if (nextOpen !== open) setOpen(nextOpen);
  }

  const scrollerRef = useRef<HTMLDivElement>(null);
  const find = (id: string) => scrollerRef.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`);
  // Solo mueve el árbol: scrollIntoView también correría el escenario y el cartel.
  const reveal = (el: HTMLElement | null | undefined, center = false) => {
    const sc = scrollerRef.current;
    if (!sc || !el) return;
    const a = sc.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const cs = getComputedStyle(sc);
    const pad = (p: string) => parseFloat(cs.getPropertyValue(p)) || 0;
    const axis = (lo: number, hi: number, size: number, aLo: number, aHi: number, pLo: number, pHi: number) =>
      center
        ? lo + size / 2 - (aLo + aHi) / 2
        : lo < aLo + pLo
          ? lo - aLo - pLo
          : hi > aHi - pHi
            ? Math.min(hi - aHi + pHi, lo - aLo - pLo)
            : 0;
    sc.scrollBy({
      left: axis(b.left, b.right, b.width, a.left, a.right, pad("scroll-padding-left"), pad("scroll-padding-right")),
      top: axis(b.top, b.bottom, b.height, a.top, a.bottom, pad("scroll-padding-top"), pad("scroll-padding-bottom")),
      behavior: reducedMotion() ? "auto" : "smooth",
    });
  };
  useImperativeHandle(
    ref,
    () => ({
      // El árbol no tiene cámara: se recorre con scroll. Zoom no aplica (los controles no se muestran).
      zoomIn() {},
      zoomOut() {},
      reset() {
        scrollerRef.current?.scrollTo({ left: 0, top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
      },
      centerOn(id) {
        reveal(find(id), true);
      },
      fitTo(ids) {
        if (ids[0]) reveal(find(ids[0]), true);
      },
    }),
    [],
  );

  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const top = safe?.top ?? 0;
  const right = (insets?.right ?? 0) + (safe?.right ?? 0);

  // El camino como niveles: 0 = la pregunta, 1 = la línea, 2… = los libros elegidos.
  const tipLevel = open.line ? 1 + open.ids.length : 0;
  const optionsAt = (level: number): readonly string[] =>
    level === 0
      ? lines.map((l) => l.topicId)
      : level === 1
        ? (tree.entries.get(open.line ?? "") ?? [])
        : (tree.next.get(open.ids[level - 2]) ?? []);

  // Lo que no entra a lo ancho se pliega en el riel de arriba: nunca un cartel cortado a mitad de palabra.
  const narrow = width > 0 && width < 900;
  const col = narrow ? COL.narrow : COL.wide;
  const gap = 32 * DENSITY_K[density];
  const avail = width - (narrow ? 16 : 32) - (right + (narrow ? 16 : 32));
  const nodeW = (level: number) => (level === 0 ? col.root : level === 1 ? col.line : col.book);
  const optionsW = (level: number) => (optionsAt(level).length ? 2 * gap + (level === 0 ? col.line : col.book) : 0);
  const lastStart = optionsAt(tipLevel).length ? tipLevel + 1 : tipLevel;
  let start = 0;
  if (width > 0) {
    const need = (s: number) => (s <= tipLevel ? nodeW(s) : col.root) + Array.from({ length: tipLevel - Math.min(s, tipLevel) + 1 }, (_, i) => optionsW(Math.min(s, tipLevel) + i)).reduce((a, b) => a + b, 0);
    while (start < lastStart && need(start) > avail) start++;
  }

  // La rama recién abierta entra en pantalla, ya con el panel y el cartel en su lugar.
  const tip = open.ids.at(-1) ?? open.line;
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    // Si la columna lleva su pregunta, entra entera desde la pregunta; si no, desde la rama.
    const target = tip
      ? (el.querySelector<HTMLElement>("[data-tip-head]") ??
        el.querySelector<HTMLElement>(`[data-branch-of="${CSS.escape(tip)}"]`) ??
        find(tip))
      : null;
    if (target) reveal(target);
    else el.scrollTo({ left: 0 });
  }, [tip, start, top, right]);

  function stepBack(level: number) {
    if (level === 0) {
      setOpen({ line: null, ids: [] });
      onTopic(null);
    } else if (level === 1) {
      setOpen({ ...open, ids: [] });
    } else {
      const id = open.ids[level - 2];
      setOpen({ ...open, ids: open.ids.slice(0, level - 1) });
      if (selectedId !== id) onSelect(id);
    }
  }

  function pickLine(topicId: string) {
    if (open.line === topicId) {
      setOpen({ line: null, ids: [] });
      onTopic(null);
      return;
    }
    setOpen({ line: topicId, ids: [] });
    onTopic(topicId);
  }

  function pickBook(id: string, depth: number) {
    const isTip = open.ids.length === depth + 1 && open.ids[depth] === id;
    if (isTip && selectedId === id) {
      setOpen({ ...open, ids: open.ids.slice(0, depth) });
      onSelect(null);
      return;
    }
    setOpen({ ...open, ids: [...open.ids.slice(0, depth), id] });
    onSelect(id);
  }

  const recSet = new Set(activeRecs);
  const style = {
    "--tree-top": `${top}px`,
    "--tree-right": `${right}px`,
    "--tree-bottom": `${insets?.bottom ?? 0}px`,
  } as CSSProperties;

  function lineButton(topicId: string, onPath: boolean, isTip: boolean) {
    const l = lineById.get(topicId);
    if (!l) return null;
    const size = tree.size.get(topicId) ?? 0;
    return (
      <button
        type="button"
        className={styles.line}
        data-node={topicId}
        aria-expanded={onPath}
        aria-label={`Línea ${l.letter}, ${l.name}: ${size} libros`}
        onClick={() => pickLine(topicId)}
      >
        <LineDisc letter={l.letter} color={l.color} />
        <span className={styles.text}>
          <span className={styles.lineRow}>
            <span className={styles.lineName}>{l.name}</span>
            <span className={styles.meta}>{size}</span>
          </span>
          {isTip ? <span className={styles.ask}>¿Por dónde arrancás?</span> : null}
        </span>
      </button>
    );
  }

  function bookButton(id: string, depth: number, isTip: boolean) {
    const n = byId.get(id);
    if (!n) return null;
    const line = lineById.get(n.topicId ?? "");
    const rec = recOf.get(id) ?? "interesante";
    const kids = tree.next.get(id) ?? [];
    const dot = REC_DOT[rec];
    const isRead = read.has(id);
    const crossLine = depth > 0 && n.topicId !== open.line;
    return (
      <button
        type="button"
        className={styles.book}
        data-node={id}
        data-selected={selectedId === id ? "" : undefined}
        aria-expanded={kids.length > 0 ? open.ids[depth] === id : undefined}
        aria-current={selectedId === id ? "true" : undefined}
        aria-label={[
          n.title,
          recLabels[rec].label,
          LEVEL_LABELS[n.level],
          isRead ? "leído" : null,
          kids.length ? `lleva a ${kids.length}` : "fin de rama",
        ]
          .filter(Boolean)
          .join(", ")}
        onClick={() => pickBook(id, depth)}
      >
        <svg className={styles.station} viewBox="-11 -11 22 22" aria-hidden="true">
          <circle
            r={dot.r}
            strokeWidth={dot.stroke}
            stroke={dot.muted ? "var(--fg-muted)" : "var(--ink)"}
            fill={isRead ? "var(--ink)" : "var(--bg)"}
          />
        </svg>
        <span className={styles.text}>
          <span className={styles.title}>{n.title}</span>
          <span className={styles.meta}>
            {crossLine && line ? <LineDisc letter={line.letter} color={line.color} size="sm" /> : null}
            {n.entry && depth === 0 ? <span className={styles.tag}>Acá arrancás</span> : null}
            <span>{LEVEL_LABELS[n.level]}</span>
            {kids.length ? <span>Lleva a {kids.length}</span> : null}
          </span>
          {isTip ? <span className={styles.ask}>{kids.length ? "¿Y después?" : "Fin de rama"}</span> : null}
        </span>
      </button>
    );
  }

  const inkOf = (id: string) => lineById.get(id)?.color ?? lineById.get(byId.get(id)?.topicId ?? "")?.color;

  /** Las opciones de un nivel del camino; la elegida sigue abriéndose a la derecha. */
  function options(level: number): ReactNode {
    const ids = optionsAt(level);
    if (!ids.length) return null;
    const chosen = level === 0 ? open.line : open.ids[level - 1];
    const parent = level === 0 ? null : level === 1 ? open.line! : open.ids[level - 2];
    return (
      <ul
        className={styles.branch}
        data-branch-of={parent ?? undefined}
        style={{ "--spine": parent ? inkOf(parent) : "var(--fg)" } as CSSProperties}
      >
        {ids.map((id) => {
          const onPath = chosen === id;
          const isTip = onPath && level === tipLevel - 1;
          const rec = level === 0 ? null : (recOf.get(id) ?? "interesante");
          return (
            <li
              key={id}
              className={styles.item}
              data-dim={(chosen && !onPath) || (rec && !recSet.has(rec)) ? "" : undefined}
              data-path={onPath ? "" : undefined}
              style={{ "--edge": inkOf(id), "--ink": inkOf(id) } as CSSProperties}
            >
              {level === 0 ? lineButton(id, onPath, isTip) : bookButton(id, level - 1, isTip)}
              {onPath ? options(level + 1) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  const pathIds = [null, open.line, ...open.ids];
  const railLabel = (level: number) => {
    if (level === 0) return "Líneas";
    const id = pathIds[level]!;
    return level === 1 ? (lineById.get(id)?.name ?? id) : (byId.get(id)?.title ?? id);
  };

  return (
    <div className={styles.view} style={style} data-view="arbol" data-rail={start > 0 ? "" : undefined}>
      {start > 0 ? (
        <nav className={styles.rail} aria-label="Camino elegido">
          <ol>
            {Array.from({ length: Math.min(start, tipLevel + 1) }, (_, level) => {
              const id = pathIds[level];
              const l = level === 1 && id ? lineById.get(id) : undefined;
              return (
                <li key={level} data-kind={level < 2 ? "fixed" : undefined} style={{ "--ink": id ? inkOf(id) : "var(--fg)" } as CSSProperties}>
                  <button
                    type="button"
                    className={styles.crumb}
                    aria-label={level === 0 ? "Volver a ¿De qué querés leer?" : `Volver a ${railLabel(level)}`}
                    onClick={() => stepBack(level)}
                  >
                    {l ? <LineDisc letter={l.letter} color={l.color} size="sm" /> : null}
                    {level >= 2 ? (
                      <svg className={styles.crumbStation} viewBox="-11 -11 22 22" aria-hidden="true">
                        <circle r={7} strokeWidth={3} stroke="var(--ink)" fill="var(--bg)" />
                      </svg>
                    ) : null}
                    <span>{railLabel(level)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      <div ref={scrollerRef} className={styles.scroller}>
        <div className={styles.tree} aria-label="Árbol de lecturas" role="group">
          {start === 0 ? (
            <>
              <p className={styles.root}>¿De qué querés leer?</p>
              {options(0)}
            </>
          ) : start <= tipLevel ? (
            <div className={styles.start} data-path="" style={{ "--ink": inkOf(pathIds[start]!) } as CSSProperties}>
              {start === 1
                ? lineButton(open.line!, true, tipLevel === 1)
                : bookButton(open.ids[start - 2], start - 2, tipLevel === start)}
              {options(start)}
            </div>
          ) : (
            // Lo anterior está en el riel: la pregunta de esta decisión encabeza la columna.
            <div className={styles.start} data-tip-head="" style={{ "--ink": tip ? inkOf(tip) : "var(--fg)" } as CSSProperties}>
              <p className={styles.question}>
                {tipLevel === 0 ? "¿De qué querés leer?" : tipLevel === 1 ? "¿Por dónde arrancás?" : "¿Y después?"}
              </p>
              {options(tipLevel)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
