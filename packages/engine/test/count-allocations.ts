export interface Allocs {
  typed: number;
  collections: number;
  views: number;
}

/**
 * Cuenta lo que se crea dentro de `fn`: arrays tipados (`new Float32Array`…,
 * vía el global, que es como los resuelve el código del motor), `Map`/`Set`, y
 * las vistas/cortes de `subarray`/`slice` (el patrón del test 008).
 */
export function countAllocations(fn: () => void): Allocs {
  const rec: Allocs = { typed: 0, collections: 0, views: 0 };
  const g = globalThis as unknown as Record<string, unknown>;
  const typedNames = ['Float32Array', 'Float64Array', 'Int32Array', 'Uint8Array', 'Uint16Array'] as const;
  const collectionNames = ['Map', 'Set'] as const;
  const originals = new Map<string, unknown>();
  let inside = false;
  const wrap = (name: string, kind: keyof Allocs): void => {
    const Orig = g[name] as new (...args: unknown[]) => object;
    originals.set(name, Orig);
    g[name] = new Proxy(Orig, {
      construct(target, args, newTarget) {
        if (inside) rec[kind]++;
        return Reflect.construct(target, args, newTarget);
      },
    });
  };
  for (const n of typedNames) wrap(n, 'typed');
  for (const n of collectionNames) wrap(n, 'collections');
  const proto = (originals.get('Float32Array') as typeof Float32Array).prototype;
  const sub = proto.subarray;
  const slc = proto.slice;
  proto.subarray = function (this: Float32Array, ...a: [number?, number?]) {
    if (inside) rec.views++;
    return sub.apply(this, a);
  } as typeof sub;
  proto.slice = function (this: Float32Array, ...a: [number?, number?]) {
    if (inside) rec.views++;
    return slc.apply(this, a);
  } as typeof slc;
  try {
    inside = true;
    fn();
  } finally {
    inside = false;
    for (const [name, orig] of originals) g[name] = orig;
    proto.subarray = sub;
    proto.slice = slc;
  }
  return rec;
}
