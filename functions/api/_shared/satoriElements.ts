// Objek elemen Satoriplain. Jangan pakai React.createElement:
// React 19 pakai $$typeof lain dan bikin Satori error "a is not iterable".

export type SatoriNode = Record<string, any>;

export function h(type: string, props: Record<string, any> | null, ...children: any[]): SatoriNode {
  const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
  // Satori menganggap children array sebagai "more than one child", jadi array
  // hanya dipakai kalau benar-benar > 1 node.
  const normalized = flat.length === 0 ? undefined : flat.length === 1 ? flat[0] : flat;
  return {
    type,
    props: {
      ...(props || {}),
      ...(normalized === undefined ? {} : { children: normalized }),
    },
  };
}
