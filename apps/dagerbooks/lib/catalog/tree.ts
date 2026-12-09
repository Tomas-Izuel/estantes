import type { ExplorerNode } from "@/lib/state/explorer";
import { REC_ORDER } from "@/lib/design/recommendation";

/**
 * Vista Árbol: el catálogo como árbol de decisiones, sin Km 0. Cada línea abre con los libros que no
 * tienen un prerrequisito dentro de ella; cada libro se ramifica en lo que desbloquea (`leadsTo`).
 * Un libro pertenece a la línea de su tema primario. Puro y determinista.
 */
export interface DecisionTree {
  /** Libros con los que arranca cada línea, en orden de lectura sugerido. */
  entries: ReadonlyMap<string, readonly string[]>;
  /** Lo que desbloquea cada libro, en el mismo orden. */
  next: ReadonlyMap<string, readonly string[]>;
  /** Cantidad de libros por línea. */
  size: ReadonlyMap<string, number>;
  /** Camino desde la entrada de su línea hasta el libro (incluido). */
  chainTo(id: string): string[];
}

export function buildDecisionTree(nodes: readonly ExplorerNode[], entryIds: ReadonlySet<string>): DecisionTree {
  const books = nodes.filter((n) => n.topics.length > 0);
  const byId = new Map(books.map((n) => [n.id, n]));
  const line = (id: string) => byId.get(id)?.topics[0];

  const parents = new Map<string, string[]>();
  for (const n of books)
    for (const to of n.leadsTo ?? []) if (byId.has(to)) parents.set(to, [...(parents.get(to) ?? []), n.id]);

  // Cuánto se abre cada rama: desempata a favor de los libros que llevan más lejos.
  const reachMemo = new Map<string, number>();
  const reach = (id: string): number => {
    const known = reachMemo.get(id);
    if (known !== undefined) return known;
    const seen = new Set<string>();
    const stack = [...(byId.get(id)?.leadsTo ?? [])];
    while (stack.length) {
      const c = stack.pop()!;
      if (seen.has(c) || !byId.has(c)) continue;
      seen.add(c);
      stack.push(...(byId.get(c)?.leadsTo ?? []));
    }
    reachMemo.set(id, seen.size);
    return seen.size;
  };
  const order = (a: string, b: string) => {
    const x = byId.get(a)!;
    const y = byId.get(b)!;
    return (
      Number(entryIds.has(b)) - Number(entryIds.has(a)) ||
      REC_ORDER.indexOf(x.recommendation) - REC_ORDER.indexOf(y.recommendation) ||
      reach(b) - reach(a) ||
      x.level - y.level ||
      a.localeCompare(b)
    );
  };

  const inLineParents = (id: string) => (parents.get(id) ?? []).filter((p) => line(p) === line(id)).sort(order);

  const entries = new Map<string, string[]>();
  const size = new Map<string, number>();
  for (const n of books) {
    const t = n.topics[0];
    size.set(t, (size.get(t) ?? 0) + 1);
    if (inLineParents(n.id).length === 0) entries.set(t, [...(entries.get(t) ?? []), n.id]);
  }
  for (const list of entries.values()) list.sort(order);

  const next = new Map<string, string[]>();
  for (const n of books) next.set(n.id, (n.leadsTo ?? []).filter((id) => byId.has(id)).sort(order));

  // `leadsTo` siempre sube de nivel (invariante del build), así que la subida termina.
  const chainTo = (id: string) => {
    if (!byId.has(id)) return [];
    const chain = [id];
    for (let p = inLineParents(id)[0]; p; p = inLineParents(p)[0]) chain.unshift(p);
    return chain;
  };

  return { entries, next, size, chainTo };
}
