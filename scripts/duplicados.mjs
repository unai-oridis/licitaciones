// Detección de una misma licitación publicada en varias fuentes.
//
// Fuentes (campo fu): E = Plataforma del Estado, A = plataformas agregadas, T = TED (UE), K = Euskadi (KontratazioA),
// C = Cataluña (contractaciopublica.cat), B = BOE.
// Si una licitación está en varias, se queda la de la fuente más completa y actual (RANGO) y se conserva la
// primera vez que la vimos (vt, fp), para que las alertas no avisen dos veces.

const RANGO = { K: 3, C: 3, E: 2, A: 2, T: 1, B: 1 };
// Fuentes de respaldo: no traen el enlace del anuncio en todas, así que se comparan también por sus datos
const RESPALDO = new Set(['T', 'B']);
const rango = (x) => RANGO[x.fu] ?? 2;

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const idEvl = (u) => { const m = String(u || '').match(/idEvl=([^&#]+)/); try { return m ? decodeURIComponent(m[1]) : ''; } catch { return m ? m[1] : ''; } };
const uuid = (u) => (String(u || '').toLowerCase().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/) || [''])[0];
const expEuskadi = (u) => (String(u || '').toLowerCase().match(/anuncio_contratacion\/(exp[a-z0-9]+)/) || [])[1] || '';

// Claves por enlace (seguras: identifican el anuncio exacto)
function clavesEnlace(urls) {
  const k = [];
  for (const u of urls) {
    const ev = idEvl(u); if (ev) k.push(`ev:${ev}`);
    const id = uuid(u); if (id) k.push(`uu:${id}`);
    const ex = expEuskadi(u); if (ex) k.push(`ek:${ex}`);
  }
  return k;
}

// Claves por datos (expediente, organismo, plazo, título): para TED, que no siempre trae el enlace del anuncio.
function clavesDatos(x) {
  const k = [];
  const e = norm(x.e);
  if (e.length >= 3) {
    if (x.o) k.push(`eo:${e}|${norm(x.o)}`);
    if (e.length >= 6 && x.f) k.push(`ef:${e}|${String(x.f).slice(0, 10)}`);
    if (e.length >= 9 && x.p && x.p !== '00' && x.p !== '99') k.push(`ep:${e}|${x.p}`);
  }
  const t = norm(x.t).slice(0, 70);
  if (t.length >= 35 && x.f) k.push(`tf:${t}|${String(x.f).slice(0, 10)}`);
  return k;
}

export function clavesDe(x, urls = [x.u]) {
  return [...clavesEnlace(urls), ...clavesDatos(x)];
}

// Índice de las licitaciones que no son de fuentes de respaldo (TED, BOE), para descartar sus anuncios repetidos al leerlos.
export function indiceDuplicados(items) {
  const idx = new Map();
  for (const x of items) if (!RESPALDO.has(x.fu)) for (const k of clavesDe(x)) if (!idx.has(k)) idx.set(k, x);
  return idx;
}

// ¿Pueden considerarse la misma? Entre fuentes distintas siempre por enlace; por datos solo si una es de TED.
// Dos de la Plataforma nunca se fusionan entre sí (puede ser una licitación relanzada con el mismo expediente).
function compatibles(a, b, tipo) {
  if (a.fu === b.fu) return false;
  if (rango(a) === 2 && rango(b) === 2) return false;
  return tipo === 'enlace' || RESPALDO.has(a.fu) || RESPALDO.has(b.fu);
}

// Quita duplicados entre fuentes. Devuelve cuántas se han quitado.
export function fusionarDuplicados(porId) {
  const items = [...porId.values()].sort((a, b) => rango(b) - rango(a) || (a.id < b.id ? -1 : 1));
  const idx = new Map(); // clave → { x, tipo }
  let quitadas = 0;
  for (const x of items) {
    const enlace = clavesEnlace([x.u]).map((k) => [k, 'enlace']);
    const datos = clavesDatos(x).map((k) => [k, 'datos']);
    let otra = null;
    for (const [k, tipo] of [...enlace, ...datos]) {
      const h = idx.get(k);
      if (h && h.x !== x && compatibles(h.x, x, tipo)) { otra = h.x; break; }
    }
    if (otra) {
      if (x.vt && (!otra.vt || x.vt < otra.vt)) otra.vt = x.vt;
      if (x.fp && (!otra.fp || x.fp < otra.fp)) otra.fp = x.fp;
      porId.delete(x.id);
      quitadas++;
      continue;
    }
    for (const [k, tipo] of [...enlace, ...datos]) if (!idx.has(k)) idx.set(k, { x, tipo });
  }
  return quitadas;
}
