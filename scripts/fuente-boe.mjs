// Fuente BOE: anuncios de licitación de la sección V-A («Contratación del Sector Público») del Boletín Oficial del Estado.
// API de datos abiertos del BOE, sin clave: https://www.boe.es/datosabiertos/api/boe/sumario/AAAAMMDD
// Cubre sobre todo a organismos del Estado (ministerios, ADIF, AENA, Defensa…). Sirve de respaldo cuando
// la Plataforma de Contratación no publica sus datos abiertos.

import { provinciaDesdeNuts, provinciaDesdeCP, provinciaEnNuts } from './territorio.mjs';

const BASE = 'https://www.boe.es';
export const DIAS_INICIALES_BOE = 30;
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const PROC = [[/simplificado/i, '7'], [/^abierto/i, '1'], [/restringido/i, '2'], [/negociado con publicidad|licitaci[oó]n con negociaci/i, '3'],
  [/negociado sin publicidad/i, '4'], [/di[aá]logo/i, '5'], [/concurso de proyectos/i, '6'], [/innovaci/i, '8']];
const TIPO = [[/^obras/i, '3'], [/^servicios/i, '2'], [/^suministros?/i, '1'], [/concesi[oó]n de servicios/i, '22'], [/concesi[oó]n de obras/i, '32']];

const espera = (t) => new Promise((r) => setTimeout(r, t));
const UA = { 'User-Agent': 'LicitaEmpresa/1.0 (licitaempresa.es)' };
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const texto = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&(#\d+|[a-z]+);/gi, (m, n) => (n[0] === '#' ? String.fromCodePoint(+n.slice(1)) : ENT[n] ?? m)).replace(/\s+/g, ' ').trim();

async function pedir(url, json) {
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(url, { headers: { ...UA, Accept: json ? 'application/json' : 'application/xml' }, signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return null; // día sin BOE (domingos)
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return json ? r.json() : r.text();
    } catch (e) {
      if (intento >= 3) throw e;
      await espera(3000 * intento);
    }
  }
}

const lista = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

// Anuncios de licitación de un sumario (sección 5A)
function anunciosLicitacion(sumario) {
  const salida = [];
  for (const diario of lista(sumario?.data?.sumario?.diario)) {
    for (const s of lista(diario.seccion)) {
      if (s.codigo !== '5A') continue;
      for (const dep of lista(s.departamento)) {
        const items = [...lista(dep.item), ...lista(dep.epigrafe).flatMap((ep) => lista(ep.item))];
        for (const it of items) if (/^Anuncio de licitaci[oó]n/i.test(it.titulo || '')) salida.push(it);
      }
    }
  }
  return salida;
}

// Valor de un apartado «<dt>…etiqueta…</dt> <dd>valor</dd>» del texto del anuncio
function apartado(xml, etiqueta) {
  const m = xml.match(new RegExp(`<dt>[^<]*${etiqueta}[^<]*</dt>\\s*<dd>([\\s\\S]*?)</dd>`, 'i'));
  return m ? texto(m[1]).replace(/\.$/, '') : '';
}

function plazoDe(s) {
  const m = String(s || '').match(/(?:(\d{1,2})[:.](\d{2})\s*horas?\s*del?\s*)?(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})/i);
  if (!m || !MESES[m[4].toLowerCase()]) return null;
  const d = `${m[5]}-${String(MESES[m[4].toLowerCase()]).padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return `${d}T${m[1] ? `${m[1].padStart(2, '0')}:${m[2]}` : '23:59'}`;
}

export function leerAnuncioBOE(xml) {
  const id = (xml.match(/<identificador>([^<]+)/) || [])[1];
  if (!id) return null;
  const titulo = texto((xml.match(/<titulo>([\s\S]*?)<\/titulo>/) || [])[1]);
  const fecha = (xml.match(/<fecha_publicacion>(\d{8})/) || [])[1] || '';
  const a = fecha ? `${fecha.slice(0, 4)}-${fecha.slice(4, 6)}-${fecha.slice(6, 8)}` : '';
  const objeto = (titulo.match(/Objeto:\s*([\s\S]*?)(?:\.\s*Expediente:|$)/i) || [])[1] || apartado(xml, 'Descripci[oó]n de la licitaci[oó]n');
  const e = (titulo.match(/Expediente:\s*(.+?)\.?$/i) || [])[1] || '';
  const tipoTxt = texto((xml.match(/<tipo[^>]*>([^<]*)<\/tipo>/) || [])[1]);
  const procTxt = texto((xml.match(/<procedimiento[^>]*>([^<]*)<\/procedimiento>/) || [])[1]) || apartado(xml, 'Tipo de procedimiento');
  const cpv = [...new Set([
    ...[...apartado(xml, 'C[oó]digos CPV').matchAll(/\b(\d{8})\b/g)].map((m) => m[1]),
    ...[...xml.matchAll(/CPV:?\s*(\d{8})/g)].map((m) => m[1]),
    ...[...String((xml.match(/<materias_cpv>([\s\S]*?)<\/materias_cpv>/) || [])[1] || '').matchAll(/\b(\d{8})\b/g)].map((m) => m[1]),
  ])];
  // Lugar: NUTS del lugar de ejecución; si no, el del organismo; si no, su código postal
  const nutsLugar = (apartado(xml, 'Lugar (?:principal|del emplazamiento principal)').match(/ES\d{1,3}/) || [])[0] || '';
  const nutsOrg = (apartado(xml, 'C[oó]digo NUTS').match(/ES\d{1,3}/) || [])[0] || '';
  const cp = (apartado(xml, 'C[oó]digo postal').match(/\d{5}/) || [])[0] || '';
  let p = null; let amplio = null;
  for (const c of [nutsLugar, nutsOrg].filter(Boolean)) {
    const x = provinciaDesdeNuts(c);
    if (x && x !== '00') { p = x; break; }
    if (x && !amplio) amplio = c;
  }
  if (!p) { const sede = provinciaDesdeCP(cp); p = amplio ? (provinciaEnNuts(sede, amplio) ? sede : '00') : (sede || '99'); }
  const valor = apartado(xml, 'Valor estimado');
  const i = valor ? parseFloat(valor.replace(/[^\d,]/g, '').replace(',', '.')) || null : null;
  const localidad = apartado(xml, 'Localidad');
  // Enlace directo a la licitación en la Plataforma, si el anuncio lo trae («Acceso a los pliegos…»)
  const evl = (texto(xml.replace(/&amp;/g, '&')).match(/https:\/\/contrataciondelestado\.es\/wps\/poc\?uri=deeplink:detalle_licitacion&idEvl=[^\s<"]+/) || [])[0];
  const item = {
    t: objeto.replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 500),
    o: apartado(xml, 'Nombre') || texto((xml.match(/<departamento[^>]*>([^<]+)/) || [])[1]),
    e: e.trim(),
    p,
    c: cpv,
    i,
    f: plazoDe(apartado(xml, 'Plazo para la recepci[oó]n') || apartado(xml, 'Plazo de presentaci[oó]n')),
    tc: (TIPO.find(([re]) => re.test(tipoTxt)) || [, '999'])[1],
    pr: (PROC.find(([re]) => re.test(procTxt)) || [, '11'])[1],
    u: evl ? evl.replace(/[.,;)]+$/, '') : `${BASE}/diario_boe/txt.php?id=${id}`,
    tn: id,
    fu: 'B',
    a,
    s: 'PUB',
    ...(localidad ? { om: localidad.slice(0, 80) } : {}),
    ...(cp ? { oz: cp } : {}),
  };
  return { id: `BOE/${id}`, item, primera: a };
}

// Devuelve { licitaciones: [{ id, item, primera }], hasta (AAAA-MM-DD, último día leído), dias }
export async function leerBOE({ desde, hastaDia, log }) {
  const licitaciones = [];
  let hasta = '';
  let dias = 0;
  for (let d = new Date(`${desde}T12:00:00Z`); d.toISOString().slice(0, 10) <= hastaDia; d = new Date(d.getTime() + 864e5)) {
    const dia = d.toISOString().slice(0, 10);
    const sumario = await pedir(`${BASE}/datosabiertos/api/boe/sumario/${dia.replace(/-/g, '')}`, true);
    dias++;
    hasta = dia;
    if (!sumario) continue;
    for (const it of anunciosLicitacion(sumario)) {
      const xml = await pedir(String(it.url_xml).replace(/^http:/, 'https:'), false);
      if (!xml) continue;
      const leida = leerAnuncioBOE(xml);
      if (leida && leida.item.t) licitaciones.push(leida);
      await espera(150);
    }
  }
  log(`BOE: ${dias} días leídos (hasta ${hasta}), ${licitaciones.length} anuncios de licitación`);
  return { licitaciones, hasta, dias };
}
