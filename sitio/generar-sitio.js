// ═══════════════════════════════════════════════════════════════════════════
//  REYDIS RADAR · SITIO PÚBLICO  v1.0
//  Lee la tabla `historico` de Supabase y genera páginas HTML fijas
//  (resultados, estadísticas por lotería, por número y por fecha).
//  Filosofía: "vende claridad, no esperanza".
//
//  Uso:
//    node sitio/generar-sitio.js            → lee Supabase (SUPABASE_URL + SUPABASE_KEY)
//    node sitio/generar-sitio.js --demo     → datos inventados, para probar sin Supabase
//
//  Variables opcionales:
//    SITE_URL        dirección pública del sitio (por defecto GitHub Pages del repo)
//    ADSENSE_CLIENT  ca-pub-XXXXXXXXXXXXXXXX  (vacío = sin anuncios)
//    CONTACTO_EMAIL  correo público para la página de Contacto (vacío = aviso de que viene pronto)
//    TELEGRAM_BOT    usuario del bot sin @ (por defecto ReydisRadarProV2Bot)
//    SALIDA          carpeta de salida (por defecto sitio-publico)
//  Sin dependencias: solo Node 18+.
// ═══════════════════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');

const DEMO = process.argv.includes('--demo');
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';
const SITE_URL = (process.env.SITE_URL || 'https://reydis.github.io/reydis-bot').replace(/\/$/, '');
const ADSENSE_CLIENT = (process.env.ADSENSE_CLIENT || '').trim();
// ▼▼ PON AQUÍ EL CORREO DEL SITIO entre las comillas (ejemplo: 'contacto@tudominio.com'). Vacío = la página Contacto dice que viene pronto.
const CORREO_DEL_SITIO = 'reydis@gmail.com';
const CONTACTO_EMAIL = (process.env.CONTACTO_EMAIL || CORREO_DEL_SITIO).trim();
const TELEGRAM_BOT = (process.env.TELEGRAM_BOT || 'ReydisRadarProV2Bot').replace(/^@/, '');
const SALIDA = path.resolve(process.env.SALIDA || 'sitio-publico');
const BASE = new URL(SITE_URL + '/').pathname.replace(/\/$/, ''); // '' con dominio propio, '/reydis-bot' en GitHub Pages
const NOMBRE_SITIO = 'Reydis Radar';
const VENTANA = 90; // sorteos que se usan para las estadísticas

// ── Catálogo de quinielas (mismas claves que server.js) ─────────────────────
const LOTERIAS = [
  ['anguila_m', 'anguila-manana', 'Anguila Mañana', '10:00 AM'],
  ['laprimera', 'la-primera-dia', 'La Primera Día', '12:00 PM'],
  ['lotedom', 'lotedom', 'LoteDom', '12:00 PM'],
  ['suerte', 'la-suerte-1230', 'La Suerte 12:30', '12:30 PM'],
  ['king_t', 'king-lottery-tarde', 'King Lottery Tarde', '12:30 PM'],
  ['real_t', 'loteria-real', 'Lotería Real', '12:55 PM'],
  ['anguila_t', 'anguila-1pm', 'Anguila 1:00 PM', '1:00 PM'],
  ['florida_d', 'florida-dia', 'Florida Día', '2:30 PM'],
  ['gana_mas', 'gana-mas', 'Gana Más', '2:30 PM'],
  ['new_york_t', 'new-york-tarde', 'New York Tarde', '3:30 PM'],
  ['suerte_t2', 'la-suerte-tarde', 'La Suerte Tarde', '6:00 PM'],
  ['anguila_n', 'anguila-6pm', 'Anguila 6:00 PM', '6:00 PM'],
  ['king_n', 'king-lottery-noche', 'King Lottery Noche', '7:30 PM'],
  ['loteka', 'loteka', 'Loteka', '7:55 PM'],
  ['laprimera_n', 'la-primera-noche', 'La Primera Noche', '7:00 PM'],
  ['leidsa', 'leidsa', 'Leidsa (Quiniela Palé)', '8:55 PM'],
  ['nacional', 'loteria-nacional', 'Lotería Nacional', '9:00 PM'],
  ['anguila_nn', 'anguila-9pm', 'Anguila 9:00 PM', '9:00 PM'],
  ['new_york_n', 'new-york-noche', 'New York Noche', '11:30 PM'],
  ['florida_n', 'florida-noche', 'Florida Noche', '10:45 PM'],
].map(([clave, slug, nombre, hora]) => ({ clave, slug, nombre, hora }));
// Horarios de domingo CONFIRMADOS en fuentes públicas (otros medios + el calendario de cada lotería).
// Las que no están aquí no tienen horario de domingo confirmado todavía.
const HORA_DOMINGO = { leidsa: '3:55 PM', nacional: '6:00 PM' };
const IGUAL_DOMINGO = new Set(['gana_mas', 'real_t', 'loteka']); // confirmadas: sortean a la misma hora el domingo
const esDomingoRD = () => new Date(fechaRD() + 'T12:00:00Z').getUTCDay() === 0;
const horaHoy = l => (esDomingoRD() && HORA_DOMINGO[l.clave]) || l.hora;
const ALIAS = { laprimera_d: 'laprimera', suerte_m: 'suerte' };

// ── Utilidades ──────────────────────────────────────────────────────────────
const f2 = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const url = p => `${BASE}${p}`;
const fechaRD = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const horaRD = () => new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date());
const dUTC = f => new Date(f + 'T12:00:00Z');
const fechaLarga = f => new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dUTC(f));
const fechaCorta = f => new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(dUTC(f));
const fechaMini = f => new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(dUTC(f));
const diasEntre = (a, b) => Math.round((dUTC(b) - dUTC(a)) / 86400000);
const bola = (n, extra = '') => `<span class="bola${extra}">${esc(n)}</span>`;
const bolas = nums => `<span class="bolas">${nums.map(n => bola(f2(n))).join('')}</span>`;

function escribir(rel, contenido) {
  const dest = path.join(SALIDA, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, contenido);
}

// ── Lectura de datos ────────────────────────────────────────────────────────
async function leerSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Faltan SUPABASE_URL y SUPABASE_KEY (o use --demo).');
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
  const filas = [];
  let cols = 'fecha,sorteos,cuartetas,especiales,anguilas'; // 'anguilas' = Anguila de cada hora (columna nueva; si no existe se lee sin ella)
  for (let off = 0; ; off += 1000) {
    let r = await fetch(`${SUPABASE_URL}/rest/v1/historico?select=${cols}&order=fecha.asc&limit=1000&offset=${off}`, { headers });
    if (!r.ok && cols.includes('anguilas')) { cols = 'fecha,sorteos,cuartetas,especiales'; r = await fetch(`${SUPABASE_URL}/rest/v1/historico?select=${cols}&order=fecha.asc&limit=1000&offset=${off}`, { headers }); }
    if (!r.ok) throw new Error(`Supabase respondió ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const lote = await r.json();
    filas.push(...lote);
    if (lote.length < 1000) break;
  }
  return filas;
}

function datosDemo() {
  const filas = [];
  const hoy = fechaRD();
  let seed = 7;
  const rnd = k => { seed = (seed * 16807) % 2147483647; return seed % k; };
  for (let i = 119; i >= 0; i--) {
    const fecha = new Date(dUTC(hoy) - i * 86400000).toISOString().slice(0, 10);
    const sorteos = {};
    LOTERIAS.forEach((l, j) => {
      const pendiente = i === 0 && j > 12; // hoy: las de la noche todavía no han salido
      sorteos[l.clave] = { nombre: l.nombre, hora: l.hora, numeros: pendiente ? [] : [rnd(100), rnd(100), rnd(100)], estado: pendiente ? 'pendiente' : 'disponible' };
    });
    const especiales = i === 0 ? {
      pega3mas: { nombre: 'Pega 3 Más', empresa: 'LEIDSA', hora: '9:00 PM', tipo: 'pega3', numeros: [rnd(10), rnd(10), rnd(10)] },
      superkino: { nombre: 'Super Kino TV', empresa: 'LEIDSA', hora: '8:55 PM', tipo: 'kino', numeros: (() => { const set = new Set(); while (set.size < 20) set.add(1 + rnd(84)); return [...set]; })() },
    } : {
      loto: { nombre: 'Loto', empresa: 'LEIDSA', hora: '9:00 PM', tipo: 'loto', numeros: Array.from({ length: 6 }, () => 1 + rnd(40)) },
      pega3mas: { nombre: 'Pega 3 Más', empresa: 'LEIDSA', hora: '9:00 PM', tipo: 'pega3', numeros: [rnd(10), rnd(10), rnd(10)] },
      loto5: { nombre: 'Loto 5', empresa: 'LA PRIMERA', hora: '7:00 PM', tipo: 'loto5', numeros: (() => { const set = new Set(); while (set.size < 5) set.add(1 + rnd(38)); return [...set, 1 + rnd(10)]; })() },
      superkino: { nombre: 'Super Kino TV', empresa: 'LEIDSA', hora: '8:55 PM', tipo: 'kino', numeros: (() => { const R = fecha >= '2026-09-20' ? 84 : 80, set = new Set(); while (set.size < 20) set.add(1 + rnd(R)); return [...set]; })() }, // 80 bolas antes del 20 sept, 84 después
    };
    const mk = (nombre, hora, pend) => ({ nombre, hora, numeros: pend ? [] : [rnd(100), rnd(100), rnd(100)], estado: pend ? 'pendiente' : 'disponible' });
    const anguilas = { ext_haiti_9: mk('Haití Bolet 9:30 AM', '10:30 AM'), ext_texas_dia: mk('Texas Día', '12:27 PM'), ext_nj_t: mk('New Jersey Tarde', '2:00 PM'), ext_georgia_t: mk('Georgia Tarde', '8:00 PM', i === 0) };
    filas.push({ fecha, sorteos, cuartetas: {}, especiales, anguilas });
  }
  return filas;
}

// ── Limpieza y armado de series ─────────────────────────────────────────────
function numsValidos(arr, cant = 3, min = 0, max = 99) {
  if (!Array.isArray(arr) || arr.length < cant) return null;
  const n = arr.slice(0, cant).map(x => parseInt(x, 10));
  return n.every(x => Number.isInteger(x) && x >= min && x <= max) ? n : null;
}

function preparar(filas) {
  const porClave = Object.fromEntries(LOTERIAS.map(l => [l.clave, l]));
  const dias = [];
  for (const f of filas) {
    if (!f || !/^\d{4}-\d{2}-\d{2}$/.test(f.fecha || '')) continue;
    const quinielas = {};
    for (const [k0, s] of Object.entries(f.sorteos || {})) {
      const k = ALIAS[k0] || k0;
      const nums = numsValidos(s && s.numeros);
      if (!nums) continue;
      if (!porClave[k]) { // lotería nueva que no está en el catálogo
        const nuevo = { clave: k, slug: k.replace(/_/g, '-'), nombre: s.nombre || k, hora: s.hora || '' };
        LOTERIAS.push(nuevo); porClave[k] = nuevo;
      }
      quinielas[k] = nums;
    }
    const otros = [];
    for (const grupo of ['cuartetas', 'especiales']) {
      for (const [k, j] of Object.entries(f[grupo] || {})) {
        if (!j || !Array.isArray(j.numeros) || !j.numeros.length) continue;
        const nums = j.numeros.map(x => parseInt(x, 10)).filter(Number.isInteger);
        if (!nums.length) continue;
        const esLeidsaDom = /kino|pega ?3|loto ?pool.*leidsa/i.test(j.nombre || k) && /leidsa/i.test((j.empresa || '') + (j.nombre || '') + k), domDia = new Date(f.fecha + 'T12:00:00Z').getUTCDay() === 0;
        const horaBase = /kino|pega ?3/i.test(j.nombre || k) ? '8:55 PM' : /^loto ?5$/i.test((j.nombre || k).trim()) ? '7:00 PM' : (j.hora || ''); // Loto 5 de La Primera sortea a las 7:00 PM (tabla oficial) // horas oficiales de Leidsa
        const horaReal = esLeidsaDom && domDia ? '3:55 PM' : horaBase; // los domingos Leidsa sortea a las 3:55 PM
        otros.push({ clave: k, nombre: j.nombre || k, empresa: j.empresa || '', hora: horaReal, horaBase, tipo: j.tipo || grupo, numeros: nums });
      }
    }
    const qps = { ...quinielas }; // quinielas + Anguila por hora, para palé y súper palé
    for (const k of Object.keys(ANGUILAS_PS)) { const nums = numsValidos(f.anguilas && f.anguilas[k] && f.anguilas[k].numeros); if (nums) qps[k] = nums; }
    const angH = {}; // todas las Anguila por hora del día: { hora en 24 h: [3 números] } (solo para pruebas)
    for (const [k, v] of Object.entries(f.anguilas || {})) { const m = /^ang_(\d+)$/.exec(k); const nums = m && numsValidos(v && v.numeros); if (nums) angH[parseInt(m[1], 10)] = nums; }
    const ext = {}; // loterías extra solo-historial (Georgia, NJ, Haití, Loteka Tarde, Real Noche, LoteDom Noche)
    const extN = {}; // nombre de cada extra (para mostrarlas en la portada)
    for (const [k, v] of Object.entries(f.anguilas || {})) { if (/^ext_/.test(k)) { const nums = numsValidos(v && v.numeros); if (nums) { const mh = /(\d+):(\d+)\s*(AM|PM)/i.exec((v && v.hora) || ''); let h = null; if (mh) { h = (+mh[1]) % 12 + (/PM/i.test(mh[3]) ? 12 : 0) + (+mh[2]) / 60; } ext[k] = nums; (ext._h = ext._h || {})[k] = h; extN[k] = (v && v.nombre) || ''; } } }
    if (Object.keys(quinielas).length || otros.length) dias.push({ fecha: f.fecha, quinielas, qps, angH, ext, extN, otros });
  }
  dias.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const series = {};
  for (const l of LOTERIAS) series[l.clave] = dias.filter(d => d.quinielas[l.clave]).map(d => ({ fecha: d.fecha, nums: d.quinielas[l.clave] }));
  return { dias, series };
}

// Estadística honesta de una serie: en cada sorteo salen 3 números de 00 a 99,
// así que cada número "debería" salir ~3 veces cada 100 sorteos.
function estadisticas(serie) {
  const ult = serie.slice(-VENTANA);
  const N = ult.length;
  const veces = Array(100).fill(0), primera = Array(100).fill(0);
  for (const s of ult) {
    new Set(s.nums).forEach(n => veces[n]++);
    primera[s.nums[0]]++;
  }
  const ultimaFecha = Array(100).fill(null), sinSalir = Array(100).fill(null);
  for (let i = serie.length - 1; i >= 0; i--) {
    for (const n of serie[i].nums) if (sinSalir[n] === null) { sinSalir[n] = serie.length - 1 - i; ultimaFecha[n] = serie[i].fecha; }
  }
  const p = 1 - Math.pow(0.99, 3); // prob. de que un número salga en un sorteo (3 tómbolas)
  const esperado = N * p, sd = Math.sqrt(N * p * (1 - p));
  const fuera = veces.map((v, n) => ({ n, v, z: sd ? (v - esperado) / sd : 0 })).filter(x => Math.abs(x.z) >= 2);
  const orden = veces.map((v, n) => ({ n, v }));
  return {
    N, veces, primera, ultimaFecha, sinSalir, esperado, sd, fuera,
    calientes: [...orden].sort((a, b) => b.v - a.v || a.n - b.n).slice(0, 10),
    frios: [...orden].sort((a, b) => a.v - b.v || a.n - b.n).slice(0, 10),
    atrasados: sinSalir.map((s, n) => ({ n, s: s === null ? serie.length : s, nunca: s === null })).sort((a, b) => b.s - a.s || a.n - b.n).slice(0, 10),
  };
}

// ── Plantilla ───────────────────────────────────────────────────────────────
const CSS = `
:root{--fondo:#070c18;--panel:#0f1729;--panel2:#141e36;--borde:#1f2d4a;--texto:#e8eef9;--suave:#93a4c0;--acento:#22d3ee;--acento2:#a78bfa;--bien:#34d399;--ojo:#fbbf24;--r:16px}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;min-height:100vh;color:var(--texto);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background-color:var(--fondo);background-image:radial-gradient(900px 420px at 12% -8%,rgba(34,211,238,.13),transparent 60%),radial-gradient(800px 420px at 92% -4%,rgba(167,139,250,.15),transparent 60%);background-repeat:no-repeat}
a{color:var(--acento);text-decoration:none}a:hover{text-decoration:underline}
.cab{position:sticky;top:0;z-index:10;background:rgba(7,12,24,.82);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-bottom:1px solid var(--borde)}
.cab .in{max-width:1120px;margin:auto;padding:14px 18px;display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center;justify-content:space-between}
.logo{font-weight:800;font-size:1.3rem;color:#fff;letter-spacing:.2px}.logo span{background:linear-gradient(90deg,var(--acento),var(--acento2));-webkit-background-clip:text;background-clip:text;color:transparent}
.logo:hover{text-decoration:none}
.menu{display:flex;flex-wrap:wrap;gap:2px 6px;font-size:.95rem}.menu a{color:var(--suave);padding:6px 12px;border-radius:999px;transition:background .15s,color .15s}.menu a:hover{color:#fff;background:rgba(255,255,255,.07);text-decoration:none}
main{max-width:1120px;margin:auto;padding:12px 18px 56px}
.hero{padding:44px 0 26px}
.hero h1{font-size:clamp(1.9rem,4.6vw,3rem);line-height:1.12;letter-spacing:-.02em;margin:.1em 0 .35em;font-weight:800}
.hero .sub{font-size:1.08rem;max-width:720px;margin:0 0 1.1em}
.vivo{display:inline-flex;align-items:center;gap:8px;font-size:.85rem;color:var(--bien);background:rgba(52,211,153,.1);border:1px solid rgba(52,211,153,.28);padding:5px 12px;border-radius:999px}
.vivo:before{content:"";width:8px;height:8px;border-radius:50%;background:var(--bien);box-shadow:0 0 0 0 rgba(52,211,153,.6);animation:pulso 2s infinite}
@keyframes pulso{70%{box-shadow:0 0 0 9px rgba(52,211,153,0)}100%{box-shadow:0 0 0 0 rgba(52,211,153,0)}}
h1{font-size:1.9rem;line-height:1.2;margin:.4em 0 .25em;letter-spacing:-.01em}
h2{font-size:1.3rem;margin:2.4em 0 .9em;display:flex;align-items:center;gap:10px;letter-spacing:-.005em}
h2:before{content:"";width:4px;height:1.1em;border-radius:3px;background:linear-gradient(var(--acento),var(--acento2))}
h3{font-size:1.02rem;margin:0 0 .15em;font-weight:700}h3 a{color:var(--texto)}
.sub{color:var(--suave);margin:0 0 1.2em}
.franja{grid-column:1/-1;margin:14px 0 0;padding:6px 12px;font-size:.95rem;font-weight:700;color:var(--txt,#e6edf7);border-left:3px solid #38bdf8;background:rgba(56,189,248,.08);border-radius:6px}.franja:first-child{margin-top:0}.rejilla{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));grid-auto-flow:dense}.tarjeta.alta{grid-row:span 3}.tarjeta.herr{display:block;text-decoration:none;border-color:rgba(56,189,248,.35);background:linear-gradient(160deg,rgba(56,189,248,.10),rgba(129,140,248,.08))}.tarjeta.herr:hover{border-color:#38bdf8}.tarjeta.herr h3{font-size:.98rem}
.tarjeta{background:linear-gradient(180deg,var(--panel2),var(--panel));border:1px solid var(--borde);border-radius:var(--r);padding:18px 16px;min-height:128px;transition:transform .18s,border-color .18s,box-shadow .18s}
.tarjeta:hover{transform:translateY(-3px);border-color:#36507f;box-shadow:0 12px 30px -14px rgba(34,211,238,.35)}
.tarjeta p{margin:.8em 0 0}.tarjeta .hora{color:var(--suave);font-size:.82rem}
.bolas{display:inline-flex;flex-wrap:wrap;gap:7px}.kbolas{display:grid;grid-template-columns:repeat(10,1fr);gap:4px;max-width:30em}.kbolas .bola.rep::after{content:none}.kbolas .bola{min-width:0;width:100%;height:auto;aspect-ratio:1;padding:0;font-size:.74rem}.mas-sorteos{margin:12px 0}.mas-sorteos summary{cursor:pointer;color:var(--ojo,#38bdf8);font-weight:700;padding:10px 0}
.bola{display:inline-grid;place-items:center;min-width:2.45em;height:2.45em;padding:0 .35em;border-radius:999px;background:radial-gradient(circle at 32% 28%,#2c4270,#16223d);border:1px solid #35508a;font-weight:800;font-variant-numeric:tabular-nums;box-shadow:0 2px 8px rgba(0,0,0,.35)}
.bola.rep{border-color:var(--ojo);color:#1a1200;background:radial-gradient(circle at 32% 28%,#fde68a,#f59e0b);box-shadow:0 0 14px rgba(251,191,36,.45)}
.pend{color:var(--suave);font-style:italic;font-size:.92rem}
.aviso{background:rgba(167,139,250,.08);border:1px solid rgba(167,139,250,.25);border-left:4px solid var(--acento2);padding:16px 18px;border-radius:12px;color:#d3dbea;margin:26px 0}
.cta{background:linear-gradient(120deg,#0e7490,#6d28d9);border-radius:var(--r);padding:20px 22px;margin:34px 0;color:#fff;box-shadow:0 18px 40px -22px rgba(109,40,217,.7)}
.cta a{color:#fff;font-weight:800;text-decoration:underline}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:12px 10px;border-bottom:1px solid var(--borde);text-align:left}tr:last-child td{border-bottom:0}th{color:var(--suave);font-weight:600;font-size:.88rem}
.tabla{overflow-x:auto;background:linear-gradient(180deg,var(--panel2),var(--panel));border:1px solid var(--borde);border-radius:var(--r);padding:6px 14px}
.mapa{display:grid;grid-template-columns:repeat(10,1fr);gap:5px;max-width:600px}
.mapa a{display:grid;place-items:center;aspect-ratio:1;border-radius:8px;font-size:.82rem;font-weight:700;color:#fff;line-height:1.1;text-align:center;transition:transform .12s}.mapa a:hover{transform:scale(1.12);text-decoration:none}
.mapa small{display:block;font-weight:400;opacity:.85;font-size:.7rem}
.leyenda{color:var(--suave);font-size:.86rem;margin-top:8px}
.chips{display:flex;flex-wrap:wrap;gap:10px}.chips a{background:var(--panel2);border:1px solid var(--borde);border-radius:999px;padding:8px 16px;color:var(--texto);transition:border-color .15s}.chips a:hover{border-color:var(--acento);text-decoration:none}
form.buscar{display:flex;gap:10px;max-width:380px}
form.buscar input{flex:1;padding:13px 14px;border-radius:12px;border:1px solid var(--borde);background:var(--panel);color:#fff;font-size:1.05rem}
form.buscar input:focus{outline:2px solid var(--acento);outline-offset:1px}
form.buscar button{padding:13px 22px;border:0;border-radius:12px;background:linear-gradient(120deg,var(--acento),#60a5fa);color:#04131a;font-weight:800;cursor:pointer}
.migas{font-size:.85rem;color:var(--suave)}.ok{color:var(--bien)}.ojo{color:var(--ojo)}
footer{border-top:1px solid var(--borde);color:var(--suave);font-size:.88rem;background:rgba(0,0,0,.18)}
footer .in{max-width:1120px;margin:auto;padding:28px 18px}
.bola.ya{border-color:var(--bien);color:#03150e;background:radial-gradient(circle at 32% 28%,#6ee7b7,#059669);box-shadow:0 0 14px rgba(52,211,153,.4)} .celebra{display:flex;gap:12px;align-items:center;background:linear-gradient(180deg,rgba(5,150,105,.22),rgba(5,150,105,.08));border:1px solid var(--bien);border-radius:var(--r);padding:14px 16px;margin:18px 0}.celebra .fiesta{font-size:1.8rem;animation:salto 1.6s ease-in-out infinite}@keyframes salto{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}.radar-cta .bola.ya{animation:brilla 2s ease-in-out infinite}@keyframes brilla{0%,100%{box-shadow:0 0 14px rgba(52,211,153,.4)}50%{box-shadow:0 0 26px rgba(52,211,153,.9)}}
.bola.ya.rep{border-color:#fde68a;color:#04130c;background:linear-gradient(135deg,#34d399 0 50%,#fbbf24 50% 100%);box-shadow:0 0 14px rgba(110,231,183,.4)}
.lectura h3{margin:0 0 .3em}.dato{background:var(--panel);border:1px solid var(--borde);border-radius:var(--r);padding:12px 16px;margin:14px 0}a.tarjeta{display:block;color:inherit;text-decoration:none}
.radar{text-align:center;min-height:0}.radar p{margin:.6em 0 0}.radar .bola{width:3.2em;height:3.2em;font-size:1.15rem}
.radar-cta{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;background:linear-gradient(180deg,var(--panel2),var(--panel));border:1px solid var(--borde);border-radius:var(--r);padding:16px 18px;margin:30px 0}
details{margin:12px 0}summary{cursor:pointer;color:var(--acento);font-weight:700;padding:10px 0}
.chips .chip,.mn-fila .chip,button.chip{background:var(--panel2);border:1px solid var(--borde);border-radius:999px;padding:8px 16px;color:var(--texto);font:inherit;cursor:pointer}button.chip[aria-pressed=true]{border-color:var(--acento);color:var(--acento)}
a.boton{display:inline-block;background:linear-gradient(135deg,var(--acento),var(--acento2));color:#04121c;font-weight:800;padding:10px 18px;border-radius:999px}button.boton{display:inline-block;border:0;cursor:pointer;font:inherit;background:linear-gradient(135deg,var(--acento),var(--acento2));color:#04121c;font-weight:800;padding:10px 18px;border-radius:999px;justify-self:start;transition:transform .15s,filter .15s}button.boton:hover{transform:translateY(-2px);filter:brightness(1.1)}a.boton:hover{text-decoration:none;filter:brightness(1.08)}
.mn-grid{display:grid;grid-template-columns:repeat(10,1fr);gap:5px;max-width:600px;margin:12px 0}.mn-grid button{aspect-ratio:1;border-radius:8px;border:1px solid var(--borde);background:var(--panel2);color:var(--texto);font:inherit;font-weight:700;font-size:.85rem;cursor:pointer;padding:0}.mn-grid button[aria-pressed=true]{background:radial-gradient(circle at 32% 28%,#fde68a,#f59e0b);color:#1a1200;border-color:var(--ojo)}.mn-grid button.hoy{outline:2px solid var(--bien);outline-offset:-2px}
.mn-tarj{background:var(--panel);border:1px solid var(--borde);border-radius:var(--r);padding:14px 16px;margin:12px 0}.mn-cab{display:flex;gap:14px;align-items:center;margin-bottom:8px}.mn-resumen{font-weight:700;margin:14px 0}.mn-fila{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.gen-form{background:var(--panel);border:1px solid var(--borde);border-radius:var(--r);padding:16px;margin:14px 0;display:grid;gap:12px;max-width:640px}.gen-form label{display:grid;gap:6px;font-size:.9rem}.gen-form label.chk{display:flex;gap:8px;align-items:center;font-size:.85rem;color:var(--suave)}.gen-form select,.gen-form input[type=number]{background:var(--panel2);border:1px solid var(--borde);border-radius:10px;padding:10px 12px;color:var(--texto);font:inherit;width:100%}.gen-tk{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:var(--panel);border:1px solid var(--borde);border-radius:var(--r);padding:10px 14px;margin:8px 0;max-width:640px}.gen-tk .gen-n{color:var(--suave);font-size:.8rem;min-width:26px}.gen-acc{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0}.gen-nota{max-width:640px}
.bola.nuevo{background:linear-gradient(135deg,#38bdf8,#0284c7);color:#04121f;border-color:#7dd3fc;box-shadow:0 0 12px rgba(56,189,248,.45)}.tarjeta.hoy{border-color:#38bdf8;box-shadow:0 0 18px rgba(56,189,248,.25)}.insignia{display:inline-block;background:#38bdf8;color:#04121f;font-size:.7rem;font-weight:800;border-radius:999px;padding:2px 8px;margin-left:6px;vertical-align:middle}tr.fila-hoy td{background:rgba(56,189,248,.08)}
.pales{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.pal{display:inline-flex;align-items:center;gap:5px;background:var(--panel2);border:1px solid var(--borde);border-radius:999px;padding:4px 10px 4px 5px}.pal .bola{min-width:2em;height:2em;font-size:.82rem}.pal.medio{border-color:#10b981}.pal.completo{border-color:var(--ojo);box-shadow:0 0 14px rgba(251,191,36,.4);background:rgba(251,191,36,.08)}.pal small{color:var(--suave);font-size:.72rem}.pal.completo small{color:var(--ojo);font-weight:700}
@keyframes meneo{0%,100%{transform:rotate(0)}25%{transform:rotate(-7deg) scale(1.12)}75%{transform:rotate(7deg) scale(1.12)}}
.tarjeta .bola.p1,.tarjeta .bola.p2,.tarjeta .bola.p3,.tarjeta .bola.pg{position:relative;font-weight:900;border-width:1px;box-shadow:inset 0 -5px 8px rgba(0,0,0,.28),inset 0 4px 6px rgba(255,255,255,.55),0 3px 9px rgba(0,0,0,.5)!important}
.tarjeta .bola.p1,.tarjeta .bola.pg{background:radial-gradient(circle at 32% 26%,#fff7b8,#facc15 55%,#b8860b)!important;color:#2a1d00!important;border-color:#fde047!important}
.tarjeta .bola.p2{background:radial-gradient(circle at 32% 26%,#ffffff,#d4d8de 55%,#6b7280)!important;color:#111827!important;border-color:#e5e7eb!important}
.tarjeta .bola.p3{background:radial-gradient(circle at 32% 26%,#ffe0b5,#d6903f 55%,#8a4b12)!important;color:#2a1300!important;border-color:#e6aa6a!important}
.tarjeta .bola.p1.ya,.tarjeta .bola.p2.ya,.tarjeta .bola.p3.ya{box-shadow:0 0 0 3px #34d399,0 0 18px rgba(52,211,153,.8),inset 0 -5px 8px rgba(0,0,0,.28),inset 0 4px 6px rgba(255,255,255,.55)!important}
.tarjeta .bola.rep::after{content:"\\26A1";position:absolute;top:-9px;right:-6px;font-size:.78em;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))}
@media(hover:hover){
.bola{transition:transform .18s,box-shadow .18s}.bola:hover{transform:translateY(-3px) scale(1.14);box-shadow:0 8px 18px -4px rgba(34,211,238,.55);cursor:default}
.tarjeta:hover .bola{animation:meneo .5s ease-in-out 1}
.tarjeta{transition:transform .18s,border-color .18s,box-shadow .18s}.tarjeta:hover{transform:translateY(-4px) scale(1.015);border-color:var(--acento);box-shadow:0 16px 34px -14px rgba(34,211,238,.5)}
.tarjeta h3 a,.tarjeta .hora{transition:color .15s}.tarjeta:hover h3 a{color:var(--acento)}
tbody tr{transition:background .15s}tbody tr:hover{background:rgba(34,211,238,.07)}
a.boton{transition:transform .15s,filter .15s,box-shadow .15s}a.boton:hover{transform:translateY(-2px);box-shadow:0 10px 22px -10px rgba(34,211,238,.7)}
.chips a,button.chip{transition:transform .15s,border-color .15s,box-shadow .15s}.chips a:hover,button.chip:hover{transform:translateY(-2px);border-color:var(--acento);box-shadow:0 8px 18px -12px rgba(34,211,238,.6)}
.pal{transition:transform .15s,box-shadow .15s}.pal:hover{transform:translateY(-2px) scale(1.04);box-shadow:0 8px 16px -10px rgba(34,211,238,.6)}
.dato,.lectura,.gen-tk,.celebra{transition:transform .18s,border-color .18s,box-shadow .18s}.dato:hover,.lectura:hover,.gen-tk:hover,.celebra:hover{transform:translateY(-2px);border-color:#36507f;box-shadow:0 12px 26px -16px rgba(34,211,238,.45)}
}
.menu .mas{position:relative}.menu .mas summary{list-style:none;cursor:pointer;color:var(--suave);padding:6px 12px;border-radius:999px;transition:background .15s,color .15s}.menu .mas summary::-webkit-details-marker{display:none}.menu .mas summary:hover,.menu .mas[open] summary{color:#fff;background:rgba(255,255,255,.07)}.menu .mas div{position:absolute;right:0;top:calc(100% + 6px);min-width:170px;background:var(--panel2);border:1px solid var(--borde);border-radius:14px;padding:6px;display:flex;flex-direction:column;box-shadow:0 14px 30px -10px rgba(0,0,0,.6);z-index:20}.menu .mas div a{white-space:nowrap}.tarjeta.compacta{min-height:0}.tarjeta.compacta:hover{transform:none}
.muro-urg{border:1px solid var(--ojo);background:linear-gradient(180deg,rgba(251,191,36,.14),rgba(251,191,36,.04));border-radius:var(--r);padding:14px 16px;margin:14px 0}.muro-urg ul,.muro-lista{margin:8px 0 0;padding-left:18px}.muro-lista li{margin:6px 0}.muro-urg a,.muro-hoy a{display:inline-block;margin-top:8px}.muro-hoy{border:1px solid var(--borde);background:var(--panel);border-radius:var(--r);padding:12px 16px;margin:14px 0}.muro-hoy p{margin:6px 0}
.menu .amplio{display:none}@media(min-width:1100px){.menu .amplio{display:inline-block}.menu .estrecho{display:none}}
@media(max-width:560px){.menu{font-size:.88rem;gap:0}.menu a,.menu .mas summary{padding:6px 8px}.menu .mas div{left:0;right:auto}}
.verif{background:var(--panel);border:1px solid var(--borde);border-radius:14px;padding:16px 18px;margin:18px 0}.verif h2{margin:0 0 10px;font-size:1.15rem}.verif form{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end}.verif label{display:flex;flex-direction:column;gap:4px;font-size:.78rem;color:var(--tenue,#94a3b8)}.verif select,.verif input{padding:10px 12px;border-radius:10px;border:1px solid var(--borde);background:#0b1020;color:#fff;font-size:1rem;min-width:140px}.verif label:not(.vfn){flex:1;min-width:120px}.verif label:not(.vfn) select{min-width:0;width:100%;text-overflow:ellipsis}.verif label:not(.vfn){min-width:150px}.verif label:nth-child(2){flex:1.6 1 190px}.verif .vfn{flex:2 1 100%;min-width:150px}@media(min-width:760px){.verif .vfn{flex:2 1 200px}}.verif .vfn input{width:100%;box-sizing:border-box}.verif button{padding:11px 20px;border-radius:10px;border:0;background:linear-gradient(135deg,#38bdf8,#818cf8);color:#04101f;font-weight:700;font-size:1rem;cursor:pointer}.vfr{margin-top:10px}.vfr ul{list-style:none;padding:0;margin:0;display:grid;gap:6px}.vfr p{margin:6px 0}.vf-ok{color:#4ade80}.vf-no,.vf-aviso{color:#94a3b8}.verif .leyenda{margin:10px 0 0}
@media(max-width:560px){.hero{padding:26px 0 14px}.rejilla{gap:12px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}.bola{min-width:2.25em;height:2.25em}.cab .in{justify-content:center}}
.heroR{padding:30px 0 6px}.heroR h1{font-size:clamp(1.5rem,4vw,2.4rem);line-height:1.15;letter-spacing:-.02em;margin:.5em 0 .6em;font-weight:800}
.hr-panel{position:relative;overflow:hidden;border:1px solid #35508a;border-radius:22px;padding:18px 14px 14px;background:radial-gradient(120% 90% at 50% -10%,rgba(34,211,238,.22),transparent 60%),radial-gradient(80% 60% at 100% 100%,rgba(251,191,36,.12),transparent 60%),linear-gradient(180deg,#14213d,#0c1426);box-shadow:0 18px 50px -18px rgba(34,211,238,.35)}
.hr-panel:before{content:'';position:absolute;inset:0;background:linear-gradient(110deg,transparent 40%,rgba(255,255,255,.07) 50%,transparent 60%);transform:translateX(-100%);animation:barrido 7s ease-in-out infinite;pointer-events:none}
@keyframes barrido{0%,60%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
.hr-cab{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 12px;margin-bottom:14px}.hr-cab strong{font-size:1.05rem}
.hr-cuenta{font-size:.82rem;color:var(--suave);background:rgba(255,255,255,.06);border:1px solid var(--borde);padding:4px 11px;border-radius:999px}.hr-cuenta.ok{color:#6ee7b7;border-color:rgba(52,211,153,.5);background:rgba(52,211,153,.12)}
.hr-bolas{display:grid;grid-template-columns:repeat(5,1fr);gap:clamp(6px,1.6vw,18px);justify-items:center}
.hb{display:flex;flex-direction:column;align-items:center;gap:8px;text-decoration:none;color:inherit;width:100%;max-width:130px}
.hb-n{display:grid;place-items:center;width:100%;aspect-ratio:1;border-radius:50%;font-weight:900;font-variant-numeric:tabular-nums;font-size:clamp(1.35rem,7.4vw,3.4rem);color:#fff;background:radial-gradient(circle at 32% 26%,#3f66b5,#16284d 70%);border:2px solid #4a6fc0;box-shadow:0 0 0 4px rgba(74,111,192,.15),0 10px 26px -6px rgba(34,211,238,.45),inset 0 -6px 14px rgba(0,0,0,.35);text-shadow:0 2px 8px rgba(0,0,0,.5);transition:transform .2s}
.hb:hover .hb-n{transform:translateY(-4px) scale(1.06)}
.hb small{font-size:clamp(.58rem,2.3vw,.78rem);color:var(--suave);text-align:center;line-height:1.15;min-height:1.2em}
.hb.ya .hb-n{color:#03150e;border-color:#a7f3d0;background:radial-gradient(circle at 32% 26%,#a7f3d0,#10b981 72%);text-shadow:none;animation:latido 2.2s ease-in-out infinite}
.hb.ya small{color:#6ee7b7;font-weight:700}
.hr-pales.ang{margin-top:18px;padding-top:14px;border-top:1px dashed rgba(167,139,250,.35)}.hr-met{margin-bottom:18px}.hr-met.ang{padding-top:14px;border-top:1px dashed rgba(167,139,250,.35)}.hr-cab2{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 12px;margin-bottom:12px}
.hr-tag{font-weight:800;font-size:.95rem;color:#93c5fd}.hr-tag.ang{color:#c4b5fd}
.hb.ang .hb-n{color:#fff;background:radial-gradient(circle at 32% 26%,#7c4fd8,#2a1458 70%);border-color:#8b5cf6;box-shadow:0 0 0 4px rgba(139,92,246,.18)}
.hb.ang.ya .hb-n{color:#03150e;border-color:#a7f3d0;background:radial-gradient(circle at 32% 26%,#a7f3d0,#10b981 72%);text-shadow:none;animation:latido 2.2s ease-in-out infinite}.hb.ang.ya small{color:#6ee7b7;font-weight:700}
.hr-prog.ang i.on{background:#a78bfa;box-shadow:0 0 10px rgba(167,139,250,.8)}
.bola.yaA{border-color:#c4b5fd;color:#1e0b3a;background:radial-gradient(circle at 32% 28%,#ddd6fe,#7c3aed);box-shadow:0 0 14px rgba(167,139,250,.5)}
.bola.ya.yaA{border-color:#fde68a;color:#04130c;background:linear-gradient(135deg,#34d399 0 50%,#a78bfa 50% 100%);box-shadow:0 0 14px rgba(167,139,250,.5)}
.tarjeta .bola.p1.yaA,.tarjeta .bola.p2.yaA,.tarjeta .bola.p3.yaA{box-shadow:0 0 0 3px #a78bfa,0 0 18px rgba(167,139,250,.8),inset 0 -5px 8px rgba(0,0,0,.28),inset 0 4px 6px rgba(255,255,255,.55)!important}
.tarjeta .bola.p1.ya.yaA,.tarjeta .bola.p2.ya.yaA,.tarjeta .bola.p3.ya.yaA{box-shadow:0 0 0 3px #34d399,0 0 0 6px #a78bfa,0 0 18px rgba(167,139,250,.8),inset 0 -5px 8px rgba(0,0,0,.28),inset 0 4px 6px rgba(255,255,255,.55)!important}
@keyframes latido{0%,100%{box-shadow:0 0 0 4px rgba(52,211,153,.2),0 0 22px rgba(52,211,153,.5)}50%{box-shadow:0 0 0 9px rgba(52,211,153,.08),0 0 44px rgba(52,211,153,.95)}}
.hr-prog{display:flex;justify-content:center;gap:8px;margin:14px 0 6px}.hr-prog i{width:28px;height:6px;border-radius:99px;background:rgba(255,255,255,.14)}.hr-prog i.on{background:#34d399;box-shadow:0 0 10px rgba(52,211,153,.8)}
.hr-next{text-align:center;margin:10px 0 4px;font-size:.95rem}.hr-next b{color:var(--ojo)}.hr-pal{text-align:center;margin:8px 0 2px;font-size:.92rem}
.hr-pie{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 14px;align-items:center;margin:10px 0 0;font-size:.78rem;color:var(--suave)}.hr-pie a{font-weight:700;font-size:.9rem}
.hr-super{margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.1);font-size:.9rem}.sp-fila{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.06);flex-wrap:wrap}.sp-fila:last-of-type{border-bottom:0}.hr-pales{margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.1);font-size:.9rem}.hr-pales .pales{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;justify-items:stretch}.hr-pales .pal{justify-content:center;flex-wrap:wrap;gap:5px;padding:5px 6px}.hr-pales .pal small{flex-basis:100%;text-align:center;font-size:.64rem;line-height:1.1}@media(min-width:700px){.hr-pales .pales{grid-template-columns:repeat(5,minmax(0,1fr))}}.hr-pales .leyenda{text-align:center;margin:6px 0 0}
.tarjeta .ult{display:block;margin-top:6px;font-size:.74rem;color:var(--suave);font-variant-numeric:tabular-nums}
.tarjeta.salio{position:relative;overflow:hidden;border-color:rgba(250,204,21,.5);background:linear-gradient(160deg,rgba(250,204,21,.10),rgba(20,30,58,.92) 46%);box-shadow:0 0 0 1px rgba(250,204,21,.10),0 14px 34px -16px rgba(250,204,21,.55)}
.tarjeta.salio:before{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(115deg,transparent 38%,rgba(255,255,255,.10) 50%,transparent 62%);transform:translateX(-120%);animation:brillo 7s ease-in-out 1.2s infinite}
@keyframes brillo{0%,55%{transform:translateX(-120%)}100%{transform:translateX(120%)}}
.insig{display:inline-flex;align-items:center;gap:6px;margin:0 0 8px;padding:3px 10px 3px 8px;border-radius:999px;font-size:.66rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase}
.insig i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 0 0 currentColor;animation:latido 1.8s ease-out infinite}
.insig.hoy{color:#34d399;background:rgba(52,211,153,.12);border:1px solid rgba(52,211,153,.4)}
.insig.esp{color:#fbbf24;background:rgba(251,191,36,.10);border:1px solid rgba(251,191,36,.35)}
@keyframes latido{0%{box-shadow:0 0 0 0 rgba(255,255,255,.45)}70%,100%{box-shadow:0 0 0 7px rgba(255,255,255,0)}}
.tarjeta.espera{border-style:dashed;border-color:rgba(251,191,36,.35)}
.tarjeta .cuenta{display:block;margin:2px 0 8px;font-size:.84rem;font-weight:700;color:#fbbf24;font-variant-numeric:tabular-nums}
.bolas.fant{gap:7px;margin-bottom:2px}
.bola.fant{color:rgba(148,163,184,.55);background:linear-gradient(100deg,rgba(148,163,184,.10) 30%,rgba(148,163,184,.26) 50%,rgba(148,163,184,.10) 70%) 0 0/220% 100%;border:1px dashed rgba(148,163,184,.4);box-shadow:none;animation:cargando 1.7s linear infinite;animation-delay:calc(var(--i,0)*.12s)}
@keyframes cargando{to{background-position:-220% 0}}
.js .tarjeta.salio:not(.vista) .bola{opacity:0;transform:scale(.3) translateY(8px)}
.tarjeta.salio.vista .bola{animation:aparece .6s cubic-bezier(.2,.9,.3,1.35) both;animation-delay:calc(var(--i,0)*45ms)}
@keyframes aparece{0%{opacity:0;transform:scale(.3) translateY(8px)}100%{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.tarjeta.salio:before,.insig i,.bola.fant,.tarjeta.salio.vista .bola{animation:none!important}.js .tarjeta.salio:not(.vista) .bola{opacity:1;transform:none}}
.tarjeta .viejo{display:block;margin-top:4px;opacity:.8}
.tarjeta .viejo .bola,.tarjeta .viejo .bola.p1,.tarjeta .viejo .bola.p2,.tarjeta .viejo .bola.p3,.tarjeta .viejo .bola.pg{background:radial-gradient(circle at 32% 26%,#cbd5e1,#94a3b8 60%,#64748b)!important;color:#0f172a!important;border-color:#e2e8f0!important;box-shadow:none!important;filter:grayscale(1);opacity:1}
@media(max-width:560px){.heroR{padding-top:16px}.heroR h1{font-size:1.18rem;margin:.4em 0 .5em}.heroR .vivo{font-size:.74rem;padding:4px 10px}}
@media(min-width:900px){.hr-panel{padding:26px 34px 20px}.hr-bolas{max-width:820px;margin:0 auto}.hr-cab strong{font-size:1.3rem}}
.dtabs{display:flex;gap:8px;margin:18px 0 12px;flex-wrap:wrap}.dtabs button{font:inherit;font-weight:700;cursor:pointer;color:var(--suave);background:var(--panel2);border:1px solid var(--borde);border-radius:999px;padding:8px 18px;transition:all .15s}.dtabs button:hover{color:#fff;border-color:#4a6fc0}.dtabs button.on{color:#03150e;background:linear-gradient(135deg,#6ee7b7,#22d3ee);border-color:transparent;box-shadow:0 6px 18px -6px rgba(34,211,238,.6)}.dpan[hidden]{display:none}
.tarjeta{position:relative}.tarjeta[hidden]{display:none}.filtros{margin:14px 0 4px}.ftr-chips{display:flex;gap:8px;flex-wrap:wrap}.ftr-q{width:100%;max-width:420px;margin-top:10px;background:var(--panel2);border:1px solid var(--borde);border-radius:12px;padding:10px 14px;color:var(--texto);font:inherit}.ftr-q:focus{outline:2px solid var(--acento)}.ftr-no{display:none!important}.tarjeta[data-h]{cursor:pointer}.tarjeta .hist{margin-top:10px;padding-top:8px;border-top:1px dashed var(--borde);font-size:.82rem;text-align:left}.hist .hf{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:3px 0}.hist .hd{color:var(--tenue,#8a93ad);white-space:nowrap}.hist .hn{font-weight:700;white-space:nowrap;font-size:.8rem}.hist .hn b:first-child{color:#f5c542}.hist .hm{display:block;margin-top:6px;color:var(--acento)}.hist-pista{font-size:.75rem;opacity:.7;margin:2px 0 8px}.tarjeta .fav{position:absolute;top:6px;right:6px;width:30px;height:30px;border:0;border-radius:50%;background:transparent;color:var(--suave);font-size:1.2rem;line-height:1;cursor:pointer;padding:0}.tarjeta .fav:hover{color:var(--ojo);background:rgba(251,191,36,.12)}.tarjeta.esfav{border-color:rgba(251,191,36,.55);box-shadow:0 0 18px -6px rgba(251,191,36,.5)}.tarjeta.esfav .fav{color:var(--ojo)}.tarjeta h3{padding-right:26px}.dtabs .dfav{margin-left:auto;font:inherit;font-weight:700;cursor:pointer;color:var(--ojo);background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.45);border-radius:999px;padding:8px 14px}.dtabs .dfav.on{color:#1a1200;background:var(--ojo)}.dtabs .dfav[hidden]{display:none}
.hr-tg{display:block;text-align:center;margin:12px 0 0;padding:10px 14px;border-radius:12px;font-weight:700;font-size:.92rem;color:#fff;text-decoration:none;background:linear-gradient(135deg,#229ed9,#1b7fb8);box-shadow:0 8px 20px -8px rgba(34,158,217,.7)}.hr-tg:hover{filter:brightness(1.1)}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

function pagina({ ruta, titulo, descripcion, cuerpo, indexar = true }) {
  const canon = SITE_URL + ruta;
  const ads = ADSENSE_CLIENT ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(ADSENSE_CLIENT)}" crossorigin="anonymous"></script>` : '';
  return `<!DOCTYPE html>
<html lang="es-DO"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titulo)}</title><meta name="description" content="${esc(descripcion)}">
<link rel="canonical" href="${esc(canon)}">${indexar ? '' : '<meta name="robots" content="noindex">'}
<meta property="og:type" content="website"><meta property="og:title" content="${esc(titulo)}"><meta property="og:description" content="${esc(descripcion)}"><meta property="og:url" content="${esc(canon)}"><meta property="og:site_name" content="${NOMBRE_SITIO}">
<meta name="google-site-verification" content="6MC7HwNcVNURJxS10NwuWc8ULNkpL6qQSwQKE6moCt8" /><link rel="stylesheet" href="${url('/estilos.css')}?v=${require('crypto').createHash('md5').update(CSS).digest('hex').slice(0,8)}">${ads}<script data-goatcounter="https://reydisradar.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>
</head><body>
<header class="cab"><div class="in"><a class="logo" href="${url('/')}">Reydis <span>Radar</span></a>
<nav class="menu"><a href="${url('/')}">Hoy</a><a href="${url('/muro/')}">Muro</a><a href="${url('/jugadas/')}">Jugadas</a><a href="${url('/jugadas2/')}">Jugadas 2</a><a href="${url('/jugadas3/')}">Jugadas 3</a><a href="${url('/jugadas4/')}">Jugadas 4</a><a href="${url('/loto/')}">Loto</a><a href="${url('/anguila-super/')}">Anguila Súper</a><a href="${url('/pales/')}">Palés</a><a href="${url('/loterias/')}">Loterías</a><a href="${url('/juegos/')}">Kino y más</a><a class="amplio" href="${url('/numeros/')}">Números</a><a class="amplio" href="${url('/repeticiones/')}">Repetidos</a><a class="amplio" href="${url('/resultados/')}">Historial</a><a class="amplio" href="${url('/horarios-especiales/')}">Fiestas</a><a class="amplio" href="${url('/guias/')}">Guías</a><a class="amplio" href="${url('/como-funciona/')}">Cómo funciona</a><details class="mas estrecho"><summary>Más ▾</summary><div><a href="${url('/numeros/')}">Números</a><a href="${url('/repeticiones/')}">Repetidos</a><a href="${url('/resultados/')}">Historial</a><a href="${url('/horarios-especiales/')}">Fiestas</a><a href="${url('/guias/')}">Guías</a><a href="${url('/como-funciona/')}">Cómo funciona</a></div></details></nav></div></header>
<main>${cuerpo}</main>
<footer><div class="in"><p><strong>${NOMBRE_SITIO}</strong> · Resultados y estadísticas reales de las loterías dominicanas. Vende claridad, no esperanza.</p>
<p>Los resultados se publican tal como los dan las fuentes; ante cualquier duda, el resultado oficial es el de cada lotería. Las estadísticas describen el pasado y <strong>no predicen</strong> el próximo sorteo. Juega con responsabilidad y solo lo que puedas perder. Solo mayores de 18 años.</p>
<p><a href="${url('/guias/')}">Guías</a> · <a href="${url('/lectura/')}">Lecturas</a> · <a href="${url('/como-funciona/')}">Cómo funciona</a> · <a href="${url('/sobre-nosotros/')}">Sobre nosotros</a> · <a href="${url('/contacto/')}">Contacto</a> · <a href="${url('/terminos/')}">Términos</a> · <a href="${url('/privacidad/')}">Privacidad</a> · Actualizado: ${esc(fechaCorta(fechaRD()))}, ${esc(horaRD())} (hora RD)</p></div></footer>
</body></html>`;
}

const ctaTelegram = () => `<div class="cta"><strong>📲 Resultados por Telegram.</strong> Únete a nuestro canal gratis y recibe los resultados apenas salen. Solo información, sin predicciones. <a href="https://t.me/reydis_resultados" target="_blank" rel="noopener">Unirme al canal</a></div>`;
const avisoHonesto = () => `<div class="aviso">🔎 <strong>Claro y sin cuentos:</strong> cada sorteo es independiente. Que un número esté "caliente" o "atrasado" describe lo que ya pasó, no lo que va a salir. Nuestro laboratorio probó 12 métodos con datos reales y ninguno le ganó al azar. Usa estos datos para informarte, no como garantía.</div>`;

function colorMapa(v, max) {
  const t = max ? v / max : 0;
  const h = 220 - Math.round(t * 200); // azul (frío) → rojo (caliente)
  return `hsl(${h} 70% ${22 + Math.round(t * 20)}%)`;
}

// ── Radar: números del día, marcador contra el azar y jaladeras ────────────
const PESOS = [60, 8, 4];          // 1.er, 2.º y 3.er premio (como el motor del bot)
const PL = 1 - Math.pow(0.99, 3);  // prob. de que un número salga en un sorteo
const VENT_RADAR = 30, K_RADAR = 5, DIAS_MARCADOR = 60;

function puntajes(dias, hasta) {
  const pts = Array(100).fill(0);
  for (const d of dias.slice(Math.max(0, hasta - VENT_RADAR), hasta))
    for (const nums of Object.values(d.quinielas)) nums.forEach((n, i) => { pts[n] += PESOS[i] || 0; });
  return pts;
}

// 🧪 Prueba (solo registro, no se publica): ¿sirven las Anguila de la mañana/tarde temprana como pista para los sorteos que vienen después?
// Cada día: con las Anguila por hora ya sorteadas (hora < corte) se arman 5 números (mismos pesos 60/8/4 del Radar) y se cuenta cuántos salen en las
// quinielas que sortean después del corte. Se compara con 5 números al azar (Monte Carlo con los mismos sorteos) y con el Radar actual en los mismos días.
function backtestAnguilas(dias) {
  const hh = t => { const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(t || ''); if (!m) return null; let h = +m[1] % 12; if (/PM/i.test(m[3])) h += 12; return h + (+m[2]) / 60; };
  const horaDe = {}; for (const l of LOTERIAS) horaDe[l.clave] = hh(l.hora);
  let sem = 12345; const rnd = () => { sem |= 0; sem = (sem + 0x6D2B79F5) | 0; let t = Math.imul(sem ^ (sem >>> 15), 1 | sem); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const azar5 = () => { const s = new Set(); while (s.size < 5) s.add(Math.floor(rnd() * 100)); return [...s]; };
  const SIMS = 2000, out = [];
  const evalua = (nombre, picksDe, dep) => { // dep(d, i) → { picks, objetivo: Set de números que salieron en los sorteos de después, nObj }
    const dd = []; for (let i = 0; i < dias.length; i++) { const r = picksDe(dias[i], i); if (r) dd.push(r); }
    if (dd.length < 20) { out.push(`[BACKTEST-ANG] ${nombre}: pocos días (${dd.length})`); return; }
    let hits = 0; for (const r of dd) hits += r.picks.filter(n => r.obj.has(n)).length;
    const sims = []; for (let s = 0; s < SIMS; s++) { let h = 0; for (const r of dd) h += azar5().filter(n => r.obj.has(n)).length; sims.push(h); }
    const med = sims.reduce((a, b) => a + b, 0) / SIMS, sd = Math.sqrt(sims.reduce((a, b) => a + (b - med) ** 2, 0) / SIMS);
    const p = (sims.filter(x => x >= hits).length + 1) / (SIMS + 1);
    out.push(`[BACKTEST-ANG] ${nombre}: ${dd.length} días · aciertos ${hits} (${(hits / dd.length).toFixed(3)} por día) · azar esperaba ${med.toFixed(1)} (${(med / dd.length).toFixed(3)}) ± ${sd.toFixed(1)} · z=${((hits - med) / (sd || 1)).toFixed(2)} · p=${p.toFixed(3)}`);
  };
  for (const [corte, desde] of [[12, 13], [15, 16]]) { // corte 12: Anguila 8, 9 y 11 AM → quinielas desde la 1:00 PM; corte 15: Anguila hasta las 2 PM → quinielas desde las 4:00 PM
    const objDe = d => { const o = new Set(); let n = 0; for (const [k, nums] of Object.entries(d.quinielas)) { const h = horaDe[k]; if (h != null && h >= desde) { n++; nums.forEach(x => o.add(x)); } } return n >= 3 ? o : null; };
    evalua(`Anguila antes de las ${corte}:00 → sorteos desde las ${desde}:00`, d => {
      const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < corte); const obj = objDe(d); if (hs.length < 3 || !obj) return null;
      const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, i) => pts.set(n, (pts.get(n) || 0) + (PESOS[i] || 0))));
      const picks = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]); return picks.length === 5 ? { picks, obj } : null;
    });
    const idx = new Map(dias.map((d, i) => [d.fecha, i]));
    evalua(`Radar actual (mismos días, mismos sorteos desde las ${desde}:00)`, d => {
      const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < corte); const obj = objDe(d); const i = idx.get(d.fecha); if (hs.length < 3 || !obj || i < 10) return null;
      return { picks: topN(puntajes(dias, i)), obj };
    });
  }
  return out;
}

// 🧪 Igual que la anterior pero con palés y súper palés (solo registro). Palé: los dos números de una pareja salen en el mismo sorteo de después del corte.
// Súper palé: los dos números salen como 1.er premio de dos loterías distintas de después del corte (cada pareja de números × pareja de loterías es un boleto).
function backtestPalesSuper(dias) {
  const hh = t => { const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(t || ''); if (!m) return null; let h = +m[1] % 12; if (/PM/i.test(m[3])) h += 12; return h + (+m[2]) / 60; };
  const horaDe = {}; for (const l of LOTERIAS) horaDe[l.clave] = hh(l.hora);
  let sem = 777; const rnd = () => { sem |= 0; sem = (sem + 0x6D2B79F5) | 0; let t = Math.imul(sem ^ (sem >>> 15), 1 | sem); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const azar5 = () => { const x = new Set(); while (x.size < 5) x.add(Math.floor(rnd() * 100)); return [...x]; };
  const SIMS = 1000, out = [];
  const pares = a => { const r = []; for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) r.push([a[i], a[j]]); return r; };
  const palesDe = (picks, ts) => pares(picks).filter(([a, b]) => ts.some(t => t.includes(a) && t.includes(b))).length;
  const superDe = (picks, ps) => { let h = 0; for (const [a, b] of pares(picks)) for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if ((ps[i] === a && ps[j] === b) || (ps[i] === b && ps[j] === a)) h++; return h; };
  const evalua = (nombre, dd, fn, unidad) => {
    if (dd.length < 20) { out.push(`[BACKTEST-PS] ${nombre}: pocos días (${dd.length})`); return; }
    let hits = 0, bol = 0; for (const r of dd) { hits += fn(r.picks, r); bol += unidad(r); }
    const sims = []; for (let s = 0; s < SIMS; s++) { let h = 0; for (const r of dd) h += fn(azar5(), r); sims.push(h); }
    const med = sims.reduce((a, b) => a + b, 0) / SIMS, sd = Math.sqrt(sims.reduce((a, b) => a + (b - med) ** 2, 0) / SIMS);
    const pv = (sims.filter(x => x >= hits).length + 1) / (SIMS + 1);
    out.push(`[BACKTEST-PS] ${nombre}: ${dd.length} días · aciertos ${hits} · azar esperaba ${med.toFixed(1)} ± ${sd.toFixed(1)} · p=${pv.toFixed(3)} · boletos jugados ${bol}`);
  };
  const idx = new Map(dias.map((d, i) => [d.fecha, i]));
  for (const [corte, desde] of [[12, 13], [15, 16]]) {
    const dd = { ang: [], rad: [] };
    for (const d of dias) {
      const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < corte); if (hs.length < 3) continue;
      const ts = [], ps = []; // sorteos de después del corte: todos los números / el 1.er premio
      for (const [k, nums] of Object.entries(d.qps)) { const m = /^ang_(\d+)$/.exec(k); const h = m ? +m[1] : horaDe[k]; if (h != null && h >= desde) { ts.push(nums); ps.push(nums[0]); } }
      if (ts.length < 3) continue;
      const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, i) => pts.set(n, (pts.get(n) || 0) + (PESOS[i] || 0))));
      const pa = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]); if (pa.length < 5) continue;
      dd.ang.push({ picks: pa, ts, ps });
      const i = idx.get(d.fecha); if (i >= 10) dd.rad.push({ picks: topN(puntajes(dias, i)), ts, ps });
    }
    const bolP = r => 10, bolS = r => 10 * (r.ps.length * (r.ps.length - 1) / 2);
    evalua(`PALÉ · Anguila antes de las ${corte}:00 → sorteos desde las ${desde}:00`, dd.ang, (pk, r) => palesDe(pk, r.ts), bolP);
    evalua(`PALÉ · Radar actual (mismos días)`, dd.rad, (pk, r) => palesDe(pk, r.ts), bolP);
    evalua(`SÚPER · Anguila antes de las ${corte}:00 → sorteos desde las ${desde}:00`, dd.ang, (pk, r) => superDe(pk, r.ps), bolS);
    evalua(`SÚPER · Radar actual (mismos días)`, dd.rad, (pk, r) => superDe(pk, r.ps), bolS);
  }
  return out;
}
// 🧪 ¿Cambia algo jugar con menos números (2, 3, 4 o 5) o con menos loterías? Solo registro.
// Mide dinero real: cuánto se juega y cuánto vuelve (palé 1000/1000/100 por RD$1, súper palé 3000, tripleta 20000 con 3 y 100 con 2), contra números al azar.
// "top8" = las 8 loterías donde mejor salieron los números de ese método en los 30 días ANTERIORES (nunca mira el futuro); "azar8" = 8 loterías al azar.
// Une el historial de enloteria (CSV bajado de su portal) a los días de la base, SOLO para las pruebas privadas de Jugadas 3. No cambia nada de lo publicado.
function diasAmpliados(dias) {
  let H; try { H = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'datos', 'historial-3.json'), 'utf8')); } catch (e) { console.log('[HIST3] sin archivo:', e.message); return dias; }
  const extH = {}; for (const d of dias) { const eh = (d.ext && d.ext._h) || {}; for (const k of Object.keys(eh)) if (eh[k] != null) extH[k] = eh[k]; }
  const horaFija = { ext_georgia_noche: 24.6, ext_new_jersey_noche: 24 };
  const porFecha = new Map(dias.map(d => [d.fecha, { ...d, quinielas: { ...d.quinielas }, qps: { ...d.qps }, angH: { ...d.angH }, ext: { ...(d.ext || {}), _h: { ...((d.ext && d.ext._h) || {}) } } }]));
  let nuevos = 0, rellenos = 0;
  for (const [fecha, reg] of Object.entries(H)) {
    let d = porFecha.get(fecha); if (!d) { d = { fecha, quinielas: {}, qps: {}, angH: {}, ext: { _h: {} }, otros: [] }; porFecha.set(fecha, d); nuevos++; }
    for (const [k, nums] of Object.entries(reg)) {
      if (k.startsWith('q:')) { const c = k.slice(2); if (!d.quinielas[c]) { d.quinielas[c] = nums; d.qps[c] = nums; rellenos++; } }
      else if (k.startsWith('h:')) { const h = +k.slice(2); if (!d.angH[h]) { d.angH[h] = nums; rellenos++; } }
      else if (k.startsWith('e:')) { const e = k.slice(2); if (!d.ext[e]) { d.ext[e] = nums; const hh = extH[e] != null ? extH[e] : horaFija[e]; if (hh != null) d.ext._h[e] = hh; rellenos++; } }
    }
  }
  const lista = [...porFecha.values()].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  console.log(`[HIST3] ${lista.length} días (${nuevos} días nuevos, ${rellenos} sorteos añadidos) · ${lista[0].fecha} → ${lista[lista.length - 1].fecha}`);
  return lista;
}

function backtestSeleccion(diasBase, KP = 3) { const dias = diasAmpliados(diasBase); // FASE 1: ¿cuánto saca la suerte pura eligiendo las 8 mejores loterías? (solo registro privado)
  const hh = t => { const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(t || ''); if (!m) return null; let h = +m[1] % 12; if (/PM/i.test(m[3])) h += 12; return h + (+m[2]) / 60; };
  const horaDe = {}; for (const l of LOTERIAS) horaDe[l.clave] = hh(l.hora);
  let sem = 4242; const rnd = () => { sem |= 0; sem = (sem + 0x6D2B79F5) | 0; let t = Math.imul(sem ^ (sem >>> 15), 1 | sem); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const azarK = k => { const x = new Set(); while (x.size < k) x.add(Math.floor(rnd() * 100)); return [...x]; };
  const comb = (a, k) => { const r = []; const f = (i, cur) => { if (cur.length === k) { r.push(cur.slice()); return; } for (let j = i; j < a.length; j++) { cur.push(a[j]); f(j + 1, cur); cur.pop(); } }; f(0, []); return r; };
  const PP = { '0-1': 1000, '0-2': 1000, '1-2': 100 };
  const pagoPale = (pk, draws) => { let jug = 0, cob = 0; const pr = comb(pk, 2); for (const d of draws) { jug += pr.length; for (const [a, b] of pr) { const ia = d.nums.indexOf(a), ib = d.nums.indexOf(b); if (ia >= 0 && ib >= 0 && ia !== ib) cob += PP[[ia, ib].sort().join('-')] || 0; } } return [jug, cob]; };
  const pagoSuper = (pk, draws) => { const D = draws.slice().sort((x, y) => x.h - y.h), n = D.length; const lp = n >= 3 ? D.map((x, i) => [x, D[(i + 1) % n]]) : n === 2 ? [[D[0], D[1]]] : []; const pr = comb(pk, 2); let jug = lp.length * pr.length, cob = 0; for (const [X, Y] of lp) for (const [a, b] of pr) if ((X.nums[0] === a && Y.nums[0] === b) || (X.nums[0] === b && Y.nums[0] === a)) cob += 3000; return [jug, cob]; };
  const pagoTrip = (pk, draws) => { const tr = comb(pk, 3); let jug = 0, cob = 0; for (const d of draws) { jug += tr.length; const set = new Set(d.nums); for (const t of tr) { const m = t.filter(x => set.has(x)).length; if (m === 3) cob += 20000; else if (m === 2) cob += 100; } } return [jug, cob]; };
  const hoyISO = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  const idx = new Map(dias.map((d, i) => [d.fecha, i])), desde = 13, corte = 12;
  const regs = [];
  for (const d of dias) {
    if (d.fecha >= hoyISO) continue;
    const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < corte); if (hs.length < 3) continue;
    const draws = []; for (const [k, nums] of Object.entries(d.qps || {})) { if (/^ang_\d+$/.test(k)) continue; const h = horaDe[k]; if (h != null && h >= desde && nums && nums.length >= 3) draws.push({ k, h, nums: nums.slice(0, 3) }); }
    for (const [hk, nums] of Object.entries(d.angH || {})) { const h = +hk; if (h >= desde && h < 24 && nums && nums.length >= 3) draws.push({ k: 'ang_' + h, h, nums: nums.slice(0, 3) }); }
    const eh = (d.ext && d.ext._h) || {}; for (const [k, nums] of Object.entries(d.ext || {})) { if (k === '_h') continue; const h = eh[k]; if (h != null && h >= desde && h < 24 && nums.length >= 3) draws.push({ k, h, nums: nums.slice(0, 3) }); }
    if (draws.length < 8) continue;
    const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, i) => pts.set(n, (pts.get(n) || 0) + (PESOS[i] || 0))));
    const ang = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, KP).map(x => x[0]); const i = idx.get(d.fecha);
    const rad = i >= 10 ? topN(puntajes(dias, i)).slice(0, KP) : null;
    regs.push({ fecha: d.fecha, draws, picks: { Anguila: ang.length === KP ? ang : null, Radar: rad && rad.length === KP ? rad : null } });
  }
  // procedimiento completo, hacia adelante: elige las 8 loterías con más "2 o más de mis 3 números" en los 30 días anteriores y juega palé / súper / tripleta
  const procedimiento = (R, metodo) => {
    const hist = []; const T = { 'Palé': [0, 0], 'Súper palé': [0, 0], 'Tripleta': [0, 0] };
    for (const r of R) {
      const pk = r.picks[metodo]; if (!pk) continue;
      const sc = {}; for (const h of hist.slice(-30)) for (const k of Object.keys(h)) sc[k] = (sc[k] || 0) + h[k];
      const sel = r.draws.slice().sort((x, y) => (sc[y.k] || 0) - (sc[x.k] || 0) || x.h - y.h).slice(0, 8);
      let a = pagoPale(pk, sel); T['Palé'][0] += a[0]; T['Palé'][1] += a[1];
      a = pagoSuper(pk, sel); T['Súper palé'][0] += a[0]; T['Súper palé'][1] += a[1];
      a = pagoTrip(pk, sel); T['Tripleta'][0] += a[0]; T['Tripleta'][1] += a[1];
      const h = {}; for (const d of r.draws) h[d.k] = d.nums.filter(n => pk.includes(n)).length >= 2 ? 1 : 0; hist.push(h);
    }
    return T;
  };
  // hipótesis nula: cada lotería conserva sus números pero se reparte al azar entre sus días (rompe la relación con los 3 números elegidos)
  const barajar = R => {
    const porK = {}; R.forEach((r, i) => r.draws.forEach((d, j) => (porK[d.k] = porK[d.k] || []).push([i, j])));
    const nuevo = R.map(r => ({ ...r, draws: r.draws.map(d => ({ ...d })) }));
    for (const lista of Object.values(porK)) { const nums = lista.map(([i, j]) => R[i].draws[j].nums); for (let a = nums.length - 1; a > 0; a--) { const b = Math.floor(rnd() * (a + 1)); [nums[a], nums[b]] = [nums[b], nums[a]]; } lista.forEach(([i, j], t) => { nuevo[i].draws[j].nums = nums[t]; }); }
    return nuevo;
  };
  const out = [`[SELEC${KP}] ${regs.length} días · ${new Set(regs.flatMap(r => r.draws.map(d => d.k))).size} loterías distintas · ${KP} números · 8 loterías por día (sorteos desde las ${desde}:00)`];
  const SIMS = 300, MET = ['Anguila', 'Radar'], JG = ['Palé', 'Súper palé', 'Tripleta'];
  for (const metodo of MET) {
    const R = regs.filter(r => r.picks[metodo]); if (R.length < 30) { out.push(`[SELEC] ${metodo}: solo ${R.length} días, no alcanza`); continue; }
    const real = procedimiento(R, metodo), nulo = { 'Palé': [], 'Súper palé': [], 'Tripleta': [], 'Total': [] };
    for (let s = 0; s < SIMS; s++) { const T = procedimiento(barajar(R), metodo); let J = 0, C = 0; for (const g of JG) { nulo[g].push(T[g][1] / T[g][0]); J += T[g][0]; C += T[g][1]; } nulo['Total'].push(C / J); }
    let Jr = 0, Cr = 0; for (const g of JG) { Jr += real[g][0]; Cr += real[g][1]; }
    const filas = [...JG.map(g => [g, real[g][1] / real[g][0], real[g][0], real[g][1], nulo[g]]), ['Total', Cr / Jr, Jr, Cr, nulo['Total']]];
    for (const [g, ret, J, C, arr] of filas) {
      const med = arr.reduce((a, b) => a + b, 0) / arr.length, sd = Math.sqrt(arr.reduce((a, b) => a + (b - med) ** 2, 0) / arr.length), srt = arr.slice().sort((a, b) => a - b);
      const p95 = srt[Math.floor(0.95 * (srt.length - 1))], mayores = arr.filter(x => x >= ret).length;
      out.push(`[SELEC${KP}] ${metodo} · ${g}: ${R.length} días · jugado RD$${J} cobrado RD$${C} (vuelve ${(100 * ret).toFixed(0)}%) · suerte pura ${(100 * med).toFixed(0)}% ± ${(100 * sd).toFixed(0)} (95% de las veces menos de ${(100 * p95).toFixed(0)}%) · la suerte lo iguala o supera en ${mayores} de ${arr.length} intentos`);
    }
  }
  return out;
}

function backtestTamano(dias) {
  const hh = t => { const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(t || ''); if (!m) return null; let h = +m[1] % 12; if (/PM/i.test(m[3])) h += 12; return h + (+m[2]) / 60; };
  const horaDe = {}; for (const l of LOTERIAS) horaDe[l.clave] = hh(l.hora);
  let sem = 4242; const rnd = () => { sem |= 0; sem = (sem + 0x6D2B79F5) | 0; let t = Math.imul(sem ^ (sem >>> 15), 1 | sem); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const azarK = k => { const x = new Set(); while (x.size < k) x.add(Math.floor(rnd() * 100)); return [...x]; };
  const comb = (a, k) => { const r = []; const f = (i, cur) => { if (cur.length === k) { r.push(cur.slice()); return; } for (let j = i; j < a.length; j++) { cur.push(a[j]); f(j + 1, cur); cur.pop(); } }; f(0, []); return r; };
  const PP = { '0-1': 1000, '0-2': 1000, '1-2': 100 };
  const pagoPale = (pk, draws) => { let jug = 0, cob = 0; const pr = comb(pk, 2); for (const d of draws) { jug += pr.length; for (const [a, b] of pr) { const ia = d.nums.indexOf(a), ib = d.nums.indexOf(b); if (ia >= 0 && ib >= 0 && ia !== ib) cob += PP[[ia, ib].sort().join('-')] || 0; } } return [jug, cob]; };
  const pagoSuper = (pk, draws) => { const D = draws.slice().sort((x, y) => x.h - y.h), n = D.length; const lp = n >= 3 ? D.map((x, i) => [x, D[(i + 1) % n]]) : n === 2 ? [[D[0], D[1]]] : []; const pr = comb(pk, 2); let jug = lp.length * pr.length, cob = 0; for (const [X, Y] of lp) for (const [a, b] of pr) if ((X.nums[0] === a && Y.nums[0] === b) || (X.nums[0] === b && Y.nums[0] === a)) cob += 3000; return [jug, cob]; };
  const pagoTrip = (pk, draws) => { const tr = comb(pk, 3); let jug = 0, cob = 0; for (const d of draws) { jug += tr.length; const set = new Set(d.nums); for (const t of tr) { const m = t.filter(x => set.has(x)).length; if (m === 3) cob += 20000; else if (m === 2) cob += 100; } } return [jug, cob]; };
  const JUEGOS = { 'Palé': pagoPale, 'Súper palé': pagoSuper, 'Tripleta': pagoTrip };
  const desde = 13, corte = 12, idx = new Map(dias.map((d, i) => [d.fecha, i]));
  const regs = [];
  for (const d of dias) {
    const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < corte); if (hs.length < 3) continue;
    const draws = []; for (const [k, nums] of Object.entries(d.qps)) { const m = /^ang_(\d+)$/.exec(k); const h = m ? +m[1] : horaDe[k]; if (h != null && h >= desde && nums && nums.length >= 3) draws.push({ k, h, nums: nums.slice(0, 3) }); }
    if (draws.length < 8) continue;
    const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, i) => pts.set(n, (pts.get(n) || 0) + (PESOS[i] || 0))));
    const ang = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]); const i = idx.get(d.fecha);
    regs.push({ fecha: d.fecha, draws, ranked: { Anguila: ang.length === 5 ? ang : null, Radar: i >= 10 ? topN(puntajes(dias, i)) : null } });
  }
  const out = [`[TAMANO] ${regs.length} días con sorteos desde las ${desde}:00 (mínimo 8 sorteos)`];
  const SIMS = 150;
  for (const metodo of ['Anguila', 'Radar']) {
    const R = regs.filter(r => r.ranked[metodo]);
    // marcador de cada lotería en los 30 días anteriores: ¿salieron 2 o más de los 5 números de ese método en su sorteo?
    const historia = []; const subs = R.map(r => { const sc = {}; for (const h of historia.slice(-30)) for (const k of Object.keys(h)) sc[k] = (sc[k] || 0) + h[k]; const top8 = r.draws.slice().sort((x, y) => (sc[y.k] || 0) - (sc[x.k] || 0) || x.h - y.h).slice(0, 8); const fl = {}; for (const d of r.draws) fl[d.k] = d.nums.filter(n => r.ranked[metodo].includes(n)).length >= 2 ? 1 : 0; historia.push(fl); return top8; });
    for (const juego of Object.keys(JUEGOS)) {
      const f = JUEGOS[juego];
      for (const k of juego === 'Tripleta' ? [3, 4, 5] : [2, 3, 4, 5]) {
        const medir = (modo) => { let J = 0, C = 0; R.forEach((r, i) => { const pk = r.ranked[metodo].slice(0, k); const draws = modo === 'todas' ? r.draws : modo === 'top8' ? subs[i] : r.draws.slice().sort(() => rnd() - 0.5).slice(0, 8); const [j, c] = f(pk, draws); J += j; C += c; }); return [J, C]; };
        const [J, C] = medir('todas'), [J8, C8] = medir('top8');
        let a8 = 0; for (let s = 0; s < 40; s++) { const [j, c] = medir('azar8'); a8 += c / j; } a8 /= 40;
        const sims = []; for (let s = 0; s < SIMS; s++) { let j = 0, c = 0; for (const r of R) { const [jj, cc] = f(azarK(k), r.draws); j += jj; c += cc; } sims.push(c / j); }
        const med = sims.reduce((a, b) => a + b, 0) / SIMS, sd = Math.sqrt(sims.reduce((a, b) => a + (b - med) ** 2, 0) / SIMS);
        out.push(`[TAMANO] ${metodo} · ${juego} · ${k} números: ${R.length} días · todas las loterías jugado RD$${J} cobrado RD$${C} (vuelve ${(100 * C / J).toFixed(0)}%) · azar ${(100 * med).toFixed(0)}% ± ${(100 * sd).toFixed(0)} · 8 loterías (top 30d) jugado RD$${J8} cobrado RD$${C8} (${(100 * C8 / J8).toFixed(0)}%) · 8 al azar ${(100 * a8).toFixed(0)}%`);
      }
    }
  }
  return out;
}
const topN = (pts, k = K_RADAR) => pts.map((p, n) => ({ n, p })).sort((a, b) => b.p - a.p || a.n - b.n).slice(0, k).map(x => x.n);
// Anguila de cada hora que Loteka vende en palé y súper palé (mismas claves que server.js: ANGUILAS_PALE). Se suman a las 20 quinielas SOLO en palé y súper palé.
const ANGUILAS_PS = { ang_16: 'Anguila 4:00 PM', ang_17: 'Anguila 5:00 PM', ang_19: 'Anguila 7:00 PM', ang_20: 'Anguila 8:00 PM', ang_22: 'Anguila 10:00 PM' };
const nombreLoteria = k => ANGUILAS_PS[k] || (LOTERIAS.find(l => l.clave === k) || { nombre: k }).nombre;
// 🎲 Palés: todas las parejas entre los 5 números del día (10 parejas). Un palé sale si los dos números caen en el mismo sorteo.
const PARES_PROB = 3 / 4950; // en un sorteo salen 3 números = 3 parejas posibles de las 4,950 que existen
const paresDe = a => { const o = []; for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) o.push([a[i], a[j]]); return o; };
// 🔗 Súper Palé: el 1.er premio de dos loterías DISTINTAS el mismo día (cualquier combinación de quinielas; los juegos especiales no entran).
// Un boleto es una pareja de números + una pareja de loterías. Gana si los dos números salen en 1ra, cada uno en una de las dos loterías, en cualquier orden.
const PAGO_SUPER = 3000; // pago de referencia por cada RD$1 (confirmar con la banca)
const SUPER_PROB = 2 / 10000; // una pareja concreta de números (cualquier orden) en las 1ras de dos loterías concretas
const primeraDe = quin => Object.keys(quin).filter(k => Array.isArray(quin[k]) && quin[k].length).map(k => [k, quin[k][0]]);
const superDe = (top, quin) => { // todas las combinaciones que ya salieron
  const f = primeraDe(quin), out = [];
  for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) {
    const x = f[i][1], y = f[j][1];
    if (x !== y && top.includes(x) && top.includes(y)) out.push({ a: f[i][0], b: f[j][0], x, y, ok: true, gano: true, n: 2 });
  }
  return out;
};
const superBoletos = quin => { const L = primeraDe(quin).length; return 10 * L * (L - 1) / 2; };
const parSalio = (par, quin) => Object.entries(quin).filter(([, nums]) => nums.includes(par[0]) && nums.includes(par[1])).map(([k]) => nombreLoteria(k));

// 🔀 Método principal (lo cambia el bot con /metodo y queda en Supabase): 'anguila' = los 5 de las Anguila de la mañana (salen a las 12:05 PM y cuentan desde la 1:00 PM); 'radar' = los 5 de siempre
let METODO = 'anguila';
const CORTE_ANG = 12, DESDE_ANG = 13;
const minutosRD = () => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santo_Domingo', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()); return (+p.find(x => x.type === 'hour').value % 24) * 60 + +p.find(x => x.type === 'minute').value; };
const nomMetodo = () => (METODO === 'anguila' ? 'método Anguila' : 'Radar');
function horaClave(k) {
  const m = /^ang_(\d+)$/.exec(k); if (m) return +m[1];
  const l = LOTERIAS.find(x => x.clave === k), mm = l && /(\d+):(\d+)\s*(AM|PM)/i.exec(l.hora || ''); if (!mm) return null;
  let h = +mm[1] % 12; if (/PM/i.test(mm[3])) h += 12; return h + (+mm[2]) / 60;
}
function desdeCorte(obj, metodo = METODO) { // con el Anguila solo cuentan los sorteos desde la 1:00 PM
  if (metodo !== 'anguila') return obj;
  const o = {}; for (const [k, v] of Object.entries(obj || {})) { const h = horaClave(k); if (h == null || h >= DESDE_ANG) o[k] = v; } return o;
}
function picksAnguilaDia(d) { // mismos pesos 60/8/4 que el bot, con las Anguila de antes de las 12:00
  if (!d) return null;
  const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < CORTE_ANG); if (hs.length < 3) return null;
  const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, i) => pts.set(n, (pts.get(n) || 0) + ([60, 8, 4][i] || 0))));
  const top = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]); return top.length === 5 ? top : null;
}
const TOP_RADAR = new Map(); // fecha → Set de los números del día del Radar (para marcarlos en verde donde salgan)
const TOP_M = { radar: new Map(), anguila: new Map() }; // fecha → números del día de cada método (anillo verde = Radar, violeta = Anguila)
const claseMarca = (fecha, clave, n) => {
  let c = ''; const r = TOP_M.radar.get(fecha), a = TOP_M.anguila.get(fecha);
  if (r && r.has(n)) c += ' ya';
  if (a && a.has(n)) { const h = horaClave(clave); if (h == null || h >= DESDE_ANG) c += ' yaA'; } // el Anguila solo marca desde la 1:00 PM
  return c;
};
const marcadosRadar = (fecha, clave) => { // con el Anguila, el anillo verde solo va en las loterías desde la 1:00 PM (los números del día salen a las 12:05)
  if (METODO === 'anguila' && clave) { const h = horaClave(clave); if (h != null && h < DESDE_ANG) return new Set(); }
  return TOP_RADAR.get(fecha) || new Set();
};
function calcularRadar(dias, metodo = METODO) {
  const hoy = fechaRD();
  const idxHoy = dias.findIndex(d => d.fecha === hoy);
  const fin = idxHoy >= 0 ? idxHoy : dias.length; // el marcador solo usa días ya terminados
  const diaHoy = idxHoy >= 0 ? dias[idxHoy] : null;
  const ang = metodo === 'anguila';
  const hoyNums = ang ? (diaHoy && minutosRD() >= CORTE_ANG * 60 + 5 ? (picksAnguilaDia(diaHoy) || []) : []) : (fin >= 10 ? topN(puntajes(dias, fin)) : []);
  const qHoy = diaHoy ? desdeCorte(diaHoy.quinielas, metodo) : {}, qpHoy = diaHoy ? desdeCorte(diaHoy.qps, metodo) : {};
  const yaSalio = n => diaHoy ? Object.entries(qHoy).filter(([, nums]) => nums.includes(n)).map(([k]) => nombreLoteria(k)) : [];
  const picks = hoyNums.map(n => ({ n, yaSalio: yaSalio(n) }));
  const pales = paresDe(hoyNums).map(p => ({ p, salio: diaHoy ? parSalio(p, qpHoy) : [] }));
  const spHoy = hoyNums.length ? superDe(hoyNums, qpHoy) : [];
  const spPrimeros = diaHoy ? primeraDe(qpHoy).filter(([, n]) => hoyNums.includes(n)).map(([k, n]) => ({ k, n })) : [];
  const detalle = [];
  let sumHits = 0, sumEsp = 0, palesHits = 0, palesEsp = 0, spHits = 0, spEsp = 0, spBoletos = 0; const spLista = [];
  for (let i = Math.max(ang ? 0 : 10, fin - DIAS_MARCADOR); i < fin; i++) {
    if (Object.keys(dias[i].quinielas).length < 8) continue; // día incompleto
    const top = ang ? picksAnguilaDia(dias[i]) : topN(puntajes(dias, i));
    if (!top) continue;
    const qs = desdeCorte(dias[i].quinielas, metodo), qp = desdeCorte(dias[i].qps, metodo), L = Object.keys(qs).length;
    if (ang && L < 3) continue;
    const salidos = new Set(Object.values(qs).flat());
    const hits = top.filter(n => salidos.has(n));
    const esp = K_RADAR * (1 - Math.pow(1 - PL, L));
    sumHits += hits.length; sumEsp += esp;
    const LP = Object.keys(qp).length; // loterías de palé/súper ese día (quinielas + Anguila por hora si hay datos)
    const prs = paresDe(top); palesHits += prs.filter(p => parSalio(p, qp).length).length; palesEsp += prs.length * (1 - Math.pow(1 - PARES_PROB, LP));
    const sp = superDe(top, qp), nBol = superBoletos(qp); spBoletos += nBol; spEsp += nBol * SUPER_PROB; spHits += sp.length; sp.forEach(z => spLista.push({ fecha: dias[i].fecha, x: z.x, y: z.y, a: z.a, b: z.b }));
    detalle.push({ fecha: dias[i].fecha, top, hits, esp, sp, pales: prs.map(p => ({ p, salio: parSalio(p, qp) })).filter(x => x.salio.length) });
  }
  return { hoy: picks, pales, spHoy, spPrimeros, spLista, palesHits, palesEsp, spHits, spEsp, spBoletos, dias: detalle.length, sumHits, sumEsp, detalle };
}

function calcularJaladeras(series) {
  const M = Array(100).fill(0);
  const sig = Array.from({ length: 100 }, () => Array(100).fill(0));
  for (const l of LOTERIAS) {
    const s = series[l.clave] || [];
    for (let i = 0; i < s.length - 1; i++) {
      if (diasEntre(s[i].fecha, s[i + 1].fecha) !== 1) continue; // solo sorteos de días seguidos
      for (const a of new Set(s[i].nums)) { M[a]++; for (const b of new Set(s[i + 1].nums)) sig[a][b]++; }
    }
  }
  return Array.from({ length: 100 }, (_, a) => ({ a, M: M[a], top: sig[a].map((c, b) => ({ b, c })).sort((x, y) => y.c - x.c || x.b - y.b).slice(0, 3) }));
}

// 🔗 Súper Palé de hoy en versión compacta (portada y página de palés)
function superHoyHtml(r, et = '') {
  if (!r.hoy || !r.hoy.length) return '';
  const ganados = r.spHoy || [], prim = r.spPrimeros || [];
  const gan = ganados.length ? ganados.map(z => `<div class="sp-fila"><span><strong style="color:#34d399">✅ ${f2(z.x)} · ${f2(z.y)}</strong></span><span>${f2(z.x)} en 1ra de ${esc(nombreLoteria(z.a).replace(/ \(.*\)/, ''))} + ${f2(z.y)} en 1ra de ${esc(nombreLoteria(z.b))}</span></div>`).join('') : '<div class="sp-fila"><span class="leyenda">Todavía no ha salido ningún Súper Palé hoy.</span></div>';
  const pri = prim.length ? `<small class="leyenda">Números del día que ya salieron en 1ra: ${prim.map(x => `<strong>${f2(x.n)}</strong> (${esc(nombreLoteria(x.k).replace(/ \(.*\)/, ''))})`).join(' · ')}. Si dos números distintos del día salen en 1ra de dos loterías distintas, eso es un Súper Palé.</small>` : '<small class="leyenda">Ningún número del día ha salido todavía en 1ra. Un Súper Palé es la 1ra de dos loterías distintas, con dos números del día.</small>';
  return `<div class="hr-super"><strong>🔗 Súper Palé de hoy</strong>${et ? ` <span class="hr-tag${/Anguila/.test(et) ? ' ang' : ''}">${et}</span>` : ''}${gan}${pri}</div>`;
}

const palFichas = (pales, picks) => {
  const sale = new Set((picks || []).filter(h => h.yaSalio.length).map(h => h.n));
  return '<div class="pales">' + pales.map(x => {
    const [a, b] = x.p, completo = x.salio.length > 0, medio = !completo && sale.has(a) && sale.has(b);
    const nota = completo ? '✅ ' + x.salio.map(esc).join(', ') : (medio ? 'salieron, pero separados' : '');
    return '<span class="pal' + (completo ? ' completo' : (medio ? ' medio' : '')) + '">' + bola(f2(a), sale.has(a) ? ' ya' : '') + bola(f2(b), sale.has(b) ? ' ya' : '') + (nota ? '<small>' + nota + '</small>' : '') + '</span>';
  }).join('') + '</div>';
};
const palLeyenda = '<p class="leyenda">Verde: el número ya salió hoy en alguna lotería. <strong style="color:var(--ojo)">Borde dorado ✅</strong>: el palé completo salió junto, en el mismo sorteo (eso es lo que paga).</p>';
const palTxtLista = (pales, grande) => pales.map(x => { const t = f2(x.p[0]) + '-' + f2(x.p[1]); return x.salio.length ? `<strong style="color:#34d399;white-space:nowrap">${t} ✅</strong>` : `<strong style="white-space:nowrap">${t}</strong>`; }).join(', ');
function teaserRadar(dias) {
  const r = calcularRadar(dias);
  if (!r.hoy.length) return METODO === 'anguila' ? `<div class="radar-cta"><strong>🎯 Números del día</strong><span>⏳ Salen a las 12:05 PM (método Anguila)</span><a href="${url(rutaJugadasPrincipal())}">Ver jugadas y marcador →</a></div>` : '';
  const acert = r.pales.filter(x => x.salio.length);
  const acertTxt = acert.length ? acert.map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join(' · ') : 'ninguno todavía';
  const palesHtml = r.pales.length ? `<div style="flex-basis:100%"><strong>🎲 Palés del día</strong>${palFichas(r.pales, r.hoy)}<small class="leyenda">Palés acertados hoy: ${acertTxt}</small></div>` : '';
  return `<div class="radar-cta"><strong>🎯 Números del día</strong><span class="bolas">${r.hoy.map(x => bola(f2(x.n), x.yaSalio.length ? ' ya' : '')).join('')}</span><a href="${url(rutaJugadasPrincipal())}">Ver jugadas y marcador →</a>${palesHtml}</div>`;
}
// 🎉 Celebración: avisa cuando alguno de los números del día ya salió hoy (sin prometer nada)
function bannerCelebra(r) {
  const salidos = r.hoy.filter(x => x.yaSalio.length);
  if (!salidos.length) return '';
  const titulo = salidos.length === 1 ? 'Ya salió 1 de los 5 números del día' : `Ya salieron ${salidos.length} de los 5 números del día`;
  const lista = salidos.map(x => `<strong>${f2(x.n)}</strong> en ${x.yaSalio.map(esc).join(' y ')}`).join(' · ');
  const pal = r.pales.filter(x => x.salio.length);
  const palTxt = pal.length ? `<br>🎲 <strong>¡${pal.length === 1 ? 'Palé acertado' : 'Palés acertados'}!</strong> ${pal.map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join(' · ')}` : '';
  return `<div class="celebra"><span class="fiesta">🎉</span><div><strong>¡${titulo}!</strong><br>${lista}${palTxt}<br><small class="leyenda">Con unas 20 loterías al día, cada número sale casi la mitad de los días solo por azar. Es información, no una promesa.</small></div></div>`;
}
function teaserCelebra(dias) { return bannerCelebra(calcularRadar(dias)) + teaserRadar(dias); }
// 📊 Página privada (sin enlace, noindex): ¿dónde y a qué hora salen más los 5 números del Radar? Siempre contra lo que esperaba el azar.
function minLoteria(hora) {
  const m = /(\d{1,2}):(\d{2})\s*([AP]M)/i.exec(hora); if (!m) return 0;
  let h = parseInt(m[1], 10) % 12; if (m[3].toUpperCase() === 'PM') h += 12;
  return h * 60 + parseInt(m[2], 10);
}
const FRANJAS = [
  ['Mañana (antes de las 12:00 PM)', 0, 720], ['Mediodía (12:00 – 1:59 PM)', 720, 840], ['Tarde (2:00 – 5:59 PM)', 840, 1080],
  ['Noche temprana (6:00 – 8:59 PM)', 1080, 1260], ['Noche (9:00 PM en adelante)', 1260, 1441],
];
function calcularAciertosPorLoteria(dias) {
  const hoy = fechaRD();
  const fin = dias.findIndex(d => d.fecha === hoy) >= 0 ? dias.findIndex(d => d.fecha === hoy) : dias.length;
  const acc = {}; for (const l of LOTERIAS) acc[l.clave] = { l, sorteos: 0, hits: 0, esp: 0, pHits: 0, pEsp: 0 };
  let ndias = 0; const detalle = []; const regs = [];
  for (let i = 10; i < fin; i++) {
    if (Object.keys(dias[i].quinielas).length < 8) continue; // día incompleto
    ndias++;
    const top = topN(puntajes(dias, i)), prs = paresDe(top);
    detalle.push({ fecha: dias[i].fecha, top, donde: top.map(n => Object.entries(dias[i].quinielas).filter(([, nums]) => nums.includes(n)).map(([k]) => LOTERIAS.find(l => l.clave === k)).filter(Boolean).sort((a, b) => minLoteria(a.hora) - minLoteria(b.hora))) });
    for (const [k, nums] of Object.entries(dias[i].quinielas)) {
      const a = acc[k]; if (!a) continue;
      regs.push({ k, n: ndias, hits: top.filter(n => nums.includes(n)).length });
      a.sorteos++; a.hits += top.filter(n => nums.includes(n)).length; a.esp += K_RADAR * PL;
      a.pHits += prs.filter(p => nums.includes(p[0]) && nums.includes(p[1])).length; a.pEsp += prs.length * PARES_PROB;
    }
  }
  return { ndias, detalle, regs, filas: Object.values(acc).filter(a => a.sorteos > 0) };
}
// 🔁 Prueba de consistencia: ¿lo que se ve en la primera mitad de los días se repite en la segunda?
function consistenciaAciertos(ndias, regs, filas) {
  const mid = Math.floor(ndias / 2);
  const acc = {};
  for (const r of regs) {
    const a = acc[r.k] || (acc[r.k] = { s1: 0, h1: 0, s2: 0, h2: 0 });
    if (r.n <= mid) { a.s1++; a.h1 += r.hits; } else { a.s2++; a.h2 += r.hits; }
  }
  const zz = (o, sorteos) => { const e = sorteos * K_RADAR * PL; return e > 0 ? (o - e) / Math.sqrt(e * (1 - PL)) : 0; };
  const lista = filas.map(f => { const a = acc[f.l.clave]; if (!a) return null; return { l: f.l, z1: zz(a.h1, a.s1), z2: zz(a.h2, a.s2), e1: a.s1 * K_RADAR * PL, e2: a.s2 * K_RADAR * PL, h1: a.h1, h2: a.h2 }; }).filter(Boolean);
  const n = lista.length;
  let corr = null;
  if (n > 2) {
    const mx = lista.reduce((t, x) => t + x.z1, 0) / n, my = lista.reduce((t, x) => t + x.z2, 0) / n;
    let sxy = 0, sxx = 0, syy = 0; for (const x of lista) { sxy += (x.z1 - mx) * (x.z2 - my); sxx += (x.z1 - mx) ** 2; syy += (x.z2 - my) ** 2; }
    corr = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
  }
  const repiten = lista.filter(x => x.z1 >= 1 && x.z2 >= 1).length;
  const esperadas = lista.length * 0.1587 * 0.1587; // si todo fuera azar: P(z>=1)^2 por lotería
  return { mid, lista, corr, repiten, esperadas, n };
}
function paginaAciertos(dias) {
  const { ndias, filas, detalle, regs } = calcularAciertosPorLoteria(dias);
  const cons = consistenciaAciertos(ndias, regs, filas);
  const z = (o, e) => e > 0 ? (o - e) / Math.sqrt(e * (1 - PL)) : 0;
  const fila = (nombre, hora, a) => `<tr><td>${esc(nombre)}</td><td>${esc(hora)}</td><td>${a.sorteos}</td><td><strong>${a.hits}</strong></td><td>${a.esp.toFixed(1)}</td><td>${a.esp ? (a.hits / a.esp).toFixed(2) : '–'}×</td><td>${z(a.hits, a.esp).toFixed(1)}</td><td>${a.pHits}</td><td>${a.pEsp.toFixed(1)}</td></tr>`;
  const porLot = [...filas].sort((x, y) => z(y.hits, y.esp) - z(x.hits, x.esp)).map(a => fila(a.l.nombre, a.l.hora, a)).join('');
  const franjas = FRANJAS.map(([nombre, d, h]) => {
    const g = filas.filter(a => { const m = minLoteria(a.l.hora); return m >= d && m < h; });
    if (!g.length) return '';
    const t = g.reduce((s, a) => ({ sorteos: s.sorteos + a.sorteos, hits: s.hits + a.hits, esp: s.esp + a.esp, pHits: s.pHits + a.pHits, pEsp: s.pEsp + a.pEsp }), { sorteos: 0, hits: 0, esp: 0, pHits: 0, pEsp: 0 });
    return fila(nombre, `${g.length} loterías`, t);
  }).join('');
  const filasDia = [...detalle].reverse().slice(0, 30).map(d => `<tr><td>${esc(fechaMini(d.fecha))}</td><td>${d.top.map((n, j) => d.donde[j].length ? `<div><span class="bolas">${bola(f2(n), ' ya')}</span> ${d.donde[j].map(l => `${esc(l.nombre)}${l.nombre.includes(l.hora) ? '' : ` <small class="leyenda">(${esc(l.hora)})</small>`}`).join(' · ')}</div>` : `<div><span class="bolas">${bola(f2(n))}</span> <small class="leyenda">no salió</small></div>`).join('')}</td></tr>`).join('');
  const cab = '<tr><th>Lotería / franja</th><th>Hora</th><th>Sorteos</th><th>Números que salieron</th><th>Azar esperaba</th><th>Veces el azar</th><th>z</th><th>Palés salidos</th><th>Palés azar</th></tr>';
  const cuerpo = `<section class="hero"><h1>¿Dónde salen más los números del Radar?</h1>
<p class="sub">Página privada de trabajo. Usa los ${ndias} días completos con historial (cada día calculado solo con los días anteriores, igual que el marcador).</p></section>
<h2>Día por día: dónde y a qué hora salió cada número</h2>
<div class="tabla"><table><tr><th>Día</th><th>Número → lotería (hora)</th></tr>${filasDia}</table></div>
<h2>Por franja de horario</h2>
<div class="tabla"><table>${cab}${franjas}</table></div>
<h2>Por lotería (de más a menos sobre el azar)</h2>
<div class="tabla"><table>${cab}${porLot}</table></div>
<h2>Prueba de consistencia: ¿se repite en la segunda mitad?</h2>
<p class="sub">Dividimos los ${ndias} días en dos mitades (${cons.mid} y ${ndias - cons.mid}) y miramos cada lotería por separado. Si el Radar tuviera una ventaja real en alguna lotería, debería verse en las dos mitades. Si solo aparece en una, fue casualidad.</p>
<div class="tabla"><table><tr><th>Lotería</th><th>Aciertos 1.ª mitad</th><th>z 1.ª</th><th>Aciertos 2.ª mitad</th><th>z 2.ª</th><th>¿Se repite?</th></tr>${[...cons.lista].sort((x, y) => (Math.min(y.z1, y.z2)) - (Math.min(x.z1, x.z2))).map(x => `<tr><td>${esc(x.l.nombre)}</td><td>${x.h1} <small class="leyenda">(azar ${x.e1.toFixed(1)})</small></td><td>${x.z1.toFixed(1)}</td><td>${x.h2} <small class="leyenda">(azar ${x.e2.toFixed(1)})</small></td><td>${x.z2.toFixed(1)}</td><td>${x.z1 >= 1 && x.z2 >= 1 ? '<strong>sí (en ambas arriba del azar)</strong>' : 'no'}</td></tr>`).join('')}</table></div>
<p class="leyenda"><strong>Veredicto de la prueba:</strong> ${cons.repiten} lotería(s) quedaron arriba del azar en las dos mitades; por pura casualidad se esperaban unas ${cons.esperadas.toFixed(1)}. Correlación entre mitades: ${cons.corr === null ? 'sin datos suficientes' : cons.corr.toFixed(2)} (cerca de 0 = lo que se ve en una mitad no predice la otra; una ventaja real daría un valor claramente positivo).</p>
<p class="leyenda"><strong>Cómo leerlo:</strong> "Números que salieron" cuenta cada vez que uno de los 5 números del día cayó en ese sorteo. "Azar esperaba" es lo que habría salido sin ninguna ventaja (5 números × 3 de 100 por sorteo). "z" mide cuántas desviaciones se alejó del azar: con 20 loterías mirándolas a la vez, es normal que alguna llegue a +2 solo por casualidad, y solo algo muy por encima y sostenido merece atención. Los palés son casi todos 0 o 1 por lotería, así que no dicen nada todavía.</p>`;
  return pagina({ ruta: '/aciertos/', titulo: `Aciertos del Radar por lotería y horario | ${NOMBRE_SITIO}`, descripcion: 'Página privada de análisis.', indexar: false, cuerpo });
}

// 🔬 Página privada (sin enlace, noindex): ¿alguna lotería tiene un sesgo real? Prueba chi-cuadrado por lotería, corrigiendo por mirar muchas a la vez.
function lgamma(z) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = z, t = z + 5.5; t -= (z + 0.5) * Math.log(t);
  let ser = 1.000000000190015; for (const cj of c) ser += cj / ++y;
  return -t + Math.log(2.5066282746310005 * ser / z);
}
function gammaQ(a, x) { // gamma incompleta regularizada superior Q(a, x)
  if (x <= 0) return 1;
  const gln = lgamma(a);
  if (x < a + 1) {
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; }
    return Math.min(1, Math.max(0, 1 - sum * Math.exp(-x + a * Math.log(x) - gln)));
  }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break;
  }
  return Math.min(1, Math.max(0, Math.exp(-x + a * Math.log(x) - gln) * h));
}
const pChi = (chi, df) => gammaQ(df / 2, chi / 2);
function chiCuadrado(conteos, esperado) { return conteos.reduce((s, c) => s + (c - esperado) * (c - esperado) / esperado, 0); }
function calcularSesgos(dias) {
  const filas = [];
  for (const l of LOTERIAS) {
    const sorteos = dias.map(d => d.quinielas[l.clave]).filter(x => Array.isArray(x) && x.length === 3);
    if (sorteos.length < 60) continue;
    const total = sorteos.length * 3;
    const c100 = Array(100).fill(0), cDec = Array(10).fill(0), cUni = Array(10).fill(0);
    for (const nums of sorteos) for (const n of nums) { c100[n]++; cDec[Math.floor(n / 10)]++; cUni[n % 10]++; }
    const e100 = total / 100;
    let mejor = { n: 0, p: 1, c: 0 };
    c100.forEach((c, n) => { // cola exacta de Poisson (más fiable que z cuando se esperan pocas salidas), de dos lados
      const cola = c >= e100 ? 1 - gammaQ(c, e100) : gammaQ(c + 1, e100);
      const pn = Math.min(1, 2 * cola); if (pn < mejor.p) mejor = { n, p: pn, c };
    });
    filas.push({ l, sorteos: sorteos.length, p100: pChi(chiCuadrado(c100, e100), 99), pDec: pChi(chiCuadrado(cDec, total / 10), 9), pUni: pChi(chiCuadrado(cUni, total / 10), 9), mejor, e100 });
  }
  return filas;
}
// 💵 Cartera virtual: las hipótesis se escogen con los sorteos ANTERIORES a esta fecha y se prueban solo con los que salgan desde ella.
const SEGUIMIENTO_DESDE = process.env.SEGUIMIENTO_DESDE || '2026-11-22';
const BANCA_VIRTUAL = 1000;          // pesos virtuales para estas pruebas
const PAGOS_QUINIELA = [60, 8, 4];   // pago por peso: 1.er, 2.º y 3.er premio (ajustable según la banca)
const SEGUIMIENTO_LOTERIAS = ['florida_d', 'new_york_n'];
function hipotesisDe(clave, pre) {
  const total = pre.length * 3, c100 = Array(100).fill(0), cDec = Array(10).fill(0), cUni = Array(10).fill(0);
  for (const nums of pre) for (const n of nums) { c100[n]++; cDec[Math.floor(n / 10)]++; cUni[n % 10]++; }
  const mejor = (arr, e) => arr.reduce((b, c, i) => (c - e) / Math.sqrt(e) > b.z ? { i, c, z: (c - e) / Math.sqrt(e) } : b, { i: 0, c: arr[0], z: -Infinity });
  const n = mejor(c100, total / 100), d = mejor(cDec, total / 10), u = mejor(cUni, total / 10);
  return [
    { clave, tipo: 'número', etiqueta: `el ${f2(n.i)}`, nums: [n.i], antes: `${n.c} veces, esperaba ${(total / 100).toFixed(1)}` },
    { clave, tipo: 'decena', etiqueta: `la decena ${d.i}0–${d.i}9`, nums: Array.from({ length: 10 }, (_, k) => d.i * 10 + k), antes: `${d.c} veces, esperaba ${(total / 10).toFixed(1)}` },
    { clave, tipo: 'unidad', etiqueta: `terminados en ${u.i}`, nums: Array.from({ length: 10 }, (_, k) => k * 10 + u.i), antes: `${u.c} veces, esperaba ${(total / 10).toFixed(1)}` },
  ];
}
function seguimientoVirtual(dias) {
  const filas = [];
  for (const clave of SEGUIMIENTO_LOTERIAS) {
    const l = LOTERIAS.find(x => x.clave === clave); if (!l) continue;
    const quin = f => dias.filter(d => f(d.fecha)).map(d => d.quinielas[clave]).filter(x => Array.isArray(x) && x.length === 3);
    const pre = quin(f => f < SEGUIMIENTO_DESDE), post = quin(f => f >= SEGUIMIENTO_DESDE);
    if (pre.length < 60) continue;
    for (const h of hipotesisDe(clave, pre)) {
      let gastado = 0, ganado = 0, aciertos = 0;
      for (const nums of post) {
        gastado += 1;
        for (const n of h.nums) { const pos = nums.indexOf(n); if (pos >= 0) { ganado += (1 / h.nums.length) * PAGOS_QUINIELA[pos]; aciertos++; } }
      }
      filas.push({ ...h, lot: l.nombre, sorteos: post.length, gastado, ganado, aciertos, esperados: post.length * 3 * h.nums.length / 100 });
    }
  }
  // 7.ª hipótesis (salió del laboratorio, fijada con los sorteos anteriores a SEGUIMIENTO_DESDE): LoteDom, solo domingos, los 10 terminados en 5
  { const l = LOTERIAS.find(x => x.clave === 'lotedom');
    if (l) {
      const domingo = f => dUTC(f).getUTCDay() === 0;
      const lista = f => dias.filter(d => domingo(d.fecha) && f(d.fecha)).map(d => d.quinielas.lotedom).filter(x => Array.isArray(x) && x.length === 3);
      const pre = lista(f => f < SEGUIMIENTO_DESDE), post = lista(f => f >= SEGUIMIENTO_DESDE);
      if (pre.length >= 20) {
        const nums = Array.from({ length: 10 }, (_, k) => k * 10 + 5);
        const hitsPre = pre.reduce((t, x) => t + x.filter(n => n % 10 === 5).length, 0);
        let gastado = 0, ganado = 0, aciertos = 0;
        for (const x of post) { gastado += 1; for (const n of nums) { const pos = x.indexOf(n); if (pos >= 0) { ganado += (1 / nums.length) * PAGOS_QUINIELA[pos]; aciertos++; } } }
        filas.push({ clave: 'lotedom', tipo: 'unidad (solo domingos)', etiqueta: 'terminados en 5', nums, antes: `${hitsPre} veces en ${pre.length} domingos, esperaba ${(pre.length * 0.3).toFixed(1)}`, lot: l.nombre, sorteos: post.length, gastado, ganado, aciertos, esperados: post.length * 3 * nums.length / 100 });
      }
    }
  }
  return filas;
}

function paginaSesgos(dias) {
  const filas = calcularSesgos(dias);
  const pruebas = filas.length * 3, alfa = pruebas ? 0.05 / pruebas : 0.05, alfaNum = filas.length ? 0.05 / (filas.length * 100) : 0.05;
  const todos = filas.flatMap(f => [f.p100, f.pDec, f.pUni]);
  const bajo05 = todos.filter(p => p < 0.05).length, fuertes = todos.filter(p => p < alfa).length;
  const marca = p => `${p < alfa ? '🚨 ' : p < 0.01 ? '👀 ' : ''}${p < 0.001 ? p.toExponential(1) : p.toFixed(3)}`;
  const orden = [...filas].sort((a, b) => Math.min(a.p100, a.pDec, a.pUni, a.mejor.p * 100) - Math.min(b.p100, b.pDec, b.pUni, b.mejor.p * 100));
  const tabla = orden.map(f => `<tr><td>${esc(f.l.nombre)}</td><td>${f.sorteos}</td><td>${marca(f.p100)}</td><td>${marca(f.pDec)}</td><td>${marca(f.pUni)}</td><td>${f2(f.mejor.n)} <small class="leyenda">(${f.mejor.c} veces, esperaba ${f.e100.toFixed(1)}; p ${f.mejor.p < 0.001 ? f.mejor.p.toExponential(1) : f.mejor.p.toFixed(3)}${f.mejor.p < alfaNum ? ' 🚨' : ''})</small></td></tr>`).join('');
  const hayFuerte = fuertes > 0 || filas.some(f => f.mejor.p < alfaNum);
  const veredicto = !filas.length ? 'Todavía no hay datos suficientes.'
    : hayFuerte ? '<strong>Hay al menos una señal que pasa la regla estricta.</strong> Antes de creerla, hay que confirmarla con datos nuevos que no se hayan usado aquí.'
    : `Ninguna lotería pasa la regla estricta. De ${pruebas} pruebas, ${bajo05} dieron p menor a 0.05; por puro azar se esperaban unas ${(pruebas * 0.05).toFixed(1)}. <strong>No hay evidencia de sesgo en ninguna lotería.</strong>`;
  const seg = seguimientoVirtual(dias);
  const gastoT = seg.reduce((a, f) => a + f.gastado, 0), ganT = seg.reduce((a, f) => a + f.ganado, 0), saldo = BANCA_VIRTUAL - gastoT + ganT;
  const pesos = x => 'RD$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const filasSeg = seg.map(f => `<tr><td>${esc(f.lot)}</td><td>${esc(f.tipo)}: ${esc(f.etiqueta)}<br><small class="leyenda">hasta el ${esc(fechaMini(SEGUIMIENTO_DESDE))}: ${esc(f.antes)}</small></td><td>${f.sorteos}</td><td>${f.aciertos} <small class="leyenda">(azar ${f.esperados.toFixed(1)})</small></td><td>${pesos(f.gastado)}</td><td>${pesos(f.ganado)}</td><td>${pesos(f.ganado - f.gastado)}</td></tr>`).join('');
  const seguimiento = seg.length ? `<h2>💵 Cartera virtual de ${pesos(BANCA_VIRTUAL)}</h2>
<p>Las hipótesis (el número, la decena y el dígito final más desviados de Florida Día y New York Noche) se escogieron con los sorteos <strong>anteriores al ${esc(fechaMini(SEGUIMIENTO_DESDE))}</strong>. Desde esa fecha el sistema "juega" cada una en papel: RD$1 por sorteo por hipótesis (repartido en partes iguales entre sus números) y paga ${PAGOS_QUINIELA.join(' / ')} por peso a 1.er, 2.º y 3.er premio. Solo cuentan sorteos que no se usaron para escogerlas. La séptima salió del <a href="${url('/laboratorio/')}">laboratorio</a>: LoteDom, solo los domingos, los 10 números terminados en 5.</p>
<p><strong>Saldo virtual: ${pesos(saldo)}</strong> de ${pesos(BANCA_VIRTUAL)} (gastado ${pesos(gastoT)}, ganado ${pesos(ganT)}).${gastoT ? ` Devolvió ${(100 * ganT / gastoT).toFixed(0)}% de lo gastado; sin ninguna ventaja, la quiniela devuelve en promedio ${PAGOS_QUINIELA.reduce((a, b) => a + b, 0)}%.` : ' Todavía no hay sorteos desde esa fecha: empieza a llenarse con el primero.'}</p>
<div class="tabla"><table><tr><th>Lotería</th><th>Hipótesis</th><th>Sorteos</th><th>Aciertos</th><th>Gastado</th><th>Ganado</th><th>Balance</th></tr>${filasSeg}</table></div>
<p class="leyenda">Cómo leerlo: si no hay ventaja real, lo normal es que se gaste más de lo que se gana: la quiniela devuelve en promedio 72 de cada 100 pesos jugados, así que perder cerca del 28% es el azar. Solo si dentro de muchas semanas la cartera devuelve más del 100% de lo gastado, de forma sostenida y con muchos sorteos, habría algo que investigar. Con pocos sorteos, cualquier resultado es suerte.</p>` : '';
  const cuerpo = `<section class="hero"><h1>¿Hay algún sesgo en alguna lotería?</h1>
<p class="sub">Página privada de trabajo. Para cada lotería se prueba si sus números salen parejos: los 100 números a la vez, las decenas (0–9) y las unidades (0–9).</p></section>
<h2>Veredicto</h2>
<p>${veredicto}</p>
<div class="tabla"><table><tr><th>Lotería</th><th>Sorteos</th><th>p (100 números)</th><th>p (decenas)</th><th>p (unidades)</th><th>Número más desviado</th></tr>${tabla}</table></div>
<p class="leyenda"><strong>Cómo leerlo:</strong> p mide qué tan raro sería ver ese reparto si la lotería fuera perfectamente pareja. Un p de 0.03 suena raro, pero con ${pruebas} pruebas es normal que unas ${(pruebas * 0.05).toFixed(0)} den menos de 0.05 por casualidad. Por eso solo cuenta como señal fuerte 🚨 un p menor a ${alfa.toExponential(1)} (0.05 repartido entre todas las pruebas), o un número cuyo p sea menor a ${alfaNum.toExponential(1)} (0.05 repartido entre los 100 números de cada lotería). 👀 es "cerca, pero puede ser suerte". Ordenadas de la que más se aleja a la que menos. Una señal fuerte habría que confirmarla con sorteos nuevos antes de creerla.</p>${seguimiento}`;
  return pagina({ ruta: '/sesgos/', titulo: `Sesgos por lotería | ${NOMBRE_SITIO}`, descripcion: 'Página privada de análisis.', indexar: false, cuerpo });
}

// Jugadas = método Radar (el de antes) · Jugadas 2 = método Anguila (el nuevo): dos páginas idénticas, cada una con su método fijo
function paginaJugadas(dias, series, metodo = 'radar', ruta = '/jugadas/', h1 = 'Números del día y jaladeras') {
  const prev = METODO; METODO = metodo;
  try { return paginaJugadasBase(dias, series, ruta, h1); } finally { METODO = prev; }
}
const rutaJugadasPrincipal = () => (METODO === 'anguila' ? '/jugadas2/' : '/jugadas/');
function paginaJugadasBase(dias, series, ruta, h1) {
  const r = calcularRadar(dias);
  const jal = calcularJaladeras(series);
  const tarjetas = r.hoy.map(x => `<div class="tarjeta radar"><div>${bola(f2(x.n), x.yaSalio.length ? ' ya' : '')}</div><p class="hora">${x.yaSalio.length ? `Ya salió hoy en: <strong>${x.yaSalio.map(esc).join(', ')}</strong>` : 'Todavía no ha salido hoy'}</p></div>`).join('');
  const prom = r.dias ? r.sumHits / r.dias : 0, esp = r.dias ? r.sumEsp / r.dias : 0;
  const veredicto = !r.dias ? 'Todavía no hay suficientes días para medirlo.'
    : Math.abs(prom - esp) < 0.2 ? 'Prácticamente igual que el azar.'
    : prom > esp ? 'Un poco por encima del azar, aunque con tan pocos días puede ser casualidad.'
    : 'Un poco por debajo del azar.';
  const detRev = [...r.detalle].reverse();
  const filaDia = d => `<tr><td>${esc(fechaMini(d.fecha))}${METODO === 'anguila' && d.fecha >= '2026-12-08' ? '<br><small class="leyenda">en vivo</small>' : ''}</td><td><span class="bolas">${d.top.map(n => bola(f2(n), d.hits.includes(n) ? ' ya' : '')).join('')}</span></td><td>${d.hits.length}</td><td>${d.esp.toFixed(1)}</td><td>${d.pales.length ? d.pales.map(x => `<strong style="color:#34d399;white-space:nowrap">${f2(x.p[0])}-${f2(x.p[1])} ✅</strong>`).join(', ') : '<span class="leyenda">ninguno</span>'}</td><td>${d.sp.length ? d.sp.slice(0, 3).map(z => `<div style="white-space:nowrap"><strong style="color:#34d399">${f2(z.x)} · ${f2(z.y)} ✅</strong><br><small class="leyenda">${esc(nombreLoteria(z.a).replace(/ \(.*\)/, ''))} + ${esc(nombreLoteria(z.b))}</small></div>`).join('') + (d.sp.length > 3 ? `<small class="leyenda">+${d.sp.length - 3} más</small>` : '') : '<span class="leyenda">ninguno</span>'}</td></tr>`;
  const filasDia = detRev.slice(0, 14).map(filaDia).join(''), filasMas = detRev.slice(14).map(filaDia).join('');
  const filasJal = jal.map(j => `<tr><td>${bola(f2(j.a))}</td><td><span class="bolas">${j.top.map(t => `${bola(f2(t.b))}<small class="leyenda">${t.c}×</small>`).join(' ')}</span></td><td>${j.M}</td></tr>`).join('');
  const cuerpo = `<section class="hero"><h1>${esc(h1)}</h1>
<p class="sub">Lo que dicen las estadísticas del ${nomMetodo()} para hoy, sin dividir por lotería. Es información y entretenimiento: <strong>no es una ventaja</strong>, y abajo te mostramos cuánto le ha ido contra el azar.</p></section>
<h2>🎯 Números del día</h2>
${r.hoy.length ? `<div class="rejilla">${tarjetas}</div><p class="leyenda">${METODO === 'anguila' ? 'Son los 5 números con más peso en las Anguila de las 8, 9 y 11 AM de hoy (el 1.er premio pesa más que el 2.º y el 3.º). Se calculan a las 12:05 PM y cuentan los sorteos desde la 1:00 PM.' : `Son los 5 números con más peso en los últimos ${VENT_RADAR} días (el 1.er premio pesa más que el 2.º y el 3.º).`} En verde, los que ya salieron hoy en alguna lotería: si no salió en una, puede salir en otra.</p>` : (METODO === 'anguila' ? '<p>⏳ Los números del día salen a las <strong>12:05 PM</strong>, cuando ya salieron las Anguila de las 8, 9 y 11 AM. Vuelve a esa hora.</p>' : '<p>Todavía no hay suficientes días de historial para calcularlos.</p>')}
${r.pales.length ? `<h2>🎲 Palés con los números del día</h2>
<p>Un palé son dos números que salen juntos en el mismo sorteo. Con los 5 números del día se arman 10 parejas. </p>
${palFichas(r.pales, r.hoy)}${palLeyenda}
<p class="leyenda">${r.pales.some(x => x.salio.length) ? `Ya salió hoy: ${r.pales.filter(x => x.salio.length).map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join(' · ')}. ` : 'Todavía no ha salido ninguna pareja hoy. '}Por azar, una pareja concreta sale en un sorteo concreto 1 de cada 1,650 veces: paga mucho cuando sale, pero sale muy pocas veces.</p>
${superHoyHtml(r)}` : ''}
<h2>¿Qué tan bien le ha ido?</h2>
<p>${r.dias ? `En los últimos <strong>${r.dias}</strong> días completos, los 5 números del ${nomMetodo()} salieron en promedio <strong>${prom.toFixed(2)}</strong> por día. El azar esperaba <strong>${esp.toFixed(2)}</strong>. ${veredicto}` : veredicto}</p>
${r.dias ? `<p>Con los palés pasa igual: de <strong>${r.dias * 10}</strong> parejas armadas en esos días, salieron <strong>${r.palesHits}</strong> veces y el azar esperaba <strong>${r.palesEsp.toFixed(1)}</strong>.</p>
<p>🔗 <strong>Súper palé</strong> (el 1.er premio de dos loterías distintas el mismo día): de <strong>${r.spBoletos}</strong> combinaciones armadas con los números del ${nomMetodo()}, salieron <strong>${r.spHits}</strong> y el azar esperaba <strong>${r.spEsp.toFixed(2)}</strong>. Acertar sale 1 de cada 5,000. Con un pago de referencia de ${PAGO_SUPER.toLocaleString('en-US')} por 1 (el real depende de tu banca), devuelve más o menos ${Math.round(100 * PAGO_SUPER * SUPER_PROB)} centavos por peso, parecido al palé. Si cada combinación fuera de RD$1, en estos ${r.dias} días se habrían jugado <strong>RD$${r.spBoletos.toLocaleString('en-US')}</strong> y habrían devuelto <strong>RD$${(r.spHits * PAGO_SUPER).toLocaleString('en-US')}</strong> (cartera de papel, sin dinero real).</p>
${r.spLista.length ? `<p>✅ <strong>${r.spLista.length === 1 ? 'El Súper palé que salió' : 'Los Súper palés que salieron'}:</strong> ${r.spLista.slice(-6).map(z => `${esc(fechaMini(z.fecha))}: <strong style="color:#34d399">${f2(z.x)} · ${f2(z.y)}</strong> <small class="leyenda">(${esc(nombreLoteria(z.a).replace(/ \(.*\)/, ''))} + ${esc(nombreLoteria(z.b))})</small>`).join(' · ')}. <small class="leyenda">Con ${r.spEsp.toFixed(2)} esperados por azar en ${r.dias} días, uno que otro es normal.${r.spLista.length > 6 ? ` Aquí van los 6 más recientes de ${r.spLista.length}.` : ''}</small></p>` : ''}` : ''}
<p class="leyenda">Con unas 20 loterías al día, cualquier número sale en alguna casi la mitad de los días solo por azar. Por eso el marcador compara contra eso y no contra cero. Cada día se calcula usando solo los días anteriores.</p>
${r.dias ? `<div class="tabla"><table><tr><th>Día</th><th>Números del ${nomMetodo()}</th><th>Salieron</th><th>Azar esperaba</th><th>Palés salidos</th><th>Súper palé</th></tr>${filasDia}</table></div>
${filasMas ? `<details><summary>Ver los otros ${detRev.length - 14} días</summary><div class="tabla"><table><tr><th>Día</th><th>Números del ${nomMetodo()}</th><th>Salieron</th><th>Azar esperaba</th><th>Palés salidos</th><th>Súper palé</th></tr>${filasMas}</table></div></details>` : ''}
${METODO === 'anguila' ? '<p class="leyenda">Los días hasta el 7 dic están calculados hacia atrás, con datos que ya se conocían. Desde el 8 dic el método corre en vivo, con los números publicados a las 12:05 PM antes de los sorteos de la tarde.</p>' : ''}` : ''}
<h2>🔗 Jaladeras</h2>
<p>La jaladera es la idea de que un número "jala" a otro. Esto es lo que dicen los datos: cuando un número sale en una lotería, lo que más salió en el siguiente sorteo de esa misma lotería (al día siguiente).</p>
<p class="leyenda">Cuidado al leerlo: por azar, cada número aparece en el siguiente sorteo unas 3 de cada 100 veces. Con tan pocas repeticiones, casi todo lo que se ve aquí es casualidad.</p>
<details><summary>Ver las 100 jaladeras</summary><div class="tabla"><table><tr><th>Si sale</th><th>Después salió más</th><th>Veces vistas</th></tr>${filasJal}</table></div></details>
${avisoHonesto()}
<p class="leyenda">Juega con responsabilidad, solo lo que puedas perder. Solo mayores de 18 años.</p>
${ctaTelegram()}`;
  return pagina({ ruta, indexar: ruta === '/jugadas/', titulo: ruta === '/jugadas/' ? `Números del día y jaladeras de la lotería dominicana | ${NOMBRE_SITIO}` : `Jugadas 2: números del día con el método Anguila | ${NOMBRE_SITIO}`, descripcion: 'Números del día según las estadísticas, marcador contra el azar y jaladeras de la lotería dominicana, con datos reales.', cuerpo });
}

// ── Páginas ─────────────────────────────────────────────────────────────────
function verificadorTicket(dias) {
  const ult = dias.slice(-7);
  if (!ult.length) return '';
  const nom = k => (LOTERIAS.find(l => l.clave === k) || { nombre: k }).nombre;
  const datos = ult.map(d => ({ f: d.fecha, q: Object.fromEntries(Object.entries(d.quinielas).map(([k, n]) => [nom(k), n])), o: d.otros.map(o => ({ n: o.nombre, t: o.tipo, x: o.numeros })) }));
  const quins = [...new Set(LOTERIAS.map(l => l.nombre))].filter(n => datos.some(d => d.q[n]));
  const espec = [...new Set(datos.flatMap(d => d.o.map(o => o.n)))];
  const json = JSON.stringify({ d: datos.reverse() }).replace(/</g, '\\u003c');
  const opts = `<option value="">Todas las quinielas</option><optgroup label="Quinielas">${quins.map(n => `<option>${esc(n)}</option>`).join('')}</optgroup><optgroup label="Kino, Loto y más">${espec.map(n => `<option value="@${esc(n)}">${esc(n)}</option>`).join('')}</optgroup>`;
  return `<section class="verif" id="verificar"><h2>🎟️ Verifica tu ticket</h2>
<form id="vf" onsubmit="return false"><label>Día<select id="vfd"></select></label><label>Lotería<select id="vfl">${opts}</select></label><label class="vfn">Tus números<input id="vfn" inputmode="numeric" autocomplete="off" placeholder="Ej: 27, 46, 05" maxlength="22"></label><button id="vfb" type="button">Verificar</button></form>
<div id="vfr" class="vfr" aria-live="polite"></div>
<p class="leyenda">Escribe sin comas, se ponen solas. Con 2 números también revisa el palé. El premio depende de tu banca; aquí solo ves si salió y dónde.</p>
<script>(function(){var D=${json}.d,$=function(i){return document.getElementById(i)},sd=$('vfd');
D.forEach(function(x,i){var o=document.createElement('option');o.value=i;o.textContent=new Date(x.f+'T12:00:00').toLocaleDateString('es-DO',{weekday:'short',day:'numeric',month:'short'});sd.appendChild(o)});
var f2=function(n){return (n<10?'0':'')+n},P=['1.er','2.º','3.er'];
function go(fin){var d=D[+sd.value],sel=$('vfl').value,r=$('vfr'),ns=($('vfn').value.match(/\\d+/g)||[]).filter(function(t){return t.length===2||fin}).map(Number).filter(function(n){return n>=0&&n<=99});
ns=ns.filter(function(n,i){return ns.indexOf(n)===i}).slice(0,6);
if(!ns.length){r.innerHTML=fin?'<p class="vf-aviso">Escribe uno o más números del 00 al 99.</p>':'';return}
var h='';
if(sel.charAt(0)==='@'){var nm=sel.slice(1),j=d.o.filter(function(o){return o.n===nm})[0];
 if(!j){h='<p class="vf-aviso">'+nm+': todavía no hay resultado ese día.</p>'}
 else{var ac=ns.filter(function(n){return j.x.indexOf(n)>-1});
  h='<p><strong>'+nm+'</strong>: salieron '+j.x.map(f2).join(' · ')+'</p><p class="'+(ac.length?'vf-ok':'vf-no')+'">'+(ac.length?'✅ Acertaste '+ac.length+' de '+ns.length+': '+ac.map(f2).join(', '):'Ninguno de tus números salió.')+'</p>'}
}else{var ks=Object.keys(d.q).filter(function(k){return !sel||k===sel});
 if(!ks.length){h='<p class="vf-aviso">'+sel+': todavía no hay resultado ese día.</p>'}
 else{var lin=[];ns.forEach(function(n){ks.forEach(function(k){var i=d.q[k].indexOf(n);if(i>-1)lin.push('<li>✅ <strong>'+f2(n)+'</strong> salió '+P[i]+' en '+k+'</li>')})});
  var pal=[];for(var a=0;a<ns.length;a++)for(var b=a+1;b<ns.length;b++)ks.forEach(function(k){if(d.q[k].indexOf(ns[a])>-1&&d.q[k].indexOf(ns[b])>-1)pal.push('<li>🎲 Palé <strong>'+f2(ns[a])+'-'+f2(ns[b])+'</strong> salió en '+k+'</li>')});
  h=lin.length||pal.length?'<ul class="vf-ok">'+lin.join('')+pal.join('')+'</ul>':'<p class="vf-no">Ninguno de tus números salió ese día'+(sel?' en '+sel:' en las '+ks.length+' quinielas con resultado')+'.</p>'}}
r.innerHTML=h}
var vn=$('vfn');vn.addEventListener('input',function(){var g=vn.value.replace(/\\D/g,'').slice(0,12).match(/\\d{1,2}/g)||[];vn.value=g.join(', ');go(false)});
sd.onchange=$('vfl').onchange=function(){go(true)};$('vfb').onclick=function(){go(true)};vn.onkeydown=function(e){if(e.key==='Enter')go(true)};})();</script></section>`;
}


// ✨ Portada: los 5 Números del día grandes y brillantes arriba, con contador y próximo sorteo
function heroFila(r, metodo) { // una fila de 5 números: Radar (temprano) o Anguila (desde las 12:05 PM)
  const ang = metodo === 'anguila', cls = ang ? ' ang' : '';
  const etiqueta = ang ? '🅰️ Anguila · sale a las 12:05 PM' : '📡 Radar · sale temprano';
  if (!r.hoy.length) return `<div class="hr-met${cls}"><div class="hr-cab2"><span class="hr-tag${cls}">${etiqueta}</span><span class="hr-cuenta">${ang ? '⏳ pendiente hasta las 12:05 PM' : 'sin datos'}</span></div></div>`;
  const salidos = r.hoy.filter(x => x.yaSalio.length).length;
  const bolasH = r.hoy.map(x => {
    const ya = x.yaSalio.length;
    const donde = ya ? '✓ ' + esc(x.yaSalio[0].replace(/^Lotería /, '')) + (x.yaSalio.length > 1 ? ' +' + (x.yaSalio.length - 1) : '') : 'pendiente';
    return `<a class="hb${cls}${ya ? ' ya' : ''}" href="${url('/numeros/' + f2(x.n) + '/')}"><span class="hb-n">${f2(x.n)}</span><small>${donde}</small></a>`;
  }).join('');
  const puntos = r.hoy.map(x => `<i class="${x.yaSalio.length ? 'on' : ''}"></i>`).join('');
  const cuenta = salidos === 0 ? 'Ninguno ha salido todavía' : `${salidos} de ${r.hoy.length} ya salieron hoy`;
  return `<div class="hr-met${cls}"><div class="hr-cab2"><span class="hr-tag${cls}">${etiqueta}</span><span class="hr-cuenta${salidos ? ' ok' : ''}">${cuenta}</span></div><div class="hr-bolas">${bolasH}</div><div class="hr-prog${cls}" aria-hidden="true">${puntos}</div></div>`;
}

function heroRadar(dias, dia, titulo) {
  const rR = calcularRadar(dias, 'radar'), rA = calcularRadar(dias, 'anguila');
  const r = rR; // el encabezado de palés acertados suma los dos métodos; los bloques de abajo muestran cada uno
  if (!rR.hoy.length && !rA.hoy.length && METODO === 'radar') return '';
  const filas = heroFila(rR, 'radar') + heroFila(rA, 'anguila');
  const pend = dia ? LOTERIAS.filter(l => !dia.quinielas[l.clave]) : LOTERIAS;
  const lista = pend.map(l => [l.nombre, minLoteria(horaHoy(l)), horaHoy(l)]).filter(x => x[1] > 0).sort((a, b) => a[1] - b[1]);
  const pal = r.pales.filter(x => x.salio.length).concat(rA.pales.filter(x => x.salio.length && !r.pales.some(y => y.p[0] === x.p[0] && y.p[1] === x.p[1])));
  const palTxt = pal.length ? `<p class="hr-pal">🎲 <strong>${pal.length === 1 ? 'Palé acertado' : 'Palés acertados'}:</strong> ${pal.map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join(' · ')}</p>` : '';
  const palBloque = (rr, ang) => rr.pales.length ? `<div class="hr-pales${ang ? ' ang' : ''}"><strong>🎲 Palés del día</strong> <span class="hr-tag${ang ? ' ang' : ''}">${ang ? '🅰️ Anguila' : '📡 Radar'}</span>${palFichas(rr.pales, rr.hoy)}${palLeyenda}</div>${superHoyHtml(rr, ang ? '🅰️ Anguila' : '📡 Radar')}` : (ang ? '<div class="hr-pales ang"><strong>🎲 Palés del día</strong> <span class="hr-tag ang">🅰️ Anguila</span><p class="leyenda">⏳ Salen a las 12:05 PM, junto con los números del Anguila.</p></div>' : '');
  const palesHtml = palBloque(rR, false) + palBloque(rA, true);
  return `<section class="heroR"><span class="vivo">En vivo · se actualiza minutos después de cada sorteo</span>
<h1>${esc(titulo)}</h1>
<div class="hr-panel"><div class="hr-cab"><strong>🎯 Números del día</strong></div>${filas}
<p class="hr-next" id="hr-next" data-l="${esc(JSON.stringify(lista))}"><span id="hr-nt"></span></p>${palTxt}
<a class="hr-tg" href="https://t.me/reydis_resultados" target="_blank" rel="noopener">📲 Recibe los resultados en Telegram · gratis, solo información</a>
<p class="hr-pie"><a href="${url('/jugadas/')}">Jugadas (Radar) →</a> <a href="${url('/jugadas2/')}">Jugadas 2 (Anguila) →</a><span>Con unas 20 loterías al día, cada número sale casi la mitad de los días solo por azar. Es información, no una promesa.</span></p>${palesHtml}</div></section>
<script>(function(){var e=document.getElementById('hr-next');if(!e)return;var L=[];try{L=JSON.parse(e.getAttribute('data-l'))}catch(x){}var o=document.getElementById('hr-nt');
function rd(){var d=new Date(Date.now()-4*3600*1000);return d.getUTCHours()*60+d.getUTCMinutes()+d.getUTCSeconds()/60}
function t(){var n=rd(),p=null;for(var i=0;i<L.length;i++){if(L[i][1]>n){p=L[i];break}}
if(!p){o.textContent=L.length?'Ya no quedan sorteos por hoy.':'';return}
var m=Math.ceil(p[1]-n),h=Math.floor(m/60),mm=m%60;
o.innerHTML='⏱ Próximo sorteo: <strong>'+p[0]+'</strong> · '+p[2]+' · en <b>'+(h?h+' h ':'')+mm+' min</b>'}
t();setInterval(t,30000)})();</script>`;
}

function paginaInicio(dias, series) {
  const hoy = fechaRD();
  const ultimo = dias[dias.length - 1];
  const esHoy = !!(ultimo && ultimo.fecha === hoy);
  const dia = esHoy ? ultimo : null;      // lo de HOY: si aún no sale nada, las tarjetas dicen "Pendiente"
  const prev = esHoy ? null : ultimo;     // el último día con resultados, abajo y bien rotulado
  const nombre = k => (LOTERIAS.find(l => l.clave === k) || { nombre: k }).nombre;
  const conteoDe = d => { const c = {}; if (d) for (const [k, nums] of Object.entries(d.quinielas)) new Set(nums).forEach(n => (c[n] = c[n] || []).push(k)); return c; };
  const repetidosDe = c => Object.entries(c).filter(([, ks]) => ks.length >= 2).sort((a, b) => b[1].length - a[1].length || a[0] - b[0]);
  // 🌎 Otras loterías (Haití Bolet, Georgia, New Jersey, Texas, Loteka Tarde…): solo consulta, no entran en predicciones
  const horaTxtDe = h => { const m = Math.round(h * 60), hh = Math.floor(m / 60) % 24, mm = m % 60; return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`; };
  const extNom = {}, extHr = {};
  dias.slice(-30).forEach(d => Object.keys(d.ext || {}).forEach(k => { if (k === '_h') return; const h = d.ext._h && d.ext._h[k]; if (h != null && h < 24) extHr[k] = h < 1 ? h + 24 : h; /* las de las 12:xx AM sortean a medianoche: van al final del día */ if (d.extN && d.extN[k]) extNom[k] = d.extN[k]; }));
  const extClaves = Object.keys(extHr).sort((a, b) => extHr[a] - extHr[b] || a.localeCompare(b));
  const nomExt = k => extNom[k] || k.replace(/^ext_/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const horaNum = t => { const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(t || ''); if (!m) return 99; return (+m[1] % 12) + (/PM/i.test(m[3]) ? 12 : 0) + (+m[2]) / 60; };
  const extCard = (d, k, esHoyPanel) => {
    const nums = d && d.ext && d.ext[k];
    const cont = nums ? `<span class="bolas">${nums.map((n, i) => bola(f2(n), ' p' + (i + 1))).join('')}</span>` : (esHoyPanel ? '<span class="pend">Pendiente</span>' : '<span class="pend">Sin resultado guardado</span>');
    return `<div class="tarjeta" data-h="${esc(k)}"><h3>🌎 ${esc(nomExt(k))}</h3><div class="hora">${esc(horaTxtDe(extHr[k]))}</div><p>${cont}</p></div>`;
  };
  const tarjetasDe = (d, c, esHoyPanel = false) => LOTERIAS.filter(l => series[l.clave].length).map(l => {
    const nums = d && d.quinielas[l.clave];
    const marc = d ? marcadosRadar(d.fecha, l.clave) : new Set();
    const cont = nums ? `<span class="bolas">${nums.map((n, i) => bola(f2(n), (nums.length === 3 ? ' p' + (i + 1) : '') + claseMarca(d.fecha, l.clave, n) + (c[n] && c[n].length >= 2 ? ' rep' : ''))).join('')}</span>` : (() => { const u = series[l.clave][series[l.clave].length - 1]; return `<span class="pend">Pendiente</span>` + (u ? `<span class="ult">Último (${esc(fechaCorta(u.fecha))}): ${u.nums.map(n => f2(n)).join(' · ')}</span>` : ''); })();
    return { h: horaNum(horaHoy(l)), html: `<div class="tarjeta" data-k="${esc(l.clave)}" data-h="${esc(l.clave)}"><button type="button" class="fav" aria-label="Marcar ${esc(l.nombre)} como favorita" title="Favorita">☆</button><h3><a href="${url(`/loterias/${l.slug}/`)}">${esc(l.nombre)}</a></h3><div class="hora">${esc(horaHoy(l))}</div><p>${cont}</p></div>` };
  }).concat(extClaves.map(k => ({ h: extHr[k], html: extCard(d, k, esHoyPanel) }))).map((x, i) => ({ ...x, i })).sort((x, y) => x.h - y.h || x.i - y.i).map(x => { const f = x.h < 12 ? 0 : x.h < 18 ? 1 : 2; return { f, html: x.html }; }).reduce((o, x) => { if (x.f !== o.f) { o.f = x.f; o.out += `<h3 class="franja">${['🌅 Mañana · hasta las 11:59 AM', '☀️ Tarde · de 12:00 PM a 5:59 PM', '🌙 Noche · de 6:00 PM en adelante'][x.f]}</h3>`; } o.out += x.html; return o; }, { f: -1, out: '' }).out;
  const repsDe = (rep, cuando, marc = new Set()) => rep.length ? `<h2>⚡ Repetidos en varias loterías ${cuando}</h2><div class="tabla"><table><tr><th>Número</th><th>Salió en</th></tr>${rep.map(([n, ks]) => `<tr><td><a href="${url(`/numeros/${f2(n)}/`)}">${bola(f2(n), (marc.has(+n) ? ' ya' : '') + ' rep')}</a></td><td>${ks.map(k => esc(nombre(k))).join(', ')}</td></tr>`).join('')}</table></div>` : '';

  const conteo = conteoDe(dia);
  const tarjetas = tarjetasDe(dia, conteo, true);
  const herr = (ico, t, d, r) => `<a class="tarjeta herr" href="${url(r)}"><h3>${ico} ${esc(t)}</h3><p class="hora">${esc(d)}</p></a>`;
  const herramientasEsp = `${herr('🎯', 'Jugadas de Kino y Loto 5', 'Los números calientes de cada juego, con su récord real contra el azar.', '/jugadas-especiales/')}${herr('🎟️', 'Generador de tickets', 'Combinaciones al azar, calientes o atrasadas, ya con el rango de cada juego.', '/generador/')}${herr('🔬', '¿Le ganan al azar?', 'El laboratorio prueba cada juego contra el azar puro, sin promesas.', '/laboratorio/')}${herr('📚', 'Todos los juegos', 'Historial y últimos sorteos de Kino, Loto, Loto 5, Pega 3 y las cuartetas.', '/juegos/')}<a class="tarjeta herr" href="https://t.me/reydis_resultados" target="_blank" rel="noopener"><h3>📲 Canal de Telegram</h3><p class="hora">Recibe los resultados apenas salen. Gratis, solo información.</p></a>`;

  // 🎰 Juegos especiales (Kino, Loto, Pega 3…): cambian con el selector Hoy / Ayer / Anteayer,
  // y si el sorteo de hoy todavía no sale, la tarjeta muestra el ÚLTIMO sorteo (para revisar el ticket al otro día).
  const esKino = o => /kino/i.test(o.nombre);
  const juegosEsp = (() => { const m = new Map(); dias.slice(-14).forEach(d => d.otros.forEach(o => m.set(o.clave, o))); return [...m.values()]; })();
  const ultimoEsp = (clave, antesDe) => { for (let i = dias.length - 1; i >= 0; i--) { const d = dias[i]; if (d.fecha >= antesDe) continue; const o = d.otros.find(x => x.clave === clave); if (o) return { o, fecha: d.fecha }; } return null; };
  const tarjetaEsp = (o, cont, alta, estado) => { const hr = o.hora || (esKino(o) ? '8:55 PM' : ''); const ins = estado === 'salio' ? '<span class="insig hoy"><i></i>Salió hoy</span>' : estado === 'espera' ? '<span class="insig esp"><i></i>Esperando</span>' : '';
    return `<div class="tarjeta${alta ? ' alta' : ''}${estado ? ' ' + estado : ''}"${alta ? ' style="grid-row:span __SPAN__"' : ''}${estado === 'espera' ? ` data-hora="${esc(hr)}"` : ''}>${ins}<h3><a href="${url('/juegos/' + slugJuego(o.clave) + '/')}">${esc(o.nombre)}</a></h3><div class="hora">${esc([o.empresa, hr].filter(Boolean).join(' · '))}</div><p>${cont}</p></div>`; };
  const pendConUltimo = o => { const u = ultimoEsp(o.clave, hoy); const nf = u ? Math.min(u.o.numeros.length, 6) : 3; return `<span class="cuenta">Pendiente</span><span class="bolas fant">${Array.from({ length: nf }, (_, i) => `<span class="bola fant" style="--i:${i}">?</span>`).join('')}</span>` + (u ? `<span class="ult">Último sorteo · ${esc(fechaCorta(u.fecha))}</span><span class="viejo">${numerosJuego(u.o)}</span>` : ''); };
  const horaEspDia = (o, f) => (f && new Date(f + 'T12:00:00Z').getUTCDay() === 0 && /leidsa/i.test((o.empresa || '') + (o.nombre || '') + o.clave) && /kino|pega ?3|loto ?pool/i.test((o.nombre || '') + o.clave)) ? '3:55 PM' : o.hora; // domingos: Leidsa 3:55 PM
  const especialesDe = (d, esHoyPanel) => {
    const hechos = d ? d.otros : [], fechaPanel = esHoyPanel ? hoy : (d && d.fecha), jd = j => ({ ...j, hora: horaEspDia(j, fechaPanel) });
    const lista = juegosEsp.map(j => ({ j, r: hechos.find(x => x.clave === j.clave) }));
    hechos.forEach(o => { if (!lista.some(x => x.j.clave === o.clave)) lista.push({ j: o, r: o }); });
    const kino = lista.filter(x => esKino(x.j)), resto = lista.filter(x => !esKino(x.j));
    const hh = o => horaNum(horaEspDia(o, fechaPanel) || (esKino(o) ? '8:55 PM' : ''));
    const ent = [];
    kino.forEach(x => ent.push({ h: hh(x.r || x.j), html: x.r ? tarjetaEsp(x.r, numerosJuego(x.r, esHoyPanel), true, esHoyPanel ? 'salio' : '')
      : tarjetaEsp(jd(x.j), esHoyPanel ? pendConUltimo(x.j) : '<span class="pend">Sin resultado guardado ese día</span>', true, esHoyPanel ? 'espera' : '') }));
    resto.filter(x => x.r).forEach(x => ent.push({ h: hh(x.r), html: tarjetaEsp(x.r, numerosJuego(x.r, esHoyPanel), false, esHoyPanel ? 'salio' : '') }));
    if (esHoyPanel) resto.filter(x => !x.r).forEach(x => ent.push({ h: hh(x.j), html: tarjetaEsp(jd(x.j), pendConUltimo(x.j), false, 'espera') }));
    const n = resto.filter(x => x.r).length + (esHoyPanel ? resto.filter(x => !x.r).length : 0);
    if (!kino.length && !n) return '';
    const ordenadas = ent.map((x, i) => ({ ...x, i })).sort((x, y) => x.h - y.h || x.i - y.i).map(x => x.html).join('');
    return `<div class="rejilla">${ordenadas.replace(/__SPAN__/g, Math.min(3, Math.ceil((n + 5) / 4)))}${herramientasEsp}</div>`;
  };
  const reps = repsDe(repetidosDe(conteo), 'hoy', marcadosRadar(hoy));
  let previo = '';
  if (prev) {
    const ayer = new Date(hoy + 'T12:00:00Z'); ayer.setUTCDate(ayer.getUTCDate() - 1);
    const rotulo = prev.fecha === ayer.toISOString().slice(0, 10) ? 'Resultados de ayer' : 'Últimos resultados publicados';
    const cp = conteoDe(prev);
    previo = `<h2>${rotulo} · ${esc(fechaLarga(prev.fecha))}</h2><div class="rejilla">${tarjetasDe(prev, cp)}</div>${repsDe(repetidosDe(cp), 'ese día', marcadosRadar(prev.fecha))}`;
  }

  // 📅 Selector de día: Hoy / Ayer / Anteayer (los resultados de cada día, sin salir de la portada)
  const anteriores = dias.filter(d => d.fecha < hoy).slice(-2).reverse();
  const ayerFecha = (() => { const a = new Date(hoy + 'T12:00:00Z'); a.setUTCDate(a.getUTCDate() - 1); return a.toISOString().slice(0, 10); })();
  const antesFecha = (() => { const a = new Date(hoy + 'T12:00:00Z'); a.setUTCDate(a.getUTCDate() - 2); return a.toISOString().slice(0, 10); })();
  const rotuloDia = (d, i) => d.fecha === ayerFecha ? 'Ayer' : d.fecha === antesFecha ? 'Anteayer' : fechaCorta(d.fecha);
  const paneles = [{ r: 'Hoy', html: `<div class="rejilla rq">${tarjetas || '<p>Todavía no hay resultados.</p>'}</div>${reps}` }]
    .concat(anteriores.map((d, i) => { const c = conteoDe(d); return { r: rotuloDia(d, i), html: `<p class="leyenda">Resultados del ${esc(fechaLarga(d.fecha))}.</p><div class="rejilla rq">${tarjetasDe(d, c)}</div>${repsDe(repetidosDe(c), 'ese día', marcadosRadar(d.fecha))}` }; }));
  const selectorDias = paneles.length > 1
    ? `<div class="dtabs" role="tablist" aria-label="Día">${paneles.map((x, i) => `<button type="button" role="tab" class="${i ? '' : 'on'}" data-t="${i}">${esc(x.r)}</button>`).join('')}</div>` + paneles.map((x, i) => `<div class="dpan" data-p="${i}"${i ? ' hidden' : ''}>${x.html}</div>`).join('') +
      `<script>(function(){var b=document.querySelectorAll('.dtabs button');b.forEach(function(x){x.addEventListener('click',function(){var t=x.getAttribute('data-t');b.forEach(function(y){y.classList.toggle('on',y===x)});document.querySelectorAll('.dpan').forEach(function(q){q.hidden=q.getAttribute('data-p')!==t})})})})();</script>`
    : paneles[0].html;
  const panelesEsp = [especialesDe(dia, true)].concat(anteriores.map(d => { const h = especialesDe(d, false); return h ? `<p class="leyenda">Juegos especiales del ${esc(fechaLarga(d.fecha))}.</p>${h}` : `<p class="leyenda">No hay juegos especiales guardados del ${esc(fechaLarga(d.fecha))}.</p>`; }));
  const seccionEspeciales = (juegosEsp.length) ? `<h2>🎰 Kino y juegos especiales</h2>
<p class="leyenda">Super Kino TV, Loto, Pega 3 Más y los demás juegos de bolillas, con las herramientas para armar tus tickets. Usa Hoy / Ayer / Anteayer de arriba para ver los de otro día.</p>
${paneles.length > 1 ? panelesEsp.map((h, i) => `<div class="dpan" data-p="${i}"${i ? ' hidden' : ''}>${h || `<div class="rejilla">${herramientasEsp}</div>`}</div>`).join('') : (panelesEsp[0] || `<div class="rejilla">${herramientasEsp}</div>`)}
` : '';
  const espScript = `<script>(function(){document.documentElement.classList.add('js');
var s=document.querySelectorAll('.tarjeta.salio');if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('vista');io.unobserve(e.target)}})},{threshold:.25});s.forEach(function(c){io.observe(c)})}else{s.forEach(function(c){c.classList.add('vista')})}
function rd(){var d=new Date(Date.now()-4*3600*1000);return d.getUTCHours()*60+d.getUTCMinutes()+d.getUTCSeconds()/60}
function mins(t){var m=/(\\d+):(\\d+)\\s*(AM|PM)/i.exec(t||'');if(!m)return null;var h=+m[1]%12;if(/PM/i.test(m[3]))h+=12;return h*60+ +m[2]}
function tic(){var n=rd();document.querySelectorAll('.tarjeta.espera').forEach(function(c){var h=mins(c.getAttribute('data-hora')),o=c.querySelector('.cuenta');if(h==null||!o)return;var f=Math.ceil(h-n);
if(f>0){o.textContent='⏳ Sale '+(f>=60?'en '+Math.floor(f/60)+' h '+(f%60)+' min':'en '+f+' min')+' · '+c.getAttribute('data-hora')}else if(n-h<20){o.textContent='🔴 Sorteando ahora · sale en minutos'}else{o.textContent='Resultado aún no publicado'}})}
tic();setInterval(tic,30000)})();</script>`;
  const favScript = `<script>(function(){var K='reydis_fav',f=[];try{f=JSON.parse(localStorage.getItem(K)||'[]')}catch(e){}
var bar=document.querySelector('.dtabs');if(!bar){var g=document.querySelector('.tarjeta[data-k]');if(!g)return;bar=document.createElement('div');bar.className='dtabs';g.parentNode.parentNode.insertBefore(bar,g.parentNode)}
var solo=false,fb=document.createElement('button');fb.type='button';fb.className='dfav';fb.textContent='★ Mis favoritas';fb.hidden=true;bar.appendChild(fb);
function apply(){document.querySelectorAll('.tarjeta[data-k]').forEach(function(c){var on=f.indexOf(c.getAttribute('data-k'))>-1;c.classList.toggle('esfav',on);c.style.order=on?'-1':'';c.hidden=solo&&!on;var b=c.querySelector('.fav');if(b){b.textContent=on?'★':'☆';b.setAttribute('aria-pressed',on?'true':'false')}});fb.hidden=!f.length;if(!f.length)solo=false;fb.classList.toggle('on',solo);fb.textContent=solo?'★ Mostrando solo favoritas':'★ Mis favoritas'}
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.fav');if(!b)return;var k=b.parentNode.getAttribute('data-k'),i=f.indexOf(k);if(i>-1)f.splice(i,1);else f.push(k);try{localStorage.setItem(K,JSON.stringify(f))}catch(x){}apply()});
fb.addEventListener('click',function(){solo=!solo;apply()});apply()})();</script>`;
  // 🔎 Filtros por tipo de lotería + buscador (solo en el navegador; no cambia ningún dato)
  const filtroScript = `<script>(function(){var bar=document.querySelector('.dtabs');if(!bar||!document.querySelector('.rq'))return;
var box=document.createElement('div');box.className='filtros';
box.innerHTML='<div class="ftr-chips">'+[['todas','Todas'],['dom','Dominicanas'],['ang','Anguila'],['hai','Haití'],['usa','EE. UU.']].map(function(x,i){return '<button type="button" class="chip" data-c="'+x[0]+'" aria-pressed="'+(i?'false':'true')+'">'+x[1]+'</button>'}).join('')+'</div><input type="search" class="ftr-q" placeholder="🔍 Buscar lotería (ej: Anguila 4PM, Leidsa)" aria-label="Buscar lotería"><p class="leyenda ftr-n" hidden></p><p class="hist-pista">💡 Toca una tarjeta para ver sus últimos 14 días.</p>';
bar.parentNode.insertBefore(box,bar);
var cat='todas',q='';
function tipo(t){t=t.toLowerCase();if(/anguil/.test(t))return 'ang';if(/haiti|haití|bolet/.test(t))return 'hai';if(/new york|florida|georgia|new jersey|texas|connecticut|illinois|maryland|massachusetts|pennsylvania|virginia/.test(t))return 'usa';return 'dom'}
function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim()}
function ap(){var n=box.querySelector('.ftr-n'),shown=0,total=0;
document.querySelectorAll('.rq').forEach(function(g){var pan=g.closest('.dpan'),act=!(pan&&pan.hidden);
g.querySelectorAll('.tarjeta').forEach(function(c){var h=c.querySelector('h3'),t=h?h.textContent:'',ok=(cat==='todas'||tipo(t)===cat)&&(!q||norm(t).indexOf(q)>-1);c.classList.toggle('ftr-no',!ok);if(act){total++;if(ok)shown++}});
var fr=null,any=false;[].slice.call(g.children).forEach(function(el){if(el.classList.contains('franja')){if(fr)fr.classList.toggle('ftr-no',!any);fr=el;any=false}else if(el.classList.contains('tarjeta')&&!el.classList.contains('ftr-no'))any=true});if(fr)fr.classList.toggle('ftr-no',!any)});
if(cat==='todas'&&!q){n.hidden=true}else{n.hidden=false;n.textContent=shown?('Mostrando '+shown+' de '+total+' loterías.'):'No hay loterías con ese filtro. Prueba con otra palabra o toca "Todas".'}}
box.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.chip');if(!b)return;cat=b.getAttribute('data-c');box.querySelectorAll('.chip').forEach(function(x){x.setAttribute('aria-pressed',x===b?'true':'false')});ap()});
box.querySelector('.ftr-q').addEventListener('input',function(){q=norm(this.value);ap()});
document.querySelectorAll('.dtabs button[data-t]').forEach(function(b){b.addEventListener('click',function(){setTimeout(ap,0)})})})();</script>`;
  // 🕘 Historial al tocar la tarjeta: últimos 14 días de esa lotería (se muestra dentro de la misma tarjeta)
  const HIST = {};
  dias.slice(-14).forEach(d => { for (const [k, nums] of Object.entries(d.quinielas || {})) (HIST[k] = HIST[k] || []).push([d.fecha, nums.map(f2)]); for (const [k, nums] of Object.entries(d.ext || {})) if (k !== '_h' && Array.isArray(nums)) (HIST[k] = HIST[k] || []).push([d.fecha, nums.map(f2)]); });
  const histScript = `<script>(function(){var H=${JSON.stringify(HIST).replace(/</g, '\\u003c')};
function fd(f){try{return new Date(f+'T12:00:00Z').toLocaleDateString('es-DO',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})}catch(e){return f}}
document.addEventListener('click',function(e){var c=e.target.closest&&e.target.closest('.tarjeta[data-h]');if(!c||!c.closest('.rq'))return;if(e.target.closest('a,button,input'))return;
var ya=c.querySelector('.hist');if(ya){ya.remove();return}
var h=(H[c.getAttribute('data-h')]||[]).slice().reverse(),a=c.querySelector('h3 a'),d=document.createElement('div');d.className='hist';
d.innerHTML=h.length?h.map(function(x){return '<div class="hf"><span class="hd">'+fd(x[0])+'</span><span class="hn">'+x[1].map(function(n){return '<b>'+n+'</b>'}).join(' · ')+'</span></div>'}).join(''):'<div class="hf">Sin resultados guardados.</div>';
if(a)d.innerHTML+='<a class="hm" href="'+a.getAttribute('href')+'">Ver todo el historial →</a>';
c.appendChild(d)})})();</script>`;
  const titulo = `Resultados de la lotería de hoy, ${fechaLarga(hoy)}`;
  const heroNuevo = heroRadar(dias, dia, titulo);
  const cuerpo = `${heroNuevo || `<section class="hero"><span class="vivo">En vivo · se actualiza minutos después de cada sorteo</span>
<h1>${esc(titulo)}</h1></section>`}
<p class="sub">Quinielas dominicanas y de afuera con estadísticas reales de los últimos ${VENTANA} sorteos. Sin promesas, solo datos.</p>
${muroTeaser(dias)}
${verificadorTicket(dias)}
${TOP_M.radar.has(hoy) || TOP_M.anguila.has(hoy) ? '<p class="leyenda">🟢 Anillo <strong>verde</strong>: uno de los números del <strong>Radar</strong> que ya salió en esa lotería. 🟣 Anillo <strong>violeta</strong>: uno de los del <strong>Anguila</strong> (cuenta desde la 1:00 PM).</p>' : ''}${selectorDias}${favScript}
<p class="leyenda" style="margin-top:6px">⭐ Toca la estrella de una lotería para marcarla como favorita: queda guardada en tu teléfono y sale de primera.</p>
<p class="leyenda" style="margin-top:4px">Bolas: 🟡 1.er premio · ⚪ 2.º premio · 🟤 3.er premio · ⚡ = ese número salió en 2 o más loterías hoy.</p>
${seccionEspeciales}${espScript}${filtroScript}${histScript}
${tarjetaLectura(dias)}
${ctaTelegram()}
<h2>Busca tu número</h2>
<form class="buscar" onsubmit="var n=parseInt(this.n.value,10);if(n>=0&&n<=99){location.href='${url('/numeros/')}'+String(n).padStart(2,'0')+'/'}return false"><input name="n" inputmode="numeric" maxlength="2" placeholder="Ej: 27" aria-label="Número del 00 al 99"><button>Ver</button></form>
<p class="leyenda">Te dice cuándo salió por última vez en cada lotería y cuántas veces ha salido.</p>
<p><a class="boton" href="${url('/mis-numeros/')}">⭐ Sigue tus propios números</a></p>
${avisoHonesto()}`;
  return pagina({ ruta: '/', titulo: `${titulo} | ${NOMBRE_SITIO}`, descripcion: `Resultados de hoy de Leidsa, Loteka, Nacional, Real, La Primera, LoteDom, Anguila, King Lottery, New York y Florida, con estadísticas reales y sin promesas.`, cuerpo });
}

// Bolas de juegos especiales: de 3 números (Pega 3) → oro/plata/bronce por posición; el resto (Kino, Loto, Pega 4…) → oro 3D
const clsEsp = (o, i) => (o.numeros.length === 3 ? ' p' + (i + 1) : ' pg');
const fmtEsp = (o, n) => (o.tipo === 'pega3' || o.tipo === 'pega4' ? n : f2(n));
function numerosJuego(o, anim) {
  return `<span class="bolas">${o.numeros.map((n, i) => anim ? bola(fmtEsp(o, n), clsEsp(o, i)).replace('<span class="bola', `<span style="--i:${i}" class="bola`) : bola(fmtEsp(o, n), clsEsp(o, i))).join('')}</span>`;
}

const numerosJuegoHoy = o => numerosJuego(o);

// 🎄 Horarios especiales: qué loterías salieron en los días de fiesta (24, 25, 31 de diciembre y 1 de enero), según NUESTRO historial
function paginaHorariosEspeciales(dias) {
  const FIESTAS = { '12-24': 'Nochebuena (24 dic)', '12-25': 'Navidad (25 dic)', '12-31': 'Fin de año (31 dic)', '01-01': 'Año Nuevo (1 ene)' };
  const SALTA = new Set(['ang_10', 'ang_13', 'ang_18', 'ang_21']); // esas horas ya están como Anguila Mañana / 1:00 PM / 6:00 PM / 9:00 PM
  const res = (d, k) => (d.qps || d.quinielas)[k] || (/^ang_(\d+)$/.test(k) && !SALTA.has(k) && d.angH && d.angH[+k.slice(4)]) || null;
  const clavesDe = d => Object.keys(d.qps || d.quinielas).concat(Object.keys(d.angH || {}).map(h => 'ang_' + h).filter(k => !SALTA.has(k)));
  const nom = k => { const m = /^ang_(\d+)$/.exec(k); return m && !ANGUILAS_PS[k] ? `Anguila ${(+m[1]) % 12 || 12}:00 ${+m[1] >= 12 ? 'PM' : 'AM'}` : nombreLoteria(k); };
  const hoyF = dias.length ? dias[dias.length - 1].fecha : '';
  const esp = dias.filter(d => FIESTAS[d.fecha.slice(5)]).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 8).reverse();
  const reciente = dias.slice(-30);
  const claves = new Set();
  reciente.forEach(d => clavesDe(d).forEach(k => claves.add(k)));
  esp.forEach(d => clavesDe(d).forEach(k => claves.add(k)));
  const hora = k => { const l = LOTERIAS.find(x => x.clave === k); const m = /(\d+):(\d+)\s*(AM|PM)/i.exec((l && l.hora) || ''); if (m) return (+m[1] % 12) + (/PM/i.test(m[3]) ? 12 : 0) + (+m[2]) / 60; const a = /^ang_(\d+)$/.exec(k); return a ? +a[1] : 99; };
  const filasDatos = [...claves].map(k => {
    const normal = reciente.filter(d => res(d, k)).length;
    return { k, h: hora(k), pct: reciente.length ? Math.round(100 * normal / reciente.length) : 0 };
  }).filter(x => x.pct >= 20 || esp.some(d => res(d, x.k))).sort((a, b) => a.h - b.h || nom(a.k).localeCompare(nom(b.k)));
  const fechaCol = f => { const dd = new Date(f + 'T12:00:00Z'); return `${FIESTAS[f.slice(5)].replace(/ \(.*/, '')} ${f.slice(0, 4)}`; };
  console.log('[HE] filas:', filasDatos.map(x => x.k + ':' + x.pct).join(' '), '| fiestas:', esp.map(d => d.fecha).join(' '));
  esp.forEach(d => console.log('[HE-DIA]', d.fecha, 'salieron', filasDatos.filter(x => res(d, x.k)).length, '| faltan de las normales:', filasDatos.filter(x => x.pct >= 80 && !res(d, x.k)).map(x => x.k).join(',') || 'ninguna'));
  const cab = esp.map(d => `<th>${esc(fechaCol(d.fecha))}</th>`).join('');
  const filas = filasDatos.map(x => `<tr><td>${esc(nom(x.k))}</td><td>${x.pct}%</td>${esp.map(d => { const ok = res(d, x.k); return ok ? '<td class="ok">✓</td>' : (x.pct >= 80 ? '<td class="no"><b>no salió</b></td>' : '<td>—</td>'); }).join('')}</tr>`).join('');
  const resumen = esp.map(d => { const n = filasDatos.filter(x => res(d, x.k)).length; const normalesDia = filasDatos.filter(x => x.pct >= 80).length; const faltan = filasDatos.filter(x => x.pct >= 80 && !res(d, x.k)).map(x => nom(x.k)); return `<li><b>${esc(fechaLarga(d.fecha))}</b>: ${n} loterías con resultado guardado${faltan.length ? `; no aparecen ${faltan.length} de las que casi siempre salen (${esc(faltan.slice(0, 6).join(', '))}${faltan.length > 6 ? '…' : ''}).` : '; salieron todas las de siempre.'}</li>`; }).join('');
  const cuerpo = `<h1>Horarios especiales: fiestas y feriados</h1>
<p class="sub">Qué loterías salieron los días de fiesta, según nuestro propio historial de resultados.</p>
${esp.length ? `<ul class="lista">${resumen}</ul>
<div class="tabla"><table><tr><th>Lotería</th><th>Sale normal</th>${cab}</tr>${filas}</table></div>
<p class="leyenda">✓ = guardamos su resultado ese día. <b>no salió</b> = una lotería que sale casi todos los días (columna "Sale normal": porcentaje de los últimos 30 días) y que ese día no tiene resultado guardado. "—" = lotería que no sale a diario. Si no hay resultado guardado puede ser que la lotería no sorteó o que nuestra fuente no lo publicó: confírmalo siempre con tu banca.</p>` : '<p>Todavía no tenemos días de fiesta guardados en el historial.</p>'}
<h2>Qué hacer si juegas en estas fechas</h2>
<ul class="lista"><li>Pregunta en tu banca el día anterior qué sorteos habrá: en feriados algunas loterías cambian la hora o no sortean.</li><li>Compra con tiempo: las bancas suelen cerrar antes de lo normal.</li><li>Esta página se llena sola: cada año que pasa suma un día más de historial.</li></ul>
<p class="leyenda">Es información de nuestro historial, no un calendario oficial. Mira también los <a href="${url('/guias/horarios-loterias-dominicanas/')}">horarios normales</a> y los <a href="${url('/')}">resultados de hoy</a>.</p>`;
  return pagina({ ruta: '/horarios-especiales/', titulo: `Loterías en Navidad y Año Nuevo: cuáles salen y cuáles no | ${NOMBRE_SITIO}`, descripcion: 'Qué loterías dominicanas salieron el 24, 25 y 31 de diciembre y el 1 de enero, según nuestro historial de resultados.', indexar: true, cuerpo });
}

function paginaLoterias(series) {
  const filas = LOTERIAS.filter(l => series[l.clave].length).map(l => {
    const s = series[l.clave], u = s[s.length - 1];
    return `<tr><td><a href="${url(`/loterias/${l.slug}/`)}">${esc(l.nombre)}</a></td><td>${esc(horaHoy(l))}</td><td>${bolas(u.nums)}</td><td>${esc(fechaCorta(u.fecha))}</td></tr>`;
  }).join('');
  const cuerpo = `<h1>Loterías y quinielas</h1><p class="sub">Último resultado de cada una. Entra a cualquiera para ver su historial y sus estadísticas.</p>
<div class="tabla"><table><tr><th>Lotería</th><th>Hora</th><th>Último</th><th>Fecha</th></tr>${filas}</table></div>${ctaTelegram()}`;
  return pagina({ ruta: '/loterias/', titulo: `Todas las loterías dominicanas: últimos resultados | ${NOMBRE_SITIO}`, descripcion: 'Últimos resultados y estadísticas de cada quiniela: Leidsa, Loteka, Nacional, Real, La Primera, LoteDom, La Suerte, Anguila, King Lottery, New York y Florida.', cuerpo });
}

function paginaLoteria(l, serie) {
  const e = estadisticas(serie);
  const u = serie[serie.length - 1];
  const max = Math.max(...e.veces);
  const mapa = e.veces.map((v, n) => `<a href="${url(`/numeros/${f2(n)}/`)}" style="background:${colorMapa(v, max)}" title="${f2(n)}: ${v} veces">${f2(n)}<small>${v}</small></a>`).join('');
  const lista = (arr, campo, etiqueta) => arr.map(x => `<a href="${url(`/numeros/${f2(x.n)}/`)}">${bola(f2(x.n))}</a> <small class="leyenda">${x.nunca ? 'nunca en el historial' : `${x[campo]} ${x[campo] === 1 ? etiqueta.replace(/^veces$/, 'vez').replace(/^sorteos /, 'sorteo ') : etiqueta}`}</small>`).join('<br>');
  const fueraTxt = e.fuera.length
    ? `En ${e.N} sorteos, ${e.fuera.length} número(s) se salen del rango normal (${e.fuera.map(x => `<strong>${f2(x.n)}</strong> ${x.v}×`).join(', ')}). Ojo: con 100 números, que unos 5 se salgan es lo normal por puro azar.`
    : `Ningún número se sale del rango normal en ${e.N} sorteos. Así se ve una lotería que se comporta como azar.`;
  const ultimos = serie.slice(-30).reverse().map(s => `<tr><td><a href="${url(`/resultados/${s.fecha}/`)}">${esc(fechaCorta(s.fecha))}</a></td><td>${bolas(s.nums)}</td></tr>`).join('');

  const cuerpo = `<p class="migas"><a href="${url('/loterias/')}">Loterías</a> › ${esc(l.nombre)}</p>
<h1>${esc(l.nombre)}: resultados y estadísticas</h1>
<p class="sub">Sorteo de las ${esc(l.hora)}${HORA_DOMINGO[l.clave] ? ` (los domingos, a las ${esc(HORA_DOMINGO[l.clave])})` : ''}. Último resultado (${esc(fechaLarga(u.fecha))}): ${bolas(u.nums)}</p>
<h2>Mapa de los últimos ${e.N} sorteos</h2>
<div class="mapa">${mapa}</div>
<p class="leyenda">Cada casilla: el número y cuántas veces salió. Lo esperado por azar es ~${e.esperado.toFixed(1)} veces (lo normal va de ${Math.max(0, e.esperado - 2 * e.sd).toFixed(0)} a ${(e.esperado + 2 * e.sd).toFixed(0)}). Azul = menos, rojo = más.</p>
<p>${fueraTxt}</p>
<div class="rejilla">
<div class="tarjeta"><h3>🔥 Más salidos</h3>${lista(e.calientes, 'v', 'veces')}</div>
<div class="tarjeta"><h3>🧊 Menos salidos</h3>${lista(e.frios, 'v', 'veces')}</div>
<div class="tarjeta"><h3>⏳ Más atrasados</h3>${lista(e.atrasados, 's', 'sorteos sin salir')}</div>
</div>
${avisoHonesto()}
<h2>Últimos 30 resultados</h2>
<div class="tabla"><table><tr><th>Fecha</th><th>Números</th></tr>${ultimos}</table></div>
${ctaTelegram()}`;
  return pagina({ ruta: `/loterias/${l.slug}/`, titulo: `${l.nombre} hoy (${l.hora}): resultados y números más salidos | ${NOMBRE_SITIO}`, descripcion: `Último resultado de ${l.nombre} (${l.hora}), historial de los últimos sorteos, números más salidos, menos salidos y atrasados. Estadística real, sin promesas.`, cuerpo });
}

function paginaNumero(n, series) {
  const filas = [];
  let total = 0, totalSorteos = 0;
  for (const l of LOTERIAS) {
    const s = series[l.clave];
    if (!s.length) continue;
    const e = estadisticas(s);
    total += e.veces[n]; totalSorteos += e.N;
    filas.push(`<tr><td><a href="${url(`/loterias/${l.slug}/`)}">${esc(l.nombre)}</a></td><td>${e.ultimaFecha[n] ? `<a href="${url(`/resultados/${e.ultimaFecha[n]}/`)}">${esc(fechaMini(e.ultimaFecha[n]))}</a>` : '—'}</td><td>${e.sinSalir[n] === null ? '—' : e.sinSalir[n]}</td><td>${e.veces[n]} <span class="leyenda">/ ~${e.esperado.toFixed(1)}</span></td><td>${e.primera[n]}</td></tr>`);
  }
  const esperado = totalSorteos * (1 - Math.pow(0.99, 3));
  const nn = f2(n), inv = f2(Number(String(nn).split('').reverse().join('')));
  const vecinos = [n - 1, n + 1].filter(x => x >= 0 && x <= 99);
  const cuerpo = `<p class="migas"><a href="${url('/numeros/')}">Números</a> › ${nn}</p>
<h1>El número ${nn} en la lotería</h1>
<p class="sub">En los últimos ${VENTANA} sorteos de cada lotería, el ${nn} salió <strong>${total}</strong> veces en total. Por puro azar se esperaban unas <strong>${esperado.toFixed(1)}</strong>.</p>
<div class="tabla"><table><tr><th>Lotería</th><th>Última vez</th><th>Sorteos sin salir</th><th>Veces / esperado</th><th>1er premio</th></tr>${filas.join('')}</table></div>
<p class="chips" style="margin-top:14px">${inv !== nn ? `<a href="${url(`/numeros/${inv}/`)}">Volteado: ${inv}</a>` : ''}${vecinos.map(v => `<a href="${url(`/numeros/${f2(v)}/`)}">${f2(v)}</a>`).join('')}<a href="${url('/numeros/')}">Todos los números</a></p>
${avisoHonesto()}${ctaTelegram()}`;
  return pagina({ ruta: `/numeros/${nn}/`, titulo: `Número ${nn}: cuándo salió por última vez en cada lotería | ${NOMBRE_SITIO}`, descripcion: `¿Cuándo salió el ${nn}? Última fecha y veces que ha salido el ${nn} en Leidsa, Loteka, Nacional, Real, La Primera, LoteDom, Anguila y más.`, cuerpo });
}

// ── Mapa de calor honesto y "Mis números" ─────────────────────────────────────
const JS_MAPA = String.raw`(function(){
var D=JSON.parse(document.getElementById('mapa-datos').textContent);
var cont=document.getElementById('mapa-calor'),txt=document.getElementById('mapa-texto'),bs=document.querySelectorAll('[data-per]');
function pintar(k){
  var P=D[k]; if(!P||!P.tot){return;}
  var p=1-Math.pow(0.99,3),E=P.tot*p,sd=Math.sqrt(P.tot*p*(1-p)),lo=Math.round(E-2*sd),hi=Math.round(E+2*sd),fuera=0,html='';
  for(var n=0;n<100;n++){
    var v=P.v[n],z=sd?(v-E)/sd:0,bg,col='#fff';
    if(z>=2){fuera++;bg='hsl('+Math.max(8,28-Math.round((z-2)*14))+' 85% 42%)';}
    else if(z<=-2){fuera++;bg='hsl(212 75% 36%)';}
    else{bg='hsl(222 24% '+(20+Math.round(Math.max(-1,Math.min(1,z/2))*4))+'%)';}
    var s=(n<10?'0':'')+n;
    html+='<a href="'+D.base+s+'/" style="background:'+bg+';color:'+col+'" title="'+s+': '+v+' veces (lo normal: '+lo+' a '+hi+')">'+s+'<small>'+v+'</small></a>';
  }
  cont.innerHTML=html;
  txt.textContent='En estos '+P.tot+' sorteos, cada número debería salir unas '+E.toFixed(1)+' veces; entre '+lo+' y '+hi+' es lo normal por azar. '+fuera+' de 100 números quedaron fuera de ese rango (naranja = más de lo normal, azul = menos). Por pura casualidad se esperan unos 4 o 5, así que no significa que vayan a salir más ni menos.';
  for(var i=0;i<bs.length;i++){bs[i].setAttribute('aria-pressed',bs[i].getAttribute('data-per')===k?'true':'false');}
}
for(var i=0;i<bs.length;i++){bs[i].addEventListener('click',function(){pintar(this.getAttribute('data-per'));});}
pintar('p90');
})();`;

const JS_MIS_NUMEROS = String.raw`(function(){
var D=JSON.parse(document.getElementById('mn-datos').textContent),MAX=10,KEY='reydis_mis_numeros';
var grid=document.getElementById('mn-grid'),res=document.getElementById('mn-res'),cnt=document.getElementById('mn-cont'),borrar=document.getElementById('mn-borrar');
var sel=[];
function f2(n){return (n<10?'0':'')+n;}
function cargar(){
  var h=(location.hash||'').replace('#','');
  if(h){sel=h.split(',').map(function(x){return parseInt(x,10);}).filter(function(x){return x>=0&&x<=99;});}
  else{try{var r=localStorage.getItem(KEY);if(r){sel=JSON.parse(r).filter(function(x){return x>=0&&x<=99;});}}catch(e){}}
  var u=[];sel.forEach(function(x){if(u.indexOf(x)<0&&u.length<MAX){u.push(x);}});sel=u;
}
function guardar(){
  try{localStorage.setItem(KEY,JSON.stringify(sel));}catch(e){}
  try{history.replaceState(null,'',sel.length?'#'+sel.join(','):location.pathname+location.search);}catch(e){}
}
function hace(d){return d===0?'hoy':(d===1?'ayer':'hace '+d+' días');}
function dibujaGrid(){
  var h='';
  for(var n=0;n<100;n++){
    var on=sel.indexOf(n)>=0,hoy=D.t[n]&&D.t[n].length;
    h+='<button type="button" data-n="'+n+'" aria-pressed="'+on+'" class="'+(hoy?'hoy':'')+'" aria-label="Número '+f2(n)+'">'+f2(n)+'</button>';
  }
  grid.innerHTML=h;
  cnt.textContent='Elegidos: '+sel.length+' de '+MAX;
  borrar.style.display=sel.length?'inline-block':'none';
}
function card(n){
  var salio=D.t[n]||[],tot=0,filas=[],sorteos=0,i;
  for(i=0;i<D.l.length;i++){
    var c=D.c[i][n],d=D.d[i][n];sorteos+=D.n[i];
    if(c>0){tot+=c;filas.push({l:D.l[i],c:c,d:d});}
  }
  filas.sort(function(a,b){return a.d-b.d||b.c-a.c;});
  var esp=sorteos*(1-Math.pow(0.99,3));
  var div=document.createElement('div');div.className='mn-tarj';
  var cab='<div class="mn-cab"><span class="bola'+(salio.length?' ya':'')+'">'+f2(n)+'</span><div>';
  cab+=salio.length?'<strong>Hoy salió en:</strong> '+salio.map(function(i){return D.l[i];}).join(', '):'<strong>Hoy todavía no ha salido.</strong>';
  cab+='<br><span class="leyenda">En el historial guardado: '+tot+' veces en '+sorteos+' sorteos (por azar se esperan unas '+esp.toFixed(0)+').</span></div></div>';
  var tabla='<table><tr><th>Lotería</th><th>Veces</th><th>Última vez</th></tr>';
  filas.slice(0,8).forEach(function(f){tabla+='<tr><td>'+f.l+'</td><td>'+f.c+'</td><td>'+hace(f.d)+'</td></tr>';});
  tabla+='</table>';
  div.innerHTML=cab+(filas.length?'<div class="tabla">'+tabla+'</div>':'<p class="leyenda">Todavía no ha salido en las loterías guardadas.</p>');
  return div;
}
function dibujaRes(){
  res.innerHTML='';
  if(!sel.length){var p=document.createElement('p');p.className='leyenda';p.textContent='Toca hasta 10 números arriba. Se guardan en este teléfono, sin crear cuenta.';res.appendChild(p);return;}
  var hoy=sel.filter(function(n){return D.t[n]&&D.t[n].length;});
  var r=document.createElement('p');r.className='mn-resumen';
  r.textContent=hoy.length?'Hoy ya salieron '+hoy.length+' de tus '+sel.length+' números: '+hoy.map(f2).join(', ')+'.':'Hoy todavía no ha salido ninguno de tus '+sel.length+' números.';
  res.appendChild(r);
  sel.slice().sort(function(a,b){return a-b;}).forEach(function(n){res.appendChild(card(n));});
}
grid.addEventListener('click',function(e){
  var b=e.target.closest('button');if(!b){return;}
  var n=parseInt(b.getAttribute('data-n'),10),i=sel.indexOf(n);
  if(i>=0){sel.splice(i,1);}else if(sel.length<MAX){sel.push(n);}
  guardar();dibujaGrid();dibujaRes();
});
borrar.addEventListener('click',function(){sel=[];guardar();dibujaGrid();dibujaRes();});
cargar();dibujaGrid();dibujaRes();
})();`;

const JS_GENERADOR = String.raw`(function(){
var D=JSON.parse(document.getElementById('gen-datos').textContent);
var sel=document.getElementById('gen-juego'),cant=document.getElementById('gen-cant'),pop=document.getElementById('gen-pop');
var btn=document.getElementById('gen-go'),out=document.getElementById('gen-out'),nota=document.getElementById('gen-nota'),acc=document.getElementById('gen-acc'),info=document.getElementById('gen-info');
var exl=document.getElementById('gen-extra-l'),ex=document.getElementById('gen-extra');
var chips=document.querySelectorAll('#gen-modos .chip'),modo='azar',ult=[];
function rnd(n){var a=new Uint32Array(1),lim=Math.floor(4294967296/n)*n;do{crypto.getRandomValues(a);}while(a[0]>=lim);return a[0]%n;}
function fmt(g,x){return g.hi>9?(x<10?'0'+x:''+x):''+x;}
function fp(p){return p<0.001?'menor a 0.001':p.toFixed(3);}
function muestra(pool,m){var r=[],b=pool.slice(),i,j,t;for(i=0;i<m;i++){j=i+rnd(b.length-i);t=b[i];b[i]=b[j];b[j]=t;r.push(b[i]);}return r;}
function popular(g,t){if(t.length<3)return false;var s=t.slice().sort(function(a,b){return a-b;}),run=1,i,j,d,k,n,alto=0;
  for(i=1;i<s.length;i++){run=(s[i]===s[i-1]+1)?run+1:1;if(run>=3)return true;}
  var has={};for(i=0;i<s.length;i++)has[s[i]]=1;
  for(i=0;i<s.length;i++){for(j=i+1;j<s.length;j++){d=s[j]-s[i];n=2;k=s[j]+d;while(has[k]){n++;k+=d;}if(n>=4)return true;}}
  if(g.hi>31){for(i=0;i<s.length;i++){if(s[i]>31)alto++;}if(alto<(t.length>=5?2:1))return true;}
  return false;}
function juego(){return D[+sel.value];}
function texto(){var g=juego();
  if(modo!=='azar'&&!g.cal.length)return 'Para este juego solo hay modo al azar por ahora: todavía no hay sorteos suficientes guardados.';
  if(modo==='azar')return 'Al azar puro: toda combinación tiene exactamente la misma probabilidad de salir. Es la forma más honesta de jugar.';
  if(modo==='calientes'){
    if(!g.vent)return 'Calientes con los últimos '+g.W+' sorteos. Todavía hay pocos sorteos guardados ('+g.n+') para probar si esto funciona; úsalo solo como criterio personal.';
    if(g.pasa)return 'Calientes con ventana de '+g.W+' sorteos. Pasó la prueba con sorteos no vistos (p = '+fp(g.wfp)+'). Es una señal que seguimos confirmando; no garantiza premios.';
    return 'Calientes con los últimos '+g.W+' sorteos. En la prueba con sorteos no vistos no le ganó al azar (p = '+fp(g.wfp)+'). Úsalo solo como criterio personal.';}
  if(g.pa<g.alfa)return 'Atrasados: el laboratorio vio algo raro (p = '+fp(g.pa)+') que hay que confirmar con datos nuevos. No garantiza premios.';
  return 'Atrasados: en el laboratorio no le ganó al azar (p = '+fp(g.pa)+'). Que un número lleve tiempo sin salir no cambia su probabilidad.';}
function popnota(){var g=juego();return pop.checked?(g.comparte?' Con "poco populares" evitamos secuencias, progresiones y combinaciones de puras fechas: no sube tu probabilidad, pero si sale, lo más probable es que compartas el premio con menos gente.':' Ojo: en este juego el premio es fijo, así que evitar combinaciones populares no cambia lo que cobras.'):'';}
function actualizar(){var g=juego();
  info.textContent=g.nota+(g.oficial?'':' (Regla no verificada: revisa con tu agencia.)');
  exl.style.display=g.extra?'flex':'none';if(g.extra)document.getElementById('gen-extra-t').textContent='Incluir el bolo adicional del '+g.extra.nombre+' ('+fmt({hi:99},g.extra.lo)+' al '+fmt({hi:99},g.extra.hi)+')';
  nota.textContent=texto()+popnota();}
function generar(){var g=juego(),m=g.pick,c=Math.max(1,Math.min(10,parseInt(cant.value,10)||1)),todos=[],x,i;
  for(x=g.lo;x<=g.hi;x++)todos.push(x);
  var rank=modo==='calientes'?g.cal:(modo==='atrasados'?g.atr:null);if(rank&&!rank.length)rank=null;
  var pool=rank?rank.slice(0,Math.min(todos.length,Math.max(m*2,6))):todos;
  ult=[];
  for(i=0;i<c;i++){var t,n=0;
    do{t=(rank&&i===0)?rank.slice(0,m):muestra(pool,m);n++;}while(pop.checked&&popular(g,t)&&n<60);
    t.sort(function(a,b){return a-b;});
    var b=null;if(g.extra&&ex.checked)b=g.extra.lo+rnd(g.extra.hi-g.extra.lo+1);
    ult.push({t:t,b:b});}
  var h='';
  ult.forEach(function(u,i){h+='<div class="gen-tk"><span class="gen-n">#'+(i+1)+'</span><span class="bolas">'+u.t.map(function(v){return '<span class="bola">'+fmt(g,v)+'</span>';}).join('')+'</span>'+(u.b!==null?'<span class="gen-n">+ '+g.extra.nombre+'</span><span class="bolas"><span class="bola ya">'+fmt({hi:99},u.b)+'</span></span>':'')+'</div>';});
  out.innerHTML=h;acc.style.display='flex';nota.textContent=texto()+popnota();}
function plano(){var g=juego();return g.nombre+' ('+modo+')\n'+ult.map(function(u,i){return (i+1)+': '+u.t.map(function(v){return fmt(g,v);}).join('-')+(u.b!==null?' + '+g.extra.nombre+' '+fmt({hi:99},u.b):'');}).join('\n')+'\nreydis.github.io/reydis-bot/generador/';}
chips.forEach(function(b){b.addEventListener('click',function(){modo=b.getAttribute('data-modo');chips.forEach(function(o){o.setAttribute('aria-pressed',o===b?'true':'false');});nota.textContent=texto()+popnota();});});
pop.addEventListener('change',function(){nota.textContent=texto()+popnota();});
sel.addEventListener('change',function(){out.innerHTML='';acc.style.display='none';actualizar();});
btn.addEventListener('click',generar);
document.getElementById('gen-copiar').addEventListener('click',function(){var t=plano(),b=this;
  function ok(){b.textContent='¡Copiado!';setTimeout(function(){b.textContent='Copiar';},1500);}
  try{navigator.clipboard.writeText(t).then(ok);}catch(e){var a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();try{document.execCommand('copy');ok();}catch(e2){}document.body.removeChild(a);}});
document.getElementById('gen-wa').addEventListener('click',function(){window.open('https://wa.me/?text='+encodeURIComponent(plano()),'_blank');});
var h0=(location.hash||'').replace('#','');if(h0){for(var q=0;q<D.length;q++){if(D[q].slug===h0){sel.value=String(q);break;}}}
actualizar();
})();`;
function jsonSeguro(o) { return JSON.stringify(o).replace(/</g, '\\u003c'); }

function paginaNumeros(series) {
  const hoy = fechaRD();
  const corte = dias => new Date(dUTC(hoy) - dias * 86400000).toISOString().slice(0, 10);
  const periodos = { p30: corte(30), p90: corte(90), todo: '0000-00-00' };
  const datos = { base: url('/numeros/'), p30: { tot: 0, v: Array(100).fill(0) }, p90: { tot: 0, v: Array(100).fill(0) }, todo: { tot: 0, v: Array(100).fill(0) } };
  for (const l of LOTERIAS) for (const s of (series[l.clave] || [])) {
    for (const [k, desde] of Object.entries(periodos)) {
      if (s.fecha < desde) continue;
      datos[k].tot++; new Set(s.nums).forEach(n => datos[k].v[n]++);
    }
  }
  const tot = datos.todo.tot, veces = datos.todo.v, max = Math.max(...veces);
  const mapa = veces.map((v, n) => `<a href="${url(`/numeros/${f2(n)}/`)}" style="background:${colorMapa(v, max)}" title="${f2(n)}: ${v} veces">${f2(n)}<small>${v}</small></a>`).join('');
  const cuerpo = `<h1>Números del 00 al 99</h1><p class="sub">Veces que salió cada número sumando todas las loterías. Toca uno para ver su detalle.</p>
<p class="chips"><button type="button" class="chip" data-per="p30" aria-pressed="false">Últimos 30 días</button><button type="button" class="chip" data-per="p90" aria-pressed="true">Últimos 90 días</button><button type="button" class="chip" data-per="todo" aria-pressed="false">Todo el historial</button></p>
<div class="mapa" id="mapa-calor">${mapa}</div>
<p class="leyenda" id="mapa-texto">En total hay ${tot} sorteos guardados. Lo esperado por azar: ~${(tot * (1 - Math.pow(0.99, 3))).toFixed(0)} veces cada número.</p>
<p><a class="boton" href="${url('/mis-numeros/')}">⭐ Sigue tus propios números</a> <a class="boton" href="${url('/generador/')}">🎟️ Generador de tickets</a></p>${avisoHonesto()}
<script type="application/json" id="mapa-datos">${jsonSeguro(datos)}</script><script>${JS_MAPA}</script>`;
  return pagina({ ruta: '/numeros/', titulo: `Mapa de calor de los números de la lotería dominicana (00-99) | ${NOMBRE_SITIO}`, descripcion: 'Mapa de los 100 números de la quiniela con las veces que ha salido cada uno en los últimos 30 días, 90 días o todo el historial, y cuánto varía por puro azar.', cuerpo });
}

function paginaMisNumeros(dias, series) {
  const hoy = fechaRD();
  const lots = LOTERIAS.filter(l => (series[l.clave] || []).length);
  const D = { l: lots.map(l => l.nombre), n: [], c: [], d: [], t: {} };
  lots.forEach((l, i) => {
    const s = series[l.clave], c = Array(100).fill(0), d = Array(100).fill(-1);
    D.n.push(s.length);
    for (const x of s) {
      const dd = Math.round((dUTC(hoy) - dUTC(x.fecha)) / 86400000);
      new Set(x.nums).forEach(n => { c[n]++; if (d[n] < 0 || dd < d[n]) d[n] = dd; });
    }
    D.c.push(c); D.d.push(d.map(v => v < 0 ? 9999 : v));
  });
  const hd = dias.find(x => x.fecha === hoy);
  for (let n = 0; n < 100; n++) D.t[n] = [];
  if (hd) lots.forEach((l, i) => { const q = hd.quinielas[l.clave]; if (q) new Set(q).forEach(n => D.t[n].push(i)); });
  const cuerpo = `<h1>Mis números</h1>
<p class="sub">Marca hasta 10 números y mira si salieron hoy, cuántas veces han salido y cuándo fue la última vez en cada lotería. Se guardan en este teléfono: sin cuenta, sin contraseña.</p>
<p class="mn-fila"><span id="mn-cont" class="leyenda">Elegidos: 0 de 10</span> <button type="button" id="mn-borrar" class="chip" style="display:none">Borrar todos</button></p>
<div class="mn-grid" id="mn-grid"></div>
<p class="leyenda">El borde verde marca los números que ya salieron hoy en alguna lotería.</p>
<div id="mn-res"></div>
<p class="leyenda">Esto describe lo que ya pasó: que un número salga seguido o lleve días sin salir no cambia su chance en el próximo sorteo. Para que te avisemos cuando sale cada resultado, únete al canal de Telegram.</p>
${ctaTelegram()}${avisoHonesto()}
<script type="application/json" id="mn-datos">${jsonSeguro(D)}</script><script>${JS_MIS_NUMEROS}</script>`;
  return pagina({ ruta: '/mis-numeros/', titulo: `Mis números: sigue tus números de la lotería | ${NOMBRE_SITIO}`, descripcion: 'Marca hasta 10 números y mira si salieron hoy, cuántas veces han salido y cuándo fue la última vez en cada lotería dominicana. Sin cuenta, se guarda en tu teléfono.', cuerpo });
}

function paginaGenerador(dias) {
  const ev = evaluarEspeciales(dias), G = ev.salida.length, alfa = 0.05 / (Math.max(G, 1) * 4);
  const prioridad = nombre => (/kino/i.test(nombre) ? 0 : /loto ?5/i.test(nombre) ? 1 : 2);
  const juegos = [...ev.salida].sort((a, b) => prioridad(a.nombre) - prioridad(b.nombre) || b.real.n - a.real.n);
  if (!juegos.length) return pagina({ ruta: '/generador/', titulo: `Generador de tickets de juegos especiales | ${NOMBRE_SITIO}`, descripcion: 'Generador de tickets para Kino, Loto 5 y otros juegos especiales de la lotería dominicana.', cuerpo: `<h1>Generador de tickets</h1><p>Todavía no hay suficientes sorteos guardados de los juegos especiales. Cuando los haya, podrás generar tickets aquí.</p>${avisoHonesto()}` });
  const D = juegos.map(s => {
    const r = s.regla, pick = r ? r.pick : Math.min(s.k, 10);
    return { nombre: s.nombre, slug: slugJuego(s.nombre), lo: s.lo, hi: s.hi, pick, oficial: !!r, nota: r ? r.nota : `Eliges ${pick} números del ${s.lo} al ${s.hi}.`, extra: r && r.extra ? r.extra : null, n: s.real.n, W: s.W, pasa: s.pasa, vent: !!s.vent, wfp: s.vent ? s.vent.wf.p : null, pa: s.real.pA, alfa, cal: s.cal.slice(0, 30), atr: s.atr.slice(0, 30) };
  });
  if (!D.some(d => /^loto$/i.test(d.nombre.trim()))) D.push({ nombre: 'Loto', slug: 'loto', lo: 1, hi: 40, pick: 6, oficial: false, nota: 'Eliges 6 números del 1 al 40 (jugada principal del Loto de Leidsa).', extra: null, n: 0, W: 30, vent: false, pasa: false, wfp: 1, pa: 1, alfa, cal: [], atr: [] });
  D.forEach(d => { d.comparte = /^loto$/i.test(d.nombre.trim()); });
  const opciones = D.map((d, i) => `<option value="${i}">${esc(d.nombre)}</option>`).join('');
  const cuerpo = `<h1>Generador de tickets · juegos especiales</h1>
<p class="sub">Genera combinaciones para Kino, Loto 5 y otros juegos especiales. Elige el juego y el modo: el generador ya sabe cuántos números lleva cada ticket y de qué rango. Sin cuenta, sin promesas.</p>
<div class="gen-form">
<label>Juego <select id="gen-juego" autocomplete="off">${opciones}</select></label>
<p class="leyenda" id="gen-info"></p>
<div class="chips" id="gen-modos"><button type="button" class="chip" data-modo="azar" aria-pressed="true">🎲 Al azar</button><button type="button" class="chip" data-modo="calientes" aria-pressed="false">🔥 Calientes</button><button type="button" class="chip" data-modo="atrasados" aria-pressed="false">⏳ Atrasados</button></div>
<label>Cantidad de tickets (hasta 10) <input type="number" id="gen-cant" min="1" max="10" value="3" inputmode="numeric" autocomplete="off"></label>
<label class="chk" id="gen-extra-l" style="display:none"><input type="checkbox" id="gen-extra" autocomplete="off"> <span id="gen-extra-t"></span></label>
<label class="chk"><input type="checkbox" id="gen-pop" autocomplete="off"> Números poco populares (sin secuencias ni solo fechas)</label>
<button type="button" id="gen-go" class="boton">Generar tickets</button>
</div>
<div id="gen-out"></div>
<div class="gen-acc" id="gen-acc" style="display:none"><button type="button" class="chip" id="gen-copiar">Copiar</button><button type="button" class="chip" id="gen-wa">Enviar por WhatsApp</button></div>
<p class="leyenda gen-nota" id="gen-nota"></p>
<h2>Cómo funcionan los modos</h2>
<ul>
<li><strong>Al azar:</strong> el modo principal. Cada combinación tiene exactamente la misma probabilidad que cualquier otra.</li>
<li><strong>Calientes:</strong> el primer ticket usa los números que más han salido en la ventana de sorteos que mejor nos ha funcionado en el laboratorio (30 si ninguna pasó la prueba); los demás se sacan al azar entre los más calientes.</li>
<li><strong>Atrasados:</strong> igual, pero con los números que más llevan sin salir.</li>
<li><strong>Números poco populares:</strong> no sube la probabilidad de ganar: toda combinación sale con la misma chance. Solo importa en juegos donde el premio mayor se reparte entre quienes aciertan, como el Loto de Leidsa: en 2023, siete personas acertaron 1-2-3-4-5-9 y se repartieron el premio (<a href="https://www.diariolibre.com/revista/sociales/2023/08/08/leidsa-entrega-29-millones-a-cinco-de-siete-ganadores/2426611" rel="noopener">Diario Libre</a>). En Kino, Loto 5 y los demás juegos el premio es fijo y esta opción no cambia lo que cobras. Evitamos secuencias, progresiones (5-10-15-20) y combinaciones de puras fechas (hasta 31).</li>
</ul>
<p>Las reglas de cada juego (cuántos números y de qué rango) vienen de las páginas oficiales de Leidsa, Loteka y La Primera; confírmalas con tu agencia antes de jugar. El <a href="${url('/laboratorio/')}">laboratorio</a> prueba estos criterios con sorteos reales, contra el azar. Si algún día encuentra algo que funcione de verdad, aparecerá allí con su valor p, antes que en ninguna promesa.</p>
${ctaTelegram()}${avisoHonesto()}
<script type="application/json" id="gen-datos">${jsonSeguro(D)}</script><script>${JS_GENERADOR}</script>`;
  return pagina({ ruta: '/generador/', titulo: `Generador de tickets de Kino, Loto 5 y juegos especiales | ${NOMBRE_SITIO}`, descripcion: 'Genera tickets al azar, con los números calientes o con los atrasados para Kino, Loto 5 y otros juegos especiales dominicanos, con el resultado honesto del laboratorio.', cuerpo });
}

// ── Juegos especiales: resultados (Súper Kino TV, Loto, Loto 5, Pega 3 Más, cuartetas…) ──
const slugJuego = clave => String(clave).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'juego';
function juegosDe(dias) {
  const m = new Map();
  for (const d of dias) for (const o of d.otros) {
    if (!m.has(o.clave)) m.set(o.clave, { clave: o.clave, slug: slugJuego(o.clave), nombre: o.nombre, empresa: o.empresa, hora: o.hora, tipo: o.tipo, sorteos: [] });
    const j = m.get(o.clave); j.nombre = o.nombre || j.nombre; j.empresa = o.empresa || j.empresa; j.hora = o.horaBase || o.hora || j.hora; j.tipo = o.tipo || j.tipo;
    j.sorteos.push({ fecha: d.fecha, numeros: o.numeros, o });
  }
  const orden = n => (/kino/i.test(n) ? 0 : /loto ?5/i.test(n) ? 1 : /^loto\b|loto pool|pega/i.test(n) ? 2 : 3);
  return [...m.values()].sort((a, b) => orden(a.nombre) - orden(b.nombre) || b.sorteos.length - a.sorteos.length);
}
const principalesDe = (reg, nums) => (reg && reg.extra && nums.length > reg.pick ? nums.slice(0, reg.pick) : nums); // sin la bola extra (Loto 5+)
// Jugada del día de un juego especial (números calientes + récord real contra el azar). Devuelve '' si no hay datos suficientes.
function jugadaDeJuego(j, dias, h2) {
  const reg = reglaDe(j.nombre);
  const validos = j.sorteos.map(x => ({ ...x, numeros: principalesDe(reg, x.numeros) })).filter(x => enRegla(reg, x));
  if (!reg || validos.length < 40) return '';

    const evj = evaluarEspeciales(dias).salida.find(x => x.nombre === j.nombre);
    const W = evj && evj.pasa && evj.W ? evj.W : 30;
    const pick = reg.pick, drawn = validos[0].numeros.length, rango = reg.hi - reg.lo + 1;
    const calientes = (hist, w) => { const c = new Map(); hist.slice(-w).forEach(x => new Set(x.numeros).forEach(n => c.set(n, (c.get(n) || 0) + 1))); return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, pick).map(e => e[0]).sort((a, b) => a - b); };
    const ticket = calientes(validos, W);
    let aciertos = 0, n = 0;
    for (let i = Math.max(W, 20); i < validos.length; i++) { const t = calientes(validos.slice(0, i), W), sal = new Set(validos[i].numeros); aciertos += t.filter(x => sal.has(x)).length; n++; }
    const prom = n ? aciertos / n : 0, esp = pick * drawn / rango;
    return `${h2 ? `<h2>🎯 Jugada del día (${esc(j.nombre)})</h2>` : `<h3>${esc(j.nombre)}</h3>`}<p><span class="bolas">${ticket.map(x => bola(f2(x))).join('')}</span></p><p class="leyenda">${pick === 1 ? 'Es el número que más ha salido' : `Son los ${pick} números que más han salido`} en los últimos ${W} sorteos. No es una predicción: es información.</p><p>Récord real de este método en los últimos ${n} sorteos: acertó en promedio <strong>${prom.toFixed(2)}</strong> números por sorteo y el azar esperaba <strong>${esp.toFixed(2)}</strong>. ${Math.abs(prom - esp) < 0.15 * esp ? 'Prácticamente igual que el azar.' : (prom > esp * 1.3 ? 'Bastante por encima del azar en este tramo. Eso es raro: antes de confiar, mira si aguanta la prueba honesta del laboratorio.' : prom > esp ? 'Un poco por encima del azar, pero con tan pocos sorteos puede ser casualidad.' : 'Por debajo del azar.')}</p><p><a href="${url('/generador/')}#${slugJuego(j.nombre)}">🎟️ Generar tickets con otros modos</a> · <a href="${url('/laboratorio/')}">🔬 Ver el laboratorio</a></p>`;
  return '';
}
function paginaJugadasEspeciales(dias) {
  const juegos = juegosDe(dias), prio = n => (/kino/i.test(n) ? 0 : /loto ?5/i.test(n) ? 1 : 2);
  const orden = juegos.slice().sort((a, b) => prio(a.nombre) - prio(b.nombre));
  const bloques = orden.map(g => {
    const h = jugadaDeJuego(g, dias, false);
    const link = `<a href="${url('/juegos/' + g.slug + '/')}">Ver resultados de ${esc(g.nombre)} →</a>`;
    if (h) return `<div class="tarjeta" style="margin-bottom:14px">${h}<p>${link}</p></div>`;
    const reg = reglaDe(g.nombre), val = g.sorteos.filter(x => enRegla(reg, x)).length;
    return /cuarteta/i.test(g.nombre) || !reg ? '' : `<div class="tarjeta" style="margin-bottom:14px"><h3>${esc(g.nombre)}</h3><p class="leyenda">Todavía no hay suficientes sorteos válidos para probar la jugada (hay ${val}, hacen falta 40).</p><p>${link}</p></div>`;
  }).join('');
  const cuerpo = `<h1>🎯 Jugadas de los juegos especiales</h1>
<p class="sub">Kino y Loto 5 primero, luego los demás. Esta sección es nueva y la vamos mejorando: cada jugada trae su récord real contra el azar.</p>
${bloques || '<p>Todavía no hay datos suficientes de los juegos especiales.</p>'}
<p class="leyenda">Son los números que más han salido en el tramo reciente de cada juego. Es información, no una predicción: hasta hoy, ningún método le ha ganado al azar en el laboratorio.</p>
<p><a class="boton" href="${url('/generador/')}">🎟️ Generador de tickets</a> <a class="boton" href="${url('/laboratorio/')}">🔬 El laboratorio</a> <a class="boton" href="${url('/jugadas/')}">🎲 Jugadas de las quinielas</a></p>${ctaTelegram()}${avisoHonesto()}`;
  return pagina({ ruta: '/jugadas-especiales/', titulo: `Jugadas de Kino, Loto 5 y juegos especiales | ${NOMBRE_SITIO}`, descripcion: 'Los números calientes de Súper Kino TV, Loto 5 y otros juegos especiales, con su récord real contra el azar.', cuerpo });
}

function paginaJuegos(dias) {
  const juegos = juegosDe(dias), hoy = fechaRD();
  if (!juegos.length) return pagina({ ruta: '/juegos/', titulo: `Resultados de Kino, Loto y juegos especiales | ${NOMBRE_SITIO}`, descripcion: 'Resultados de Súper Kino TV, Loto, Loto 5, Pega 3 Más y otros juegos especiales de la lotería dominicana.', cuerpo: '<h1>Kino y juegos especiales</h1><p>Todavía no hay resultados guardados de estos juegos.</p>' + avisoHonesto() });
  const tarjetas = juegos.map(j => {
    const u = j.sorteos[j.sorteos.length - 1], hoyS = u.fecha === hoy;
    return `<div class="tarjeta"><h3><a href="${url('/juegos/' + j.slug + '/')}">${esc(j.nombre)}</a></h3><div class="hora">${esc([j.empresa, j.hora].filter(Boolean).join(' · '))}</div><p>${hoyS ? numerosJuegoHoy(u.o) : '<span class="pend">Pendiente hoy</span>'}</p>${hoyS ? '' : `<div class="hora">Último: ${esc(fechaCorta(u.fecha))}</div>`}<p><a href="${url('/juegos/' + j.slug + '/')}">Ver resultados →</a></p></div>`;
  }).join('');
  const cuerpo = `<h1>Kino y juegos especiales</h1>
<p class="sub">Los resultados de Súper Kino TV, Loto, Loto 5, Pega 3 Más, las cuartetas y los demás juegos de bolillas, con su historial. Toca un juego para ver los últimos sorteos.</p>
<div class="rejilla">${tarjetas}</div>
<p><a class="boton" href="${url('/jugadas-especiales/')}">🎯 Jugadas de Kino y Loto 5</a> <a class="boton" href="${url('/generador/')}">🎟️ Generador de tickets</a> <a class="boton" href="${url('/laboratorio/')}">🔬 ¿Le ganan al azar?</a></p>${avisoHonesto()}`;
  return pagina({ ruta: '/juegos/', titulo: `Resultados de Súper Kino TV, Loto, Loto 5 y juegos especiales | ${NOMBRE_SITIO}`, descripcion: 'Resultados de hoy y últimos sorteos de Súper Kino TV, Loto, Loto 5, Pega 3 Más, Loto Pool y las cuartetas de la lotería dominicana.', cuerpo });
}
// ── Página extra del Kino: estadísticas contra el azar, calculadora y revisar ticket ──
const KINO_PAGOS = { 0: 80, 5: 60, 6: 300, 7: 1000, 8: 10000, 9: 150000, 10: 25000000 };
const KINO_PRECIO = 25;
const JS_KINO = String.raw`(function(){
var D=window.KD,P=window.KP,PRECIO=window.KPRECIO,HI=window.KHI;
function $(i){return document.getElementById(i);}
function f2(n){return (n<10?'0':'')+n;}
function fc(f){var p=f.split('-');return p[2]+'/'+p[1];}
function nums(t){var m=(t||'').match(/\d+/g)||[];return m.map(Number);}
function premio(k){return P[k]||0;}
function dinero(n){return 'RD$ '+n.toLocaleString('es-DO');}
$('k-buscar').addEventListener('click',function(){
  var n=nums($('k-n').value)[0],o=$('k-res-n');
  if(!n||n<1||n>HI){o.innerHTML='<p class="leyenda">Escribe un número del 1 al '+HI+'.</p>';return;}
  var veces=0,v30=0,ult=[],desde=-1;
  for(var i=D.length-1;i>=0;i--){if(D[i][1].indexOf(n)>=0){veces++;if(D.length-1-i<30)v30++;if(ult.length<5)ult.push(D[i][0]);if(desde<0)desde=D.length-1-i;}}
  var esp=D.length*20/HI,esp30=Math.min(30,D.length)*20/HI;
  o.innerHTML='<div class="tarjeta"><h3><span class="bola">'+f2(n)+'</span> en el Kino</h3><p>Salió <strong>'+veces+'</strong> veces en '+D.length+' sorteos (por azar: unas '+esp.toFixed(1)+'). En los últimos '+Math.min(30,D.length)+': <strong>'+v30+'</strong> (esperado '+esp30.toFixed(1)+').</p><p>'+(desde<0?'No ha salido en ninguno de los sorteos guardados.':(desde===0?'Salió en el último sorteo.':'Lleva '+desde+' sorteos sin salir.'))+(ult.length?' Últimas veces: '+ult.map(fc).join(', ')+'.':'')+'</p><p class="leyenda">Que lleve mucho sin salir no lo hace más probable: la tómbola no tiene memoria.</p></div>';
});
$('k-revisar').addEventListener('click',function(){
  var a=nums($('k-t').value),o=$('k-res-t'),u={},bad=false;
  a.forEach(function(x){if(x<1||x>HI||u[x])bad=true;u[x]=1;});
  if(a.length!==10||bad){o.innerHTML='<p class="leyenda">Escribe 10 números distintos entre 1 y '+HI+' (separados por espacio o coma). Llevas '+a.length+'.</p>';return;}
  var filas='',tot=0,mejor=0,ult=D.slice(-10).reverse();
  ult.forEach(function(d){
    var h=a.filter(function(x){return d[1].indexOf(x)>=0;}),p=premio(h.length);tot+=p;if(h.length>mejor)mejor=h.length;
    filas+='<tr><td>'+fc(d[0])+'</td><td><span class="bolas" style="display:flex;flex-wrap:wrap;gap:4px;max-width:340px">'+d[1].map(function(x){return '<span class="bola'+(a.indexOf(x)>=0?' acierto':'')+'" style="'+(a.indexOf(x)>=0?'outline:2px solid var(--bien)':'opacity:.55')+'">'+f2(x)+'</span>';}).join('')+'</span></td><td><strong>'+h.length+'</strong></td><td>'+(p?dinero(p):'—')+'</td></tr>';
  });
  var gasto=ult.length*PRECIO;
  o.innerHTML='<div class="tabla" style="overflow-x:auto"><table><tr><th>Sorteo</th><th>Números (en verde, tus aciertos)</th><th>Aciertos</th><th>Premio</th></tr>'+filas+'</table></div><p>En estos '+ult.length+' sorteos habrías gastado '+dinero(gasto)+' y recibido '+dinero(tot)+'. Mejor resultado: '+mejor+' aciertos.</p><p class="leyenda">Los premios son los de nuestra tabla (ver abajo); confirma siempre con Leidsa. No guardamos tus números.</p>';
});
$('k-calc').addEventListener('click',function(){
  var t=Math.max(1,Math.floor(+$('k-tk').value||1)),d=Math.max(1,Math.floor(+$('k-dias').value||1)),rtp=window.KRTP;
  var gasto=t*d*PRECIO;
  $('k-res-c').innerHTML='<p>Jugando '+t+' ticket'+(t>1?'s':'')+' por sorteo durante '+d+' día'+(d>1?'s':'')+': gastas <strong>'+dinero(gasto)+'</strong> y, en promedio, recuperas <strong>'+dinero(Math.round(gasto*rtp))+'</strong> (pérdida esperada: '+dinero(Math.round(gasto*(1-rtp)))+'). El promedio no garantiza nada: puedes ganar más o mucho menos.</p>';
});
})();`;

function kinoExtra(validos, reg) {
  const HI = reg.hi, K = 20, S = reg.pick;
  const D = validos.map(x => ({ f: x.fecha, n: [...new Set(x.numeros)].sort((a, b) => a - b) })).filter(x => x.n.length === K);
  if (D.length < 10) return '';
  const comb = (n, k) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
  const total = comb(HI, S);
  const prob = k => comb(K, k) * comb(HI - K, S - k) / total;
  let rtp = 0;
  const filasP = [];
  for (let k = S; k >= 0; k--) {
    const p = prob(k), pago = KINO_PAGOS[k] || 0;
    rtp += p * pago / KINO_PRECIO;
    if (pago || k >= 5) filasP.push(`<tr><td>${k} aciertos</td><td>${pago ? 'RD$ ' + pago.toLocaleString('es-DO') : '—'}</td><td>1 de ${Math.round(1 / p).toLocaleString('es-DO')}</td><td>${(p * 100).toFixed(p < 0.0001 ? 7 : 3)} %</td></tr>`);
  }
  const ventanas = [{ n: 30, t: 'últimos 30 sorteos' }, { n: 60, t: 'últimos 60 sorteos' }, { n: D.length, t: `todos desde el ${fechaCorta(D[0].f)} (${D.length})` }]
    .filter((v, i, a) => v.n <= D.length && (i === 2 || v.n < D.length));
  const ult = new Map(); D.forEach((x, i) => x.n.forEach(n => ult.set(n, i)));
  const bloqueV = v => {
    const sub = D.slice(-v.n), c = new Array(HI + 1).fill(0);
    sub.forEach(x => x.n.forEach(n => c[n]++));
    const esp = sub.length * K / HI, sd = Math.sqrt(sub.length * (K / HI) * (1 - K / HI));
    const ord = Array.from({ length: HI }, (_, i) => i + 1).sort((a, b) => c[b] - c[a] || a - b);
    const li = (arr) => arr.map(n => `<span class="bola">${f2(n)}</span> <small>${c[n]}×</small>`).join(' &nbsp; ');
    return `<h3>${esc(v.t)}</h3><p><strong>Más salidos:</strong> ${li(ord.slice(0, 8))}</p><p><strong>Menos salidos:</strong> ${li(ord.slice(-8).reverse())}</p><p class="leyenda">Por azar cada número sale unas ${esp.toFixed(1)} veces (±${sd.toFixed(1)} es lo normal). Con ${HI} números, que algunos se alejen del promedio es de esperarse.</p>`;
  };
  const atras = Array.from({ length: HI }, (_, i) => i + 1).map(n => ({ n, g: ult.has(n) ? D.length - 1 - ult.get(n) : D.length })).sort((a, b) => b.g - a.g || a.n - b.n).slice(0, 8);
  const par = D.map(x => x.n.filter(n => n % 2 === 0).length), parProm = par.reduce((s, v) => s + v, 0) / D.length;
  const nPar = Math.floor(HI / 2), espPar = K * nPar / HI;
  const suma = D.map(x => x.n.reduce((s, v) => s + v, 0)), sumaProm = suma.reduce((s, v) => s + v, 0) / D.length, espSuma = K * (HI + 1) / 2;
  const pc = new Map(); D.forEach(x => { for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) { const k = x.n[i] * 100 + x.n[j]; pc.set(k, (pc.get(k) || 0) + 1); } });
  const topPar = [...pc.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 5);
  const espPareja = D.length * (K * (K - 1)) / (HI * (HI - 1));
  const datos = JSON.stringify(D.map(x => [x.f, x.n]));
  return `<h2>Estadísticas del Kino (${HI} bolas)</h2>
<p class="leyenda">Usamos solo los ${D.length} sorteos desde el ${esc(fechaLarga(D[0].f))}. Junto a cada dato ponemos lo que el azar puro daría, para que veas si algo es raro de verdad.</p>
${ventanas.map(bloqueV).join('')}
<h3>Más atrasados (sorteos sin salir)</h3><p>${atras.map(a => `<span class="bola">${f2(a.n)}</span> <small>${a.g}</small>`).join(' &nbsp; ')}</p><p class="leyenda">Con ${K} bolas de ${HI} por sorteo, un número se pierde en promedio ${(HI / K - 1).toFixed(1)} sorteos seguidos y a veces bastantes más. Eso no lo hace "debido".</p>
<h3>Pares, suma y parejas</h3>
<ul><li>Pares por sorteo: promedio <strong>${parProm.toFixed(1)}</strong> (azar: ${espPar.toFixed(1)}).</li><li>Suma de los ${K} números: promedio <strong>${Math.round(sumaProm)}</strong> (azar: ${Math.round(espSuma)}).</li><li>Parejas que más se repitieron: ${topPar.map(([k, v]) => `<span class="bola">${f2(Math.floor(k / 100))}</span><span class="bola">${f2(k % 100)}</span> <small>${v}×</small>`).join(' &nbsp; ')} <small>(por azar cada pareja sale ${espPareja.toFixed(1)} veces en ${D.length} sorteos)</small></li></ul>
<h2>Busca un número</h2>
<div class="gen-form"><label>Número (1 al ${HI})<input id="k-n" inputmode="numeric" placeholder="Ej: 37" style="padding:10px;border-radius:10px;border:1px solid var(--borde);background:var(--panel2);color:var(--texto)"></label><button class="boton" id="k-buscar" type="button">Buscar</button></div><div id="k-res-n"></div>
<h2>Revisa tu ticket</h2>
<p>Escribe los ${S} números de tu ticket y mira cuántos habrías acertado en los últimos 10 sorteos. Sin cuenta, sin guardar nada.</p>
<div class="gen-form"><label>Tus ${S} números<input id="k-t" placeholder="Ej: 3 12 25 31 40 47 52 66 71 80" style="padding:10px;border-radius:10px;border:1px solid var(--borde);background:var(--panel2);color:var(--texto)"></label><button class="boton" id="k-revisar" type="button">Revisar</button></div><div id="k-res-t"></div>
<h2>Calculadora de probabilidades y premios</h2>
<p>Eliges ${S} números de ${HI} y salen ${K}. Estas son las probabilidades reales de cada resultado:</p>
<div class="tabla"><table><tr><th>Resultado</th><th>Premio (RD$${KINO_PRECIO})</th><th>Probabilidad</th><th>En %</th></tr>${filasP.join('')}</table></div>
<p><strong>Retorno esperado:</strong> por cada RD$${KINO_PRECIO} que juegas, el azar te devuelve en promedio unos <strong>RD$${(rtp * KINO_PRECIO).toFixed(2)}</strong> (${(rtp * 100).toFixed(1)} %). Es la matemática del juego, no depende de qué números elijas.</p>
<div class="gen-form"><label>Tickets por sorteo<input id="k-tk" type="number" min="1" value="1" style="padding:10px;border-radius:10px;border:1px solid var(--borde);background:var(--panel2);color:var(--texto)"></label><label>Días jugando<input id="k-dias" type="number" min="1" value="30" style="padding:10px;border-radius:10px;border:1px solid var(--borde);background:var(--panel2);color:var(--texto)"></label><button class="boton" id="k-calc" type="button">Calcular</button></div><div id="k-res-c"></div>
<p class="leyenda">Los premios son los de nuestra tabla y pueden cambiar; confirma siempre con Leidsa.</p>
<script>window.KD=${datos};window.KP=${JSON.stringify(KINO_PAGOS)};window.KPRECIO=${KINO_PRECIO};window.KHI=${HI};window.KRTP=${rtp};</script><script>${JS_KINO}</script>`;
}

// ── Panel del Kino: auditoría del azar, métodos en prueba y verificador de ticket con la cámara ──
// Los datos los pide la página al servidor (Render) cuando se abre; el verificador pide una clave que solo tiene el dueño.
const API_BOT = process.env.API_BOT_URL || 'https://reydis-bot-service.onrender.com';
const JS_KINO_PANEL = String.raw`(function(){
var API=window.KPAPI,$=function(i){return document.getElementById(i)};
function esc(t){return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function limpio(t){return esc(t).replace(/&lt;(\/?)(b|i)&gt;/g,'<$1$2>').replace(/\n/g,'<br>')}
function z(v){return (v>=0?'+':'')+v.toFixed(1)}
function pv(p){return p<0.001?p.toExponential(1):p.toFixed(3)}
function pc(x){return (100*x).toFixed(1)+'%'}
function tabla(cab,filas){return '<div class="tabla"><table><tr>'+cab.map(function(c){return '<th>'+c+'</th>'}).join('')+'</tr>'+filas.map(function(f){return '<tr>'+f.map(function(c){return '<td>'+c+'</td>'}).join('')+'</tr>'}).join('')+'</table></div>'}
function guardarClave(v){try{localStorage.setItem('kp_clave',v)}catch(e){}}
function leerClave(){try{return localStorage.getItem('kp_clave')||''}catch(e){return ''}}
function pedir(ruta,cuerpo,cb){
  var c=new AbortController(),t=setTimeout(function(){c.abort()},90000);
  fetch(API+ruta,{method:'POST',headers:{'content-type':'application/json','x-panel-clave':($('kp-clave').value||'').trim()},body:JSON.stringify(cuerpo||{}),signal:c.signal})
   .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j}})})
   .then(function(x){clearTimeout(t);if(x.ok&&$('kp-clave').value)guardarClave($('kp-clave').value.trim());cb(x.ok?null:(x.j.error||'No se pudo.'),x.j)})
   .catch(function(){clearTimeout(t);cb('No pude conectar con el servidor. Si estaba dormido, espera un minuto y vuelve a intentar.')});
}
function pintar(d){
  var b=d.auditoria.basica,p=d.auditoria.profunda,ok=function(x){return x?'✅':'⚠️'};
  if(!b){$('kp-aud').innerHTML='<p class="leyenda">Todavía no hay suficientes sorteos de 84 bolas para auditar.</p>';return}
  var fuera=(b.fuera||[]).concat(p?p.fuera||[]:[]);
  var filas=[
   ['Las 84 bolas salen parejo',ok(b.unif.p>=b.alfa)+' χ² p='+pv(b.unif.p),'p entre 0 y 1, sin patrón'],
   ['La bola más desviada (ya corregida por mirar 84)',ok(b.bola.p>=b.alfa)+' p='+pv(b.bola.p),'casi siempre alguna se ve rara'],
   ['Repetidos del sorteo anterior',ok(b.rep.p>=b.alfa)+' '+b.rep.prom.toFixed(2),b.rep.azar.toFixed(2)],
   ['Suma de los 20 números',ok(b.suma.p>=b.alfa)+' '+Math.round(b.suma.prom)+' (z='+z(b.suma.z)+')',String(Math.round(b.suma.azar))],
   ['Pares por sorteo',ok(b.par.p>=b.alfa)+' '+b.par.prom.toFixed(2)+' (z='+z(b.par.z)+')','10'],
   ['Altos (43–84) por sorteo',ok(b.alto.p>=b.alfa)+' '+b.alto.prom.toFixed(2)+' (z='+z(b.alto.z)+')','10']];
  if(p){var r=p.rezago[p.rezago.length-1];
   filas.push(['Bola que llevaba 10+ sorteos sin salir: ¿sale hoy?',(Math.abs(r.z)<3?'✅':'⚠️')+' '+pc(r.f)+' ('+r.o+' casos)',pc(d.azarSugerido>0?20/84:0)]);
   filas.push(['Vecinos juntos (27 con 28) por sorteo',ok(Math.abs(p.vecinos.z)<3)+' '+p.vecinos.prom.toFixed(2),p.vecinos.azar.toFixed(2)])}
  var h='<p><strong>'+(fuera.length?'⚠️ Algo se sale del azar: '+esc(fuera.map(function(x){return x.n||x.nombre}).join(', '))+'. Todavía no es un hecho: se confirma si se mantiene con más sorteos.':'✅ Todo dentro del azar.')+'</strong> '+d.sorteos+' sorteos de 84 bolas, hasta el '+esc(d.ultimo)+'.</p>';
  h+=tabla(['Qué medimos','Lo que vemos','Lo que daría el azar'],filas);
  if(p){h+='<details style="margin-top:10px"><summary>Backtest de 11 métodos de elegir números (cada día, usando solo el pasado)</summary>'+tabla(['Método','Aciertos por línea','Paga alguna vez','Veredicto'],p.metodos.map(function(m){return [esc(m.metodo),m.prom.toFixed(2)+' (azar 2.38)',pc(m.paga)+' (azar '+pc(p.pagaAzar)+')',(Math.abs(m.z)<3?'🟡 como el azar':'⚠️ revisar')+' z='+z(m.z)]}))+'</details>'}
  h+='<p class="leyenda">Con '+(p?p.tests.length:6)+' pruebas a la vez, el umbral para sospechar es muy estricto (p&lt;'+(p?p.alfa:b.alfa).toFixed(4)+'). Lo normal por pura casualidad es ver algo suelto en 1 de cada 20 corridas. Se actualiza solo con cada sorteo nuevo. Esto audita el sorteo: no predice nada.</p>';
  $('kp-aud').innerHTML=h;
  var v=d.virtual||[];
  $('kp-vir').innerHTML=v.length?tabla(['Método','Tickets','Aciertos/línea (azar 2.38)','Veredicto'],v.map(function(m){var e=String(m.txt||'');var ic=e.indexOf('🟢')>=0?'🟢':e.indexOf('🔴')>=0?'🔴':'🟡';return [esc(m.metodo),m.n,m.prom.toFixed(2)+' · z='+(m.z>=0?'+':'')+(+m.z).toFixed(1),ic+' '+(ic==='🟡'?'sin señal':ic==='🟢'?'por encima':'por debajo')]}))+'<p class="leyenda">Cada noche el bot arma un ticket por método y otro al azar, sin dinero, y los revisa solo. Hace falta z≥3 y 30 días para que algo cuente (son 12 comparaciones a la vez).</p>':'<p class="leyenda">Empiezan a juntar datos desde el sorteo de hoy; el primer veredicto llega con 30 días.</p>';
  var hs=d.historial||[];
  $('kp-his').innerHTML=hs.length?tabla(['Fecha','Sorteos','Resultado','Menor p'],hs.map(function(a){var t=(a.detalle&&a.detalle.tipo)==='profunda'?'profunda':'básica';return [esc(a.fecha)+'<br><small>'+t+'</small>',a.sorteos,a.veredicto==='ok'?'✅':'⚠️',a.menor_p!=null?pv(+a.menor_p):'—']}))+'<p class="leyenda">Si el sorteo es azar, el p debe subir y bajar entre 0 y 1 sin dirección. Un patrón sostenido sí valdría la pena mirarlo.</p>':'<p class="leyenda">Aún no hay corridas guardadas.</p>';
}
function cargar(){
  var c=new AbortController(),t=setTimeout(function(){c.abort()},90000);
  fetch(API+'/api/kino-panel',{signal:c.signal}).then(function(r){return r.json()}).then(function(d){clearTimeout(t);if(d.error)throw 0;pintar(d)})
   .catch(function(){$('kp-aud').innerHTML='<p class="leyenda">No pude cargar la auditoría ahora (el servidor puede estar despertando). <a href="#" id="kp-reint">Reintentar</a></p>';var a=$('kp-reint');if(a)a.onclick=function(e){e.preventDefault();$('kp-aud').innerHTML='Cargando…';cargar()}});
}
function reducir(file,cb){
  var img=new Image(),u=URL.createObjectURL(file);
  img.onload=function(){var m=1600,k=Math.min(1,m/Math.max(img.width,img.height)),cv=document.createElement('canvas');cv.width=Math.round(img.width*k);cv.height=Math.round(img.height*k);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);URL.revokeObjectURL(u);cb(cv.toDataURL('image/jpeg',0.88))};
  img.onerror=function(){cb(null)};img.src=u;
}
function mostrarLeido(j){
  var f2=function(n){return (n<10?'0':'')+n};
  var h='<p><strong>Leí tu ticket del Súper Kino</strong> (sorteo '+esc(j.fecha)+(j.hora?' '+esc(j.hora):'')+'). Revisa que los números estén bien:</p>';
  h+=j.lineas.map(function(l){return '<p><strong>Línea '+l.n+'</strong><br>'+l.nums.map(function(n){return '<span class="bola">'+f2(n)+'</span>'}).join(' ')+'</p>'}).join('');
  if(j.mal&&j.mal.length)h+='<p class="leyenda">⚠️ No pude leer bien la(s) línea(s) '+j.mal.join(', ')+': no se guardarán.</p>';
  h+='<p><button class="boton" id="kp-ok" type="button">✅ Está bien, revisar</button> &nbsp; <button class="boton" id="kp-no" type="button" style="background:transparent;border:1px solid var(--borde);color:var(--texto)">❌ Cancelar</button></p>';
  $('kp-res').innerHTML=h;
  $('kp-no').onclick=function(){$('kp-res').innerHTML='<p class="leyenda">Listo, no guardé nada. Toma otra foto cuando quieras.</p>'};
  $('kp-ok').onclick=function(){$('kp-res').innerHTML='Revisando…';pedir('/api/ticket-foto/confirmar',{id:j.id},function(e,r){$('kp-res').innerHTML=e?'<p class="leyenda">⚠️ '+esc(e)+'</p>':'<p>'+limpio(r.texto)+'</p>'})};
}
function init(){
  if(!$('kp-aud'))return;
  cargar();
  $('kp-clave').value=leerClave();
  $('kp-foto').onchange=function(){
    var f=this.files&&this.files[0];if(!f)return;
    if(!($('kp-clave').value||'').trim()){$('kp-res').innerHTML='<p class="leyenda">Escribe tu clave primero (solo la primera vez; queda guardada en este teléfono).</p>';return}
    $('kp-res').innerHTML='Leyendo tu ticket… (puede tardar unos segundos)';
    reducir(f,function(data){
      if(!data){$('kp-res').innerHTML='<p class="leyenda">No pude abrir esa foto. Prueba con otra.</p>';return}
      pedir('/api/ticket-foto',{imagen:data},function(e,j){if(e)$('kp-res').innerHTML='<p class="leyenda">⚠️ '+esc(e)+'</p>';else mostrarLeido(j)});
    });
    this.value='';
  };
  $('kp-mis-b').onclick=function(){
    if(!($('kp-clave').value||'').trim()){$('kp-mis').innerHTML='<p class="leyenda">Escribe tu clave primero.</p>';return}
    $('kp-mis').innerHTML='Cargando…';
    pedir('/api/kino-privado',{},function(e,j){
      if(e){$('kp-mis').innerHTML='<p class="leyenda">⚠️ '+esc(e)+'</p>';return}
      if(!j.tickets.length){$('kp-mis').innerHTML='<p class="leyenda">Todavía no hay tickets guardados.</p>';return}
      var f2=function(n){return (n<10?'0':'')+n};
      $('kp-mis').innerHTML=tabla(['Sorteo','Origen','Números','Aciertos','Pagó'],j.tickets.map(function(t){return [esc(t.fecha),t.origen==='kino-foto'?'📷 jugado':'🤖 '+esc(t.metodo||''),t.numeros.split(',').map(f2).join(' '),t.revisado?t.aciertos:'esperando',t.revisado?(t.pago?'RD$ '+Number(t.pago).toLocaleString('es-DO'):'—'):'']}))+'<p class="leyenda">Revisados: jugado RD$ '+j.jugado.toLocaleString('es-DO')+' · devuelto RD$ '+j.devuelto.toLocaleString('es-DO')+'. El azar devuelve ≈56%.</p>';
    });
  };
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();`;
function kinoPanel() {
  const estiloIn = 'padding:10px;border-radius:10px;border:1px solid var(--borde);background:var(--panel2);color:var(--texto)';
  return `<h2 id="auditoria">🔬 ¿El Kino se comporta como azar? Lo medimos</h2>
<p class="leyenda">Auditoría automática con todos los sorteos de 84 bolas. Junto a cada dato va lo que daría el azar puro, para que veas si algo es raro de verdad. <strong>No predice nada</strong>: sirve para no creerle a quien promete números seguros.</p>
<div id="kp-aud">Cargando la auditoría… (si el servidor estaba dormido puede tardar hasta un minuto)</div>
<h3>🧪 Métodos de elegir números, en prueba</h3><div id="kp-vir"></div>
<h3>📒 Historial de auditorías</h3><div id="kp-his"></div>
<div id="kp-privado" hidden>
<h2 id="verifica-ticket">📷 Verifica tu ticket con la cámara</h2>
<p>Solo para el dueño de la página: toma una foto de tu ticket físico del Súper Kino y se revisa solo, línea por línea, sin escribir números. Pide una clave la primera vez.</p>
<div class="gen-form"><label>Clave<input id="kp-clave" type="password" autocomplete="off" placeholder="Tu clave" style="${estiloIn}"></label>
<label class="boton" for="kp-foto" style="cursor:pointer;display:inline-block;padding:14px 22px;border-radius:12px;background:#4f8cff;color:#fff;font-weight:700;margin:8px 0">📷 Tomar o elegir foto</label><input id="kp-foto" type="file" accept="image/*" capture="environment" style="display:none"></div>
<div id="kp-res"></div>
<p class="leyenda">Cada línea cobra sola (0 o 5+ aciertos): los aciertos de una línea no se suman a otra. Tapa el código de barras si compartes la foto: el ticket es al portador.</p>
<h3>🎟️ Mis tickets</h3><p><button class="boton" id="kp-mis-b" type="button">Ver mis tickets</button></p><div id="kp-mis"></div>
</div>
<style>#kp-vir .tabla,#kp-his .tabla,#kp-aud .tabla{padding:4px 6px}#kp-vir th,#kp-vir td,#kp-his th,#kp-his td,#kp-aud th,#kp-aud td{font-size:13px;padding:7px 5px;line-height:1.3}</style><script>window.KPAPI=${JSON.stringify(API_BOT)};</script><script>${JS_KINO_PANEL}</script>`;
}

function paginaJuego(j, todos, dias) {
  const hoy = fechaRD(), ult = j.sorteos[j.sorteos.length - 1], hoyS = ult.fecha === hoy;
  const reg = reglaDe(j.nombre), recientes = j.sorteos.slice(-60).reverse();
  const fuera = reg ? j.sorteos.filter(x => x.numeros.some(n => n < reg.lo || n > reg.hi)).length : 0;
  const esK = !!(reg && /kino/i.test(j.nombre) && ult.o.numeros.length === 20);
  const anioHoy = hoy.slice(0, 4);
  const fechaKino = f => new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(f.slice(0, 4) !== anioHoy ? { year: 'numeric' } : {}) }).format(dUTC(f));
  const kBolas = (x, i) => { const ant = new Set(((i + 1 < recientes.length ? recientes[i + 1] : null) || { o: { numeros: [] } }).o.numeros.map(Number)); return `<span class="kbolas">${[...x.o.numeros].map(Number).sort((a, b) => a - b).map(n => bola(f2(n), ant.has(n) ? ' rep' : '')).join('')}</span>`; };
  const filaK = (x, i) => { const h = x.fecha === hoy; return `<tr${h ? ' class="fila-hoy"' : ''}><td><a href="${url('/resultados/' + x.fecha + '/')}">${esc(fechaKino(x.fecha))}</a>${h ? '<span class="insignia">HOY</span>' : ''}</td><td>${kBolas(x, i)}</td></tr>`; };
  const filas = esK ? '' : recientes.map(x => { const h = x.fecha === hoy; return `<tr${h ? ' class="fila-hoy"' : ''}><td><a href="${url('/resultados/' + x.fecha + '/')}">${esc(fechaCorta(x.fecha))}</a>${h ? '<span class="insignia">HOY</span>' : ''}</td><td>${h ? numerosJuegoHoy(x.o) : numerosJuego(x.o)}</td></tr>`; }).join('');
  const tablaSorteos = esK
    ? `<div class="tabla"><table><tr><th>Día</th><th>Números</th></tr>${recientes.slice(0, 10).map((x, i) => filaK(x, i)).join('')}</table></div><details class="mas-sorteos"><summary>Ver ${recientes.length - 10} sorteos más</summary><div class="tabla"><table><tr><th>Día</th><th>Números</th></tr>${recientes.slice(10).map((x, i) => filaK(x, i + 10)).join('')}</table></div></details><p class="leyenda"><span class="bola rep" style="min-width:1.6em;height:1.6em;font-size:.7rem">00</span> = el número también salió en el sorteo anterior. Es solo una marca para mirar: no dice nada del próximo sorteo.</p>`
    : `<div class="tabla"><table><tr><th>Día</th><th>Números</th></tr>${filas}</table></div>`;
  // Frecuencia honesta en los últimos 30 sorteos válidos
  const validos = j.sorteos.map(x => ({ ...x, numeros: principalesDe(reg, x.numeros) })).filter(x => enRegla(reg, x));
  const val = validos.slice(-30);
  let frec = '';
  if (reg && val.length >= 10) {
    const c = new Map(); val.forEach(x => new Set(x.numeros).forEach(n => c.set(n, (c.get(n) || 0) + 1)));
    const k = val[0].numeros.length, rango = reg.hi - reg.lo + 1, esp = val.length * k / rango;
    const top = [...c.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 8);
    frec = `<h2>Los que más han salido (últimos ${val.length} sorteos)</h2><p>${top.map(([n, v]) => `<span class="bola">${f2(n)}</span> <small>${v}×</small>`).join(' &nbsp; ')}</p><p class="leyenda">Por azar, cada número salía unas ${esp.toFixed(1)} veces en ese tramo. Que uno haya salido más no lo hace más probable en el próximo sorteo.</p>`;
  }
  const jugada = jugadaDeJuego(j, dias, true);
  const avisoDesde = reg && reg.desde ? `<p class="leyenda">Desde el ${esc(fechaLarga(reg.desde))} este juego se juega con ${reg.hi} bolas (antes eran menos). Las estadísticas y la jugada del día usan solo los sorteos desde esa fecha, para no mezclar dos bolilleros distintos.</p>` : '';
  const aviso = avisoDesde + (fuera ? `<p class="leyenda">Nota: ${fuera} sorteo${fuera > 1 ? 's' : ''} de este juego traen números fuera del rango oficial (${reg.lo}–${reg.hi}); se muestran tal como llegaron, pero no se usan en las estadísticas.</p>` : '');
  const cuerpo = `<h1>${esc(j.nombre)}: resultados y últimos sorteos</h1>
<p class="sub">${esc([j.empresa, j.hora].filter(Boolean).join(' · '))}${reg ? ' · ' + esc(reg.nota) : ''}</p>
<div class="tarjeta${hoyS ? ' hoy' : ''}"><h3>${hoyS ? 'Resultado de hoy <span class="insignia">HOY</span>' : 'Hoy: pendiente'}</h3>${hoyS ? '' : `<div class="hora">Último resultado: ${esc(fechaLarga(ult.fecha))}</div>`}<p>${esK ? kBolas(recientes[0], 0) : hoyS ? numerosJuegoHoy(ult.o) : numerosJuego(ult.o)}</p></div>
<h2>Últimos sorteos</h2>${tablaSorteos}
${jugada}${frec}${reg && /kino/i.test(j.nombre) ? kinoExtra(validos, reg) + kinoPanel() : ''}${aviso}
<p><a href="${url('/juegos/')}">← Todos los juegos</a> · <a class="boton" href="${url('/generador/')}#${slugJuego(j.nombre)}">🎟️ Generador de tickets</a></p>${ctaTelegram()}${avisoHonesto()}`;
  return pagina({ ruta: '/juegos/' + j.slug + '/', titulo: `${j.nombre} hoy: resultados y últimos sorteos | ${NOMBRE_SITIO}`, descripcion: `Resultado de ${j.nombre} de hoy y de los últimos sorteos, con los números que más han salido.`, cuerpo });
}

function paginaFecha(dia, anterior, siguiente) {
  const marc0 = marcadosRadar(dia.fecha);
  const filas = LOTERIAS.filter(l => dia.quinielas[l.clave]).map(l => { const marc = marcadosRadar(dia.fecha, l.clave); return `<tr><td><a href="${url(`/loterias/${l.slug}/`)}">${esc(l.nombre)}</a></td><td>${esc((new Date(dia.fecha + 'T12:00:00Z').getUTCDay() === 0 && HORA_DOMINGO[l.clave]) || l.hora)}</td><td><span class="bolas">${dia.quinielas[l.clave].map(n => bola(f2(n), claseMarca(dia.fecha, l.clave, n))).join('')}</span></td></tr>`; }).join('');
  const otros = dia.otros.length ? `<h2>Otros juegos</h2><div class="tabla"><table><tr><th>Juego</th><th>Números</th></tr>${dia.otros.map(o => `<tr><td>${esc(o.nombre)}${o.empresa ? ` <span class="leyenda">${esc(o.empresa)}</span>` : ''}</td><td>${numerosJuego(o)}</td></tr>`).join('')}</table></div>` : '';
  const nav = `<p class="chips">${anterior ? `<a href="${url(`/resultados/${anterior}/`)}">← ${esc(fechaCorta(anterior))}</a>` : ''}${siguiente ? `<a href="${url(`/resultados/${siguiente}/`)}">${esc(fechaCorta(siguiente))} →</a>` : ''}</p>`;
  const cuerpo = `<p class="migas"><a href="${url('/resultados/')}">Historial</a> › ${esc(fechaCorta(dia.fecha))}</p>
<h1>Resultados de la lotería del ${esc(fechaLarga(dia.fecha))}</h1>
<div class="tabla"><table><tr><th>Lotería</th><th>Hora</th><th>Números</th></tr>${filas}</table></div>${otros}${nav}${ctaTelegram()}`;
  return pagina({ ruta: `/resultados/${dia.fecha}/`, titulo: `Resultados lotería ${fechaLarga(dia.fecha)} | ${NOMBRE_SITIO}`, descripcion: `Todos los resultados de la lotería del ${fechaLarga(dia.fecha)}: Leidsa, Loteka, Nacional, Real, La Primera, LoteDom, Anguila y más.`, cuerpo });
}

function paginaHistorial(dias) {
  const porMes = {};
  for (const d of [...dias].reverse()) (porMes[d.fecha.slice(0, 7)] = porMes[d.fecha.slice(0, 7)] || []).push(d.fecha);
  const bloques = Object.entries(porMes).map(([mes, fs]) => {
    const nom = new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(dUTC(mes + '-15'));
    return `<h2>${esc(nom)}</h2><p class="chips">${fs.map(f => `<a href="${url(`/resultados/${f}/`)}">${Number(f.slice(8))}</a>`).join('')}</p>`;
  }).join('');
  const cuerpo = `<h1>Historial de resultados</h1><p class="sub">Todos los días que tenemos guardados, de más reciente a más viejo.</p>${bloques}`;
  return pagina({ ruta: '/resultados/', titulo: `Historial de resultados de la lotería dominicana | ${NOMBRE_SITIO}`, descripcion: 'Resultados de la lotería por fecha: busca lo que salió cualquier día en todas las loterías dominicanas.', cuerpo });
}

function paginaComoFunciona() {
  const cuerpo = `<h1>Cómo funciona ${NOMBRE_SITIO}</h1>
<p>${NOMBRE_SITIO} recoge cada día los resultados de las loterías dominicanas y de las quinielas de afuera que se juegan en las bancas, y los guarda en un historial. Con ese historial calculamos estadísticas sencillas y honestas.</p>
<h2>¿Qué significan los números?</h2>
<p><strong>Veces que salió:</strong> cuántas veces apareció un número (en cualquiera de los 3 premios) en los últimos ${VENTANA} sorteos de esa lotería.</p>
<p><strong>Esperado:</strong> en cada sorteo salen 3 números del 00 al 99, así que cada número sale por azar unas 3 veces cada 100 sorteos. Si un número salió cerca de lo esperado, no tiene nada de especial.</p>
<p><strong>Rango normal:</strong> el azar nunca reparte parejo. Marcamos los números que se alejan mucho de lo esperado, pero con 100 números lo normal es que unos 5 se alejen por pura casualidad.</p>
<p><strong>Atrasados:</strong> cuántos sorteos lleva un número sin salir. Un número atrasado <em>no</em> tiene más chance de salir: las tómbolas no tienen memoria.</p>
<h2>¿Ustedes predicen números?</h2>
<p>No. Nuestro laboratorio probó 12 métodos populares (jaladera, espejo, gemelos, calientes, atrasados y otros) contra datos reales sorteo por sorteo, y ninguno le ganó al azar. Por eso no prometemos nada. Aun así, en la página <a href="${url('/jugadas/')}">Jugadas</a> mostramos los "números del día" y las "jaladeras" porque mucha gente los consulta, siempre con un marcador contra el azar para que veas cuándo es suerte y cuándo no.</p>
<h2>Juego responsable</h2>
<p>La lotería es entretenimiento. Juega solo lo que puedas perder, ponte un límite y no intentes recuperar lo perdido apostando más. Solo para mayores de 18 años.</p>
${ctaTelegram()}`;
  return pagina({ ruta: '/como-funciona/', titulo: `Cómo funciona y juego responsable | ${NOMBRE_SITIO}`, descripcion: 'Cómo calculamos las estadísticas de la lotería, qué significan y por qué no vendemos predicciones.', cuerpo });
}

function paginaPrivacidad() {
  const cuerpo = `<h1>Política de privacidad</h1>
<p>${NOMBRE_SITIO} no pide registro ni guarda datos personales de quienes visitan este sitio.</p>
<p>Este sitio puede mostrar anuncios de Google AdSense. Google y sus socios usan cookies para mostrar anuncios según las visitas anteriores a este y otros sitios. Puedes desactivar los anuncios personalizados en la <a href="https://adssettings.google.com" rel="noopener">configuración de anuncios de Google</a>, y conocer más en <a href="https://policies.google.com/technologies/ads" rel="noopener">cómo usa Google la información</a>.</p>
<p>El sitio está alojado en un servicio externo que puede registrar datos técnicos de las visitas (como la dirección IP) por razones de seguridad.</p>
<p>Para cualquier consulta, usa la página de <a href="${url('/contacto/')}">Contacto</a>.</p>
<p>Para saber cuántas personas visitan el sitio y qué páginas leen, usamos GoatCounter, un contador de visitas sin cookies que no guarda datos personales ni te sigue entre sitios. Solo cuenta visitas y páginas vistas de forma agregada.</p>
<p class="leyenda">Última actualización: ${esc(fechaLarga(fechaRD()))}.</p>`;
  return pagina({ ruta: '/privacidad/', titulo: `Política de privacidad | ${NOMBRE_SITIO}`, descripcion: `Política de privacidad de ${NOMBRE_SITIO}.`, cuerpo });
}

// ── Guías y páginas informativas ───────────────────────────────────────────
const lotPorSlug = slug => LOTERIAS.find(l => l.slug === slug);
const enlaceLoteria = l => `<a href="${url(`/loterias/${l.slug}/`)}">${esc(l.nombre)}</a>`;
function tablaUltimos(series, clave, n = 7) {
  const filas = (series[clave] || []).slice(-n).reverse().map(x => `<tr><td><a href="${url(`/resultados/${x.fecha}/`)}">${esc(fechaCorta(x.fecha))}</a></td><td>${bolas(x.nums)}</td></tr>`).join('');
  return filas ? `<div class="tabla"><table><tr><th>Fecha</th><th>Números</th></tr>${filas}</table></div>` : '';
}
const juegoResp = () => `<h2>Juego responsable</h2>
<p>La lotería es entretenimiento, no una forma de ganar dinero. Juega solo lo que puedas perder, ponte un límite antes de empezar y no intentes recuperar lo perdido apostando más. Solo para mayores de 18 años.</p>`;
const pieGuia = () => `${avisoHonesto()}${juegoResp()}<p class="leyenda">Los resultados se publican tal como los dan las fuentes. Ante cualquier duda, el resultado oficial es el de cada lotería.</p>`;
const migasGuia = t => `<p class="migas"><a href="${url('/guias/')}">Guías</a> › ${esc(t)}</p>`;

function paginaGuias() {
  const items = [
    ['/guias/como-jugar-quiniela-pale-tripleta/', 'Cómo se juega la quiniela, el palé y la tripleta', 'Qué es cada jugada, cuántos números salen y qué tan probable es cada una.'],
    ['/guias/horarios-loterias-dominicanas/', 'Horarios de las loterías dominicanas', 'A qué hora sortea cada lotería y quiniela, de la mañana a la noche.'],
    ['/guias/loteria-nacional/', 'Lotería Nacional: sorteos, horarios y resultados', 'Gana Más y Lotería Nacional, cuándo juegan y dónde ver lo que salió anoche.'],
    ['/guias/anguila/', 'Anguila: sorteos y resultados', 'Los cuatro sorteos de Anguila al día y sus últimos números.'],
    ['/guias/leidsa/', 'Leidsa: horario y resultados de la Quiniela Palé', 'A qué hora sortea Leidsa, el cambio del domingo y lo que salió en los últimos sorteos.'],
    ['/guias/loteka/', 'Loteka: horario y resultados de la quiniela', 'A qué hora sortea Loteka y los últimos números que salieron.'],
    ['/laboratorio/', 'El laboratorio: ¿algo le gana al azar?', 'Cómo probamos ideas para predecir la lotería y qué resultados dieron.'],
    ['/guias/preguntas-frecuentes/', 'Preguntas frecuentes', 'Respuestas cortas a lo que más se pregunta sobre las loterías.'],
  ];
  const cuerpo = `<section class="hero"><h1>Guías de la lotería dominicana</h1>
<p class="sub">Explicaciones claras, sin promesas ni trucos: cómo funcionan las jugadas, los horarios y cada lotería.</p></section>
<p><a href="${url('/lectura/')}">📖 Lecturas cortas sobre el azar y el juego responsable →</a></p>
<div class="rejilla">${items.map(([r, t, d]) => `<a class="tarjeta" href="${url(r)}"><h3>${esc(t)}</h3><p class="hora">${esc(d)}</p></a>`).join('')}</div>
${pieGuia()}`;
  return pagina({ ruta: '/guias/', titulo: `Guías de la lotería dominicana | ${NOMBRE_SITIO}`, descripcion: 'Guías claras sobre la lotería dominicana: cómo se juega la quiniela, el palé y la tripleta, horarios de cada sorteo y preguntas frecuentes.', cuerpo });
}

function paginaGuiaJugar() {
  const cuerpo = `${migasGuia('Cómo se juega')}<h1>Cómo se juega la quiniela, el palé y la tripleta</h1>
<p class="sub">Las tres jugadas más comunes en las bancas dominicanas, explicadas sin enredos y con las probabilidades reales.</p>
<h2>La quiniela</h2>
<p>Eliges un número del <strong>00 al 99</strong>. En cada sorteo salen <strong>tres números</strong>: el primer, el segundo y el tercer premio. Si el tuyo es uno de ellos, ganas, y cada premio paga distinto según la lotería y la banca. Por eso conviene preguntar en tu banca cuánto paga cada posición y guardar siempre el recibo.</p>
<h2>El palé</h2>
<p>Apuestas a <strong>dos números</strong> a la vez. Para ganar, los dos tienen que salir entre los tres números del sorteo. Las reglas del orden y lo que paga cambian según la lotería, así que confirma las condiciones con tu banca antes de jugar.</p>
<h2>La tripleta</h2>
<p>Apuestas a <strong>tres números</strong> y tienen que salir los tres. Es la jugada más difícil de las tres, y por eso suele ser la que más paga.</p>
<h2>Súper palé</h2>
<p>El Súper Palé combina el <strong>primer premio de dos loterías distintas</strong> el mismo día: aciertas si tus dos números salen, uno en la 1ra de cada lotería, en cualquier orden. Cada lotería tiene sus propias reglas y pagos, así que confirma las condiciones con tu banca. Los juegos especiales (Kino, Loto, etc.) no cuentan.</p>
<h2>¿Qué tan probable es cada una?</h2>
<p>En cada sorteo salen tres números del 00 al 99. Haciendo la cuenta:</p>
<div class="tabla"><table><tr><th>Jugada</th><th>Probabilidad aproximada</th></tr>
<tr><td>Un número específico como primer premio</td><td>1 en 100 (1%)</td></tr>
<tr><td>Un número específico en cualquiera de los tres premios</td><td>1 en 34 (casi 3%)</td></tr>
<tr><td>Un palé específico</td><td>menos de 1 en 1,000</td></tr>
<tr><td>Una tripleta específica</td><td>menos de 1 en 100,000</td></tr></table></div>
<p>Mientras más números juntos pides que coincidan, más difícil es y más paga. Ninguna jugada tiene trucos: cada sorteo es independiente de los anteriores.</p>
<h2>Cómo usar nuestras estadísticas</h2>
<p>En ${NOMBRE_SITIO} puedes ver los <a href="${url('/loterias/')}">resultados de cada lotería</a>, cuántas veces ha salido cada <a href="${url('/numeros/')}">número</a> y el <a href="${url('/resultados/')}">historial por fecha</a>. Sirve para informarte y entretenerte, no para predecir: un número que lleva muchos sorteos sin salir no tiene más chance de salir.</p>
${pieGuia()}`;
  return pagina({ ruta: '/guias/como-jugar-quiniela-pale-tripleta/', titulo: `Cómo se juega la quiniela, el palé y la tripleta | ${NOMBRE_SITIO}`, descripcion: 'Qué es la quiniela, el palé y la tripleta en República Dominicana, cuántos números salen en cada sorteo y qué tan probable es cada jugada.', cuerpo });
}

function paginaGuiaHorarios() {
  const dom = l => HORA_DOMINGO[l.clave] || (IGUAL_DOMINGO.has(l.clave) ? 'igual' : 'por confirmar');
  const filas = LOTERIAS.map(l => `<tr><td>${esc(l.hora)}</td><td>${enlaceLoteria(l)}</td><td>${esc(dom(l))}</td></tr>`).join('');
  const cuerpo = `${migasGuia('Horarios')}<h1>Horarios de las loterías dominicanas</h1>
<p class="sub">A qué hora sortea cada lotería y quiniela, ordenadas de la mañana a la noche.</p>
<div class="tabla"><table><tr><th>Hora (lunes a sábado)</th><th>Lotería</th><th>Domingo</th></tr>${filas}</table></div>
<p class="leyenda">En la columna Domingo solo ponemos los horarios que hemos confirmado: Leidsa sortea a las 3:55 PM y la Lotería Nacional a las 6:00 PM. "Por confirmar" significa que todavía no tenemos el dato seguro del domingo. Los días feriados también pueden cambiar la hora, así que confírmalo con la lotería o con tu banca. Los resultados aparecen en la web unos minutos después de cada sorteo.</p>
<p>¿Buscas lo que salió? Mira los <a href="${url('/')}">resultados de hoy</a> o el <a href="${url('/resultados/')}">historial por fecha</a>.</p>
${pieGuia()}`;
  return pagina({ ruta: '/guias/horarios-loterias-dominicanas/', titulo: `Horarios de las loterías dominicanas: a qué hora sortea cada una | ${NOMBRE_SITIO}`, descripcion: 'Horario de los sorteos de Leidsa, Loteka, Lotería Nacional, Real, La Primera, LoteDom, Anguila, King Lottery, New York y Florida.', cuerpo });
}

function paginaGuiaNacional(series) {
  const nac = lotPorSlug('loteria-nacional'), gm = lotPorSlug('gana-mas');
  const sn = series[nac.clave] || [];
  const ult = sn[sn.length - 1];
  const desde = sn[0];
  const cuerpo = `${migasGuia('Lotería Nacional')}<h1>Lotería Nacional: sorteos, horarios y resultados</h1>
<p class="sub">Lo que necesitas saber para encontrar rápido el resultado de la Lotería Nacional y de Gana Más.</p>
<h2>Qué es</h2>
<p>La Lotería Nacional es una institución del Estado dominicano fundada en 1882. Hoy se conoce sobre todo por dos sorteos diarios: <strong>Gana Más</strong> y <strong>Lotería Nacional</strong>.</p>
<h2>A qué hora juega</h2>
<p>Gana Más sortea a las <strong>${esc(gm.hora)}</strong> y la Lotería Nacional a las <strong>${esc(nac.hora)}</strong> de la noche, de lunes a sábado. Los <strong>domingos</strong> Gana Más sigue a las 2:30 PM, pero la Lotería Nacional sortea más temprano, a las <strong>6:00 PM</strong>. En días feriados el horario puede cambiar, así que confírmalo con la lotería.</p>
<h2>Lo que salió en la Lotería Nacional</h2>
${ult ? `<p>El último sorteo registrado fue el ${esc(fechaLarga(ult.fecha))}: ${bolas(ult.nums)}</p>` : ''}
${tablaUltimos(series, nac.clave, 10)}
<p>Para ver cualquier otro día usa el <a href="${url('/resultados/')}">historial por fecha</a>. ${desde ? `Nuestro archivo de Lotería Nacional empieza el ${esc(fechaLarga(desde.fecha))} y crece todos los días.` : ''}</p>
<h2>Lo que salió en Gana Más</h2>
${tablaUltimos(series, gm.clave, 7)}
<p>Más datos en las páginas de ${enlaceLoteria(nac)} y ${enlaceLoteria(gm)}: mapa de números, más salidos, menos salidos y atrasados.</p>
${pieGuia()}`;
  return pagina({ ruta: '/guias/loteria-nacional/', titulo: `Lotería Nacional hoy: horario, sorteos y resultados de anoche | ${NOMBRE_SITIO}`, descripcion: 'Horario de Gana Más y Lotería Nacional, qué salió en el último sorteo y cómo ver los resultados de días anteriores.', cuerpo });
}

function paginaGuiaLeidsa(series) {
  const l = lotPorSlug('leidsa');
  const sn = series[l.clave] || [];
  const ult = sn[sn.length - 1];
  const desde = sn[0];
  const cuerpo = `${migasGuia('Leidsa')}<h1>Leidsa: horario y resultados de la Quiniela Palé</h1>
<p class="sub">Cómo encontrar rápido el resultado de la Quiniela Palé de Leidsa y a qué hora sale.</p>
<h2>Qué es</h2>
<p>Leidsa es una de las loterías privadas más conocidas de República Dominicana y tiene varios juegos. Aquí nos fijamos en su sorteo de <strong>Quiniela Palé</strong>, que saca tres números del 00 al 99, igual que las demás quinielas.</p>
<h2>A qué hora juega</h2>
<p>De lunes a sábado, la Quiniela Palé de Leidsa sortea a las <strong>${esc(l.hora)}</strong> de la noche. Los <strong>domingos</strong> sortea más temprano, a las <strong>${esc(HORA_DOMINGO.leidsa)}</strong>. En días feriados el horario puede cambiar, así que confírmalo con la lotería.</p>
<h2>Lo que salió en Leidsa</h2>
${ult ? `<p>El último sorteo registrado fue el ${esc(fechaLarga(ult.fecha))}: ${bolas(ult.nums)}</p>` : ''}
${tablaUltimos(series, l.clave, 10)}
<p>Para ver cualquier otro día usa el <a href="${url('/resultados/')}">historial por fecha</a>. ${desde ? `Nuestro archivo de Leidsa empieza el ${esc(fechaLarga(desde.fecha))} y crece todos los días.` : ''}</p>
<h2>Cómo se juega</h2>
<p>Las jugadas son las mismas de toda quiniela: quiniela, palé y tripleta. Si no las tienes claras, lee la <a href="${url('/guias/como-jugar-quiniela-pale-tripleta/')}">guía de cómo se juega</a>. Y recuerda que cada sorteo es independiente: lo que salió ayer no cambia lo que sale hoy.</p>
<p>Más datos en la página de ${enlaceLoteria(l)}: mapa de números, más salidos, menos salidos y atrasados.</p>
${pieGuia()}`;
  return pagina({ ruta: '/guias/leidsa/', titulo: `Leidsa hoy: horario de la Quiniela Palé y resultados | ${NOMBRE_SITIO}`, descripcion: 'Horario de la Quiniela Palé de Leidsa (incluido el cambio del domingo), últimos resultados y cómo ver días anteriores.', cuerpo });
}
function paginaGuiaLoteka(series) {
  const l = lotPorSlug('loteka');
  const sn = series[l.clave] || [];
  const ult = sn[sn.length - 1];
  const desde = sn[0];
  const cuerpo = `${migasGuia('Loteka')}<h1>Loteka: horario y resultados de la quiniela</h1>
<p class="sub">A qué hora sortea Loteka y dónde ver lo que salió en los últimos sorteos.</p>
<h2>Qué es</h2>
<p>Loteka es una de las loterías privadas de República Dominicana. Su quiniela saca tres números del 00 al 99, y se juega con las mismas jugadas de siempre: quiniela, palé y tripleta.</p>
<h2>A qué hora juega</h2>
<p>La quiniela de Loteka sortea a las <strong>${esc(l.hora)}</strong> de la noche. Según las fuentes que revisamos, sortea a la misma hora el domingo. En días feriados el horario puede cambiar, así que confírmalo con la lotería.</p>
<h2>Lo que salió en Loteka</h2>
${ult ? `<p>El último sorteo registrado fue el ${esc(fechaLarga(ult.fecha))}: ${bolas(ult.nums)}</p>` : ''}
${tablaUltimos(series, l.clave, 10)}
<p>Para ver cualquier otro día usa el <a href="${url('/resultados/')}">historial por fecha</a>. ${desde ? `Nuestro archivo de Loteka empieza el ${esc(fechaLarga(desde.fecha))} y crece todos los días.` : ''}</p>
<h2>Cómo se juega</h2>
<p>Consulta la <a href="${url('/guias/como-jugar-quiniela-pale-tripleta/')}">guía de cómo se juega</a> para entender cada jugada y qué tan probable es. Cada sorteo es independiente: un número no está "atrasado" ni "caliente" por lo que pasó antes.</p>
<p>Más datos en la página de ${enlaceLoteria(l)}: mapa de números, más salidos, menos salidos y atrasados.</p>
${pieGuia()}`;
  return pagina({ ruta: '/guias/loteka/', titulo: `Loteka hoy: horario de la quiniela y resultados | ${NOMBRE_SITIO}`, descripcion: 'Horario de la quiniela de Loteka, últimos resultados y cómo ver días anteriores.', cuerpo });
}
// 🧪 Laboratorio público: ideas nuevas probadas con las mismas reglas estrictas del Explorador del bot
// (buscar en el 60% viejo del historial, confirmar en el 40% nuevo, exigir más según cuántas ideas se probaron)
// y un control con datos inventados al azar para ver cuántas "candidatas" aparecen solas por pura casualidad.
function normInvSitio(p) { // inversa de la normal (Acklam)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572], c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = p < 0.5 ? Math.sqrt(-2 * Math.log(p)) : Math.sqrt(-2 * Math.log(1 - p));
  const x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  return p < 0.5 ? x : -x;
}
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
function evaluarIdeasLab(D) {
  const ideas = [];
  for (const l of LOTERIAS) {
    for (let dow = 0; dow < 7; dow++) for (let d = 0; d < 10; d++) {
      ideas.push({ fam: 'dia', clave: l.clave, nombre: l.nombre, texto: `${l.nombre} · ${DIAS_SEMANA[dow]} · terminación en ${d}`, dow, S: new Set(Array.from({ length: 10 }, (_, k) => k * 10 + d)) });
      ideas.push({ fam: 'dia', clave: l.clave, nombre: l.nombre, texto: `${l.nombre} · ${DIAS_SEMANA[dow]} · decena de los ${d}0`, dow, S: new Set(Array.from({ length: 10 }, (_, k) => d * 10 + k)) });
    }
    ideas.push({ fam: 'repite', clave: l.clave, nombre: l.nombre, texto: `${l.nombre} · los números de ayer vuelven hoy` });
  }
  const corte = Math.floor(D.length * 0.6);
  const stats = (id, a0, a1) => {
    let h = 0, ex = 0, v = 0;
    for (let i = a0; i < a1; i++) {
      const b = D[i].q[id.clave]; if (!b) continue;
      let S;
      if (id.fam === 'dia') { if (D[i].dow !== id.dow) continue; S = id.S; }
      else { if (i === 0 || D[i].t - D[i - 1].t !== 86400000) continue; const a = D[i - 1].q[id.clave]; if (!a) continue; S = new Set(a); }
      const B = new Set(b), p = B.size / 100;
      for (const x of S) if (B.has(x)) h++;
      ex += S.size * p; v += S.size * p * (1 - p);
    }
    return v > 0 ? { h, ex, z: (h - ex) / Math.sqrt(v) } : null;
  };
  const porFam = { dia: { ideas: 0, cand: 0, conf: 0 }, repite: { ideas: 0, cand: 0, conf: 0 } };
  const cands = [];
  for (const id of ideas) { const r = stats(id, 0, corte); if (!r) continue; porFam[id.fam].ideas++; if (r.z >= 3) { cands.push({ id, busqueda: r }); porFam[id.fam].cand++; } }
  const umbral = cands.length ? -normInvSitio(0.05 / cands.length) : 2;
  for (const c of cands) { c.confirmacion = stats(c.id, corte, D.length); c.ok = !!c.confirmacion && c.confirmacion.z >= umbral; if (c.ok) porFam[c.id.fam].conf++; }
  const total = porFam.dia.ideas + porFam.repite.ideas;
  return { total, candidatas: cands.length, confirmadas: cands.filter(c => c.ok), umbral, porFam, corte, n: D.length,
    mejores: cands.filter(c => !c.ok).sort((x, y) => y.busqueda.z - x.busqueda.z).slice(0, 5) };
}
// ── Juegos especiales (Kino, Loto, Loto 5, Pega 3, cuartetas…) en el laboratorio ──
function pNormal2(z) { // p de dos colas de una normal estándar
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.5 * x);
  const r = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return Math.min(1, r);
}
function muestraEsp(rnd, N, k, repl) { // un sorteo al azar: k bolas de N, con o sin repetición
  if (repl) return Array.from({ length: k }, () => Math.floor(rnd() * N));
  const bolsa = Array.from({ length: N }, (_, i) => i), r = [];
  for (let i = 0; i < k; i++) { const j = i + Math.floor(rnd() * (N - i)); [bolsa[i], bolsa[j]] = [bolsa[j], bolsa[i]]; r.push(bolsa[i]); }
  return r;
}
// sorteos: lista de arreglos de números (0..N-1 ya recentrados), en orden cronológico.
function analizarEspecial(sorteos, N, k, repl, rnd) {
  const n = sorteos.length, W = 30;
  const conjuntos = sorteos.map(s => new Set(s));
  // 1) ¿Salen parejos? Pearson contra el azar, p por simulación.
  const pearson = lista => { const c = new Array(N).fill(0); for (const s of lista) for (const x of s) c[x]++; const E = lista.length * k / N; let X = 0; for (const v of c) X += (v - E) * (v - E) / E; return X; };
  const Xobs = pearson(sorteos), B = 500; let mayores = 0;
  for (let b = 0; b < B; b++) { const sim = []; for (let i = 0; i < n; i++) sim.push(muestraEsp(rnd, N, k, repl)); if (pearson(sim) >= Xobs) mayores++; }
  const pU = (1 + mayores) / (B + 1);
  // medias y varianzas del azar para "cuántas bolas de un conjunto de k salen en un sorteo"
  let mu, vr;
  if (repl) { const q = 1 - Math.pow(1 - 1 / N, k); mu = k * q; vr = k * q * (1 - q); }
  else { mu = k * k / N; vr = N > 1 ? k * (k / N) * (1 - k / N) * ((N - k) / (N - 1)) : 0; }
  const zDe = (suma, T, m, v) => (T > 0 && v > 0) ? (suma - T * m) / Math.sqrt(T * v) : 0;
  // 2) ¿Se repiten las bolas del sorteo anterior?
  let ov = 0;
  for (let i = 1; i < n; i++) for (const x of conjuntos[i]) if (conjuntos[i - 1].has(x)) ov++;
  let muR, vrR;
  if (repl) { const q = 1 - Math.pow(1 - 1 / N, k); muR = N * q * q; vrR = N * q * q * (1 - q * q); } else { muR = mu; vrR = vr; }
  const zR = zDe(ov, n - 1, muR, vrR);
  // 3) "Calientes": las k bolas más frecuentes de los últimos 30 sorteos. 4) "Atrasados": las k que más llevan sin salir.
  let hC = 0, hA = 0, T = 0;
  const ultima = new Array(N).fill(-1);
  for (let i = 0; i < n; i++) {
    if (i >= W) {
      const c = new Array(N).fill(0);
      for (let j = i - W; j < i; j++) for (const x of conjuntos[j]) c[x]++;
      const idx = Array.from({ length: N }, (_, x) => x);
      const calientes = idx.slice().sort((a, b) => c[b] - c[a] || a - b).slice(0, k);
      const atrasados = idx.slice().sort((a, b) => ultima[a] - ultima[b] || a - b).slice(0, k);
      for (const x of calientes) if (conjuntos[i].has(x)) hC++;
      for (const x of atrasados) if (conjuntos[i].has(x)) hA++;
      T++;
    }
    for (const x of conjuntos[i]) ultima[x] = i;
  }
  const expectedPerDraw = repl ? k * (1 - Math.pow(1 - 1 / N, k)) : k * k / N;
  return { n, k, N, repl, pU, pR: pNormal2(zR), pC: pNormal2(zDe(hC, T, mu, vr)), pA: pNormal2(zDe(hA, T, mu, vr)), T, hC, hA, esperado: T * expectedPerDraw, sobreR: ov, esperadoR: (n - 1) * muR };
}
// ── Ventanas de "calientes": ¿hay una ventana que funcione? Se elige con el pasado y se evalúa con sorteos NO vistos ──
const VENTANAS = [5, 7, 10, 15, 20, 30, 60];
function analizarVentanas(sorteos, N, k, repl) {
  const W0 = 60, CALENTAR = 30;
  if (sorteos.length > 1500) sorteos = sorteos.slice(-1500);
  const n = sorteos.length;
  if (n < W0 + CALENTAR + 20) return null;
  const conj = sorteos.map(x => new Set(x));
  let mu, vr;
  if (repl) { const q = 1 - Math.pow(1 - 1 / N, k); mu = k * q; vr = k * q * (1 - q); }
  else { mu = k * k / N; vr = N > 1 ? k * (k / N) * (1 - k / N) * ((N - k) / (N - 1)) : 0; }
  const idx = Array.from({ length: N }, (_, x) => x);
  const h = VENTANAS.map(() => new Array(n).fill(0));
  for (let i = W0; i < n; i++) VENTANAS.forEach((W, wi) => {
    const c = new Array(N).fill(0);
    for (let j = i - W; j < i; j++) for (const x of conj[j]) c[x]++;
    const top = idx.slice().sort((a, b) => c[b] - c[a] || a - b).slice(0, k);
    let g = 0; for (const x of top) if (conj[i].has(x)) g++;
    h[wi][i] = g;
  });
  const zDe = (suma, T) => (T > 0 && vr > 0) ? (suma - T * mu) / Math.sqrt(T * vr) : 0;
  const T = n - W0;
  const ventanas = VENTANAS.map((W, wi) => { let suma = 0; for (let i = W0; i < n; i++) suma += h[wi][i]; const z = zDe(suma, T); return { W, hits: suma, z, p: pNormal2(z) }; });
  // Camino en vivo: cada día se escoge la ventana que mejor le fue ANTES de ese día y se mide qué tal le va ESE día.
  const acum = VENTANAS.map(() => 0), elegidas = {}; let hits = 0, Twf = 0;
  for (let i = W0; i < n; i++) {
    if (i >= W0 + CALENTAR) {
      let mejor = VENTANAS.length - 1;
      for (let wi = VENTANAS.length - 1; wi >= 0; wi--) if (acum[wi] > acum[mejor]) mejor = wi;
      hits += h[mejor][i]; Twf++; elegidas[VENTANAS[mejor]] = (elegidas[VENTANAS[mejor]] || 0) + 1;
    }
    VENTANAS.forEach((W, wi) => { acum[wi] += h[wi][i]; });
  }
  const zw = zDe(hits, Twf);
  let Wmas = 30, mx = -1; for (const [W, v] of Object.entries(elegidas)) if (v > mx || (v === mx && +W > Wmas)) { mx = v; Wmas = +W; }
  return { n, T, ventanas, wf: { T: Twf, hits, esperado: Twf * mu, z: zw, p: pNormal2(zw) }, Wmas, mejorW: ventanas.slice().sort((a, b) => b.z - a.z)[0].W };
}
// Reglas oficiales de cada juego (según las páginas de Leidsa, Loteka y La Primera): cuántos números se juegan y de qué rango.
const REGLAS_ESPECIALES = [
  { re: /kino/i, pick: 10, lo: 1, hi: 84, desde: '2026-09-20', nota: 'Eliges 10 números del 1 al 84. En cada sorteo salen 20.' }, // desde el 20 de sept. de 2026 el Kino se juega con 84 bolas (antes 80)
  { re: /loto ?5/i, pick: 5, lo: 1, hi: 38, extra: { lo: 1, hi: 10, nombre: 'Loto 5+' }, nota: 'Eliges 5 números del 01 al 38. Opcional: el bolo adicional del Loto 5+ (01 al 10), que se paga aparte.' },
  { re: /loto ?pool.*real/i, pick: 4, lo: 0, hi: 99, nota: 'Eliges 4 números del 00 al 99.' },
  { re: /loto ?pool/i, pick: 5, lo: 1, hi: 31, nota: 'Eliges 5 números del 01 al 31.' },
  { re: /pega ?3/i, pick: 3, lo: 0, hi: 50, nota: 'Eliges 3 números del 00 al 50 (tres tómbolas con bolos del 0 al 50).' },
  { re: /mega ?chance/i, pick: 5, lo: 0, hi: 99, nota: 'Eliges 5 números del 00 al 99.' },
  { re: /quemaito/i, pick: 1, lo: 0, hi: 99, nota: 'Eliges 1 número del 00 al 99.' },
  { re: /cuarteta/i, pick: 4, lo: 0, hi: 99, nota: 'Eliges 4 números del 00 al 99.' }
];
const reglaDe = nombre => REGLAS_ESPECIALES.find(r => r.re.test(nombre)) || null;
const enRegla = (reg, x) => !reg || ((!reg.desde || x.fecha >= reg.desde) && x.numeros.every(n => n >= reg.lo && n <= reg.hi)); // sorteo válido: del bolillero vigente y dentro del rango oficial
let _memoEsp = null;
function evaluarEspeciales(dias) {
  if (_memoEsp && _memoEsp.dias === dias) return _memoEsp.val;
  const val = evaluarEspeciales0(dias);
  _memoEsp = { dias, val };
  return val;
}
function evaluarEspeciales0(dias) {
  const juegos = new Map();
  for (const d of dias) for (const o of d.otros) {
    if (/loto.*m[aá]s|s[uú]per ?m[aá]s/i.test(o.nombre + ' ' + o.clave)) continue; // bolas de rangos distintos: no se puede probar como un solo bolillero
    if (!juegos.has(o.clave)) juegos.set(o.clave, { clave: o.clave, nombre: o.nombre, tipo: o.tipo, empresa: o.empresa, lista: [], fechas: [] });
    juegos.get(o.clave).lista.push(o.numeros); juegos.get(o.clave).fechas.push(d.fecha);
  }
  const salida = [], pocos = [];
  let idx = 0;
  for (const j of [...juegos.values()].sort((a, b) => b.lista.length - a.lista.length)) {
    idx++;
    const largos = {}; for (const s of j.lista) largos[s.length] = (largos[s.length] || 0) + 1;
    let k = +Object.entries(largos).sort((a, b) => b[1] - a[1])[0][0];
    let lista = j.lista.filter(s => s.length === k);
    let fl = j.fechas.filter((_, i) => j.lista[i].length === k);
    { const r0 = reglaDe(j.nombre); if (r0 && r0.desde) { const keep = fl.map(f => f >= r0.desde); lista = lista.filter((_, i) => keep[i]); fl = fl.filter((_, i) => keep[i]); } } // solo el bolillero vigente
    if (lista.length < 60) { pocos.push({ nombre: j.nombre, n: lista.length }); continue; }
    const dup = s => new Set(s).size < s.length;
    let bonus = false;
    // Si solo se repite cuando se cuenta la última bola, esa última es una bola extra de otro bolillero: se prueba sin ella.
    if (!/^pega/.test(j.tipo) && k > 2 && lista.some(dup) && lista.every(s => !dup(s.slice(0, -1)))) { lista = lista.map(s => s.slice(0, -1)); k -= 1; bonus = true; }
    const repl = /^pega/.test(j.tipo) || lista.some(dup);
    // Si conocemos la regla oficial del juego, el rango es el oficial y los sorteos con números fuera de ese rango (error de la fuente) se descartan.
    const regla = reglaDe(j.nombre);
    let fuera = 0, fueraFechas = [];
    let lo = Math.min(...lista.map(s => Math.min(...s))), hi = Math.max(...lista.map(s => Math.max(...s)));
    if (regla) {
      const bien = lista.map(s => s.every(x => x >= regla.lo && x <= regla.hi));
      fueraFechas = fl.filter((_, i) => !bien[i]);
      fuera = fueraFechas.length; lista = lista.filter((_, i) => bien[i]); fl = fl.filter((_, i) => bien[i]); lo = regla.lo; hi = regla.hi;
      if (lista.length < 60) { pocos.push({ nombre: j.nombre, n: lista.length }); continue; }
    } else {
      // Sin regla conocida el rango sale de lo que realmente ha salido: solo se completa a 0-9 o 00-99 cuando es claro.
      if (/^pega/.test(j.tipo) && hi <= 9) { lo = 0; hi = 9; } else if (lo <= 9 && hi >= 90 && hi <= 99) { lo = 0; hi = 99; }
    }
    const N = hi - lo + 1;
    if (N < 5 || k >= N) { pocos.push({ nombre: j.nombre, n: lista.length }); continue; }
    const norm = lista.map(s => s.map(x => x - lo));
    const real = analizarEspecial(norm, N, k, repl, mulberry32(20261124 + idx));
    const rc = mulberry32(777000 + idx);
    const controlNorm = norm.map(() => muestraEsp(rc, N, k, repl));
    const control = analizarEspecial(controlNorm, N, k, repl, mulberry32(555000 + idx));
    const vent = analizarVentanas(norm, N, k, repl), ventC = analizarVentanas(controlNorm, N, k, repl);
    salida.push({ nombre: j.nombre, empresa: j.empresa, lo, hi, bonus, real, control, vent, ventC, norm, N, k, repl, regla, fuera, fueraFechas, porDia: fl.length / Math.max(1, Math.round((dUTC(fl[fl.length - 1]) - dUTC(fl[0])) / 86400000) + 1) });
  }
  // Veredicto de la prueba con sorteos no vistos (una por juego) y datos para el generador
  const G = salida.length;
  for (const s of salida) {
    const pasa = v => !!v && v.wf.z > 0 && v.wf.p < 0.05 / G;
    s.pasa = pasa(s.vent); s.pasaC = pasa(s.ventC);
    s.W = s.pasa ? s.vent.Wmas : 30;
    const cuenta = new Array(s.N).fill(0);
    for (const x of s.norm.slice(-s.W)) for (const b of new Set(x)) cuenta[b]++;
    const orden = Array.from({ length: s.N }, (_, x) => x);
    s.cal = orden.slice().sort((a, b) => cuenta[b] - cuenta[a] || a - b).map(x => x + s.lo);
    const ult = new Array(s.N).fill(-1); s.norm.forEach((x, i) => { for (const b of x) ult[b] = i; });
    s.atr = orden.slice().sort((a, b) => ult[a] - ult[b] || a - b).map(x => x + s.lo);
  }
  return { salida, pocos };
}
function seccionVentanas(ev) {
  const G = ev.salida.length, conV = ev.salida.filter(s => s.vent);
  if (!conV.length) return `<h3>¿Y si buscamos la ventana de "calientes" que mejor funcione?</h3><p>Para probar varias ventanas con sorteos que todavía no se han visto hacen falta al menos 110 sorteos de un juego. Todavía ningún juego llega a esa cantidad; cuando llegue, aparecerá aquí.</p>`;
  const alfaV = 0.05 / (conV.length * VENTANAS.length), fp = p => p < 0.001 ? '&lt;0.001' : p.toFixed(3);
  const celda = v => `<td>${fp(v.p)}${v.z > 0 ? ' ↑' : ' ↓'}${v.p < alfaV && v.z > 0 ? ' 🚨' : (v.p < 0.05 && v.z > 0 ? ' 👀' : '')}</td>`;
  const filas = ev.salida.map(s => {
    if (!s.vent) return `<tr><td>${esc(s.nombre)}</td><td colspan="${VENTANAS.length + 2}">Pocos sorteos para esta prueba (${s.real.n}; hacen falta 110)</td></tr>`;
    const w = s.vent.wf;
    const dps = s.porDia > 0 ? 1 / s.porDia : 1;
    return `<tr><td>${esc(s.nombre)}<br><small class="leyenda">1 sorteo ≈ ${dps < 1.15 ? '1 día' : dps.toFixed(1).replace(/\.0$/, '') + ' días'}</small></td>${s.vent.ventanas.map(celda).join('')}<td>${w.hits} aciertos vs ${w.esperado.toFixed(0)} esperados · p=${fp(w.p)}</td><td>${s.pasa ? '<strong>Señal: seguir confirmando</strong>' : 'Sin ventaja comprobada'}</td></tr>`;
  }).join('');
  const bajoR = conV.reduce((t, s) => t + s.vent.ventanas.filter(v => v.p < 0.05 && v.z > 0).length, 0);
  const bajoC = conV.reduce((t, s) => t + (s.ventC ? s.ventC.ventanas.filter(v => v.p < 0.05 && v.z > 0).length : 0), 0);
  const pasanR = conV.filter(s => s.pasa).length, pasanC = conV.filter(s => s.pasaC).length;
  return `<h3>¿Y si buscamos la ventana de "calientes" que mejor funcione?</h3>
<p>Los "calientes" de arriba usan los últimos 30 sorteos. Probamos también ventanas de ${VENTANAS.join(', ')} sorteos. Ojo con la trampa: si escogemos la ventana que mejor le atinó al pasado, siempre habrá una que se ve bien por pura suerte. Por eso hacemos dos cosas:</p>
<ul>
<li>Cada ventana se mide con una vara más estricta, porque son más pruebas: solo cuenta (🚨) lo que baja de ${alfaV.toFixed(4)}. La flecha ↑ dice que acertó más que el azar y ↓ que acertó menos.</li>
<li><strong>Prueba con sorteos no vistos:</strong> el laboratorio juega "en vivo". Cada día escoge la ventana que mejor le había ido hasta el día anterior y mide cómo le va ese día. Los primeros 90 sorteos solo sirven para calentar. Si una ventana solo funciona mirando atrás, aquí se cae.</li>
</ul>
<div class="tabla"><table><tr><th>Juego</th>${VENTANAS.map(W => `<th>${W}</th>`).join('')}<th>Prueba con sorteos no vistos</th><th>Lectura</th></tr>${filas}</table></div>
<p><strong>Contra el control:</strong> con datos reales, ${bajoR} ventanas dieron p menor a 0.05 a favor de los calientes y ${pasanR} de ${conV.length} juegos pasaron la prueba con sorteos no vistos. Con sorteos inventados al azar dieron ${bajoC} y ${pasanC}. Si los números reales se parecen a los del control, es azar.</p>
<p><a class="boton" href="${url('/generador/')}">🎟️ Generador de tickets de juegos especiales</a></p>`;
}
function seccionEspeciales(dias) {
  const ev = evaluarEspeciales(dias);
  if (!ev.salida.length) return `<h2>Los juegos especiales: Kino, Loto, Loto 5 y compañía</h2><p>Todavía no hay suficientes sorteos guardados de estos juegos para probarlos (se necesitan al menos 60 de cada uno). Cuando los haya, aparecerán aquí con las mismas reglas.</p>`;
  const G = ev.salida.length, alfa = 0.05 / (G * 4);
  const fp = p => p < 0.001 ? '&lt;0.001' : p.toFixed(3);
  const marca = p => p < alfa ? ' 🚨' : (p < 0.05 ? ' 👀' : '');
  const filas = ev.salida.map(s => {
    const r = s.real, ps = [r.pU, r.pR, r.pC, r.pA];
    const lectura = ps.some(p => p < alfa) ? '<strong>Revisar y confirmar con datos nuevos</strong>' : (ps.some(p => p < 0.05) ? 'Algo "cerca", normal por casualidad' : 'Como el azar');
    return `<tr><td>${esc(s.nombre)}</td><td>${r.n}</td><td>${r.k} de ${r.N}${s.bonus ? ' + bola extra' : ''}${r.repl ? ' (pueden repetirse)' : ''}</td><td>${fp(r.pU)}${marca(r.pU)}</td><td>${fp(r.pR)}${marca(r.pR)}</td><td>${fp(r.pC)}${marca(r.pC)}</td><td>${fp(r.pA)}${marca(r.pA)}</td><td>${lectura}</td></tr>`;
  }).join('');
  const pruebas = ev.salida.reduce((t, s) => t + 4, 0);
  const bajoReal = ev.salida.reduce((t, s) => t + [s.real.pU, s.real.pR, s.real.pC, s.real.pA].filter(p => p < 0.05).length, 0);
  const bajoCtrl = ev.salida.reduce((t, s) => t + [s.control.pU, s.control.pR, s.control.pC, s.control.pA].filter(p => p < 0.05).length, 0);
  const fuertes = ev.salida.reduce((t, s) => t + [s.real.pU, s.real.pR, s.real.pC, s.real.pA].filter(p => p < alfa).length, 0);
  const descartados = ev.salida.filter(x => x.fuera > 0);
  const avisoFuera = descartados.length ? `<p class="leyenda">Se descartaron sorteos con números fuera del rango oficial del juego (casi seguro un error de la fuente): ${descartados.map(x => `${esc(x.nombre)} (${x.fuera})`).join(', ')}. La prueba usa el rango oficial de cada juego.</p>${descartados.map(x => `<details><summary>Ver las fechas descartadas de ${esc(x.nombre)}</summary><p class="leyenda">${x.fueraFechas.slice(-80).join(', ')}</p></details>`).join('')}` : '';
  const pocos = ev.pocos.length ? `<p class="leyenda">Todavía con pocos sorteos guardados (menos de 60) y por eso sin probar: ${ev.pocos.map(p => `${esc(p.nombre)} (${p.n})`).join(', ')}.</p>` : '';
  return `<h2>Los juegos especiales: Kino, Loto, Loto 5 y compañía</h2>
<p>Además de las quinielas, el Radar guarda juegos de bolillas como Super Kino TV, Loto, Loto 5, Pega 3 Más, las cuartetas y los Loto Pool. A cada uno le hacemos cuatro pruebas contra el azar puro:</p>
<ul>
<li><strong>Reparto:</strong> ¿alguna bola sale bastante más o menos que las demás?</li>
<li><strong>Repite:</strong> ¿las bolas del sorteo anterior vuelven al siguiente más de lo normal?</li>
<li><strong>Calientes:</strong> si cada vez apostáramos a las bolas más frecuentes de los últimos 30 sorteos, ¿acertaríamos más que al azar?</li>
<li><strong>Atrasados:</strong> si apostáramos a las que más llevan sin salir, ¿acertaríamos más que al azar?</li>
</ul>
<p>Cada celda es un <strong>p</strong>: mide qué tan raro sería ver ese resultado si el juego fuera puro azar. Un p chiquito (👀 menos de 0.05) llama la atención, pero con tantas pruebas siempre aparecen algunos por casualidad. Solo cuenta como señal fuerte (🚨) lo que baja de ${alfa.toFixed(4)}, que es 0.05 repartido entre las ${pruebas} pruebas.</p>
<div class="tabla"><table><tr><th>Juego</th><th>Sorteos</th><th>Cómo se saca</th><th>Reparto</th><th>Repite</th><th>Calientes</th><th>Atrasados</th><th>Lectura</th></tr>${filas}</table></div>
<p><strong>Cómo se ve contra un control:</strong> de las ${pruebas} pruebas con datos reales, ${bajoReal} dieron p menor a 0.05 y ${fuertes} pasaron la vara estricta. Con sorteos inventados al azar, con el mismo número de sorteos y bolas, dieron p menor a 0.05 ${bajoCtrl} de ${pruebas}. Por pura casualidad se esperan unas ${(pruebas * 0.05).toFixed(1)}.</p>
<p class="leyenda">Cómo se hizo: se supone que todas las bolas de un sorteo salen del mismo bolillero, del menor al mayor número que ha salido. Si un juego mezcla bolillas distintas (por ejemplo una extra), la prueba puede salir rara por eso y no por un sesgo. Loto Más y Súper Más no se prueban por ese motivo. El p de "Reparto" se calcula simulando el juego al azar 500 veces.</p>
${avisoFuera}
${seccionVentanas(ev)}
${pocos}`;
}

// 🔁 Repeticiones entre loterías: ¿los mismos números salen en varias loterías el mismo día más de lo que daría el azar?
function paginaRepeticiones(dias) {
  const q = 1 - Math.pow(0.99, 3); // probabilidad de que un número dado aparezca en una quiniela (3 números de 100)
  const lots = [...LOTERIAS].sort((a, b) => minLoteria(a.hora) - minLoteria(b.hora));
  const compl = dias.filter(d => Object.keys(d.quinielas).length >= 8);
  const hoy = fechaRD();
  const pasado = compl.filter(d => d.fecha < hoy);
  const conj = d => { const o = {}; for (const l of lots) { const a = d.quinielas[l.clave]; if (Array.isArray(a) && a.length === 3) o[l.clave] = new Set(a); } return o; };
  const base = pasado.map(d => ({ fecha: d.fecha, s: conj(d) }));
  const pSup = (c, lam) => c <= 0 ? 1 : Math.min(1, Math.max(0, 1 - gammaQ(c, lam)));
  // semilla fija para que el resultado sea reproducible
  let semilla = 20261126; const rnd = () => { semilla = (semilla * 1664525 + 1013904223) >>> 0; return semilla / 4294967296; };
  const sim = d0 => { const o = {}; for (const k of Object.keys(d0)) o[k] = new Set([Math.floor(rnd() * 100), Math.floor(rnd() * 100), Math.floor(rnd() * 100)]); return o; };
  const repetidosDia = s => { const c = new Array(100).fill(0); for (const k in s) for (const n of s[k]) c[n]++; return c.filter(x => x >= 2).length; };
  const enMasDe = s => { const c = new Array(100).fill(0); for (const k in s) for (const n of s[k]) c[n]++; return c; };
  // 1) Resumen diario contra Monte Carlo
  const obs = base.map(b => repetidosDia(b.s)), obsTot = obs.reduce((a, b) => a + b, 0);
  const N = 600, tots = [];
  for (let i = 0; i < N; i++) { let t = 0; for (const b of base) t += repetidosDia(sim(b.s)); tots.push(t); }
  const media = tots.reduce((a, b) => a + b, 0) / (N || 1), sd = Math.sqrt(tots.reduce((a, b) => a + (b - media) ** 2, 0) / (N || 1)) || 1;
  const pDiario = (tots.filter(t => t >= obsTot).length + 1) / (N + 1);
  const nd = base.length;
  const prom = nd ? obsTot / nd : 0, promAzar = nd ? media / nd : 0;
  // 2) Pares de loterías
  const calcPares = datos => {
    const filas = [];
    for (let i = 0; i < lots.length; i++) for (let j = i + 1; j < lots.length; j++) {
      const A = lots[i].clave, B = lots[j].clave; let juntos = 0, rep = 0;
      for (const b of datos) { if (b.s[A] && b.s[B]) { juntos++; for (const n of b.s[A]) if (b.s[B].has(n)) rep++; } }
      if (juntos < 30) continue;
      const lam = juntos * 100 * q * q; filas.push({ A: lots[i], B: lots[j], juntos, rep, lam, p: pSup(rep, lam) });
    }
    return filas;
  };
  const pares = calcPares(base).sort((a, b) => a.p - b.p);
  const alfaB = pares.length ? 0.05 / pares.length : 0.05;
  const bajo05 = pares.filter(x => p05(x)).length; function p05(x) { return x.p < 0.05; }
  const fuertes = pares.filter(x => x.p < alfaB).length;
  let ctrl = 0; const R = 20; for (let r = 0; r < R; r++) ctrl += calcPares(base.map(b => ({ fecha: b.fecha, s: sim(b.s) }))).filter(x => x.p < 0.05).length;
  const ctrlProm = ctrl / R;
  // 3) Misma lotería, día siguiente
  const mis = [];
  for (const l of lots) {
    let juntos = 0, rep = 0;
    for (let i = 1; i < base.length; i++) {
      const a = base[i - 1], b = base[i]; const dd = (new Date(b.fecha) - new Date(a.fecha)) / 864e5; if (dd !== 1) continue;
      if (a.s[l.clave] && b.s[l.clave]) { juntos++; for (const n of b.s[l.clave]) if (a.s[l.clave].has(n)) rep++; }
    }
    if (juntos < 30) continue; const lam = juntos * 100 * q * q; mis.push({ l, juntos, rep, lam, p: pSup(rep, lam) });
  }
  mis.sort((a, b) => a.p - b.p);
  const alfaM = mis.length ? 0.05 / mis.length : 0.05;
  // 4) Por lotería: repeticiones con todas las demás
  const porLot = lots.map(l => {
    let juntosTot = 0, rep = 0, lam = 0;
    for (const b of base) { if (!b.s[l.clave]) continue; for (const o of lots) { if (o.clave === l.clave || !b.s[o.clave]) continue; juntosTot++; lam += 100 * q * q; for (const n of b.s[l.clave]) if (b.s[o.clave].has(n)) rep++; } }
    return { l, rep, lam, p: pSup(rep, lam) };
  }).filter(x => x.lam > 0).sort((a, b) => (b.rep / b.lam) - (a.rep / a.lam));
  const marca = (p, a) => `${p < a ? '🚨 ' : p < 0.05 ? '👀 ' : ''}${p < 0.001 ? p.toExponential(1) : p.toFixed(3)}`;
  const veces = (r, l) => l ? (r / l).toFixed(2) + '×' : '–';
  const filaPar = x => `<tr><td>${esc(x.A.nombre)} → ${esc(x.B.nombre)}</td><td>${x.juntos}</td><td>${x.rep}</td><td>${x.lam.toFixed(1)}</td><td>${veces(x.rep, x.lam)}</td><td>${marca(x.p, alfaB)}</td></tr>`;
  const tPares = pares.slice(0, 15).map(filaPar).join('');
  const tMis = mis.map(x => `<tr><td>${esc(x.l.nombre)}</td><td>${x.juntos}</td><td>${x.rep}</td><td>${x.lam.toFixed(1)}</td><td>${veces(x.rep, x.lam)}</td><td>${marca(x.p, alfaM)}</td></tr>`).join('');
  const tLot = porLot.map(x => `<tr><td>${esc(x.l.nombre)}</td><td>${x.rep}</td><td>${x.lam.toFixed(0)}</td><td>${veces(x.rep, x.lam)}</td></tr>`).join('');
  // número que más se repite entre loterías (conteo bruto, con su esperado)
  const cnt = new Array(100).fill(0); let lotSalidas = 0;
  for (const b of base) { const c = enMasDe(b.s); for (let n = 0; n < 100; n++) if (c[n] >= 2) cnt[n]++; }
  const topNum = cnt.map((c, n) => ({ n, c })).sort((a, b) => b.c - a.c).slice(0, 10);
  const esperadoNum = nd ? media / 100 : 0;
  const tNum = topNum.map(x => `<tr><td>${bola(x.n)}</td><td>${x.c}</td><td>${esperadoNum.toFixed(1)}</td><td>${veces(x.c, esperadoNum)}</td></tr>`).join('');
  const veredicto = !nd ? 'Todavía no hay suficientes días completos.'
    : (fuertes > 0 || pDiario < 0.01) ? '<strong>Hay una señal que pasa la regla estricta.</strong> Antes de creerla, hay que confirmarla con datos nuevos que no se hayan usado aquí.'
    : `<strong>Los números sí se repiten entre loterías, pero ni más ni menos de lo que el azar dice que deben repetirse.</strong> Con ${lots.length} loterías al día, es normal que muchos números salgan en dos o más. De ${pares.length} pares revisados, ${bajo05} dieron p menor a 0.05; por pura casualidad se esperaban unos ${(pares.length * 0.05).toFixed(1)} (en datos inventados salen unos ${ctrlProm.toFixed(1)}). Ningún par pasa la regla estricta.`;
  const cuerpo = `<h1>🔁 ¿Se repiten los mismos números entre loterías?</h1>
<p>Es lo que se ve a simple vista: un número sale en la mañana y vuelve a salir en otra lotería más tarde. La pregunta honesta es si eso pasa <strong>más de lo que pasaría con números sorteados al azar</strong>. Aquí se mide, con ${nd} días completos, contra lo que daría el azar puro.</p>
<div class="tarjeta compacta"><h2>Veredicto</h2><p>${veredicto}</p></div>
<h2>1. Números que salen en 2 o más loterías el mismo día</h2>
<div class="tarjeta compacta"><p>Promedio real: <strong>${prom.toFixed(1)} números por día</strong>. Lo esperado por azar (simulando ${N} veces el mismo calendario): <strong>${promAzar.toFixed(1)}</strong>. Diferencia: ${nd ? ((obsTot - media) / sd).toFixed(2) : '0'} desviaciones; probabilidad de ver algo igual o mayor por casualidad: <strong>${pDiario.toFixed(3)}</strong>.</p></div>
<h2>2. ¿Qué pares de loterías se repiten más?</h2>
<p class="leyenda">Cada par cuenta cuántos números comparten el mismo día. Por azar, dos loterías comparten en promedio ${(100 * q * q).toFixed(3)} números por día. 🚨 = pasa la regla estricta (corregida por mirar ${pares.length} pares, umbral ${alfaB.toExponential(1)}); 👀 = solo llama la atención.</p>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Par (de más temprano a más tarde)</th><th>Días juntos</th><th>Repetidos</th><th>Esperado azar</th><th>Real / azar</th><th>p</th></tr>${tPares}</table></div>
<h2>3. La misma lotería, de un día al siguiente</h2>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Lotería</th><th>Pares de días</th><th>Repetidos</th><th>Esperado azar</th><th>Real / azar</th><th>p</th></tr>${tMis}</table></div>
<h2>4. ¿Qué lotería repite más con las demás?</h2>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Lotería</th><th>Repetidos con otras</th><th>Esperado azar</th><th>Real / azar</th></tr>${tLot}</table></div>
<h2>5. Números que más veces se repitieron entre loterías</h2>
<div class="tabla"><table><tr><th>Número</th><th>Días repetido</th><th>Esperado azar</th><th>Real / azar</th></tr>${tNum}</table></div>
<p class="leyenda">Cómo leerlo: «Real / azar» cerca de 1.00× es lo normal. Con tantos números y pares, algunos siempre se ven por encima solo por suerte; por eso se exige pasar el umbral corregido. Esto es información, no una predicción.</p>
${avisoHonesto()}${ctaTelegram()}`;
  return pagina({ ruta: '/repeticiones/', titulo: 'Números repetidos entre loterías: ¿más que el azar?', descripcion: 'Medimos si los mismos números se repiten entre loterías dominicanas más de lo que daría el azar.', cuerpo });
}

// 💰 Cartera virtual de palés: ¿ayuda elegir las loterías donde más han salido los palés del Radar? Todo se calcula con los datos, sin guardar nada.
const pesosP = x => 'RD$' + Math.round(x).toLocaleString('en-US');
const PAGO_PALE = 1000;            // pago por peso jugado en un palé (ajustable según la banca)
const CARTERA_PALES_DESDE = process.env.CARTERA_DESDE || '2026-11-28';
const BANCA_PALES = 1000, N_LOT_PALES = 5, VENT_LOT_PALES = 14, INI_PALES = 30;
let CARTERA_PALES_RES = null; // resultado de la cartera virtual de palés (lo lee la página /fondos/)
function histPales(dias) {
  const hoy = fechaRD(); const idxHoy = dias.findIndex(d => d.fecha === hoy); const fin = idxHoy >= 0 ? idxHoy : dias.length;
  const hist = [];
  for (let i = 10; i < fin; i++) {
    const q = dias[i].quinielas; const claves = Object.keys(q); if (claves.length < 8) continue;
    const top = topN(puntajes(dias, i)); const prs = paresDe(top); const por = {}, nh = {};
    for (const k of claves) { const nums = q[k]; por[k] = prs.filter(p => nums.includes(p[0]) && nums.includes(p[1])).length; nh[k] = top.filter(n => nums.includes(n)).length; }
    hist.push({ fecha: dias[i].fecha, por, nh, claves });
  }
  return hist;
}
function eligeLots(hist, j, n, W = VENT_LOT_PALES, wNum = 1) { // las n loterías donde más están saliendo los palés (x10) y los números del Radar en los W días anteriores a j
  const sc = {}; for (const l of LOTERIAS) sc[l.clave] = 0;
  for (let t = Math.max(0, j - W); t < j; t++) for (const k in hist[t].por) sc[k] += hist[t].por[k] * 10 + wNum * (hist[t].nh[k] || 0);
  return LOTERIAS.map(l => l.clave).sort((a, b) => sc[b] - sc[a]).slice(0, n);
}
function carteraPales(dias) {
  const hist = histPales(dias); const hoy = fechaRD();
  const gS = gammaQ; const pSup = (c, lam) => c <= 0 ? 1 : Math.min(1, Math.max(0, 1 - gS(c, lam)));
  const nombre = k => esc(nombreLoteria(k));
  // 1) dónde han salido más (todo el historial)
  const tot = {}, expo = {};
  for (const h of hist) for (const k of h.claves) { tot[k] = (tot[k] || 0) + h.por[k]; expo[k] = (expo[k] || 0) + 10; }
  const filas = LOTERIAS.filter(l => expo[l.clave]).map(l => { const lam = expo[l.clave] * PARES_PROB; return { k: l.clave, c: tot[l.clave], lam, p: pSup(tot[l.clave], lam) }; }).sort((a, b) => b.c / b.lam - a.c / a.lam);
  const alfa = filas.length ? 0.05 / filas.length : 0.05; const pasa = filas.filter(f => f.p < alfa).length;
  const tDonde = filas.slice(0, 8).map(f => `<tr><td>${nombre(f.k)}</td><td>${f.c}</td><td>${f.lam.toFixed(1)}</td><td>${(f.c / f.lam).toFixed(2)}×</td><td>${f.p < alfa ? '🚨 ' : f.p < 0.05 ? '👀 ' : ''}${f.p < 0.001 ? f.p.toExponential(1) : f.p.toFixed(3)}</td></tr>`).join('');
  // 2) prueba hacia adelante sobre el historial (elige con datos anteriores, nunca con el futuro)
  const ini = INI_PALES; let gasto = 0, ret = 0, hits = 0, gTodas = 0, rTodas = 0;
  for (let j = ini; j < hist.length; j++) {
    const sel = eligeLots(hist, j, N_LOT_PALES).filter(k => hist[j].claves.includes(k));
    gasto += 10 * sel.length; for (const k of sel) { ret += hist[j].por[k] * PAGO_PALE; hits += hist[j].por[k]; }
    gTodas += 10 * hist[j].claves.length; for (const k of hist[j].claves) rTodas += hist[j].por[k] * PAGO_PALE;
  }
  const nDias = Math.max(0, hist.length - ini);
  const variantes = [['Solo palés, 30 días', 30, 0], ['Palés + números del día, 30 días', 30, 1], ['Palés + números del día, 14 días', 14, 1], ['Palés + números del día, 7 días', 7, 1]].map(([nom, W, wn]) => {
    let g = 0, x = 0, h = 0;
    for (let j = ini; j < hist.length; j++) { const sel = eligeLots(hist, j, N_LOT_PALES, W, wn).filter(k => hist[j].claves.includes(k)); g += 10 * sel.length; for (const k of sel) { x += hist[j].por[k] * PAGO_PALE; h += hist[j].por[k]; } }
    return { nom, g, x, h };
  });
  const compN = [1, 3, 5, 10, 20].map(n => {
    let g = 0, x = 0, h = 0;
    for (let j = ini; j < hist.length; j++) { const sel = eligeLots(hist, j, n).filter(k => hist[j].claves.includes(k)); g += 10 * sel.length; for (const k of sel) { x += hist[j].por[k] * PAGO_PALE; h += hist[j].por[k]; } }
    return { n, g, x, h, dias: Math.floor(BANCA_PALES / (10 * n)) };
  });
  let sem = 20261127; const rnd = () => { sem = (sem * 1664525 + 1013904223) >>> 0; return sem / 4294967296; };
  const medianaN = n => { const rs = []; for (let r = 0; r < 150; r++) { let g = 0, x = 0; for (let j = ini; j < hist.length; j++) { const c = hist[j].claves.slice(); for (let t = 0; t < n && c.length; t++) { const k = c.splice(Math.floor(rnd() * c.length), 1)[0]; g += 10; x += hist[j].por[k] * PAGO_PALE; } } rs.push(g ? x / g : 0); } rs.sort((a, b) => a - b); return rs[Math.floor(rs.length / 2)]; };
  const R = 400, rois = [];
  for (let r = 0; r < R; r++) { let g = 0, x = 0; for (let j = ini; j < hist.length; j++) { const c = hist[j].claves.slice(); for (let t = 0; t < N_LOT_PALES && c.length; t++) { const k = c.splice(Math.floor(rnd() * c.length), 1)[0]; g += 10; x += hist[j].por[k] * PAGO_PALE; } } rois.push(g ? x / g : 0); }
  rois.sort((a, b) => a - b);
  const roi = gasto ? ret / gasto : 0, perc = rois.length ? Math.round(100 * rois.filter(x => x < roi).length / rois.length) : 0, mediana = rois.length ? rois[Math.floor(rois.length / 2)] : 0;
  const esperadoHits = gasto * PARES_PROB;
  // 3) cartera virtual hacia adelante desde CARTERA_PALES_DESDE
  let saldo = BANCA_PALES, gast = 0, gan = 0, jug = 0, acier = 0, agotada = null; const log = [];
  for (let j = 0; j < hist.length; j++) {
    if (hist[j].fecha < CARTERA_PALES_DESDE) continue;
    const sel = eligeLots(hist, j, N_LOT_PALES).filter(k => hist[j].claves.includes(k)); const cost = 10 * sel.length;
    if (saldo < cost && !agotada) agotada = hist[j].fecha; // la banca se agotó: la prueba sigue contando lo jugado y lo devuelto
    let g = 0, h = 0; for (const k of sel) { g += hist[j].por[k] * PAGO_PALE; h += hist[j].por[k]; }
    saldo += g - cost; gast += cost; gan += g; jug++; acier += h; log.push({ f: hist[j].fecha, sel, h, g });
  }
  CARTERA_PALES_RES = { saldo, gast, gan, jug, acier, desde: CARTERA_PALES_DESDE };
  const selHoy = hist.length ? eligeLots(hist, hist.length, N_LOT_PALES) : [];
  const empieza = hoy < CARTERA_PALES_DESDE;
  const ultimos = log.slice(-7).reverse().map(x => `<tr><td>${esc(fechaMini(x.f))}</td><td>${x.sel.map(nombre).join(', ')}</td><td>${x.h ? `<strong style="color:var(--bien)">${x.h} palé${x.h > 1 ? 's' : ''}</strong>` : '—'}</td><td>${x.g ? pesosP(x.g) : '—'}</td></tr>`).join('');
  return `<h2>💰 ¿Y si se juegan RD$1,000 en palés? Primero, a prueba y sin gastar</h2>
<div class="tarjeta compacta"><p>Antes de poner dinero de verdad, probamos la idea con una <strong>cartera virtual</strong> de ${pesosP(BANCA_PALES)}. La regla: cada día se juega RD$1 en cada uno de los 10 palés, <strong>solo en las ${N_LOT_PALES} loterías donde más están saliendo los palés y los números del Radar en los ${VENT_LOT_PALES} días anteriores</strong> (${10 * N_LOT_PALES} pesos al día). Se supone un pago de ${PAGO_PALE.toLocaleString('es-DO')} por 1 (confírmalo con tu banca).</p>
<p class="leyenda">Cuenta rápida: cada palé tiene 3 de 4,950 oportunidades por sorteo. A ${PAGO_PALE} por 1, lo normal es que de cada ${pesosP(1000)} jugados vuelvan unos <strong>${pesosP(Math.round(1000 * PARES_PROB * PAGO_PALE))}</strong>; la diferencia es lo que gana la banca. La pregunta es si elegir bien la lotería mejora eso.</p></div>
<h3>Prueba con el historial (${nDias} días, eligiendo siempre con datos anteriores)</h3>
<div class="tarjeta compacta"><p>Jugado: <strong>${pesosP(gasto)}</strong> · devuelto: <strong>${pesosP(ret)}</strong> (<strong>${(100 * roi).toFixed(0)}%</strong>) · palés acertados: <strong>${hits}</strong> contra ${esperadoHits.toFixed(1)} esperados por azar.</p>
<p>Jugando en ${N_LOT_PALES} loterías escogidas al azar, la mediana devuelve <strong>${(100 * mediana).toFixed(0)}%</strong>. Elegir por dónde estaban saliendo quedó por encima de <strong>${perc}%</strong> de esas pruebas al azar.</p>
<p class="leyenda">${perc >= 97 && hits >= 8 ? 'Esto llama la atención, pero con tan pocos aciertos hay que confirmarlo con datos nuevos.' : 'Con tan pocos aciertos (cada uno vale 1,000×) el resultado depende de la suerte: un solo palé más o menos cambia todo. No es prueba de que elegir la lotería sirva.'}</p></div>
<h3>¿Cuántas loterías conviene cubrir?</h3>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Loterías por día</th><th>Pesos al día</th><th>Días que dura la banca</th><th>Jugado en la prueba</th><th>Devuelto</th><th>Palés</th><th>Con loterías al azar</th></tr>${compN.map(c => `<tr><td>${c.n === 20 ? 'Todas (20)' : c.n === 1 ? 'La 1 donde más sale' : 'Las ' + c.n + ' donde más salen'}</td><td>${pesosP(10 * c.n)}</td><td>${c.dias}</td><td>${pesosP(c.g)}</td><td>${c.g ? (100 * c.x / c.g).toFixed(0) : 0}%</td><td>${c.h}</td><td>${(100 * (c.n === N_LOT_PALES ? mediana : medianaN(c.n))).toFixed(0)}%</td></tr>`).join('')}</table></div>
<p class="leyenda">Cubrir más loterías sube las probabilidades de que algún palé salga, pero también gasta la banca más rápido. Jugando en todas, el resultado es simplemente lo que da el azar (~60%): ahí no influye la lotería que elijas. La cartera de abajo usa las ${N_LOT_PALES} donde más están saliendo.</p>
<h3>¿Cómo medir «dónde están saliendo»?</h3>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Criterio (${N_LOT_PALES} loterías por día)</th><th>Jugado</th><th>Devuelto</th><th>Palés</th></tr>${variantes.map(v => `<tr><td>${v.nom}</td><td>${pesosP(v.g)}</td><td>${v.g ? (100 * v.x / v.g).toFixed(0) : 0}%</td><td>${v.h}</td></tr>`).join('')}</table></div>
<p class="leyenda">Escogí de antemano el de <strong>${VENT_LOT_PALES} días con palés y números del día</strong> para la cartera (mide dónde están saliendo ahora, con más datos que mirar solo palés). Las otras filas son para comparar: probar muchas formas y quedarse con la que salió mejor sería hacerse trampa.</p>
<h3>Cartera virtual en vivo ${empieza ? `(arranca el ${esc(fechaLarga(CARTERA_PALES_DESDE))})` : ''}</h3>
<div class="tarjeta compacta">${empieza ? `<p>Empieza mañana con ${pesosP(BANCA_PALES)}. Para hoy, las loterías elegidas serían: <strong>${selHoy.map(nombre).join(', ')}</strong>.</p>`
    : `<p><strong>Saldo virtual: ${pesosP(saldo)}</strong> (empezó con ${pesosP(BANCA_PALES)}). Jugado ${pesosP(gast)}, ganado ${pesosP(gan)}, ${jug} días, ${acier} palés acertados.${agotada ? ` <strong>La banca de ${pesosP(BANCA_PALES)} se agotó el ${esc(fechaMini(agotada))}</strong>: la prueba sigue contando lo jugado y lo devuelto, que es lo que de verdad importa.` : ''}</p><p>Devuelto: <strong>${gast ? (100 * gan / gast).toFixed(0) : 0}%</strong> de lo jugado (el azar da cerca de ${(100 * PARES_PROB * PAGO_PALE).toFixed(0)}%). Palés acertados: <strong>${acier}</strong> contra ${(gast * PARES_PROB).toFixed(1)} esperados.</p><p>Loterías de hoy: <strong>${selHoy.map(nombre).join(', ')}</strong>.</p>${ultimos ? `<div class="tabla" style="overflow-x:auto"><table><tr><th>Día</th><th>Loterías jugadas</th><th>Aciertos</th><th>Ganado</th></tr>${ultimos}</table></div>` : ''}`}</div>
<h3>¿Dónde han salido más los palés del Radar?</h3>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Lotería</th><th>Palés acertados</th><th>Esperado azar</th><th>Real / azar</th><th>p</th></tr>${tDonde}</table></div>
<p class="leyenda">${pasa ? `🚨 ${pasa} lotería(s) pasa(n) la regla estricta (umbral ${alfa.toExponential(1)} por mirar ${filas.length} loterías).` : `Ninguna lotería pasa la regla estricta (umbral ${alfa.toExponential(1)} por mirar ${filas.length} loterías): las diferencias son las que da la suerte.`} Los palés pagan mucho pero salen poco; no hay forma de saber en cuál lotería saldrán.</p>`;
}

// 📜 Nuestras predicciones de días anteriores: qué palés y súper palés (de los 5 números de ese día) salieron, y en qué loterías
function historialPredicciones(r) {
  const dias = [...r.detalle].reverse().slice(0, 30);
  if (!dias.length) return '';
  const filas = dias.map(d => {
    const bolas = '<span class="bolas" style="gap:3px;flex-wrap:nowrap">' + d.top.map(n => bola(f2(n), d.hits.includes(n) ? ' ya' : '').replace('class="bola', 'style="min-width:1.9em;height:1.9em;font-size:.68rem;padding:0" class="bola')).join('') + '</span>';
    const pal = d.pales.length ? d.pales.map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join('<br>') : '<span class="leyenda">ningún palé</span>';
    const sup = d.sp.length ? d.sp.slice(0, 3).map(z => `<strong style="color:var(--bien)">${f2(z.x)}-${f2(z.y)}</strong> en ${esc(nombreLoteria(z.a))} + ${esc(nombreLoteria(z.b))}`).join('<br>') + (d.sp.length > 3 ? `<br><span class="leyenda">+${d.sp.length - 3} más</span>` : '') : '<span class="leyenda">ninguno</span>';
    return `<tr><td><strong>${esc(fechaMini(d.fecha))}</strong><br>${bolas}</td><td><small>${pal}</small></td><td><small>${sup}</small></td></tr>`;
  }).join('');
  const nP = dias.filter(d => d.pales.length).length, nS = dias.filter(d => d.sp.length).length;
  return `<h2>📜 Nuestras predicciones anteriores: dónde salieron sus palés y súper palés</h2>
<p>Cada día se elegían 5 números (en verde, los que salieron). Aquí ves, de esos mismos números, <strong>qué palés y qué súper palés salieron y en qué loterías</strong>, día por día. Sirve para orientarte sobre cómo se han comportado, no para asegurar el siguiente.</p>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Día y sus 5 números</th><th>Palé (misma lotería)</th><th>Súper Palé (1ra de las dos)</th></tr>${filas}</table></div>
<p class="leyenda">En los últimos ${dias.length} días: ${nP} con algún palé y ${nS} con algún súper palé. Que un palé haya salido antes no lo hace más probable ahora: con tantas loterías al día, algunas parejas salen por pura suerte.</p>`;
}

// 🎲 Página de palés: los 10 palés del día, dónde salió cada número, aciertos recientes y récord contra el azar
function paginaPales(dias) {
  const r = calcularRadar(dias);
  const hoy = fechaRD();
  const diaHoy = dias.find(d => d.fecha === hoy);
  const dondeNum = n => diaHoy ? Object.entries(diaHoy.qps).filter(([, nums]) => nums.includes(n)).map(([k]) => nombreLoteria(k)) : [];
  const filasHoy = r.pales.map(x => {
    const [a, b] = x.p, la = dondeNum(a), lb = dondeNum(b);
    const est = x.salio.length ? `<strong style="color:var(--bien)">✅ Acertado</strong> en ${x.salio.map(esc).join(', ')}` : (la.length && lb.length ? 'Salieron los dos, pero en loterías distintas' : (la.length || lb.length ? 'Ha salido uno solo' : 'Todavía no sale'));
    return `<tr><td>${bola(f2(a), la.length ? ' ya' : '')}${bola(f2(b), lb.length ? ' ya' : '')}</td><td><small>${f2(a)}: ${la.length ? la.map(esc).join(', ') : '—'}<br>${f2(b)}: ${lb.length ? lb.map(esc).join(', ') : '—'}</small></td><td>${est}</td></tr>`;
  }).join('');
  const recientes = [...r.detalle].reverse().slice(0, 14);
  const filasRec = recientes.map(d => `<tr><td>${esc(fechaCorta ? fechaCorta(d.fecha) : d.fecha)}</td><td>${d.pales.length ? d.pales.map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join('<br>') : '<span class="leyenda">ninguno</span>'}</td></tr>`).join('');
  const porLot = {};
  for (const d of r.detalle) for (const x of d.pales) for (const k of x.salio) porLot[k] = (porLot[k] || 0) + 1;
  const tLot = Object.entries(porLot).sort((a, b) => b[1] - a[1]).map(([k, c]) => `<tr><td>${esc(k)}</td><td>${c}</td></tr>`).join('');
  const veces = r.palesEsp ? (r.palesHits / r.palesEsp).toFixed(2) + '×' : '–';
  const acert = r.pales.filter(x => x.salio.length).length;
  const cuerpo = `<h1>🎲 Palés del día</h1>
<p>Un palé es una pareja de números que sale <strong>junta en el mismo sorteo</strong>. Aquí se arman las 10 parejas posibles entre los 5 números del día y se sigue dónde sale cada uno.</p>
${r.pales.length ? `<div class="tarjeta compacta"><h2>Hoy: ${acert} de 10 palés acertados</h2><div class="tabla" style="overflow-x:auto"><table><tr><th>Palé</th><th>Dónde salió cada número</th><th>Estado</th></tr>${filasHoy}</table></div>${palLeyenda}</div>` : '<div class="tarjeta compacta"><p>Todavía no hay datos suficientes para armar los palés de hoy.</p></div>'}
${superHoyHtml(r)}
<h2>Palés acertados, últimos 14 días</h2>
<div class="tabla" style="overflow-x:auto"><table><tr><th>Día</th><th>Palés que salieron juntos</th></tr>${filasRec || '<tr><td colspan="2">Sin datos todavía.</td></tr>'}</table></div>
${historialPredicciones(r)}
${carteraPales(dias)}
<h2>Récord contra el azar (${r.dias} días)</h2>
<div class="tarjeta compacta"><p>Palés acertados: <strong>${r.palesHits}</strong>. Lo esperado si los números fueran al azar: <strong>${r.palesEsp.toFixed(1)}</strong>. Resultado real / azar: <strong>${veces}</strong>.</p><p class="leyenda">Cerca de 1.00× significa que el método no hace nada distinto al azar. Un palé es difícil: cada sorteo trae solo 3 de las 4,950 parejas posibles.</p></div>
${tLot ? `<h2>¿En qué loterías han salido los palés acertados?</h2><div class="tabla"><table><tr><th>Lotería</th><th>Palés</th></tr>${tLot}</table></div><p class="leyenda">Ojo: con 20 loterías al día, algunas van a acumular más aciertos solo por suerte. No es una pista de dónde saldrá el próximo.</p>` : ''}
${avisoHonesto()}${ctaTelegram()}`;
  return pagina({ ruta: '/pales/', titulo: 'Palés del día: dónde salió cada número', descripcion: 'Los 10 palés del día, en qué lotería salió cada número y cuántos palés se han acertado frente al azar.', cuerpo });
}

// 📰 Muro de noticias: todo se arma solo con los datos del día. Lo urgente aparece apenas ocurre; "Un día como hoy" cambia cada día.
const EFEMERIDES = {
  '01-01': 'Año Nuevo', '01-06': 'Día de los Santos Reyes', '01-21': 'Día de la Altagracia', '01-26': 'el Natalicio de Juan Pablo Duarte',
  '02-14': 'el Día del Amor y la Amistad', '02-27': 'el Día de la Independencia Nacional', '03-08': 'el Día Internacional de la Mujer',
  '05-01': 'el Día del Trabajo', '08-16': 'el Día de la Restauración', '09-24': 'el Día de las Mercedes', '10-31': 'Halloween',
  '11-01': 'el Día de Todos los Santos', '11-02': 'el Día de los Fieles Difuntos', '11-06': 'el Día de la Constitución',
  '12-08': 'el Día de la Inmaculada Concepción', '12-24': 'Nochebuena', '12-25': 'Navidad', '12-28': 'el Día de los Santos Inocentes', '12-31': 'Fin de Año',
};
function efemerideDe(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  const fijo = EFEMERIDES[fecha.slice(5)];
  if (fijo) return fijo;
  const dow = dUTC(fecha).getUTCDay(); // 0 = domingo
  const ultimoDom = mes => { let x = new Date(Date.UTC(y, mes, 0, 12)); while (x.getUTCDay() !== 0) x = new Date(x - 864e5); return x.getUTCDate(); };
  if (dow === 0 && m === 5 && d === ultimoDom(5)) return 'el Día de las Madres';
  if (dow === 0 && m === 7 && d === ultimoDom(7)) return 'el Día de los Padres';
  return '';
}
const numerosFecha = fecha => { const [y, m, d] = fecha.split('-').map(Number); return [...new Set([d, m, y % 100])]; };
const lotsOrden = () => [...LOTERIAS].sort((a, b) => minLoteria(a.hora) - minLoteria(b.hora));
function noticiasDia(d, rad, esHoy) {
  const urg = [], tit = [];
  const orden = lotsOrden(); const pos = k => orden.findIndex(l => l.clave === k);
  const cont = {};
  for (const [k, nums] of Object.entries(d.quinielas)) for (const n of new Set(nums)) (cont[n] = cont[n] || []).push(k);
  const quien = arr => [...arr].sort((a, b) => pos(a) - pos(b)).map(k => esc(nombreLoteria(k))).join(', ');
  const ultima = arr => { const k = [...arr].sort((a, b) => pos(a) - pos(b)).pop(); const l = LOTERIAS.find(x => x.clave === k); return l ? ` <small class="leyenda">(después de ${esc(l.nombre)}, ${esc(l.hora)})</small>` : ''; };
  Object.entries(cont).map(([n, a]) => ({ n: +n, a })).filter(x => x.a.length >= 3).sort((x, y) => y.a.length - x.a.length || x.n - y.n).slice(0, 3).forEach(x => {
    const t = `El <strong>${f2(x.n)}</strong> salió en <strong>${x.a.length} loterías</strong>: ${quien(x.a)}.`;
    if (x.a.length >= 5) urg.push(`🔥 ${t}${ultima(x.a)}`); else tit.push(`${x.a.length >= 4 ? '🔥' : '🔁'} ${t}`);
  });
  for (const [k, nums] of Object.entries(d.quinielas)) {
    const u = new Set(nums);
    if (nums.length === 3 && u.size === 1) urg.push(`🤯 ¡Triple! En <strong>${esc(nombreLoteria(k))}</strong> salió el <strong>${f2(nums[0])}-${f2(nums[0])}-${f2(nums[0])}</strong>.`);
    else if (u.size < nums.length) tit.push(`👯 En ${esc(nombreLoteria(k))} el <strong>${f2(nums.find((x, i) => nums.indexOf(x) !== i))}</strong> salió dos veces en el mismo sorteo.`);
  }
  for (const x of (rad.pales || []).filter(x => x.salio.length)) {
    const t = `🎲 Palé acertado: <strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> salió junto en ${x.salio.map(esc).join(', ')}.`;
    if (esHoy) urg.push(t); else tit.push(t);
  }
  const hits = (rad.top || []).filter(n => cont[n]);
  if (hits.length) tit.push(`🎯 De los 5 números del día salieron ${hits.length}: ${hits.map(n => `<strong>${f2(n)}</strong> (${quien(cont[n])})`).join(' · ')}.`);
  const fn = numerosFecha(d.fecha).filter(n => cont[n]);
  if (fn.length) tit.push(`📅 Números de la fecha: ${fn.map(n => `el <strong>${f2(n)}</strong> salió en ${cont[n].length} ${cont[n].length === 1 ? 'lotería' : 'loterías'}`).join(' · ')}.`);
  return { urg, tit };
}
function datosMuro(dias) {
  const hoy = fechaRD(), r = calcularRadar(dias);
  const detalle = Object.fromEntries(r.detalle.map(x => [x.fecha, { top: x.top, pales: x.pales }]));
  const diaHoy = dias.find(d => d.fecha === hoy);
  const hoyN = diaHoy ? noticiasDia(diaHoy, { top: r.hoy.map(x => x.n), pales: r.pales }, true) : { urg: [], tit: [] };
  const pasados = dias.filter(d => d.fecha < hoy && Object.keys(d.quinielas).length >= 8).slice(-7).reverse()
    .map(d => ({ fecha: d.fecha, ...noticiasDia(d, detalle[d.fecha] || {}, false) }));
  const hace = n => { const f = new Date(dUTC(hoy) - n * 864e5).toISOString().slice(0, 10); const d = dias.find(x => x.fecha === f); if (!d || Object.keys(d.quinielas).length < 8) return ''; const c = {}; for (const nums of Object.values(d.quinielas)) for (const x of new Set(nums)) c[x] = (c[x] || 0) + 1; const top = Object.entries(c).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]; return top && top[1] >= 2 ? `Hace ${n} días (${esc(fechaMini(f))}) el número más repetido fue el <strong>${f2(top[0])}</strong>, en ${top[1]} loterías.` : ''; };
  const ef = efemerideDe(hoy);
  const nf = numerosFecha(hoy);
  const contHoy = {}; if (diaHoy) for (const [k, nums] of Object.entries(diaHoy.quinielas)) for (const x of new Set(nums)) (contHoy[x] = contHoy[x] || []).push(k);
  const salio = nf.map(n => contHoy[n] ? `el <strong>${f2(n)}</strong> ya salió en ${contHoy[n].map(k => esc(nombreLoteria(k))).join(', ')}` : `el <strong>${f2(n)}</strong> todavía no sale hoy`).join('; ');
  const dicen = `${ef ? `Hoy se celebra <strong>${ef}</strong>. ` : ''}Hoy es <strong>${esc(fechaLarga(hoy))}</strong>, y mucha gente juega la fecha: ${nf.map(f2).join(', ')}. Hasta ahora ${salio}.`;
  return { hoy, urg: hoyN.urg, tit: hoyN.tit, pasados, dicen, hace: [7, 30, 90].map(hace).filter(Boolean), ef };
}
function muroTeaser(dias) {
  const m = datosMuro(dias);
  if (m.urg.length) return `<div class="muro-urg"><strong>🚨 Urgente</strong><ul>${m.urg.slice(0, 2).map(x => `<li>${x}</li>`).join('')}</ul><a href="${url('/muro/')}">Ver el muro de noticias →</a></div>`;
  return `<div class="muro-hoy"><strong>📅 Un día como hoy</strong><p>${m.dicen}</p><a href="${url('/muro/')}">Ver el muro de noticias →</a></div>`;
}
function paginaMuro(dias) {
  const m = datosMuro(dias);
  const lista = a => `<ul class="muro-lista">${a.map(x => `<li>${x}</li>`).join('')}</ul>`;
  const urgente = m.urg.length
    ? `<div class="muro-urg"><strong>🚨 Urgente · hoy</strong>${lista(m.urg)}</div>`
    : '';
  const semana = m.pasados.map(d => `<div class="tarjeta compacta" style="margin-bottom:10px"><strong>${esc(fechaLarga(d.fecha))}</strong>${lista([...d.urg, ...d.tit].length ? [...d.urg, ...d.tit] : ['Un día tranquilo: nada fuera de lo normal.'])}</div>`).join('');
  const cuerpo = `<h1>📰 Muro de noticias</h1>
<p>Lo que pasa con los números, día a día: lo urgente apenas ocurre y lo de siempre cada mañana. Todo sale de los resultados reales; son coincidencias, no pistas.</p>
${urgente}
<h2>📅 Un día como hoy</h2>
<div class="tarjeta compacta"><p>${m.dicen}</p>${m.hace.length ? lista(m.hace) : ''}<p class="leyenda">Con unas 20 loterías al día, cada número sale cerca de la mitad de los días solo por azar. Que salga la fecha es una coincidencia curiosa, no una señal.</p></div>
${m.tit.length ? `<h2>Hoy, hasta ahora</h2><div class="tarjeta compacta">${lista(m.tit)}</div>` : ''}
<h2>Últimos días</h2>
${semana || '<p>Todavía no hay suficientes días.</p>'}
${avisoHonesto()}${ctaTelegram()}`;
  return pagina({ ruta: '/muro/', titulo: 'Muro de noticias de la lotería: un día como hoy y lo urgente', descripcion: 'Lo que pasa con los números cada día: números repetidos, triples, palés acertados y qué salió un día como hoy.', cuerpo });
}

function paginaLaboratorio(dias) {
  const hoy = fechaRD();
  const D = dias.filter(d => d.fecha < hoy && Object.keys(d.quinielas).length >= 8).map(d => ({ fecha: d.fecha, t: dUTC(d.fecha).getTime(), dow: dUTC(d.fecha).getUTCDay(), q: d.quinielas }));
  if (D.length < 60) return pagina({ ruta: '/laboratorio/', titulo: `El laboratorio | ${NOMBRE_SITIO}`, descripcion: 'Cómo probamos si algo le gana al azar.', cuerpo: `<h1>El laboratorio</h1><p>Todavía no hay suficientes días de historial para probar ideas.</p>${pieGuia()}` });
  const real = evaluarIdeasLab(D);
  const rnd = mulberry32(20261121);
  const D2 = D.map(d => { const q = {}; for (const k of Object.keys(d.q)) { const s = new Set(); while (s.size < 3) s.add(Math.floor(rnd() * 100)); q[k] = [...s]; } return { fecha: d.fecha, t: d.t, dow: d.dow, q }; });
  const sim = evaluarIdeasLab(D2);
  const fmt = n => n.toLocaleString('es-DO');
  const fila = (nombre, r) => `<tr><td>${esc(nombre)}</td><td>${fmt(r.ideas)}</td><td>${r.cand}</td><td><strong>${r.conf}</strong></td></tr>`;
  const mejores = real.mejores.map(c => `<tr><td>${esc(c.id.texto)}</td><td>${c.busqueda.h} <small class="leyenda">(azar ${c.busqueda.ex.toFixed(1)})</small></td><td>${c.confirmacion ? `${c.confirmacion.h} <small class="leyenda">(azar ${c.confirmacion.ex.toFixed(1)})</small>` : '–'}</td><td>no se confirmó</td></tr>`).join('');
  const conf = real.confirmadas.length ? `<div class="tabla"><table><tr><th>Idea que pasó las dos pruebas</th><th>Aciertos en la búsqueda</th><th>Aciertos en la confirmación</th><th>z de confirmación</th></tr>${real.confirmadas.map(c => `<tr><td><strong>${esc(c.id.texto)}</strong></td><td>${c.busqueda.h} <small class="leyenda">(azar ${c.busqueda.ex.toFixed(1)})</small></td><td>${c.confirmacion.h} <small class="leyenda">(azar ${c.confirmacion.ex.toFixed(1)})</small></td><td>${c.confirmacion.z.toFixed(1)} <small class="leyenda">(vara: ${real.umbral.toFixed(1)})</small></td></tr>`).join('')}</table></div>
<p><strong>Cómo leer esto con cuidado:</strong> se probaron ${fmt(real.total)} ideas, y la vara está puesta para que una idea pase las dos pruebas por pura casualidad solo en más o menos 1 de cada 20 corridas. Que una pase no es una predicción ni una garantía: es una candidata para vigilar. Ahora tiene que aguantar semanas de sorteos nuevos, que no se han visto todavía. Si se apaga, lo diremos aquí.</p>
${real.confirmadas.filter(c => c.id.fam === 'dia').map(c => {
    const filas = D.map((d, i) => ({ d, i })).filter(x => x.d.dow === c.id.dow && x.d.q[c.id.clave]).map(x => {
      const nums = x.d.q[c.id.clave], aciertos = nums.filter(n => c.id.S.has(n)).length;
      return `<tr><td>${esc(fechaMini(x.d.fecha))}</td><td><span class="bolas">${nums.map(n => bola(f2(n), c.id.S.has(n) ? ' ya' : '')).join('')}</span></td><td>${aciertos}</td><td>${x.i < real.corte ? 'búsqueda' : 'confirmación'}</td></tr>`;
    }).join('');
    return `<details><summary>Ver los sorteos detrás de "${esc(c.id.texto)}" (los números marcados cumplen la idea)</summary><div class="tabla"><table><tr><th>Día</th><th>Números</th><th>Aciertos</th><th>Tramo</th></tr>${filas}</table></div></details>`;
  }).join('')}` : '<p><strong>Ideas que pasaron las dos pruebas: ninguna.</strong></p>';
  const cuerpo = `<section class="hero"><h1>El laboratorio: cómo probamos si algo le gana al azar</h1>
<p class="sub">Aquí mostramos cómo se prueba una idea para predecir la lotería y qué resultados dio hasta hoy. Sin humo: lo que no aguanta la prueba, se dice.</p></section>
<h2>Las reglas del juego</h2>
<ul>
<li><strong>Dos tramos del historial.</strong> Cada idea se busca en el 60% más viejo de los días y solo cuenta si se repite en el 40% más nuevo, que no se tocó mientras se buscaba.</li>
<li><strong>Más ideas, más exigencia.</strong> Cuantas más ideas se prueban, más fácil es que alguna parezca buena por pura casualidad. Por eso la vara para confirmar sube con el número de candidatas.</li>
<li><strong>Un control con datos inventados.</strong> Corremos exactamente la misma prueba con sorteos generados al azar, para ver cuántas "candidatas" aparecen solas.</li>
<li><strong>Después, en vivo.</strong> Lo que pase todo eso todavía tiene que aguantar semanas de sorteos nuevos antes de creerle.</li>
</ul>
<h2>Lo que probamos con los ${real.n} días de historial completo</h2>
<p class="sub">Ideas nuevas: terminaciones y decenas según el día de la semana en cada lotería, y la idea de que los números de ayer vuelven hoy en la misma lotería. Historial dividido así: ${real.corte} días para buscar y ${real.n - real.corte} para confirmar.</p>
<div class="tabla"><table><tr><th>Qué se probó</th><th>Ideas probadas</th><th>Brillaron en la búsqueda</th><th>Se confirmaron</th></tr>
${fila('Terminación o decena según el día de la semana', real.porFam.dia)}${fila('Los números de ayer vuelven hoy', real.porFam.repite)}
<tr><td><strong>Total con datos reales</strong></td><td><strong>${fmt(real.total)}</strong></td><td><strong>${real.candidatas}</strong></td><td><strong>${real.confirmadas.length}</strong></td></tr>
<tr><td><strong>Control con datos inventados</strong></td><td>${fmt(sim.total)}</td><td>${sim.candidatas}</td><td>${sim.confirmadas.length}</td></tr></table></div>
${conf}
<p>${sim.candidatas > 0 ? `Mira la última fila: en un mundo donde todo es azar puro, igual aparecen ${sim.candidatas} idea(s) que "brillan" en la búsqueda. Eso es exactamente lo que pasa con los métodos milagrosos: se escogen mirando el pasado y parecen funcionar.` : 'Mira la última fila: con datos inventados al azar, esta vez ninguna idea brilló. Pero con miles de ideas probadas, a veces alguna parece buena por pura casualidad, y por eso se exige confirmar.'}</p>
${mejores ? `<h2>Las que más brillaron y qué les pasó después</h2>
<div class="tabla"><table><tr><th>Idea</th><th>Aciertos en la búsqueda</th><th>Aciertos en la confirmación</th><th>Resultado</th></tr>${mejores}</table></div>
<p class="leyenda">Cuando una idea "brilla" en una parte del historial y se apaga en la otra, es casi siempre casualidad.</p>` : ''}
${seccionEspeciales(dias)}
<h2>Lo que ya habíamos probado</h2>
<ul>
<li>Un <strong>Explorador</strong> que cruza las 20 loterías entre sí (qué sale en una y qué sale en otra, hoy o ayer) con transformaciones como equivalentes y espejos. En su revisión del 19 de noviembre de 2026, con más de 4,600 ideas probadas, ninguna de las candidatas se confirmó. Se vuelve a correr cada semana.</li>
<li>Un laboratorio con <strong>12 métodos populares</strong> (calientes, atrasados, jaladeras, espejos, efemérides y más) medidos día por día contra el azar: ninguno le ganó.</li>
<li>Un <strong>detector de sesgos</strong> por lotería: ninguna lotería sacó números de forma desigual más allá de lo que explica el azar.</li>
<li>Nuestras <strong>cinco jugadas diarias del Radar</strong>, que aciertan casi lo mismo que acertaría un número escogido al azar. Puedes ver el marcador en <a href="${url('/jugadas/')}">Jugadas</a>.</li>
</ul>
<h2>Qué sigue</h2>
<p>Dejamos fijadas unas pocas hipótesis con los datos hasta el 21 de noviembre de 2026 y las seguimos hacia adelante con una banca virtual, sin dinero real. Si alguna aguanta con evidencia fuerte, lo vamos a decir aquí. Si no, también.</p>
<p>La lotería es entretenimiento, no una inversión. Más en <a href="${url('/lectura/numero-atrasado-chance/')}">¿Un número atrasado tiene más chance?</a> y <a href="${url('/lectura/probamos-4672-ideas-ninguna-le-gano-al-azar/')}">Probamos 4,672 ideas: ninguna le ganó al azar</a>.</p>
${pieGuia()}`;
  return pagina({ ruta: '/laboratorio/', titulo: `El laboratorio: ¿hay algo que le gane al azar en la lotería? | ${NOMBRE_SITIO}`, descripcion: 'Cómo probamos ideas para predecir la lotería con reglas estrictas y qué resultados dieron: ninguna le ganó al azar.', cuerpo });
}
function paginaGuiaAnguila(series) {
  const ang = LOTERIAS.filter(l => l.slug.startsWith('anguila'));
  const bloques = ang.map(l => { const sr = series[l.clave] || []; const u = sr[sr.length - 1]; return `<h3>${enlaceLoteria(l)} · ${esc(l.hora)}</h3>${u ? `<p>Último resultado (${esc(fechaLarga(u.fecha))}): ${bolas(u.nums)}</p>` : ''}`; }).join('');
  const cuerpo = `${migasGuia('Anguila')}<h1>Anguila: sorteos y resultados</h1>
<p class="sub">Anguila es una de las quinielas de afuera que más se juegan en las bancas dominicanas. Aquí están sus horarios y sus últimos números.</p>
<h2>Cuántos sorteos tiene</h2>
<p>Anguila tiene <strong>${ang.length} sorteos al día</strong>: ${ang.map(l => esc(l.hora)).join(', ')}. Cada sorteo saca tres números del 00 al 99, igual que las demás quinielas, y se juega con las mismas jugadas: quiniela, palé y tripleta. Consulta nuestra <a href="${url('/guias/como-jugar-quiniela-pale-tripleta/')}">guía de cómo se juega</a>.</p>
<h2>Últimos resultados de cada sorteo</h2>
${bloques}
<p>Si tu número sale en un sorteo de Anguila y también en otra lotería el mismo día, lo verás marcado en la sección de repetidos de los <a href="${url('/')}">resultados de hoy</a>.</p>
<p class="leyenda">Las loterías de afuera se juegan en las bancas dominicanas, pero no las organiza ni las respalda este sitio. Confirma siempre el resultado y las condiciones con tu banca.</p>
${pieGuia()}`;
  return pagina({ ruta: '/guias/anguila/', titulo: `Anguila lotería hoy: horarios y resultados de los 4 sorteos | ${NOMBRE_SITIO}`, descripcion: 'Horarios de los sorteos de Anguila (10:00 AM, 1:00 PM, 6:00 PM y 9:00 PM) y últimos resultados de cada uno.', cuerpo });
}

function paginaGuiaFAQ() {
  const q = [
    ['¿Cuántos números salen en cada sorteo?', 'Tres, del 00 al 99: el primer, el segundo y el tercer premio. Pueden repetirse en el mismo sorteo.'],
    ['¿A qué hora salen los resultados?', `Cada lotería sortea a su hora, desde las 10:00 de la mañana hasta las 10:30 de la noche. Mira la <a href="${url('/guias/horarios-loterias-dominicanas/')}">tabla de horarios</a>.`],
    ['¿Los resultados de esta página son oficiales?', 'Los publicamos tal como los dan las fuentes, pero el resultado oficial es siempre el de cada lotería. Si hay una diferencia, vale el de la lotería.'],
    ['¿Se puede predecir qué número va a salir?', 'No. Cada sorteo es independiente. Probamos 12 métodos populares contra datos reales y ninguno le ganó al azar. Más detalle en <a href="' + url('/como-funciona/') + '">Cómo funciona</a>.'],
    ['¿Qué significa un número atrasado?', 'Que lleva muchos sorteos sin salir. No tiene más posibilidades de salir: las bolas no tienen memoria.'],
    ['¿Cuánto paga cada jugada?', 'Depende de la lotería y de la banca donde juegues. Pregunta antes de jugar y guarda tu recibo.'],
    ['¿Cómo veo lo que salió otro día?', `En el <a href="${url('/resultados/')}">historial por fecha</a> puedes abrir cualquier día guardado y ver todas las loterías.`],
    ['¿Venden boletos o reciben apuestas?', 'No. Este sitio solo informa. No vendemos boletos, no recibimos apuestas y no tenemos relación con ninguna lotería o banca.'],
  ];
  const cuerpo = `${migasGuia('Preguntas frecuentes')}<h1>Preguntas frecuentes sobre la lotería</h1>
${q.map(([a, b]) => `<h2>${esc(a)}</h2><p>${b}</p>`).join('')}
${pieGuia()}`;
  return pagina({ ruta: '/guias/preguntas-frecuentes/', titulo: `Preguntas frecuentes sobre la lotería dominicana | ${NOMBRE_SITIO}`, descripcion: 'Respuestas claras a las preguntas más comunes sobre la lotería dominicana: cuántos números salen, horarios, resultados oficiales y juego responsable.', cuerpo });
}

function paginaSobre() {
  const cuerpo = `<h1>Sobre ${NOMBRE_SITIO}</h1>
<p>${NOMBRE_SITIO} es un proyecto independiente hecho en República Dominicana por un desarrollador dominicano. Empezó como una herramienta personal para llevar el historial de las loterías y hoy lo ponemos al alcance de todos.</p>
<h2>Qué hacemos</h2>
<p>Publicamos los resultados de las loterías y quinielas que se juegan en las bancas dominicanas, los guardamos en un historial y calculamos estadísticas sencillas: qué números han salido más, cuáles menos y cuánto llevan sin salir.</p>
<h2>Qué no hacemos</h2>
<p>No vendemos boletos, no recibimos apuestas, no tenemos relación con ninguna lotería ni banca y no prometemos números ganadores. Nuestro laboratorio probó 12 métodos populares contra datos reales y ninguno le ganó al azar. Por eso nuestra regla es simple: <strong>vendemos claridad, no esperanza</strong>.</p>
<h2>De dónde salen los datos</h2>
<p>Los resultados se toman de fuentes públicas y se publican tal como las dan. Ante cualquier duda, el resultado oficial es el de cada lotería. Si ves un error, avísanos desde <a href="${url('/contacto/')}">Contacto</a>.</p>
<h2>Cómo se financia</h2>
<p>El sitio es gratuito. Más adelante puede mostrar anuncios para cubrir sus costos. Nunca recibirás de nosotros promesas de premios.</p>
${avisoHonesto()}
<p class="leyenda">Solo para mayores de 18 años. Juega con responsabilidad.</p>`;
  return pagina({ ruta: '/sobre-nosotros/', titulo: `Sobre ${NOMBRE_SITIO} | ${NOMBRE_SITIO}`, descripcion: `Quiénes somos y qué hace ${NOMBRE_SITIO}: resultados y estadísticas de la lotería dominicana, sin promesas.`, cuerpo });
}

function paginaContacto() {
  const via = CONTACTO_EMAIL
    ? `<p>Escríbenos a <a href="mailto:${esc(CONTACTO_EMAIL)}">${esc(CONTACTO_EMAIL)}</a>.</p>`
    : `<p>Estamos habilitando nuestro correo de contacto. Vuelve pronto.</p>`;
  const cuerpo = `<h1>Contacto</h1>
<p>¿Viste un resultado equivocado, tienes una sugerencia o una duda sobre el sitio? Cuéntanos.</p>
${via}
<p>Para errores en un resultado, indica la lotería, la fecha y lo que ves en la página, para revisarlo más rápido.</p>
<p class="leyenda">No podemos ayudar con reclamos de premios ni con apuestas: eso se hace directamente con la lotería o con tu banca.</p>`;
  return pagina({ ruta: '/contacto/', titulo: `Contacto | ${NOMBRE_SITIO}`, descripcion: `Cómo contactar a ${NOMBRE_SITIO}: errores en resultados, sugerencias y consultas.`, cuerpo });
}

function paginaTerminos() {
  const cuerpo = `<h1>Términos de uso</h1>
<p>Al usar ${NOMBRE_SITIO} aceptas estos términos.</p>
<h2>Solo información</h2>
<p>Este sitio ofrece resultados y estadísticas de loterías con fines informativos y de entretenimiento. No es una casa de apuestas, no vende boletos y no recibe apuestas. No tiene relación con ninguna lotería, banca o institución de sorteos.</p>
<h2>Resultados</h2>
<p>Los resultados se publican tal como los dan las fuentes y pueden tener errores o retrasos. El resultado oficial es siempre el de cada lotería. No nos hacemos responsables de decisiones tomadas con base en lo que muestra el sitio.</p>
<h2>Estadísticas</h2>
<p>Las estadísticas describen lo que ya pasó y no predicen lo que va a salir. Cada sorteo es independiente. Nada en este sitio garantiza ganancias.</p>
<h2>Mayores de 18 años</h2>
<p>El sitio es solo para mayores de 18 años. Juega con responsabilidad y solo lo que puedas perder.</p>
<h2>Contenido</h2>
<p>El texto, el diseño y los cálculos de este sitio son propios. Puedes citar una parte indicando la fuente y un enlace. No está permitido copiar el sitio completo.</p>
<h2>Cambios</h2>
<p>Podemos actualizar estos términos. La versión vigente es la publicada aquí. Más sobre privacidad en la <a href="${url('/privacidad/')}">política de privacidad</a>.</p>
<p class="leyenda">Última actualización: ${esc(fechaLarga(fechaRD()))}.</p>`;
  return pagina({ ruta: '/terminos/', titulo: `Términos de uso | ${NOMBRE_SITIO}`, descripcion: `Términos de uso de ${NOMBRE_SITIO}: sitio informativo, sin venta de boletos ni apuestas.`, cuerpo });
}

// ── Lectura del día + dato del día ─────────────────────────────────────────
const LECTURAS = [
  { slug: 'numero-atrasado-chance', titulo: '¿Un número atrasado tiene más chance de salir?', resumen: 'No: las bolas no recuerdan lo que pasó en los sorteos anteriores.', cuerpo: `<p>Mucha gente piensa que si un número lleva semanas sin salir, "ya le toca". Esa idea tiene nombre: la falacia del jugador, y es de las creencias más comunes sobre el azar.</p>
<p>No funciona porque cada sorteo es un hecho nuevo. Las bolas no saben qué salió ayer ni hace un mes. Si el 37 llevaba 150 sorteos sin salir, su chance de salir hoy sigue siendo la de siempre: casi 3% en un sorteo de tres números.</p>
<p>Lo que sí pasa es que, con 100 números, siempre hay alguno que lleva mucho tiempo sin aparecer, por pura casualidad. Ver un número atrasado es normal. Esperar que por eso salga, no.</p>
<p>En nuestras páginas verás la lista de "más atrasados" como un dato curioso, no como una pista.</p>` },
  { slug: 'por-que-el-azar-parece-tener-patrones', titulo: 'Por qué el azar parece tener patrones', resumen: 'Las rachas, las repeticiones y las escaleras de números son normales.', cuerpo: `<p>Si lanzas una moneda 20 veces, es muy común ver tramos de 4 o más caras seguidas. A simple vista parece una "racha", pero es lo que hace el azar de verdad.</p>
<p>Con la lotería pasa igual. Ver dos números seguidos como el 12 y el 13, un número que sale dos días seguidos o parejas de números gemelos no significa que haya un truco. Con cientos de resultados cada mes, esas cosas tienen que aparecer.</p>
<p>Nuestro cerebro está hecho para buscar patrones, y muchas veces los encuentra donde no los hay. Por eso es buena idea contrastar lo que "se ve" con lo que el azar esperaría, que es justo lo que hacemos en la página de <a href="${url('/jugadas/')}">Jugadas</a>.</p>` },
  { slug: 'por-que-unos-numeros-no-salen', titulo: 'Con 100 números, siempre hay unos que no salen', resumen: 'En 90 sorteos, lo normal es que unos 6 o 7 números no salgan ni una vez.', cuerpo: `<p>En cada sorteo salen tres números del 00 al 99. En 90 sorteos de una misma lotería, cada número "debería" salir unas 2.7 veces, pero eso es solo el promedio.</p>
<p>En la práctica, el azar reparte desigual. Haciendo la cuenta, lo normal es que unos 6 o 7 números de los 100 no salgan ni una sola vez en esos 90 sorteos, y que alrededor de 2 salgan 7 veces o más.</p>
<p>Por eso, cuando veas en el <a href="${url('/numeros/')}">mapa de números</a> uno en rojo y otro en azul, no es un misterio: es la forma normal en que se ve una lotería honesta. Con muchos más sorteos, las diferencias se van achicando en proporción.</p>` },
  { slug: 'numero-repetido-mismo-sorteo', titulo: '¿Por qué a veces un número sale dos veces en el mismo sorteo?', resumen: 'Pasa en cerca de 3 de cada 100 sorteos, y es normal.', cuerpo: `<p>Seguramente lo has visto: resultados como 34-96-34, donde un número aparece dos veces. ¿Es un error? No.</p>
<p>Cada uno de los tres números del sorteo sale de forma independiente, así que puede repetirse. Haciendo la cuenta, la probabilidad de que los tres sean distintos es 0.99 × 0.98, o sea 97%. Lo contrario, que se repita al menos uno, ocurre en casi 3 de cada 100 sorteos.</p>
<p>Con unos 20 sorteos al día, ver un número repetido dentro de un sorteo cada pocos días es lo esperado. En el <a href="${url('/resultados/')}">historial</a> puedes buscar ejemplos.</p>` },
  { slug: 'como-ponerte-un-limite', titulo: 'Cómo ponerte un límite antes de jugar', resumen: 'Decidir cuánto vas a gastar antes de empezar protege tu bolsillo.', cuerpo: `<p>La lotería es entretenimiento, y como cualquier entretenimiento tiene que tener un tope. Lo más útil es decidirlo antes de jugar, no mientras estás jugando.</p>
<ul><li>Define una cantidad que puedas perder sin que afecte la comida, el alquiler, las cuentas ni a tu familia.</li>
<li>Sepárala del resto del dinero desde el principio.</li>
<li>Cuando se acabe, se acabó. No la repongas y no pidas prestado para seguir.</li>
<li>No intentes recuperar lo perdido apostando más: es el camino más rápido a perder más.</li></ul>
<p>Si ganas, también ayuda decidir de antemano qué parte guardas. Y recuerda que es solo para mayores de 18 años.</p>` },
  { slug: 'cuanto-paga-contra-que-tan-probable', titulo: 'Lo que paga una jugada contra lo probable que es', resumen: 'Si una jugada paga menos de lo que su probabilidad pide, a la larga se pierde.', cuerpo: `<p>Hay una idea sencilla para entender cualquier juego de azar: comparar lo que paga con lo difícil que es ganar.</p>
<p>Un ejemplo con números inventados, solo para explicar: si una jugada tiene 1 chance entre 100 de ganar y pagara 50 veces lo apostado, por cada 100 pesos jugados recibirías en promedio 50. A la larga pierdes la mitad. Para que el juego fuera "justo", tendría que pagar 100 veces.</p>
<p>Por eso la banca y las loterías ganan con el tiempo: pagan menos de lo que la probabilidad pediría. Cuánto paga cada jugada en la vida real depende de la lotería y de la banca, así que pregunta antes de jugar.</p>
<p>No es para asustar a nadie: es para jugar sabiendo que el azar no regala, y que lo que se juega es diversión.</p>` },
  { slug: 'numero-popular-o-numero-raro', titulo: '¿Conviene más jugar un número popular o uno raro?', resumen: 'Depende del juego: en los que el premio se reparte, importa que no lo juegue mucha gente.', cuerpo: `<p>Si una jugada paga un monto fijo por cada peso apostado, no importa si el número es popular o raro: la probabilidad de que salga es la misma.</p>
<p>En cambio, en los juegos donde el premio se reparte entre todos los ganadores, sí hay una diferencia. Si sale una combinación que muchísima gente jugó, el premio se divide en más partes. Por eso, en esos juegos, elegir combinaciones poco comunes (no solo fechas de cumpleaños o números "bonitos") no te hace ganar más seguido, pero sí puede hacer que, si ganas, compartas menos.</p>
<p>Ninguna combinación tiene más chance que otra. Antes de jugar, confirma con tu banca cómo se paga cada juego.</p>` },
  { slug: 'senales-de-que-el-juego-se-te-va-de-las-manos', titulo: 'Señales de que el juego se te está yendo de las manos', resumen: 'Reconocerlas a tiempo ayuda a parar antes de que haga daño.', cuerpo: `<p>Jugar de vez en cuando por diversión es una cosa. Estas señales indican que ya es un problema:</p>
<ul><li>Juegas más dinero o más seguido de lo que habías pensado.</li>
<li>Pides prestado o dejas de pagar algo para poder jugar.</li>
<li>Intentas recuperar lo perdido jugando más.</li>
<li>Escondes a tu familia cuánto juegas o gastas.</li>
<li>Piensas en la lotería casi todo el día, o te pones de mal humor cuando no puedes jugar.</li></ul>
<p>Si te reconoces en alguna, no estás solo y tiene solución. Habla con alguien de confianza y, si puedes, con un profesional de salud mental. Dar el primer paso es lo más difícil, y también lo más importante.</p>` },
  { slug: 'como-leer-el-mapa-de-numeros', titulo: 'Cómo leer el mapa de números de cada lotería', resumen: 'Qué significan los colores, los números chiquitos y el "rango normal".', cuerpo: `<p>En la página de cada lotería verás un mapa con los 100 números del 00 al 99. Cada casilla muestra el número y, abajo, cuántas veces salió en los últimos sorteos.</p>
<p>El color va de azul (salió menos) a rojo (salió más). Pero ojo: el azar nunca reparte parejo, así que siempre habrá azules y rojos. Para eso incluimos el <strong>rango normal</strong>, que marca hasta dónde llega la variación esperada solo por casualidad.</p>
<p>Solo si un número se sale mucho de ese rango vale la pena fijarse, y aun así, con 100 números, unos 5 se salen por pura casualidad. El mapa es para informarte, no para predecir.</p>
<p>Puedes ver el mapa de todas las loterías juntas en la página de <a href="${url('/numeros/')}">Números</a>.</p>` },
  { slug: 'guarda-tu-recibo', titulo: 'Guarda tu recibo y verifica el resultado oficial', resumen: 'Dos hábitos sencillos que te evitan problemas.', cuerpo: `<p>Cuando juegas en una banca, el recibo es tu comprobante. Guárdalo hasta que salga el resultado, y revisa que tenga bien el número, la lotería y el sorteo.</p>
<p>Al verificar si ganaste, usa el resultado oficial de la lotería. Nosotros publicamos los resultados tal como los dan las fuentes, pero pueden tener errores o retrasos, y el que vale es el oficial.</p>
<p>Si tienes dudas sobre un premio o un reclamo, se resuelven con la banca o con la propia lotería. Este sitio no puede ayudar con cobros ni reclamos. Y nunca des tu recibo ni tus datos a personas que te escriban ofreciéndote "ayuda" para cobrar.</p>` },
  { slug: 'suenos-y-numeros-tradicion', titulo: 'Los sueños y los números: una tradición popular', resumen: 'Una costumbre muy viva en la cultura dominicana, aunque no predice nada.', cuerpo: `<p>En la cultura popular dominicana, los sueños y los números de la lotería están muy ligados. Mucha gente despierta, recuerda lo que soñó y lo traduce a un número para jugar. Es una costumbre que se pasa de familia en familia.</p>
<p>Es una tradición bonita y parte de la vida cotidiana, pero no hay ninguna evidencia de que los sueños predigan lo que va a salir. Cada sorteo es independiente de lo que se sueñe, se piense o se desee.</p>
<p>Si disfrutas de la tradición, tómala como lo que es: parte del entretenimiento, y juega solo lo que puedas perder. Por ahora no publicamos listas de "significados", porque no tenemos una fuente confiable para ellas.</p>` },
  { slug: 'que-son-los-numeros-del-dia', titulo: 'Qué son los "números del día" y por qué no son una predicción', resumen: 'Cómo se calculan y cuánto aciertan comparados con el azar.', cuerpo: `<p>En la página de <a href="${url('/jugadas/')}">Jugadas</a> mostramos 5 "números del día". Salen de un cálculo simple: damos más peso a los números que salieron como primer premio en los últimos 30 días, y menos a los de segundo y tercer premio.</p>
<p>Eso describe lo que ya pasó, no lo que va a pasar. Para que se vea con honestidad, publicamos un marcador: cuántos de esos 5 números salieron cada día en alguna lotería, comparado con lo que el azar esperaba.</p>
<p>Como hay unas 20 loterías al día, casi cualquier número aparece en alguna la mitad de los días solo por casualidad. Por eso nos importa más comparar contra el azar que contar aciertos sueltos.</p>
<p>El marcador está ahí para que juzgues tú: si algún día supera al azar de forma clara y sostenida, lo verás. Mientras tanto, es entretenimiento.</p>` },
].concat(require('./lecturas-extra.js')(url));
function lecturaDeHoy() {
  const dia = Math.floor(Date.parse(fechaRD() + 'T00:00:00Z') / 86400000);
  return LECTURAS[((dia % LECTURAS.length) + LECTURAS.length) % LECTURAS.length];
}

function datoDelDia(dias) {
  const hoy = fechaRD();
  const d = [...dias].reverse().find(x => x.fecha < hoy && Object.keys(x.quinielas).length >= 8);
  if (!d) return '';
  const cont = {};
  let dup = null;
  for (const [k, nums] of Object.entries(d.quinielas)) {
    for (const n of new Set(nums)) (cont[n] = cont[n] || []).push(k);
    if (!dup && new Set(nums).size < nums.length) dup = { k, n: nums.find((x, i) => nums.indexOf(x) !== i) };
  }
  const max = Math.max(...Object.values(cont).map(a => a.length));
  const tops = Object.entries(cont).filter(([, a]) => a.length === max).map(([n]) => f2(n));
  const L = Object.keys(d.quinielas).length;
  const rep = max >= 2 ? `El número que más se repitió entre loterías fue el ${tops.slice(0, 3).join(', ')}, en ${max} loterías.` : 'Ningún número se repitió entre loterías.';
  const dupTxt = dup ? ` En ${esc(nombreLoteria(dup.k))} el ${f2(dup.n)} salió dos veces en el mismo sorteo.` : '';
  return `<strong>📊 Dato del día.</strong> Ayer (${esc(fechaLarga(d.fecha))}) se registraron ${L} sorteos. ${rep}${dupTxt} <span class="leyenda">Es solo un dato, no una señal.</span>`;
}

function tarjetaLectura(dias) {
  const l = lecturaDeHoy();
  const dato = datoDelDia(dias);
  return `<h2>📖 Lectura del día</h2>
<div class="tarjeta lectura"><h3><a href="${url(`/lectura/${l.slug}/`)}">${esc(l.titulo)}</a></h3><p class="hora">${esc(l.resumen)}</p><p><a href="${url(`/lectura/${l.slug}/`)}">Leer →</a> · <a href="${url('/lectura/')}">Ver todas las lecturas</a></p></div>
${dato ? `<p class="dato">${dato}</p>` : ''}`;
}

function paginaLecturas() {
  const hoy = lecturaDeHoy();
  const cuerpo = `<section class="hero"><h1>Lecturas cortas sobre la lotería</h1>
<p class="sub">Temas breves y claros sobre el azar, las probabilidades y el juego responsable. La de hoy aparece primero.</p></section>
<div class="rejilla">${[hoy, ...LECTURAS.filter(x => x !== hoy)].map(l => `<a class="tarjeta" href="${url(`/lectura/${l.slug}/`)}"><h3>${esc(l.titulo)}</h3><p class="hora">${esc(l.resumen)}</p></a>`).join('')}</div>
${avisoHonesto()}`;
  return pagina({ ruta: '/lectura/', titulo: `Lecturas cortas sobre la lotería, el azar y el juego responsable | ${NOMBRE_SITIO}`, descripcion: 'Lecturas breves sobre la lotería dominicana: cómo funciona el azar, probabilidades, mitos comunes y juego responsable.', cuerpo });
}

function paginaLectura(l, i) {
  const ant = LECTURAS[(i - 1 + LECTURAS.length) % LECTURAS.length], sig = LECTURAS[(i + 1) % LECTURAS.length];
  const cuerpo = `<p class="migas"><a href="${url('/lectura/')}">Lecturas</a> › ${esc(l.titulo)}</p>
<h1>${esc(l.titulo)}</h1>
${l.cuerpo}
<p class="leyenda">Solo informativo. Mayores de 18 años. Juega con responsabilidad y solo lo que puedas perder.</p>
<p>← <a href="${url(`/lectura/${ant.slug}/`)}">${esc(ant.titulo)}</a><br>→ <a href="${url(`/lectura/${sig.slug}/`)}">${esc(sig.titulo)}</a></p>`;
  return pagina({ ruta: `/lectura/${l.slug}/`, titulo: `${l.titulo} | ${NOMBRE_SITIO}`, descripcion: l.resumen, cuerpo });
}



// 🧪 Backtest del ticket real del demo (hacia atrás, últimos 60 días): Palé con las 10 parejas en cada lotería, Súper con 10 parejas × pares de loterías vecinas por hora
function backtestTicketReal(dias) {
  const hoy = fechaRD(), idxHoy = dias.findIndex(d => d.fecha === hoy), fin = idxHoy >= 0 ? idxHoy : dias.length;
  const PAGO = { '1-2': 1000, '1-3': 1000, '2-3': 100 }, res = {};
  for (const metodo of ['radar', 'anguila']) {
    const ang = metodo === 'anguila', filas = [];
    for (let i = Math.max(ang ? 0 : 10, fin - DIAS_MARCADOR); i < fin; i++) {
      const d = dias[i]; if (Object.keys(d.quinielas || {}).length < 8) continue;
      const top = ang ? picksAnguilaDia(d) : topN(puntajes(dias, i)); if (!top) continue;
      const qp = d.qps || {};
      const ks = Object.keys(qp).filter(k => qp[k] && qp[k].length >= 3).filter(k => { const h = horaClave(k); return !ang || (h != null && h > 12.08); })
        .sort((a, b) => ((horaClave(a) ?? 99) - (horaClave(b) ?? 99)) || (a < b ? -1 : 1));
      if (ks.length < 3) continue;
      const pares = paresDe(top); let cobP = 0, hitsP = 0;
      for (const k of ks) { const nums = qp[k].slice(0, 3); for (const [a, b] of pares) { const pa = nums.indexOf(a), pb = nums.indexOf(b); if (pa < 0 || pb < 0) continue; const p = PAGO[[pa + 1, pb + 1].sort().join('-')] || 0; if (p) { cobP += p; hitsP++; } } }
      const n = ks.length, pl = ks.map((k, j) => [k, ks[(j + 1) % n]]); let hitsS = 0;
      for (const [x, y] of pl) { const u = qp[x][0], v = qp[y][0]; if (u !== v && top.includes(u) && top.includes(v)) hitsS++; }
      // ticket ampliado (solo para comparar): además de la vecina de al lado, cada lotería con la de dos puestos más allá (sin repetir parejas)
      const vistos = new Set(), pl2 = []; for (const st of [1, 2]) for (let j = 0; j < n; j++) { const o = (j + st) % n, key = Math.min(j, o) + '-' + Math.max(j, o); if (o !== j && !vistos.has(key)) { vistos.add(key); pl2.push([ks[j], ks[o]]); } }
      let hitsS2 = 0; for (const [x, y] of pl2) { const u = qp[x][0], v = qp[y][0]; if (u !== v && top.includes(u) && top.includes(v)) hitsS2++; }
      filas.push({ fecha: d.fecha, L: n, costP: pares.length * n, cobP, hitsP, costS: 10 * pl.length, cobS: hitsS * 3000, hitsS, costS2: 10 * pl2.length, cobS2: hitsS2 * 3000, hitsS2, parejasS: pl.length, parejasS2: pl2.length });
    }
    res[metodo] = filas;
  }
  return res;
}
// ¿cuántos días aguanta una banca de B pesos si arranca cualquier día? (con los costos y cobros reales de cada día)
function aguanteBanca(filas, cost, cob, B, horizonte) {
  let vivos = 0, total = 0;
  for (let s = 0; s + horizonte <= filas.length; s++) {
    total++; let b = B, vivo = true;
    for (let j = s; j < s + horizonte; j++) { if (b < filas[j][cost]) { vivo = false; break; } b += filas[j][cob] - filas[j][cost]; }
    if (vivo) vivos++;
  }
  return { vivos, total };
}


// 🎱 Loto 5 (La Primera) SIN la bola extra: ¿se le gana al azar? + prueba de 4 tickets diarios con RD$1,000 (solo análisis, nada se juega)
// ── 🔗 ¿Los números que salen en las quinielas durante el día salen esa noche en el Loto 5 y en el Súper Kino? (backtest honesto) ──
function analisisCruceEspeciales(dias) {
  const horaMin = h => { const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(h || '').trim()); if (!m) return null; return (parseInt(m[1], 10) % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + parseInt(m[2], 10); };
  const hora = Object.fromEntries(LOTERIAS.map(l => [l.clave, horaMin(l.hora)]));
  const juegos = juegosDe(dias), jL5 = juegos.find(x => /loto ?5/i.test(x.nombre)), jK = juegos.find(x => /kino/i.test(x.nombre));
  const porFecha = (j, cant, max, desde) => { const m = new Map(); if (!j) return m; for (const x of j.sorteos) { if (desde && x.fecha < desde) continue; const n = (x.numeros || []).slice(0, cant).map(Number); if (n.length === cant && n.every(v => Number.isInteger(v) && v >= 1 && v <= max) && new Set(n).size === cant) m.set(x.fecha, n); } return m; };
  const JUEGOS = [
    { nombre: 'Loto 5 (La Primera, 7:00 PM)', corte: 19 * 60, R: 38, k: 5, datos: porFecha(jL5, 5, 38) },
    { nombre: 'Súper Kino TV (8:55 PM, 84 bolas)', corte: 20 * 60 + 55, R: 84, k: 20, datos: porFecha(jK, 20, 84, '2026-09-20') }
  ];
  // Resto de los juegos especiales: la hora de corte es la de cada sorteo (los domingos Leidsa sortea más temprano) y el rango sale de las reglas del juego
  const EXTRA_J = [{ nom: 'Loto de Leidsa', ok: n => /^loto$/i.test(n.trim()), k: 6, lo: 1, hi: 40 }, { nom: 'Loto Pool Real', ok: n => /loto ?pool.*real/i.test(n), k: 4, lo: 0, hi: 99 }, { nom: 'Loto Pool Leidsa', ok: n => /loto ?pool/i.test(n) && !/real/i.test(n), k: 5, lo: 1, hi: 31 }, { nom: 'Pega 3 Más', ok: n => /pega ?3/i.test(n), k: 3, lo: 0, hi: 50 }, { nom: 'Mega Chance', ok: n => /mega ?chance/i.test(n), k: 5, lo: 0, hi: 99 }, { nom: 'Quemaito', ok: n => /quemaito/i.test(n), k: 1, lo: 0, hi: 99 }];
  for (const e of EXTRA_J) {
    const j = juegos.find(x => e.ok(String(x.nombre || ''))); if (!j) continue;
    const datos = new Map(), cortes = new Map();
    for (const x of j.sorteos) { const n = (x.numeros || []).slice(0, e.k).map(Number); const c = horaMin(x.o && x.o.hora) ?? horaMin(j.hora); if (c == null || n.length !== e.k || !n.every(v => Number.isInteger(v) && v >= e.lo && v <= e.hi) || new Set(n).size !== e.k) continue; datos.set(x.fecha, n); cortes.set(x.fecha, c); }
    JUEGOS.push({ nombre: e.nom, cortes, lo: e.lo, hi: e.hi, R: e.hi - e.lo + 1, k: e.k, datos });
  }
  const idx = new Map(dias.map((d, i) => [d.fecha, i]));
  const Phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; };
  const US_DIA = ['florida_d', 'new_york_t'], US_TODAS = ['florida_d', 'new_york_t', 'florida_n', 'new_york_n'];
  const logs = [], filas = [];
  const conjuntos = {
    'Los 1.os premios de las quinielas de hoy (antes del sorteo)': (d, corte) => { const o = new Set(); for (const [k, n] of Object.entries(d.quinielas)) if (hora[k] != null && hora[k] < corte) o.add(n[0]); return o; },
    'Los 3 números (1.º, 2.º y 3.º) de las quinielas de hoy': (d, corte) => { const o = new Set(); for (const [k, n] of Object.entries(d.quinielas)) if (hora[k] != null && hora[k] < corte) n.forEach(v => o.add(v)); return o; },
    'Los que se repitieron hoy en 2 o más loterías': (d, corte) => { const c = {}; for (const [k, n] of Object.entries(d.quinielas)) if (hora[k] != null && hora[k] < corte) new Set(n).forEach(v => { c[v] = (c[v] || 0) + 1; }); return new Set(Object.keys(c).filter(v => c[v] >= 2).map(Number)); },
    'Los 3 números de las quinielas de ayer': (d, corte, i) => { const o = new Set(); const a = dias[i - 1]; if (!a) return o; for (const n of Object.values(a.quinielas)) n.forEach(v => o.add(v)); return o; },
    'Solo EE. UU. de hoy: los 3 números de Florida Día y New York Tarde': (d, corte) => { const o = new Set(); for (const k of US_DIA) { const n = d.quinielas[k]; if (n && hora[k] != null && hora[k] < corte) n.forEach(v => o.add(v)); } return o; },
    'Solo EE. UU. de hoy: los 1.os premios de Florida Día y New York Tarde': (d, corte) => { const o = new Set(); for (const k of US_DIA) { const n = d.quinielas[k]; if (n && hora[k] != null && hora[k] < corte) o.add(n[0]); } return o; },
    'Método Anguila: los 5 números de las 12:05 PM (de las Anguila de la mañana)': (d) => { const pts = new Map(); let n = 0; for (const [h, v] of Object.entries(d.angH || {})) { if (+h >= 12 || !v || v.length < 3) continue; n++; v.slice(0, 3).forEach((x, i) => pts.set(Number(x), (pts.get(Number(x)) || 0) + [60, 8, 4][i])); } if (n < 3) return new Set(); return new Set([...pts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(x => x[0])); },
    'Los 3 números de las Anguila de la mañana (antes de las 12:00)': (d) => { const o = new Set(); for (const [h, v] of Object.entries(d.angH || {})) if (+h < 12 && v) v.slice(0, 3).forEach(x => o.add(Number(x))); return o; },
    'Solo EE. UU. de ayer: los 3 números de Florida y New York (día y noche)': (d, corte, i) => { const o = new Set(); const a = dias[i - 1]; if (!a) return o; for (const k of US_TODAS) { const n = a.quinielas[k]; if (n) n.forEach(v => o.add(v)); } return o; }
  };
  for (const J of JUEGOS) {
    for (const [nom, f] of Object.entries(conjuntos)) {
      let H = 0, M = 0, E = 0, V = 0, n = 0, diasConHit = 0, esperaDias = 0;
      for (const [fecha, sale] of J.datos) {
        const i = idx.get(fecha); if (i === undefined) continue;
        const d = dias[i], S = [...f(d, J.cortes ? J.cortes.get(fecha) : J.corte, i)].filter(v => v >= (J.lo ?? 1) && v <= (J.hi ?? J.R)), m = S.length;
        if (!m) continue;
        const h = S.filter(v => sale.includes(v)).length, p = m / J.R;
        H += h; M += m; E += J.k * p; V += J.k * p * (1 - p) * (J.R - J.k) / (J.R - 1); n++; if (h > 0) diasConHit++;
        esperaDias += 1 - (m >= J.R - J.k + 1 ? 0 : (() => { let q = 1; for (let t = 0; t < J.k; t++) q *= (J.R - m - t) / (J.R - t); return q; })());
      }
      if (n < 20) { logs.push(`${J.nombre} · ${nom}: solo ${n} días`); continue; }
      const z = (H - E) / Math.sqrt(V), pz = 2 * (1 - Phi(Math.abs(z)));
      filas.push({ juego: J.nombre, conjunto: nom, n, H, E, tasa: 100 * H / M, tasaEsp: 100 * J.k / J.R, dh: 100 * diasConHit / n, dhEsp: 100 * esperaDias / n, z, pz });
      logs.push(`${J.nombre} · ${nom}: ${n} días, aciertos ${H} vs ${E.toFixed(1)} esperados (z ${z.toFixed(2)}, p ${pz.toFixed(3)}) · de cada 100 números que salieron, ${(100 * H / M).toFixed(1)} salieron en el sorteo (azar ${(100 * J.k / J.R).toFixed(1)}) · días con al menos 1: ${(100 * diasConHit / n).toFixed(0)}% (azar ${(100 * esperaDias / n).toFixed(0)}%)`);
    }
  }
  if (!filas.length) return { html: '', logs: logs.length ? logs : ['sin datos suficientes'] };
  const umbral = 0.05 / filas.length, hallazgos = filas.filter(r => r.pz < umbral).length; let zCrit = 2; while (2 * (1 - Phi(zCrit)) > umbral && zCrit < 6) zCrit += 0.01;
  const html = `<h2>🔗 ¿Los números que salen en el día salen en el Loto 5, el Súper Kino y los demás juegos especiales?</h2>
<p>Para cada día juntamos los números que ya habían salido en las quinielas <strong>antes</strong> del sorteo (solo las loterías que sortean antes) y miramos cuántos de ellos salieron esa noche. Lo comparamos con lo que pasaría por puro azar (cuentas exactas, sin simulación).</p>
<div class="tabla"><table><tr><th>Sorteo</th><th>Números que miramos</th><th>Días</th><th>Aciertos</th><th>Esperado por azar</th><th>De cada 100 números, salen</th><th>Días con al menos 1</th><th>z</th></tr>
${filas.map(r => `<tr><td>${esc(r.juego)}</td><td>${esc(r.conjunto)}</td><td>${r.n}</td><td>${r.H}</td><td>${r.E.toFixed(1)}</td><td>${r.tasa.toFixed(1)} <small class="leyenda">(azar ${r.tasaEsp.toFixed(1)})</small></td><td>${r.dh.toFixed(0)}% <small class="leyenda">(azar ${r.dhEsp.toFixed(0)}%)</small></td><td>${r.z.toFixed(2)}</td></tr>`).join('\n')}
</table></div>
<p class="leyenda">Como se miran ${filas.length} combinaciones a la vez, solo contaría un resultado con z mayor a unos ${zCrit.toFixed(1)} (o menor a −${zCrit.toFixed(1)}). ${hallazgos ? `<strong>${hallazgos} combinación(es) lo pasaron: hay que vigilarlas hacia adelante.</strong>` : '<strong>Ninguna lo pasa: los números del día no ayudan a adivinar los juegos especiales.</strong>'}</p>`;
  return { html, logs };
}

// 🧪 ¿Dónde salen los Súper Palé? (solo log). Para cada método, cuenta los súper palé del ticket (5 números, todas las parejas de loterías con 1ra)
// por lotería, contra lo que daría el azar, y prueba hacia adelante si jugar solo unas pocas loterías (elegidas con la primera parte de los datos) mejora algo en la segunda parte.
function dondeSuper(dias, metodo) {
  const out = [], ang = metodo === 'anguila', P1 = 20 / 9900;
  const dd = [];
  for (let i = ang ? 0 : 30; i < dias.length; i++) {
    const d = dias[i]; if (Object.keys(d.quinielas).length < 8) continue;
    const top = ang ? picksAnguilaDia(d) : topN(puntajes(dias, i)); if (!top) continue;
    const qp = desdeCorte(d.qps, metodo), prim = {};
    for (const [k, n] of Object.entries(qp)) if (n && n.length >= 3) prim[k] = n[0];
    const ks = Object.keys(prim); if (ks.length < 4) continue;
    const T = new Set(top), hits = [];
    for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < ks.length; b++) { const u = prim[ks[a]], v = prim[ks[b]]; if (u !== v && T.has(u) && T.has(v)) hits.push([ks[a], ks[b]]); }
    dd.push({ fecha: d.fecha, ks, hits });
  }
  if (dd.length < 40) return [`[DONDE-SUPER ${metodo}] pocos días (${dd.length})`];
  const por = {}; const aj = k => (por[k] = por[k] || { k, n: 0, h: 0, e: 0 });
  for (const x of dd) for (const k of x.ks) { const r = aj(k); r.n++; r.e += (x.ks.length - 1) * P1; }
  for (const x of dd) for (const [a, b] of x.hits) { aj(a).h++; aj(b).h++; }
  const nom = k => nombreLoteria(k).replace(/ \(.*\)/, '');
  const filas = Object.values(por).filter(r => r.n >= 40).map(r => ({ ...r, z: (r.h - r.e) / Math.sqrt(r.e || 1) })).sort((p, q) => q.z - p.z);
  const totH = dd.reduce((s, x) => s + x.hits.length, 0), totE = dd.reduce((s, x) => s + x.ks.length * (x.ks.length - 1) / 2 * P1, 0);
  out.push(`[DONDE-SUPER ${metodo}] ${dd.length} días (${dd[0].fecha} → ${dd[dd.length - 1].fecha}) · súper palés ${totH} vs ${totE.toFixed(1)} esperados por azar · días con al menos uno ${(100 * dd.filter(x => x.hits.length).length / dd.length).toFixed(0)}%`);
  out.push(`[DONDE-SUPER ${metodo}] más aciertos que el azar: ` + filas.slice(0, 6).map(r => `${nom(r.k)} ${r.h} vs ${r.e.toFixed(1)} (z ${r.z.toFixed(1)})`).join(' · '));
  out.push(`[DONDE-SUPER ${metodo}] menos aciertos que el azar: ` + filas.slice(-4).reverse().map(r => `${nom(r.k)} ${r.h} vs ${r.e.toFixed(1)} (z ${r.z.toFixed(1)})`).join(' · '));
  const zMax = filas.length ? filas[0].z : 0;
  out.push(`[DONDE-SUPER ${metodo}] ${filas.length} loterías comparadas: la mejor llega a z ${zMax.toFixed(2)} (con tantas comparaciones, por azar se llega a z 2 a 3 sin que signifique algo)`);
  // Hacia adelante: elegir las N loterías con más súper palés en el primer 60% de los días y jugar solo parejas entre ellas en el 40% restante
  const corte = Math.floor(dd.length * 0.6), ent = dd.slice(0, corte), pru = dd.slice(corte);
  const cnt = {}; for (const x of ent) for (const [a, b] of x.hits) { cnt[a] = (cnt[a] || 0) + 1; cnt[b] = (cnt[b] || 0) + 1; }
  const rank = Object.keys(cnt).sort((p, q) => cnt[q] - cnt[p]);
  const eval_ = (set, dias2) => { let jug = 0, cob = 0, hh = 0; const S = new Set(set); for (const x of dias2) { const ks = x.ks.filter(k => S.has(k)); jug += ks.length * (ks.length - 1) / 2 * 10; for (const [a, b] of x.hits) if (S.has(a) && S.has(b)) { cob += 3000; hh++; } } return { jug, cob, hh }; };
  for (const N of [4, 6, 8, 12]) {
    const set = rank.slice(0, N), e = eval_(set, ent), t = eval_(set, pru);
    // referencia: el azar con ese mismo gasto devuelve cerca de 60%
    out.push(`[DONDE-SUPER ${metodo}] N=${N} (${set.map(nom).join(', ')}): primer 60% devolvió ${e.jug ? Math.round(100 * e.cob / e.jug) : 0}% (${e.hh} súper palés) · segundo 40% (prueba) jugó RD$${t.jug.toLocaleString('en-US')} cobró RD$${t.cob.toLocaleString('en-US')} → devolvió ${t.jug ? Math.round(100 * t.cob / t.jug) : 0}% (${t.hh} súper palés)`);
  }
  const todas = x => x.ks, tt = pru.reduce((s, x) => s + x.ks.length * (x.ks.length - 1) / 2 * 10, 0), tc = pru.reduce((s, x) => s + x.hits.length * 3000, 0);
  out.push(`[DONDE-SUPER ${metodo}] referencia, jugando todas las loterías en el segundo 40%: jugó RD$${tt.toLocaleString('en-US')} cobró RD$${tc.toLocaleString('en-US')} → devolvió ${tt ? Math.round(100 * tc / tt) : 0}%`);
  return out;
}

// 🧪 Backtest privado (solo log): ticket extra del Súper Kino "números del día" con la regla exacta del bot (quinielas de antes de las 8:15 PM, 10 números)
function backtestKinoDia(dias) {
  const horaMin = h => { const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(h || '').trim()); if (!m) return null; return (parseInt(m[1], 10) % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + parseInt(m[2], 10); };
  const hora = Object.fromEntries(LOTERIAS.map(l => [l.clave, horaMin(l.hora)]));
  const jK = juegosDe(dias).find(x => /kino/i.test(x.nombre));
  if (!jK) return ['no hay datos de Kino'];
  const R = 84, K = 20, PICK = 10, CORTE = 20 * 60 + 15, COSTO = 25;
  const premio = h => ({ 0: 80, 5: 60, 6: 300, 7: 1000, 8: 10000, 9: 150000, 10: 25000000 }[h] || 0);
  const sorteo = new Map();
  for (const x of jK.sorteos) { if (x.fecha < '2026-09-20') continue; const n = (x.numeros || []).slice(0, K).map(Number); if (n.length === K && n.every(v => Number.isInteger(v) && v >= 1 && v <= R)) sorteo.set(x.fecha, n); }
  const idx = new Map(dias.map((d, i) => [d.fecha, i]));
  const ticket = (d, modo) => {
    const cuenta = {}, primeros = [];
    const ks = Object.keys(d.quinielas).filter(k => hora[k] != null && hora[k] < CORTE).sort((a, b) => hora[a] - hora[b]);
    for (const k of ks) { const n = d.quinielas[k].slice(0, 3).map(Number); if (n.length < 3) continue; n.forEach(v => { if (v >= 1 && v <= R) cuenta[v] = (cuenta[v] || 0) + 1; }); if (n[0] >= 1 && n[0] <= R && !primeros.includes(n[0])) primeros.push(n[0]); }
    const resto = Object.keys(cuenta).map(Number).filter(v => !primeros.includes(v));
    const ord = a => a.map((v, i) => ({ v, i })).sort((x, y) => (cuenta[y.v] - cuenta[x.v]) || (x.i - y.i)).map(x => x.v);
    const todos = modo === 'cuenta' ? ord(Object.keys(cuenta).map(Number)) : [...ord(primeros), ...ord(resto)];
    return todos.length < PICK ? null : todos.slice(0, PICK);
  };
  const logs = [];
  // esperado por azar de una línea de 10 (hipergeométrica)
  const C = (n, k) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return r; };
  const ph = h => C(K, h) * C(R - K, PICK - h) / C(R, PICK);
  const esp = Array.from({ length: PICK + 1 }, (_, h) => h).reduce((a, h) => a + h * ph(h), 0);
  const rtpAzar = Array.from({ length: PICK + 1 }, (_, h) => premio(h) * ph(h)).reduce((a, b) => a + b, 0) / COSTO;
  const rtpAzarSin = Array.from({ length: PICK + 1 }, (_, h) => h === 10 ? 0 : premio(h) * ph(h)).reduce((a, b) => a + b, 0) / COSTO;
  const varH = PICK * (K / R) * (1 - K / R) * (R - PICK) / (R - 1);
  const rng = mulberry32(20261212);
  for (const modo of ['regla', 'cuenta']) {
    const filas = [];
    for (const [fecha, sale] of sorteo) { const i = idx.get(fecha); if (i === undefined) continue; const t = ticket(dias[i], modo); if (!t) continue; filas.push({ fecha, h: t.filter(v => sale.includes(v)).length, sale }); }
    const n = filas.length; if (n < 20) { logs.push(`[${modo}] solo ${n} días`); continue; }
    const H = filas.reduce((a, f) => a + f.h, 0), z = (H - n * esp) / Math.sqrt(n * varH);
    const cobrado = filas.reduce((a, f) => a + premio(f.h), 0), rtp = cobrado / (n * COSTO), rtpSin = filas.reduce((a, f) => a + (f.h === 10 ? 0 : premio(f.h)), 0) / (n * COSTO);
    const dist = Array(PICK + 1).fill(0); filas.forEach(f => dist[f.h]++);
    // nulo: barajar los sorteos entre días (300) y reaplicar los mismos tickets
    const sales = filas.map(f => f.sale); let mayorH = 0, mayorR = 0; const nullH = [], nullR = [];
    const tk = filas.map(f => ticket(dias[idx.get(f.fecha)], modo));
    for (let s = 0; s < 300; s++) { const a = sales.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } let h2 = 0, c2 = 0; for (let i = 0; i < n; i++) { const h = tk[i].filter(v => a[i].includes(v)).length; h2 += h; c2 += premio(h); } nullH.push(h2); nullR.push(c2 / (n * COSTO)); if (h2 >= H) mayorH++; if (c2 / (n * COSTO) >= rtp) mayorR++; }
    const mean = a => a.reduce((x, y) => x + y, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
    logs.push(`[${modo}] ${n} días ${filas[0].fecha}→${filas[n - 1].fecha} · aciertos ${H} (prom ${(H / n).toFixed(2)}/10) vs azar ${(n * esp).toFixed(1)} (prom ${esp.toFixed(2)}) z ${z.toFixed(2)} · barajado: ${mean(nullH).toFixed(1)}±${sd(nullH).toFixed(1)}, ${mayorH}/300 ≥ real · retorno ${(100 * rtp).toFixed(0)}% (sin jackpot ${(100 * rtpSin).toFixed(0)}%) vs azar teórico ${(100 * rtpAzar).toFixed(0)}% (sin jackpot ${(100 * rtpAzarSin).toFixed(0)}%), barajado ${(100 * mean(nullR)).toFixed(0)}±${(100 * sd(nullR)).toFixed(0)}%, ${mayorR}/300 ≥ real · distribución de aciertos 0..10: ${dist.join(',')} · días con 5+: ${dist.slice(5).reduce((a, b) => a + b, 0)} (azar ${(100 * Array.from({ length: 6 }, (_, i) => ph(i + 5)).reduce((a, b) => a + b, 0)).toFixed(1)}%)`);
  }
  return logs;
}
// 🔬 Loto 5 (La Primera): batería NUEVA de pruebas (solo registro). Cada prueba compara contra el puro azar; se corrige por el número de pruebas.
function loto5Nuevos(dias) {
  const j = juegosDe(dias).find(x => /loto ?5/i.test(x.nombre)); if (!j) return ['sin datos'];
  const filas = [], seen = new Set();
  for (const x of j.sorteos) { const raw = (x.numeros || []).slice(0, 5).map(Number); if (raw.length === 5 && raw.every(v => Number.isInteger(v) && v >= 1 && v <= 38) && new Set(raw).size === 5 && !seen.has(x.fecha)) { seen.add(x.fecha); filas.push({ f: x.fecha, raw, s: raw.slice().sort((a, b) => a - b) }); } }
  filas.sort((a, b) => a.f.localeCompare(b.f));
  const N = filas.length, S = filas.map(r => r.s), out = [], pruebas = [];
  if (N < 60) return ['solo ' + N + ' sorteos'];
  const Phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; };
  const rng = mulberry32(20261231), f1 = (v, d = 2) => Number(v).toFixed(d);
  const sortAzar = () => { const a = []; while (a.length < 5) { const n = 1 + Math.floor(rng() * 38); if (!a.includes(n)) a.push(n); } return a.sort((a, b) => a - b); };
  const reg = (nombre, z, extra = '') => { pruebas.push({ nombre, z }); out.push(`${nombre}: z ${f1(z)} ${extra}`); };
  const E1 = 25 / 38, V1 = 5 * (5 / 38) * (33 / 38) * (33 / 37);
  // 1) repeticiones a distancia L (1..14 sorteos)
  for (let L = 1; L <= 14; L++) { let t = 0, c = 0; for (let i = L; i < N; i++) { t += S[i].filter(n => S[i - L].includes(n)).length; c++; } reg('repetidos a ' + L + ' sorteos', (t / c - E1) / Math.sqrt(V1 / c), `(${f1(t / c, 3)} vs ${f1(E1, 3)})`); }
  // 2) simulación del azar para suma, rango, impares, bajos, décadas
  const R = 20000, simSum = [], simRan = [], simOdd = [], simLow = [];
  for (let r = 0; r < R; r++) { const a = sortAzar(); simSum.push(a.reduce((x, y) => x + y, 0)); simRan.push(a[4] - a[0]); simOdd.push(a.filter(n => n % 2).length); simLow.push(a.filter(n => n <= 19).length); }
  const mv = arr => { const m = arr.reduce((a, b) => a + b, 0) / arr.length, v = arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length; return [m, v]; };
  const medias = (nom, arr, fn) => { const [m, v] = mv(arr), obs = S.reduce((a, s) => a + fn(s), 0) / N; reg(nom, (obs - m) / Math.sqrt(v / N), `(${f1(obs, 2)} vs ${f1(m, 2)})`); };
  medias('suma de los 5', simSum, s => s.reduce((a, b) => a + b, 0)); medias('rango (mayor - menor)', simRan, s => s[4] - s[0]); medias('cuántos impares', simOdd, s => s.filter(n => n % 2).length); medias('cuántos bajos (1-19)', simLow, s => s.filter(n => n <= 19).length);
  // 3) décadas (conteo por tramo)
  for (const [a, b] of [[1, 10], [11, 20], [21, 30], [31, 38]]) { const sz = b - a + 1, p = sz / 38, obs = S.reduce((t, s) => t + s.filter(n => n >= a && n <= b).length, 0), E = N * 5 * p, V = N * 5 * p * (1 - p) * (38 - 5) / 37; reg(`tramo ${a}-${b}`, (obs - E) / Math.sqrt(V), `(${obs} vs ${f1(E, 1)})`); }
  // 4) parejas: ¿alguna pareja se repite más que por azar? (máximo contra simulación)
  const maxPar = arr => { const c = new Map(); let m = 0; arr.forEach(s => { for (let i = 0; i < 5; i++) for (let k = i + 1; k < 5; k++) { const key = s[i] * 100 + s[k], v = (c.get(key) || 0) + 1; c.set(key, v); if (v > m) m = v; } }); return m; };
  const obsMax = maxPar(S); let mayores = 0; const SIMS = 400; for (let r = 0; r < SIMS; r++) { const sim = Array.from({ length: N }, sortAzar); if (maxPar(sim) >= obsMax) mayores++; }
  const pPar = (mayores + 1) / (SIMS + 1); reg('pareja más repetida', Math.sqrt(2) * erfinvAprox(Math.max(-0.999, Math.min(0.999, 1 - 2 * pPar))), `(máx ${obsMax} veces; p=${f1(pPar, 3)} contra azar)`);
  // 5) día de la semana: suma media por día
  const dow = filas.map(r => new Date(r.f + 'T12:00:00Z').getUTCDay()), [mS, vS] = mv(simSum);
  for (let d = 0; d < 7; d++) { const idx = filas.map((r, i) => i).filter(i => dow[i] === d); if (idx.length < 15) continue; const obs = idx.reduce((a, i) => a + S[i].reduce((x, y) => x + y, 0), 0) / idx.length; reg('suma en día ' + ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d], (obs - mS) / Math.sqrt(vS / idx.length), `(n=${idx.length}, ${f1(obs, 1)} vs ${f1(mS, 1)})`); }
  // 6) posición en el orden de salida (solo si el orden guardado no es siempre ascendente)
  const ordenado = filas.every(r => r.raw.every((v, i, a) => i === 0 || a[i - 1] < v));
  if (!ordenado) for (let p = 0; p < 5; p++) { const obs = filas.reduce((a, r) => a + r.raw[p], 0) / N; reg('bola n.º ' + (p + 1) + ' en el orden de salida', (obs - 19.5) / (Math.sqrt((38 * 38 - 1) / 12) / Math.sqrt(N)), `(${f1(obs, 2)} vs 19.50)`); } else out.push('orden de salida: los datos vienen ordenados de menor a mayor, no se puede probar');
  // 7) riesgo por «atraso»: probabilidad de salir según cuántos sorteos llevaba sin salir
  const ult = Array(39).fill(-1), cub = [[0, 0], [1, 2], [3, 5], [6, 9], [10, 15], [16, 999]], tr = cub.map(() => 0), ac = cub.map(() => 0);
  for (let i = 0; i < N; i++) { for (let n = 1; n <= 38; n++) { if (ult[n] < 0) continue; const g = i - 1 - ult[n], b = cub.findIndex(([lo, hi]) => g >= lo && g <= hi); tr[b]++; if (S[i].includes(n)) ac[b]++; } S[i].forEach(n => { ult[n] = i; }); }
  cub.forEach(([lo, hi], b) => { const p = 5 / 38, z = (ac[b] - tr[b] * p) / Math.sqrt(tr[b] * p * (1 - p)); reg(`salir tras ${lo}${hi === 999 ? '+' : '-' + hi} sorteos sin salir`, z, `(${ac[b]} de ${tr[b]} = ${f1(100 * ac[b] / tr[b], 2)}% vs ${f1(100 * p, 2)}%)`); });
  // 8) autocorrelación de la suma
  const sums = S.map(s => s.reduce((a, b) => a + b, 0)), m = sums.reduce((a, b) => a + b, 0) / N; let num = 0, den = 0; for (let i = 0; i < N; i++) { den += (sums[i] - m) ** 2; if (i) num += (sums[i] - m) * (sums[i - 1] - m); } reg('autocorrelación de la suma (1 sorteo)', num / den * Math.sqrt(N));
  const K = pruebas.length, zCrit = (() => { let lo = 0, hi = 6; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; (2 * (1 - Phi(mid)) > 0.05 / K ? lo = mid : hi = mid); } return hi; })();
  const top = pruebas.slice().sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 6).map(x => `${x.nombre} (z ${f1(x.z)})`).join(' · ');
  return [`${N} sorteos ${filas[0].f} → ${filas[N - 1].f} · ${K} pruebas · umbral corregido z=${f1(zCrit)} · las 6 más fuertes: ${top}`, ...out];
}
// aproximación de la inversa de erf (para convertir un p en z)
function erfinvAprox(x) { const a = 0.147, ln = Math.log(1 - x * x), t = 2 / (Math.PI * a) + ln / 2; return Math.sign(x) * Math.sqrt(Math.sqrt(t * t - ln / a) - t); }

function analisisLoto5(dias) {
  const j = juegosDe(dias).find(x => /loto ?5/i.test(x.nombre));
  if (!j) return { html: '', logs: ['no hay datos de Loto 5'] };
  const porFecha = new Map();
  for (const x of j.sorteos) { const n = (x.numeros || []).slice(0, 5).map(Number); if (n.length === 5 && n.every(v => Number.isInteger(v) && v >= 1 && v <= 38) && new Set(n).size === 5) porFecha.set(x.fecha, n.slice().sort((a, b) => a - b)); }
  const fechas = [...porFecha.keys()].sort(), S = fechas.map(f => porFecha.get(f)), N = S.length;
  if (N < 40) return { html: `<h2>🎱 Loto 5 (La Primera)</h2><p>Solo hay ${N} sorteos guardados y hacen falta al menos 40 para analizarlo.</p>`, logs: [`solo ${N} sorteos`] };
  const logs = [], rdm = n => 'RD$' + Math.round(n).toLocaleString('en-US'), f1 = (v, d = 2) => Number(v).toFixed(d);
  const Phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; };
  const COSTO = 20, premio = k => (k === 2 ? 20 : k === 3 ? 100 : k === 4 ? 5000 : k === 5 ? 3000000 : 0);
  const C = [237336, 204600, 54560, 5280, 165, 1], TOT = 501942; // formas de acertar 0..5 de un ticket contra un sorteo (de 501,942)
  const rtp = C.reduce((a, c, k) => a + premio(k) * c / TOT, 0) / COSTO, rtpSin = C.reduce((a, c, k) => a + (k === 5 ? 0 : premio(k) * c / TOT), 0) / COSTO, p2 = (C[2] + C[3] + C[4] + C[5]) / TOT;
  const E1 = 25 / 38, V1 = 5 * (5 / 38) * (33 / 38) * (33 / 37); // aciertos esperados y varianza de un ticket contra un sorteo
  const rng = mulberry32(20261210);
  const sortAzar = () => { const a = []; while (a.length < 5) { const n = 1 + Math.floor(rng() * 38); if (!a.includes(n)) a.push(n); } return a; };
  // 1) ¿las 38 bolas salen parejo?
  const cnt = Array(39).fill(0); S.forEach(s => s.forEach(n => cnt[n]++));
  const esp = N * 5 / 38; let chi = 0; for (let n = 1; n <= 38; n++) chi += (cnt[n] - esp) ** 2 / esp;
  const kk = 37, pChi = 1 - Phi((Math.cbrt(chi / kk) - (1 - 2 / (9 * kk))) / Math.sqrt(2 / (9 * kk)));
  // 2) ¿se repiten números de un sorteo al siguiente?
  let rep = 0; for (let i = 1; i < N; i++) rep += S[i].filter(n => S[i - 1].includes(n)).length;
  const repM = rep / (N - 1), zRep = (repM - E1) / Math.sqrt(V1 / (N - 1));
  // 3) suma de los 5 números y números seguidos (n, n+1)
  const sumM = S.reduce((a, s) => a + s.reduce((x, y) => x + y, 0), 0) / N, zSum = (sumM - 97.5) / (23.16 / Math.sqrt(N));
  const adj = s => { let c = 0; for (let i = 1; i < 5; i++) if (s[i] - s[i - 1] === 1) c++; return c; };
  const sim = Array.from({ length: 20000 }, () => adj(sortAzar().sort((a, b) => a - b))), adjE = sim.reduce((a, b) => a + b, 0) / sim.length, adjV = sim.reduce((a, b) => a + (b - adjE) ** 2, 0) / sim.length;
  const adjM = S.reduce((a, s) => a + adj(s), 0) / N, zAdj = (adjM - adjE) / Math.sqrt(adjV / N);
  logs.push(`${N} sorteos ${fechas[0]} → ${fechas[N - 1]} · uniformidad chi2=${f1(chi, 1)} (37 gl) p=${f1(pChi, 3)} · repetidos de un sorteo al otro ${f1(repM, 3)} vs ${f1(E1, 3)} (z ${f1(zRep)}) · suma ${f1(sumM, 1)} vs 97.5 (z ${f1(zSum)}) · seguidos ${f1(adjM, 3)} vs ${f1(adjE, 3)} (z ${f1(zAdj)})`);
  // 4) métodos hacia adelante: solo mira sorteos anteriores a cada día
  const nums = Array.from({ length: 38 }, (_, i) => i + 1);
  const mejor5 = (score) => { const r = new Map(nums.map(n => [n, rng()])); return nums.slice().sort((a, b) => score(b) - score(a) || r.get(a) - r.get(b)).slice(0, 5).sort((a, b) => a - b); };
  const frec = (i, w) => { const c = Array(39).fill(0); for (let t = Math.max(0, i - w); t < i; t++) S[t].forEach(n => c[n]++); return c; };
  const atras = i => { const g = Array(39).fill(i); for (let t = 0; t < i; t++) S[t].forEach(n => { g[n] = i - 1 - t; }); return g; };
  const MET = [
    ['Calientes de 10 sorteos', i => { const c = frec(i, 10); return mejor5(n => c[n]); }],
    ['Calientes de 30 sorteos', i => { const c = frec(i, 30); return mejor5(n => c[n]); }],
    ['Fríos de 10 sorteos', i => { const c = frec(i, 10); return mejor5(n => -c[n]); }],
    ['Atrasados (más sorteos sin salir)', i => { const g = atras(i); return mejor5(n => g[n]); }],
    ['Terminación de ayer', i => { const d = Array(10).fill(0); S[i - 1].forEach(n => d[n % 10]++); const m = d.indexOf(Math.max(...d)), c = frec(i, 30); return mejor5(n => (n % 10 === m ? 100 : 0) + c[n]); }],
    ['Los 5 de ayer (repetir)', i => S[i - 1].slice()],
  ];
  const I0 = 30, nd = N - I0, res = [];
  for (const [nombre, fn] of MET) {
    const h = [], tk = [];
    for (let i = I0; i < N; i++) { const t = fn(i); tk.push(t); h.push(t.filter(n => S[i].includes(n)).length); }
    const media = h.reduce((a, b) => a + b, 0) / nd, z = (media - E1) / Math.sqrt(V1 / nd), cob = h.reduce((a, k) => a + premio(k), 0), cobSin = h.reduce((a, k) => a + (k === 5 ? 0 : premio(k)), 0);
    res.push({ nombre, h, tk, media, z, r2: h.filter(k => k >= 2).length / nd, cob, cobSin, jug: nd * COSTO, c3: h.filter(k => k === 3).length, c4: h.filter(k => k >= 4).length });
    logs.push(`método ${nombre}: ${nd} sorteos, aciertos ${f1(media, 3)} vs ${f1(E1, 3)} (z ${f1(z)}) · ≥2 aciertos ${f1(100 * h.filter(k => k >= 2).length / nd, 1)}% vs ${f1(100 * p2, 1)}% · jugado ${rdm(nd * COSTO)} cobrado ${rdm(cob)} → devolvió ${f1(100 * cob / (nd * COSTO), 0)}% (azar ${f1(100 * rtp, 0)}% con el premio mayor, ${f1(100 * rtpSin, 0)}% sin él)`);
  }
  // 5) prueba de 4 tickets al día con RD$1,000 de fondo (los 4 métodos que ya están en el laboratorio)
  const Q = [0, 2, 3, 4].map(k => res[k]), COSTO_DIA = 4 * COSTO, FONDO = 1000;
  const dia = i => Q.reduce((a, m) => a + premio(m.h[i - I0]), 0);
  const corre = (cobros, dias_) => { let f = FONDO; for (let d = 0; d < dias_; d++) { if (f < COSTO_DIA) return { vivo: false, f }; f += cobros[d] - COSTO_DIA; } return { vivo: true, f }; };
  const real = H => { let v = 0, t = 0, fin = []; for (let s = 0; s + H <= nd; s++) { const c = []; for (let d = 0; d < H; d++) c.push(dia(I0 + s + d)); const r = corre(c, H); t++; if (r.vivo) v++; fin.push(r.f); } fin.sort((a, b) => a - b); return { vivos: v, total: t, med: fin[Math.floor(fin.length / 2)] || 0 }; };
  const mc = H => { const R = 20000; let v = 0, g = 0; const fin = []; for (let r = 0; r < R; r++) { const c = []; for (let d = 0; d < H; d++) { const s = sortAzar(); let q = 0; for (let t = 0; t < 4; t++) q += premio(sortAzar().filter(n => s.includes(n)).length); c.push(q); } const o = corre(c, H); if (o.vivo) v++; if (o.f > FONDO) g++; fin.push(o.f); } fin.sort((a, b) => a - b); return { vivos: v / R, gana: g / R, med: fin[R >> 1], p10: fin[Math.floor(R * .1)], p90: fin[Math.floor(R * .9)] }; };
  const filas = [15, 30].map(H => ({ H, real: real(H), azar: mc(H) }));
  filas.forEach(x => logs.push(`4 tickets/día, fondo ${rdm(FONDO)}, ${x.H} días · con datos reales: banca viva en ${x.real.vivos} de ${x.real.total} arranques (mediana final ${rdm(x.real.med)}) · simulando azar: viva ${f1(100 * x.azar.vivos, 0)}%, termina arriba de ${rdm(FONDO)} el ${f1(100 * x.azar.gana, 0)}% (mediana ${rdm(x.azar.med)}, 10%→${rdm(x.azar.p10)}, 90%→${rdm(x.azar.p90)})`));
  const tabM = `<div class="tabla"><table><tr><th>Método (mira solo sorteos anteriores)</th><th>Aciertos por sorteo</th><th>≥2 aciertos</th><th>Jugado</th><th>Cobrado</th><th>Devolvió</th></tr>${res.map(m => `<tr><td>${esc(m.nombre)}</td><td>${f1(m.media, 3)}<br><small class="leyenda">azar ${f1(E1, 3)} · z ${f1(m.z)}</small></td><td>${f1(100 * m.r2, 1)}%<br><small class="leyenda">azar ${f1(100 * p2, 1)}%</small></td><td>${rdm(m.jug)}</td><td>${rdm(m.cob)}</td><td><strong>${f1(100 * m.cob / m.jug, 0)}%</strong></td></tr>`).join('')}</table></div>`;
  const tabF = `<div class="tabla"><table><tr><th>Fondo RD$1,000 · 4 tickets al día (RD$80)</th><th>Banca viva con datos reales</th><th>Banca viva si fuera puro azar</th><th>Termina arriba de RD$1,000 (azar)</th><th>Fondo al final (azar: 10% / mitad / 90%)</th></tr>${filas.map(x => `<tr><td>${x.H} días</td><td>${x.real.vivos} de ${x.real.total} arranques<br><small class="leyenda">mediana final ${rdm(x.real.med)}</small></td><td>${f1(100 * x.azar.vivos, 0)}%</td><td>${f1(100 * x.azar.gana, 0)}%</td><td>${rdm(x.azar.p10)} / ${rdm(x.azar.med)} / ${rdm(x.azar.p90)}</td></tr>`).join('')}</table></div>`;
  const html = `<h2>🎱 Loto 5 de La Primera (sin la bola extra del Loto 5+)</h2>
<p>Ticket de RD$${COSTO} con 5 números del 01 al 38. Pagos que publican los portales de resultados (confirmar en la banca): 5 aciertos RD$3,000,000 · 4 aciertos RD$5,000 · 3 aciertos RD$100 · 2 aciertos RD$20 (te devuelven el ticket). Sin la bola extra, un ticket al azar devuelve en promedio unos <strong>${f1(100 * rtpSin, 0)} de cada 100 pesos</strong> sin contar el premio mayor (${f1(100 * rtp, 0)} contando el de RD$3 millones, que se reparte si hay varios ganadores) y acierta 2 o más números el ${f1(100 * p2, 1)}% de las veces.</p>
<p><strong>${N} sorteos</strong> guardados (${esc(fechaCorta(fechas[0]))} → ${esc(fechaCorta(fechas[N - 1]))}). ¿Salen parejo las 38 bolas? chi-cuadrado ${f1(chi, 1)}, p = ${f1(pChi, 2)} (${pChi < 0.05 ? 'raro' : 'normal para el azar'}). ¿Se repiten números de un sorteo al siguiente? ${f1(repM, 2)} por sorteo contra ${f1(E1, 2)} esperados (z ${f1(zRep)}). Suma de los 5 números: ${f1(sumM, 1)} contra 97.5 esperado (z ${f1(zSum)}). Números seguidos: ${f1(adjM, 2)} contra ${f1(adjE, 2)} (z ${f1(zAdj)}).</p>
<p>Seis métodos probados hacia adelante en ${nd} sorteos. Con 6 pruebas a la vez, algún z de ±2 sale solo por casualidad: para creerle a uno haría falta z mayor a 2.6.</p>${tabM}
<p>Prueba de dinero con los 4 métodos que ya están en el laboratorio (calientes 10, fríos 10, atrasados y terminación de ayer): 4 tickets de RD$${COSTO} al día, RD$${COSTO_DIA} diarios.</p>${tabF}
<p class="leyenda">Es un cálculo con datos ya conocidos y una simulación del puro azar. No es una promesa: casi todo el "retorno" teórico del juego viene del premio mayor de RD$3 millones, que casi nunca cae. En la práctica, si ningún método le gana al azar, lo normal es perder cerca de tres cuartas partes de lo jugado.</p>`;
  return { html, logs };
}

// 🔺 Página «Jugadas 3»: torneo demo de 60 días con 3 números (datos de la tabla tickets: origen j3-demo y j3-recarga)
const J3_DESDE = '2026-12-13';
const J3_LOT = ['florida_d', 'gana_mas', 'new_york_t', 'suerte_t2', 'laprimera_n', 'loteka', 'leidsa', 'nacional'];
const J3_MET = [['calientes', '🔥 Calientes de las 8', 'Método propio de Jugadas 3: los 3 que más salieron en esas 8 loterías en 30 días'], ['radar', '📡 Radar', 'Los 3 primeros números del Radar del día (Jugadas)'], ['anguila', '🅰️ Anguila', 'Los 3 primeros del método Anguila (Jugadas 2, salen a las 12:05 PM)'], ['azar', '🎲 Azar (control)', 'Tres números al azar: es la vara contra la que se mide todo']];
const J3_JG = [['pale', 'Palé', 24], ['super', 'Súper Palé', 24], ['tripleta', 'Tripleta', 8]];
async function leerTicketsJ3() {
  if (DEMO) {
    const f = [], met = ['radar', 'anguila', 'calientes', 'azar'], nums = { radar: '12,34,56', anguila: '07,34,81', calientes: '05,19,63', azar: '22,40,77' };
    for (const fecha of ['2026-12-13', '2026-12-14', '2026-12-15']) for (const m of met) for (const [jg] of J3_JG) f.push({ origen: 'j3-demo', fecha, metodo: `${m}|${jg}|${J3_LOT.join(',')}`, numeros: nums[m].replace(/\b0/g, ''), revisado: fecha < '2026-12-15', aciertos: fecha === '2026-12-14' && m === 'radar' && jg === 'pale' ? 1 : 0, pago: fecha === '2026-12-14' && m === 'radar' && jg === 'pale' ? 1000 : 0 });
    f.push({ origen: 'j3-recarga', fecha: '2026-12-15', metodo: 'azar|tripleta', numeros: '-', revisado: true, pago: 1000 });
    return f;
  }
  const out = [];
  for (let off = 0; off < 100000; off += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?origen=in.(j3-demo,j3-recarga)&fecha=gte.${J3_DESDE}&select=id,origen,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=1000&offset=${off}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    if (!r.ok) throw new Error('tickets j3 HTTP ' + r.status);
    const j = await r.json(); out.push(...j); if (j.length < 1000) break;
  }
  return out;
}
// Simulación hacia atrás de Jugadas 3: los mismos 4 boletos y las mismas 8 loterías fijas, con resultados ya conocidos (cada boleto usa solo datos anteriores al día)
function j3AzarSitio(fecha) { // mismo boleto de control que arma el bot para una fecha
  let h = 2166136261; for (const c of 'j3-' + fecha) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822519) ^ Math.imul(h ^ (h >>> 13), 3266489917); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  const x = new Set(); while (x.size < 3) x.add(Math.floor(rnd() * 100)); return [...x].sort((a, b) => a - b);
}
function simularJ3(diasBase, N = 60) {
  const dias = diasAmpliados(diasBase), hoy = fechaRD();
  const comb2 = a => [[a[0], a[1]], [a[0], a[2]], [a[1], a[2]]];
  const PP = { '0-1': 1000, '0-2': 1000, '1-2': 100 };
  const pagar = (p, res) => { // → { pale, super, trip } cobrado
    let pale = 0, sup = 0, trip = 0; const ks = J3_LOT, pr = comb2(p);
    for (const k of ks) { for (const [a, b] of pr) { const ia = res[k].indexOf(a), ib = res[k].indexOf(b); if (ia >= 0 && ib >= 0 && ia !== ib) pale += PP[[ia, ib].sort().join('-')] || 0; } const m = p.filter(x => res[k].includes(x)).length; if (m === 3) trip += 20000; else if (m === 2) trip += 100; }
    ks.forEach((k, i) => { const k2 = ks[(i + 1) % ks.length]; for (const [a, b] of pr) if ((res[k][0] === a && res[k2][0] === b) || (res[k][0] === b && res[k2][0] === a)) sup += 3000; });
    return { pale, sup, trip };
  };
  const out = [];
  for (let i = 10; i < dias.length; i++) {
    const d = dias[i]; if (d.fecha >= hoy) continue;
    const res = {}; for (const k of J3_LOT) { const n = d.qps && d.qps[k]; if (n && n.length >= 3) res[k] = n.slice(0, 3).map(Number); }
    if (Object.keys(res).length < J3_LOT.length) continue;
    const hs = Object.keys(d.angH || {}).map(Number).filter(h => h < 12); if (hs.length < 3) continue;
    const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, j) => pts.set(n, (pts.get(n) || 0) + (PESOS[j] || 0))));
    const ang = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
    const rad = topN(puntajes(dias, i)).slice(0, 3);
    const cnt = Array(100).fill(0); let nd = 0; for (let j = Math.max(0, i - 30); j < i; j++) { let alguno = false; for (const k of J3_LOT) { const n = dias[j].qps && dias[j].qps[k]; if (n && n.length >= 3) { alguno = true; n.slice(0, 3).forEach(x => { cnt[+x]++; }); } } if (alguno) nd++; }
    if (ang.length < 3 || rad.length < 3 || nd < 10) continue;
    const cal = cnt.map((c, n) => ({ n, c })).sort((a, b) => b.c - a.c || a.n - b.n).slice(0, 3).map(x => x.n);
    const picks = { calientes: cal, radar: rad, anguila: ang, azar: j3AzarSitio(d.fecha) }, por = {};
    for (const m of Object.keys(picks)) { const r = pagar(picks[m], res); por[m] = { jug: 56, cob: r.pale + r.sup + r.trip, pale: r.pale, sup: r.sup, trip: r.trip }; }
    out.push({ fecha: d.fecha, por });
  }
  return out.slice(-N);
}
// 🔬 Laboratorio de métodos propios de Jugadas 3 (solo registro privado): ¿algún método de 3 números le gana a la suerte pura en las 8 loterías fijas?
function laboratorioJ3(diasBase) {
  const dias = diasAmpliados(diasBase), hoy = fechaRD(), ks = J3_LOT;
  let sem = 777; const rnd = () => { sem |= 0; sem = (sem + 0x6D2B79F5) | 0; let t = Math.imul(sem ^ (sem >>> 15), 1 | sem); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const comb2 = a => [[a[0], a[1]], [a[0], a[2]], [a[1], a[2]]], PP = { '0-1': 1000, '0-2': 1000, '1-2': 100 };
  const pagar = (p, res) => { let c = 0; const pr = comb2(p);
    for (const k of ks) { const r = res[k]; for (const [a, b] of pr) { const ia = r.indexOf(a), ib = r.indexOf(b); if (ia >= 0 && ib >= 0 && ia !== ib) c += PP[[ia, ib].sort().join('-')] || 0; } const m = p.filter(x => r.includes(x)).length; if (m === 3) c += 20000; else if (m === 2) c += 100; }
    ks.forEach((k, i) => { const r2 = res[ks[(i + 1) % ks.length]]; for (const [a, b] of pr) if ((res[k][0] === a && r2[0] === b) || (res[k][0] === b && r2[0] === a)) c += 3000; });
    return c; };
  const R = []; // días completos: resultados de las 8 + índice en `dias`
  for (let i = 0; i < dias.length; i++) { const d = dias[i]; if (d.fecha >= hoy) continue; const res = {}; let ok = true; for (const k of ks) { const n = d.qps && d.qps[k]; if (n && n.length >= 3) res[k] = n.slice(0, 3).map(Number); else ok = false; } if (ok) R.push({ i, fecha: d.fecha, res }); }
  const top3 = (arr, asc) => arr.map((v, n) => ({ n, v })).sort((a, b) => (asc ? a.v - b.v : b.v - a.v) || a.n - b.n).slice(0, 3).map(x => x.n);
  const ventana = (i, w) => dias.slice(Math.max(0, i - w), i).filter(d => d.qps && ks.every(k => d.qps[k] && d.qps[k].length >= 3));
  const frec = (i, w, pesos) => { const c = Array(100).fill(0); ventana(i, w).forEach(d => ks.forEach(k => d.qps[k].slice(0, 3).forEach((x, j) => { c[+x] += pesos[j]; }))); return c; };
  const METODOS = {
    'Calientes 10 días': i => top3(frec(i, 10, [1, 1, 1])),
    'Calientes 30 días': i => top3(frec(i, 30, [1, 1, 1])),
    'Calientes 60 días': i => top3(frec(i, 60, [1, 1, 1])),
    'Pesos 60/8/4 (30 días)': i => top3(frec(i, 30, [60, 8, 4])),
    'Solo 1ros premios (60 días)': i => top3(frec(i, 60, [1, 0, 0])),
    'Fríos (30 días)': i => top3(frec(i, 30, [1, 1, 1]), true),
    'Atrasados': i => { const u = Array(100).fill(-1); dias.slice(Math.max(0, i - 200), i).forEach((d, j) => { if (d.qps) ks.forEach(k => d.qps[k] && d.qps[k].slice(0, 3).forEach(x => { u[+x] = j; })); }); return top3(u, true); },
    'Los de ayer (1ros premios)': i => { const d = dias[i - 1], o = []; if (d && d.qps) for (const k of ks) { const n = d.qps[k]; if (n && n.length >= 3 && !o.includes(+n[0])) o.push(+n[0]); } for (let x = 0; o.length < 3 && x < 100; x++) if (!o.includes(x)) o.push(x); return o.slice(0, 3); },
    'Radar (Jugadas)': i => topN(puntajes(dias, i)).slice(0, 3),
    'Anguila (Jugadas 2)': i => { const d = dias[i], hs = Object.keys(d.angH || {}).map(Number).filter(h => h < 12); if (hs.length < 3) return null; const pts = new Map(); hs.forEach(h => d.angH[h].forEach((n, j) => pts.set(n, (pts.get(n) || 0) + (PESOS[j] || 0)))); const t = [...pts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]); return t.length === 3 ? t : null; },
    'Azar (control)': i => j3AzarSitio(dias[i].fecha),
  };
  const out = [];
  const nombres = Object.keys(METODOS), picks = {}; nombres.forEach(m => { picks[m] = R.map(r => (r.i >= 70 ? METODOS[m](r.i) : null)); });
  const idxOK = R.map((r, j) => nombres.every(m => picks[m][j] && picks[m][j].length === 3)); const dd = R.filter((_, j) => idxOK[j]);
  if (dd.length < 60) return [`[LAB3] solo ${dd.length} días completos, no alcanza`];
  const P = {}; nombres.forEach(m => { P[m] = picks[m].filter((_, j) => idxOK[j]); });
  const real = {}; nombres.forEach(m => { real[m] = dd.reduce((a, r, j) => a + pagar(P[m][j], r.res), 0); });
  const jug = dd.length * 56, SIMS = 300, nulo = {}; nombres.forEach(m => { nulo[m] = []; });
  for (let s = 0; s < SIMS; s++) {
    const bar = dd.map(r => ({ res: {} })), per = {};
    for (const k of ks) { const arr = dd.map(r => r.res[k]); for (let a = arr.length - 1; a > 0; a--) { const b = Math.floor(rnd() * (a + 1)); [arr[a], arr[b]] = [arr[b], arr[a]]; } arr.forEach((v, j) => { bar[j].res[k] = v; }); }
    nombres.forEach(m => { nulo[m].push(dd.reduce((a, r, j) => a + pagar(P[m][j], bar[j].res), 0) / jug); });
  }
  out.push(`[LAB3] ${dd.length} días (${dd[0].fecha} → ${dd[dd.length - 1].fecha}) · 8 loterías fijas · 3 números · Palé+Súper+Tripleta · jugado RD$${jug} por método · ${SIMS} simulaciones de suerte pura`);
  for (const m of nombres) { const arr = nulo[m], med = arr.reduce((a, b) => a + b, 0) / SIMS, sd = Math.sqrt(arr.reduce((a, b) => a + (b - med) ** 2, 0) / SIMS), ret = real[m] / jug, srt = arr.slice().sort((a, b) => a - b); out.push(`[LAB3] ${m}: cobrado RD$${real[m]} (vuelve ${(100 * ret).toFixed(0)}%) · suerte pura ${(100 * med).toFixed(0)}% ± ${(100 * sd).toFixed(0)} (95% de las veces menos de ${(100 * srt[Math.floor(0.95 * (SIMS - 1))]).toFixed(0)}%) · la suerte lo iguala o supera en ${arr.filter(x => x >= ret).length} de ${SIMS}`); }
  return out;
}

// 🔺 Jugadas 3: bloque de un método con el mismo formato de Jugadas / Jugadas 2 (números, palés, súper palé y tripleta de hoy)
const J3_COL = { calientes: '#fb923c', radar: '#38bdf8', anguila: '#a78bfa', azar: '#9ca3af' };
const J3_CSS = `<style>
.j3-dia{display:flex;flex-wrap:wrap;gap:14px;align-items:center;background:linear-gradient(135deg,rgba(56,189,248,.12),rgba(167,139,250,.12));border:1px solid #35508a;border-radius:16px;padding:16px 18px;margin:14px 0}
.j3-dia .gran{font-size:2.1rem;font-weight:900;line-height:1;background:linear-gradient(90deg,#38bdf8,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent}
.j3-dia .barra{flex:1 1 180px;min-width:160px}.j3-dia .barra i{display:block;height:9px;border-radius:9px;background:#16223d;overflow:hidden}.j3-dia .barra i b{display:block;height:100%;background:linear-gradient(90deg,#38bdf8,#a78bfa);border-radius:9px}
.j3-dia small{color:var(--suave)}
.j3-leyenda{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.j3-leyenda span{display:inline-flex;align-items:center;gap:6px;font-size:.82rem;border:1px solid var(--borde);border-radius:999px;padding:4px 11px;background:var(--panel2)}.j3-leyenda i{width:10px;height:10px;border-radius:50%;display:inline-block}
.j3-linea{display:flex;gap:10px;overflow-x:auto;padding:6px 2px 14px;scroll-snap-type:x proximity;-webkit-overflow-scrolling:touch}
.j3-lot{flex:1 0 118px;scroll-snap-align:start;background:var(--panel2);border:1px solid var(--borde);border-radius:14px;padding:10px 10px 12px;text-align:center}
.j3-lot .h{font-size:.74rem;color:var(--suave);font-weight:700;letter-spacing:.02em}.j3-lot .n{font-size:.86rem;font-weight:800;margin:2px 0 8px;min-height:2.2em;line-height:1.1}
.j3-lot.listo{border-color:#35508a;background:linear-gradient(180deg,rgba(53,80,138,.35),rgba(22,34,61,.6))}
.j3-lot.pega{border-color:#34d399;box-shadow:0 0 16px rgba(52,211,153,.35)}
.j3-lot .pen{font-size:.8rem;color:var(--suave);padding:8px 0}
.j3-lot .tres{display:flex;justify-content:center;gap:5px}
.j3-lot .mn{position:relative;display:inline-grid;place-items:center;width:2.15em;height:2.15em;border-radius:50%;background:#16223d;border:1px solid #35508a;font-weight:800;font-size:.82rem}
.j3-lot .mn.si{background:radial-gradient(circle at 32% 28%,#6ee7b7,#059669);border-color:#34d399;color:#03150e}
.j3-lot .pts{display:flex;justify-content:center;gap:2px;margin-top:3px;min-height:7px}.j3-lot .pts i{width:6px;height:6px;border-radius:50%;display:inline-block}
.j3-grid{display:grid;gap:16px;grid-template-columns:1fr;margin:14px 0}@media(min-width:760px){.j3-grid{grid-template-columns:1fr 1fr}}
.j3-card{--c:#38bdf8;position:relative;background:linear-gradient(180deg,rgba(22,34,61,.9),rgba(11,17,32,.95));border:1px solid color-mix(in srgb,var(--c) 45%,#1c2a4a);border-radius:18px;padding:16px 16px 14px;overflow:hidden;box-shadow:0 10px 30px -14px color-mix(in srgb,var(--c) 70%,transparent)}
.j3-card::before{content:"";position:absolute;inset:0 0 auto 0;height:4px;background:var(--c)}
.j3-card.ok{box-shadow:0 0 0 1px #34d399,0 12px 34px -12px rgba(52,211,153,.55)}
.j3-card h3{margin:2px 0 2px;font-size:1.08rem}.j3-card .d{color:var(--suave);font-size:.8rem;margin:0 0 12px;line-height:1.35}
.j3-card .ins{float:right;font-size:.72rem;font-weight:800;border-radius:999px;padding:3px 10px;background:color-mix(in srgb,var(--c) 22%,transparent);color:var(--c);border:1px solid color-mix(in srgb,var(--c) 55%,transparent)}
.j3-card .ins.v{background:rgba(52,211,153,.2);color:#6ee7b7;border-color:#34d399}
.j3-tres{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:6px 0 12px}
.j3-tres div{text-align:center}.j3-tres .bola{width:3.5em;height:3.5em;font-size:1.3rem;box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 30%,transparent)}
.j3-tres .bola.ya{box-shadow:0 0 18px rgba(52,211,153,.55)}
.j3-tres small{display:block;margin-top:6px;font-size:.72rem;color:var(--suave);line-height:1.25}.j3-tres small b{color:#6ee7b7}
.j3-juegos{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:6px}
.j3-juegos div{text-align:center;border:1px solid var(--borde);border-radius:12px;padding:8px 4px;background:rgba(255,255,255,.02)}
.j3-juegos b{display:block;font-size:1.25rem;line-height:1.1}.j3-juegos small{font-size:.7rem;color:var(--suave)}
.j3-juegos div.v{border-color:#34d399;background:rgba(52,211,153,.12)}.j3-juegos div.v b{color:#6ee7b7}
.j3-card .pales{margin:12px 0 2px}.j3-card .det{font-size:.8rem;color:var(--suave);margin:8px 0 0;line-height:1.4}.j3-card .det strong{color:#6ee7b7}
.j3-marc{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));margin:12px 0}
.j3-m{--c:#38bdf8;background:var(--panel2);border:1px solid color-mix(in srgb,var(--c) 40%,#1c2a4a);border-radius:16px;padding:14px;border-top:4px solid var(--c)}
.j3-m .t{font-weight:800;font-size:.95rem}.j3-m .pc{font-size:2rem;font-weight:900;line-height:1.1;color:var(--c);margin:6px 0 2px}
.j3-m .bar{position:relative;height:10px;border-radius:10px;background:#16223d;margin:8px 0 6px}.j3-m .bar b{display:block;height:100%;border-radius:10px;background:var(--c)}.j3-m .bar u{position:absolute;top:-4px;bottom:-4px;width:2px;background:#e5e7eb;text-decoration:none}
.j3-m small{color:var(--suave);display:block;line-height:1.4}.j3-m .bal.p{color:#6ee7b7;font-weight:800}.j3-m .bal.n{color:#fca5a5;font-weight:800}
@media(max-width:560px){.j3-tres .bola{width:3.2em;height:3.2em;font-size:1.2rem}.j3-linea{display:grid;grid-template-columns:repeat(2,1fr);overflow:visible}.j3-lot{flex-basis:auto}}
</style>`;
function j3Panel(m, nom, desc, nums, cl, dHoy) {
  if (!nums) return '';
  const col = J3_COL[m] || '#38bdf8';
  const corto = k => (((LOTERIAS.find(l => l.clave === k) || {}).nombre) || k).replace(/ \(.*\)/, '');
  const q = k => ((dHoy && dHoy.quinielas && dHoy.quinielas[k]) || []).slice(0, 3).map(Number);
  const res = cl.map(k => ({ k, r: q(k) })).filter(x => x.r.length === 3);
  const picks = nums.map(n => ({ n, yaSalio: res.filter(x => x.r.includes(n)).map(x => corto(x.k)) }));
  const salidos = picks.filter(x => x.yaSalio.length).length;
  const bolasHtml = picks.map(x => `<div>${bola(f2(x.n), x.yaSalio.length ? ' ya' : '')}<small>${x.yaSalio.length ? `<b>✅ Salió</b><br>${x.yaSalio.map(esc).join(', ')}` : '⏳ pendiente'}</small></div>`).join('');
  const parejas = [[0, 1], [0, 2], [1, 2]].map(([i, j]) => ({ p: [nums[i], nums[j]], salio: res.filter(x => x.r.includes(nums[i]) && x.r.includes(nums[j])).map(x => corto(x.k)) }));
  const pal = parejas.filter(x => x.salio.length);
  const sup = [];
  for (let i = 0; i < cl.length; i++) {
    const a = res.find(x => x.k === cl[i]), b = res.find(x => x.k === cl[(i + 1) % cl.length]);
    if (!a || !b || a.k === b.k) continue;
    for (const [x, y] of [[nums[0], nums[1]], [nums[0], nums[2]], [nums[1], nums[2]]]) {
      if (a.r[0] === x && b.r[0] === y) sup.push({ x, y, a: a.k, b: b.k });
      else if (a.r[0] === y && b.r[0] === x) sup.push({ x: y, y: x, a: a.k, b: b.k });
    }
  }
  const trip = res.map(x => ({ k: x.k, n: nums.filter(v => x.r.includes(v)).length })).filter(x => x.n >= 2);
  const jg = (n, t, ok) => `<div${ok ? ' class="v"' : ''}><b>${ok ? '✅ ' : ''}${n}</b><small>${t}</small></div>`;
  const detalle = [
    pal.length ? `🎲 Palé: ${pal.map(x => `<strong>${f2(x.p[0])}-${f2(x.p[1])}</strong> en ${x.salio.map(esc).join(', ')}`).join(' · ')}` : '',
    sup.length ? `🔗 Súper Palé: ${sup.map(z => `<strong>${f2(z.x)}·${f2(z.y)}</strong> (${esc(corto(z.a))} + ${esc(corto(z.b))})`).join(' · ')}` : '',
    trip.length ? `🔺 Tripleta: ${trip.map(z => `<strong>${z.n === 3 ? 'completa' : '2 de 3'}</strong> en ${esc(corto(z.k))}`).join(' · ')}` : ''].filter(Boolean);
  const hit = salidos || pal.length || sup.length || trip.length;
  return `<div class="j3-card${pal.length || sup.length || trip.length ? ' ok' : ''}" style="--c:${col}">
<span class="ins${salidos ? ' v' : ''}">${salidos} de 3 salieron</span>
<h3>${esc(nom)}</h3><p class="d">${esc(desc)}</p>
<div class="j3-tres">${bolasHtml}</div>
<div class="j3-juegos">${jg(pal.length, 'Palé', pal.length)}${jg(sup.length, 'Súper Palé', sup.length)}${jg(trip.length, 'Tripleta', trip.length)}</div>
<div class="pales">${palFichas(parejas, picks)}</div>
<p class="det">${detalle.length ? detalle.join('<br>') : (res.length ? 'Todavía no ha cobrado nada hoy.' : 'Esperando el primer sorteo (Florida Día, 2:00 PM).')}</p></div>`;
}

function paginaJugadas3(tk, dias) {
  const rd = n => 'RD$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const signo = n => (n >= 0 ? '+' : '−') + rd(Math.abs(n));
  const costo = (jg, n) => (jg === 'pale' ? 3 * n : jg === 'super' ? 3 * (n >= 3 ? n : n === 2 ? 1 : 0) : n);
  const nombreLot = k => ((LOTERIAS.find(l => l.clave === k) || {}).nombre) || k;
  const horaLot = k => ((LOTERIAS.find(l => l.clave === k) || {}).hora) || '';
  const B = {}; for (const [m] of J3_MET) for (const [jg] of J3_JG) B[m + '|' + jg] = { m, jg, jug: 0, cob: 0, rec: 0, nrec: 0, n: 0 };
  const dia = {}; // fecha → método → { jug, cob, pend }
  for (const f of tk) {
    if (f.origen === 'j3-recarga') { const x = B[f.metodo]; if (x) { x.rec += Number(f.pago) || 0; x.nrec++; } continue; }
    const [m, jg, cl] = String(f.metodo).split('|'), x = B[m + '|' + jg]; if (!x) continue;
    const c = costo(jg, String(cl || '').split(',').filter(Boolean).length), p = Number(f.pago) || 0;
    x.jug += c; x.cob += p; x.n++;
    const d = ((dia[f.fecha] = dia[f.fecha] || {})[m] = dia[f.fecha][m] || { jug: 0, cob: 0, pend: 0 }); d.jug += c; d.cob += p; if (!f.revisado) d.pend++;
  }
  const fechas = Object.keys(dia).sort(), ultima = fechas[fechas.length - 1];
  const tot = m => J3_JG.reduce((a, [jg]) => { const x = B[m + '|' + jg]; return { jug: a.jug + x.jug, cob: a.cob + x.cob, rec: a.rec + x.rec, nrec: a.nrec + x.nrec }; }, { jug: 0, cob: 0, rec: 0, nrec: 0 });
  let hoyHtml = '<p>Todavía no hay boletos: el primer día es el <strong>13 de diciembre</strong>, a las 12:05 PM.</p>';
  if (ultima) {
    const filas = tk.filter(f => f.origen === 'j3-demo' && f.fecha === ultima);
    const nums = m => { const f = filas.find(x => String(x.metodo).startsWith(m + '|pale|')); return f ? String(f.numeros).split(',').map(Number) : null; };
    const cl = (filas[0] ? String(filas[0].metodo).split('|')[2].split(',') : J3_LOT);
    const dHoy = dias.find(d => d.fecha === ultima) || null;
    const pk = Object.fromEntries(J3_MET.map(([m]) => [m, nums(m) || []]));
    const corto = k => nombreLot(k).replace(/ \(.*\)/, '');
    const q3 = k => ((dHoy && dHoy.quinielas && dHoy.quinielas[k]) || []).slice(0, 3).map(Number);
    const linea = cl.map(k => {
      const r = q3(k), listo = r.length === 3, pega = listo && J3_MET.some(([m]) => pk[m].filter(n => r.includes(n)).length >= 2);
      const tres = listo ? r.map(n => { const ms = J3_MET.filter(([m]) => pk[m].includes(n)); return `<div><span class="mn${ms.length ? ' si' : ''}">${f2(n)}</span><div class="pts">${ms.map(([m]) => `<i style="background:${J3_COL[m]}"></i>`).join('')}</div></div>`; }).join('') : '';
      return `<div class="j3-lot${listo ? ' listo' : ''}${pega ? ' pega' : ''}"><div class="h">${esc(horaLot(k))}</div><div class="n">${esc(corto(k))}</div>${listo ? `<div class="tres">${tres}</div>` : '<div class="pen">⏳ pendiente</div>'}</div>`;
    }).join('');
    const salidas = cl.filter(k => q3(k).length === 3).length;
    hoyHtml = `<p>Boletos del <strong>${esc(fechaMini(ultima))}</strong>. Cada método juega los mismos 3 números en Palé, Súper Palé y Tripleta.</p>
<h3 style="margin-top:6px">🕒 Las 8 loterías del ${esc(fechaMini(ultima))} <small class="leyenda">${salidas} de 8 ya salieron · el punto de color dice qué método tenía ese número</small></h3>
<div class="j3-linea">${linea}</div>
<div class="j3-leyenda">${J3_MET.map(([m, nom]) => `<span><i style="background:${J3_COL[m]}"></i>${esc(nom)}</span>`).join('')}</div>
<div class="j3-grid">${J3_MET.map(([m, nom, desc]) => j3Panel(m, nom, desc, nums(m), cl, dHoy)).join('')}</div>`;
  }
  const marcador = J3_MET.map(([m, nom]) => { const t = tot(m), dj = fechas.filter(f => dia[f][m]).length; return `<tr${m === 'azar' ? ' class="azar"' : ''}><td>${esc(nom)}</td><td>${dj}</td><td>${rd(t.jug)}</td><td>${rd(t.cob)}</td><td><strong>${t.jug ? Math.round(100 * t.cob / t.jug) + '%' : '—'}</strong></td><td>${signo(t.cob - t.jug)}</td></tr>`; }).join('');
  const bancos = J3_MET.flatMap(([m, nom]) => J3_JG.map(([jg, njg]) => { const x = B[m + '|' + jg], saldo = 1000 + x.rec - x.jug + x.cob; return `<tr><td>${esc(nom)} · ${esc(njg)}</td><td>${rd(x.jug)}</td><td>${rd(x.cob)}</td><td>${rd(saldo)}</td><td>${x.nrec ? x.nrec + (x.nrec === 1 ? ' recarga' : ' recargas') : '—'}</td></tr>`; })).join('');
  const porDia = fechas.slice().reverse().slice(0, 14).map(f => `<tr><td>${esc(fechaMini(f))}</td>${J3_MET.map(([m]) => { const d = dia[f][m]; return `<td>${d ? (d.pend ? '<small class="leyenda">pendiente</small>' : signo(d.cob - d.jug)) : '—'}</td>`; }).join('')}</tr>`).join('');
  let simHtml = '';
  try {
    const sim = simularJ3(dias, 60);
    if (sim.length >= 20) {
      const rdn = n => 'RD$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
      const sg = n => (n >= 0 ? '+' : '−') + rdn(Math.abs(n));
      const tot = {}; for (const [m] of J3_MET) tot[m] = sim.reduce((a, x) => ({ jug: a.jug + x.por[m].jug, cob: a.cob + x.por[m].cob, pale: a.pale + x.por[m].pale, sup: a.sup + x.por[m].sup, trip: a.trip + x.por[m].trip, dc: a.dc + (x.por[m].cob > 0 ? 1 : 0) }), { jug: 0, cob: 0, pale: 0, sup: 0, trip: 0, dc: 0 });
      for (const [m] of J3_MET) console.log(`[J3SIM] ${m}: ${sim.length} días ${sim[0].fecha}→${sim[sim.length - 1].fecha} jugado ${tot[m].jug} cobrado ${tot[m].cob} (${Math.round(100 * tot[m].cob / tot[m].jug)}%) palé ${tot[m].pale} súper ${tot[m].sup} tripleta ${tot[m].trip} días con cobro ${tot[m].dc}`);
      const filas = J3_MET.map(([m, nom]) => { const t = tot[m]; return `<tr${m === 'azar' ? ' class="azar"' : ''}><td>${esc(nom)}</td><td>${rdn(t.jug)}</td><td>${rdn(t.cob)}</td><td><strong>${Math.round(100 * t.cob / t.jug)}%</strong></td><td>${sg(t.cob - t.jug)}</td><td>${rdn(t.pale)} · ${rdn(t.sup)} · ${rdn(t.trip)}</td><td>${t.dc} de ${sim.length}</td></tr>`; }).join('');
      const col = { calientes: '#fb923c', radar: '#38bdf8', anguila: '#a78bfa', azar: '#9ca3af' };
      const acum = {}, W = 640, H = 230, pad = 36; let mn = 0, mx = 0;
      for (const [m] of J3_MET) { let c = 0; acum[m] = sim.map(x => (c += x.por[m].cob - x.por[m].jug)); mn = Math.min(mn, ...acum[m]); mx = Math.max(mx, ...acum[m]); }
      if (mx - mn < 100) mx = mn + 100;
      const X = i => pad + (W - pad - 8) * i / Math.max(1, sim.length - 1), Y = v => 10 + (H - 30) * (1 - (v - mn) / (mx - mn));
      const lineas = J3_MET.map(([m]) => `<polyline fill="none" stroke="${col[m]}" stroke-width="${m === 'azar' ? 1.6 : 2.2}"${m === 'azar' ? ' stroke-dasharray="5 4"' : ''} points="${acum[m].map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}"/>`).join('');
      const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Balance acumulado de los 4 boletos en la simulación" style="width:100%;max-width:${W}px;height:auto"><line x1="${pad}" x2="${W - 8}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="#4b5a7a" stroke-width="1"/><text x="2" y="${(Y(0) + 4).toFixed(1)}" fill="#8da0c4" font-size="11">0</text><text x="2" y="16" fill="#8da0c4" font-size="11">${esc(sg(mx))}</text><text x="2" y="${H - 16}" fill="#8da0c4" font-size="11">${esc(sg(mn))}</text>${lineas}<text x="${pad}" y="${H - 2}" fill="#8da0c4" font-size="11">${esc(fechaMini(sim[0].fecha))}</text><text x="${W - 60}" y="${H - 2}" fill="#8da0c4" font-size="11">${esc(fechaMini(sim[sim.length - 1].fecha))}</text></svg>`;
      const leyenda = J3_MET.map(([m, nom]) => `<span style="margin-right:14px"><span style="display:inline-block;width:14px;height:3px;background:${col[m]};vertical-align:middle;margin-right:5px"></span>${esc(nom)}</span>`).join('');
      const mejor = J3_MET.filter(([m]) => m !== 'azar').map(([m, nom]) => [nom, tot[m].cob / tot[m].jug]).sort((a, b) => b[1] - a[1])[0], az = tot.azar.cob / tot.azar.jug;
      simHtml = `<h2>🧪 Cómo se habría comportado (últimos ${sim.length} días)</h2>
<p>Es una simulación con resultados que ya salieron: cada día se arman los 4 boletos usando solo datos anteriores y se juegan en las mismas 8 loterías con Palé, Súper Palé y Tripleta (RD$56 por boleto al día). <strong>No es dinero real ni una ventaja</strong>: sirve para ver cómo se mueve cada boleto antes de que empiecen los días reales.</p>
<div class="tabla"><table><tr><th>Boleto</th><th>Jugado</th><th>Cobrado</th><th>Devolvió</th><th>Balance</th><th>Palé · Súper · Tripleta cobrado</th><th>Días con cobro</th></tr>${filas}</table></div>
<div class="grafico">${svg}<p class="leyenda">Balance acumulado (cobrado menos jugado). ${leyenda}</p></div>
<p class="leyenda">En estos ${sim.length} días el mejor boleto fue ${esc(mejor[0])} con ${Math.round(100 * mejor[1])}% y el azar de control devolvió ${Math.round(100 * az)}%. Con tan pocos días, un solo premio grande mueve todo el resultado; por eso no se saca ninguna conclusión de aquí.</p>`;
    }
  } catch (e) { console.log('[J3] simulación no generada:', e.message); }
  const nDia = ultima ? Math.max(1, Math.min(60, Math.round((Date.parse(ultima) - Date.parse('2026-12-13')) / 864e5) + 1)) : 0;
  const diaHtml = `<div class="j3-dia"><div><div class="gran">${nDia ? 'Día ' + nDia : 'Empieza el 13 dic'}</div><small>de 60 del torneo</small></div><div class="barra"><i><b style="width:${Math.round(100 * nDia / 60)}%"></b></i><small>4 métodos · 3 números cada uno · 8 loterías · dinero ficticio</small></div></div>`;
  const marcadorCards = `<div class="j3-marc">${J3_MET.map(([m, nom]) => {
    const t = tot(m), dj = fechas.filter(f => dia[f][m]).length, pc = t.jug ? Math.round(100 * t.cob / t.jug) : 0, bal = t.cob - t.jug;
    return `<div class="j3-m" style="--c:${J3_COL[m]}"><div class="t">${esc(nom)}</div><div class="pc">${t.jug ? pc + '%' : '—'}</div><small>devolvió de lo jugado</small><div class="bar"><b style="width:${Math.min(100, pc)}%"></b><u style="left:48%" title="el azar devuelve unos 48"></u></div><small>${dj} día${dj === 1 ? '' : 's'} · jugado ${rd(t.jug)} · cobrado ${rd(t.cob)}</small><small>Balance: <span class="bal ${bal >= 0 ? 'p' : 'n'}">${t.jug ? signo(bal) : '—'}</span></small></div>`;
  }).join('')}</div><p class="leyenda">La rayita blanca marca más o menos lo que devuelve el puro azar (unos 48 de cada 100). Si un método no la pasa con claridad, no le gana a la suerte.</p>
<details><summary>Ver la tabla del marcador</summary>`;
  const cuerpo = `<section class="hero"><h1>🔺 Jugadas 3 · tres números del día</h1>
<p class="sub">Tres números por día, y con ellos se juegan Palé, Súper Palé y Tripleta en 8 loterías. Es un torneo demo de 60 días con dinero ficticio y un boleto al azar como vara. <strong>No es una ventaja</strong>: se mide y se publica lo que salga.</p></section>
${J3_CSS}
${diaHtml}
<h2>🎯 Números del día</h2>
${hoyHtml}
${simHtml}
<h2>Marcador</h2>
${marcadorCards}
<p>«Devolvió» es lo cobrado entre lo jugado: de cada RD$100 que se juegan, cuántos vuelven. Con el puro azar, el Palé devuelve unos 42, el Súper Palé unos 55 a 60 y la Tripleta unos 29. Si ningún método le gana al azar, aquí se verá.</p>
<div class="tabla"><table><tr><th>Boleto</th><th>Días</th><th>Jugado</th><th>Cobrado</th><th>Devolvió</th><th>Balance</th></tr>${marcador}</table></div></details>
<h2>Los 12 bancos</h2>
<p>Cada método tiene un banco de RD$1,000 por juego. Si no alcanza para el día, se recarga solo RD$1,000 y la recarga queda anotada: lo que cuenta es lo cobrado menos lo jugado, no el saldo.</p>
<div class="tabla"><table><tr><th>Banco</th><th>Jugado</th><th>Cobrado</th><th>Le queda</th><th>Recargas</th></tr>${bancos}</table></div>
<h2>Día por día</h2>
<div class="tabla"><table><tr><th>Día</th>${J3_MET.map(([, nom]) => `<th>${esc(nom)}</th>`).join('')}</tr>${porDia || '<tr><td colspan="5">Todavía sin días jugados.</td></tr>'}</table></div>
<h2>Las reglas, fijas</h2>
<ul><li>Un solo boleto por método, armado cada día a las 12:05 PM con lo que ya salió esa mañana.</li>
<li>Cada boleto juega las mismas 8 loterías: Florida Día, Gana Más, New York Tarde, La Suerte Tarde, La Primera Noche, Loteka, Leidsa y Nacional.</li>
<li>Palé: las 3 parejas de los 3 números en cada lotería. Súper Palé: esas 3 parejas con cada lotería y la siguiente por hora. Tripleta: los 3 números juntos, en cada lotería.</li>
<li>Pagos por RD$1 de referencia: Palé 1,000 (1ra con 2da o 3ra) y 100 (2da con 3ra); Súper Palé 3,000; Tripleta 20,000 con 3 aciertos y 100 con 2. Faltan por confirmar con la banca.</li>
<li>Las reglas no se cambian durante los 60 días. Pasados los 60 días se compara cada boleto con el azar.</li></ul>
<h2>Qué decía la prueba hacia atrás</h2>
<p>Antes de empezar se aplicó el mismo procedimiento a 556 días de 2025 y 2026 y se comparó con 300 simulaciones de pura suerte. Con 3 números el Anguila devolvió 83 de cada 100 y el Radar 69; la suerte sola da unos 46 a 51. La suerte igualó o superó al Anguila en 17 de 300 simulaciones y al Radar en 52 de 300. Es una señal débil que no alcanza para una conclusión, y ningún método llegó a 100: todos perdieron plata. Por eso este torneo es solo práctica y se mide con días nuevos.</p>
<p class="leyenda">Es estadística y entretenimiento. No predice el próximo sorteo ni promete ganancias. Los pagos son de referencia.</p>`;
  return pagina({ ruta: '/jugadas3/', titulo: `Jugadas 3 · tres números del día | ${NOMBRE_SITIO}`, descripcion: 'Torneo demo de 3 números en Palé, Súper Palé y Tripleta, con un boleto al azar de control.', indexar: true, cuerpo });
}

// 🎰 Página «Loto Leidsa demo»: 2 líneas de RD$50 los miércoles y sábados (tabla tickets: origen loto-demo)
const LT_DESDE = '2026-12-16', LT_BANCA = 1000, LT_COSTO = 50, LT_PAGOS = { 3: 50, 4: 1000 };
async function leerTicketsLoto() {
  if (DEMO) return [
    { id: 1, origen: 'loto-demo', fecha: '2026-12-16', metodo: 'lt-poco-popular', numeros: '4,5,24,29,35,39', revisado: true, aciertos: 3, pago: 50 },
    { id: 2, origen: 'loto-demo', fecha: '2026-12-16', metodo: 'lt-calientes30', numeros: '12,14,20,24,28,36', revisado: true, aciertos: 1, pago: 0 },
    { id: 3, origen: 'loto-demo', fecha: '2026-12-19', metodo: 'lt-poco-popular', numeros: '3,11,23,30,36,38', revisado: false, aciertos: 0, pago: 0 },
  ];
  const out = [];
  for (let off = 0; off < 20000; off += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?origen=eq.loto-demo&fecha=gte.${LT_DESDE}&select=id,origen,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=1000&offset=${off}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    if (!r.ok) throw new Error('tickets loto HTTP ' + r.status);
    const j = await r.json(); out.push(...j); if (j.length < 1000) break;
  }
  return out;
}
function paginaLoto(tk, dias) {
  const rd = n => 'RD$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const signo = n => (n >= 0 ? '+' : '−') + rd(Math.abs(n));
  const nom = { 'lt-poco-popular': 'Poco popular', 'lt-calientes30': 'Calientes 30' };
  const resDia = fe => { const d = (dias || []).find(x => x.fecha === fe); const n = d && d.especiales && d.especiales.loto && d.especiales.loto.numeros; return Array.isArray(n) && n.length >= 6 ? n.map(Number).slice(0, 6) : null; };
  const filas = tk.slice().sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
  const jug = filas.length * LT_COSTO, cob = filas.reduce((s, x) => s + (Number(x.pago) || 0), 0), saldo = LT_BANCA - jug + cob;
  const aci = filas.reduce((s, x) => s + (x.aciertos || 0), 0), con3 = filas.filter(x => (x.aciertos || 0) >= 3).length, con5 = filas.filter(x => (x.aciertos || 0) >= 5).length;
  const fechas = [...new Set(filas.map(f => f.fecha))].sort().reverse();
  const bolas = (nums, salio) => nums.map(n => `<span class="mn${salio && salio.includes(n) ? ' si' : ''}">${f2(n)}</span>`).join(' ');
  const ult = fechas[0], hoyF = filas.filter(f => f.fecha === ult);
  const panel = ult ? `<div class="j3-m" style="--c:#fbbf24"><div class="t">🎰 Boletos del ${esc(fechaMini(ult))}</div>${hoyF.map(f => { const n = String(f.numeros).split(',').map(Number), r = resDia(ult); return `<div style="margin:10px 0"><small>${esc(nom[f.metodo] || f.metodo)}</small><div style="font-size:1.3rem">${bolas(n, r)}</div><small>${f.revisado ? `${f.aciertos} acierto${f.aciertos === 1 ? '' : 's'}${f.pago ? ' · ' + rd(f.pago) : ''}` : '⏳ pendiente del sorteo'}</small></div>`; }).join('')}${resDia(ult) ? `<small>Salió: ${bolas(resDia(ult), null)}</small>` : '<small class="leyenda">El sorteo es a las 8:55 PM.</small>'}</div>` : '<div class="j3-m"><div class="t">Sin boletos todavía</div><small>El primero sale el miércoles 16 dic, 2 horas antes del sorteo.</small></div>';
  const porDia = fechas.slice(0, 20).map(fe => {
    const ff = filas.filter(f => f.fecha === fe), r = resDia(fe), j = ff.length * LT_COSTO, c = ff.reduce((s, x) => s + (Number(x.pago) || 0), 0), pend = ff.some(x => !x.revisado);
    return `<tr><td>${esc(fechaMini(fe))}</td><td>${r ? bolas(r, null) : '<small class="leyenda">⏳</small>'}</td><td>${ff.map(x => `${esc(nom[x.metodo] || x.metodo)}: <strong>${x.aciertos || 0}</strong>`).join(' · ')}</td><td>${pend ? '<small class="leyenda">en juego</small>' : signo(c - j)}</td></tr>`;
  }).join('');
  const cuerpo = `<section class="hero"><h1>🎰 Loto Leidsa · demo</h1>
<p class="sub">Seguimiento con dinero ficticio del Loto de Leidsa (6 números del 1 al 40, miércoles y sábado). Cada sorteo se juegan 2 líneas de RD$50, y el boleto llega 2 horas antes del sorteo. <strong>No es una ventaja</strong>: se mide y se publica lo que salga.</p></section>
${J3_CSS}
<div class="j3-grid">${panel}<div class="j3-m" style="--c:#38bdf8"><div class="t">Marcador</div><div style="margin:8px 0">Jugado <strong>${rd(jug)}</strong> · cobrado <strong>${rd(cob)}</strong> → <strong>${signo(cob - jug)}</strong></div><div>🏦 Banca: <strong>${rd(Math.max(0, saldo))}</strong> <small>(empezó con ${rd(LT_BANCA)})</small></div><small>Aciertos: ${aci} en ${filas.length} líneas · líneas con 3 o más: ${con3}${con5 ? ` · con 5 o más: ${con5}` : ''}</small></div></div>
<h2>Día por día</h2>
<div class="tabla"><table><tr><th>Sorteo</th><th>Salió</th><th>Aciertos por línea</th><th>Resultado</th></tr>${porDia || '<tr><td colspan="4">Todavía sin sorteos jugados.</td></tr>'}</table></div>
<h2>Las reglas, fijas</h2>
<ul><li>Miércoles y sábado, 2 líneas de 6 números, RD$50 cada una (RD$100 por sorteo). No se juega el Loto Más.</li>
<li>Línea 1, «poco popular»: una combinación sin fechas puras, sin tres seguidos y sin patrones. No sube la probabilidad de acertar; solo hace menos probable compartir el premio si algún día sale.</li>
<li>Línea 2, «calientes 30»: los 6 números que más han salido en los últimos 30 sorteos.</li>
<li>Premios de referencia de Leidsa por una jugada de RD$50: 3 aciertos RD$50 y 4 aciertos RD$1,000. Con 5 y 6 aciertos el premio cambia en cada sorteo (pozo), así que se anota el acierto y no se suma dinero a la banca.</li>
<li>Los precios y premios pueden cambiar; la referencia es la página oficial de Leidsa.</li></ul>
<p>Acertar 6 de 40 es de 1 en 3,838,380 por línea. En la práctica, casi todo lo que se verá aquí serán 0, 1 o 2 aciertos, que no pagan.</p>
<p class="leyenda">Es estadística y entretenimiento, con dinero ficticio. No predice el próximo sorteo ni promete ganancias.</p>`;
  return pagina({ ruta: '/loto/', titulo: `Loto Leidsa demo | ${NOMBRE_SITIO}`, descripcion: 'Seguimiento con dinero ficticio del Loto de Leidsa: 2 líneas de RD$50 cada miércoles y sábado.', indexar: true, cuerpo });
}
// 🅰️ Página «Anguila Súper»: dos tickets de Súper Palé (estrategia Radar y estrategia Anguila), cada Anguila con todas las loterías, banca demo RD$10,000 c/u (tabla tickets: origen asup-radar y asup-ang)
const AS_DESDE = '2026-12-24', AS_BANCA = 20000, AS_PAGO = 3000;
async function leerTicketsAnguilaSuper() {
  if (DEMO) return [
    { id: 1, origen: 'asup-radar', fecha: '2026-12-24', numeros: '65,77,24,69,50|anguila_m,laprimera,loteka,ang_19,nacional|65-77@ang_19+loteka', revisado: true, aciertos: 1, pago: 3000 },
    { id: 2, origen: 'asup-ang', fecha: '2026-12-24', numeros: '97,39,16,26,73|laprimera,loteka,ang_19,nacional|', revisado: true, aciertos: 0, pago: 0 },
    { id: 4, origen: 'asup-radar2', fecha: '2026-12-26', numeros: '9,77,90,24,55|anguila_m,laprimera,loteka,ang_19,nacional|', revisado: false, aciertos: 0, pago: 0 },
    { id: 5, origen: 'asup-radar6', fecha: '2026-12-29', numeros: '9,77,90,24,55|lotedom,king_t,real_t,suerte_t2,leidsa,nacional|', revisado: false, aciertos: 0, pago: 0 },
    { id: 3, origen: 'asup-radar', fecha: '2026-12-25', numeros: '9,77,90,24,55|anguila_m,laprimera,loteka,ang_19,nacional|', revisado: false, aciertos: 0, pago: 0 },
  ];
  const out = [];
  for (let off = 0; off < 20000; off += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?origen=in.(asup-radar,asup-ang,asup-radar2,asup-ang2,asup-radar6,asup-ang6)&fecha=gte.${AS_DESDE}&select=id,origen,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=1000&offset=${off}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    if (!r.ok) throw new Error('tickets anguila-super HTTP ' + r.status);
    const j = await r.json(); out.push(...j); if (j.length < 1000) break;
  }
  return out;
}
function paginaAnguilaSuper(tk, dias) {
  const rd = n => 'RD$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const signo = n => (n >= 0 ? '+' : '−') + rd(Math.abs(n));
  const esAng = k => /^anguila_/.test(k) || /^ang_\d+$/.test(k);
  const nomLot = k => nombreLoteria(k).replace(/ \(.*\)/, '');
  const parse = f => { const [n = '', l = ''] = String(f.numeros || '').split('|'); return { nums: n.split(',').filter(Boolean).map(Number), claves: l.split(',').filter(Boolean) }; };
  const paresLot = (claves, opc) => { const o = [], sinAA = opc && opc.sinAA, fijas = opc && opc.fijas; if (fijas) claves = claves.filter(k => fijas.includes(k)); for (let i = 0; i < claves.length; i++) for (let j = i + 1; j < claves.length; j++) { const a = esAng(claves[i]), b = esAng(claves[j]); if (fijas || (sinAA ? a !== b : (a || b))) o.push([claves[i], claves[j]]); } return o; };
  const parejasNum = nums => { const o = []; for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++) o.push([nums[i], nums[j]]); return o; };
  // Súper palés que salieron ese día para un ticket: 1ra de dos loterías distintas (al menos una Anguila), con dos números del ticket
  const hitsDia = (f, opc) => {
    const d = (dias || []).find(x => x.fecha === f.fecha); if (!d) return { prim: {}, hits: [] };
    const { nums, claves } = parse(f), prim = {};
    for (const k of claves) { const n = d.qps && d.qps[k]; if (n && n.length) prim[k] = Number(n[0]); }
    const hits = [];
    for (const [ka, kb] of paresLot(claves, opc)) { const u = prim[ka], v = prim[kb]; if (u == null || v == null || u === v || !nums.includes(u) || !nums.includes(v)) continue; hits.push({ x: u, y: v, a: ka, b: kb }); }
    return { prim, hits };
  };
  const mets = [['asup-radar', '📡', 'Estrategia Radar', 'Los 5 números del Radar, boleto de la mañana. Cada Anguila con todas las loterías, incluida otra Anguila.', 'Radar', {}],
    ['asup-ang', '🅰️', 'Estrategia Anguila', 'Los 5 números del método Anguila, boleto de las 12:05 PM. Cada Anguila con todas las loterías, incluida otra Anguila.', 'Anguila', {}],
    ['asup-radar2', '📡', 'Radar · sin Anguila con Anguila', 'Mismos números del Radar, pero cada Anguila solo con las loterías que no son Anguila. Empezó el 26 dic.', 'Radar', { sinAA: true }],
    ['asup-ang2', '🅰️', 'Anguila · sin Anguila con Anguila', 'Mismos números del método Anguila, pero cada Anguila solo con las loterías que no son Anguila. Empezó el 26 dic.', 'Anguila', { sinAA: true }],
    ['asup-radar-esp', '⭐', 'Radar especial · 6 loterías elegidas mirando el pasado', 'Ticket de curiosidad (31 dic): los números del Radar jugados en las 6 loterías donde más súper palés salieron en los 59 días anteriores (King Noche, Anguila 1:00, Loteka, New York Noche, Anguila 5:00 y 10:00 PM). Como se escogieron viendo el pasado, NO cuenta como prueba justa. 15 parejas, RD$150 al día, banca de RD$3,000.', 'Radar', { fijas: ['king_n', 'anguila_t', 'loteka', 'new_york_n', 'ang_17', 'ang_22'], banca: 3000 }],
    ['asup-ang-esp', '⭐', 'Anguila especial · 6 loterías elegidas mirando el pasado', 'Ticket de curiosidad (31 dic): los números del método Anguila jugados en las 6 loterías donde más súper palés salieron en los 59 días anteriores (Anguila 4:00, 7:00, 1:00 y 6:00 PM, King Noche y Loteka). Como se escogieron viendo el pasado, NO cuenta como prueba justa. 15 parejas, RD$150 al día, banca de RD$3,000.', 'Anguila', { fijas: ['ang_16', 'ang_19', 'anguila_t', 'king_n', 'anguila_n', 'loteka'], banca: 3000 }],
    ['asup-radar6', '📡', 'Radar 6 · solo 6 loterías', 'Presupuesto chico: los números del Radar jugados solo en 6 loterías fijas (LoteDom, King Tarde, Lotería Real, La Suerte Tarde, Leidsa y Nacional), todas las parejas entre ellas. 15 parejas, RD$150 al día, banca de RD$3,000. Empezó el 29 dic.', 'Radar', { fijas: ['lotedom', 'king_t', 'real_t', 'suerte_t2', 'leidsa', 'nacional'], banca: 3000 }],
    ['asup-ang6', '🅰️', 'Anguila 6 · solo 6 loterías', 'Presupuesto chico: los números del método Anguila jugados solo en 6 loterías fijas (Anguila 1, 4, 5, 6 y 10 PM, y King Noche), todas las parejas entre ellas. 15 parejas, RD$150 al día, banca de RD$3,000. Empezó el 29 dic. Las 6 se eligieron con datos hasta el 28 dic: es una prueba hacia adelante.', 'Anguila', { fijas: ['anguila_t', 'ang_16', 'ang_17', 'anguila_n', 'king_n', 'ang_22'], banca: 3000 }]];
  let secciones = '', resumen = '', resumenExtra = '', seccionesExtra = '';
  for (const [o, ico, nom, desc, corto, opc] of mets) {
    const srcO = o === 'asup-radar2' ? 'asup-radar' : o === 'asup-ang2' ? 'asup-ang' : o; // las variantes sin Anguila-Anguila se calculan desde el ticket grande (desde el 26 dic)
    const filas = tk.filter(x => x.origen === srcO && (srcO === o || x.fecha >= '2026-12-26')).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
    let jug = 0, cob = 0, esp = 0, nHits = 0, dPrem = 0, dEsp = 0; const detalle = [];
    for (const f of filas) { const p = parse(f), pr = paresLot(p.claves, opc).length, h = hitsDia(f, opc); jug += pr * 10; esp += pr * 0.002; nHits += h.hits.length; cob += h.hits.length * AS_PAGO; if (h.hits.length) dPrem++; dEsp += 1 - Math.pow(1 - 0.002, pr); detalle.push({ f, p, pr, h }); }
    const banca0 = opc.banca || AS_BANCA, saldo = banca0 - jug + cob, pc = jug ? Math.round(100 * cob / jug) : 0;
    const hoyF = detalle.length ? detalle[detalle.length - 1] : null;
    resumen += `<tr><td>${ico} ${esc(nom)}</td><td>${filas.length}</td><td>${rd(jug)}</td><td>${rd(cob)}</td><td>${signo(cob - jug)}</td><td>${rd(Math.max(0, saldo))}</td><td>${dPrem} de ${filas.length}</td><td>${dEsp < 1 ? dEsp.toFixed(2) : dEsp.toFixed(1)}</td><td>${nHits}</td></tr>`;
    const extra = !!opc.sinAA; if (extra) resumenExtra += resumen.slice(resumen.lastIndexOf('<tr>')); if (extra) resumen = resumen.slice(0, resumen.lastIndexOf('<tr>'));
    let hoy = `<p class="leyenda">Todavía no hay ticket de esta estrategia.</p>`;
    if (hoyF) {
      const { p, h, f, pr } = hoyF;
      const yaEn = n => Object.entries(h.prim).filter(([, v]) => v === n).map(([k]) => nomLot(k));
      const tarjetas = p.nums.map(n => { const en = yaEn(n); return `<div class="tarjeta radar"><div>${bola(f2(n), en.length ? ' ya' : '')}</div><p class="hora">${en.length ? `Ya salió en 1ra de: <strong>${en.map(esc).join(', ')}</strong>` : 'Todavía no ha salido en 1ra'}</p></div>`; }).join('');
      const completo = new Set(h.hits.map(z => [z.x, z.y].sort((a, b) => a - b).join('-')));
      const salen = new Set(Object.values(h.prim));
      const fichas = '<div class="pales">' + parejasNum(p.nums).map(([a, b]) => { const c = completo.has([a, b].sort((x, y) => x - y).join('-')), medio = !c && salen.has(a) && salen.has(b); return `<span class="pal${c ? ' completo' : medio ? ' medio' : ''}">${bola(f2(a), salen.has(a) ? ' ya' : '')}${bola(f2(b), salen.has(b) ? ' ya' : '')}${c ? '<small>✅ súper palé</small>' : medio ? '<small>salieron, pero en loterías sin Anguila o iguales</small>' : ''}</span>`; }).join('') + '</div>';
      const lista = h.hits.length ? h.hits.map(z => `<div class="sp-fila"><span><strong style="color:#34d399">✅ ${f2(z.x)} · ${f2(z.y)}</strong></span><span>${f2(z.x)} en 1ra de ${esc(nomLot(z.a))} + ${f2(z.y)} en 1ra de ${esc(nomLot(z.b))}</span></div>`).join('') : '<div class="sp-fila"><span>Todavía no ha salido ningún Súper Palé de este ticket.</span></div>';
      hoy = `<p class="leyenda">Ticket del ${esc(fechaMini(f.fecha))}: ${pr} pares de loterías por ${rd(pr * 10)}.</p><div class="rejilla">${tarjetas}</div><h3>🎲 Las 10 parejas</h3>${fichas}<div class="hr-super"><strong>🔗 Súper Palé de hoy</strong>${lista}<small class="leyenda">Cuenta si dos números del ticket salen de 1ra en dos loterías distintas y al menos una es Anguila (así compra el ticket).</small></div>`;
    }
    const filasDia = detalle.slice().reverse().slice(0, 30).map(({ f, pr, h, p }) => {
      const j = pr * 10, c = h.hits.length * AS_PAGO;
      const sp = h.hits.length ? h.hits.map(z => `<div><strong style="color:#34d399">${f2(z.x)} · ${f2(z.y)} ✅</strong><br><small class="leyenda">${esc(nomLot(z.a))} + ${esc(nomLot(z.b))}</small></div>`).join('') : 'ninguno';
      return `<tr><td>${esc(fechaMini(f.fecha))}</td><td><span class="bolas">${p.nums.map(n => bola(f2(n), Object.values(h.prim).includes(n) ? ' ya' : '')).join('')}</span></td><td>${pr} <small class="leyenda">(${rd(j)})</small></td><td>${sp}</td><td>${f.revisado ? signo(c - j) : '<small class="leyenda">en juego</small>'}</td></tr>`;
    }).join('');
    (extra ? (x => { seccionesExtra += x; }) : (x => { secciones += x; }))(`<h2>${ico} ${esc(nom)}</h2><p>${esc(desc)}</p>
<div class="j3-m" style="--c:${/radar/.test(o) ? '#fbbf24' : '#22d3ee'}"><div class="t">Marcador</div><div style="margin:8px 0">Jugado <strong>${rd(jug)}</strong> · cobrado <strong>${rd(cob)}</strong> → <strong>${signo(cob - jug)}</strong></div><div>🏦 Banca: <strong>${rd(Math.max(0, saldo))}</strong> <small>(empezó con ${rd(banca0)})</small></div><div style="margin-top:8px">🔗 Súper palés que salieron: <strong>${nHits}</strong> <small>· por puro azar se esperaban ${esp < 1 ? esp.toFixed(2) : esp.toFixed(1)}</small></div><div style="margin-top:8px"><small>Devolvió ${jug ? pc + '%' : '—'} de lo jugado. El puro azar devuelve cerca de 60%.</small></div></div>
${(opc.sinAA || opc.fijas) ? '<p class="leyenda">Los números del día son los mismos de la estrategia de arriba; solo cambia con qué loterías se juegan.</p>' : `<h3>🎯 Números del día</h3>${hoy}`}
${filasDia ? `<h3>Día por día</h3><div class="tabla"><table><tr><th>Día</th><th>Números del ${esc(corto)}</th><th>Pares de loterías</th><th>Súper palés salidos</th><th>Resultado</th></tr>${filasDia}</table></div>` : ''}`);
  }
  // 🔎 Prueba justa «¿dónde salen los súper?»: solo días nuevos (desde el 31 dic), con los tickets grandes Radar y Anguila, midiendo cada lotería igual
  const DESDE_LOT = '2026-12-31', porLot = {}; let diasLot = new Set();
  for (const o of ['asup-radar', 'asup-ang']) for (const f of tk.filter(x => x.origen === o && x.fecha >= DESDE_LOT)) {
    const p = parse(f), h = hitsDia(f, {}), prs = paresLot(p.claves, {}); diasLot.add(f.fecha);
    for (const k of p.claves) { const r = porLot[k] = porLot[k] || { dias: new Set(), pares: 0, hits: 0, dp: new Set() }; r.dias.add(f.fecha); r.pares += prs.filter(z => z[0] === k || z[1] === k).length; }
    for (const z of h.hits) for (const k of [z.a, z.b]) { const r = porLot[k]; if (r) { r.hits++; r.dp.add(f.fecha); } }
  }
  const filasLot = Object.entries(porLot).map(([k, r]) => ({ k, d: r.dias.size, pares: r.pares, hits: r.hits, dp: r.dp.size, esp: r.pares * 0.002 })).sort((x, y) => y.hits - x.hits || y.dp - x.dp || nomLot(x.k).localeCompare(nomLot(y.k)));
  const seccionLot = `<h2>🔎 ¿En qué loterías salen los súper?</h2>
<p>Prueba justa y de aquí en adelante: desde el <strong>31 dic</strong>, con los tickets grandes Radar y Anguila, contamos en cuántas loterías sale cada súper palé y cuánto esperaba el azar según las parejas jugadas. No se mira el pasado ni se escogen loterías a posteriori. Veredicto a los 60 días.</p>
${filasLot.length ? `<p class="leyenda">${diasLot.size} día${diasLot.size === 1 ? '' : 's'} de prueba · ${filasLot.reduce((a, x) => a + x.hits, 0) / 2} súper palés (cada uno cuenta en sus dos loterías).</p><div class="tabla"><table><tr><th>Lotería</th><th>Días en ticket</th><th>Parejas jugadas</th><th>Días con súper</th><th>Aciertos</th><th>Azar esperaba</th></tr>${filasLot.map(x => `<tr><td>${esc(nomLot(x.k))}</td><td>${x.d}</td><td>${x.pares}</td><td>${x.dp}</td><td>${x.hits}</td><td>${x.esp < 1 ? x.esp.toFixed(2) : x.esp.toFixed(1)}</td></tr>`).join('')}</table></div>` : '<p class="leyenda">Todavía no hay días de prueba: se llena con el ticket de cada mañana.</p>'}
<p class="leyenda">Si una lotería tiene muchos más aciertos que lo esperado durante semanas, vale mirarla; con pocos días, casi todo es casualidad. Las parejas siempre incluyen al menos una Anguila, así que las Anguila acumulan más parejas.</p>`;
  const cuerpo = `<section class="hero"><h1>🅰️ Anguila Súper · demo</h1>
<p class="sub">Súper Palé con dinero ficticio, medido de cuatro formas: números del Radar o del método Anguila, y cada uno jugado de dos maneras: con las Anguilas entre sí y con todas las loterías (el ticket grande) o con un presupuesto chico de 6 loterías fijas (15 parejas, RD$150 al día). Además hay dos tickets ⭐ especiales, de curiosidad, con las loterías donde más súper salieron antes (no cuentan como prueba). <strong>No es una ventaja</strong>: se mide cada día y se publica lo que salga, contra lo que daría el azar.</p></section>
${J3_CSS}<h2>Las formas, lado a lado</h2><div class="tabla"><table><tr><th>Forma</th><th>Días</th><th>Jugado</th><th>Cobrado</th><th>Resultado</th><th>Banca</th><th>Días con premio</th><th>Azar esperaba (días)</th><th>Aciertos sueltos</th></tr>${resumen}</table></div><p class="leyenda">Un mismo número puede acertar varias parejas el mismo día; por eso lo justo es contar los <strong>días con premio</strong>, no los aciertos sueltos. Con pocos días no se puede concluir nada: el veredicto se da a los 60 días.</p>${secciones}
${seccionLot}
<details><summary>Variantes «sin Anguila con Anguila» (calculadas, sin gastar más)</summary><p class="leyenda">Desde el 31 dic ya no se arman tickets aparte: estas dos variantes se calculan a partir de los tickets Radar y Anguila quitando las parejas de dos Anguilas. Empezaron el 26 dic.</p><div class="tabla"><table><tr><th>Forma</th><th>Días</th><th>Jugado</th><th>Cobrado</th><th>Resultado</th><th>Banca</th><th>Días con premio</th><th>Azar esperaba (días)</th><th>Aciertos sueltos</th></tr>${resumenExtra}</table></div>${seccionesExtra}</details>
<h2>Las reglas, fijas</h2>
<ul><li>Cada ticket juega las 10 parejas de sus 5 números en cada pareja de loterías con al menos una Anguila: hasta 180 parejas por RD$1,800 el del Radar (armado por la mañana); el de Anguila se arma a las 12:05 PM con las loterías que quedan. Las versiones «sin Anguila con Anguila» dejan fuera las parejas de dos Anguilas: hasta 144 parejas por RD$1,440.</li>
<li>Gana RD$3,000 por RD$1 si cada número de la pareja sale de 1ra en una de las dos loterías. Es el pago de referencia; el real depende de la banca.</li>
<li>Cada ticket empieza con RD$20,000 ficticios (los de 6 loterías, con RD$3,000) y se detiene cuando ya no alcanza para el ticket del día. Las reglas no se cambian durante la prueba.</li></ul>
<h2>Qué esperar</h2>
<p>Con 5 números y dos loterías al azar, una pareja concreta de loterías da un Súper Palé 2 veces de cada 1,000. Un ticket de 180 parejas debería dar unos 0.36 súper palés al día y devolver cerca de 60 de cada 100 jugados. Si el marcador se parece a eso, no hay ventaja; si se separa durante semanas, vale mirarlo con calma.</p>
${avisoHonesto()}
<p class="leyenda">Es estadística y entretenimiento, con dinero ficticio. Juega con responsabilidad, solo lo que puedas perder. Solo mayores de 18 años.</p>`;
  return pagina({ ruta: '/anguila-super/', titulo: `Anguila Súper · demo de Súper Palé | ${NOMBRE_SITIO}`, descripcion: 'Seguimiento diario con dinero ficticio de dos tickets de Súper Palé, con los números del Radar y del método Anguila.', indexar: true, cuerpo });
}
// 🎯 Página «Jugadas 4 · Reto Leidsa»: dos retos demo con RD$25 cada uno (tabla tickets: origen reto-leidsa y reto-quiniela)
const J4_DESDE = '2026-12-16', J4_BANCA = 2025, J4_DIAS = 15;
async function leerTicketsReto() {
  if (DEMO) {
    const cl = 'laprimera,lotedom,suerte,real_t,gana_mas,laprimera_n,loteka,nacional', f = [];
    f.push({ origen: 'reto-leidsa', fecha: '2026-12-16', numeros: `9,77|${cl}|`, revisado: true, aciertos: 0, pago: 0 });
    f.push({ origen: 'reto-quiniela', fecha: '2026-12-16', numeros: `9|${cl}|`, revisado: true, aciertos: 1, pago: 8 });
    f.push({ origen: 'reto-leidsa', fecha: '2026-12-17', numeros: `12,40|${cl}|`, revisado: false, aciertos: 0, pago: 0 });
    f.push({ origen: 'reto-quiniela', fecha: '2026-12-17', numeros: `12|${cl}|`, revisado: false, aciertos: 0, pago: 0 });
    return f;
  }
  const out = [];
  for (let off = 0; off < 20000; off += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?origen=in.(reto-leidsa,reto-quiniela)&fecha=gte.${J4_DESDE}&select=id,origen,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=1000&offset=${off}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    if (!r.ok) throw new Error('tickets reto HTTP ' + r.status);
    const j = await r.json(); out.push(...j); if (j.length < 1000) break;
  }
  return out;
}
function paginaJugadas4(tk, dias) {
  const rd = n => 'RD$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const signo = n => (n >= 0 ? '+' : '−') + rd(Math.abs(n));
  const nombreLot = k => ((LOTERIAS.find(l => l.clave === k) || {}).nombre) || k;
  const horaLot = k => ((LOTERIAS.find(l => l.clave === k) || {}).hora) || '';
  const parse = f => { const [n = '', l = ''] = String(f.numeros || '').split('|'); return { nums: n.split(',').filter(Boolean).map(Number), claves: l.split(',').filter(Boolean) }; };
  const quin = (fecha, k) => { const d = dias.find(x => x.fecha === fecha); return ((d && d.quinielas && d.quinielas[k]) || []).slice(0, 3).map(Number); };
  const juegos = [['reto-leidsa', '🔗 Súper Palé · lotería + Leidsa', '#38bdf8', 60, 'Los 2 primeros números del Radar en cada pareja «lotería + Leidsa», RD$1 cada una. Paga RD$3,000 por RD$1 si un número sale de 1ro en la lotería y el otro de 1ro en Leidsa.'], ['reto-quiniela', '🎟️ Quiniela', '#34d399', 72, 'El primer número del Radar en cada lotería de la lista, RD$1 cada una. Paga RD$60, 8 o 4 por RD$1 si sale de 1ro, 2do o 3ro.']];
  const R = {};
  for (const [o] of juegos) {
    const filas = tk.filter(f => f.origen === o).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    let jug = 0, cob = 0, aci = 0, sueltos = 0, slots = 0;
    for (const f of filas) {
      const p = parse(f); jug += p.claves.length; cob += Number(f.pago) || 0; aci += f.aciertos || 0;
      const ks = o === 'reto-leidsa' ? [...p.claves, 'leidsa'] : p.claves;
      for (const k of ks) { const r = quin(f.fecha, k); if (r.length === 3) { slots++; if (o === 'reto-leidsa' ? p.nums.includes(r[0]) : p.nums.includes(r[0])) sueltos++; } }
    }
    R[o] = { filas, jug, cob, aci, sueltos, slots, saldo: J4_BANCA - jug + cob };
  }
  const fechas = [...new Set(tk.map(f => f.fecha))].sort(), ultima = fechas[fechas.length - 1];
  const nDia = ultima ? Math.max(1, Math.round((Date.parse(ultima) - Date.parse(J4_DESDE)) / 864e5) + 1) : 0;
  const diaHtml = `<div class="j3-dia"><div><div class="gran">${nDia ? 'Día ' + nDia : 'Empieza el 16 dic'}</div><small>de ${J4_DIAS} para evaluar</small></div><div class="barra"><i><b style="width:${Math.min(100, Math.round(100 * nDia / J4_DIAS))}%"></b></i><small>2 retos · RD$2,025 cada uno (25 + 2,000 añadidos el 24 dic) · RD$8 al día como máximo</small></div></div>`;
  const panel = ([o, nom, col]) => {
    const f = R[o].filas.find(x => x.fecha === ultima); if (!f) return `<div class="j3-m" style="--c:${col}"><div class="t">${esc(nom)}</div><small>Sin boleto todavía.</small></div>`;
    const p = parse(f), balls = p.nums.map(n => `<span class="mn si">${f2(n)}</span>`).join(' ');
    const lei = o === 'reto-leidsa' ? quin(ultima, 'leidsa') : [];
    const filasL = p.claves.map(k => {
      const r = quin(ultima, k), listo = r.length === 3;
      const res = !listo ? '<small class="leyenda">⏳ pendiente</small>' : r.map((n, i) => `<span class="mn${p.nums.includes(n) ? ' si' : ''}" style="${i ? 'opacity:.55;' : ''}">${f2(n)}</span>`).join(' ');
      return `<tr><td>${esc(nombreLot(k))}</td><td>${esc(horaLot(k))}</td><td>${res}</td></tr>`;
    }).join('');
    const leiFila = o === 'reto-leidsa' ? `<tr><td><strong>Leidsa</strong> (va en todas las parejas)</td><td>${esc(horaLot('leidsa'))}</td><td>${lei.length === 3 ? lei.map((n, i) => `<span class="mn${p.nums.includes(n) ? ' si' : ''}" style="${i ? 'opacity:.55;' : ''}">${f2(n)}</span>`).join(' ') : '<small class="leyenda">⏳ pendiente</small>'}</td></tr>` : '';
    return `<div class="j3-m" style="--c:${col}"><div class="t">${esc(nom)}</div><div style="margin:8px 0;font-size:1.4rem">${balls}</div><div class="tabla"><table><tr><th>Lotería</th><th>Sortea</th><th>Salió (1.º · 2.º · 3.º)</th></tr>${leiFila}${filasL}</table></div><small>${f.revisado ? 'Día cerrado' : 'En juego'} · jugó ${rd(p.claves.length)} · cobró ${rd(Number(f.pago) || 0)}</small></div>`;
  };
  const cards = juegos.map(([o, nom, col, esp, desc]) => {
    const x = R[o], pc = x.jug ? Math.round(100 * x.cob / x.jug) : 0, bal = x.cob - x.jug;
    return `<div class="j3-m" style="--c:${col}"><div class="t">${esc(nom)}</div><div class="pc">${x.jug ? pc + '%' : '—'}</div><small>devolvió de lo jugado</small><div class="bar"><b style="width:${Math.min(100, pc)}%"></b><u style="left:${esp}%" title="Lo que devuelve el puro azar"></u></div><small>Jugado ${rd(x.jug)} · cobrado ${rd(x.cob)} · <span class="bal ${bal >= 0 ? 'p' : 'n'}">${x.jug ? signo(bal) : '—'}</span></small><small>🏦 Fondo: <strong>${rd(x.saldo)}</strong> de ${rd(J4_BANCA)}</small><small>🎯 ${o === 'reto-leidsa' ? 'Súper palés' : 'Premios'}: <strong>${x.aci}</strong>${o === 'reto-leidsa' && x.slots ? ` · aciertos sueltos (un número salió de 1ro): <strong>${x.sueltos}</strong> en ${x.slots} sorteos` : ''}</small><small>${esc(desc)}</small></div>`;
  }).join('');
  const porDia = fechas.slice().reverse().slice(0, 14).map(fe => {
    const c = o => { const f = R[o].filas.find(x => x.fecha === fe); if (!f) return '—'; const p = parse(f), g = p.claves.length, cb = Number(f.pago) || 0; return f.revisado ? `${p.nums.map(f2).join('-')} · ${signo(cb - g)}` : `${p.nums.map(f2).join('-')} · <small class="leyenda">en juego</small>`; };
    return `<tr><td>${esc(fechaMini(fe))}</td><td>${c('reto-leidsa')}</td><td>${c('reto-quiniela')}</td></tr>`;
  }).join('');
  const cuerpo = `<section class="hero"><h1>🎯 Jugadas 4 · Reto Leidsa</h1>
<p class="sub">Dos retos demo que juegan con las reglas de Leidsa en línea: Súper Palé «lotería + Leidsa» y Quiniela, con dinero ficticio (RD$2,025 cada uno: RD$25 de inicio y RD$2,000 añadidos el 24 dic; máximo RD$8 al día). Sirve para medir con datos reales cuánto devuelve esta forma de jugar. <strong>No es una ventaja</strong>: se mide y se publica lo que salga.</p></section>
${J3_CSS}
${diaHtml}
<h2>🎯 Boletos de hoy</h2>
<div class="j3-grid">${juegos.map(panel).join('')}</div>
<h2>Marcador</h2>
<div class="j3-marc">${cards}</div>
<p class="leyenda">La rayita blanca marca más o menos lo que devuelve el puro azar: unos 60 de cada 100 en el Súper Palé y unos 72 en la Quiniela. Un acierto de pareja en el Súper Palé sale, en promedio, una vez cada 600 días; por eso también se cuentan los «aciertos sueltos».</p>
<h2>Día por día</h2>
<div class="tabla"><table><tr><th>Día</th><th>Súper Palé (números · resultado)</th><th>Quiniela (número · resultado)</th></tr>${porDia || '<tr><td colspan="3">Todavía sin días jugados.</td></tr>'}</table></div>
<h2>Las reglas, fijas</h2>
<ul><li>Cada día, desde las 7:30 AM, los números salen del Radar del día: 2 para el Súper Palé y el primero para la Quiniela.</li>
<li>Cada jugada vale RD$1 y se juega solo en las loterías que todavía están abiertas (se cierra 5 minutos antes del sorteo). Máximo RD$8 al día por reto.</li>
<li>Súper Palé: gana si un número sale de 1ro en la lotería y el otro de 1ro en Leidsa, en cualquier orden. Paga RD$3,000 por RD$1.</li>
<li>Quiniela: paga RD$60 si sale de 1ro, RD$8 de 2do y RD$4 de 3ro, por RD$1.</li>
<li>Las reglas no cambian durante los ${J4_DIAS} días. Pasados esos días se comparan los resultados con lo que devuelve el azar.</li></ul>
<h2>Qué decía la prueba hacia atrás</h2>
<p>Antes de empezar se probaron 680 días con varias formas de elegir los 2 números (Radar, Anguila, los más frecuentes de Leidsa, atrasados y otros). Ninguna le ganó al azar, y ninguna lotería mostró ventaja. Lo que sí cambia el resultado es el juego: la Quiniela devuelve más que el Súper Palé, aunque paga menos por acierto.</p>
<p class="leyenda">Es estadística y entretenimiento, con dinero ficticio. No predice el próximo sorteo ni promete ganancias.</p>`;
  return pagina({ ruta: '/jugadas4/', titulo: `Jugadas 4 · Reto Leidsa | ${NOMBRE_SITIO}`, descripcion: 'Dos retos demo con las reglas de Leidsa en línea: Súper Palé «lotería + Leidsa» y Quiniela, con RD$2,025 ficticios cada uno.', indexar: true, cuerpo });
}

// 💰 Página privada /fondos/ (sin enlace, noindex): todos los fondos juntos, con lo jugado, lo cobrado y lo que queda en cada uno
const FONDOS_DESDE = '2026-12-08'; // el demo nuevo del Ojo cuenta desde este día
async function leerTicketsFondos() {
  if (DEMO) return [
    { origen: 'pale-demo', fecha: '2026-12-07', metodo: 'a', numeros: '1,2,3,4,5', pago: 0 }, { origen: 'pale-demo', fecha: '2026-12-08', metodo: 'a', numeros: '1,2,3,4,5', pago: 1000 },
    { origen: 'super-demo', fecha: '2026-12-07', metodo: 'dia', numeros: '1,2,3,4,5|a,b,c,d', pago: 0 }, { origen: 'super-demo', fecha: '2026-12-08', metodo: 'dia', numeros: '1,2,3,4,5|a,b,c,d,e', pago: 3000 },
    { origen: 'kino-personal', fecha: '2026-12-07', numeros: '1,2', pago: 80 }, { origen: 'kino-personal', fecha: '2026-12-07', numeros: '3,4', pago: 0 }];
  const out = [], origenes = 'pale-demo,super-demo,pale-ang,super-ang,kino-personal,kino-virtual';
  for (let off = 0; off < 100000; off += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?origen=in.(${origenes})&select=id,origen,fecha,numeros,pago&order=id.asc&limit=1000&offset=${off}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    if (!r.ok) throw new Error('tickets HTTP ' + r.status);
    const j = await r.json(); out.push(...j); if (j.length < 1000) break;
  }
  return out;
}
function paginaFondos(dias, tk) {
  carteraPales(dias); // deja en CARTERA_PALES_RES el saldo de la cartera de palés
  const rd = n => 'RD$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const signo = n => (n >= 0 ? '+' : '−') + rd(Math.abs(n));
  const clavesSuper = f => String(f.numeros || '').split('|')[1] ? String(f.numeros).split('|')[1].split(',').filter(Boolean).length : 0;
  const costoPale = () => 10, costoSuperNuevo = f => { const k = clavesSuper(f); return 10 * (k < 2 ? 0 : k === 2 ? 1 : k); }, costoSuperViejo = f => { const k = clavesSuper(f); return 10 * (k * (k - 1) / 2); };
  const suma = (arr, fn) => arr.reduce((a, f) => a + fn(f), 0), cobr = arr => suma(arr, f => Number(f.pago) || 0);
  const fila = (n, banca, jug, cob, nota) => ({ n, banca, jug, cob, saldo: banca - jug + cob, nota });
  const defs = [['pale-demo', 'Palé · Radar', costoPale, costoPale, 1000], ['super-demo', 'Súper Palé · Radar', costoSuperNuevo, costoSuperViejo, 6000], ['pale-ang', 'Palé · Anguila', costoPale, costoPale, 1000], ['super-ang', 'Súper Palé · Anguila', costoSuperNuevo, costoSuperViejo, 6000]];
  const nuevas = [], viejas = [];
  for (const [o, nombre, cN, cV, bViejo] of defs) {
    const rs = tk.filter(f => f.origen === o), nu = rs.filter(f => f.fecha >= FONDOS_DESDE), vi = rs.filter(f => f.fecha < FONDOS_DESDE);
    nuevas.push(fila(nombre, 2750, suma(nu, cN), cobr(nu), `${nu.length} ${o.startsWith('pale') ? 'sorteos jugados' : 'tickets'}`));
    if (vi.length) viejas.push(fila(nombre, bViejo, suma(vi, cV), cobr(vi), `${vi.length} ${o.startsWith('pale') ? 'sorteos jugados' : 'tickets'}`));
  }
  const tabla = (filas, conTotal) => {
    const tot = filas.reduce((a, f) => ({ banca: a.banca + f.banca, jug: a.jug + f.jug, cob: a.cob + f.cob, saldo: a.saldo + f.saldo }), { banca: 0, jug: 0, cob: 0, saldo: 0 });
    const tr = f => `<tr><td>${esc(f.n)}<br><small class="leyenda">${esc(f.nota || '')}</small></td><td>${rd(f.banca)}</td><td>${rd(f.jug)}</td><td>${rd(f.cob)}</td><td><strong>${rd(f.saldo)}</strong><br><small class="leyenda">${signo(f.cob - f.jug)}</small></td></tr>`;
    return `<div class="tabla"><table><tr><th>Banca</th><th>Empezó</th><th>Jugado</th><th>Cobrado</th><th>Le queda</th></tr>${filas.map(tr).join('')}${conTotal ? tr({ n: 'TOTAL', banca: tot.banca, jug: tot.jug, cob: tot.cob, saldo: tot.saldo, nota: 'las 4 bancas juntas' }) : ''}</table></div>`;
  };
  const kp = tk.filter(f => f.origen === 'kino-personal'), kv = tk.filter(f => f.origen === 'kino-virtual');
  const kino = [fila('Kino personal', 0, kp.length * 25, cobr(kp), `${kp.length} tickets de RD$25`), fila('Kino virtual (11 métodos)', 0, kv.length * 25, cobr(kv), `${kv.length} tickets virtuales de RD$25`)];
  const filaK = f => `<tr><td>${esc(f.n)}<br><small class="leyenda">${esc(f.nota)}</small></td><td>${rd(f.jug)}</td><td>${rd(f.cob)}</td><td><strong>${signo(f.cob - f.jug)}</strong></td></tr>`;
  let sv = null; try { const seg = seguimientoVirtual(dias); const g = seg.reduce((a, f) => a + f.gastado, 0), n = seg.reduce((a, f) => a + f.ganado, 0); sv = fila('Cartera de sesgos', BANCA_VIRTUAL, g, n, 'Florida Día y New York Noche · virtual'); } catch (e) { sv = null; }
  const cp = CARTERA_PALES_RES ? fila('Cartera de palés', BANCA_PALES, CARTERA_PALES_RES.gast, CARTERA_PALES_RES.gan, `desde el ${CARTERA_PALES_RES.desde} · virtual`) : null;
  const virt = [sv, cp].filter(Boolean);
  let backtestHtml = '';
  try {
    const bt = backtestTicketReal(dias), pct = (c, j) => (j ? Math.round(100 * c / j) + '%' : '—');
    const resumen = (m, juego) => { const f = bt[m], cost = juego === 'P' ? 'costP' : 'costS', cob = juego === 'P' ? 'cobP' : 'cobS', hits = juego === 'P' ? 'hitsP' : 'hitsS';
      const J = f.reduce((a, x) => a + x[cost], 0), C = f.reduce((a, x) => a + x[cob], 0), H = f.reduce((a, x) => a + x[hits], 0), dc = f.filter(x => x[cob] > 0).length;
      const ag = h => { const a = aguanteBanca(f, cost, cob, 750, h), b = aguanteBanca(f, cost, cob, 1500, h); return `${a.total ? Math.round(100 * a.vivos / a.total) + '%' : '—'} / ${b.total ? Math.round(100 * b.vivos / b.total) + '%' : '—'}`; };
      console.log(`[BACKTEST] ${m} ${juego}: ${f.length} días, jugado ${J}, cobrado ${C} (${pct(C, J)}), ${H} aciertos, ${dc} días con cobro; aguanta 10d (750/1500): ${ag(10)}; 20d: ${ag(20)}`);
      return `<tr><td>${m === 'radar' ? '📡 Radar' : '🅰️ Anguila'} · ${juego === 'P' ? 'Palé' : 'Súper Palé'}</td><td>${f.length}</td><td>${rd(J)}</td><td>${rd(C)}</td><td><strong>${pct(C, J)}</strong></td><td>${H}</td><td>${dc} de ${f.length}</td><td>${ag(10)}</td><td>${ag(20)}</td></tr>`; };
    const compara = (m, juego) => { const f = bt[m], cost = juego === 'S2' ? 'costS2' : 'costS', cob = juego === 'S2' ? 'cobS2' : 'cobS', hits = juego === 'S2' ? 'hitsS2' : 'hitsS', par = juego === 'S2' ? 'parejasS2' : 'parejasS';
      const J = f.reduce((a, x) => a + x[cost], 0), C = f.reduce((a, x) => a + x[cob], 0), H = f.reduce((a, x) => a + x[hits], 0), P = f.length ? Math.round(f.reduce((a, x) => a + x[par], 0) / f.length) : 0;
      const ag = h => { const a = aguanteBanca(f, cost, cob, 750, h), b = aguanteBanca(f, cost, cob, 1500, h); return `${a.total ? Math.round(100 * a.vivos / a.total) + '%' : '—'} / ${b.total ? Math.round(100 * b.vivos / b.total) + '%' : '—'}`; };
      console.log(`[BACKTEST] ${m} ${juego}: ${f.length} días, ~${P} parejas de loterías por día, jugado ${J}, cobrado ${C} (${pct(C, J)}), ${H} aciertos, neto ${C - J}; aguanta 10d (750/1500): ${ag(10)}`);
      return `<tr><td>${m === 'radar' ? '📡 Radar' : '🅰️ Anguila'} · Súper Palé ${juego === 'S2' ? '<strong>ampliado</strong>' : 'actual'}</td><td>~${P}</td><td>${rd(J)}</td><td>${rd(C)}</td><td><strong>${pct(C, J)}</strong></td><td>${signo(C - J)}</td><td>${H}</td><td>${ag(10)}</td></tr>`; };
    backtestHtml = `<h2>🧪 Qué habría pasado con el ticket real (últimos 60 días)</h2>
<p>Se aplica hacia atrás el ticket de ahora: las 10 parejas en cada lotería (Palé) y las 10 parejas en cada par de loterías vecinas por hora (Súper Palé), a RD$1. El Anguila solo juega los sorteos de después de las 12:05 PM. Es un cálculo con datos ya conocidos, no una promesa.</p>
<div class="tabla"><table><tr><th>Ticket</th><th>Días</th><th>Jugado</th><th>Cobrado</th><th>Devolvió</th><th>Aciertos</th><th>Días con cobro</th><th>Aguanta 10 días<br><small class="leyenda">banca 750 / 1,500</small></th><th>Aguanta 20 días<br><small class="leyenda">banca 750 / 1,500</small></th></tr>${resumen('radar', 'P')}${resumen('radar', 'S')}${resumen('anguila', 'P')}${resumen('anguila', 'S')}</table></div>
<p class="leyenda">Referencia del puro azar: el Palé devuelve unos <strong>42 de cada 100</strong> pesos jugados y el Súper Palé unos <strong>60 de cada 100</strong>. «Aguanta» es el porcentaje de arranques posibles en que la banca seguía con dinero para jugar después de ese número de días.</p>
<h3>¿Y si el Súper Palé jugara el doble de parejas de loterías?</h3>
<p>Comparación aparte, solo en esta página: el ticket actual (cada lotería con la vecina de al lado) contra uno ampliado (además, cada lotería con la de dos puestos más allá). El demo en vivo no cambia.</p>
<div class="tabla"><table><tr><th>Ticket</th><th>Parejas de loterías por día</th><th>Jugado</th><th>Cobrado</th><th>Devolvió</th><th>Balance</th><th>Aciertos</th><th>Aguanta 10 días<br><small class="leyenda">banca 750 / 1,500</small></th></tr>${compara('radar', 'S')}${compara('radar', 'S2')}${compara('anguila', 'S')}${compara('anguila', 'S2')}</table></div>
<p class="leyenda">Jugar más parejas sube lo jugado y también las probabilidades de acertar. Con el puro azar el porcentaje devuelto queda casi igual: lo que cambia es cuánto se mueve el dinero y cuántas veces se cobra.</p>`;
  } catch (e) { console.log('[BACKTEST] error:', e.message); }
  try { loto5Nuevos(dias).forEach(l => console.log('[LOTO5-NUEVO] ' + l)); } catch (e) { console.log('[LOTO5-NUEVO] error:', e.message); }
  let loto5Html = ''; try { const a5 = analisisLoto5(dias); loto5Html = a5.html; a5.logs.forEach(l => console.log('[LOTO5] ' + l)); } catch (e) { console.log('[LOTO5] error:', e.message); }
  try { backtestKinoDia(dias).forEach(l => console.log('[KINODIA] ' + l)); } catch (e) { console.log('[KINODIA] error:', e.message); }
  try { const u = dias.slice(-30), c = {}; u.forEach(d => { Object.keys(d.angH || {}).forEach(h => { c['ang' + h] = (c['ang' + h] || 0) + 1; }); ['anguila_m', 'anguila_t', 'anguila_n', 'anguila_nn'].forEach(k => { if ((d.qps || d.quinielas)[k]) c[k] = (c[k] || 0) + 1; }); Object.keys(d.ext || {}).forEach(k => { if (k !== '_h') c[k] = (c[k] || 0) + 1; }); }); console.log('[ANG-HORAS] últimos', u.length, 'días:', Object.keys(c).sort().map(k => k + '=' + c[k]).join(' ')); console.log('[ANG-HOY]', (dias[dias.length - 1] || {}).fecha, Object.keys((dias[dias.length - 1] || {}).angH || {}).join(',')); } catch (e) { console.log('[ANG-HORAS] error', e.message); }
  for (const m of ['radar', 'anguila']) { try { const r = calcularRadar(dias, m), cnt = {}, exp = {}; dias.forEach(d => Object.keys(d.qps || d.quinielas).forEach(k => { exp[k] = (exp[k] || 0) + 1; })); r.spLista.forEach(z => { cnt[z.a] = (cnt[z.a] || 0) + 1; cnt[z.b] = (cnt[z.b] || 0) + 1; }); const filas = Object.keys(exp).filter(k => exp[k] >= 20).map(k => ({ k, dias: exp[k], h: cnt[k] || 0 })).sort((x, y) => x.h / x.dias - y.h / y.dias); console.log('[SUPER-LOT]', m, 'días', r.dias, 'súper palés', r.spLista.length, '| SIN NINGUNO:', filas.filter(x => x.h === 0).map(x => x.k + '(' + x.dias + 'd)').join(' ') || 'ninguna', '| TODAS (hits/100 días):', filas.map(x => x.k + ':' + x.h + '/' + x.dias + '=' + (100 * x.h / x.dias).toFixed(1)).join(' ')); } catch (e) { console.log('[SUPER-LOT] error', m, e.message); } }
  for (const m of ['radar', 'anguila']) { try { dondeSuper(dias, m).forEach(l => console.log(l)); } catch (e) { console.log('[DONDE-SUPER] error', m, e.message); } }
  let cruceHtml = ''; try { const ac = analisisCruceEspeciales(dias); cruceHtml = ac.html; ac.logs.forEach(l => console.log('[CRUCE] ' + l)); } catch (e) { console.log('[CRUCE] error:', e.message); }
  const cuerpo = `<section class="hero"><h1>💰 Todos los fondos</h1>
<p class="sub">Página privada de trabajo. Todo es dinero ficticio. Las cifras salen de la base de datos y se actualizan cada vez que se publica el sitio.</p></section>
<h2>Demo del Ojo · desde el ${esc(fechaMini(FONDOS_DESDE))}</h2>
<p>4 bancas de RD$2,750 (RD$11,000 en total: RD$750 al empezar y RD$2,000 más agregados a cada una el 10 dic). Palé de RD$1 por pareja y Súper Palé de RD$1 por combinación (paga RD$3,000). Los tickets de ${esc(fechaMini(FONDOS_DESDE))} ya cuentan; el reporte de profit llega al Ojo cada 3 días.</p>
${tabla(nuevas, true)}
<h2>Demo viejo · cerrado antes del ${esc(fechaMini(FONDOS_DESDE))}</h2>
<p>Las bancas de antes (Palé RD$1,000 y Súper Palé RD$6,000 cada una), con lo que jugaron hasta el día anterior. Quedan solo como registro.</p>
${viejas.length ? tabla(viejas, false) : '<p class="leyenda">No hay tickets anteriores guardados.</p>'}
<h2>Kino</h2>
<div class="tabla"><table><tr><th>Fondo</th><th>Jugado</th><th>Cobrado</th><th>Balance</th></tr>${kino.map(filaK).join('')}</table></div>
<p class="leyenda">El Kino personal y el virtual no tienen banca fija: aquí se ve lo jugado y lo cobrado.</p>
${virt.length ? `<h2>Carteras virtuales del sitio</h2>${tabla(virt, false)}` : ''}
${backtestHtml}
${loto5Html}
${cruceHtml}
<p class="leyenda">Si no hay ventaja real, lo normal es que todo lo jugado devuelva menos de lo que cuesta. Esta página sirve para llevar la cuenta con claridad.</p>`;
  return pagina({ ruta: '/fondos/', titulo: `Fondos | ${NOMBRE_SITIO}`, descripcion: 'Página privada de trabajo.', indexar: false, cuerpo });
}

// ── Principal ───────────────────────────────────────────────────────────────
async function main() {
  const t0 = Date.now();
  const filas = DEMO ? datosDemo() : await leerSupabase();
  const { dias, series } = preparar(filas);
  if (!DEMO) { // método principal que eligió Ireynold con /metodo en Telegram (si no hay ninguno guardado, Anguila)
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?origen=eq.config-metodo&select=metodo&order=id.desc&limit=1`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
      const j = r.ok ? await r.json() : null;
      if (j && j[0] && ['anguila', 'radar'].includes(j[0].metodo)) METODO = j[0].metodo;
      console.log(`[METODO] principal: ${METODO}` + (r.ok ? '' : ` (no pude leer la elección: HTTP ${r.status}, uso el predeterminado)`));
    } catch (e) { console.log('[METODO] no pude leer la elección:', e.message); }
  }
  if (!dias.length) throw new Error('No hay días con resultados válidos en historico.');
  if (!DEMO) { // diagnóstico del historial (solo se imprime en el registro de la ejecución)
    try {
      const ms = f => Date.parse(f + 'T12:00:00Z'), fm = m => new Date(m).toISOString().slice(0, 10), tiene = new Set(dias.map(d => d.fecha)), huecos = []; let ini = null;
      for (let t = ms(dias[0].fecha); t <= ms(dias[dias.length - 1].fecha); t += 86400000) { const f = fm(t); if (!tiene.has(f)) { if (!ini) ini = f; } else if (ini) { huecos.push(ini + '→' + fm(t - 86400000)); ini = null; } }
      const firma = d => Object.entries(d.quinielas).map(([k, n]) => k + ':' + n.join('-')).sort().join('|'), gr = {};
      for (const d of dias) (gr[firma(d)] = gr[firma(d)] || []).push(d.fecha);
      const rep = Object.values(gr).filter(a => a.length > 1);
      console.log(`[DIAG] ${dias.length} días ${dias[0].fecha}→${dias[dias.length - 1].fecha} · huecos: ${huecos.join(', ') || 'ninguno'}`);
      console.log(`[DIAG] días idénticos a otro: ${rep.reduce((x, a) => x + a.length, 0)} en ${rep.length} grupos` + rep.slice(0, 8).map(a => ' [' + a.slice(0, 5).join(' = ') + (a.length > 5 ? ' …' + a.length : '') + ']').join(''));
      let ig = 0, tot = 0; const por = {};
      for (let i = 1; i < dias.length; i++) for (const [k, n] of Object.entries(dias[i].quinielas)) { const q = dias[i - 1].quinielas[k]; if (!q) continue; tot++; if (q.join() === n.join()) { ig++; por[k] = (por[k] || 0) + 1; } }
      console.log(`[DIAG] misma lotería, igual que el día anterior: ${ig} de ${tot}` + Object.entries(por).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ` ${k}=${v}`).join(''));
      for (const k of ['leidsa', 'nacional']) console.log(`[DIAG] ${k}: ` + [0, 100, 200, 300, dias.length - 3, dias.length - 2, dias.length - 1].filter(i => dias[i]).map(i => `${dias[i].fecha.slice(2)} ${(dias[i].quinielas[k] || ['—']).join('-')}`).join(' · '));
    } catch (e) { console.log('[DIAG] error', e.message); }
    try { const cA = dias.filter(d => Object.keys(d.qps).length > Object.keys(d.quinielas).length); console.log(`[ANGUILAS] días con Anguila por hora: ${cA.length} de ${dias.length}` + (cA.length ? ` · último día: ${Object.keys(cA[cA.length - 1].qps).filter(k => ANGUILAS_PS[k]).map(k => k + '=' + cA[cA.length - 1].qps[k].join('-')).join(' ')} (primero ${cA[0].fecha}, último ${cA[cA.length - 1].fecha}; hoy: ${Object.keys((dias.find(d => d.fecha === fechaRD()) || { qps: {}, quinielas: {} }).qps).filter(k => ANGUILAS_PS[k]).join(',') || 'ninguna'})` : '')); } catch (e) {}
    try { backtestPalesSuper(dias).forEach(l => console.log(l)); } catch (e) { console.log('[BACKTEST-PS] error', e.message); }
    try { backtestAnguilas(dias).forEach(l => console.log(l)); } catch (e) { console.log('[BACKTEST-ANG] error', e.message); }
    try { backtestTamano(dias).forEach(l => console.log(l)); } catch (e) { console.log('[TAMANO] error', e.message); }
    try { backtestSeleccion(dias).forEach(l => console.log(l)); backtestSeleccion(dias, 5).forEach(l => console.log(l)); laboratorioJ3(dias).forEach(l => console.log(l)); } catch (e) { console.log('[SELEC] error', e.message); }
    try { // [EXTRAS] control: cuántos días trae cada extra y si los números varían (no se publica)
      const r = {}; dias.forEach(d => Object.entries(d.ext || {}).filter(([k]) => k !== '_h').forEach(([k, n]) => { (r[k] = r[k] || []).push(d.fecha + ':' + n.join('-')); }));
      Object.entries(r).forEach(([k, a]) => console.log(`[EXTRAS] ${k}: ${a.length} días, ${new Set(a.map(x => x.split(':')[1])).size} combinaciones distintas, último ${a[a.length - 1]}`));
    } catch (e) { console.log('[EXTRAS] error', e.message); }
    try { const hd = dias.find(d => d.fecha === fechaRD()); if (hd) console.log('[HOY] ' + hd.fecha + ' ' + Object.entries(hd.quinielas).map(([k, n]) => k + '=' + n.join('-')).join(' ')); } catch (e) { /* solo diagnóstico */ }
    try { // ¿un palé / súper palé que sale hoy vuelve a salir 1 o 2 días después? (todas las parejas, comparado con el azar)
      const ms = f => Date.parse(f + 'T12:00:00Z'), fm = m => new Date(m).toISOString().slice(0, 10);
      const U = 4950, ky = (x, y) => (x < y ? x * 100 + y : y * 100 + x);
      const palePar = d => { const S = new Set(); for (const n of Object.values(d.quinielas)) { const t = n.slice(0, 3); for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (t[i] !== t[j]) S.add(ky(t[i], t[j])); } return S; };
      const superPar = d => { const S = new Set(), v = Object.values(d.quinielas).map(n => n[0]); for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) if (v[i] !== v[j]) S.add(ky(v[i], v[j])); return S; };
      const palePorLot = d => { const m = {}; for (const [k, n] of Object.entries(d.quinielas)) { const t = n.slice(0, 3), S = new Set(); for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (t[i] !== t[j]) S.add(ky(t[i], t[j])); m[k] = S; } return m; };
      const dia = (f, k) => fm(ms(f) + k * 86400000);
      const pos = new Map(dias.map((d, i) => [d.fecha, i]));
      const conj = { pale: dias.map(palePar), sup: dias.map(superPar), porLot: dias.map(palePorLot) };
      const rep = (tag, lag, tipo) => {
        let obs = 0, n = 0, esp = 0, vr = 0, dd = 0;
        for (let i = 0; i < dias.length; i++) {
          const j = pos.get(dia(dias[i].fecha, lag)); if (j === undefined) continue; dd++;
          if (tipo === 'lot') { for (const [k, A] of Object.entries(conj.porLot[i])) { const B = conj.porLot[j][k]; if (!B) continue; for (const x of A) { n++; if (B.has(x)) obs++; } const q = B.size / U; esp += A.size * q; vr += A.size * q * (1 - q); } }
          else { const A = conj[tipo][i], B = conj[tipo][j], q = B.size / U; for (const x of A) { n++; if (B.has(x)) obs++; } esp += A.size * q; vr += A.size * q * (1 - q); }
        }
        const z = vr ? (obs - esp) / Math.sqrt(vr) : 0;
        console.log(`[ANALISIS] ${tag} +${lag}d: de ${n} parejas que salieron, volvieron ${obs} (${(100 * obs / n).toFixed(2)}%) · azar ${esp.toFixed(1)} (${(100 * esp / n).toFixed(2)}%) · z=${z.toFixed(2)} · ${dd} días`);
      };
      for (const lag of [1, 2, 3]) { rep('PALÉ en cualquier lotería', lag, 'pale'); rep('PALÉ misma lotería', lag, 'lot'); rep('SÚPER PALÉ (1ras)', lag, 'sup'); }
    } catch (e) { console.log('[ANALISIS] error', e.message); }
  }

  fs.rmSync(SALIDA, { recursive: true, force: true });
  fs.mkdirSync(SALIDA, { recursive: true });
  const rutas = [];
  const guardar = (ruta, html) => { escribir(path.join(ruta, 'index.html'), html); rutas.push(ruta); };

  escribir('estilos.css', CSS.trim());
  escribir('.nojekyll', '');
  { const rd = calcularRadar(dias); rd.detalle.forEach(x => TOP_RADAR.set(x.fecha, new Set(x.top))); if (rd.hoy.length) TOP_RADAR.set(fechaRD(), new Set(rd.hoy.map(x => x.n)));
    for (const m of ['radar', 'anguila']) { const rm = calcularRadar(dias, m); rm.detalle.forEach(x => TOP_M[m].set(x.fecha, new Set(x.top))); if (rm.hoy.length) TOP_M[m].set(fechaRD(), new Set(rm.hoy.map(x => x.n))); } }
  guardar('/', paginaInicio(dias, series));
  guardar('/loterias/', paginaLoterias(series));
  for (const l of LOTERIAS) if (series[l.clave].length) guardar(`/loterias/${l.slug}/`, paginaLoteria(l, series[l.clave]));
  guardar('/jugadas/', paginaJugadas(dias, series, 'radar', '/jugadas/', 'Números del día y jaladeras'));
  escribir(path.join('/jugadas2/', 'index.html'), paginaJugadas(dias, series, 'anguila', '/jugadas2/', 'Jugadas 2 · números del día con el método Anguila'));
  escribir(path.join('/aciertos/', 'index.html'), paginaAciertos(dias)); // privada
  { let tj3 = []; try { tj3 = await leerTicketsJ3(); } catch (e) { console.log('[J3] no pude leer los tickets:', e.message); } try { guardar('/jugadas3/', paginaJugadas3(tj3, dias)); } catch (e) { console.log('[J3] página no generada:', e.message); } } // vista previa privada
  { let tlt = []; try { tlt = await leerTicketsLoto(); } catch (e) { console.log('[LT] no pude leer los tickets:', e.message); } try { guardar('/loto/', paginaLoto(tlt, dias)); } catch (e) { console.log('[LT] página no generada:', e.message); } }
  { let tas = []; try { tas = await leerTicketsAnguilaSuper(); } catch (e) { console.log('[AS] no pude leer los tickets:', e.message); } try { guardar('/anguila-super/', paginaAnguilaSuper(tas, dias)); } catch (e) { console.log('[AS] no pude armar la página:', e.message); } }
  { let tj4 = []; try { tj4 = await leerTicketsReto(); } catch (e) { console.log('[J4] no pude leer los tickets:', e.message); } try { guardar('/jugadas4/', paginaJugadas4(tj4, dias)); } catch (e) { console.log('[J4] página no generada:', e.message); } }
  { let tkf = []; try { tkf = await leerTicketsFondos(); } catch (e) { console.log('[FONDOS] no pude leer los tickets:', e.message); } try { escribir(path.join('/fondos/', 'index.html'), paginaFondos(dias, tkf)); } catch (e) { console.log('[FONDOS] página no generada:', e.message); } } // privada
  escribir(path.join('/sesgos/', 'index.html'), paginaSesgos(dias)); // privada: sin enlace, noindex y fuera del sitemap // privada: sin enlace, noindex y fuera del sitemap
  guardar('/numeros/', paginaNumeros(series));
  guardar('/mis-numeros/', paginaMisNumeros(dias, series));
  guardar('/generador/', paginaGenerador(dias));
  { const js = juegosDe(dias); guardar('/jugadas-especiales/', paginaJugadasEspeciales(dias)); guardar('/juegos/', paginaJuegos(dias)); for (const j of js) guardar('/juegos/' + j.slug + '/', paginaJuego(j, js, dias)); }
  for (let n = 0; n < 100; n++) guardar(`/numeros/${f2(n)}/`, paginaNumero(n, series));
  guardar('/resultados/', paginaHistorial(dias));
  dias.forEach((d, i) => guardar(`/resultados/${d.fecha}/`, paginaFecha(d, dias[i - 1]?.fecha, dias[i + 1]?.fecha)));
  guardar('/como-funciona/', paginaComoFunciona());
  guardar('/privacidad/', paginaPrivacidad());
  guardar('/sobre-nosotros/', paginaSobre());
  guardar('/contacto/', paginaContacto());
  guardar('/terminos/', paginaTerminos());
  guardar('/guias/', paginaGuias());
  guardar('/lectura/', paginaLecturas());
  LECTURAS.forEach((l, i) => guardar(`/lectura/${l.slug}/`, paginaLectura(l, i)));
  guardar('/guias/como-jugar-quiniela-pale-tripleta/', paginaGuiaJugar());
  guardar('/guias/horarios-loterias-dominicanas/', paginaGuiaHorarios());
  try { guardar('/horarios-especiales/', paginaHorariosEspeciales(dias)); } catch (e) { console.log('[HE] no pude armar la página:', e.message); }
  guardar('/guias/loteria-nacional/', paginaGuiaNacional(series));
  guardar('/guias/anguila/', paginaGuiaAnguila(series));
  guardar('/guias/leidsa/', paginaGuiaLeidsa(series));
  guardar('/guias/loteka/', paginaGuiaLoteka(series));
  guardar('/guias/preguntas-frecuentes/', paginaGuiaFAQ());
  guardar('/laboratorio/', paginaLaboratorio(dias));
  guardar('/repeticiones/', paginaRepeticiones(dias));
  guardar('/pales/', paginaPales(dias));
  guardar('/muro/', paginaMuro(dias));

  escribir('404.html', pagina({ ruta: '/404.html', titulo: `Página no encontrada | ${NOMBRE_SITIO}`, descripcion: 'Página no encontrada.', indexar: false, cuerpo: `<h1>Esa página no existe</h1><p><a href="${url('/')}">Ver los resultados de hoy</a></p>` }));
  const hoy = fechaRD();
  escribir('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rutas.map(r => `<url><loc>${SITE_URL}${r}</loc><lastmod>${/\/resultados\/\d{4}/.test(r) ? r.slice(12, 22) : hoy}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  { const rd = calcularRadar(dias); if (rd.hoy.length) escribir('radar-hoy.json', JSON.stringify({ fecha: hoy, numeros: rd.hoy.map(x => x.n), pales: rd.pales.map(x => x.p) })); }
  escribir('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  if (ADSENSE_CLIENT) escribir('ads.txt', `google.com, ${ADSENSE_CLIENT.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);

  console.log(`✅ ${rutas.length} páginas en ${SALIDA} · ${dias.length} días (${dias[0].fecha} → ${dias[dias.length - 1].fecha}) · ${((Date.now() - t0) / 1000).toFixed(1)}s${DEMO ? ' · MODO DEMO' : ''}`);
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
