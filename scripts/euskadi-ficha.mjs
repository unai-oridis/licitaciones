// Lee la ficha HTML de un anuncio de KontratazioA (contratacion.euskadi.eus) y devuelve sus datos.
// Función pura sobre el texto HTML: no necesita navegador.

const ENTIDADES = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í',
  Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>',
  apos: "'", ordm: 'º', ordf: 'ª', euro: '€', ccedil: 'ç', Ccedil: 'Ç', middot: '·', laquo: '«', raquo: '»', iexcl: '¡', iquest: '¿' };
const decodificar = (s) => String(s || '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? m);

// HTML → líneas de texto (una por bloque: div, dt, dd, p, li, td…)
export function lineas(html) {
  const sinScripts = String(html).replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ');
  return decodificar(sinScripts
    .replace(/<\/?(div|dt|dd|p|li|tr|td|th|h\d|br|section|article|ul|ol|table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const fechaHora = (s) => {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  return m ? `${m[3]}-${m[2]}-${m[1]}${m[4] ? `T${m[4]}:${m[5]}` : ''}` : null;
};
const importe = (s) => {
  const m = String(s || '').match(/-?\d+(?:\.\d{3})*(?:,\d+)?/); // «1.934.500,87» o «65692,42»
  if (!m) return null;
  const n = parseFloat(m[0].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// Adjudicación: por cada «Empresa Adjudicataria» → «Razón social», con el «Precio sin IVA» de su oferta.
function adjudicacion(L) {
  const ad = [];
  let precio = null;
  let fa = '';
  let licitadores = null;
  for (let k = 0; k < L.length - 1; k++) {
    if (/^N[ºo°] de licitadores presentados$/i.test(L[k])) { const n = parseInt(L[k + 1], 10); if (Number.isFinite(n)) licitadores = n; }
    if (/^Oferta Adjudicataria$/i.test(L[k])) precio = null;
    if (/^Precio sin IVA$/i.test(L[k])) precio = importe(L[k + 1]);
    if (/^Fecha adjudicaci[oó]n$/i.test(L[k])) { const f = fechaHora(L[k + 1]); if (f && f.slice(0, 10) > fa) fa = f.slice(0, 10); }
    if (/^Empresa Adjudicataria$/i.test(L[k]) && /^Raz[oó]n social$/i.test(L[k + 1]) && L[k + 2]) {
      ad.push([L[k + 2].slice(0, 200), precio, licitadores]);
      precio = null;
    }
  }
  return { ad: ad.slice(0, 5), nad: ad.length, fa };
}

export function leerFicha(html) {
  const L = lineas(html);
  // Valor que sigue a la primera etiqueta que encaje
  const tras = (re, desde = 0) => {
    for (let k = desde; k < L.length - 1; k++) if (re.test(L[k])) return L[k + 1];
    return '';
  };
  const todos = (re) => { const r = []; for (let k = 0; k < L.length - 1; k++) if (re.test(L[k])) r.push(L[k + 1]); return r; };

  const cpv = [...new Set(todos(/^CPV$/).map((v) => (v.match(/^(\d{8})/) || [])[1]).filter(Boolean))];
  // NUTS: primero el del lugar de ejecución; si no, el del poder adjudicador (el primero de la ficha).
  // (Las empresas licitadoras también tienen «Código NUTS»: por eso solo se miran los dos primeros bloques.)
  const nutsDe = (v) => (String(v || '').match(/^(ES\d{0,3})\b/) || [])[1] || '';
  let nutsLugar = '';
  const iLugar = L.findIndex((l) => /^NUTS del lugar ejecuci[oó]n/i.test(l));
  if (iLugar >= 0) for (let k = iLugar; k < Math.min(L.length - 1, iLugar + 6); k++) if (/^C[oó]digo NUTS$/.test(L[k])) { nutsLugar = nutsDe(L[k + 1]); break; }
  const nuts = [nutsLugar, nutsDe(tras(/^C[oó]digo NUTS$/))].filter(Boolean);
  // Plazo: la etiqueta puede llevar texto añadido («… de ofertas o solicitudes de participación»)
  let plazo = null;
  for (let k = 0; k < L.length - 1 && !plazo; k++) {
    if (/^Fecha l[ií]mite de presentaci[oó]n/i.test(L[k])) plazo = fechaHora(L[k]) || fechaHora(L[k + 1]);
  }
  const direcciones = todos(/^Direcci[oó]n Postal$/);
  const cpDe = (d) => (String(d || '').match(/\b(\d{5})\b/) || [])[1] || '';
  const municipioDe = (d) => { const m = String(d || '').match(/\b\d{5}\s+([^(,]+)/); return m ? m[1].trim().slice(0, 80) : ''; };

  return {
    t: tras(/^Objeto del contrato$/),
    e: tras(/^Expediente$/),
    o: tras(/^Poder adjudicador$/),
    organo: tras(/^[OÓ]rgano (de )?contrataci[oó]n$/i),
    tipo: tras(/^Tipo de contrato$/),
    estado: tras(/^Estado de la tramitaci[oó]n$/),
    procedimiento: tras(/^Procedimiento de adjudicaci[oó]n$/),
    menor: /^s[ií]/i.test(tras(/^Contrato menor$/)),
    presupuesto: importe(tras(/^Presupuesto del contrato sin IVA$/)),
    valorEstimado: importe(tras(/^Valor estimado$/)),
    primera: fechaHora(tras(/^Fecha de la primera publicaci[oó]n$/)),
    ultima: fechaHora(tras(/^Fecha de la [uú]ltima publicaci[oó]n$/)),
    plazo,
    cpv,
    nuts,
    cp: cpDe(direcciones[0]),
    municipio: municipioDe(direcciones[0]),
    ...adjudicacion(L),
  };
}
