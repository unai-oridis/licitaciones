// Fuente Cataluña: Plataforma de Serveis de Contractació Pública (contractaciopublica.cat), Generalitat de Catalunya.
// Datos abiertos de la Generalitat (analisi.transparenciacatalunya.cat, conjunto ybgg-dgi6), API Socrata sin clave.
// Licencia: Llicència oberta d'ús d'informació - Catalunya (citar la fuente).
//
// Cada fila es un lote de una publicación; se agrupan por publicación (uuid). Se leen las filas cambiadas desde
// la última vez (:updated_at) y, de esas publicaciones, todos sus lotes. Sin contratos menores.

import { provinciaDesdeNuts, provinciaDesdeCP, provinciaEnNuts } from './territorio.mjs';

const API = 'https://analisi.transparenciacatalunya.cat/resource/ybgg-dgi6.json';
const POR_PAGINA = 1000;
const MAX_PAGINAS = 60;
export const DIAS_INICIALES_CATALUNA = 30;
const SIN_MENORES = "(procediment IS NULL OR procediment != 'Contracte menor') AND fase_publicacio != 'Publicació agregada de contractes'";

const TIPO = {
  Serveis: '2', 'Contracte de serveis especials (annex IV)': '2', Subministraments: '1', Obres: '3',
  'Concessió de serveis': '22', 'Concessió de serveis especials (annex IV)': '22', "Concessió d'obres": '32',
  'Administratiu especial': '7', Privat: '8',
};
const PROC = {
  Obert: '1', 'Obert simplificat': '7', 'Obert simplificat abreujat': '7', Restringit: '2',
  'Negociat sense publicitat': '4', 'Negociat amb publicitat': '3', 'Licitació amb negociació': '10',
  'Diàleg competitiu': '5', 'Concurs de projectes': '6', "Associació per a la innovació": '8',
  'Basat en acord marc': '9', 'Adjudicacions directes no menors': '4',
};
// Orden de avance de cada fase (para quedarse con el estado de la publicación entre sus lotes)
const FASES = {
  'Alerta futura': ['PRE', 0], 'Anunci previ': ['PRE', 0], 'Consulta preliminar del mercat': ['PRE', 0],
  'Anunci de licitació': ['PUB', 1], 'Expedient en avaluació': ['EV', 2], 'Adjudicació': ['ADJ', 3],
  'Formalització': ['RES', 4], 'Execució': ['RES', 4], 'Anul·lació': ['ANUL', 5],
};
const RESULTADO = { Desert: '7', Desistiment: '5', 'Renúncia': '6' };

const espera = (t) => new Promise((r) => setTimeout(r, t));
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const minuto = (v) => (v ? String(v).slice(0, 16) : '');
const dia = (v) => (v ? String(v).slice(0, 10) : '');

async function consulta(params, log) {
  const url = `${API}?${new URLSearchParams(params)}`;
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'LicitaEmpresa/1.0 (licitaempresa.es)' }, signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 150)}`);
      return await r.json();
    } catch (e) {
      if (intento >= 3) throw e;
      log(`  Cataluña: ${e.message}, reintento ${intento}`);
      await espera(3000 * intento);
    }
  }
}

async function todas(where, log) {
  const filas = [];
  for (let p = 0; p < MAX_PAGINAS; p++) {
    const lote = await consulta({ $select: '*, :updated_at', $where: where, $order: ':updated_at, :id', $limit: String(POR_PAGINA), $offset: String(p * POR_PAGINA) }, log);
    filas.push(...lote);
    if (lote.length < POR_PAGINA) return { filas, completo: true };
    await espera(300);
  }
  return { filas, completo: false };
}

const uuidDe = (f) => String(f.id_intern || '').split('_')[0];

function provincia(filas) {
  let amplio = null;
  for (const f of filas) {
    const p = provinciaDesdeNuts(f.codi_nuts);
    if (p && p !== '00') return p;
    if (p && !amplio) amplio = f.codi_nuts;
  }
  const ine = String(filas[0].codi_ine10 || '');
  const sede = /^\d{2}/.test(ine) ? provinciaDesdeCP(`${ine.slice(0, 2)}000`) : null;
  if (amplio) return provinciaEnNuts(sede, amplio) ? sede : '00';
  return sede || '99';
}

// Junta los lotes de una publicación en una licitación
function licitacionDe(uuid, filas) {
  const f0 = filas[0];
  let estado = null;
  for (const f of filas) {
    const e = FASES[f.fase_publicacio];
    if (!e) continue;
    // Una publicación con algún lote aún en plazo sigue en plazo; si no, el lote más avanzado (anulada solo si todos)
    if (!estado || (e[0] === 'PUB') || (estado[0] !== 'PUB' && e[1] > estado[1] && e[0] !== 'ANUL')) estado = e;
  }
  if (filas.every((f) => f.fase_publicacio === 'Anul·lació')) estado = FASES['Anul·lació'];
  let s = estado ? estado[0] : 'EV';
  let rc = '';
  const ad = [];
  for (const f of filas) {
    if (f.denominacio_adjudicatari && !RESULTADO[f.resultat]) {
      ad.push([String(f.denominacio_adjudicatari).trim().slice(0, 200), num(f.import_adjudicacio_sense), num(f.ofertes_rebudes)]);
    }
  }
  if (s === 'ADJ' || s === 'RES') {
    const resultados = filas.map((f) => RESULTADO[f.resultat]).filter(Boolean);
    if (!ad.length && resultados.length) { s = 'ADJ'; rc = resultados[0]; } // desierta, desistida o renuncia
    else rc = s === 'RES' ? '9' : '8';
  }
  const plazos = filas.map((f) => minuto(f.termini_presentacio_ofertes)).filter(Boolean).sort();
  const fechas = filas.flatMap((f) => [f.data_publicacio_futura, f.data_publicacio_previ, f.data_publicacio_consulta, f.data_publicacio_anunci,
    f.data_publicacio_avaluacio, f.data_publicacio_adjudicacio, f.data_publicacio_formalitzacio, f.data_publicacio_anul, f.data_publicacio_contracte].map(dia)).filter(Boolean).sort();
  const primera = dia(f0.data_publicacio_anunci) || dia(f0.data_publicacio_previ) || dia(f0.data_publicacio_futura) || fechas[0] || dia(f0[':updated_at']);
  const lotes = filas.map((f) => num(f.pressupost_licitacio_sense)).filter((x) => x != null);
  const cpv = [...new Set(filas.map((f) => String(f.codi_cpv || '').replace(/\D/g, '').slice(0, 8)).filter((c) => c.length === 8))];
  const fa = filas.map((f) => dia(f.data_adjudicacio_contracte)).filter(Boolean).sort().pop() || '';
  const item = {
    t: String(f0.denominacio || f0.objecte_contracte || '').replace(/\s+/g, ' ').trim().slice(0, 500),
    o: String(f0.nom_organ || '').trim(),
    e: String(f0.codi_expedient || '').trim(),
    p: provincia(filas),
    c: cpv,
    i: num(f0.pressupost_licitacio_sense_1) ?? (lotes.length ? Math.round(lotes.reduce((a, b) => a + b, 0) * 100) / 100 : null),
    f: plazos[0] || null,
    tc: TIPO[f0.tipus_contracte] || '999',
    pr: PROC[f0.procediment] || '11',
    u: f0.enllac_publicacio?.url || `https://contractaciopublica.cat/ca/detall-publicacio/${uuid}`,
    fu: 'C',
    a: fechas.pop() || primera,
    s,
    ...(rc ? { rc } : {}),
    ...(f0.lloc_execucio ? { m: String(f0.lloc_execucio).trim().slice(0, 80) } : {}),
    ...(fa ? { fa } : {}),
    ...(ad.length ? { ad: ad.slice(0, 5), nad: ad.length } : {}),
  };
  return { id: `CAT/${uuid}`, item, primera };
}

// Devuelve { licitaciones: [{ id, item, primera }], hasta, completo, filas }
export async function leerCataluna({ desde, primeraVez, log }) {
  log(`Cataluña (contractaciopublica.cat): leyendo cambios desde ${desde.slice(0, 16)}${primeraVez ? ' y todas las abiertas' : ''}`);
  const ts = desde.slice(0, 19); // formato Socrata sin zona
  const { filas: cambiadas, completo } = await todas(`:updated_at > '${ts}' AND ${SIN_MENORES}`, log);
  if (primeraVez) {
    const ahora = new Date().toISOString().slice(0, 19);
    const abiertas = await todas(`fase_publicacio = 'Anunci de licitació' AND termini_presentacio_ofertes > '${ahora}' AND ${SIN_MENORES}`, log);
    cambiadas.push(...abiertas.filas);
  }
  let hasta = '';
  for (const f of cambiadas) if (f[':updated_at'] > hasta) hasta = f[':updated_at'];
  // Todos los lotes de las publicaciones que han cambiado (aunque solo haya cambiado uno)
  const uuids = [...new Set(cambiadas.map(uuidDe).filter((u) => /^[0-9a-f-]{36}$/.test(u)))];
  const porUuid = new Map();
  for (let k = 0; k < uuids.length; k += 40) {
    const grupo = uuids.slice(k, k + 40);
    const where = `(${grupo.map((u) => `starts_with(id_intern, '${u}')`).join(' OR ')}) AND ${SIN_MENORES}`;
    const { filas } = await todas(where, log);
    for (const f of filas) {
      const u = uuidDe(f);
      if (!porUuid.has(u)) porUuid.set(u, []);
      porUuid.get(u).push(f);
    }
    await espera(200);
  }
  const licitaciones = [];
  for (const [u, filas] of porUuid) {
    filas.sort((a, b) => (Number(a.numero_lot) || 0) - (Number(b.numero_lot) || 0));
    licitaciones.push(licitacionDe(u, filas));
  }
  return { licitaciones, hasta, completo, filas: cambiadas.length };
}
