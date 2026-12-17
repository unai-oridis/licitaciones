// Fuente TED (Diario Oficial de la Unión Europea): anuncios de licitación de organismos españoles.
// API pública y gratuita, sin clave: https://api.ted.europa.eu (datos © Unión Europea, licencia CC BY 4.0).
//
// Sirve de respaldo: los contratos que también están en la Plataforma de Contratación o en las plataformas
// autonómicas NO se duplican (se reconocen por el enlace, el expediente y el organismo). Si la Plataforma
// se cae unos días, las licitaciones grandes siguen llegando por aquí; cuando vuelve, se quedan las suyas.

import { provinciaDesdeNuts, provinciaDesdeCP, provinciaEnNuts } from './territorio.mjs';

const API = 'https://api.ted.europa.eu/v3/notices/search';
const POR_PAGINA = 250;
const MAX_PAGINAS = 60;
export const DIAS_INICIALES_TED = 60;

const CAMPOS_LICITACION = [
  'publication-number', 'notice-type', 'publication-date', 'procedure-identifier', 'internal-identifier-proc',
  'title-proc', 'notice-title', 'buyer-name', 'buyer-city', 'buyer-post-code', 'classification-cpv',
  'deadline-receipt-tender-date-lot', 'deadline-receipt-tender-time-lot', 'estimated-value-proc', 'estimated-value-lot',
  'place-of-performance-subdiv-lot', 'place-of-performance-city-lot', 'place-of-performance-post-code-lot',
  'document-url-lot', 'submission-url-lot', 'contract-nature-main-proc', 'procedure-type',
];
const CAMPOS_RESULTADO = ['publication-number', 'publication-date', 'procedure-identifier', 'winner-name', 'tender-value', 'winner-selection-status'];

const TIPO = { supplies: '1', services: '2', works: '3' };
const PROC = { open: '1', restricted: '2', 'neg-w-call': '10', 'neg-wo-call': '4', 'comp-dial': '5', innovation: '8' };

const espera = (t) => new Promise((r) => setTimeout(r, t));
const lista = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
// Texto multilingüe de TED: { spa: [...] } o { spa: '...' }. Se prefiere español.
const textoDe = (v) => {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return String(v[0] || '');
  const k = v.spa ? 'spa' : v.mul ? 'mul' : Object.keys(v)[0];
  return k ? String(lista(v[k])[0] || '') : '';
};
const fechaDe = (v) => String(v || '').slice(0, 10); // "2027-01-13+01:00" → "2027-01-13"
const numero = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };
const ymd = (iso) => iso.slice(0, 10).replace(/-/g, '');

async function buscar(query, fields, log) {
  const avisos = [];
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    let j = null;
    for (let intento = 1; intento <= 4 && !j; intento++) {
      try {
        const r = await fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, fields, limit: POR_PAGINA, page: pagina, scope: 'ALL', paginationMode: 'PAGE_NUMBER' }),
          signal: AbortSignal.timeout(60000),
        });
        if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
        const cuerpo = await r.json();
        if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}: ${String(cuerpo.message || '').slice(0, 150)}`), { definitivo: true });
        j = cuerpo;
      } catch (e) {
        if (e.definitivo || intento === 4) throw e;
        log(`  TED: ${e.message}, reintento ${intento}`);
        await espera(3000 * intento);
      }
    }
    const notices = j.notices || [];
    avisos.push(...notices);
    if (notices.length < POR_PAGINA) break;
    await espera(400);
  }
  return avisos;
}

function provinciaTED(n) {
  const nuts = lista(n['place-of-performance-subdiv-lot']);
  let amplio = null;
  for (const c of nuts) {
    const p = provinciaDesdeNuts(c);
    if (p && p !== '00') return p;
    if (p && !amplio) amplio = c;
  }
  for (const z of lista(n['place-of-performance-post-code-lot'])) { const p = provinciaDesdeCP(z); if (p) return p; }
  const sede = provinciaDesdeCP(lista(n['buyer-post-code'])[0]);
  if (amplio) return provinciaEnNuts(sede, amplio) ? sede : '00';
  return sede || '99';
}

// Enlace al anuncio: el de la Plataforma si lo trae (va directo a la licitación); si no, la ficha en TED,
// porque las plataformas autonómicas suelen indicar solo la portada o el perfil del organismo.
function enlace(n) {
  for (const u of [...lista(n['document-url-lot']), ...lista(n['submission-url-lot'])]) {
    const s = String(u || '').trim();
    if (/^https?:\/\/[^/]*contrataciondelestado\.es\/.*idEvl=/i.test(s)) return s;
  }
  return `https://ted.europa.eu/es/notice/-/detail/${n['publication-number']}`;
}
const sinDato = (s) => /^(no consta|n\/?a|-+|desconocid[oa])$/i.test(String(s || '').trim());

// Convierte un anuncio de TED al formato de la web. Devuelve { id, item } o null.
export function leerAvisoTED(n) {
  const pid = String(n['procedure-identifier'] || n['publication-number'] || '').replace(/[^0-9A-Za-z]/g, '');
  if (!pid) return null;
  let t = textoDe(n['title-proc']);
  if (!t) t = textoDe(n['notice-title']).split(' – ').slice(2).join(' – ') || textoDe(n['notice-title']);
  // Plazo: el más temprano de los lotes, con su hora
  const fechas = lista(n['deadline-receipt-tender-date-lot']).map(fechaDe);
  const horas = lista(n['deadline-receipt-tender-time-lot']);
  let f = null;
  fechas.forEach((d, k) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const v = `${d}T${String(horas[k] || horas[0] || '23:59').slice(0, 5)}`;
    if (!f || v < f) f = v;
  });
  const lotes = lista(n['estimated-value-lot']).map(numero).filter((x) => x != null);
  const i = numero(n['estimated-value-proc']) ?? (lotes.length ? Math.round(lotes.reduce((a, b) => a + b, 0) * 100) / 100 : null);
  const c = [...new Set(lista(n['classification-cpv']).map((x) => String(x).replace(/\D/g, '').slice(0, 8)).filter((x) => x.length === 8))];
  const a = fechaDe(n['publication-date']);
  const item = {
    t: t.replace(/\s+/g, ' ').trim(),
    o: textoDe(n['buyer-name']).trim(),
    e: String(n['internal-identifier-proc'] || '').trim(),
    p: provinciaTED(n),
    c,
    i,
    f,
    tc: TIPO[n['contract-nature-main-proc']] || '',
    pr: PROC[n['procedure-type']] || '11',
    u: enlace(n),
    fu: 'T',
    tn: n['publication-number'],
    a,
    s: 'PUB',
  };
  const m = sinDato(lista(n['place-of-performance-city-lot'])[0]) ? '' : String(lista(n['place-of-performance-city-lot'])[0] || '').trim().slice(0, 80);
  if (m) { item.m = m; const z = String(lista(n['place-of-performance-post-code-lot'])[0] || ''); if (/^\d{5}$/.test(z)) item.mz = z; }
  const om = sinDato(textoDe(n['buyer-city'])) ? '' : textoDe(n['buyer-city']).trim().slice(0, 80);
  if (om) { item.om = om; const z = String(lista(n['buyer-post-code'])[0] || ''); if (/^\d{5}$/.test(z)) item.oz = z; }
  return { id: `TED/${pid}`, item };
}

// ---------- duplicados ----------

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const idEvl = (u) => { const m = String(u || '').match(/idEvl=([^&#]+)/); try { return m ? decodeURIComponent(m[1]) : ''; } catch { return m ? m[1] : ''; } };
const uuid = (u) => (String(u || '').toLowerCase().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/) || [''])[0];

// Claves con las que una misma licitación se reconoce en distintas fuentes.
export function clavesDe(x, urls = [x.u]) {
  const k = [];
  for (const u of urls) {
    const ev = idEvl(u); if (ev) k.push(`ev:${ev}`);
    const id = uuid(u); if (id) k.push(`uu:${id}`);
  }
  const e = norm(x.e);
  if (e.length >= 3) {
    if (x.o) k.push(`eo:${e}|${norm(x.o)}`);
    if (e.length >= 6 && x.f) k.push(`ef:${e}|${String(x.f).slice(0, 10)}`);
    if (e.length >= 9 && x.p && x.p !== '00' && x.p !== '99') k.push(`ep:${e}|${x.p}`);
  }
  // Mismo título y mismo plazo (TED no siempre trae el expediente, y el organismo puede venir en otro idioma)
  const t = norm(x.t).slice(0, 70);
  if (t.length >= 35 && x.f) k.push(`tf:${t}|${String(x.f).slice(0, 10)}`);
  return k;
}

export function indiceDuplicados(items) {
  const idx = new Map();
  for (const x of items) if (x.fu !== 'T') for (const k of clavesDe(x)) if (!idx.has(k)) idx.set(k, x);
  return idx;
}

// ---------- lectura ----------

// Devuelve { licitaciones: [{id, item, urls}], resultados: [aviso], hasta }
export async function leerTED({ desde, log }) {
  const d = ymd(desde);
  log(`TED (Unión Europea): leyendo anuncios desde ${desde.slice(0, 10)}`);
  const avisos = await buscar(
    `buyer-country=ESP AND notice-type IN (cn-standard cn-social cn-desg pin-cfc-standard pin-cfc-social) AND publication-date>=${d}`,
    CAMPOS_LICITACION, log,
  );
  const resultados = await buscar(
    `buyer-country=ESP AND notice-type IN (can-standard can-social can-desg) AND publication-date>=${d}`,
    CAMPOS_RESULTADO, log,
  );
  let hasta = '';
  const licitaciones = [];
  // De más antiguo a más nuevo: si un procedimiento tiene varios anuncios (correcciones), gana el último.
  avisos.sort((a, b) => fechaDe(a['publication-date']).localeCompare(fechaDe(b['publication-date'])));
  for (const n of avisos) {
    const leida = leerAvisoTED(n);
    if (!leida) continue;
    if (leida.item.a > hasta) hasta = leida.item.a;
    licitaciones.push({ ...leida, urls: [...lista(n['document-url-lot']), ...lista(n['submission-url-lot'])] });
  }
  for (const r of resultados) { const a = fechaDe(r['publication-date']); if (a > hasta) hasta = a; }
  return { licitaciones, resultados, hasta };
}

// Resultado de adjudicación de TED aplicado a una licitación que solo tenemos por TED.
export function aplicarResultado(x, r) {
  const w = r['winner-name'];
  const nombres = (w && typeof w === 'object' && !Array.isArray(w) ? lista(w.spa || w[Object.keys(w)[0]]) : lista(w))
    .map((s) => String(s || '').trim()).filter(Boolean);
  const importes = lista(r['tender-value']).map(numero);
  const fa = fechaDe(r['publication-date']);
  x.s = 'ADJ';
  x.a = fa > (x.a || '') ? fa : x.a;
  x.fa = fa;
  if (nombres.length) {
    x.rc = '8';
    x.ad = nombres.slice(0, 5).map((nombre, k) => [nombre, importes[k] ?? null, null]);
    x.nad = nombres.length;
  } else {
    x.rc = '7'; // sin adjudicatario: desierta o no adjudicada
    delete x.ad; delete x.nad;
  }
}
