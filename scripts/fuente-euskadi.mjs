// Fuente Euskadi: KontratazioA (contratacion.euskadi.eus), la plataforma de contratación del País Vasco
// (Gobierno Vasco, diputaciones, ayuntamientos, UPV/EHU, sociedades públicas…). Datos abiertos de Open Data Euskadi.
//
// 1) La API pública dice qué anuncios han cambiado desde la última lectura:
//    https://api.euskadi.eus/procurements/contracting-notices (sin clave; versión que se retira el 1-abr-2027,
//    ver pendientes: la nueva /procurements/v1 pide registro).
// 2) De cada anuncio (sin contratos menores) se lee su ficha pública, que trae CPV, lugar, plazo con hora y adjudicación.

import { leerFicha } from './euskadi-ficha.mjs';
import { provinciaDesdeNuts, provinciaDesdeCP, provinciaEnNuts } from './territorio.mjs';

const API = 'https://api.euskadi.eus/procurements/contracting-notices';
const POR_PAGINA = 50;
const MAX_PAGINAS_API = 400;
export const DIAS_INICIALES_EUSKADI = 21;
const MAX_FICHAS = Number(process.env.MAX_FICHAS_EUSKADI || 1500);
const MESES_ANTIGUEDAD = 12; // anuncios publicados por primera vez hace más de esto: no se añaden

// Procedimientos que no son licitaciones abiertas a empresas
const SIN_LICITACION = new Set([10, 16, 17]); // contrato menor, encargo a medio propio, emergencia
const TIPO = { 1: '3', 2: '2', 3: '1', 4: '7', 5: '31', 6: '22', 7: '40', 1041: '8' };
const PROC = { 1: '1', 2: '2', 3: '10', 4: '5', 5: '11', 6: '11', 7: '11', 8: '4', 9: '3', 11: '9', 12: '6', 13: '8', 15: '7', 18: '7', 21: '9' };

const espera = (t) => new Promise((r) => setTimeout(r, t));
const UA = { 'User-Agent': 'LicitaEmpresa/1.0 (buscador gratuito de licitaciones; licitaempresa.es)' };

async function pedir(url, tipo = 'json', log) {
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(url, { headers: { ...UA, Accept: tipo === 'json' ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return tipo === 'json' ? await r.json() : await r.text();
    } catch (e) {
      if (intento >= 3) throw e;
      log?.(`  Euskadi: ${e.message}, reintento ${intento}`);
      await espera(2000 * intento);
    }
  }
}

// Estado según la ficha (más actual que el de la API)
function estadoDe(texto) {
  const t = String(texto || '').toLowerCase();
  if (/anuncio previo|alerta temprana|redacci/.test(t)) return { s: 'PRE' };
  if (/^abierto|plazo de presentaci/.test(t)) return { s: 'PUB' };
  if (/plazo cerrado|suspensi/.test(t)) return { s: 'EV' };
  if (/desistimiento|renuncia/.test(t)) return { s: 'ADJ', rc: '5' };
  if (/desierto/.test(t)) return { s: 'ADJ', rc: '7' };
  if (/anulad/.test(t)) return { s: 'ANUL' };
  if (/formalizado|ejecuci|finalizado|modificaci|hist/.test(t)) return { s: 'RES', rc: '9' };
  if (/adjudicaci/.test(t)) return { s: 'ADJ', rc: '8' };
  return { s: 'EV' };
}

function provincia(f) {
  let amplio = null;
  for (const c of f.nuts) {
    const p = provinciaDesdeNuts(c);
    if (p && p !== '00') return p;
    if (p && !amplio) amplio = c;
  }
  const sede = provinciaDesdeCP(f.cp);
  if (amplio) return provinciaEnNuts(sede, amplio) ? sede : '00';
  return sede || '99';
}

// Lista de anuncios (sin contratos menores): cambiados desde `desde` (AAAA-MM-DD), o en los estados indicados.
// De más antiguo a más nuevo: si se acaba el cupo de fichas, la siguiente vez se sigue por ahí.
async function listar({ desde, estados = [] }, log) {
  const avisos = [];
  for (let pagina = 1; pagina <= MAX_PAGINAS_API; pagina++) {
    const q = new URLSearchParams({ orderBy: 'lastPublicationDate', orderType: 'ASC', itemsOfPage: String(POR_PAGINA), currentPage: String(pagina), lang: 'SPANISH' });
    if (desde) q.set('publication-date.gt', desde);
    for (const e of estados) q.append('contract-procedure-status-id', String(e));
    const j = await pedir(`${API}?${q}`, 'json', log);
    const items = j?.items || [];
    for (const x of items) {
      if (x.minorContract || SIN_LICITACION.has(x.contractProcedureType?.id) || !x.mainEntityOfPage) continue;
      avisos.push(x);
    }
    if (items.length < POR_PAGINA || pagina >= (j.totalPages || 0)) break;
    await espera(300);
  }
  return avisos;
}

// Devuelve { licitaciones: [{ id, item }], hasta, fichas }
export async function leerEuskadi({ desde, primeraVez, conocidas, log }) {
  const dia = desde.slice(0, 10);
  log(`Euskadi (KontratazioA): leyendo cambios desde ${dia}${primeraVez ? ' y todas las abiertas' : ''}`);
  // La primera vez, además, todas las que están en anuncio previo o en plazo (aunque no hayan cambiado)
  const avisos = [...(primeraVez ? await listar({ estados: [1, 2, 3] }, log) : []), ...await listar({ desde: dia }, log)];
  const limiteAntiguedad = new Date(Date.now() - MESES_ANTIGUEDAD * 30 * 864e5).toISOString().slice(0, 10);
  let hasta = '';
  const licitaciones = [];
  let fichas = 0;
  let fallidas = 0;
  const vistos = new Set();
  let completo = true;
  for (const x of avisos) {
    if (vistos.has(x.id)) continue;
    vistos.add(x.id);
    const id = `EUS/E${x.id}`; // prefijo E: la ficha usa el final del id y así no coincide con uno de la Plataforma
    if (!conocidas.has(id) && String(x.firstPublicationDate || '') < limiteAntiguedad) continue;
    if (fichas >= MAX_FICHAS) { completo = false; break; }
    let f;
    try {
      const html = await pedir(x.mainEntityOfPage, 'html', log);
      fichas++;
      if (!html) continue;
      f = leerFicha(html);
    } catch (e) {
      if (++fallidas > 20) throw new Error(`demasiadas fichas sin leer (${e.message})`);
      continue;
    } finally {
      await espera(250);
    }
    if (f.menor) continue;
    const ultima = (f.ultima || x.lastPublicationDate || '').slice(0, 10);
    // Hasta dónde se ha leído la lista de cambios (no cuentan las abiertas añadidas en la primera vez)
    const deLista = String(x.lastPublicationDate || '').slice(0, 10);
    if (deLista >= dia && deLista > hasta) hasta = deLista;
    const est = estadoDe(f.estado || x.contractProcedureStatus?.name);
    const item = {
      t: (f.t || x.object || '').replace(/\s+/g, ' ').trim(),
      o: (f.o || x.contractingAuthority?.name || '').trim(),
      e: (f.e || x.code || '').trim(),
      p: provincia(f),
      c: f.cpv,
      i: f.presupuesto ?? x.budgetWithoutVAT ?? null,
      f: f.plazo ? (f.plazo.length === 10 ? `${f.plazo}T23:59` : f.plazo) : (x.deadlineDate ? `${x.deadlineDate}T23:59` : null),
      tc: TIPO[x.contractType?.id] || '999',
      pr: PROC[x.contractProcedureType?.id] || '11',
      u: x.mainEntityOfPage,
      fu: 'K',
      a: ultima || dia,
      s: est.s,
      ...(est.rc ? { rc: est.rc } : {}),
      ...(f.municipio ? { om: f.municipio } : {}),
      ...(f.cp ? { oz: f.cp } : {}),
      ...(f.fa ? { fa: f.fa } : {}),
      ...(f.ad.length ? { ad: f.ad, nad: f.nad } : {}),
    };
    licitaciones.push({ id, item, primera: (f.primera || x.firstPublicationDate || ultima).slice(0, 10) });
  }
  if (avisos.length && !licitaciones.length && fallidas) throw new Error('no se pudo leer ninguna ficha');
  // Si se acabó el cupo, `hasta` es el último día leído entero (la próxima vez se relee desde ahí)
  return { licitaciones, hasta, fichas, cambios: avisos.length, completo };
}
