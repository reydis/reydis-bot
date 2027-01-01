const express = require('express');
const axios   = require('axios');
const cheerio = require('cheerio');
const cors    = require('cors');
const fs      = require('fs');
const path    = require('path');
const app     = express();
axios.defaults.timeout = 30000; // tiempo límite por defecto (las llamadas con su propio timeout lo conservan)
const { enviarCanal, mensajeCanal } = require('./canal');
const PORT    = process.env.PORT || 3000;

// ── TELEGRAM BOT ────────────────────────────────────────────────────────────
const TG_TOKEN   = process.env.TELEGRAM_TOKEN || '';
const TG_CHAT_IDS = (() => {
  const raw = process.env.TELEGRAM_CHAT_IDS || process.env.TELEGRAM_CHAT_ID || '';
  return raw.split(',').map(s => s.trim()).filter(Boolean);
})();
const TG_ACTIVO = !!(TG_TOKEN && TG_CHAT_IDS.length);

// ── SITIO PÚBLICO: le pide a GitHub que publique la página al salir un resultado ──
// Necesita la variable GITHUB_TOKEN (token fine-grained con permiso Actions: Read and write
// sobre el repo). Sin ese token no hace nada y el sitio sigue con su publicación de cada hora.
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const GH_REPO  = process.env.GITHUB_REPO || 'reydis/reydis-bot';
let sitioUltimo = 0, sitioPendiente = null;
async function dispararSitio(motivo = '') {
  if (!GH_TOKEN) return { ok: false, error: 'Falta la variable GITHUB_TOKEN en Render' };
  const espera = 120000 - (Date.now() - sitioUltimo); // máximo una publicación cada 2 minutos
  if (espera > 0) {
    if (!sitioPendiente) sitioPendiente = setTimeout(() => { sitioPendiente = null; dispararSitio(motivo); }, espera);
    return { ok: true, programado_en_segundos: Math.ceil(espera / 1000) };
  }
  sitioUltimo = Date.now();
  try {
    await axios.post(`https://api.github.com/repos/${GH_REPO}/actions/workflows/sitio-publico.yml/dispatches`, { ref: 'main' }, {
      headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, timeout: 10000
    });
    console.log(`🌐 Sitio público: publicación pedida (${motivo})`);
    return { ok: true };
  } catch (e) {
    const error = `${e.response?.status || ''} ${e.response?.data?.message || e.message}`.trim();
    console.error('⚠️ [sitio-publico]', error);
    return { ok: false, error };
  }
}

const yaNotificado = {};
const yaChequeado = {};
const yaPredicho = {};
let primeraSyncTrasArranque = true;
let primerSyncTrasArranque = true;

async function enviarTelegram(mensaje) {
  if (!TG_ACTIVO) return;
  await Promise.allSettled(TG_CHAT_IDS.map(chatId =>
    axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: mensaje, parse_mode: 'HTML' }, { timeout: 8000 })
  ));
}

async function notificarNuevosSorteos() {
  if (!TG_ACTIVO) return;
  const esArranque = primeraSyncTrasArranque;
  primeraSyncTrasArranque = false;

  const nuevos = [];
  for (const [k, s] of Object.entries(estado.sorteos)) {
    if (s.numeros.length >= 3 && !yaNotificado[k]) nuevos.push({ tipo: 'sorteo', clave: k, nombre: s.nombre, hora: s.hora, numeros: s.numeros, prediccion: s.prediccion || null });
  }
  for (const [k, c] of Object.entries(estado.cuartetas)) {
    if (c.numeros.length >= 4 && !yaNotificado[k]) nuevos.push({ tipo: 'cuarteta', clave: k, nombre: c.nombre, hora: c.hora, numeros: c.numeros, prediccion: null });
  }
  for (const [k, e] of Object.entries(estado.especiales)) {
    if (e.numeros.length > 0 && !yaNotificado[k]) nuevos.push({ tipo: 'especial', clave: k, nombre: e.nombre, hora: e.hora, numeros: e.numeros, empresa: e.empresa, prediccion: null });
  }

  if (nuevos.length === 0) return;
  for (const n of nuevos) yaNotificado[n.clave] = true;
  if (esArranque) return;
  // otra copia del servidor (deploy/reinicio) ya pudo haberlos avisado
  const sinAvisar = nuevos.filter(n => !yaEnviado(`res|${n.clave}`));
  if (!sinAvisar.length) return;
  nuevos.length = 0; nuevos.push(...sinAvisar);
  await marcarEnviado(nuevos.map(n => `res|${n.clave}`));
  dispararSitio(nuevos.map(n => n.nombre).join(', ')); // 🌐 publica el sitio público al instante

  const f2 = x => String(x).padStart(2, '0');

  // Resumen acumulativo de todos los números que ya salieron hoy
  // Los que salieron en 2 o más loterías distintas se marcan con ⚡ y dicen en cuáles
  const conteoHoy = {}; // { numero: [nombreLoteria, ...] }
  for (const [, s] of Object.entries(estado.sorteos)) {
    if (s.numeros && s.numeros.length >= 3) {
      for (const n of s.numeros) {
        if (!conteoHoy[n]) conteoHoy[n] = [];
        if (!conteoHoy[n].includes(s.nombre)) conteoHoy[n].push(s.nombre);
      }
    }
  }
  const todosHoy = Object.keys(conteoHoy).map(Number).sort((a, b) => a - b);
  const repetidosHoy = todosHoy.filter(n => conteoHoy[n].length >= 2);

  if (repAnunciados.fecha !== estado.fecha) { repAnunciados.fecha = estado.fecha; repAnunciados.set = new Set(); }
  const hayNuevo = repetidosHoy.some(n => !repAnunciados.set.has(n));
  repetidosHoy.forEach(n => repAnunciados.set.add(n));
  const listaRepetidos = repetidosHoy.length && hayNuevo
    ? `\n🔁 <b>Repetidos en varias loterías:</b>\n` +
      repetidosHoy.map(n =>
        `⚡ <b>${f2(n)}</b> → ${conteoHoy[n].join(', ')}`
      ).join('\n')
    : '';

  // v9.26: en vez de la lista de números del día (solo informativa), los números del 🧪 laboratorio para la PRÓXIMA lotería
  let labProx = ''; try { labProx = await labProximaTexto(); } catch (e) {}
  const resumenDia = (listaRepetidos ? `\n${listaRepetidos}` : '') + labProx;

  console.log(`📱 Notificando ${nuevos.length} resultado(s)...`);

  // Repetidos del día ANTES de este resultado (para cruzar con cada lotería)
  const repetidosAntes = {};
  for (const [, sv] of Object.entries(estado.sorteos)) {
    if (sv.numeros && sv.numeros.length >= 3) {
      for (const n of sv.numeros) {
        if (!repetidosAntes[n]) repetidosAntes[n] = [];
        if (!repetidosAntes[n].includes(sv.nombre)) repetidosAntes[n].push(sv.nombre);
      }
    }
  }
  const numsRepetidosHoy = Object.entries(repetidosAntes)
    .filter(([, lots]) => lots.length >= 2)
    .map(([n]) => +n);

  const lineas = nuevos.map(n => {
    const nums = n.numeros.map(x => f2(x)).join('-');
    const etiqueta = n.tipo === 'cuarteta' ? '🎲' : n.tipo === 'especial' ? '🎰' : '🔹'; // v9.40: ✅ se leía como "acertó"; ahora 🔹 = resultado recibido
    const extra = n.empresa ? ` [${n.empresa}]` : '';
    let lineaPred = '';

    // — Comparación vs predicción —
    if (n.prediccion && n.prediccion.top3 && n.tipo === 'sorteo') {
      const pred = n.prediccion;
      const top1 = pred.top1;
      const top3 = pred.top3;
      const acertoPunto = top1 !== null && n.numeros.includes(top1);
      const acertosTop3 = [...new Set(top3)].filter(x => n.numeros.includes(x)).length; // v9.32: un número repetido en el resultado (95-95) cuenta una vez
      // v9.40: siempre los 3 predichos (el que salió en negrita) y el método, igual en todas las loterías
      const predStr = top3.map(x => n.numeros.includes(x) ? `<b>${f2(x)}</b>` : f2(x)).join('-');
      const metodo = '<i>(frecuencia + posición)</i>';
      if (acertoPunto) {
        lineaPred = `\n     🎯 <b>¡PUNTO!</b> Salió el ${f2(top1)} · predije ${predStr} ${metodo}`;
      } else if (acertosTop3 >= 2) {
        lineaPred = `\n     💙 <b>PALÉ</b> en el top-3 · predije ${predStr} ${metodo}`;
      } else if (acertosTop3 === 1) {
        lineaPred = `\n     ✔️ 1 de 3 · predije ${predStr} ${metodo}`;
      } else {
        lineaPred = `\n     ❌ Sin acierto · predije ${predStr} ${metodo}`;
      }
    }

    // — Para el Kino: los aciertos van de 0 a 20, gana con 0,5,6,7,8,9,10+ —
    if (n.tipo === 'especial' && n.clave === 'superkino' && n.prediccion && n.prediccion.top3) {
      const pred = n.prediccion;
      const top10 = Object.entries(pred.scoreDetalle || {})
        .sort((a, b) => b[1] - a[1]).slice(0, 10).map(([num]) => +num);
      const aciertos = n.numeros.filter(x => top10.includes(x)).length;
      const premio = aciertos === 0 ? '🏆 Premio 0 aciertos' :
                     aciertos >= 10 ? '🏆 JACKPOT 10 aciertos' :
                     aciertos >= 5 ? `🎯 Premio ${aciertos} aciertos` : `(${aciertos} aciertos, sin premio)`;
      lineaPred = `\n     ${premio} · ticket de 10 jugado vs ${aciertos} que coincidieron`;
    }

    // — ¿Algún número ⚡ repetido del día salió en ESTA lotería? —
    const repsEnEsta = n.numeros.filter(x => numsRepetidosHoy.includes(x));
    let lineaReps = '';
    if (repsEnEsta.length > 0) {
      lineaReps = `\n     ⚡ <b>Repetidos del día que salieron aquí:</b> ` +
        repsEnEsta.map(x => {
          const lots = (repetidosAntes[x] || []).filter(ln => ln !== n.nombre);
          return `<b>${f2(x)}</b> (venía de: ${lots.join(', ')})`;
        }).join(' · ');
    }

    return `${etiqueta} <b>${n.nombre}</b>${extra} — <b>${nums}</b> <i>(${n.hora})</i>${lineaPred}${lineaReps}`;
  });

  await enviarTelegram(
    `🇩🇴 <b>REYDIS RADAR PRO</b> — ${fechaRD()}\n📥 <b>${nuevos.length} resultado(s) nuevo(s):</b>\n\n` +
    lineas.join('\n') +
    resumenDia
  );
  await enviarCanal(mensajeCanal(nuevos, fechaRD())); // 📢 canal público: solo resultados
  avisarSuscriptores(nuevos).catch(() => {}); // 🔔 avisos por lotería (suscriptores del bot)
  revisarTicketsKino(nuevos).then(() => kinoPersonalPostSorteo(nuevos)).then(() => kinoVirtualPostSorteo(nuevos)).catch(() => {}); // 🎟️ revisa tickets y arma el Kino personal
  ojoPostSorteo(nuevos).catch(() => {}); // 👁 OJO: vigila tus 5 números del día
}

// ── PERSISTENCIA: SUPABASE & DISCO ──────────────────────────────────────────
const DATA_DIR  = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'estado.json');
function guardarEnDisco() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify({ fecha: estado.fecha, historico: estado.historico }));
  } catch (e) { console.error('⚠️ guardar archivo local:', e.message); }
}
function cargarDeDisco() { try { return fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : null; } catch (e) { return null; } }

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';
const SUPABASE_ACTIVO = !!(SUPABASE_URL && SUPABASE_KEY);

// La columna 'anguilas' (Anguila de cada hora) es nueva: si todavía no se creó
// en Supabase, se guarda igual todo lo demás y se avisa en /api/debug-anguila.
// Kino del 14 dic 2026: la base tenía «767» (era un 76 pegado a otro número). Verificado en EnLotería.
const CORRECCIONES_HIST = { '2026-12-14': { superkino: [2, 4, 5, 7, 11, 14, 19, 25, 32, 34, 51, 53, 57, 59, 60, 70, 75, 76, 77, 83] } };
let columnaAnguilas = true;
async function guardarEnSupabase(snapshot) {
  if (!SUPABASE_ACTIVO) return false;
  const fila = { fecha: snapshot.fecha, sorteos: snapshot.sorteos, cuartetas: snapshot.cuartetas, especiales: snapshot.especiales || {} };
  if (columnaAnguilas && snapshot.anguilas && Object.keys(snapshot.anguilas).length) fila.anguilas = snapshot.anguilas;
  const opts = { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' }, timeout: 10000 };
  try {
    await axios.post(`${SUPABASE_URL}/rest/v1/historico?on_conflict=fecha`, fila, opts);
    return true;
  } catch (e) {
    if (fila.anguilas && /anguilas/.test(JSON.stringify(e.response?.data || ''))) {
      columnaAnguilas = false; delete fila.anguilas;
      try { await axios.post(`${SUPABASE_URL}/rest/v1/historico?on_conflict=fecha`, fila, opts); return true; } catch (e2) { return false; }
    }
    return false;
  }
}

async function cargarDeSupabase() {
  if (!SUPABASE_ACTIVO) return null;
  const h = { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 10000 };
  const leer = (cols) => axios.get(`${SUPABASE_URL}/rest/v1/historico?select=${cols}&order=fecha.desc&limit=90`, h);
  try {
    let res;
    try { res = await leer('fecha,sorteos,cuartetas,especiales,anguilas'); }
    catch (e) { columnaAnguilas = false; res = await leer('fecha,sorteos,cuartetas,especiales'); }
    const filas = res.data.map(r => ({ fecha: r.fecha, sorteos: r.sorteos, cuartetas: r.cuartetas, especiales: r.especiales || {}, anguilas: r.anguilas || {} }));
    for (const f of filas) { // correcciones manuales verificadas contra EnLotería: se corrigen y se guardan una sola vez
      const c = CORRECCIONES_HIST[f.fecha]; if (!c) continue;
      let cambio = false;
      for (const [k, nums] of Object.entries(c)) { const act = f.especiales && f.especiales[k] && f.especiales[k].numeros; if (!act || act.join() !== nums.join()) { f.especiales[k] = { ...(f.especiales[k] || {}), numeros: nums, estado: 'listo' }; cambio = true; } }
      if (cambio) guardarEnSupabase(f).then(ok => console.log(`🩹 corrección ${f.fecha}: ${ok ? 'guardada' : 'no se pudo guardar'}`));
    }
    return filas;
  } catch (e) { return null; }
}

async function inicializarPersistenciaRemota() {
  if (!SUPABASE_ACTIVO) return;
  await cargarEnviados();
  const remoto = await cargarDeSupabase();
  if (remoto && remoto.length > 0) {
    estado.historico = remoto.filter(r => r.fecha !== estado.fecha);
    const hoyData = remoto.find(r => r.fecha === estado.fecha);
    if (hoyData) {
      if (hoyData.sorteos) {
        estado.sorteos = hoyData.sorteos;
        // las horas son configuración fija: si se corrigieron en crearSorteos() el día ya guardado no debe conservar la hora vieja
        const baseHoras = crearSorteos();
        for (const k of Object.keys(estado.sorteos)) if (baseHoras[k] && baseHoras[k].hora) estado.sorteos[k].hora = baseHoras[k].hora;
      }
      if (hoyData.cuartetas) estado.cuartetas = hoyData.cuartetas;
      if (hoyData.especiales) estado.especiales = { ...crearJuegosEspeciales(), ...hoyData.especiales }; // juegos nuevos aparecen aunque el día ya existiera
      if (hoyData.anguilas && Object.keys(hoyData.anguilas).length) estado.anguilas = { ...crearAnguilasHora(), ...hoyData.anguilas };
      for (const k of Object.keys(estado.sorteos)) if (estado.sorteos[k].numeros && estado.sorteos[k].numeros.length >= 3) { yaNotificado[k] = true; yaChequeado[`${k}|radar`] = true; yaChequeado[`${k}|punto`] = true; }
      for (const k of Object.keys(estado.cuartetas)) if (estado.cuartetas[k].numeros && estado.cuartetas[k].numeros.length >= 4) yaNotificado[k] = true;
      for (const k of Object.keys(estado.especiales)) if (estado.especiales[k].numeros && estado.especiales[k].numeros.length > 0) yaNotificado[k] = true;
    }
  } else if (remoto !== null && estado.historico.length > 0) {
    for (const dia of estado.historico) await guardarEnSupabase(dia);
  }
}

// ── CONFIGURACIÓN DEL ESTADO ────────────────────────────────────────────────
function fechaRD() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function horaRD() { return new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()); }
// Estas dos se usaban en revisarYEnviarPredicciones() pero nunca existieron:
// cada sync tiraba ReferenceError ahí y se saltaba las predicciones y el aviso de jugadas.
function minutosActualesRD() {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santo_Domingo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number);
  return (h % 24) * 60 + m;
}
function horaTextoAMinutos(txt) {
  const m = String(txt || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return h * 60 + parseInt(m[2], 10);
}
function diaSemanaRD() { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santo_Domingo', weekday: 'short' }).format(new Date()); }

// Anguila de cada hora (aparte de las 4 clásicas: 10 AM, 1 PM, 6 PM y 9 PM).
// Solo para consulta: NO entran en ⚡ repetidos, predicciones, jugadas auto ni avisos.
const ANGUILA_HORA_LIST = [
  ['ang_08', 'Anguila 8:00 AM', '8:00 AM', 'anguila-8-am', 'anguilla-8am'],
  ['ang_09', 'Anguila 9:00 AM', '9:00 AM', 'anguila-9-am', 'anguilla-9am'],
  ['ang_11', 'Anguila 11:00 AM', '11:00 AM', 'anguila-11-am', 'anguilla-11am'],
  ['ang_12', 'Anguila 12:00 PM', '12:00 PM', 'anguila-12-pm', 'anguilla-12pm'],
  ['ang_14', 'Anguila 2:00 PM', '2:00 PM', 'anguila-2-pm', 'anguilla-2pm'],
  ['ang_15', 'Anguila 3:00 PM', '3:00 PM', 'anguila-3-pm', 'anguilla-3pm'],
  ['ang_16', 'Anguila 4:00 PM', '4:00 PM', 'anguila-4-pm', 'anguilla-4pm'],
  ['ang_17', 'Anguila 5:00 PM', '5:00 PM', 'anguila-5-pm', 'anguilla-5pm'],
  ['ang_19', 'Anguila 7:00 PM', '7:00 PM', 'anguila-7-pm', 'anguilla-7pm'],
  ['ang_20', 'Anguila 8:00 PM', '8:00 PM', 'anguila-8-pm', 'anguilla-8pm'],
  ['ang_22', 'Anguila 10:00 PM', '10:00 PM', 'anguila-10-pm', 'anguilla-10pm'],
];
const ANGUILA_PRINCIPALES_WU = { 'anguila-manana': 'anguila_m', 'anguila-medio-dia': 'anguila_t', 'anguila-tarde': 'anguila_n', 'anguila-noche': 'anguila_nn' };
// Loterías que aparecen en la lista de enloteria.com y nos faltaban (Loteka Tarde, Real Noche, LoteDom Noche).
// Solo se GUARDAN (para tener historial): NO entran en el Radar, el Anguila, los palés del demo ni los avisos.
// Se guardan dentro de estado.anguilas (ya se persiste en Supabase), con claves 'ext_*' que el resto del código ignora.
const EXTRA_LOT_LIST = [
  ['ext_loteka_t', 'Loteka Tarde', '1:30 PM', 'loteka-tarde', 13 * 60 + 30],
  ['ext_real_n', 'Real Noche', '8:00 PM', 'real-noche', 20 * 60],
  ['ext_lotedom_n', 'LoteDom Noche', '10:00 PM', 'lotedom-noche', 22 * 60],
  ['ext_georgia_d', 'Georgia Día', '1:30 PM', 'georgia-dia', 13 * 60 + 30],
  ['ext_nj_t', 'New Jersey Tarde', '2:00 PM', 'new-jersey-tarde', 14 * 60],
  ['ext_georgia_t', 'Georgia Tarde', '8:00 PM', 'georgia-tarde', 20 * 60],
  ['ext_haiti_9', 'Haití Bolet 9:30 AM', '10:30 AM', 'haiti-bolet-9-30-am', 10 * 60 + 30],
  ['ext_haiti_10', 'Haití Bolet 10:30 AM', '11:30 AM', 'haiti-bolet-10-30-am', 11 * 60 + 30],
  ['ext_haiti_11', 'Haití Bolet 11:30 AM', '12:30 PM', 'haiti-bolet-11-30-am', 12 * 60 + 30],
  ['ext_haiti_17', 'Haití Bolet 5:30 PM', '5:30 PM', 'haiti-bolet-5-30-pm', 17 * 60 + 30],
  ['ext_haiti_18', 'Haití Bolet 6:30 PM', '6:30 PM', 'haiti-bolet-6-30-pm', 18 * 60 + 30],
  ['ext_haiti_19', 'Haití Bolet 7:30 PM', '7:30 PM', 'haiti-bolet-7-30-pm', 19 * 60 + 30],
];
function crearAnguilasHora() { const o = {}; for (const [k, nombre, hora] of ANGUILA_HORA_LIST) o[k] = { nombre, hora, numeros: [], estado: 'pendiente' }; for (const [k, nombre, hora] of EXTRA_LOT_LIST) o[k] = { nombre, hora, numeros: [], estado: 'pendiente' }; return o; }
const persistido = cargarDeDisco();
let estado = {
  fecha: fechaRD(), hora_actualizacion: horaRD(),
  sorteos: crearSorteos(), cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales(), anguilas: crearAnguilasHora(),
  historico: persistido?.historico || []
};

function crearCuartetas() { return { cuarteta_m: { nombre:'La Cuarteta Mañana', hora:'10:00 AM', numeros:[], estado:'pendiente' }, cuarteta_md: { nombre:'La Cuarteta Medio Día', hora:'1:00 PM', numeros:[], estado:'pendiente' }, cuarteta_t: { nombre:'La Cuarteta Tarde', hora:'6:00 PM', numeros:[], estado:'pendiente' }, cuarteta_n: { nombre:'La Cuarteta Noche', hora:'9:00 PM', numeros:[], estado:'pendiente' } }; }
function crearJuegosEspeciales() { return { pega3mas: { nombre:'Pega 3 Más', empresa:'LEIDSA', hora:'8:55 PM', tipo:'pega3', numeros:[], estado:'pendiente', rango:[0,50], cant:3 }, superkino: { nombre:'Super Kino TV', empresa:'LEIDSA', hora:'8:55 PM', tipo:'kino', numeros:[], estado:'pendiente', rango:[1,84], cant:20 }, loto: { nombre:'Loto', empresa:'LEIDSA', hora:'9:00 PM', tipo:'loto', numeros:[], estado:'pendiente', rango:[1,40], cant:6 }, lotomas: { nombre:'Loto Más · Súper Más', empresa:'LEIDSA', hora:'9:00 PM', tipo:'lotomas', numeros:[], estado:'pendiente', rango:[1,15], cant:2 }, quemaito: { nombre:'El Quemaito Mayor', empresa:'LOTEDOM', hora:'12:00 PM', tipo:'quiniela', numeros:[], estado:'pendiente', rango:[0,99], cant:1 }, megachance:{ nombre:'Mega Chance', empresa:'LOTEKA', hora:'7:55 PM', tipo:'chance', numeros:[], estado:'pendiente', rango:[0,99], cant:5 }, pega4king: { nombre:'Pega 4 Real', empresa:'REAL', hora:'12:55 PM', tipo:'pega4', numeros:[], estado:'pendiente', rango:[0,9], cant:4 }, loto5: { nombre:'Loto 5', empresa:'LA PRIMERA', hora:'7:00 PM', tipo:'loto5', numeros:[], estado:'pendiente', rango:[1,38], cant:6 }, lotopoolreal: { nombre:'Loto Pool Real', empresa:'REAL', hora:'1:00 PM', tipo:'lotopool', numeros:[], estado:'pendiente', rango:[0,99], cant:4 }, lotopoolleidsa: { nombre:'Loto Pool Leidsa', empresa:'LEIDSA', hora:'8:55 PM', tipo:'lotopool', numeros:[], estado:'pendiente', rango:[0,31], cant:5 } }; }
function crearSorteos() { return { anguila_m: { nombre:'Anguila Mañana', hora:'10:00 AM', numeros:[], estado:'pendiente' }, laprimera: { nombre:'La Primera Día', hora:'12:00 PM', numeros:[], estado:'pendiente' }, lotedom: { nombre:'LoteDom', hora:'12:00 PM', numeros:[], estado:'pendiente' }, suerte: { nombre:'La Suerte 12:30', hora:'12:30 PM', numeros:[], estado:'pendiente' }, king_t: { nombre:'King Tarde', hora:'12:30 PM', numeros:[], estado:'pendiente' }, real_t: { nombre:'Lotería Real', hora:'12:55 PM', numeros:[], estado:'pendiente' }, anguila_t: { nombre:'Anguila 1:00 PM', hora:'1:00 PM', numeros:[], estado:'pendiente' }, gana_mas: { nombre:'Gana Más', hora:'2:30 PM', numeros:[], estado:'pendiente' }, new_york_t: { nombre:'New York Tarde', hora:'3:30 PM', numeros:[], estado:'pendiente' }, florida_d: { nombre:'Florida Día', hora:'2:30 PM', numeros:[], estado:'pendiente' }, suerte_t2: { nombre:'La Suerte Tarde', hora:'6:00 PM', numeros:[], estado:'pendiente' }, anguila_n: { nombre:'Anguila 6:00 PM', hora:'6:00 PM', numeros:[], estado:'pendiente' }, king_n: { nombre:'King Noche', hora:'7:30 PM', numeros:[], estado:'pendiente' }, loteka: { nombre:'Loteka', hora:'7:55 PM', numeros:[], estado:'pendiente' }, laprimera_n: { nombre:'La Primera Noche', hora:'7:00 PM', numeros:[], estado:'pendiente' }, leidsa: { nombre:'Leidsa', hora:'8:55 PM', numeros:[], estado:'pendiente' }, nacional: { nombre:'Lotería Nacional', hora:'9:00 PM', numeros:[], estado:'pendiente' }, anguila_nn: { nombre:'Anguila 9:00 PM', hora:'9:00 PM', numeros:[], estado:'pendiente' }, new_york_n: { nombre:'New York Noche', hora:'11:30 PM', numeros:[], estado:'pendiente' }, florida_n: { nombre:'Florida Noche', hora:'10:45 PM', numeros:[], estado:'pendiente' } }; }

const MAPA = { 'anguila mañana': 'anguila_m', 'anguila medio día': 'anguila_t', 'anguila tarde': 'anguila_n', 'anguila noche': 'anguila_nn', 'la primera día': 'laprimera', 'primera noche': 'laprimera_n', 'quiniela lotedom': 'lotedom', 'lotedom': 'lotedom', 'la suerte 12:30': 'suerte', 'la suerte 18:00': 'suerte_t2', 'quiniela real': 'real_t', 'lotería real': 'real_t', 'gana más': 'gana_mas', 'new york tarde': 'new_york_t', 'new york noche': 'new_york_n', 'quiniela leidsa': 'leidsa', 'lotería nacional': 'nacional', 'quiniela loteka': 'loteka', 'king lottery 12:30': 'king_t', 'king lottery 7:30': 'king_n', 'florida día': 'florida_d', 'florida noche': 'florida_n', 'la suerte tarde': 'suerte_t2', 'king tarde': 'king_t', 'king noche': 'king_n' };
const MAPA_ESPECIALES = { 'pega 3 más':'pega3mas', 'super kino tv':'superkino', 'loto más':'lotomas', 'loto':'loto', 'el quemaito':'quemaito', 'mega chance':'megachance', 'pega 4':'pega4king' };
const MAPA_CUARTETA = { 'la cuarteta mañana':'cuarteta_m', 'la cuarteta medio día':'cuarteta_md', 'la cuarteta tarde':'cuarteta_t', 'la cuarteta noche':'cuarteta_n' };

function buscarClave(texto) { const t = texto.toLowerCase().trim(); for (const [k, v] of Object.entries(MAPA)) if (t.includes(k)) return v; return null; }
function buscarClaveEspecial(texto) { const t = texto.toLowerCase().trim(); for (const [k, v] of Object.entries(MAPA_ESPECIALES)) if (t.includes(k)) return v; return null; }

const HEADERS = { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/html,application/json' };

// ── SCRAPERS ─────────────────────────────────────────────────────────────────
async function scrapeConectateAPI() {
  try {
    const res = await axios.get('https://www.conectate.com.do/loterias/api/widget', { headers: HEADERS, timeout: 10000 });
    const items = Array.isArray(res.data) ? res.data : (res.data?.data || []);
    let conteo = 0;
    for (const item of items) {
      const nombre = (item.game_title || '').toString().trim();
      const [año, mes, dia] = estado.fecha.split('-');
      if (!item.today && item.date !== `${dia}-${mes}`) continue;
      const scoreArr = item.score;
      if (!Array.isArray(scoreArr) || scoreArr.length === 0) continue;

      const clave = buscarClave(nombre);
      if (clave && estado.sorteos[clave] && estado.sorteos[clave].numeros.length < 3 && scoreArr.length >= 3) {
        const nums = scoreArr.slice(0,3).map(n=>parseInt(n,10)).filter(n=>!isNaN(n));
        if (nums.length === 3 && !(nums.includes(0) && nums.includes(99))) {
          estado.sorteos[clave].numeros = nums; estado.sorteos[clave].estado = 'disponible'; conteo++;
        }
        continue;
      }
      const claveEsp = buscarClaveEspecial(nombre);
      if (claveEsp && estado.especiales[claveEsp]) {
        const juego = estado.especiales[claveEsp];
        if (juego.numeros.length >= juego.cant) continue;
        let nums;
        if (juego.tipo === 'pega3' || juego.tipo === 'pega4') {
          const padded = scoreArr.join('').replace(/\D/g, '').padStart(juego.cant, '0').slice(-juego.cant);
          nums = padded.split('').map(d => parseInt(d, 10));
        } else {
          nums = scoreArr.map(n => parseInt(n, 10)).filter(n => !isNaN(n));
        }
        if (nums.length >= juego.cant) {
          juego.numeros = nums.slice(0, juego.cant); juego.estado = 'disponible'; conteo++;
        }
      }
    }
    return conteo;
  } catch (e) { return 0; }
}

const LOTS_SCRAPER_MAP = [
  ['anguila/anguila-manana','anguila_m'], ['anguila/anguila-medio-dia','anguila_t'], ['anguila/anguila-tarde','anguila_n'],
  ['anguila/anguila-noche','anguila_nn'], ['la-primera/la-primera-dia','laprimera_d'], ['lotedom','lotedom'],
  ['la-suerte-dominicana/la-suerte-12-30','suerte_m'], ['king-lottery/king-tarde','king_t'], ['loto-real/real-tarde','real_t'],
  ['la-primera/gana-mas','gana_mas'], ['nueva-york/new-york-tarde','new_york_t'], ['loteria-de-florida/florida-dia','florida_d'],
  ['la-suerte-dominicana/la-suerte-tarde','suerte_t2'], ['king-lottery/king-noche','king_n'], ['loteka','loteka'],
  ['la-primera/la-primera-noche','laprimera_n'], ['leidsa','leidsa'], ['loteria-nacional','nacional'],
  ['nueva-york/new-york-noche','new_york_n'], ['loteria-de-florida/florida-noche','florida_n']
];

async function scrapeLotDominicanas() {
  const pendientesMap = LOTS_SCRAPER_MAP.filter(([, k]) => estado.sorteos[k] && estado.sorteos[k].numeros.length < 3);
  if (pendientesMap.length === 0) return 0;
  let conteo = 0;
  for (const [path, clave] of pendientesMap) {
    try {
      const res = await axios.get(`https://loteriasdominicanas.com/${path}/_payload.json`, { headers: HEADERS, timeout: 10000 });
      const raw = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      if (!Array.isArray(raw)) continue;
      for (let i = 0; i < raw.length; i++) {
        if (Array.isArray(raw[i]) && raw[i].length === 3) {
          const nums = raw[i].map(Number);
          if (nums.every(n => !isNaN(n) && n >= 0 && n <= 99) && i > 10) {
            estado.sorteos[clave].numeros = nums; estado.sorteos[clave].estado = 'disponible'; conteo++; break;
          }
        }
      }
    } catch (e) {}
  }
  return conteo;
}

const ENLOTERIA_REGLAS = [
  [/lotedom.*noche|loteka.*tarde|real.*noche/, null], // loterías extra (solo historial): que no pisen a LoteDom / Loteka / Real
  [/primera.*noche/, 'laprimera_n'], [/primera/, 'laprimera'], [/lotedom/, 'lotedom'], [/suerte.*(6|18|tarde)/, 'suerte_t2'], [/suerte/, 'suerte'], [/king.*(noche|7)/, 'king_n'], [/king/, 'king_t'], [/^(quiniela )?real$/, 'real_t'], [/gana.*mas/, 'gana_mas'], [/(new.*york|nueva.*york).*(noche|10)/, 'new_york_n'], [/(new.*york|nueva.*york)/, 'new_york_t'], [/florida.*(noche|10)/, 'florida_n'], [/florida/, 'florida_d'], [/^(quiniela )?loteka$/, 'loteka'], [/^(quiniela )?leidsa$/, 'leidsa'], [/nacional/, 'nacional'],
];
const ANGUILA_HORAS = { '10am': 'anguila_m', '1pm': 'anguila_t', '6pm': 'anguila_n', '9pm': 'anguila_nn' };
function claveEnloteria(slug) {
  const s = slug.toLowerCase().replace(/-/g, ' ');
  const ang = s.match(/anguil+a\s+(\d{1,2})\s*(am|pm)/);
  if (ang) return ANGUILA_HORAS[ang[1] + ang[2]] || null;
  if (/anguil/.test(s)) return null;
  for (const [re, clave] of ENLOTERIA_REGLAS) if (re.test(s)) return clave;
  return null;
}
const MESES_ES = { enero:'01', febrero:'02', marzo:'03', abril:'04', mayo:'05', junio:'06', julio:'07', agosto:'08', septiembre:'09', octubre:'10', noviembre:'11', diciembre:'12' };
const MESES_ABREV_ENLOTERIA = { ene:'01', feb:'02', mar:'03', abr:'04', may:'05', jun:'06', jul:'07', ago:'08', sep:'09', oct:'10', nov:'11', dic:'12' };
function fechaEnloteria(texto) {
  let m = texto.match(/(\d{1,2})\s+de\s+([a-záéíóú]+),?\s+(?:de\s+)?(\d{4})/i);
  if (m && MESES_ES[m[2].toLowerCase()]) {
    return `${m[3]}-${MESES_ES[m[2].toLowerCase()]}-${String(m[1]).padStart(2,'0')}`;
  }
  m = texto.match(/(\d{1,2})\s+([a-z]{3,4})\.?,?\s+(\d{4})/i);
  if (m && MESES_ABREV_ENLOTERIA[m[2].toLowerCase()]) {
    return `${m[3]}-${MESES_ABREV_ENLOTERIA[m[2].toLowerCase()]}-${String(m[1]).padStart(2,'0')}`;
  }
  return null;
}
function parsearEnloteria(html) {
  const $ = cheerio.load(html); const tarjetas = []; const vistos = new Set();
  $('a[href*="/resultados-"]').each((_, a) => {
    const m = ($(a).attr('href') || '').match(/\/resultados-([a-z0-9-]+?)(?:-hoy|-ayer|-antes-de-ayer|-\d{4}-\d{2}-\d{2})?$/);
    if (!m || m[1] === 'loterias') return;
    let $c = $(a).parent(), fecha = null;
    for (let i = 0; i < 6 && $c.length; i++) { fecha = fechaEnloteria($c.text()); if (fecha) break; $c = $c.parent(); }
    if (!fecha || /Avísame cuando salga/i.test($c.text())) return;
    const nums = [];
    $c.find('*').addBack().contents().each((_, n) => {
      if (n.type === 'text' && /^\d{1,2}$/.test($(n).text().trim())) nums.push(parseInt($(n).text().trim(), 10));
    });
    if (nums.length < 3) return;
    const key = `${m[1]}|${fecha}`;
    if (vistos.has(key)) return;
    vistos.add(key);
    tarjetas.push({ slug: m[1], clave: claveEnloteria(m[1]), fecha, numeros: nums.slice(0, 6) });
  });
  return tarjetas;
}

// Usamos las clases CSS reales de enloteria.com (.result-card, .result-date,
// .result-number), que son mucho más estables que adivinar por posición de texto.
// Tomamos SOLO el primer .result-card (el más reciente) y verificamos que su
// fecha coincida con "hoy" (según nuestro propio reloj de RD) antes de aceptar
// los números — así nunca confundimos el resultado de ayer con el de hoy,
// ni tomamos el placeholder vacío del sorteo de hoy que aún no ha salido.
// Loto LEIDSA: un solo sorteo → 6 números (1-40) + bolo azul "Más" + bolo rojo "Súper Más".
// Recibe la lista completa que publique la fuente y la reparte en loto / lotomas.
function repartirLoto(nums) {
  if (!Array.isArray(nums) || nums.length < 6 || !AUTO.diasLoto.includes(diaSemanaRD())) return false;
  let cambio = false;
  const loto = estado.especiales.loto, mas = estado.especiales.lotomas;
  if (loto && loto.numeros.length < 6) { loto.numeros = nums.slice(0, 6); loto.estado = 'disponible'; cambio = true; }
  if (mas && mas.numeros.length < 2 && nums.length >= 8) { mas.numeros = nums.slice(6, 8); mas.estado = 'disponible'; cambio = true; }
  return cambio;
}
function extraerResultadoHoyEnloteria(html, cantidadNumeros, fechaBuscada, todos) {
  const $ = cheerio.load(html);
  const card = $('.result-card').first();
  if (!card.length) return [];
  const fechaTexto = card.find('.result-date').first().text().trim();
  const fecha = fechaEnloteria(fechaTexto);
  if (fecha !== (fechaBuscada || fechaRD())) return [];
  const nums = [];
  card.find('.result-number').each((_, el) => {
    const t = $(el).text().trim();
    if (/^\d{1,2}$/.test(t)) nums.push(parseInt(t, 10));
  });
  if (todos) return nums.length >= cantidadNumeros ? nums : [];
  return nums.length >= cantidadNumeros ? nums.slice(0, cantidadNumeros) : [];
}

const ENLOTERIA_SORTEO_SLUGS = {
  'leidsa': 'leidsa',
  'real': 'real_t',
  'nacional-noche': 'nacional',
  'gana-mas': 'gana_mas',
  'la-primera': 'laprimera',
  'la-primera-noche': 'laprimera_n',
  'lotedom': 'lotedom',
  'la-suerte': 'suerte',
  'la-suerte-6pm': 'suerte_t2',
  'new-york-tarde': 'new_york_t',
  'new-york-noche': 'new_york_n',
  'florida-tarde': 'florida_d',
  'florida-noche': 'florida_n',
  'king-lottery-dia': 'king_t',
  'king-lottery-noche': 'king_n',
  'loteka': 'loteka',
  'anguilla-10am': 'anguila_m',
  'anguilla-1pm': 'anguila_t',
  'anguilla-6pm': 'anguila_n',
  'anguilla-9pm': 'anguila_nn',
};

async function scrapeEnloteria() {
  const pendientes = Object.entries(ENLOTERIA_SORTEO_SLUGS).filter(([, clave]) => estado.sorteos[clave] && estado.sorteos[clave].numeros.length < 3);
  if (!pendientes.length) return 0;
  let conteo = 0;
  for (const [slug, clave] of pendientes) {
    try {
      const res = await axios.get(`https://enloteria.com/resultados-${slug}-hoy`, { headers: HEADERS, timeout: 15000 });
      const nums = extraerResultadoHoyEnloteria(res.data, 3);
      if (nums.length === 3 && !nums.every(n => n === nums[0])) {
        estado.sorteos[clave].numeros = nums; estado.sorteos[clave].estado = 'disponible'; conteo++;
      }
    } catch (e) {}
  }
  return conteo;
}

async function scrapeExtrasLoteria() { // guarda Loteka Tarde / Real Noche / LoteDom Noche (solo historial; ver EXTRA_LOT_LIST)
  if (!estado.anguilas) estado.anguilas = crearAnguilasHora();
  const ahora = minutosActualesRD(); let conteo = 0;
  for (const [k, nombre, hora, slug, min] of EXTRA_LOT_LIST) {
    if (!estado.anguilas[k]) estado.anguilas[k] = { nombre, hora, numeros: [], estado: 'pendiente' };
    const x = estado.anguilas[k]; if (x.numeros.length >= 3 || ahora < min + 5) continue;
    try {
      const res = await axios.get(`https://enloteria.com/resultados-${slug}-hoy`, { headers: HEADERS, timeout: 15000 });
      const nums = extraerResultadoHoyEnloteria(res.data, 3);
      if (nums.length === 3 && !nums.every(n => n === nums[0])) { x.numeros = nums; x.estado = 'disponible'; conteo++; }
    } catch (e) {}
  }
  return conteo;
}

// Mismo arreglo que scrapeEnloteria() pero para los juegos especiales
// (Super Kino TV, Loto, Loto Más, Mega Chance, Pega 3 Más, El Quemaito
// Mayor, Pega 4 Real) — antes solo se había aplicado a las 20 quinielas
// normales, dejando los especiales dependiendo de fuentes ya rotas.
// Slugs verificados en enloteria.com oct 2026.
// pega-3-mas y pega-4 NO tienen página propia en Enloteria — se eliminaron.
const ENLOTERIA_ESPECIAL_SLUGS = {
  'super-kino-tv': 'superkino',
  'loto': 'loto',
  'megachance': 'megachance',
  'el-quemaito-mayor': 'quemaito',
};

// ── JUEGOS NUEVOS: Loto 5 (La Primera), Loto Pool Real, Loto Pool Leidsa ─────
// Loto 5: 5 números (1-38) + bolo "5+" (1-10) → se guardan los 6.
// Loto Pool Real: 4 números (00-99). Loto Pool Leidsa: 5 números (00-31).
// Se prueban varios nombres de página y SOLO se acepta un resultado que cumpla
// la forma del juego (cantidad y rango), así no se mezcla con otro "Loto Pool".
const ESPECIALES_NUEVOS = {
  loto5:          { enl: ['loto-5', 'loto-5-la-primera', 'la-primera-loto-5'], wu: ['loto-5'],
                    valida: n => n.length === 6 && n.slice(0, 5).every(x => x >= 1 && x <= 38) && n[5] >= 1 && n[5] <= 10 },
  lotopoolreal:   { enl: ['loto-pool-real', 'real-loto-pool', 'loto-pool'], wu: ['loto-pool', 'loto-pool-real'],
                    valida: n => n.length === 4 && n.every(x => x >= 0 && x <= 99) },
  lotopoolleidsa: { enl: ['loto-pool', 'loto-pool-leidsa', 'leidsa-loto-pool'], wu: ['loto-pool', 'loto-pool-leidsa'], // en Wuloteria los 2 Loto Pool se llaman 'loto-pool': se distinguen por cantidad y rango
                    valida: n => n.length === 5 && n.every(x => x >= 0 && x <= 31) },
};
const slugNuevoOk = {}; // clave → slug de Enloteria que funcionó
async function leerNuevoEnloteria(clave, fecha) {
  const cfg = ESPECIALES_NUEVOS[clave];
  const slugs = slugNuevoOk[clave] ? [slugNuevoOk[clave]] : cfg.enl;
  for (const slug of slugs) {
    try {
      const url = fecha ? `https://enloteria.com/resultados-${slug}-${fecha}` : `https://enloteria.com/resultados-${slug}-hoy`;
      const r = await axios.get(url, { headers: HEADERS, timeout: 15000 });
      const nums = extraerResultadoHoyEnloteria(r.data, 1, fecha || null, true);
      if (cfg.valida(nums)) { slugNuevoOk[clave] = slug; return nums; }
    } catch (e) {}
  }
  return null;
}
async function scrapeEspecialesNuevos() {
  let conteo = 0;
  for (const clave of Object.keys(ESPECIALES_NUEVOS)) {
    const j = estado.especiales[clave];
    if (!j || j.numeros.length >= j.cant) continue;
    const m = horaTextoAMinutos(j.hora);
    if (m !== null && minutosActualesRD() < m) continue; // todavía no se ha jugado
    const nums = await leerNuevoEnloteria(clave);
    if (nums) { j.numeros = nums; j.estado = 'disponible'; conteo++; }
  }
  return conteo;
}

async function scrapeEspecialesEnloteria() {
  const pendientes = Object.entries(ENLOTERIA_ESPECIAL_SLUGS).filter(([, clave]) => {
    const j = estado.especiales[clave];
    if (clave === 'loto' && estado.especiales.lotomas && estado.especiales.lotomas.numeros.length < 2 && AUTO.diasLoto.includes(diaSemanaRD())) return true; // falta el bolo Más
    return j && j.numeros.length < j.cant;
  });
  if (!pendientes.length) return 0;
  let conteo = 0;
  for (const [slug, clave] of pendientes) {
    const juego = estado.especiales[clave];
    try {
      const res = await axios.get(`https://enloteria.com/resultados-${slug}-hoy`, { headers: HEADERS, timeout: 15000 });
      if (clave === 'loto') { if (repartirLoto(extraerResultadoHoyEnloteria(res.data, 6, null, true))) conteo++; continue; }
      const nums = extraerResultadoHoyEnloteria(res.data, juego.cant);
      if (nums.length === juego.cant) {
        juego.numeros = nums; juego.estado = 'disponible'; conteo++;
      }
    } catch (e) {}
  }
  return conteo;
}

const YELU_FUENTES = { gana_mas: 'lottery/results/gana-mas', nacional: 'lottery/results/loteria-nacional', leidsa: 'leidsa/results/quiniela-pale', loteka: 'loteria-loteka/results/quiniela-loteka' };
const MESES_ABREV = { ene:'01', feb:'02', mar:'03', abr:'04', may:'05', jun:'06', jul:'07', ago:'08', sep:'09', oct:'10', nov:'11', dic:'12' };
function fechaGanamas(texto) {
  const m = texto.match(/(\d{1,2})\s+(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\.?,?\s+(\d{4})/i);
  return m ? `${m[3]}-${MESES_ABREV[m[2].toLowerCase()]}-${String(m[1]).padStart(2, '0')}` : null;
}
function parsearGanamas(html, cant, rango) {
  const $ = cheerio.load(html); const porFecha = {}; let fAct = null;
  $('body *').addBack().contents().each((_, n) => {
    if (n.type !== 'text') return;
    const t = $(n).text().trim(); if (!t) return;
    let p = n.parent, excl = false;
    while (p && p.type === 'tag') {
      const tg = (p.tagName || p.name || '').toLowerCase();
      if (tg === 'a' || tg === 'nav' || tg === 'header' || tg === 'footer' || tg === 'script' || tg === 'style') { excl = true; break; }
      p = p.parent;
    }
    const f = fechaGanamas(t);
    if (f) { fAct = f; if (!porFecha[f]) porFecha[f] = []; return; }
    if (excl) return;
    if (fAct && /^\d{1,2}$/.test(t)) {
      const num = parseInt(t, 10);
      if (num >= rango[0] && num <= rango[1] && porFecha[fAct].length < cant) porFecha[fAct].push(num);
    }
  });
  const res = {}; for (const [f, nums] of Object.entries(porFecha)) if (nums.length === cant) res[f] = nums;
  return res;
}

async function scrapeYelu() {
  const obj = Object.entries(YELU_FUENTES).filter(([k]) => estado.sorteos[k] && estado.sorteos[k].numeros.length < 3);
  if (!obj.length) return 0;
  const hoy = fechaRD(); let conteo = 0;
  for (const [k, r] of obj) {
    try {
      const res = await axios.get(`https://www.yelu.do/${r}`, { headers: HEADERS, timeout: 15000 });
      const tarjetas = parsearGanamas(res.data, 3, [0, 99]);
      const nums = tarjetas[hoy];
      if (nums && nums.length === 3 && !nums.every(n => n === nums[0])) {
        estado.sorteos[k].numeros = nums; estado.sorteos[k].estado = 'disponible'; conteo++;
      }
    } catch (e) {}
  }
  return conteo;
}

async function scrapeCuartetaLotDominicanas() {
  const rdHour = new Date(Date.now() - 4 * 3600 * 1000).getUTCHours();
  const PAGINAS = [['anguila/la-cuarteta-manana', 'cuarteta_m', 10], ['anguila/cuarteta-medio-dia', 'cuarteta_md', 13], ['anguila/cuarteta-tarde', 'cuarteta_t', 18], ['anguila/cuarteta-noche', 'cuarteta_n', 21]];
  const pend = PAGINAS.filter(([, k, h]) => estado.cuartetas[k] && estado.cuartetas[k].numeros.length < 4 && rdHour >= h);
  if (pend.length === 0) return 0;
  let conteo = 0;
  for (const [path, clave] of pend) {
    try {
      const res = await axios.get(`https://loteriasdominicanas.com/${path}`, { headers: HEADERS, timeout: 10000 });
      const $ = cheerio.load(res.data);
      let nums = [];
      $('.game-scores.ball-mode').first().find('span.score').each((j, span) => {
        if (nums.length >= 4) return false;
        if (/^\d{1,2}$/.test($(span).text().trim())) nums.push(parseInt($(span).text().trim(), 10));
      });
      if (nums.length === 4) { estado.cuartetas[clave].numeros = nums; estado.cuartetas[clave].estado = 'disponible'; conteo++; }
    } catch (e) {}
  }
  return conteo;
}

// ── WULOTERIA ───────────────────────────────────────────────────────────────
// Wuloteria (Next.js) mete todos los resultados como JSON dentro del HTML:
//   {"drawSlot":"manana","game":"La Cuarteta Mañana","gameSlug":"la-cuarteta-manana",
//    "numbers":[30,85,49,50],"date":"2026-10-14",...}
// Leemos esos objetos directo, sin depender de clases CSS. Es la única fuente
// viva que encontramos para La Cuarteta y Pega 3 Más (oct 2026).
const WULOTERIA_CUARTETAS = {
  'la-cuarteta-manana': 'cuarteta_m',
  'cuarteta-medio-dia': 'cuarteta_md',
  'cuarteta-tarde':     'cuarteta_t',
  'cuarteta-noche':     'cuarteta_n',
};
const WULOTERIA_ESPECIALES = {
  'pega-3-mas':        'pega3mas',
  'super-kino-tv':     'superkino',
  'mega-chances':      'megachance',
  'el-quemaito-mayor': 'quemaito',
};
// Páginas de detalle (cada una trae los últimos ~10 sorteos) — para el backfill
const WULOTERIA_PAGINAS = {
  'la-cuarteta-manana': 'anguila/la-cuarteta-manana',
  'cuarteta-medio-dia': 'anguila/cuarteta-medio-dia',
  'cuarteta-tarde':     'anguila/cuarteta-tarde',
  'cuarteta-noche':     'anguila/cuarteta-noche',
  'pega-3-mas':         'leidsa/pega-3-mas',
};

function parsearWuloteria(html) {
  const texto = String(html).replace(/\\"/g, '"');
  const vistos = new Set();
  const salida = [];
  const re = /\{[^{}]*?"gameSlug":"[^"]+"[^{}]*\}/g;
  let m;
  while ((m = re.exec(texto)) !== null) {
    let obj;
    try { obj = JSON.parse(m[0]); } catch (e) { continue; }
    if (!obj.gameSlug || !Array.isArray(obj.numbers) || !/^\d{4}-\d{2}-\d{2}$/.test(obj.date || '')) continue;
    const nums = obj.numbers.map(n => parseInt(n, 10)).filter(n => !isNaN(n));
    if (!nums.length) continue;
    const id = `${obj.gameSlug}|${obj.date}`;
    if (vistos.has(id)) continue;
    vistos.add(id);
    salida.push({ slug: obj.gameSlug, juego: obj.game || '', fecha: obj.date, numeros: nums });
  }
  return salida;
}

// Páginas de detalle (/loto/...): historial en HTML normal
//   <li class="wl-hist__row"> <time dateTime="2026-10-12"> ... <span class="wl-fig__v">24</span> ...
function parsearHistorialWuloteria(html) {
  const $ = cheerio.load(html); const out = []; const vistos = new Set();
  $('li.wl-hist__row').each((_, li) => {
    const fecha = ($(li).find('time').first().attr('datetime') || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || vistos.has(fecha)) return;
    const nums = $(li).find('.wl-fig__v').map((__, s) => parseInt($(s).text().trim(), 10)).get().filter(n => !isNaN(n));
    if (!nums.length) return;
    vistos.add(fecha); out.push({ fecha, numeros: nums });
  });
  return out;
}

async function scrapeWuloteria() {
  const faltanCuartetas = Object.values(estado.cuartetas).some(c => c.numeros.length < 4);
  const faltanEspeciales = Object.values(WULOTERIA_ESPECIALES).some(k => estado.especiales[k] && estado.especiales[k].numeros.length < estado.especiales[k].cant) || (estado.especiales.lotomas && estado.especiales.lotomas.numeros.length < 2 && AUTO.diasLoto.includes(diaSemanaRD()));
  const faltanAnguilas = Object.values(estado.anguilas || {}).some(a => a.numeros.length < 3) || !estado._anguilaMVerificada;
  if (!faltanCuartetas && !faltanEspeciales && !faltanAnguilas) return 0;
  if (!estado.anguilas) estado.anguilas = crearAnguilasHora();
  const hoy = fechaRD();
  let conteo = 0;
  try {
    const res = await axios.get('https://wuloteria.com/', { headers: HEADERS, timeout: 15000 });
    for (const r of parsearWuloteria(res.data)) {
      if (r.fecha !== hoy) continue;
      const ka = ANGUILA_HORA_LIST.find(x => x[3] === r.slug);
      if (ka && r.numeros.length === 3 && estado.anguilas[ka[0]] && estado.anguilas[ka[0]].numeros.length < 3) {
        estado.anguilas[ka[0]].numeros = r.numeros; estado.anguilas[ka[0]].estado = 'disponible'; conteo++;
        continue;
      }
      const kp = ANGUILA_PRINCIPALES_WU[r.slug];
      if (kp && r.numeros.length === 3 && estado.sorteos[kp]) {
        const s = estado.sorteos[kp];
        if (s.numeros.length < 3) { s.numeros = r.numeros; s.estado = 'disponible'; conteo++; }
        else if (kp === 'anguila_m' && s.numeros.join('-') !== r.numeros.join('-')) {
          // Antes se leía el sorteo de las 8 AM como "Anguila Mañana": se corrige con el de las 10 AM
          console.log(`[ANGUILA] Corrigiendo Anguila Mañana ${s.numeros.join('-')} → ${r.numeros.join('-')} (sorteo de 10 AM)`);
          s.numeros = r.numeros; conteo++;
        }
        if (kp === 'anguila_m') estado._anguilaMVerificada = true;
        continue;
      }
      const kc = WULOTERIA_CUARTETAS[r.slug];
      if (kc && estado.cuartetas[kc] && estado.cuartetas[kc].numeros.length < 4 && r.numeros.length === 4) {
        estado.cuartetas[kc].numeros = r.numeros; estado.cuartetas[kc].estado = 'disponible'; conteo++;
        continue;
      }
      // En Wuloteria "loto" es OTRO juego (sale días que LEIDSA no juega); el de LEIDSA con sus 2 bolos extra es "loto-mas" (8 números)
      if (r.slug === 'loto-mas' && r.numeros.length >= 8 && repartirLoto(r.numeros)) { conteo++; continue; }
      const kn = Object.keys(ESPECIALES_NUEVOS).find(k => ESPECIALES_NUEVOS[k].wu.includes(r.slug) && ESPECIALES_NUEVOS[k].valida(r.numeros));
      if (kn && estado.especiales[kn] && estado.especiales[kn].numeros.length < estado.especiales[kn].cant) {
        estado.especiales[kn].numeros = r.numeros; estado.especiales[kn].estado = 'disponible'; conteo++; continue;
      }
      const ke = WULOTERIA_ESPECIALES[r.slug];
      const juego = ke && estado.especiales[ke];
      if (juego && juego.numeros.length < juego.cant && r.numeros.length === juego.cant) {
        juego.numeros = r.numeros; juego.estado = 'disponible'; conteo++;
      }
    }
  } catch (e) {}
  return conteo;
}

const ESPECIALES_ENLOTERIA = { superkino: 'super-kino-tv', loto: 'loto', lotomas: 'loto', megachance: 'megachance', pega3mas: 'pega-3-mas', pega4king: 'pega-4', quemaito: 'el-quemaito-mayor' };
const ESPECIALES_ENLOTERIA_RE = { superkino: /kino/i, loto: /loto/i, lotomas: /loto/i, megachance: /mega\s*chance/i, pega3mas: /pega\s*3/i, pega4king: /pega\s*4/i, quemaito: /quemaito/i };

function parsearPaginaJuegoEnloteria(html, nombreRe) {
  const $ = cheerio.load(html); const tarjetas = [];
  $('h5').each((_, h) => {
    if (nombreRe && !nombreRe.test($(h).text())) return;
    let $card = $(h).parent(), fecha = null;
    for (let i = 0; i < 6 && $card.length; i++) { fecha = fechaEnloteria($card.text()); if (fecha) break; $card = $card.parent(); }
    if (!fecha || /Avísame cuando salga/i.test($card.text())) return;
    const nums = [];
    $card.find('*').addBack().contents().each((_, node) => {
      if (node.type === 'text' && /^\d{1,2}$/.test($(node).text().trim())) nums.push(parseInt($(node).text().trim(), 10));
    });
    if (nums.length > 0) tarjetas.push({ fecha, numeros: nums });
  });
  return tarjetas;
}

async function scrapeLeidsa() {
  try {
    const res = await axios.get('https://www.leidsa.com/', { headers: HEADERS, timeout: 12000 });
    const $ = cheerio.load(res.data);
    let conteo = 0;
    $('[class*="result"], [class*="number"], [class*="kino"], [class*="pega"], [class*="loto"]').each((i, el) => {
      const texto = $(el).text().trim();
      const nums = texto.match(/\d+/g);
      if (!nums || nums.length === 0) return;
      const textoNorm = texto.toLowerCase();
      let clave = null;
      if (textoNorm.includes('pega 3')) clave = 'pega3mas'; else if (textoNorm.includes('super kino')) clave = 'superkino'; else if (textoNorm.includes('loto más')) clave = 'lotomas'; else if (textoNorm.includes('loto')) clave = 'loto';
      if (clave && estado.especiales[clave] && estado.especiales[clave].numeros.length === 0) {
        const juego = estado.especiales[clave];
        const validos = nums.map(n => parseInt(n, 10)).filter(n => !isNaN(n));
        if (validos.length >= juego.cant) { juego.numeros = validos.slice(0, juego.cant); juego.estado = 'disponible'; conteo++; }
      }
    });
    return conteo;
  } catch (e) { return 0; }
}

async function scrapePega4Yelu() {
  const juego = estado.especiales.pega4king;
  if (!juego || juego.numeros.length > 0) return 0;
  try {
    const res = await axios.get('https://www.yelu.do/loteria-real/results/pega-4-real', { headers: HEADERS, timeout: 15000 });
    const $ = cheerio.load(res.data);
    const nums = [];
    $('.score, .ball, .numero, .result-number').each((_, el) => {
      if (nums.length >= 4) return false;
      const txt = $(el).text().trim();
      if (/^\d{1}$/.test(txt)) nums.push(parseInt(txt, 10));
    });
    if (nums.length === 4) { juego.numeros = nums; juego.estado = 'disponible'; return 1; }
  } catch (e) { }
  return 0;
}

// ── DIAGNÓSTICO DE FUENTES DE SCRAPING ──────────────────────────────────────
async function diagnosticarFuentes() {
  const resultado = {};

  // 1. Conéctate
  try {
    const r = await axios.get('https://www.conectate.com.do/loterias/api/widget', { headers: HEADERS, timeout: 10000 });
    const items = Array.isArray(r.data) ? r.data : (r.data?.data || []);
    resultado.conectate = { ok: true, status: r.status, items: items.length };
  } catch (e) {
    resultado.conectate = { ok: false, error: e.message, status: e.response?.status || null };
  }

  // 2. LoteriasDominicanas
  try {
    const r = await axios.get('https://loteriasdominicanas.com/anguila/anguila-manana/_payload.json', { headers: HEADERS, timeout: 10000 });
    resultado.loteriasdominicanas = { ok: true, status: r.status, tipo: typeof r.data, muestra: JSON.stringify(r.data).slice(0, 200) };
  } catch (e) {
    resultado.loteriasdominicanas = { ok: false, error: e.message, status: e.response?.status || null };
  }

  // 3. Enloteria (prueba directa con Leidsa, usando la lógica robusta por clases CSS)
  try {
    const r = await axios.get('https://enloteria.com/resultados-leidsa-hoy', { headers: HEADERS, timeout: 15000 });
    const nums = extraerResultadoHoyEnloteria(r.data, 3);
    resultado.enloteria = { ok: true, status: r.status, numeros_leidsa_hoy: nums, funciono: nums.length === 3, nota: nums.length === 0 ? 'Puede ser normal si el sorteo de hoy aun no ha salido' : undefined };
  } catch (e) {
    resultado.enloteria = { ok: false, error: e.message, status: e.response?.status || null };
  }

  // 3b. Wuloteria (Cuarteta + Pega 3 Más)
  try {
    const r = await axios.get('https://wuloteria.com/', { headers: HEADERS, timeout: 15000 });
    const todos = parsearWuloteria(r.data);
    const interes = todos.filter(x => WULOTERIA_CUARTETAS[x.slug] || WULOTERIA_ESPECIALES[x.slug]);
    resultado.wuloteria = { ok: true, status: r.status, sorteos_leidos: todos.length, funciono: interes.length > 0,
      cuartetas_y_especiales: interes.map(x => `${x.fecha} ${x.slug}: ${x.numeros.join('-')}`) };
  } catch (e) {
    resultado.wuloteria = { ok: false, error: e.message, status: e.response?.status || null };
  }

  // 4. Yelu
  try {
    const r = await axios.get('https://www.yelu.do/lottery/results/gana-mas', { headers: HEADERS, timeout: 15000 });
    resultado.yelu = { ok: true, status: r.status, tamano_html: r.data.length };
  } catch (e) {
    resultado.yelu = { ok: false, error: e.message, status: e.response?.status || null };
  }

  return resultado;
}

// ── MÁQUINA DEL TIEMPO (BACKFILL RESTAURADO) ───────────────────────────────
let estadoBackfill = { activo: false, inicio: null, log: [], resumen: null };

function logBF(msg) {
  console.log(`[BACKFILL] ${msg}`);
  estadoBackfill.log.push(msg);
  if (estadoBackfill.log.length > 200) estadoBackfill.log.shift();
}

function listaFechas(desde, hasta) {
  const fechas = [];
  let d = new Date(desde + 'T12:00:00Z');
  const fin = new Date(hasta + 'T12:00:00Z');
  while (d <= fin && fechas.length < 15) {
    fechas.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return fechas;
}

async function ejecutarBackfill(desde, hasta, guardar) {
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  try {
    const fechas = listaFechas(desde, hasta);
    logBF(`Rango: ${fechas[0]} a ${fechas[fechas.length - 1]} (${fechas.length} dias) - guardar=${guardar}`);

    const existentes = {};
    if (SUPABASE_ACTIVO) {
      try {
        const r = await axios.get(
          `${SUPABASE_URL}/rest/v1/historico?select=fecha,sorteos,cuartetas,especiales&fecha=gte.${fechas[0]}&fecha=lte.${fechas[fechas.length - 1]}`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 15000 }
        );
        for (const row of r.data) existentes[row.fecha] = row;
        logBF(`Supabase: ${r.data.length} dias ya existen en el rango`);
      } catch (e) { logBF(`AVISO no pude leer Supabase: ${e.message}`); }
    }

    const quinielasPorDia = {};
    for (const f of fechas) {
      quinielasPorDia[f] = {};
      try {
        const res = await axios.get(`https://enloteria.com/resultados-loterias-${f}`, { headers: HEADERS, timeout: 15000 });
        const tarjetas = parsearEnloteria(res.data);
        let n = 0;
        for (const t of tarjetas) {
          if (t.fecha !== f || !t.clave) continue;
          const nums = t.numeros.slice(0, 3);
          if (nums.length < 3 || nums.every(x => x === nums[0])) continue;
          quinielasPorDia[f][t.clave] = nums; n++;
        }
        logBF(`${f}: ${n} quinielas encontradas`);
      } catch (e) {
        logBF(`${f}: AVISO ${e.message}`);
      }
      await pausa(1300);
    }

    const slugsMalos = new Set();
    const especialesPorDia = {};
    for (const f of fechas) especialesPorDia[f] = {};
    const plantilla = crearJuegosEspeciales();
    const cachePag = {};
    for (const [clave, slug] of Object.entries(ESPECIALES_ENLOTERIA)) {
      const juego = plantilla[clave];
      if (!juego) continue;
      try {
        const re = ESPECIALES_ENLOTERIA_RE[clave];
        const ck = slug + '|' + (re ? re.source : '');
        if (!cachePag[ck]) {
          const res = await axios.get(`https://enloteria.com/resultados-${slug}`, { headers: HEADERS, timeout: 15000 });
          cachePag[ck] = parsearPaginaJuegoEnloteria(res.data, re);
          await pausa(1300);
        }
        let n = 0;
        for (const t of cachePag[ck]) {
          if (!especialesPorDia[t.fecha]) continue; 
          const validos = t.numeros.filter(x => x >= juego.rango[0] && x <= juego.rango[1]);
          const esDig = juego.tipo === 'pega3' || juego.tipo === 'pega4';
          const usar = esDig ? validos : [...new Set(validos)];
          if (usar.length >= juego.cant) { especialesPorDia[t.fecha][clave] = usar.slice(0, juego.cant); n++; }
        }
        logBF(`Especial ${clave} (${slug}): ${n} dias en rango (portada)`);
      } catch (e) {
        logBF(`Especial ${clave} (${slug}): AVISO ${e.message}`);
        slugsMalos.add(slug); 
      }
    }

    for (const [clave, slug] of Object.entries(ESPECIALES_ENLOTERIA)) {
      const juego = plantilla[clave];
      if (!juego || slugsMalos.has(slug)) continue;
      const re = ESPECIALES_ENLOTERIA_RE[clave];
      let nProf = 0, n404 = 0;
      for (const f of fechas) {
        if (especialesPorDia[f][clave]) continue; 
        try {
          const res = await axios.get(`https://enloteria.com/resultados-${slug}-${f}`, { headers: HEADERS, timeout: 15000 });
          const tarjetas = parsearPaginaJuegoEnloteria(res.data, re);
          const t = tarjetas.find(x => x.fecha === f);
          if (t) {
            const validos = t.numeros.filter(x => x >= juego.rango[0] && x <= juego.rango[1]);
            const esDig = juego.tipo === 'pega3' || juego.tipo === 'pega4';
            const usar = esDig ? validos : [...new Set(validos)];
            if (usar.length >= juego.cant) { especialesPorDia[f][clave] = usar.slice(0, juego.cant); nProf++; }
          }
        } catch (e) { n404++; }
        await pausa(1100);
      }
      if (nProf > 0 || n404 > 0) logBF(`Especial ${clave} EXCAVACION: +${nProf} fechas antiguas rescatadas`);
    }

    const resumen = [];
    for (const f of fechas) {
      const base = existentes[f] || { fecha: f, sorteos: crearSorteos(), cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales() };
      base.sorteos = base.sorteos || crearSorteos();
      base.cuartetas = base.cuartetas || crearCuartetas();
      base.especiales = base.especiales || crearJuegosEspeciales();
      let nuevos = 0;
      for (const [clave, nums] of Object.entries(quinielasPorDia[f] || {})) {
        const s = base.sorteos[clave];
        if (s && (!s.numeros || s.numeros.length < 3)) { s.numeros = nums; s.estado = 'disponible'; nuevos++; }
      }
      for (const [clave, nums] of Object.entries(especialesPorDia[f] || {})) {
        const j = base.especiales[clave];
        if (j && (!j.numeros || j.numeros.length === 0)) { j.numeros = nums; j.estado = 'disponible'; nuevos++; }
      }
      let guardado = false;
      if (guardar && nuevos > 0) guardado = await guardarEnSupabase(base);
      resumen.push({ fecha: f, existia: !!existentes[f], nuevos, guardado });
      logBF(`${f}: +${nuevos} sorteos nuevos recuperados ${guardar ? (guardado ? '-> GUARDADO OK' : '-> ERROR GUARDANDO') : '(Simulacion)'}`);
    }
    estadoBackfill.resumen = resumen;
    logBF('✅ Backfill terminado con éxito.');
  } catch (e) {
    logBF(`❌ ERROR GENERAL: ${e.message}`);
  } finally {
    estadoBackfill.activo = false;
  }
}

// ── 🎯 CAZADOR DE ACIERTOS ──────────────────────────────────────────────────
function radarPuntoWF(clave) {
  const dias = [...estado.historico].filter(h => h.sorteos && h.sorteos[clave] && h.sorteos[clave].numeros && h.sorteos[clave].numeros.length >= 3).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).map(h => h.sorteos[clave].numeros.slice(0, 3).map(Number));
  let ev = 0, ac = 0;
  for (let i = 2; i < dias.length; i++) {
    const score = {};
    for (let j = 0; j < i; j++) {
      const rec = j + 1; const n = dias[j];
      if (n[0] !== undefined) score[n[0]] = (score[n[0]] || 0) + 60 * rec;
      if (n[1] !== undefined) score[n[1]] = (score[n[1]] || 0) + 8 * rec;
      if (n[2] !== undefined) score[n[2]] = (score[n[2]] || 0) + 4 * rec;
    }
    const ent = Object.entries(score).sort((a, b) => b[1] - a[1]);
    if (!ent.length) continue;
    ev++;
    if (dias[i].includes(+ent[0][0])) ac++;
  }
  return { ac, ev, tasa: ev ? (100 * ac / ev) : 0 };
}

async function cazarAciertos({ enviar = true } = {}) {
  const dias = [...estado.historico].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  const f2 = n => String(n).padStart(2, '0');
  const avisos = [];
  let totalSorteos = 0, totalAciertos = 0;

  for (const [clave, s] of Object.entries(estado.sorteos)) {
    if (!s.numeros || s.numeros.length < 3) continue;
    const hoy = new Set(s.numeros.map(Number));
    const salio = s.numeros.map(f2).join('-');
    const serie = [];
    for (const d of dias) {
      const ds = d.sorteos && d.sorteos[clave];
      if (ds && ds.numeros && ds.numeros.length >= 3) serie.push(ds.numeros.map(Number));
    }

    if (serie.length >= 2 && !yaChequeado[`${clave}|radar`]) {
      const pesos = {};
      serie.forEach((nums, j) => {
        const w = 0.5 + 0.5 * (j + 1) / serie.length;
        nums.forEach((n, pos) => pesos[n] = (pesos[n] || 0) + w * (pos === 0 ? 60 : pos === 1 ? 8 : 4));
      });
      const top = Object.entries(pesos).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => +x[0]);
      if ([...new Set(top)].filter(n => hoy.has(n)).length >= 2) {
        avisos.push(`🎯 <b>Radar top-2 ¡PALÉ!</b> — ${s.nombre}\n     jugó <b>${top.map(f2).join('-')}</b> · salió ${salio}`);
        totalAciertos++;
      }
      yaChequeado[`${clave}|radar`] = true;
    }

    if (!yaChequeado[`${clave}|punto`] && yaEnviado(`radar|${clave}`)) yaChequeado[`${clave}|punto`] = true;
    if (!yaChequeado[`${clave}|punto`]) {
      if (enviar) await marcarEnviado(`radar|${clave}`);
      totalSorteos++;
      if (serie.length >= 2) {
        const pesosP = {};
        serie.forEach((nums, j) => {
          const w = (j + 1) /* v9.10: el más reciente pesa más */;
          if (nums[0] !== undefined) pesosP[nums[0]] = (pesosP[nums[0]] || 0) + 60 * w;
          if (nums[1] !== undefined) pesosP[nums[1]] = (pesosP[nums[1]] || 0) + 8 * w;
          if (nums[2] !== undefined) pesosP[nums[2]] = (pesosP[nums[2]] || 0) + 4 * w;
        });
        const top1 = Object.entries(pesosP).sort((a, b) => b[1] - a[1])[0];
        const wf = radarPuntoWF(clave);
        if (top1 && hoy.has(+top1[0])) {
          totalAciertos++;
          avisos.push(`✅ <b>${s.nombre}</b> — salió ${salio}\n     🎯 Punto: predijo <b>${f2(+top1[0])}</b> ¡ACERTÓ! · lleva ${wf.ac}/${wf.ev} (${wf.tasa.toFixed(1)}% vs azar 3%)`);
        } else if (top1) {
          avisos.push(`❌ <b>${s.nombre}</b> — salió ${salio}\n     predijo <b>${f2(+top1[0])}</b> · no acertó · lleva ${wf.ac}/${wf.ev} (${wf.tasa.toFixed(1)}%)`);
        }
      } else {
        avisos.push(`⚪ <b>${s.nombre}</b> — salió ${salio}\n     (sin historial suficiente aún)`);
      }
      yaChequeado[`${clave}|punto`] = true;
    }
  }

  // v9.28: solo se avisa cuando ACIERTA (el ❌ ya sale en el mensaje de resultados); el total llega en la noche
  const aciertosRadar = avisos.filter(a => a.startsWith('✅'));
  if (enviar && aciertosRadar.length && TG_ACTIVO) await enviarTelegram(
    `🎯 <b>RADAR PUNTO ¡ACERTÓ!</b> — ${fechaRD()} ${horaRD()}\n\n` + aciertosRadar.join('\n\n') +
    `\n\n<i>El total del día llega en la noche.</i>`
  );
  return avisos;
}

// Resumen de la noche: TODOS los sorteos del día juntos (se recalcula desde cero,
// así no depende de reinicios del servidor).
let radarResumenEnviado = null;
async function enviarResumenRadarDelDia() {
  if (!TG_ACTIVO) return;
  const hoy = fechaRD();
  if (radarResumenEnviado === hoy || minutosActualesRD() < 23 * 60 + 10) return;
  radarResumenEnviado = hoy;
  if (yaEnviado('resumen-radar')) return;
  await marcarEnviado('resumen-radar');
  const f2 = n => String(n).padStart(2, '0');
  const lineas = []; let ev = 0, ac = 0, elegibles = 0;
  for (const [clave, s] of Object.entries(estado.sorteos)) {
    if (!s.numeros || s.numeros.length < 3) continue;
    const serie = [...estado.historico].filter(d => d.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
      .map(d => d.sorteos && d.sorteos[clave]).filter(x => x && x.numeros && x.numeros.length >= 3).map(x => x.numeros.map(Number));
    if (serie.length < 2) continue;
    const pesos = {};
    serie.forEach((nums, j) => { const w = (j + 1) /* v9.10: el más reciente pesa más */; [60, 8, 4].forEach((p, i) => { if (nums[i] !== undefined) pesos[nums[i]] = (pesos[nums[i]] || 0) + p * w; }); });
    const top = Object.entries(pesos).sort((a, b) => b[1] - a[1])[0];
    if (!top) continue;
    const hit = s.numeros.map(Number).includes(+top[0]);
    ev++; if (hit) ac++;
    let rec = null; try { rec = radarPuntoWF(clave); } catch (e) {}
    // Solo se muestran las loterías donde el método va por encima del azar (3%) en su historial
    if (rec && rec.ev >= 30 && rec.ac / rec.ev > 0.0297) { elegibles++; if (hit) lineas.push(`${hit ? '✅' : '❌'} ${s.nombre}: predijo <b>${f2(+top[0])}</b> · salió ${s.numeros.map(f2).join('-')} <i>(${(100 * rec.ac / rec.ev).toFixed(1)}% en ${rec.ev})</i>`); }
  }
  if (!ev) return;
  const esperado = (ev * 0.0297).toFixed(1);
  // v9.35: lo normal del día y el acumulado, para ver si el día fue raro o normal
  const pAc = (k) => { let c = 1; for (let i = 0; i < k; i++) c = c * (ev - i) / (i + 1); return c * Math.pow(0.0297, k) * Math.pow(1 - 0.0297, ev - k); };
  const pctDia = Math.round(100 * pAc(ac));
  let tAc = 0, tEv = 0; for (const k of Object.keys(estado.sorteos)) { try { const w = radarPuntoWF(k); tAc += w.ac; tEv += w.ev; } catch (e) {} }
  const acum = tEv ? `\nAcumulado: <b>${tAc} de ${tEv.toLocaleString('en-US')}</b> (${(100 * tAc / tEv).toFixed(1)}%) · el azar da 3.0%` : '';
  await enviarTelegram(`📊 <b>RADAR PUNTO — RESUMEN DEL DÍA</b> ${hoy}\nHoy: <b>${ac} de ${ev}</b> (por azar ~${esperado}; un día así pasa el ${pctDia}% de las veces)${acum}\n\n${lineas.length ? `<b>Aciertos de hoy (solo en las ${elegibles} loterías donde el método va por encima del azar):</b>\n` + lineas.join('\n') : `Ningún acierto hoy en las ${elegibles} loterías donde el método va por encima del azar.`}`);
}

// ── PREDICCIÓN ANTICIPADA — SCORE COMBINADO DE 3 SEÑALES ──────────────────
// Señal 1 — Frecuencia ponderada por posición y recencia (igual que Radar punto)
// Señal 2 — Bonus de adyacencia: si el número tiene un adyacente frecuente que
//           ya salió HOY en esta misma lotería u otras, sube su score
// Señal 3 — Bonus de vencimiento: si el número lleva más sorteos que su ciclo
//           promedio sin aparecer, está "vencido" y sube proporcionalmente
// Señal 4 — Contexto del día: números repetidos en 2+ loterías distintas hoy
function calcularPrediccionConContextoDelDia(clave) {
  const dias = [...estado.historico].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  const serie = [];
  for (const d of dias) {
    const ds = d.sorteos && d.sorteos[clave];
    if (ds && ds.numeros && ds.numeros.length >= 3) serie.push(ds.numeros.map(Number));
  }
  if (!serie.length) return { top1: null, top3: [], scoreDetalle: {}, diasHistoricos: 0, contextoHoy: [] };

  // — SEÑAL 1: frecuencia ponderada por posición y recencia —
  const score = {};
  serie.forEach((nums, j) => {
    const w = (j + 1) /* v9.10: el más reciente pesa más */;
    if (nums[0] !== undefined) score[nums[0]] = (score[nums[0]] || 0) + 60 * w;
    if (nums[1] !== undefined) score[nums[1]] = (score[nums[1]] || 0) + 8 * w;
    if (nums[2] !== undefined) score[nums[2]] = (score[nums[2]] || 0) + 4 * w;
  });

  // v9.6: el laboratorio de 100 días (21 métodos) no encontró NINGUNO mejor que el azar.
  // Adyacentes y repetidos del día eran ideas para el Kino: en las quinielas
  // queda SOLO frecuencia + posición. Las señales 2-4 se dejan apagadas.
  const SOLO_FRECUENCIA = true;
  // — SEÑAL 2: bonus de adyacencia —
  // Calcula qué pares consecutivos aparecen juntos más veces en el historial,
  // luego refuerza los números cuyo adyacente más frecuente YA salió hoy en
  // cualquier lotería (señal fuerte) o en el historial (señal moderada).
  const adjFreq = {};
  for (const nums of serie) {
    const s = new Set(nums);
    for (const n of nums) if (s.has(n + 1)) { const k = `${n}-${n+1}`; adjFreq[k] = (adjFreq[k] || 0) + 1; }
  }
  const salidasHoyTodas = new Set();
  for (const [, s] of Object.entries(estado.sorteos)) {
    if (s.numeros) for (const n of s.numeros) salidasHoyTodas.add(n);
  }
  const PESO_ADJ_HOY = 55;
  const PESO_ADJ_HIST = 15;
  if (!SOLO_FRECUENCIA) for (const [par, veces] of Object.entries(adjFreq)) {
    const [a, b] = par.split('-').map(Number);
    if (salidasHoyTodas.has(b)) score[a] = (score[a] || 0) + veces * PESO_ADJ_HOY;
    if (salidasHoyTodas.has(a)) score[b] = (score[b] || 0) + veces * PESO_ADJ_HOY;
    score[a] = (score[a] || 0) + veces * PESO_ADJ_HIST;
    score[b] = (score[b] || 0) + veces * PESO_ADJ_HIST;
  }

  // — SEÑAL 3: bonus de vencimiento (ciclo) —
  // Para cada número, calcula cuántos sorteos pasan en promedio entre una
  // aparición y la siguiente (su "ciclo"). Si lleva más sorteos que ese
  // ciclo sin aparecer, está "vencido" — le suma puntos proporcionales.
  const ultimaAparicion = {}; // número → índice del último sorteo donde salió
  const intervalos = {};       // número → lista de gaps entre apariciones
  serie.forEach((nums, idx) => {
    for (const n of nums) {
      if (ultimaAparicion[n] !== undefined) {
        const gap = idx - ultimaAparicion[n];
        if (!intervalos[n]) intervalos[n] = [];
        intervalos[n].push(gap);
      }
      ultimaAparicion[n] = idx;
    }
  });
  const totalSorteos = serie.length;
  const PESO_VENCIMIENTO = 40;
  for (let n = 0; n <= 99; n++) {
    const cicloPromedio = intervalos[n] && intervalos[n].length
      ? intervalos[n].reduce((a, b) => a + b, 0) / intervalos[n].length
      : null;
    const sorteosSinSalir = ultimaAparicion[n] !== undefined
      ? totalSorteos - 1 - ultimaAparicion[n]
      : totalSorteos; // nunca salió → totalmente vencido
    if (!SOLO_FRECUENCIA && cicloPromedio && sorteosSinSalir > cicloPromedio) {
      const vencimiento = (sorteosSinSalir - cicloPromedio) / cicloPromedio; // 0..N
      score[n] = (score[n] || 0) + Math.min(vencimiento, 3) * PESO_VENCIMIENTO;
    }
  }

  // — SEÑAL 4: contexto del día con peso diferenciado por horario —
  // Las loterías de la noche muestran más coincidencias con los repetidos
  // del día — les damos el doble de peso. Además distinguimos loterías
  // locales dominicanas vs externas (Florida, New York): un número que
  // repite en 3 loterías locales es señal más fuerte que uno que repite
  // entre New York y una local.
  const LOTERIAS_NOCTURNAS = new Set(['king_n','loteka','laprimera_n','leidsa','nacional','anguila_nn','new_york_n','florida_n']);
  const LOTERIAS_EXTERNAS  = new Set(['new_york_t','new_york_n','florida_d','florida_n']);
  const esNocturna = LOTERIAS_NOCTURNAS.has(clave);

  const numerosDeHoy = {};
  for (const [k, s] of Object.entries(estado.sorteos)) {
    if (k === clave) continue;
    if (s.numeros && s.numeros.length >= 3) {
      for (const n of s.numeros) {
        if (!numerosDeHoy[n]) numerosDeHoy[n] = { lots: [], externas: 0 };
        numerosDeHoy[n].lots.push(s.nombre);
        if (LOTERIAS_EXTERNAS.has(k)) numerosDeHoy[n].externas++;
      }
    }
  }
  const repetidosHoy = Object.entries(numerosDeHoy).filter(([, d]) => d.lots.length >= 2);

  // Peso base: 35 diurnas, 70 nocturnas (doble por mayor coincidencia observada)
  // Factor local: 1.5x si 2+ repeticiones son de loterías locales
  const PESO_BASE = esNocturna ? 70 : 35;
  if (!SOLO_FRECUENCIA) for (const [n, d] of repetidosHoy) {
    const locales = d.lots.length - d.externas;
    const factorLocal = locales >= 2 ? 1.5 : locales === 1 ? 1.0 : 0.5;
    score[n] = (score[n] || 0) + d.lots.length * PESO_BASE * factorLocal;
  }

  const ranking = Object.entries(score).sort((a, b) => b[1] - a[1]).map(([n]) => +n);

  const scoreDetalle = {};
  for (const [n, v] of Object.entries(score)) scoreDetalle[+n] = Math.round(v);

  return {
    top1: ranking[0],
    top3: ranking.slice(0, 3),
    scoreDetalle,
    diasHistoricos: serie.length,
    contextoHoy: repetidosHoy
      .map(([n, d]) => ({ numero: +n, loterias: d.lots }))
      .sort((a, b) => b.loterias.length - a.loterias.length),
  };
}

async function revisarYEnviarPredicciones() {
  if (!TG_ACTIVO) return;
  const ahora = minutosActualesRD();
  const VENTANA_MIN = 75; // manda predicción hasta 75 min antes del cierre
  const avisos = [];

  for (const [clave, s] of Object.entries(estado.sorteos)) {
    if (yaPredicho[clave]) continue;
    if (yaEnviado(`pred|${clave}`)) { yaPredicho[clave] = true; continue; }
    if (s.numeros && s.numeros.length >= 3) { yaPredicho[clave] = true; continue; }
    const minutosSorteo = horaTextoAMinutos(s.hora);
    if (minutosSorteo === null) continue;
    const faltan = minutosSorteo - ahora;
    if (faltan < 0 || faltan > VENTANA_MIN) continue;

    const pred = calcularPrediccionConContextoDelDia(clave);
    if (pred.diasHistoricos < 5) { yaPredicho[clave] = true; continue; }

    yaPredicho[clave] = true;
    await marcarEnviado(`pred|${clave}`);
    // Guarda también el scoreDetalle y la fecha para el dashboard de precisión
    s.prediccion = {
      top1: pred.top1,
      top3: pred.top3,
      scoreDetalle: pred.scoreDetalle,
      hora_calculo: horaRD(),
      contexto_dia: pred.contextoHoy,
      fecha: fechaRD(),
    };

    const f2 = n => String(n).padStart(2, '0');

    // Construir resumen de repetidos del día en este momento
    const conteoActual = {};
    for (const [, sv] of Object.entries(estado.sorteos)) {
      if (sv.numeros && sv.numeros.length >= 3) {
        for (const n of sv.numeros) {
          if (!conteoActual[n]) conteoActual[n] = [];
          if (!conteoActual[n].includes(sv.nombre)) conteoActual[n].push(sv.nombre);
        }
      }
    }
    const repsActuales = Object.entries(conteoActual)
      .filter(([, lots]) => lots.length >= 2)
      .sort((a, b) => b[1].length - a[1].length);

    const ctxTxt = repsActuales.length ? `\n     ⚡ Repetidos hoy: ${repsActuales.map(([n]) => f2(+n)).join(' · ')}` : '';

    const auto = AUTO.loterias.includes(clave) ? `\n     🤖 se registra: Punto ${f2(pred.top1)} · Palé ${pred.top3.slice(0, 2).map(f2).join('-')} · Tripleta ${pred.top3.map(f2).join('-')}` : '';
    avisos.push(`🔮 <b>${s.nombre}</b> — cierra ${s.hora}\n     Punto: <b>${f2(pred.top1)}</b> · Top-3: <b>${pred.top3.map(f2).join('-')}</b>${auto}${ctxTxt}`);
  }

  if (avisos.length) {
    await enviarTelegram(`🔮 <b>PREDICCIONES DEL MOMENTO</b> — ${fechaRD()}\n\n` + avisos.join('\n\n') +
      `\n\n<i>Método: frecuencia + posición (los ⚡ repetidos son solo informativos).</i>`);
    guardarEnDisco();
    await guardarEnSupabase({ fecha: estado.fecha, sorteos: estado.sorteos, cuartetas: estado.cuartetas, especiales: estado.especiales, anguilas: estado.anguilas });
  }
}


// CORS: solo el sitio público, la propia app en Render y pruebas locales (antes era '*': cualquier página podía llamar a la API)
const CORS_PERMITIDOS = [/^https:\/\/reydis\.github\.io$/, /^https:\/\/reydis-bot-service\.onrender\.com$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
(process.env.CORS_EXTRA || '').split(',').map(x => x.trim()).filter(Boolean).forEach(o => CORS_PERMITIDOS.push(new RegExp('^' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')));
app.use(cors({ origin: (o, cb) => cb(null, !o || CORS_PERMITIDOS.some(r => r.test(o))) }));
app.use(express.json({ limit: '6mb' })); // 6 MB: caben las fotos de tickets que manda la página
// 🔒 Endpoints que escriben, borran, gastan fuentes o muestran información interna: piden la clave del panel (cabecera x-panel-clave o ?clave=).
// Si todavía no existe PANEL_CLAVE en Render, no se bloquea nada (para no romper la app) y se avisa una vez al Ojo.
const RUTAS_CON_CLAVE = [/^\/api\/backfill-(?!estado$)/, /^\/api\/debug/, /^\/api\/enloteria-importar/, /^\/api\/sitio-probar/];
const POST_CON_CLAVE = [/^\/api\/jugada(\/borrar)?$/, /^\/api\/presupuesto$/, /^\/api\/lab\/(estrategias|borrar)$/];
let _avisoSinClave = false;
app.use((req, res, next) => {
  const p = req.path;
  const protegido = RUTAS_CON_CLAVE.some(r => r.test(p)) || (req.method === 'POST' && POST_CON_CLAVE.some(r => r.test(p)));
  if (!protegido) return next();
  if (!process.env.PANEL_CLAVE) {
    if (!_avisoSinClave) { _avisoSinClave = true; console.error('⚠️ Falta PANEL_CLAVE: los endpoints que escriben siguen abiertos.'); try { ojoEnviar('⚠️ <b>Falta la variable PANEL_CLAVE en Render.</b> Los enlaces que escriben o borran datos siguen abiertos. Créala en Render → Environment (una clave larga que solo tú sepas) y quedan protegidos.'); } catch (e) {} }
    return next();
  }
  if (panelClaveOk(req, res)) next();
});

let sincronizando = false;

// 🛰️ Vigía de fuentes: si 3 o más quinielas llevan 45+ minutos sin resultado (y ya pasaron menos de 4 horas), avisa UNA vez al Ojo (máx. 1 aviso cada 3 horas)
async function vigiaFuentes() {
  const ahora = minutosActualesRD();
  const tarde = Object.entries(estado.sorteos).filter(([k, s]) => { const m = horaTextoAMinutos(s.hora); return m !== null && s.numeros.length < 3 && ahora - m >= 45 && ahora - m <= 240; });
  if (tarde.length < 3) return;
  const tag = 'vigia-fuentes|' + Math.floor(ahora / 180);
  if (yaEnviado(tag)) return;
  await marcarEnviado(tag);
  await ojoEnviar(`⚠️ <b>Fuentes sin respuesta</b>\n${tarde.length} sorteos ya debían estar y no llegaron:\n${tarde.slice(0, 8).map(([k, s]) => `• ${s.nombre} (${s.hora})`).join('\n')}\nSigo intentando en cada vuelta.`);
}

async function sincronizar() {
  if (sincronizando) return;
  sincronizando = true;
  try {
    const hoy = fechaRD();
    if (hoy !== estado.fecha) {
      const snapshot = { fecha: estado.fecha, sorteos: JSON.parse(JSON.stringify(estado.sorteos)), cuartetas: JSON.parse(JSON.stringify(estado.cuartetas)), especiales: JSON.parse(JSON.stringify(estado.especiales)), anguilas: JSON.parse(JSON.stringify(estado.anguilas || {})) };
      estado.historico.unshift(snapshot);
      if (estado.historico.length > 90) estado.historico.pop();
      estado.sorteos = crearSorteos(); estado.cuartetas = crearCuartetas(); estado.especiales = crearJuegosEspeciales(); estado.anguilas = crearAnguilasHora(); estado._anguilaMVerificada = false; estado.fecha = hoy;
      Object.keys(yaNotificado).forEach(k => delete yaNotificado[k]); Object.keys(yaChequeado).forEach(k => delete yaChequeado[k]); Object.keys(yaPredicho).forEach(k => delete yaPredicho[k]);
      guardarEnDisco(); await guardarEnSupabase(snapshot);
    }

    await cargarEnviados(); // nuevo día → lista vacía; mismo día → no hace nada
    aplicarHorasDelDia();
    await scrapeConectateAPI();
    if (Object.values(estado.sorteos).filter(s => s.numeros.length < 3).length > 0) await scrapeLotDominicanas();
    if (Object.values(estado.sorteos).filter(s => s.numeros.length < 3).length > 0) await scrapeEnloteria();
    if (Object.values(estado.sorteos).filter(s => s.numeros.length < 3).length > 0) await scrapeYelu();

    await scrapeExtrasLoteria();
    await scrapeWuloteria(); // Cuarteta + Pega 3 Más (fuente principal) y respaldo de Kino/MegaChance/Quemaito
    if (Object.values(estado.cuartetas).filter(c => c.numeros.length < 4).length > 0) await scrapeCuartetaLotDominicanas();
    if (Object.values(estado.especiales).filter(e => e.numeros.length < e.cant).length > 0) await scrapeEspecialesEnloteria();
    await scrapeEspecialesNuevos();
    
    estado.hora_actualizacion = horaRD();
    guardarEnDisco();
    await guardarEnSupabase({ fecha: estado.fecha, sorteos: estado.sorteos, cuartetas: estado.cuartetas, especiales: estado.especiales, anguilas: estado.anguilas });
    // Cada paso en su propio try: si uno falla, los demás siguen corriendo
    const paso = async (nombre, fn) => { try { await fn(); } catch (e) { console.error(`⚠️ [${nombre}]`, e.message); } };
    await paso('jugadas-auto', generarJugadasAutomaticas);
    await paso('evaluar-auto', evaluarJugadasAutomaticas);
    await paso('lab-generar', labGenerar);
    await paso('lab-evaluar', labEvaluar);
    await paso('nuevos-sorteos', notificarNuevosSorteos);
    await paso('aciertos', () => cazarAciertos({ enviar: true }));
    await paso('predicciones', revisarYEnviarPredicciones);
    await paso('ojo', () => ojoTickSeguro(true));
    await paso('vigia-fuentes', vigiaFuentes);
    await paso('jugadas-personales', notificarJugadasPersonales);
    await paso('resumen-radar', enviarResumenRadarDelDia);
    await paso('resumen-auto', enviarResumenAutoDelDia);
    await paso('teoria-repetidos', enviarAnalisisRepetidos);
    await paso('lab-resumen', labResumenNoche);
    await paso('detector-sesgo', detectorSemanal);
    await paso('explorador', exploradorSemanal);
    await paso('kino-evo', kinoExploradorDiario);
  } catch(e) { console.error('⚠️ Error en sincronizar:', e.message); } finally { sincronizando = false; }
}

setInterval(sincronizar, 15 * 60 * 1000);
// ⏱️ El Ojo (tickets del día, avisos de hora) corre también cada 2 min por su cuenta; antes solo corría tras cada sincronización (cada 15 min) y los tickets llegaban hasta 14 min tarde. Un candado evita que dos corran a la vez.
let ojoOcupado = false;
async function ojoTickSeguro(desdeSync) {
  if (ojoOcupado || (!desdeSync && sincronizando)) return;
  ojoOcupado = true;
  try { await ojoTick(); } finally { ojoOcupado = false; }
}
setInterval(() => { ojoTickSeguro(false).catch(e => console.error('⚠️ ojo-tick:', e.message)); }, 2 * 60 * 1000); 
// ⚡ Carril rápido: cada 2 min, SOLO si hay un sorteo que ya debió salir (últimos 30 min) y aún no tiene sus números
setInterval(() => {
  const ahora = minutosActualesRD();
  const debeEstar = (o, n) => { const m = horaTextoAMinutos(o.hora); return m !== null && o.numeros.length < n && ahora >= m && ahora - m <= 30; };
  const hayPendiente = Object.values(estado.sorteos).some(s => debeEstar(s, 3))
    || Object.values(estado.cuartetas).some(c => debeEstar(c, 4))
    || Object.values(estado.especiales).some(e => debeEstar(e, e.cant));
  if (hayPendiente) sincronizar();
}, 2 * 60 * 1000);

// 🌐 Reloj del sitio público: la ejecución automática de GitHub se salta horas (sobre todo de madrugada),
// así que el bot mismo pide la publicación: a las 12:01 AM (día nuevo) y luego una vez cada hora, pasado el minuto 5.
let sitioHoraPedida = '';
setInterval(() => {
  const min = minutosActualesRD(), h = Math.floor(min / 60), m = min % 60;
  const clave = fechaRD() + '|' + h;
  if (sitioHoraPedida === clave) return;
  if (m >= 5 || (h === 0 && m >= 1)) { sitioHoraPedida = clave; dispararSitio(h === 0 ? 'día nuevo' : 'reloj de la hora'); }
}, 60 * 1000);

// ── ENDPOINTS Frontend y Diagnóstico ───────────────────────────────────────
let _syncHoyT = 0;
app.get('/api/hoy', async (req, res) => { if (Date.now() - _syncHoyT > 45000) { _syncHoyT = Date.now(); await sincronizar(); } res.json({ fecha: estado.fecha, hora_actualizacion: estado.hora_actualizacion, sorteos: estado.sorteos, cuartetas: estado.cuartetas, especiales: estado.especiales, anguilas: estado.anguilas || {} }); });
app.get('/api/sitio-probar', async (req, res) => { res.json({ token_configurado: !!GH_TOKEN, repo: GH_REPO, ...(await dispararSitio('prueba manual')) }); });
app.get('/api/historico', (req, res) => res.json({ historico: estado.historico, total: estado.historico.length }));
app.get('/api/debug', async (req, res) => {
  try {
    const r1 = await axios.get('https://www.conectate.com.do/loterias/api/widget', { headers: { ...HEADERS, 'Accept': 'application/json, text/plain, */*', 'X-Requested-With': 'XMLHttpRequest' }, timeout: 8000 });
    let items = Array.isArray(r1.data) ? r1.data : (r1.data?.data || []);
    res.json({ status: r1.status, total_items: items.length, todos_los_items: items.map(item => ({ game_title: item.game_title, today: item.today, date: item.date })) });
  } catch (e) { res.status(200).json({ error: e.message, status: e.response?.status }); }
});
app.get('/api/debug-db', async (req, res) => {
  if (!SUPABASE_ACTIVO) return res.json({ activo: false, mensaje: 'SUPABASE variables no configuradas.' });
  const datos = await cargarDeSupabase();
  if (datos === null) return res.json({ activo: true, conectado: false, mensaje: 'Conexión a Supabase falló.' });
  res.json({ activo: true, conectado: true, dias_guardados: datos.length, ultimas_fechas: datos.slice(0, 5).map(d => d.fecha) });
});
app.get('/api/debug-scrapers', async (req, res) => {
  const r = await diagnosticarFuentes();
  res.json(r);
});
// v9.25: la app (index.html) también se sirve desde aquí → https://reydis-bot-service.onrender.com/app (sin cuenta de nadie)
app.get(['/app', '/app/'], (req, res) => {
  const f = path.join(__dirname, 'index.html');
  if (!fs.existsSync(f)) return res.status(404).send('Falta subir index.html al repositorio de GitHub (junto a server.js).');
  res.set('Cache-Control', 'no-cache'); res.sendFile(f);
});
// 🆕 App nueva (en construcción, /app sigue igual): una pantalla de Inicio con los números del día y los resultados por compañía
app.get(['/app2', '/app2/'], (req, res) => {
  const f = path.join(__dirname, 'app2.html');
  if (!fs.existsSync(f)) return res.status(404).send('Falta app2.html en el repositorio.');
  res.set('Cache-Control', 'no-cache'); res.sendFile(f);
});
app.get('/app2-assets/:f', (req, res) => { // ícono, manifest y service worker de la app instalable
  const ok = { 'icon-192.png': 'image/png', 'icon-512.png': 'image/png', 'icon.svg': 'image/svg+xml', 'manifest.webmanifest': 'application/manifest+json' };
  const f = req.params.f; if (!ok[f]) return res.status(404).end();
  res.set('Content-Type', ok[f]); res.set('Cache-Control', 'public, max-age=3600'); res.sendFile(path.join(__dirname, 'app2-assets', f));
});
app.get('/app2-sw.js', (req, res) => { res.set('Content-Type', 'text/javascript'); res.set('Cache-Control', 'no-cache'); res.set('Service-Worker-Allowed', '/'); res.sendFile(path.join(__dirname, 'app2-assets', 'sw.js')); });
app.get('/api/inicio', async (req, res) => {
  try {
    if (Date.now() - _syncHoyT > 45000) { _syncHoyT = Date.now(); await sincronizar(); }
    let radar = [], anguila = [];
    try { radar = ojoRadarDelDia() || []; } catch (e) {}
    try { anguila = await angPicksPrincipal(); } catch (e) {}
    res.json({ fecha: estado.fecha, hora_actualizacion: estado.hora_actualizacion, radar, anguila, sorteos: estado.sorteos, cuartetas: estado.cuartetas, especiales: estado.especiales, anguilas: estado.anguilas || {} });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/', (req, res) => res.json({ version: 'v9.40-LOTO5-EVO', status: 'ok', fecha_rd: fechaRD() }));

// ── ENDPOINTS BACKFILL RESTAURADOS ─────────────────────────────────────────
app.get('/api/backfill-enloteria', (req, res) => {
  const { desde, hasta } = req.query;
  if (!desde || !hasta) return res.status(400).json({ error: 'Faltan desde/hasta. Ejemplo: ?desde=2026-08-05&hasta=2026-08-17' });
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const guardar = req.query.guardar === '1';
  ejecutarBackfill(desde, hasta, guardar);
  res.json({ iniciado: true, desde, hasta, modo: guardar ? 'GUARDAR EN SUPABASE' : 'SIMULACION' });
});

// Backfill específico para juegos especiales (Kino, Pega 3 Más, Loto, etc.)
// que la función general no cubre bien porque busca por quiniela.
// Uso: /api/backfill-especiales?desde=2026-08-01&hasta=2026-09-22&guardar=1
app.get('/api/backfill-especiales', async (req, res) => {
  const { desde, hasta } = req.query;
  if (!desde || !hasta) return res.status(400).json({ error: 'Faltan desde/hasta' });
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const guardar = req.query.guardar === '1';
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, desde, hasta, modo: guardar ? 'GUARDAR' : 'SIMULACION' });

  const pausa = ms => new Promise(r => setTimeout(r, ms));
  const logBF = msg => { console.log(`[BF-ESP] ${msg}`); estadoBackfill.log.push(msg); };

  try {
    const fechas = [];
    let d = new Date(desde + 'T12:00:00Z');
    const fin = new Date(hasta + 'T12:00:00Z');
    while (d <= fin && fechas.length < 60) { fechas.push(d.toISOString().slice(0,10)); d.setUTCDate(d.getUTCDate()+1); }

    // Cargar historial existente de Supabase
    const existentes = {};
    if (SUPABASE_ACTIVO) {
      try {
        const r = await axios.get(`${SUPABASE_URL}/rest/v1/historico?select=fecha,sorteos,cuartetas,especiales&fecha=gte.${fechas[0]}&fecha=lte.${fechas[fechas.length-1]}`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 15000 });
        for (const row of r.data) existentes[row.fecha] = row;
        logBF(`Supabase: ${r.data.length} días ya existen en rango`);
      } catch(e) { logBF(`AVISO Supabase: ${e.message}`); }
    }

    const resumen = [];
    for (const [slug, clave] of Object.entries(ENLOTERIA_ESPECIAL_SLUGS)) {
      const plantilla = crearJuegosEspeciales()[clave];
      if (!plantilla) continue;
      logBF(`Procesando ${clave} (${slug}) — ${fechas.length} fechas`);
      for (const f of fechas) {
        try {
          const res2 = await axios.get(`https://enloteria.com/resultados-${slug}-${f}`, { headers: HEADERS, timeout: 15000 });
          const nums = extraerResultadoHoyEnloteria(res2.data, plantilla.cant, f);
          if (nums.length === plantilla.cant) {
            const base = existentes[f] || { fecha: f, sorteos: crearSorteos(), cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales() };
            base.especiales = base.especiales || crearJuegosEspeciales();
            if (!base.especiales[clave] || base.especiales[clave].numeros.length < plantilla.cant) {
              base.especiales[clave] = { ...plantilla, numeros: nums, estado: 'disponible' };
              existentes[f] = base;
              if (guardar) await guardarEnSupabase(base);
              logBF(`${f} ${clave}: ${nums.join('-')} ${guardar ? '→ GUARDADO' : '(simulación)'}`);
              resumen.push({ fecha: f, clave, nums });
            }
          }
        } catch(e) {}
        await pausa(1200);
      }
    }
    logBF(`✅ Backfill especiales terminado. ${resumen.length} registros recuperados.`);
    estadoBackfill.resumen = resumen;
  } catch(e) { logBF(`❌ ERROR: ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});
app.get('/api/backfill-estado', (req, res) => res.json(estadoBackfill));

// Backfill de La Cuarteta y Pega 3 Más desde Wuloteria.
// Cada página de detalle trae los últimos ~10 sorteos (no tiene URLs por fecha),
// así que esto rellena aprox. los últimos 10 días.
// Uso: /api/backfill-wuloteria?guardar=1   (sin guardar=1 es simulación)
app.get('/api/backfill-wuloteria', async (req, res) => {
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const guardar = req.query.guardar === '1';
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, fuente: 'wuloteria', modo: guardar ? 'GUARDAR' : 'SIMULACION' });

  const logBF = msg => { console.log(`[BF-WU] ${msg}`); estadoBackfill.log.push(msg); };
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  try {
    const hoy = fechaRD();
    // 1. Juntar resultados por fecha
    const porFecha = {}; // { fecha: [{slug, numeros}] }
    const agregar = (r) => { (porFecha[r.fecha] = porFecha[r.fecha] || []).push(r); };
    try {
      const r = await axios.get('https://wuloteria.com/', { headers: HEADERS, timeout: 15000 });
      parsearWuloteria(r.data).filter(x => WULOTERIA_PAGINAS[x.slug]).forEach(agregar);
      logBF('Portada leída');
    } catch (e) { logBF(`AVISO portada: ${e.response?.status || e.message}`); }
    for (const [slug, ruta] of Object.entries(WULOTERIA_PAGINAS)) {
      try {
        const r = await axios.get(`https://wuloteria.com/loto/${ruta}`, { headers: HEADERS, timeout: 15000 });
        let encontrados = parsearHistorialWuloteria(r.data).map(x => ({ ...x, slug }));
        if (!encontrados.length) encontrados = parsearWuloteria(r.data).filter(x => x.slug === slug);
        encontrados.forEach(agregar);
        logBF(`${slug}: ${encontrados.length} sorteos en la página`);
      } catch (e) { logBF(`AVISO ${slug}: ${e.response?.status || e.message}`); }
      await pausa(1200);
    }
    const fechas = Object.keys(porFecha).filter(f => f < hoy).sort();
    if (!fechas.length) { logBF('Nada que rellenar (solo había resultados de hoy, o ninguno).'); return; }

    // 2. Cargar esos días de Supabase para no pisar lo que ya existe
    const existentes = {};
    if (SUPABASE_ACTIVO) {
      try {
        const r = await axios.get(`${SUPABASE_URL}/rest/v1/historico?select=fecha,sorteos,cuartetas,especiales&fecha=gte.${fechas[0]}&fecha=lte.${fechas[fechas.length-1]}`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 15000 });
        for (const row of r.data) existentes[row.fecha] = row;
      } catch (e) { logBF(`AVISO Supabase: ${e.message}`); }
    }

    // 3. Rellenar solo lo que falta
    const resumen = [];
    for (const f of fechas) {
      const base = existentes[f] || estado.historico.find(d => d.fecha === f) ||
                   { fecha: f, sorteos: crearSorteos(), cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales() };
      base.cuartetas = base.cuartetas || crearCuartetas();
      base.especiales = base.especiales || crearJuegosEspeciales();
      let cambio = false;
      for (const r of porFecha[f]) {
        const kc = WULOTERIA_CUARTETAS[r.slug];
        if (kc && r.numeros.length === 4) {
          const c = base.cuartetas[kc] || crearCuartetas()[kc];
          if (!c.numeros || c.numeros.length < 4) {
            base.cuartetas[kc] = { ...c, numeros: r.numeros, estado: 'disponible' };
            cambio = true; resumen.push({ fecha: f, clave: kc, nums: r.numeros });
            logBF(`${f} ${kc}: ${r.numeros.join('-')}`);
          }
          continue;
        }
        const ke = WULOTERIA_ESPECIALES[r.slug];
        if (ke) {
          const plantilla = crearJuegosEspeciales()[ke];
          const j = base.especiales[ke] || plantilla;
          if (r.numeros.length === plantilla.cant && (!j.numeros || j.numeros.length < plantilla.cant)) {
            base.especiales[ke] = { ...plantilla, ...j, numeros: r.numeros, estado: 'disponible' };
            cambio = true; resumen.push({ fecha: f, clave: ke, nums: r.numeros });
            logBF(`${f} ${ke}: ${r.numeros.join('-')}`);
          }
        }
      }
      if (cambio && guardar) {
        if (!base.sorteos) base.sorteos = crearSorteos();
        await guardarEnSupabase(base);
        const idx = estado.historico.findIndex(d => d.fecha === f);
        if (idx >= 0) estado.historico[idx] = { ...estado.historico[idx], cuartetas: base.cuartetas, especiales: base.especiales };
      }
    }
    if (guardar) guardarEnDisco();
    logBF(`✅ Backfill Wuloteria terminado. ${resumen.length} registros ${guardar ? 'guardados' : '(simulación)'}.`);
    estadoBackfill.resumen = resumen;
  } catch (e) { logBF(`❌ ERROR: ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});

// ── JUGADAS PERSONALES → SUPABASE + NOTIFICACIÓN TELEGRAM ─────────────────
// Guarda tickets del usuario en Supabase para poder notificarle si gana/pierde.
// El frontend llama POST /api/jugada cuando agrega una jugada.
async function guardarJugadaSupabase(jugada) {
  if (!SUPABASE_ACTIVO) return false;
  try {
    await axios.post(`${SUPABASE_URL}/rest/v1/jugadas`,
      jugada,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, timeout: 8000 }
    );
    return true;
  } catch(e) { return false; }
}

async function cargarJugadasPendientes() {
  if (!SUPABASE_ACTIVO) return [];
  try {
    const hoy = fechaRD();
    const ayer = new Date(Date.now() - 86400000).toISOString().slice(0,10);
    const res = await axios.get(
      `${SUPABASE_URL}/rest/v1/jugadas?notificado=eq.false&fecha=gte.${ayer}&select=*`,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 8000 }
    );
    return res.data || [];
  } catch(e) { return []; }
}

async function marcarJugadaNotificada(id, extra) {
  if (!SUPABASE_ACTIVO) return;
  try {
    await axios.patch(`${SUPABASE_URL}/rest/v1/jugadas?id=eq.${encodeURIComponent(id)}`,
      { notificado: true, ...(extra ? { ...extra, evaluado: true, evaluado_en: new Date().toISOString() } : {}) },
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }, timeout: 8000 }
    );
  } catch(e) {}
}

function evaluarJugadaServidor(jugada, sorteoActual) {
  const real = sorteoActual.numeros || [];
  if (!real.length) return null;
  const tipo = jugada.tipo;
  const nums = jugada.numeros;
  let aciertos = 0, gano = false, detalle = '';

  if (['punto','pale','superpale','tripleta','adyacente','repetitivo'].includes(tipo)) {
    aciertos = nums.filter(n => real.includes(n)).length;
    const minimo = { punto: 1, pale: 2, superpale: 3, tripleta: 3, adyacente: 2, repetitivo: 1 }[tipo] || 1;
    gano = aciertos >= minimo;
    detalle = `${aciertos} de ${nums.length} aparecieron`;
  } else if (jugada.clave === 'superkino') {
    aciertos = nums.filter(n => real.includes(n)).length;
    gano = aciertos === 0 || aciertos >= 5;
    detalle = aciertos === 0 ? 'Premio 0 aciertos 🎯' : aciertos >= 10 ? 'JACKPOT 🏆' : aciertos >= 5 ? `Premio ${aciertos} aciertos 🎯` : `${aciertos} aciertos (sin premio)`;
  } else if (jugada.clave === 'loto' || jugada.clave === 'lotomas') {
    aciertos = nums.filter(n => real.includes(n)).length;
    gano = aciertos >= 3;
    detalle = `${aciertos} de ${nums.length} coincidieron`;
  } else if (jugada.clave === 'pega3mas') {
    aciertos = nums.filter((n, i) => real[i] === n).length;
    gano = aciertos === 3;
    detalle = `${aciertos} en posición exacta`;
  } else if (jugada.clave === 'loto5' || jugada.clave === 'lotopoolleidsa') {
    aciertos = nums.filter(n => real.slice(0, 5).includes(n)).length;
    gano = aciertos >= 3;
    detalle = `${aciertos} de 5`;
  } else if (jugada.clave === 'lotopoolreal') {
    aciertos = nums.filter(n => real.slice(0, 4).includes(n)).length;
    gano = aciertos >= 2;
    detalle = `${aciertos} de 4${aciertos === 1 ? ' (solo devuelve lo jugado)' : ''}`;
  } else if (jugada.clave === 'megachance') {
    aciertos = nums.filter(n => real.includes(n)).length;
    gano = aciertos >= 2;
    detalle = `${aciertos} de 5`;
  } else if (jugada.clave === 'pega4king') {
    aciertos = nums.filter(n => real.includes(n)).length;
    gano = aciertos >= 3;
    detalle = `${aciertos} de 4`;
  } else if (jugada.clave === 'quemaito') {
    aciertos = nums.filter(n => real.includes(n)).length;
    gano = aciertos >= 1;
    detalle = gano ? '¡Acertó!' : 'No acertó';
  } else {
    aciertos = nums.filter(n => real.includes(n)).length;
    gano = aciertos >= 1;
    detalle = `${aciertos} coincidencia(s)`;
  }
  return { gano, aciertos, detalle, real };
}

async function notificarJugadasPersonales() {
  if (!TG_ACTIVO) return;
  const pendientes = await cargarJugadasPendientes();
  if (!pendientes.length) return;
  const f2 = n => String(n).padStart(2, '0');
  const avisos = [];

  for (const j of pendientes) {
    const sorteo = (estado.sorteos[j.clave] || estado.especiales[j.clave] || estado.cuartetas[j.clave] || (estado.anguilas || {})[j.clave]);
    if (!sorteo || !sorteo.numeros || sorteo.numeros.length === 0) continue;
    if (estado.fecha !== j.fecha) continue;
    if (j.tipo === 'superpale' && j.clave2) {
      // Súper Palé: 1er premio de cada lotería, en cualquier orden
      const s2 = estado.sorteos[j.clave2];
      if (!s2 || !s2.numeros || s2.numeros.length < 3 || sorteo.numeros.length < 3) continue;
      const primeros = [Number(sorteo.numeros[0]), Number(s2.numeros[0])];
      const m = emparejar(j.numeros.map(Number), primeros);
      await marcarJugadaNotificada(j.id, { aciertos: m, gano: m === 2, premio: premioManual(j, sorteo.numeros, s2.numeros), resultado: primeros });
      avisos.push(`${m === 2 ? '🎯' : '❌'} <b>Súper Palé ${sorteo.nombre} + ${s2.nombre}</b>\n     Jugaste: <b>${j.numeros.map(f2).join('-')}</b> · 1ros premios: <b>${primeros.map(f2).join('-')}</b>\n     ${m} de 2 · ${m === 2 ? '¡GANASTE! 🏆' : 'No acertaste'}`);
      continue;
    }
    const r = evaluarJugadaServidor(j, sorteo);
    if (!r) continue;
    const premio = premioManual(j, r.real);
    await marcarJugadaNotificada(j.id, { aciertos: r.aciertos, gano: premio === null ? r.gano : premio > 0, premio, resultado: r.real });
    if (premio !== null) r.detalle += premio > 0 ? ` · cobra <b>RD$${premio}</b>` : '';
    const nums = j.numeros.map(f2).join('-');
    const real = r.real.map(f2).join('-');
    const emoji = r.gano ? '🎯' : '❌';
    avisos.push(`${emoji} <b>${sorteo.nombre}</b>\n     Jugaste: <b>${nums}</b> · Salió: <b>${real}</b>\n     ${r.detalle} · ${r.gano ? '¡GANASTE! 🏆' : 'No acertaste'}`);
  }

  if (avisos.length) {
    await enviarTelegram(`🎟️ <b>RESULTADO DE TUS JUGADAS</b> — ${fechaRD()}\n\n` + avisos.join('\n\n'));
  }
}

// 🗑 borrar una jugada SUYA (origen manual) también del servidor, para que no lleguen avisos de Telegram
async function borrarManuales({ clave, fecha, numeros, clave2 }) {
  let q = `origen=eq.manual&clave=eq.${encodeURIComponent(clave)}&fecha=eq.${fecha}`;
  if (clave2) q += `&clave2=eq.${encodeURIComponent(clave2)}`;
  if (Array.isArray(numeros) && numeros.length) { const arr = encodeURIComponent(JSON.stringify(numeros.map(Number))); q += `&numeros=cs.${arr}&numeros=cd.${arr}`; }
  const r = await axios.delete(`${SUPABASE_URL}/rest/v1/jugadas?${q}`, { headers: { ...SB_HEADERS(), Prefer: 'return=representation' }, timeout: 15000 });
  return (r.data || []).length;
}
app.post('/api/jugada/borrar', async (req, res) => {
  const j = req.body || {};
  if (!SUPABASE_ACTIVO || !j.clave || !j.fecha || !Array.isArray(j.numeros) || !j.numeros.length) return res.status(400).json({ error: 'Faltan campos' });
  try { res.json({ ok: true, borradas: await borrarManuales(j) }); } catch (e) { res.status(500).json({ error: e.message }); }
});
// ver / limpiar las jugadas suyas guardadas en el servidor de un día: ?fecha=YYYY-MM-DD[&clave=superkino][&borrar=1]
app.get('/api/jugadas-mias', async (req, res) => {
  const fecha = req.query.fecha || fechaRD(); const clave = req.query.clave;
  try {
    if (req.query.borrar === '1') { if (!clave) return res.status(400).json({ error: 'Para borrar ponga también &clave=' }); return res.json({ fecha, clave, borradas: await borrarManuales({ clave, fecha }) }); }
    const filas = await leerJugadas(`origen=eq.manual&fecha=eq.${fecha}${clave ? `&clave=eq.${clave}` : ''}&select=clave,tipo,numeros,monto,creado`);
    res.json({ fecha, total: filas.length, jugadas: filas });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// ══════════ 💰 PRESUPUESTO SEMANAL + 🔍 DETECTOR DE BOLOS CARGADOS (v9.23) ══════════
// Premio en RD$ de una jugada SUYA (monto = lo que apostó en esa jugada). null = no se sabe calcular.
function premioManual(j, real, real2) {
  const monto = Number(j.monto) || 0; if (!monto || !Array.isArray(real) || !real.length) return null;
  const nums = (j.numeros || []).map(Number), P = AUTO.pagos;
  if (j.tipo === 'punto') { const por = monto / Math.max(1, nums.length); let t = 0; real.slice(0, 3).forEach((x, i) => { if (nums.includes(Number(x))) t += por * (P.punto[i] || 0); }); return Math.round(t); }
  if (j.tipo === 'pale') { const pos = real.slice(0, 3).map(Number).map((x, i) => nums.includes(x) ? i : -1).filter(i => i >= 0); if (pos.length < 2) return 0; const k = `${pos[0]}-${pos[1]}`; return Math.round(monto * (P.pale[k] || 0)); }
  if (j.tipo === 'tripleta') { const a = real.slice(0, 3).map(Number).filter(x => nums.includes(x)).length; return Math.round(monto * (P.tripleta[a] || 0)); }
  if (j.tipo === 'superpale') { if (!real2) return null; const m = emparejar(nums, [Number(real[0]), Number(real2[0])]); return m === 2 ? Math.round(monto * P.superpale) : 0; }
  if (j.clave === 'superkino') { const a = nums.filter(n => real.map(Number).includes(n)).length; return Math.round((KINO_PAGO[a] || 0) * monto / KINO_COSTO); }
  return null;
}
function lunesRD(fecha) { const d = new Date((fecha || fechaRD()) + 'T12:00:00Z'); const dw = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dw); return d.toISOString().slice(0, 10); }
async function presupuestoTope() { try { const f = await leerJugadas(`id=eq.${encodeURIComponent('sys|config|presupuesto')}&select=monto`); return f.length ? Number(f[0].monto) || 0 : 0; } catch (e) { return 0; } }
async function presupuestoSemana(fecha) {
  const lunes = lunesRD(fecha); const dom = new Date(lunes + 'T12:00:00Z'); dom.setUTCDate(dom.getUTCDate() + 6); const domingo = dom.toISOString().slice(0, 10);
  const filas = await leerJugadasTodas(`origen=eq.manual&fecha=gte.${lunes}&fecha=lte.${domingo}&select=id,clave,tipo,numeros,monto,premio,evaluado,fecha`);
  const jugado = filas.reduce((a, f) => a + (Number(f.monto) || 0), 0);
  const cobrado = filas.reduce((a, f) => a + (Number(f.premio) || 0), 0);
  const sinMonto = filas.filter(f => !Number(f.monto)).length;
  const tope = await presupuestoTope();
  return { semana: `${lunes} → ${domingo}`, lunes, tope, jugado, cobrado, neto: cobrado - jugado, jugadas: filas.length, sin_monto: sinMonto,
    usado_pct: tope ? Math.round(100 * jugado / tope) : null, queda: tope ? Math.max(0, tope - jugado) : null };
}
async function presupuestoAvisar(fecha) {
  if (!TG_ACTIVO || !SUPABASE_ACTIVO) return;
  const b = await presupuestoSemana(fecha); if (!b.tope) return;
  for (const nivel of [100, 80]) {
    if (b.usado_pct < nivel) continue;
    const id = `sys|presu|${b.lunes}|${nivel}`;
    try { if ((await leerJugadas(`id=eq.${encodeURIComponent(id)}&select=id`)).length) return; } catch (e) { return; }
    await upsertJugadas([{ id, origen: 'sistema', clave: 'sistema', fecha: fechaRD(), tipo: 'sistema', numeros: [], notificado: true, evaluado: true }]);
    await enviarTelegram(nivel === 100
      ? `🛑 <b>PRESUPUESTO DE LA SEMANA AGOTADO</b>\n\nJugó <b>RD$${b.jugado}</b> de RD$${b.tope} (${b.usado_pct}%).\nCobrado esta semana: RD$${b.cobrado} · Neto: <b>RD$${b.neto}</b>\n\n<i>El tope se reinicia el lunes. La fe se cuida con cabeza 🙏</i>`
      : `⚠️ <b>Presupuesto al ${b.usado_pct}%</b>\n\nJugó <b>RD$${b.jugado}</b> de RD$${b.tope}. Le quedan <b>RD$${b.queda}</b> esta semana.\nCobrado: RD$${b.cobrado} · Neto: RD$${b.neto}`);
    return;
  }
}
app.get('/api/presupuesto', async (req, res) => { try { res.json(await presupuestoSemana(req.query.fecha)); } catch (e) { res.status(500).json({ error: e.message }); } });
app.post('/api/presupuesto', async (req, res) => {
  const tope = Math.max(0, Math.round(Number(req.body && req.body.tope) || 0));
  try { await upsertJugadas([{ id: 'sys|config|presupuesto', origen: 'sistema', clave: 'sistema', fecha: fechaRD(), tipo: 'sistema', numeros: [], monto: tope, notificado: true, evaluado: true }]);
    res.json({ ok: true, ...(await presupuestoSemana()) }); } catch (e) { res.status(500).json({ error: e.message }); }
});

// 🔍 DETECTOR DE BOLOS CARGADOS: ¿algún número o dígito sale MÁS de lo normal en alguna lotería?
// Con tantas pruebas, solo cuenta si pasa Bonferroni (p < 0.05 / número de pruebas).
function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
function chi2P(x2, df) { const z = (Math.pow(x2 / df, 1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df)); return 1 - normCdf(z); }
async function detectorSesgo() {
  histTeoria.fecha = null; await cargarHistTeoria();
  const porFecha = {}; for (const d of histTeoria.filas) porFecha[d.fecha] = d; for (const d of estado.historico) porFecha[d.fecha] = { ...(porFecha[d.fecha] || {}), ...d };
  const dias = Object.values(porFecha);
  const series = {}; // clave → { nombre, nums:[...], bolos, rango:[min,max] }
  for (const d of dias) {
    for (const [k, s] of Object.entries(d.sorteos || {})) { if (!s || !Array.isArray(s.numeros) || s.numeros.length < 3) continue;
      const x = series[k] = series[k] || { nombre: s.nombre || k, nums: [], sorteos: 0, por: 3, min: 0, max: 99 }; x.sorteos++; x.nums.push(...s.numeros.slice(0, 3).map(Number)); }
    const kn = d.especiales && d.especiales.superkino;
    if (kn && Array.isArray(kn.numeros) && kn.numeros.length >= 20 && d.fecha >= '2026-09-20') { const x = series.superkino = series.superkino || { nombre: 'Super Kino TV', nums: [], sorteos: 0, por: 20, min: 1, max: 84 }; x.sorteos++; x.nums.push(...kn.numeros.map(Number)); }
  }
  const pruebas = [];
  for (const [k, x] of Object.entries(series)) {
    if (x.sorteos < 30) continue;
    const N = x.max - x.min + 1, cnt = {}; for (const n of x.nums) cnt[n] = (cnt[n] || 0) + 1;
    const esp = x.nums.length / N, pBin = x.por / N; // probabilidad de que un número salga en un sorteo
    let x2 = 0; for (let n = x.min; n <= x.max; n++) x2 += Math.pow((cnt[n] || 0) - esp, 2) / esp;
    pruebas.push({ loteria: x.nombre, clave: k, prueba: 'todos los números parejos', sorteos: x.sorteos, p: chi2P(x2, N - 1) });
    for (let n = x.min; n <= x.max; n++) { // cada número por separado (solo nos interesa si sale DE MÁS)
      const o = cnt[n] || 0, mu = x.sorteos * pBin, sd = Math.sqrt(x.sorteos * pBin * (1 - pBin)), z = (o - 0.5 - mu) / sd;
      pruebas.push({ loteria: x.nombre, clave: k, prueba: `número ${String(n).padStart(2, '0')}`, numero: n, sorteos: x.sorteos, salio: o, esperado: +mu.toFixed(1), p: binSf(o, x.sorteos, pBin) });
    }
    if (k !== 'superkino') for (const [nom, f] of [['1er dígito', n => Math.floor(n / 10)], ['terminación', n => n % 10]]) {
      const c = {}; for (const n of x.nums) c[f(n)] = (c[f(n)] || 0) + 1; const e = x.nums.length / 10; let q = 0; for (let dgt = 0; dgt < 10; dgt++) q += Math.pow((c[dgt] || 0) - e, 2) / e;
      pruebas.push({ loteria: x.nombre, clave: k, prueba: nom, sorteos: x.sorteos, p: chi2P(q, 9) });
    }
  }
  const umbral = 0.05 / Math.max(1, pruebas.length);
  pruebas.sort((a, b) => a.p - b.p);
  const alarmas = pruebas.filter(t => t.p < umbral);
  return { fecha: fechaRD(), loterias: Object.keys(series).length, pruebas: pruebas.length, umbral, alarmas,
    top10: pruebas.slice(0, 10).map(t => ({ ...t, p: +t.p.toExponential(2) })),
    veredicto: alarmas.length ? `🚨 ${alarmas.length} señal(es) de bolo cargado` : 'Todo parejo: ninguna lotería muestra bolos cargados' };
}
// ✅ Probabilidad EXACTA (binomial) de que un número salga k veces o más; reemplaza la aproximación normal, que se quedaba corta en las colas.
function binSf(k, n, p) {
  if (k <= 0) return 1;
  let pmf = Math.pow(1 - p, n), cdf = 0;
  for (let i = 0; i < k; i++) { cdf += pmf; pmf *= ((n - i) / (i + 1)) * (p / (1 - p)); }
  return Math.max(0, 1 - cdf);
}
// 📅 En qué fechas salió un número en una lotería, para revisar si hay datos repetidos. Ej: /api/fechas-numero?k=florida_d&n=28
app.get('/api/fechas-numero', async (req, res) => {
  try {
    const n = parseInt(req.query.n, 10), k = String(req.query.k || '');
    histTeoria.fecha = null; await cargarHistTeoria();
    const porFecha = {}; for (const d of histTeoria.filas) porFecha[d.fecha] = d; for (const d of estado.historico) porFecha[d.fecha] = { ...(porFecha[d.fecha] || {}), ...d };
    const fechas = []; let total = 0;
    for (const d of Object.values(porFecha).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
      const s = d.sorteos && d.sorteos[k]; if (!s || !Array.isArray(s.numeros) || s.numeros.length < 3) continue; total++;
      const pos = s.numeros.slice(0, 3).map(Number).indexOf(n);
      if (pos >= 0) fechas.push({ fecha: d.fecha, posicion: pos + 1, numeros: s.numeros.slice(0, 3) });
    }
    res.json({ clave: k, numero: n, sorteos: total, veces: fechas.length, esperado: +(total * 0.03).toFixed(1), fechas });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/sesgo', async (req, res) => { try { res.json(await detectorSesgo()); } catch (e) { res.status(500).json({ error: e.message }); } });
let sesgoRevisado = null;
// v9.31: 👀 PARA PONER ATENCIÓN — informe diario (8:00 AM) con lo que de verdad merece mirarse:
// detector de bolos cargados, estrategias del laboratorio que se separan del azar en vivo, y el Kino.
async function informeAtencion() {
  const f2 = n => String(n).padStart(2, '0'); const partes = [];
  // 1) detector de bolos cargados
  const r = await detectorSesgo();
  const vig = r.top10.filter(t => t.p / r.umbral <= 10);
  const fx = t => `${t.p < r.umbral ? '🚨' : '👀'} <b>${t.loteria}</b> — ${t.prueba}${t.salio !== undefined ? `: ${t.salio} veces (lo normal ~${t.esperado})` : ''}`;
  if (vig.length) partes.push(`🔍 <b>Bolos cargados</b>\n${vig.slice(0, 5).map(fx).join('\n')}`);
  // 2) laboratorio en vivo: lo que se separa del azar (para bien o para mal)
  let filas = []; try { filas = await leerJugadasTodas(`origen=eq.lab&evaluado=eq.true&select=id,metodo,numeros,premio,aciertos,fecha,clave`); } catch (e) {}
  const por = {}; for (const f of filas) (por[f.metodo] = por[f.metodo] || []).push(f);
  const ests = (await labCargar(true)).filter(e => e.activa !== false);
  const lab = [];
  for (const e of ests) {
    const v = labVivo(por[e.id] || [], e.creado ? String(e.creado).slice(0, 10) : null); if (!v.sorteos) continue;
    if (v.z >= 1.5 && v.ret > 0.72) lab.push({ t: `📈 <b>${e.nombre}</b>: ${v.aciertos} aciertos en ${v.sorteos} sorteos · ret ${v.ret.toFixed(2)}${v.sorteos < LAB_MIN_SORTEOS ? ' · <i>pocos sorteos</i>' : ''}`, z: v.z });
    else if (v.sorteos >= LAB_MIN_SORTEOS && v.z <= -1.5) lab.push({ t: `📉 <b>${e.nombre}</b>: ${v.aciertos} aciertos en ${v.sorteos} sorteos · ret ${v.ret.toFixed(2)}`, z: v.z });
  }
  // las de "bolo cargado" siempre se muestran, aunque vayan normales
  for (const e of ests.filter(x => String(x.id).startsWith('bolo-'))) {
    const v = labVivo(por[e.id] || [], e.creado ? String(e.creado).slice(0, 10) : null);
    if (!lab.some(x => x.t.includes(e.nombre))) lab.push({ t: `🎯 <b>${e.nombre}</b>: ${v.sorteos ? `${v.aciertos} vez/veces en ${v.sorteos} sorteos` : 'empieza hoy'}`, z: 99 });
  }
  if (lab.length) partes.push(`🧪 <b>Laboratorio en vivo</b>\n${lab.sort((a, b) => b.z - a.z).slice(0, 6).map(x => x.t).join('\n')}`);
  // 3) Kino: códigos con 20+ sorteos claramente arriba
  const kv = (await kinoVivo()) || [];
  const kz = kv.filter(x => x.sorteos >= 20 && x.prom_aciertos != null).map(x => ({ ...x, z: (x.prom_aciertos - 2.38) / (1.33 / Math.sqrt(x.sorteos)) })).filter(x => x.z >= 1.5);
  if (kz.length) partes.push(`🎰 <b>Kino</b>\n${kz.map(x => `📈 <b>${x.nombre.replace('Kino · ', '')}</b>: prom ${x.prom_aciertos} aciertos en ${x.sorteos} sorteos`).join('\n')}`);
  return { texto: partes.length
    ? `👀 <b>PARA PONER ATENCIÓN</b> — ${fechaRD()}\n\n${partes.join('\n\n')}\n\n<i>🚨 = pasa la prueba estricta · 👀 = cerca, puede ser suerte · 📈/📉 = en vivo, subiendo o bajando. Nada de esto es garantía.</i>`
    : `👀 <b>PARA PONER ATENCIÓN</b> — ${fechaRD()}\n\n✅ Nada fuera de lo normal hoy.`, partes: partes.length };
}
// 🔎 EXPLORADOR (v9.34): cada domingo prueba miles de ideas "lotería A → transformación → lotería B" (mismo día o de ayer).
// BUSCA en el 60% viejo del historial (z ≥ 3) y CONFIRMA en el 40% nuevo (z ≥ umbral Bonferroni). Solo avisa lo que pasa las dos.
let exploradorUltimo = null;
async function explorador() {
  histTeoria.fecha = null; await cargarHistTeoria();
  const hoy = fechaRD(); const porFecha = {};
  for (const d of histTeoria.filas) porFecha[d.fecha] = d; for (const d of estado.historico) porFecha[d.fecha] = { ...(porFecha[d.fecha] || {}), ...d };
  const D = Object.values(porFecha).filter(d => d.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).map(d => {
    const o = {}; for (const [k, v] of Object.entries(d.sorteos || {})) if (LAB_HORA[k] !== undefined && v && Array.isArray(v.numeros) && v.numeros.length >= 3) o[k] = v.numeros.slice(0, 3).map(Number);
    return { fecha: d.fecha, s: o };
  });
  if (D.length < 60) return { error: 'historial corto', dias: D.length };
  const corte = Math.floor(D.length * 0.6), L = Object.keys(LAB_HORA), TR = Object.keys(EXP_T);
  const stats = (a0, a1, src, lag, tn, dst) => {
    let h = 0, ex = 0, v = 0;
    for (let i = Math.max(a0, lag); i < a1; i++) {
      const a = D[i - lag].s[src], b = D[i].s[dst]; if (!a || !b) continue;
      const c = new Set(a.flatMap(EXP_T[tn])), B = new Set(b), p = B.size / 100;
      for (const x of c) if (B.has(x)) h++; ex += c.size * p; v += c.size * p * (1 - p);
    }
    return v ? { h, ex: +ex.toFixed(1), z: +((h - ex) / Math.sqrt(v)).toFixed(2) } : null;
  };
  const cands = []; let n = 0;
  for (const src of L) for (const dst of L) for (const lag of [0, 1]) {
    if (lag === 0 && LAB_HORA[src] >= LAB_HORA[dst]) continue;
    for (const tn of TR) { const r = stats(0, corte, src, lag, tn, dst); if (!r) continue; n++; if (r.z >= 3) cands.push({ src, lag, tn, dst, busqueda: r }); }
  }
  const umbral = cands.length ? -normInv(0.05 / cands.length) : 2;
  for (const c of cands) { c.confirmacion = stats(corte, D.length, c.src, c.lag, c.tn, c.dst); c.ok = !!c.confirmacion && c.confirmacion.z >= umbral; }
  const nom = k => (crearSorteos()[k] || {}).nombre || k;
  const r = { fecha: hoy, dias: D.length, busqueda: `${D[0].fecha} → ${D[corte - 1].fecha}`, confirmacion: `${D[corte].fecha} → ${D[D.length - 1].fecha}`,
    ideas: n, candidatas: cands.length, umbral: +umbral.toFixed(2),
    confirmadas: cands.filter(c => c.ok).map(c => ({ ...c, texto: `${nom(c.src)}${c.lag ? ' (ayer)' : ''} → ${c.tn} → ${nom(c.dst)}` })),
    no_confirmadas: cands.filter(c => !c.ok).sort((a, b) => b.busqueda.z - a.busqueda.z).slice(0, 10).map(c => ({ texto: `${nom(c.src)}${c.lag ? ' (ayer)' : ''} → ${c.tn} → ${nom(c.dst)}`, busqueda: c.busqueda, confirmacion: c.confirmacion })) };
  exploradorUltimo = r; return r;
}
function normInv(p) { // inversa de la normal (Acklam)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572], c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = p < 0.5 ? Math.sqrt(-2 * Math.log(p)) : Math.sqrt(-2 * Math.log(1 - p));
  const x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  return p < 0.5 ? x : -x;
}
let exploradorRevisado = null;
async function exploradorSemanal() { // domingos desde las 9:00 AM
  if (!TG_ACTIVO || !SUPABASE_ACTIVO) return;
  const hoy = fechaRD(); if (diaSemanaRD() !== 'Sun' || minutosActualesRD() < 9 * 60 || exploradorRevisado === hoy) return;
  exploradorRevisado = hoy; if (yaEnviado('explorador')) return;
  const r = await explorador(); await marcarEnviado('explorador'); if (r.error) return;
  if (!r.confirmadas.length) {
    await enviarTelegram(`🔎 <b>EXPLORADOR</b> — ${r.fecha}\n\n${r.ideas.toLocaleString('en-US')} ideas probadas con ${r.dias} días · ${r.candidatas} brillaron en la búsqueda · <b>ninguna se confirmó</b>.\n<i>Todo sigue comportándose como azar.</i>`);
    return;
  }
  const nuevas = [];
  for (const c of r.confirmadas) {
    const id = `exp-${c.src}-${c.lag ? 'ayer' : 'hoy'}-${c.tn.replace(/[^a-z0-9]+/gi, '')}-${c.dst}`.toLowerCase();
    nuevas.push({ id, nombre: `🔎 ${c.texto}`, tipo: 'explorador', parametros: { desde: c.src, ayer: !!c.lag, trans: c.tn }, loterias: [c.dst], activa: true });
  }
  try { await axios.post(`${SUPABASE_URL}/rest/v1/estrategias?on_conflict=id`, nuevas, { headers: { ...SB_HEADERS(), Prefer: 'resolution=merge-duplicates,return=minimal' }, timeout: 15000 }); await labCargar(true); } catch (e) {}
  await enviarTelegram(`🔎🌟 <b>EXPLORADOR — ¡ALGO PASÓ LAS DOS PRUEBAS!</b> — ${r.fecha}\n\n` +
    r.confirmadas.map(c => `• <b>${c.texto}</b>\n   búsqueda: ${c.busqueda.h} aciertos (azar ~${c.busqueda.ex}) · confirmación: ${c.confirmacion.h} (azar ~${c.confirmacion.ex}, z ${c.confirmacion.z})`).join('\n') +
    `\n\n<i>Se agregó al 🧪 laboratorio para medirla en vivo. Antes de jugarle dinero, que aguante unas semanas en vivo.</i>`);
}
app.get('/api/explorador', async (req, res) => { try { res.json(req.query.ultimo === '1' && exploradorUltimo ? exploradorUltimo : await explorador()); } catch (e) { res.status(500).json({ error: e.message }); } });
let atencionRevisada = null;
async function detectorSemanal() { // v9.31: ahora es diario, a las 8:00 AM
  if (!TG_ACTIVO || !SUPABASE_ACTIVO) return;
  const hoy = fechaRD(); if (minutosActualesRD() < 8 * 60 || atencionRevisada === hoy) return;
  atencionRevisada = hoy; if (yaEnviado('atencion')) return;
  const r = await informeAtencion(); await marcarEnviado('atencion');
  await enviarTelegram(r.texto);
}
app.get('/api/atencion', async (req, res) => { try { res.json(await informeAtencion()); } catch (e) { res.status(500).json({ error: e.message }); } });

app.post('/api/jugada', async (req, res) => {
  const j = req.body;
  if (!j || !j.clave || !j.numeros || !j.fecha) return res.status(400).json({ error: 'Faltan campos' });
  const jugada = { id: `${Date.now()}-${Math.random().toString(36).slice(2,6)}`, clave: j.clave, clave2: j.clave2 || null, fecha: j.fecha, tipo: j.tipo || 'especial', numeros: j.numeros, monto: j.monto || null, notificado: false, creado: new Date().toISOString() };
  const ok = await guardarJugadaSupabase(jugada);
  res.json({ ok, id: jugada.id });
  if (ok && jugada.monto) presupuestoAvisar(jugada.fecha).catch(() => {});
});



// ════════════════════════════════════════════════════════════════════════════
// ── JUGADAS AUTOMÁTICAS (para auditoría) ────────────────────────────────────
// Cada día, ANTES de cada sorteo (ventana de 75 min), el servidor registra en
// la tabla `jugadas` de Supabase:
//   • origen 'auto'    → lo que predice el sistema
//   • origen 'control' → la misma cantidad de jugadas AL AZAR, mismo tipo y
//                        misma lotería. Sin este grupo no se puede saber si el
//                        sistema le gana al azar o fue suerte.
// Después del sorteo las evalúa solo (aciertos, si ganó y el premio en
// "unidades": cuánto paga por cada RD$1 jugado) y guarda todo.
// Las automáticas no se pueden borrar desde el dashboard: así nadie quita las
// perdedoras y la auditoría queda limpia.
// ════════════════════════════════════════════════════════════════════════════
const AUTO = {
  activo: process.env.AUTO_JUGADAS !== '0',
  // Grupo FIJO de quinielas (no se re-escoge cada día; ver explicación arriba).
  // Se puede cambiar con la variable de entorno AUTO_LOTERIAS=leidsa,real_t,...
  loterias: (process.env.AUTO_LOTERIAS || 'laprimera,real_t,gana_mas,loteka,leidsa,nacional').split(',').map(s => s.trim()).filter(Boolean),
  superpales: [['real_t', 'gana_mas'], ['leidsa', 'nacional']],
  especiales: ['superkino', 'pega3mas', 'megachance', 'quemaito', 'loto', 'loto5', 'lotopoolreal', 'lotopoolleidsa'], // Loto Más no es un ticket aparte: son los bolos extra del Loto
  cuartetas: ['cuarteta_m', 'cuarteta_md', 'cuarteta_t', 'cuarteta_n'],
  ticketsEspecial: 3,           // 3 predichos + 3 de control por juego especial
  ventanaMin: 75,               // se generan entre 75 y 0 minutos antes del sorteo
  diasLoto: ['Wed', 'Sat'],     // Loto / Loto Más solo miércoles y sábado
  horasDomingo: { leidsa: '3:55 PM', pega3mas: '3:55 PM', superkino: '3:55 PM', nacional: '6:00 PM', lotopoolleidsa: '3:55 PM' },
  // Pagos por cada RD$1 (los más comunes en bancas de RD; AJUSTAR a su banca)
  pagos: {
    punto: [60, 8, 4],                                 // 1ra, 2da, 3ra
    pale: { '0-1': 1000, '0-2': 1000, '1-2': 100 },    // 1ra+2da, 1ra+3ra, 2da+3ra
    tripleta: { 3: 20000, 2: 100 },                    // los 3 / 2 de los 3
    superpale: 3000,                                   // 1ra de cada lotería (confirmado por Ireynold: 3,000 por RD$1)
  },
};
const AUTO_TICKETS = {
  superkino:  { min: 1, max: 80, n: 10 },
  pega3mas:   { min: 0, max: 50, n: 3, posicional: true },
  loto:       { min: 1, max: 40, n: 6 },
  lotomas:    { min: 1, max: 40, n: 7 },
  megachance: { min: 0, max: 99, n: 5 },
  quemaito:   { min: 0, max: 99, n: 1 },
  loto5:          { min: 1, max: 38, n: 5, principales: 5 }, // el 6to número es el bolo 5+ (1-10), no se juega en el ticket
  lotopoolreal:   { min: 0, max: 99, n: 4 },
  lotopoolleidsa: { min: 0, max: 31, n: 5 },
  cuarteta:   { min: 0, max: 99, n: 4 },
};
// Probabilidad exacta de ganar AL AZAR con 1 jugada (quiniela: 3 bolos 00-99
// independientes) y retorno esperado por cada RD$1 con la tabla de pagos de
// arriba. Se calcula recorriendo los 1,000,000 resultados posibles.
const AUTO_TEORICO = (() => {
  const P = AUTO.pagos; const acc = { punto: [0, 0], pale: [0, 0], tripleta: [0, 0] };
  for (let a = 0; a < 100; a++) for (let b = 0; b < 100; b++) for (let c = 0; c < 100; c++) {
    const r = [a, b, c];
    const pu = r.reduce((s, x, i) => s + (x === 0 ? P.punto[i] : 0), 0);
    let pa = 0; for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) if (i !== k && r[i] === 0 && r[k] === 1) pa = Math.max(pa, P.pale[[i, k].sort().join('-')] || 0);
    const resto = [...r]; let m = 0; for (const x of [0, 1, 2]) { const j = resto.indexOf(x); if (j >= 0) { m++; resto.splice(j, 1); } }
    const tr = P.tripleta[m] || 0;
    if (pu) { acc.punto[0]++; acc.punto[1] += pu; }
    if (pa) { acc.pale[0]++; acc.pale[1] += pa; }
    if (tr) { acc.tripleta[0]++; acc.tripleta[1] += tr; }
  }
  const out = {};
  for (const [k, [n, s]] of Object.entries(acc)) out[k] = { prob_pct: +(100 * n / 1e6).toFixed(4), retorno: +(s / 1e6).toFixed(3) };
  out.superpale = { prob_pct: +(100 * 2 / 1e4).toFixed(4), retorno: +(P.superpale * 2 / 1e4).toFixed(3) };
  return out;
})();

let autoPlan = { fecha: null, ultimoError: null, generadas: 0, evaluadas: 0 };
const autoHechos = new Set();
let autoHechosFecha = null;
let autoResumenEnviado = null;

const SB_HEADERS = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' });

function nuevaJugadaAuto(base) {
  return {
    id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    monto: 1, notificado: true, evaluado: false, creado: new Date().toISOString(),
    clave2: null, contexto: null, ...base,
  };
}
function aleatorios(n, min, max, distintos = true) {
  const out = [];
  while (out.length < n) {
    const x = min + Math.floor(Math.random() * (max - min + 1));
    if (distintos && out.includes(x)) continue;
    out.push(x);
  }
  return out;
}
function serieDe(tipo, clave) {
  return [...estado.historico]
    .sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    .map(d => d[tipo] && d[tipo][clave] && d[tipo][clave].numeros)
    .filter(n => Array.isArray(n) && n.length)
    .map(n => n.map(Number));
}
function rangoReal(cfg, serie) {
  let max = cfg.max;
  if (cfg.max === 80) for (const nums of serie) for (const n of nums) if (n > max && n <= 99) max = n; // el Kino trae 81-84
  return { min: cfg.min, max };
}
function atrasadosDe(serie, min, max) {
  const ult = {}; serie.forEach((nums, i) => nums.forEach(n => (ult[n] = i)));
  const r = []; for (let n = min; n <= max; n++) r.push(n);
  return r.sort((a, b) => (ult[a] ?? -1) - (ult[b] ?? -1) || a - b);
}
function rankingFrecuencia(serie, min, max) {
  const sc = {};
  serie.forEach((nums, i) => { const w = 1 + i / Math.max(1, serie.length); nums.forEach(n => (sc[n] = (sc[n] || 0) + w)); });
  const r = []; for (let n = min; n <= max; n++) r.push(n);
  return r.sort((a, b) => (sc[b] || 0) - (sc[a] || 0) || a - b);
}
function repetidosDelDia() {
  const c = {};
  for (const s of Object.values(estado.sorteos)) {
    if (!s.numeros || s.numeros.length < 3) continue;
    for (const n of new Set(s.numeros.map(Number))) c[n] = (c[n] || 0) + 1;
  }
  return Object.entries(c).filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1]).map(([n]) => +n);
}
function numerosAnguilaHoy() {
  const out = [];
  for (const k of ['anguila_m', 'anguila_t', 'anguila_n', 'anguila_nn']) {
    const s = estado.sorteos[k]; if (s && s.numeros) out.push(...s.numeros.map(Number));
  }
  for (const c of Object.values(estado.cuartetas)) if (c.numeros) out.push(...c.numeros.map(Number));
  return [...new Set(out)];
}
function completar(base, ranking, n, min, max) {
  const out = [];
  for (const x of [...base, ...ranking]) { if (x >= min && x <= max && !out.includes(x)) out.push(x); if (out.length === n) break; }
  return out;
}
// Pone en el estado la hora real de hoy (los domingos LEIDSA y Nacional juegan temprano),
// así las predicciones, los avisos y la app muestran la hora correcta.
function aplicarHorasDelDia() {
  const dom = diaSemanaRD() === 'Sun';
  const baseS = crearSorteos(), baseE = crearJuegosEspeciales();
  for (const [k, h] of Object.entries(AUTO.horasDomingo)) {
    const obj = estado.sorteos[k] || estado.especiales[k];
    const base = baseS[k] || baseE[k];
    if (obj && base) obj.hora = dom ? h : base.hora;
  }
}
function horaDeHoy(clave, horaBase) {
  if (diaSemanaRD() === 'Sun' && AUTO.horasDomingo[clave]) return AUTO.horasDomingo[clave];
  return horaBase;
}
function enVentana(hora) {
  const m = horaTextoAMinutos(hora); if (m === null) return false;
  const falta = m - minutosActualesRD();
  return falta >= 0 && falta <= AUTO.ventanaMin;
}

// ── Generadores ──────────────────────────────────────────────────────────────
function generarQuinielaAuto(clave, hoy, hora) {
  const pred = calcularPrediccionConContextoDelDia(clave);
  if (!pred || pred.diasHistoricos < 5 || pred.top3.length < 3) return [];
  const [a, b, c] = pred.top3;
  const rnd = aleatorios(3, 0, 99);
  const base = { clave, fecha: hoy, hora_sorteo: hora, grupo: `q|${clave}`, generado_rd: horaRD() };
  const ctx = { top3: pred.top3, repetidos_hoy: (pred.contextoHoy || []).slice(0, 8).map(x => x.numero), dias_hist: pred.diasHistoricos };
  return [
    nuevaJugadaAuto({ ...base, origen: 'auto', metodo: 'radar5', tipo: 'punto', numeros: [a], contexto: ctx }),
    nuevaJugadaAuto({ ...base, origen: 'auto', metodo: 'radar5', tipo: 'pale', numeros: [a, b], contexto: ctx }),
    nuevaJugadaAuto({ ...base, origen: 'auto', metodo: 'radar5', tipo: 'tripleta', numeros: [a, b, c], contexto: ctx }),
    nuevaJugadaAuto({ ...base, origen: 'control', metodo: 'aleatorio', tipo: 'punto', numeros: [rnd[0]] }),
    nuevaJugadaAuto({ ...base, origen: 'control', metodo: 'aleatorio', tipo: 'pale', numeros: rnd.slice(0, 2) }),
    nuevaJugadaAuto({ ...base, origen: 'control', metodo: 'aleatorio', tipo: 'tripleta', numeros: rnd }),
  ];
}
function generarSuperpaleAuto(c1, c2, hoy, hora) {
  const p1 = calcularPrediccionConContextoDelDia(c1), p2 = calcularPrediccionConContextoDelDia(c2);
  if (!p1 || !p2 || p1.diasHistoricos < 5 || p2.diasHistoricos < 5 || p1.top1 == null || p2.top1 == null) return [];
  const base = { clave: c1, clave2: c2, fecha: hoy, tipo: 'superpale', hora_sorteo: hora, grupo: `sp|${c1}+${c2}`, generado_rd: horaRD() };
  return [
    nuevaJugadaAuto({ ...base, origen: 'auto', metodo: 'radar5', numeros: [p1.top1, p2.top1] }),
    nuevaJugadaAuto({ ...base, origen: 'control', metodo: 'aleatorio', numeros: aleatorios(2, 0, 99, false) }),
  ];
}
function generarEspecialAuto(clave, hoy, hora) {
  const cfg = AUTO_TICKETS[clave];
  const serie = serieDe('especiales', clave).map(n => (cfg && cfg.principales ? n.slice(0, cfg.principales) : n));
  if (!cfg || serie.length < 3) return { jugadas: [], motivo: `sin historial suficiente (${serie.length} sorteos)` };
  const { min, max } = rangoReal(cfg, serie);
  const base = { clave, fecha: hoy, hora_sorteo: hora, grupo: `e|${clave}`, generado_rd: horaRD(), tipo: 'especial' };
  const tickets = []; // [{metodo, numeros}]
  if (cfg.posicional) {
    const rk = [0, 1, 2].map(p => rankingFrecuencia(serie.filter(s => s[p] !== undefined).map(s => [s[p]]), min, max));
    for (let t = 0; t < AUTO.ticketsEspecial; t++) tickets.push({ metodo: `posicional-${t + 1}`, numeros: rk.map(r => r[t]) });
  } else {
    const rank = rankingFrecuencia(serie, min, max);
    const ordenar = a => (cfg.n > 1 ? [...a].sort((x, y) => x - y) : a);
    if (clave === 'superkino') {
      tickets.push({ metodo: 'kino-repetidos', numeros: ordenar(completar(repetidosDelDia(), rank, cfg.n, min, max)) });
      tickets.push({ metodo: 'kino-anguila', numeros: ordenar(completar(numerosAnguilaHoy(), rank, cfg.n, min, max)) });
      tickets.push({ metodo: 'kino-historico', numeros: ordenar(rank.slice(0, cfg.n)) });
    } else {
      tickets.push({ metodo: 'frecuencia', numeros: ordenar(rank.slice(0, cfg.n)) });
      // 'repetidos del día' es idea del Kino; aquí se usan los atrasados (los que más tiempo llevan sin salir)
      tickets.push({ metodo: 'atrasados', numeros: ordenar(atrasadosDe(serie, min, max).slice(0, cfg.n)) });
      tickets.push({ metodo: 'frecuencia-2', numeros: ordenar(rank.slice(cfg.n, cfg.n * 2)) });
    }
  }
  // Evitar tickets idénticos (pasa cuando no hay repetidos hoy)
  const vistos = new Set(); const rank2 = rankingFrecuencia(serie, min, max); let extra = cfg.n * 2;
  for (const t of tickets) {
    while (vistos.has(t.numeros.join(',')) && extra < rank2.length) { t.numeros = [...t.numeros.slice(0, -1), rank2[extra++]]; if (cfg.n > 1 && !cfg.posicional) t.numeros.sort((x, y) => x - y); }
    vistos.add(t.numeros.join(','));
  }
  const jugadas = tickets.map(t => nuevaJugadaAuto({ ...base, origen: 'auto', metodo: t.metodo, numeros: t.numeros }));
  for (let i = 0; i < tickets.length; i++) {
    let nums = aleatorios(cfg.n, min, max, !cfg.posicional);
    if (cfg.n > 1 && !cfg.posicional) nums.sort((x, y) => x - y);
    jugadas.push(nuevaJugadaAuto({ ...base, origen: 'control', metodo: clave === 'superkino' ? 'kino-aleatorio' : 'aleatorio', numeros: nums }));
  }
  return { jugadas };
}
function generarCuartetaAuto(clave, hoy, hora) {
  const cfg = AUTO_TICKETS.cuarteta;
  const serie = serieDe('cuartetas', clave);
  if (serie.length < 3) return { jugadas: [], motivo: `sin historial suficiente (${serie.length} sorteos)` };
  const rank = rankingFrecuencia(serie, cfg.min, cfg.max);
  const pos = {}; rank.forEach((n, i) => (pos[n] = i));
  const anguila = numerosAnguilaHoy().filter(n => n >= cfg.min && n <= cfg.max).sort((a, b) => pos[a] - pos[b]).slice(0, 2);
  const base = { clave, fecha: hoy, hora_sorteo: hora, grupo: `c|${clave}`, generado_rd: horaRD(), tipo: 'cuarteta' };
  return { jugadas: [
    nuevaJugadaAuto({ ...base, origen: 'auto', metodo: 'frecuencia+anguila', numeros: completar(anguila, rank, 4, cfg.min, cfg.max).sort((a, b) => a - b), contexto: { anguila_hoy: anguila } }),
    nuevaJugadaAuto({ ...base, origen: 'control', metodo: 'aleatorio', numeros: aleatorios(4, cfg.min, cfg.max).sort((a, b) => a - b) }),
  ] };
}

// ── Supabase ─────────────────────────────────────────────────────────────────
async function insertarJugadas(filas) {
  if (!SUPABASE_ACTIVO || !filas.length) return false;
  try {
    await axios.post(`${SUPABASE_URL}/rest/v1/jugadas`, filas, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    autoPlan.ultimoError = null;
    return true;
  } catch (e) {
    autoPlan.ultimoError = `insertar: ${e.response?.status || ''} ${JSON.stringify(e.response?.data || e.message).slice(0, 300)}`;
    console.error('⚠️ [AUTO]', autoPlan.ultimoError);
    return false;
  }
}
async function upsertJugadas(filas) {
  if (!SUPABASE_ACTIVO || !filas.length) return false;
  try {
    await axios.post(`${SUPABASE_URL}/rest/v1/jugadas?on_conflict=id`, filas, { headers: { ...SB_HEADERS(), Prefer: 'resolution=merge-duplicates,return=minimal' }, timeout: 15000 });
    return true;
  } catch (e) {
    autoPlan.ultimoError = `actualizar: ${e.response?.status || ''} ${JSON.stringify(e.response?.data || e.message).slice(0, 300)}`;
    console.error('⚠️ [AUTO]', autoPlan.ultimoError);
    return false;
  }
}
async function leerJugadas(query) {
  const r = await axios.get(`${SUPABASE_URL}/rest/v1/jugadas?${query}`, { headers: SB_HEADERS(), timeout: 15000 });
  return r.data || [];
}

// ── MENSAJES YA ENVIADOS (sobreviven reinicios y deploys) ───────────────────
// Render borra la memoria y el disco en cada reinicio, así que se anota en Supabase
// (tabla jugadas, origen 'sistema': ninguna consulta de jugadas ni auditoría los lee).
const enviadosHoy = new Set();
let enviadosFecha = null;
async function cargarEnviados() {
  const hoy = fechaRD();
  if (enviadosFecha === hoy) return;
  enviadosHoy.clear(); enviadosFecha = hoy;
  if (!SUPABASE_ACTIVO) return;
  try { (await leerJugadas(`fecha=eq.${hoy}&origen=eq.sistema&select=grupo`)).forEach(f => f.grupo && enviadosHoy.add(f.grupo)); }
  catch (e) { console.log('[ENVIADOS] no se pudo leer:', e.message); }
  // Solo 10 dic 2026: las bancas del Radar estaban en RD$0 y hoy no jugaron; con los RD$2,000 nuevos se arma el ticket de hoy con las loterías que todavía no han sorteado (los números del Radar son los de la mañana). Los tickets ya guardados evitan duplicados.
  if (hoy === '2026-12-10' && minutosActualesRD() < 20 * 60) { enviadosHoy.delete('pale-demo-ticket'); enviadosHoy.delete('super-demo-ticket'); }
}
function yaEnviado(tag) { return enviadosFecha === fechaRD() && enviadosHoy.has(tag); }
async function marcarEnviado(...tags) {
  const hoy = fechaRD();
  if (enviadosFecha !== hoy) { enviadosHoy.clear(); enviadosFecha = hoy; }
  tags = tags.flat().filter(Boolean);
  if (!tags.length) return;
  tags.forEach(t => enviadosHoy.add(t));
  if (!SUPABASE_ACTIVO) return;
  await upsertJugadas(tags.map(tag => ({ id: `sys|${hoy}|${tag}`, clave: 'sistema', fecha: hoy, tipo: 'sistema', numeros: [], origen: 'sistema', grupo: tag, notificado: true, evaluado: true })));
}
async function asegurarAutoHechos(hoy) {
  if (autoHechosFecha === hoy) return true;
  try {
    const filas = await leerJugadas(`fecha=eq.${hoy}&origen=in.(auto,control)&select=grupo`);
    autoHechos.clear();
    for (const f of filas) if (f.grupo) autoHechos.add(f.grupo);
    autoHechosFecha = hoy;
    return true;
  } catch (e) {
    autoPlan.ultimoError = `leer: ${e.response?.status || ''} ${JSON.stringify(e.response?.data || e.message).slice(0, 300)}`;
    return false;
  }
}

// ── Generación (se llama en cada sincronizar) ───────────────────────────────
async function generarJugadasAutomaticas() {
  if (!AUTO.activo || !SUPABASE_ACTIVO) return;
  const hoy = fechaRD();
  if (estado.fecha !== hoy) return;
  if (!(await asegurarAutoHechos(hoy))) return;
  autoPlan.fecha = hoy;
  const nuevas = [], grupos = [], avisos = [];
  const f2 = n => String(n).padStart(2, '0');
  const pendiente = (s, min) => !s || !s.numeros || s.numeros.length < min;

  for (const clave of AUTO.loterias) {
    const s = estado.sorteos[clave]; const g = `q|${clave}`;
    if (!s || autoHechos.has(g) || !pendiente(s, 3)) continue;
    const hora = horaDeHoy(clave, s.hora);
    if (!enVentana(hora)) continue;
    const js = generarQuinielaAuto(clave, hoy, hora);
    grupos.push(g); nuevas.push(...js);
    const a = js.filter(j => j.origen === 'auto');
    // v9.28: no se repite aquí: Predicciones del momento ya trae el mismo punto · palé · tripleta (marcado con 🤖)
  }
  for (const [c1, c2] of AUTO.superpales) {
    const s1 = estado.sorteos[c1], s2 = estado.sorteos[c2]; const g = `sp|${c1}+${c2}`;
    if (!s1 || !s2 || autoHechos.has(g) || !pendiente(s1, 3) || !pendiente(s2, 3)) continue;
    const h1 = horaDeHoy(c1, s1.hora), h2 = horaDeHoy(c2, s2.hora);
    const primera = horaTextoAMinutos(h1) <= horaTextoAMinutos(h2) ? h1 : h2;
    if (!enVentana(primera)) continue;
    const js = generarSuperpaleAuto(c1, c2, hoy, primera);
    grupos.push(g); nuevas.push(...js);
    const a = js.find(j => j.origen === 'auto');
    if (a) avisos.push(`🔗 <b>Súper Palé</b> ${s1.nombre} + ${s2.nombre}: <b>${a.numeros.map(f2).join('-')}</b>`);
  }
  for (const clave of AUTO.especiales) {
    const e = estado.especiales[clave]; const g = `e|${clave}`;
    if (!e || autoHechos.has(g) || !pendiente(e, e.cant || 1)) continue;
    if ((clave === 'loto' || clave === 'lotomas') && !AUTO.diasLoto.includes(diaSemanaRD())) continue;
    const hora = horaDeHoy(clave, e.hora);
    if (!enVentana(hora)) continue;
    const r = generarEspecialAuto(clave, hoy, hora);
    grupos.push(g); nuevas.push(...r.jugadas);
    const a = r.jugadas.filter(j => j.origen === 'auto');
    if (a.length) avisos.push(`🎰 <b>${e.nombre}</b> (${hora})\n` + a.map(j => `     ${j.metodo}: <b>${j.numeros.map(f2).join('-')}</b>`).join('\n'));
    else if (r.motivo) console.log(`[AUTO] ${clave}: ${r.motivo}`);
  }
  for (const clave of AUTO.cuartetas) {
    const c = estado.cuartetas[clave]; const g = `c|${clave}`;
    if (!c || autoHechos.has(g) || !pendiente(c, 4)) continue;
    if (!enVentana(c.hora)) continue;
    const r = generarCuartetaAuto(clave, hoy, c.hora);
    grupos.push(g); nuevas.push(...r.jugadas);
    const a = r.jugadas.find(j => j.origen === 'auto');
    if (a) avisos.push(`🎲 <b>${c.nombre}</b> (${c.hora}): <b>${a.numeros.map(f2).join('-')}</b>`);
  }

  if (!grupos.length) return;
  if (nuevas.length) {
    const ok = await insertarJugadas(nuevas);
    if (!ok) return; // se reintenta en el próximo sync
    autoPlan.generadas += nuevas.length;
  }
  grupos.forEach(g => autoHechos.add(g));
  if (avisos.length && TG_ACTIVO) {
    await enviarTelegram(`🤖 <b>JUGADAS AUTOMÁTICAS</b> — ${hoy}\n<i>Registradas antes del sorteo (+ igual cantidad al azar como control)</i>\n\n${avisos.join('\n\n')}`);
  }
}

// ── Evaluación ───────────────────────────────────────────────────────────────
function emparejar(a, b) { // coincidencias contando repetidos una sola vez cada uno
  const resto = [...b]; let k = 0;
  for (const x of a) { const i = resto.indexOf(x); if (i >= 0) { k++; resto.splice(i, 1); } }
  return k;
}
function resultadoDe(grupoTipo, clave, fecha) {
  const desde = fecha === estado.fecha ? estado : (estado.historico.find(d => d.fecha === fecha) || null);
  if (!desde) return null;
  const tabla = desde[grupoTipo] || {};
  const r = tabla[clave];
  return r && Array.isArray(r.numeros) && r.numeros.length ? r.numeros.map(Number) : null;
}
function evaluarAuto(j) {
  const P = AUTO.pagos; const nums = (j.numeros || []).map(Number);
  if (['punto', 'pale', 'tripleta'].includes(j.tipo)) {
    const real = resultadoDe('sorteos', j.clave, j.fecha); if (!real || real.length < 3) return null;
    let premio = 0;
    if (j.tipo === 'punto') premio = real.reduce((s, x, i) => s + (x === nums[0] ? (P.punto[i] || 0) : 0), 0);
    if (j.tipo === 'pale') {
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) if (i !== k && real[i] === nums[0] && real[k] === nums[1]) premio = Math.max(premio, P.pale[[i, k].sort().join('-')] || 0);
    }
    if (j.tipo === 'tripleta') { const m = emparejar(nums, real); premio = P.tripleta[m] || 0; }
    return { resultado: real, aciertos: emparejar(nums, real), gano: premio > 0, premio };
  }
  if (j.tipo === 'superpale') {
    const r1 = resultadoDe('sorteos', j.clave, j.fecha), r2 = resultadoDe('sorteos', j.clave2, j.fecha);
    if (!r1 || !r2) return null;
    const m = emparejar(nums, [r1[0], r2[0]]);
    return { resultado: r1, resultado2: r2, aciertos: m, gano: m === 2, premio: m === 2 ? P.superpale : 0 };
  }
  if (j.tipo === 'cuarteta') {
    const real = resultadoDe('cuartetas', j.clave, j.fecha); if (!real || real.length < 4) return null;
    const m = emparejar(nums, real);
    return { resultado: real, aciertos: m, gano: m === 4, premio: null };
  }
  const e = estado.especiales[j.clave];
  const real = resultadoDe('especiales', j.clave, j.fecha);
  if (!real || (e && e.cant && real.length < e.cant)) return null;
  let aciertos, gano;
  if (j.clave === 'pega3mas') { aciertos = nums.filter((n, i) => real[i] === n).length; gano = aciertos === 3; }
  else if (j.clave === 'loto5' || j.clave === 'lotopoolleidsa') { aciertos = nums.filter(n => real.slice(0, 5).includes(n)).length; gano = aciertos >= 3; }
  else if (j.clave === 'lotopoolreal') { aciertos = emparejar(nums, real.slice(0, 4)); gano = aciertos >= 2; } // 1 acierto solo devuelve lo jugado
  else {
    aciertos = j.clave === 'megachance' ? emparejar(nums, real) : nums.filter(n => real.includes(n)).length;
    gano = j.clave === 'superkino' ? (aciertos === 0 || aciertos >= 5)
         : (j.clave === 'loto' || j.clave === 'lotomas') ? aciertos >= 3
         : j.clave === 'megachance' ? aciertos >= 2
         : aciertos >= 1;
  }
  return { resultado: real, aciertos, gano, premio: null };
}
async function evaluarJugadasAutomaticas() {
  if (!AUTO.activo || !SUPABASE_ACTIVO) return;
  const desde = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  let pend;
  try { pend = await leerJugadas(`evaluado=eq.false&origen=in.(auto,control)&fecha=gte.${desde}&select=*&limit=1000`); }
  catch (e) { return; }
  const listas = [], ganadoras = [];
  for (const j of pend) {
    const r = evaluarAuto(j); if (!r) continue;
    listas.push({ ...j, ...r, resultado2: r.resultado2 || null, evaluado: true, evaluado_en: new Date().toISOString() });
    if (r.gano && j.origen === 'auto') ganadoras.push({ j, r });
  }
  if (!listas.length) return;
  if (!(await upsertJugadas(listas))) return;
  autoPlan.evaluadas += listas.length;
  if (ganadoras.length && TG_ACTIVO) {
    const f2 = n => String(n).padStart(2, '0');
    const nombre = (j) => (estado.sorteos[j.clave] || estado.especiales[j.clave] || estado.cuartetas[j.clave] || {}).nombre || j.clave;
    const txt = ganadoras.map(({ j, r }) => `🏆 <b>${nombre(j)}${j.clave2 ? ' + ' + nombre({ clave: j.clave2 }) : ''}</b> · ${j.tipo}${j.metodo ? ' (' + j.metodo + ')' : ''}\n     Jugó <b>${j.numeros.map(f2).join('-')}</b> · salió ${r.resultado.map(f2).join('-')}${r.resultado2 ? ' / ' + r.resultado2.map(f2).join('-') : ''}${r.premio ? ` · paga <b>${r.premio}x</b>` : ''}`).join('\n\n');
    await enviarTelegram(`🤖🏆 <b>JUGADA AUTOMÁTICA GANADORA</b>\n\n${txt}`);
  }
}

// ── Resumen y auditoría ──────────────────────────────────────────────────────
function agregarAuditoria(filas) {
  const g = {};
  for (const j of filas) {
    if (j.clave === 'lotomas') continue; // tickets viejos de Loto Más (formato equivocado, nunca evaluables)
    const tipoClave = ['punto', 'pale', 'tripleta', 'superpale', 'cuarteta'].includes(j.tipo) ? j.tipo : j.clave;
    const k = `${tipoClave}|${j.origen}`;
    if (!g[k]) g[k] = { tipo: tipoClave, origen: j.origen, jugadas: 0, evaluadas: 0, ganadas: 0, aciertos: 0, premio: 0, costo: 0, conPremio: false };
    const x = g[k]; x.jugadas++;
    if (j.evaluado) {
      x.evaluadas++; x.aciertos += j.aciertos || 0;
      if (j.gano) x.ganadas++;
      if (j.premio !== null && j.premio !== undefined) { x.conPremio = true; x.premio += Number(j.premio) || 0; x.costo += Number(j.monto) || 1; }
    }
  }
  const tipos = [...new Set(Object.values(g).map(x => x.tipo))];
  return tipos.map(t => {
    const fila = { tipo: t, teorico: AUTO_TEORICO[t] || null };
    for (const o of ['auto', 'control']) {
      const x = g[`${t}|${o}`];
      fila[o] = x ? {
        jugadas: x.jugadas, evaluadas: x.evaluadas, ganadas: x.ganadas,
        tasa: x.evaluadas ? +(100 * x.ganadas / x.evaluadas).toFixed(2) : null,
        aciertos_prom: x.evaluadas ? +(x.aciertos / x.evaluadas).toFixed(2) : null,
        retorno_por_peso: x.conPremio && x.costo ? +(x.premio / x.costo).toFixed(3) : null,
      } : null;
    }
    return fila;
  });
}
async function enviarResumenAutoDelDia() {
  if (!AUTO.activo || !SUPABASE_ACTIVO || !TG_ACTIVO) return;
  const hoy = fechaRD();
  if (autoResumenEnviado === hoy || minutosActualesRD() < 23 * 60 + 15) return;
  let filas;
  try { filas = await leerJugadas(`fecha=eq.${hoy}&origen=in.(auto,control)&select=tipo,clave,origen,evaluado,gano,aciertos,premio,monto`); }
  catch (e) { return; }
  autoResumenEnviado = hoy;
  if (!filas.length || yaEnviado('resumen-auto')) return;
  await marcarEnviado('resumen-auto');
  const nom = { punto: 'Punto', pale: 'Palé', tripleta: 'Tripleta', superpale: 'Súper Palé', cuarteta: 'Cuarteta', superkino: 'Kino', pega3mas: 'Pega 3 Más', megachance: 'Mega Chance', quemaito: 'Quemaito', loto: 'Loto', lotomas: 'Loto Más', loto5: 'Loto 5', lotopoolreal: 'Loto Pool Real', lotopoolleidsa: 'Loto Pool Leidsa' };
  const fmt = x => x ? `${x.ganadas}/${x.evaluadas}${x.retorno_por_peso !== null ? ` · ret ${x.retorno_por_peso}` : ''}` : '—';
  const lineas = agregarAuditoria(filas).map(f => `• <b>${nom[f.tipo] || f.tipo}</b>: 🤖 ${fmt(f.auto)}  |  🎲 ${fmt(f.control)}`);
  await enviarTelegram(`📒 <b>RESUMEN JUGADAS AUTOMÁTICAS</b> — ${hoy}\n<i>ganadas/evaluadas · ret = lo que devolvió cada RD$1 (1.0 = quedó igual)</i>\n🤖 sistema  |  🎲 azar (control)\n\n${lineas.length ? `<b>Aciertos de hoy (solo en las ${elegibles} loterías donde el método va por encima del azar):</b>\n` + lineas.join('\n') : `Ningún acierto hoy en las ${elegibles} loterías donde el método va por encima del azar.`}`);
}

app.get('/api/jugadas', async (req, res) => {
  if (!SUPABASE_ACTIVO) return res.json({ jugadas: [], error: 'Supabase no configurado' });
  const dias = Math.min(120, Math.max(1, parseInt(req.query.dias, 10) || 7));
  const desde = new Date(Date.now() - (dias - 1) * 86400000 - 4 * 3600000).toISOString().slice(0, 10);
  try {
    const filas = (await leerJugadasTodas(`fecha=gte.${desde}&origen=in.(auto,control,lab)&select=id,clave,clave2,fecha,tipo,numeros,origen,metodo,hora_sorteo,generado_rd,evaluado,resultado,resultado2,aciertos,gano,premio,creado&order=creado.desc,id.asc`, 5000));
    // las del laboratorio llevan el nombre de su estrategia
    const nombres = Object.fromEntries(((typeof labCargar === 'function' ? await labCargar() : []) || []).map(e => [e.id, e.nombre]));
    for (const f of filas) if (f.origen === 'lab') f.estrategia = nombres[f.metodo] || (typeof kinoNombre === 'function' ? kinoNombre(f.metodo) : f.metodo);
    res.json({ jugadas: filas, desde });
  } catch (e) { res.json({ jugadas: [], error: `${e.response?.status || ''} ${JSON.stringify(e.response?.data || e.message).slice(0, 200)}` }); }
});
app.get('/api/auditoria', async (req, res) => {
  if (!SUPABASE_ACTIVO) return res.json({ error: 'Supabase no configurado' });
  const dias = Math.min(365, Math.max(1, parseInt(req.query.dias, 10) || 90));
  const desde = new Date(Date.now() - (dias - 1) * 86400000 - 4 * 3600000).toISOString().slice(0, 10);
  try {
    const filas = await leerJugadasTodas(`fecha=gte.${desde}&origen=in.(auto,control)&select=id,fecha,tipo,clave,origen,evaluado,gano,aciertos,premio,monto`);
    const primera = filas.reduce((m, f) => (!m || (f.fecha && f.fecha < m) ? f.fecha : m), null) || desde;
    res.json({ desde: primera, total: filas.length, pagos: AUTO.pagos, loterias: AUTO.loterias, resumen: agregarAuditoria(filas) });
  } catch (e) { res.json({ error: `${e.response?.status || ''} ${JSON.stringify(e.response?.data || e.message).slice(0, 200)}` }); }
});
app.get('/api/debug-jugadas', async (req, res) => {
  if (!SUPABASE_ACTIVO) return res.json({ ok: false, mensaje: 'Supabase no configurado' });
  try {
    await leerJugadas('select=id,origen,metodo,grupo,clave2,hora_sorteo,generado_rd,evaluado,resultado,resultado2,aciertos,gano,premio,contexto,evaluado_en&limit=1');
    const hoy = fechaRD();
    const deHoy = await leerJugadas(`fecha=eq.${hoy}&origen=in.(auto,control)&select=grupo,origen`);
    res.json({ ok: true, tabla: 'jugadas lista con todas las columnas', activo: AUTO.activo, loterias: AUTO.loterias, superpales: AUTO.superpales,
      hoy, jugadas_auto_hoy: deHoy.length, grupos_hoy: [...new Set(deHoy.map(x => x.grupo))], hora_rd: horaRD(), estado: autoPlan });
  } catch (e) {
    res.json({ ok: false, status: e.response?.status || null, error: e.response?.data || e.message,
      solucion: 'Corre el SQL de la tabla jugadas en Supabase (SQL Editor) y vuelve a abrir esta página.' });
  }
});



// ════════════════════════════════════════════════════════════════════════════
// ── TEORÍA ⚡: ¿los repetidos del día vuelven a salir de noche más de lo normal?
// ⚡ = número que salió en 2+ loterías DE DÍA. Se mira qué fracción de los
// números que salen DE NOCHE eran ⚡, y se compara con lo que daría el azar:
// si hay 9 ⚡, un número al azar (00-99) tiene 9% de probabilidad de ser uno.
// ════════════════════════════════════════════════════════════════════════════
const NOCHE_TEORIA = new Set(['king_n','loteka','laprimera_n','leidsa','nacional','anguila_nn','new_york_n','florida_n']);
function analizarRepetidosDia(dia) {
  const sorteos = (dia && dia.sorteos) || {};
  const conteo = {}; let loteriasDia = 0, loteriasNoche = 0;
  for (const [k, s] of Object.entries(sorteos)) {
    if (NOCHE_TEORIA.has(k) || !s || !Array.isArray(s.numeros) || s.numeros.length < 3) continue;
    loteriasDia++;
    for (const n of new Set(s.numeros.map(Number))) conteo[n] = (conteo[n] || 0) + 1;
  }
  const rayos = new Set(Object.entries(conteo).filter(([, c]) => c >= 2).map(([n]) => +n));
  let numsNoche = 0, aciertos = 0; const cuales = [];
  for (const k of NOCHE_TEORIA) {
    const s = sorteos[k];
    if (!s || !Array.isArray(s.numeros) || s.numeros.length < 3) continue;
    loteriasNoche++;
    for (const n of s.numeros.slice(0, 3).map(Number)) {
      numsNoche++;
      if (rayos.has(n)) { aciertos++; cuales.push({ n, loteria: s.nombre || k }); }
    }
  }
  if (loteriasDia < 6 || loteriasNoche < 3) return null; // día incompleto: no cuenta
  const p = rayos.size / 100;
  return { fecha: dia.fecha, rayos: rayos.size, loteriasDia, loteriasNoche, numsNoche, aciertos,
           esperado: +(numsNoche * p).toFixed(2), varianza: numsNoche * p * (1 - p),
           pct: numsNoche ? +(100 * aciertos / numsNoche).toFixed(1) : 0, pctEsperado: +(100 * p).toFixed(1), cuales };
}
// La memoria del servidor solo guarda 90 días (y cada día se cae el más viejo).
// Para la teoría ⚡ se lee TODO el historial de Supabase una vez al día.
let histTeoria = { fecha: null, filas: [] };
async function cargarHistTeoria() {
  if (!SUPABASE_ACTIVO || histTeoria.fecha === fechaRD()) return;
  try {
    const r = await axios.get(`${SUPABASE_URL}/rest/v1/historico?select=fecha,sorteos,especiales&order=fecha.asc&limit=3000`,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 30000 });
    histTeoria = { fecha: fechaRD(), filas: r.data || [] };
  } catch (e) { console.log('[TEORIA] no se pudo leer el historial completo:', e.message); }
}
function analisisRepetidosAcumulado() {
  const porFecha = {};
  for (const d of histTeoria.filas) porFecha[d.fecha] = d;
  for (const d of estado.historico) porFecha[d.fecha] = d;           // lo de memoria es más nuevo
  porFecha[estado.fecha] = { fecha: estado.fecha, sorteos: estado.sorteos };
  const dias = Object.values(porFecha)
    .sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    .map(analizarRepetidosDia).filter(Boolean);
  let obs = 0, esp = 0, vari = 0, nums = 0, arriba = 0, abajo = 0;
  for (const d of dias) { obs += d.aciertos; esp += d.esperado; vari += d.varianza; nums += d.numsNoche; if (d.aciertos > d.esperado) arriba++; else if (d.aciertos < d.esperado) abajo++; }
  const z = vari > 0 ? (obs - esp) / Math.sqrt(vari) : 0;
  const veredicto = dias.length < 10 ? 'pocos días todavía'
    : z >= 3 ? 'los ⚡ salen de noche MÁS que el azar (señal fuerte)'
    : z >= 2 ? 'prometedor: por encima del azar, falta confirmar con más días'
    : z >= 1 ? 'ligeramente por encima del azar (todavía no concluyente)'
    : z <= -1 ? 'por debajo del azar'
    : 'igual que el azar';
  return { dias: dias.length, numeros_noche: nums, observados: obs, esperados: +esp.toFixed(1),
           pct: nums ? +(100 * obs / nums).toFixed(1) : 0, pct_esperado: nums ? +(100 * esp / nums).toFixed(1) : 0,
           dias_arriba: arriba, dias_abajo: abajo, z: +z.toFixed(2), veredicto, detalle: dias };
}
let analisisRepEnviado = null;
async function enviarAnalisisRepetidos() {
  if (!TG_ACTIVO) return;
  const hoy = fechaRD();
  if (analisisRepEnviado === hoy || minutosActualesRD() < 23 * 60 + 15) return;
  analisisRepEnviado = hoy;
  if (yaEnviado('teoria')) return;
  await marcarEnviado('teoria');
  await cargarHistTeoria();
  const d = analizarRepetidosDia({ fecha: hoy, sorteos: estado.sorteos });
  const a = analisisRepetidosAcumulado();
  const f2 = n => String(n).padStart(2, '0');
  const hoyTxt = d
    ? `Hoy de día hubo <b>${d.rayos} ⚡</b> (${d.pctEsperado}% de los números).\nDe noche salieron <b>${d.aciertos} de ${d.numsNoche}</b> números que eran ⚡ → <b>${d.pct}%</b> vs ${d.pctEsperado}% esperado ${d.aciertos > d.esperado ? '📈' : d.aciertos < d.esperado ? '📉' : '➖'}` +
      (d.cuales.length ? `\n     ${d.cuales.map(c => `${f2(c.n)} (${c.loteria})`).join(' · ')}` : '')
    : 'Hoy faltan resultados para medirlo.';
  await enviarTelegram(`⚡ <b>TEORÍA DE LOS REPETIDOS</b> — ${hoy}\n\n${hoyTxt}\n\n📚 <b>Acumulado ${a.dias} días:</b> ${a.observados} de ${a.numeros_noche} (${a.pct}%) vs ${a.pct_esperado}% esperado\n     Días por encima: ${a.dias_arriba} · por debajo: ${a.dias_abajo}\n     Veredicto: <i>${a.veredicto}</i>`);
}
app.get('/api/analisis-repetidos', async (req, res) => {
  await cargarHistTeoria();
  const a = analisisRepetidosAcumulado();
  // días guardados que no cuentan por tener pocas loterías (menos de 6 de día o 3 de noche)
  const cuentan = new Set(a.detalle.map(d => d.fecha));
  const incompletos = [...new Set([...histTeoria.filas, ...estado.historico].map(d => d.fecha))].filter(f => f !== estado.fecha && !cuentan.has(f)).sort();
  res.json({ ...a, dias_guardados_que_no_cuentan: incompletos, detalle: a.detalle.map(({ varianza, ...x }) => x).reverse() });
});


// ── ANGUILA: rellenar historial de cada hora + corregir "Anguila Mañana" ─────
// Uso: /api/backfill-anguila?guardar=1                     → últimos ~10 días (Wuloteria)
//      /api/backfill-anguila?desde=2026-08-20&hasta=2026-10-06&guardar=1 → además días viejos (Enloteria)
// "Anguila Mañana" se SOBRESCRIBE con el sorteo de 10 AM (antes se guardaba el de 8 AM).
// Las otras 3 clásicas y las de cada hora solo se rellenan si faltan.
app.get('/api/backfill-anguila', async (req, res) => {
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const guardar = req.query.guardar === '1';
  const { desde, hasta } = req.query;
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, fuente: 'anguila', modo: guardar ? 'GUARDAR' : 'SIMULACION', rango_enloteria: desde && hasta ? `${desde} → ${hasta}` : 'no' });
  const logBF = msg => { console.log(`[BF-ANG] ${msg}`); estadoBackfill.log.push(msg); };
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  try {
    const hoy = fechaRD();
    const datos = {}; // fecha → { clave: numeros }
    const poner = (f, k, nums) => { if (f >= hoy || !Array.isArray(nums) || nums.length !== 3) return; (datos[f] = datos[f] || {})[k] = nums; };
    const paginas = [...Object.entries(ANGUILA_PRINCIPALES_WU).map(([slug, k]) => [slug, k]), ...ANGUILA_HORA_LIST.map(x => [x[3], x[0]])];
    for (const [slug, k] of paginas) {
      try {
        const r = await axios.get(`https://wuloteria.com/loto/anguila/${slug}`, { headers: HEADERS, timeout: 15000 });
        const h = parsearHistorialWuloteria(r.data);
        h.forEach(x => poner(x.fecha, k, x.numeros));
        logBF(`Wuloteria ${slug}: ${h.length} sorteos`);
      } catch (e) { logBF(`AVISO Wuloteria ${slug}: ${e.response?.status || e.message}`); }
      await pausa(800);
    }
    if (desde && hasta) {
      const ENL = [['anguilla-10am', 'anguila_m'], ['anguilla-1pm', 'anguila_t'], ['anguilla-6pm', 'anguila_n'], ['anguilla-9pm', 'anguila_nn'], ...ANGUILA_HORA_LIST.map(x => [x[4], x[0]]), ...EXTRA_LOT_LIST.map(x => [x[3], x[0]])];
      for (const f of listaFechas(desde, hasta)) {
        if (f >= hoy) continue;
        let n = 0;
        for (const [slug, k] of ENL) {
          if (datos[f] && datos[f][k]) continue;
          try {
            const r = await axios.get(`https://enloteria.com/resultados-${slug}-${f}`, { headers: HEADERS, timeout: 15000 });
            const nums = extraerResultadoHoyEnloteria(r.data, 3, f);
            if (nums.length === 3) { poner(f, k, nums); n++; }
          } catch (e) {}
          await pausa(1000);
        }
        logBF(`Enloteria ${f}: ${n} sorteos`);
      }
    }
    const fechas = Object.keys(datos).sort();
    if (!fechas.length) { logBF('Nada que procesar.'); return; }
    const existentes = {};
    if (SUPABASE_ACTIVO) {
      try {
        const cols = columnaAnguilas ? 'fecha,sorteos,cuartetas,especiales,anguilas' : 'fecha,sorteos,cuartetas,especiales';
        const r = await axios.get(`${SUPABASE_URL}/rest/v1/historico?select=${cols}&fecha=gte.${fechas[0]}&fecha=lte.${fechas[fechas.length - 1]}`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 15000 });
        for (const row of r.data) existentes[row.fecha] = row;
      } catch (e) { logBF(`AVISO Supabase: ${e.message}`); }
    }
    let corregidas = 0, rellenadas = 0, horas = 0;
    for (const f of fechas) {
      const base = existentes[f] || estado.historico.find(d => d.fecha === f) || { fecha: f, sorteos: crearSorteos(), cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales() };
      base.sorteos = base.sorteos || crearSorteos();
      base.anguilas = { ...crearAnguilasHora(), ...(base.anguilas || {}) };
      let cambio = false;
      for (const [k, nums] of Object.entries(datos[f])) {
        if (k.startsWith('ang_') || k.startsWith('ext_')) {
          if (!base.anguilas[k]) base.anguilas[k] = { nombre: k, hora: '', numeros: [], estado: 'pendiente' };
          if (!base.anguilas[k].numeros || base.anguilas[k].numeros.length < 3) { base.anguilas[k] = { ...base.anguilas[k], numeros: nums, estado: 'disponible' }; horas++; cambio = true; }
          continue;
        }
        const s = base.sorteos[k] || crearSorteos()[k];
        const actual = (s.numeros || []).map(Number);
        if (actual.length < 3) { base.sorteos[k] = { ...s, numeros: nums, estado: 'disponible' }; rellenadas++; cambio = true; }
        else if (k === 'anguila_m' && actual.join('-') !== nums.join('-')) {
          logBF(`${f} Anguila Mañana: ${actual.join('-')} → ${nums.join('-')}`);
          base.sorteos[k] = { ...s, numeros: nums, estado: 'disponible' }; corregidas++; cambio = true;
        }
      }
      if (cambio && guardar) {
        await guardarEnSupabase(base);
        const idx = estado.historico.findIndex(d => d.fecha === f);
        if (idx >= 0) estado.historico[idx] = { ...estado.historico[idx], sorteos: base.sorteos, anguilas: base.anguilas };
      }
    }
    if (guardar) guardarEnDisco();
    estadoBackfill.resumen = { dias: fechas.length, anguila_manana_corregidas: corregidas, clasicas_rellenadas: rellenadas, sorteos_de_cada_hora: horas, columna_anguilas: columnaAnguilas };
    logBF(`✅ Listo: ${fechas.length} días · ${corregidas} Anguila Mañana corregidas · ${rellenadas} clásicas rellenadas · ${horas} sorteos de cada hora ${guardar ? 'guardados' : '(simulación)'}${columnaAnguilas ? '' : ' · ⚠️ falta crear la columna anguilas en Supabase: las de cada hora NO se guardaron'}`);
  } catch (e) { logBF(`❌ ERROR: ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});
app.get('/api/debug-anguila', (req, res) => {
  res.json({ columna_anguilas_en_supabase: columnaAnguilas, anguila_manana_hoy: estado.sorteos.anguila_m,
    anguilas_de_cada_hora_hoy: Object.fromEntries(Object.entries(estado.anguilas || {}).map(([k, a]) => [a.nombre, a.numeros.join('-') || 'pendiente'])),
    dias_en_historial_con_anguilas: estado.historico.filter(d => d.anguilas && Object.values(d.anguilas).some(a => a.numeros && a.numeros.length)).length });
});


// ── LOTO: ver qué publica la fuente y rellenar los bolos Más / Súper Más ──
app.get('/api/debug-loto', async (req, res) => {
  const out = { hoy_loto: estado.especiales.loto, hoy_loto_mas: estado.especiales.lotomas };
  try {
    const r = await axios.get('https://enloteria.com/resultados-loto-hoy', { headers: HEADERS, timeout: 15000 });
    const $ = cheerio.load(r.data); const card = $('.result-card').first();
    out.enloteria = { fecha: card.find('.result-date').first().text().trim(), numeros: card.find('.result-number').map((_, e) => $(e).text().trim()).get() };
  } catch (e) { out.enloteria = { error: e.response?.status || e.message }; }
  try {
    const r = await axios.get('https://wuloteria.com/', { headers: HEADERS, timeout: 15000 });
    out.wuloteria = parsearWuloteria(r.data).filter(x => /loto/i.test(x.slug));
  } catch (e) { out.wuloteria = { error: e.response?.status || e.message }; }
  res.json(out);
});
// /api/backfill-loto-mas?desde=2026-09-20&hasta=2026-10-17&guardar=1  (máx. 15 días por llamada; solo miércoles y sábado)
app.get('/api/backfill-loto-mas', async (req, res) => {
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const { desde, hasta } = req.query; const guardar = req.query.guardar === '1';
  if (!desde || !hasta) return res.status(400).json({ error: 'Faltan desde y hasta (AAAA-MM-DD)' });
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, fuente: 'loto-mas', modo: guardar ? 'GUARDAR' : 'SIMULACION', rango: `${desde} → ${hasta}` });
  const logBF = m => { console.log(`[BF-LOTO] ${m}`); estadoBackfill.log.push(m); };
  let n = 0;
  try {
    for (const f of listaFechas(desde, hasta)) {
      const dia = new Date(f + 'T12:00:00Z').getUTCDay();
      if (dia !== 3 && dia !== 6 || f >= fechaRD()) continue;
      try {
        const r = await axios.get(`https://enloteria.com/resultados-loto-${f}`, { headers: HEADERS, timeout: 15000 });
        const nums = extraerResultadoHoyEnloteria(r.data, 6, f, true);
        if (nums.length < 8) { logBF(`${f}: la fuente trae ${nums.length} números (sin bolos extra)`); continue; }
        const base = estado.historico.find(d => d.fecha === f);
        if (!base) { logBF(`${f}: día no está en el historial`); continue; }
        base.especiales = base.especiales || crearJuegosEspeciales();
        if (!base.especiales.loto || !(base.especiales.loto.numeros || []).length) base.especiales.loto = { ...crearJuegosEspeciales().loto, numeros: nums.slice(0, 6), estado: 'disponible' };
        base.especiales.lotomas = { ...crearJuegosEspeciales().lotomas, numeros: nums.slice(6, 8), estado: 'disponible' };
        logBF(`${f}: Loto ${nums.slice(0, 6).join('-')} · Más ${nums[6]} · Súper Más ${nums[7]}`); n++;
        if (guardar) await guardarEnSupabase(base);
      } catch (e) { logBF(`${f}: ${e.response?.status || e.message}`); }
      await new Promise(r => setTimeout(r, 1000));
    }
    if (guardar) guardarEnDisco();
    estadoBackfill.resumen = { sorteos: n };
    logBF(`✅ Listo: ${n} sorteos de Loto con bolos extra ${guardar ? 'guardados' : '(simulación)'}`);
  } catch (e) { logBF(`❌ ERROR: ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});


// ── QUINIELAS: rellenar días incompletos lotería por lotería (Enloteria por fecha) ──
// La página general "resultados-loterias-FECHA" no trae todas; las páginas de cada
// lotería sí (así se completó la Anguila). Solo rellena lo que falta, nunca sobrescribe.
// Uso: /api/backfill-quinielas?desde=2026-08-05&hasta=2026-08-19&guardar=1  (máx. 15 días por llamada)
// v9.33: mientras corre un backfill, el servidor se visita a sí mismo cada 4 min para que Render no lo duerma
setInterval(() => { if (estadoBackfill && estadoBackfill.activo && process.env.RENDER_EXTERNAL_URL) axios.get(process.env.RENDER_EXTERNAL_URL + '/?keepalive=1', { timeout: 10000 }).catch(() => {}); }, 4 * 60 * 1000);
app.get('/api/backfill-quinielas', async (req, res) => {
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const { desde, hasta } = req.query; const guardar = req.query.guardar === '1';
  if (!desde || !hasta) return res.status(400).json({ error: 'Faltan desde y hasta (AAAA-MM-DD)' });
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, fuente: 'quinielas-enloteria', modo: guardar ? 'GUARDAR' : 'SIMULACION', rango: `${desde} → ${hasta}` });
  const logBF = m => { console.log(`[BF-QUI] ${m}`); estadoBackfill.log.push(m); };
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  let totalNuevos = 0, diasGuardados = 0;
  try {
    // v9.33: hasta 120 días por vuelta (antes 15)
    const fechas = []; for (let d = new Date(desde + 'T12:00:00Z'), fin = new Date(hasta + 'T12:00:00Z'); d <= fin && fechas.length < 120; d.setUTCDate(d.getUTCDate() + 1)) fechas.push(d.toISOString().slice(0, 10));
    fechas.splice(0, fechas.length, ...fechas.filter(f => f < fechaRD()));
    logBF(`${fechas.length} días por revisar (~${Math.ceil(fechas.length * 20 * 0.9 / 60)} min)`);
    const existentes = {};
    if (SUPABASE_ACTIVO && fechas.length) {
      try {
        const cols = columnaAnguilas ? 'fecha,sorteos,cuartetas,especiales,anguilas' : 'fecha,sorteos,cuartetas,especiales';
        const r = await axios.get(`${SUPABASE_URL}/rest/v1/historico?select=${cols}&fecha=gte.${fechas[0]}&fecha=lte.${fechas[fechas.length - 1]}`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 15000 });
        for (const row of r.data) existentes[row.fecha] = row;
      } catch (e) { logBF(`AVISO Supabase: ${e.message}`); }
    }
    for (const f of fechas) {
      const base = existentes[f] || estado.historico.find(d => d.fecha === f) || { fecha: f, sorteos: {}, cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales() };
      base.sorteos = { ...crearSorteos(), ...(base.sorteos || {}) };
      let nuevos = 0, yaTenia = 0, sinDato = 0;
      for (const [slug, clave] of Object.entries(ENLOTERIA_SORTEO_SLUGS)) {
        const s = base.sorteos[clave];
        if (s && Array.isArray(s.numeros) && s.numeros.length >= 3) { yaTenia++; continue; }
        try {
          const r = await axios.get(`https://enloteria.com/resultados-${slug}-${f}`, { headers: HEADERS, timeout: 15000 });
          const nums = extraerResultadoHoyEnloteria(r.data, 3, f);
          if (nums.length === 3 && !nums.every(x => x === nums[0])) { base.sorteos[clave] = { ...crearSorteos()[clave], numeros: nums, estado: 'disponible' }; nuevos++; }
          else sinDato++;
        } catch (e) { sinDato++; }
        await pausa(900);
      }
      logBF(`${f}: +${nuevos} nuevas · ${yaTenia} ya estaban · ${sinDato} sin dato`);
      totalNuevos += nuevos;
      if (nuevos && guardar) {
        await guardarEnSupabase(base); diasGuardados++;
        const idx = estado.historico.findIndex(d => d.fecha === f);
        if (idx >= 0) estado.historico[idx] = { ...estado.historico[idx], sorteos: base.sorteos };
      }
    }
    if (guardar) { guardarEnDisco(); histTeoria.fecha = null; } // que la teoría ⚡ relea el historial
    estadoBackfill.resumen = { dias: fechas.length, sorteos_nuevos: totalNuevos, dias_guardados: diasGuardados };
    logBF(`✅ Listo: ${totalNuevos} sorteos nuevos en ${diasGuardados} días ${guardar ? 'guardados' : '(simulación)'}`);
  } catch (e) { logBF(`❌ ERROR: ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});


// ── JUEGOS NUEVOS: ver qué publica cada fuente + rellenar historial ───────
app.get('/api/debug-especiales-nuevos', async (req, res) => {
  const out = { hoy: Object.fromEntries(Object.keys(ESPECIALES_NUEVOS).map(k => [k, estado.especiales[k]])), slug_que_funciono: slugNuevoOk, enloteria: {}, wuloteria: null };
  for (const [clave, cfg] of Object.entries(ESPECIALES_NUEVOS)) {
    out.enloteria[clave] = {};
    for (const slug of cfg.enl) {
      try {
        const r = await axios.get(`https://enloteria.com/resultados-${slug}-hoy`, { headers: HEADERS, timeout: 15000 });
        const $ = cheerio.load(r.data); const card = $('.result-card').first();
        const nums = card.find('.result-number').map((_, e) => parseInt($(e).text().trim(), 10)).get().filter(n => !isNaN(n));
        out.enloteria[clave][slug] = { fecha: card.find('.result-date').first().text().trim(), numeros: nums, valido: cfg.valida(nums) };
      } catch (e) { out.enloteria[clave][slug] = { error: e.response?.status || e.message }; }
    }
  }
  try {
    const r = await axios.get('https://wuloteria.com/', { headers: HEADERS, timeout: 15000 });
    out.wuloteria = parsearWuloteria(r.data).filter(x => /loto|pool/i.test(x.slug));
  } catch (e) { out.wuloteria = { error: e.response?.status || e.message }; }
  res.json(out);
});
// /api/backfill-especiales-nuevos?desde=2026-10-05&hasta=2026-10-18&guardar=1  (máx. 15 días)
app.get('/api/backfill-especiales-nuevos', async (req, res) => {
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const { desde, hasta } = req.query; const guardar = req.query.guardar === '1';
  if (!desde || !hasta) return res.status(400).json({ error: 'Faltan desde y hasta (AAAA-MM-DD)' });
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, fuente: 'especiales-nuevos', modo: guardar ? 'GUARDAR' : 'SIMULACION', rango: `${desde} → ${hasta}` });
  const logBF = m => { console.log(`[BF-NUEVOS] ${m}`); estadoBackfill.log.push(m); };
  let total = 0;
  try {
    // v9.20: todo el rango de una vez (máx. 150 días); los días que no están en memoria se toman de Supabase
    histTeoria.fecha = null; await cargarHistTeoria();
    const fechas = []; for (let d = new Date(desde + 'T12:00:00Z'), fin = new Date(hasta + 'T12:00:00Z'); d <= fin && fechas.length < 150; d.setUTCDate(d.getUTCDate() + 1)) fechas.push(d.toISOString().slice(0, 10));
    for (const f of fechas.filter(x => x < fechaRD())) {
      let base = estado.historico.find(d => d.fecha === f);
      if (!base) { const r = histTeoria.filas.find(d => d.fecha === f); if (r) base = { fecha: r.fecha, sorteos: r.sorteos || {}, especiales: r.especiales || {} }; }
      if (!base) { logBF(`${f}: día no está en el historial`); continue; }
      base.especiales = { ...crearJuegosEspeciales(), ...(base.especiales || {}) };
      const partes = [];
      for (const clave of Object.keys(ESPECIALES_NUEVOS)) {
        const ya = base.especiales[clave];
        if (ya && Array.isArray(ya.numeros) && ya.numeros.length >= crearJuegosEspeciales()[clave].cant) { partes.push(`${clave} ya estaba`); continue; }
        const nums = await leerNuevoEnloteria(clave, f);
        if (nums) { base.especiales[clave] = { ...crearJuegosEspeciales()[clave], numeros: nums, estado: 'disponible' }; partes.push(`${clave} ${nums.join('-')}`); total++; }
        else partes.push(`${clave} sin dato`);
        await new Promise(r => setTimeout(r, 800));
      }
      logBF(`${f}: ${partes.join(' · ')}`);
      if (guardar) await guardarEnSupabase(base);
    }
    if (guardar) { guardarEnDisco(); histTeoria.fecha = null; }
    estadoBackfill.resumen = { sorteos_nuevos: total, slugs: slugNuevoOk };
    logBF(`✅ Listo: ${total} sorteos ${guardar ? 'guardados' : '(simulación)'}`);
  } catch (e) { logBF(`❌ ERROR: ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});


// ════════════════════════════════════════════════════════════════════════════
// 🧪 LABORATORIO DE ESTRATEGIAS (v9.7)
// El usuario crea estrategias desde la app; el servidor las juega SOLO, en papel
// (sin dinero), en las loterías normales que él escoja. Cada número sugerido
// cuenta como un PUNTO de RD$1 y se paga con la tabla de la banca (60/8/4).
// Cada jugada lleva al lado un CONTROL al azar del mismo tamaño, para comparar.
// Además cada estrategia se prueba al instante sobre TODO el historial (backtest).
// Tabla Supabase: estrategias (ver supabase_estrategias.sql). Jugadas: tabla
// jugadas con origen 'lab' / 'labctl' (las consultas de auditoría no las leen).
// ════════════════════════════════════════════════════════════════════════════
const LAB_TIPOS = {
  codigoq:    { nombre: 'Código Q + Método 1220', desc: '1er premio de AYER en esa lotería ÷ 1220 → suma de dígitos × Código Q → pares (y virados)', params: ['Q'] },
  jaladera:   { nombre: 'Jaladera (+25 / +50 / +75)', desc: 'Los 3 números que "jala" el 1er premio de la fuente', params: ['fuente'] },
  gemelos:    { nombre: 'Gemelos (+5 a cada dígito)', desc: 'El gemelo de los 3 números de la fuente (57 → 02)', params: ['fuente'] },
  espejo:     { nombre: 'Espejo (18 → 81)', desc: 'Los 3 números de la fuente al revés', params: ['fuente'] },
  repite:     { nombre: 'Se repite', desc: 'Juega los mismos 3 números de la fuente', params: ['fuente'] },
  vecinos:    { nombre: 'Dígitos vecinos par/impar (video)', desc: 'Dígitos ±1, ±2, ±3 del 1er premio de la fuente, alternando par/impar (≈18 números)', params: ['fuente'] },
  decena:     { nombre: 'Misma decena', desc: 'Los 10 números que empiezan como el 1er premio de la fuente (18 → 10-19)', params: ['fuente'] },
  terminal:   { nombre: 'Misma terminación', desc: 'Los 10 números que terminan como el 1er premio de la fuente (18 → x8)', params: ['fuente'] },
  frecuencia: { nombre: 'Calientes', desc: 'Los N que más han salido en esa lotería (últimos 90 sorteos)', params: ['n'] },
  atrasados:  { nombre: 'Atrasados', desc: 'Los N que más tiempo llevan sin salir en esa lotería', params: ['n'] },
  rodean:     { nombre: 'Números que rodean (video)', desc: 'Se le da la vuelta al 1er premio de la fuente (85 → 58) y se juegan los 4 que lo rodean: 57, 59, 48, 68', params: ['fuente'] },
  efemerides: { nombre: 'Efemérides', desc: "Variante 'fecha': el día, el mes, el año, día+mes y el espejo del día. Variante 'mismo-dia': lo que salió en esa lotería el mismo día de los meses anteriores", params: ['variante'] },
  deldia:     { nombre: 'Los más salidos hoy', desc: 'Los 5 números que más han salido HOY en todas las loterías antes de este sorteo (mínimo 2 loterías ya salidas)', params: [] },
  equivde:    { nombre: 'Equivalente de una quiniela del día', desc: 'Los 3 números de esa quiniela (de hoy o de ayer) pasados a su equivalente (0↔5 · 1↔6 · 2↔7 · 3↔8 · 4↔9): 28 → 73', params: ['desde', 'ayer'] },
  explorador: { nombre: 'Hallazgo del Explorador', desc: 'Una relación entre dos loterías que el 🔎 Explorador encontró en la parte vieja del historial y confirmó en la nueva', params: ['desde', 'ayer', 'trans'] },
  piramide:   { nombre: 'Pirámide de fechas (video)', desc: 'Pirámide de la fecha de AYER + la de HOY → número base, su equivalente (1=6…5=0), base ± el día y sus vueltas (6 números, los mismos en todas las loterías)', params: [] },
  fe:         { nombre: 'Mis números de fe', desc: 'Sus números fijos, todos los días', params: ['numeros'] },
};
const LAB_FUENTES = { ayer: 'el mismo sorteo AYER', anterior: 'la lotería que salió JUSTO ANTES (cualquiera)' };
const LAB_NUEVAS = [
  { id: 'piramide-fecha', nombre: 'Pirámide de fechas', tipo: 'piramide', parametros: {}, loterias: 'auto' },
  { id: 'rodean-anterior', nombre: 'Números que rodean · lotería anterior', tipo: 'rodean', parametros: { fuente: 'anterior' }, loterias: 'todas' },
  { id: 'bolo-28-florida', nombre: 'Bolo cargado · 28 en Florida Día', tipo: 'fe', parametros: { numeros: [28] }, loterias: ['florida_d'] }, // v9.30: alarma del detector (15 veces vs ~4.9)
    { id: 'bolo-86-newyork-noche', nombre: 'Bolo cargado · 86 en New York Noche', tipo: 'fe', parametros: { numeros: [86] }, loterias: ['new_york_n'] }, // 19 nov: candidato del detector (22 veces vs ~10.3), solo vigilancia
  { id: 'quemaito-eq-lotedom-ayer', nombre: 'Quemaito · equivalente de LoteDom de ayer', tipo: 'equivde', parametros: { desde: 'lotedom', ayer: true }, loterias: ['quemaito'] },
  { id: 'caliente30-laprimera', nombre: 'Caliente 30 días · La Primera Día', tipo: 'frecuencia', parametros: { n: 1, ventana: 30 }, loterias: ['laprimera'] }, // v9.35: mejor de su lotería en la búsqueda y en la confirmación
  { id: 'deldia-top5', nombre: 'Los 5 más salidos hoy', tipo: 'deldia', parametros: {}, loterias: 'auto' },
  { id: 'efemerides-fecha', nombre: 'Efemérides · números de la fecha', tipo: 'efemerides', parametros: { variante: 'fecha' }, loterias: 'auto' },
  { id: 'efemerides-mismo-dia', nombre: 'Efemérides · mismo día de meses anteriores', tipo: 'efemerides', parametros: { variante: 'mismo-dia' }, loterias: 'auto' },
];
const LAB_DEFAULT = [
  { id: 'codigoq-real', nombre: 'Código Q 35.9 · Lotería Real', tipo: 'codigoq', parametros: { Q: 35.9 }, loterias: ['real_t'] },
  { id: 'codigoq-loteka', nombre: 'Código Q 4570 · Loteka', tipo: 'codigoq', parametros: { Q: 4570 }, loterias: ['loteka'] },
  { id: 'jaladera-anterior', nombre: 'Jaladera de la lotería anterior', tipo: 'jaladera', parametros: { fuente: 'anterior' }, loterias: 'auto' },
  { id: 'gemelos-anterior', nombre: 'Gemelos de la lotería anterior', tipo: 'gemelos', parametros: { fuente: 'anterior' }, loterias: 'auto' },
  { id: 'espejo-anterior', nombre: 'Espejo de la lotería anterior', tipo: 'espejo', parametros: { fuente: 'anterior' }, loterias: 'auto' },
  { id: 'vecinos-ayer', nombre: 'Dígitos vecinos par/impar', tipo: 'vecinos', parametros: { fuente: 'ayer' }, loterias: 'auto' },
  { id: 'atrasados-3', nombre: 'Los 3 más atrasados', tipo: 'atrasados', parametros: { n: 3 }, loterias: 'auto' },
];
let labEstrategias = null;      // cache
let labTablaOk = true;
const LAB_HORA = Object.fromEntries(Object.entries(crearSorteos()).map(([k, s]) => [k, horaTextoAMinutos(s.hora)]));
// El laboratorio en modo 'auto' también cubre La Primera Noche y las Anguila (solo el laboratorio; las jugadas automáticas siguen con AUTO.loterias)
// Anguila de cada hora: solo como destino del laboratorio (nunca como fuente de 'lotería anterior')
const LAB_HORA_ANG = Object.fromEntries(ANGUILA_HORA_LIST.map(x => [x[0], horaTextoAMinutos(x[2])]));
const LAB_AUTO_EXTRA = ['laprimera_n', ...Object.keys(LAB_HORA).filter(k => /^ang/.test(k)), ...Object.keys(LAB_HORA_ANG)];
// v9.27: especiales que el laboratorio puede jugar (cuántos números salen). Se cobran como punto en 1ra (60x).
const LAB_ESPECIALES = { quemaito: 1 };
function labMin(clave) { return LAB_ESPECIALES[clave] || 3; }
function labSorteoDe(d, clave) { return LAB_ESPECIALES[clave] ? ((d && d.especiales) || {})[clave] : ((d && d.sorteos) || {})[clave]; }
function labSorteoHoy(clave) { return LAB_ESPECIALES[clave] ? (estado.especiales || {})[clave] : estado.sorteos[clave]; }
// v9.34: 🔎 EXPLORADOR — transformaciones de un número
const EXP_E = d => (d + 5) % 10;
const EXP_T = {
  'igual': n => [n], 'equivalente': n => [EXP_E(Math.floor(n / 10)) * 10 + EXP_E(n % 10)], 'espejo': n => [(n % 10) * 10 + Math.floor(n / 10)],
  'vecinos ±1': n => [(n + 1) % 100, (n + 99) % 100], '+25': n => [(n + 25) % 100], '+75': n => [(n + 75) % 100],
  'equiv. decena': n => [EXP_E(Math.floor(n / 10)) * 10 + n % 10], 'equiv. terminación': n => [Math.floor(n / 10) * 10 + EXP_E(n % 10)],
};
function labLoterias(est) { if (est.loterias === 'todas') return Object.keys(LAB_HORA); return est.loterias === 'auto' || !Array.isArray(est.loterias) || !est.loterias.length ? [...new Set([...AUTO.loterias, ...LAB_AUTO_EXTRA])] : est.loterias; }

async function labCargar(forzar) {
  if (labEstrategias && !forzar) return labEstrategias;
  if (!SUPABASE_ACTIVO) return (labEstrategias = LAB_DEFAULT.map(e => ({ ...e, activa: true })));
  try {
    const r = await axios.get(`${SUPABASE_URL}/rest/v1/estrategias?select=*&order=creado.asc`, { headers: SB_HEADERS(), timeout: 15000 });
    labTablaOk = true;
    if (!r.data.length) { // primera vez: se cargan las estrategias de ejemplo
      const filas = LAB_DEFAULT.map(e => ({ ...e, activa: true }));
      await axios.post(`${SUPABASE_URL}/rest/v1/estrategias?on_conflict=id`, filas, { headers: { ...SB_HEADERS(), Prefer: 'resolution=merge-duplicates,return=minimal' }, timeout: 15000 });
      return (labEstrategias = filas);
    }
    // v9.17: 'Números que rodean' juega en TODAS las quinielas (una sola vez; si el usuario lo cambia después, se respeta)
    const rod = r.data.find(x => x.id === 'rodean-anterior');
    if (rod && rod.loterias === 'auto') {
      let ya = false; try { ya = (await leerJugadas(`id=eq.${encodeURIComponent('sys|lab-todas|rodean-anterior')}&select=id`)).length > 0; } catch (er) { ya = true; }
      if (!ya) try {
        await axios.patch(`${SUPABASE_URL}/rest/v1/estrategias?id=eq.rodean-anterior`, { loterias: 'todas' }, { headers: SB_HEADERS(), timeout: 15000 });
        await upsertJugadas([{ id: 'sys|lab-todas|rodean-anterior', origen: 'sistema', clave: 'sistema', fecha: fechaRD(), tipo: 'sistema', numeros: [], notificado: true, evaluado: true }]);
        rod.loterias = 'todas';
      } catch (er) {}
    }
    // v9.29: la de 'LoteDom de hoy' no se puede jugar (sale junto con el Quemaito) → se quita
    if (r.data.some(x => x.id === 'quemaito-eq-lotedom')) {
      try { await axios.delete(`${SUPABASE_URL}/rest/v1/estrategias?id=eq.quemaito-eq-lotedom`, { headers: SB_HEADERS(), timeout: 15000 }); r.data = r.data.filter(x => x.id !== 'quemaito-eq-lotedom'); } catch (er) {}
    }
    // v9.15: estrategias nuevas que se agregan solas una vez (si se borran, no vuelven: queda la marca 'sys|lab-sembrada|id')
    for (const e of LAB_NUEVAS) {
      if (r.data.some(x => x.id === e.id)) continue;
      let ya = false; try { ya = (await leerJugadas(`id=eq.${encodeURIComponent('sys|lab-sembrada|' + e.id)}&select=id`)).length > 0; } catch (er) { ya = true; }
      if (ya) continue;
      try {
        await axios.post(`${SUPABASE_URL}/rest/v1/estrategias?on_conflict=id`, [{ ...e, activa: true }], { headers: { ...SB_HEADERS(), Prefer: 'resolution=merge-duplicates,return=minimal' }, timeout: 15000 });
        await upsertJugadas([{ id: 'sys|lab-sembrada|' + e.id, origen: 'sistema', clave: 'sistema', fecha: fechaRD(), tipo: 'sistema', numeros: [], notificado: true, evaluado: true }]);
        r.data.push({ ...e, activa: true });
      } catch (er) {}
    }
    return (labEstrategias = r.data);
  } catch (e) {
    labTablaOk = false;
    console.log('[LAB] falta la tabla estrategias:', e.response?.status || e.message);
    labEstrategias = null; // no se guarda en caché: se vuelve a intentar en la próxima consulta
    return [];
  }
}

// ── el cálculo de cada estrategia ──
const labJal = n => [(n + 25) % 100, (n + 50) % 100, (n + 75) % 100];
const labGem = n => ((Math.floor(n / 10) + 5) % 10) * 10 + (n % 10 + 5) % 10;
const labEsp = n => (n % 10) * 10 + Math.floor(n / 10);
function labSumaCalc(x) { // dígitos como los muestra una calculadora (13 decimales, redondeado)
  const t = (Math.round(x * 1e13) / 1e13).toFixed(13);
  return [...t].filter(c => c >= '0' && c <= '9').reduce((s, c) => s + +c, 0);
}
function labCodigoQ(n, Q) {
  const s = labSumaCalc(n / 1220);
  const r = Math.round(s * Q * 1000) / 1000;
  const ent = Math.floor(r), dec = Math.floor(Math.round((r - ent) * 10));
  const base = String(dec ? ent - dec : ent);
  const out = new Set();
  for (let i = 0; i + 1 < base.length; i += 2) { const p = +base.slice(i, i + 2); out.add(p); out.add((p % 10) * 10 + Math.floor(p / 10)); }
  return [...out];
}
function labVecinos(n) {
  const a = Math.floor(n / 10), b = n % 10, out = new Set();
  for (const da of [1, 2, 3, -1, -2, -3]) for (const db of [1, 2, 3, -1, -2, -3]) {
    const x = (a + da + 10) % 10, y = (b + db + 10) % 10;
    if (x % 2 !== y % 2) out.add(x * 10 + y);
  }
  return [...out];
}
// dias: [{fecha, sorteos}] ordenados por fecha (el último puede ser hoy, a medias)
function labFuente(dias, idxDia, clave, fuente) {
  const hDest = LAB_HORA[clave] ?? LAB_HORA_ANG[clave];
  if (fuente === 'ayer') {
    for (let i = idxDia - 1; i >= 0; i--) { const s = dias[i].sorteos && dias[i].sorteos[clave]; if (s && s.numeros && s.numeros.length >= 3) return s.numeros.map(Number); }
    return null;
  }
  // 'anterior': la última lotería con resultado ANTES de esta (hoy; si no hay, la última de ayer)
  for (let i = idxDia; i >= Math.max(0, idxDia - 3); i--) {
    let mejor = null, hm = -1;
    for (const [k, s] of Object.entries(dias[i].sorteos || {})) {
      if (!LAB_HORA[k] || !s || !s.numeros || s.numeros.length < 3) continue;
      const h = LAB_HORA[k];
      if (i === idxDia && h >= hDest) continue;
      if (h > hm) { hm = h; mejor = s.numeros.map(Number); }
    }
    if (mejor) return mejor;
  }
  return null;
}
function labSerie(dias, idxDia, clave, max = 90) {
  const out = [];
  for (let i = Math.max(0, idxDia - max); i < idxDia; i++) { const s = dias[i].sorteos && dias[i].sorteos[clave]; if (s && s.numeros && s.numeros.length >= 3) out.push(s.numeros.map(Number)); }
  return out;
}
// Pirámide de fechas: cada fila suma los dígitos vecinos (último dígito) hasta que queda uno.
// base = pirámide(ayer)·10 + pirámide(hoy); números: base, equivalente (+5 a cada dígito), base+día y su vuelta, |base−día| y su vuelta
function labPiramide(fecha) {
  if (!fecha) return null;
  const pir = t => { let d = t.split('').map(Number); while (d.length > 1) d = d.slice(1).map((x, i) => (d[i] + x) % 10); return d[0]; };
  const ddmmaaaa = f => { const [y, m, d] = f.split('-'); return d + m + y; };
  const hoy = new Date(fecha + 'T12:00:00Z'); const ayer = new Date(hoy.getTime() - 86400000).toISOString().slice(0, 10);
  const base = pir(ddmmaaaa(ayer)) * 10 + pir(ddmmaaaa(fecha)); const dia = hoy.getUTCDate();
  const eq = n => ((Math.floor(n / 10) + 5) % 10) * 10 + (n % 10 + 5) % 10, vuelta = n => (n % 10) * 10 + Math.floor(n / 10);
  const suma = (base + dia) % 100, resta = Math.abs(base - dia);
  return [...new Set([base, eq(base), suma, vuelta(suma), resta, vuelta(resta)])];
}
// Texto con los números del laboratorio para la próxima lotería que falta hoy (en papel)
const repAnunciados = { fecha: null, set: new Set() }; // v9.28: repetidos ya avisados hoy
async function labProximaTexto() {
  const ests = (await labCargar()).filter(e => e.activa !== false && LAB_TIPOS[e.tipo]);
  if (!ests.length) return '';
  const hoy = fechaRD(), ahora = minutosActualesRD();
  let prox = null, pm = 1e9;
  for (const k of new Set(ests.flatMap(labLoterias))) {
    const s = estado.sorteos[k] || (LAB_HORA_ANG[k] !== undefined && estado.anguilas && estado.anguilas[k]); if (!s || (s.numeros && s.numeros.length >= 3)) continue;
    const m = horaTextoAMinutos(horaDeHoy(k, s.hora)); if (m === null || m <= ahora) continue;
    if (m < pm) { pm = m; prox = k; }
  }
  if (!prox) return '';
  const conAng = (f, so, an) => ({ fecha: f, sorteos: { ...so, ...Object.fromEntries(Object.entries(an || {}).filter(([k]) => LAB_HORA_ANG[k] !== undefined)) } });
  const dias = [...estado.historico].filter(d => d.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).map(d => conAng(d.fecha, d.sorteos, d.anguilas)).concat([conAng(hoy, estado.sorteos, estado.anguilas)]);
  const f2 = n => String(n).padStart(2, '0'); const lin = [];
  for (const e of ests) {
    if (!labLoterias(e).includes(prox)) continue;
    const c = labCandidatos(e, dias, dias.length - 1, prox); if (!c || !c.length) continue;
    lin.push(`• ${e.nombre}: <b>${c.length > 8 ? c.slice(0, 8).map(f2).join('-') + ` … (+${c.length - 8})` : c.map(f2).join('-')}</b>`);
  }
  if (!lin.length) return '';
  const s = estado.sorteos[prox] || estado.anguilas[prox];
  return `\n\n🧪 <b>Laboratorio para ${s.nombre}</b>${s.nombre.includes(horaDeHoy(prox, s.hora)) ? '' : ` (${horaDeHoy(prox, s.hora)})`} · <i>en papel</i>\n${lin.join('\n')}\n<i>Los de "lotería anterior" pueden cambiar si sale otra antes.</i>`;
}
function labCandidatos(est, dias, idxDia, clave) {
  const p = est.parametros || {}; const fuente = p.fuente || 'anterior';
  let c = null;
  if (est.tipo === 'codigoq') { const f = labFuente(dias, idxDia, clave, 'ayer'); c = f ? labCodigoQ(f[0], Number(p.Q) || 35.9) : null; }
  else if (est.tipo === 'fe') c = (p.numeros || []).map(Number);
  else if (est.tipo === 'piramide') c = labPiramide(dias[idxDia] && dias[idxDia].fecha);
  else if (est.tipo === 'explorador') {
    const dO = p.ayer ? dias[idxDia - 1] : dias[idxDia]; const src = dO && dO.sorteos && dO.sorteos[p.desde];
    if (!src || !src.numeros || src.numeros.length < 3 || !EXP_T[p.trans]) return null;
    c = [...new Set(src.numeros.slice(0, 3).map(Number).flatMap(EXP_T[p.trans]))];
  }
  else if (est.tipo === 'equivde') {
    const dOrigen = p.ayer ? dias[idxDia - 1] : dias[idxDia]; // v9.29: 'ayer' = la quiniela de origen del día anterior (se puede jugar)
    const src = dOrigen && dOrigen.sorteos && dOrigen.sorteos[p.desde || 'lotedom'];
    if (!src || !src.numeros || src.numeros.length < 3) return null;
    const eq = d => (d + 5) % 10; c = src.numeros.slice(0, 3).map(Number).map(n => eq(Math.floor(n / 10)) * 10 + eq(n % 10));
  }
  else if (est.tipo === 'deldia') {
    const hDest = LAB_HORA[clave] ?? LAB_HORA_ANG[clave]; const d = dias[idxDia]; if (!d) return null;
    const previas = Object.entries(d.sorteos || {}).filter(([k, s]) => LAB_HORA[k] !== undefined && LAB_HORA[k] < hDest && s && s.numeros && s.numeros.length >= 3).sort((a, b) => LAB_HORA[a[0]] - LAB_HORA[b[0]]);
    if (previas.length < 2) return null;
    const cnt = new Map(); for (const [, s] of previas) for (const n of s.numeros.slice(0, 3).map(Number)) cnt.set(n, (cnt.get(n) || 0) + 1);
    c = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n]) => n); // empate: el que salió primero
  }
  else if (est.tipo === 'efemerides') {
    const f = dias[idxDia] && dias[idxDia].fecha; if (!f) return null;
    const [y, m, d] = f.split('-').map(Number);
    if ((p.variante || 'fecha') === 'fecha') c = [d, m, y % 100, (d + m) % 100, (d % 10) * 10 + Math.floor(d / 10)];
    else { c = []; for (let i = 0; i < idxDia; i++) { if (Number(dias[i].fecha.slice(8)) !== d) continue; const s = dias[i].sorteos && dias[i].sorteos[clave]; if (s && s.numeros && s.numeros.length >= 3) c.push(...s.numeros.slice(0, 3).map(Number)); } if (!c.length) return null; }
  }
  else if (est.tipo === 'frecuencia' || est.tipo === 'atrasados') {
    let serie = labSerie(dias, idxDia, clave); if (serie.length < 10) return null;
    if (Number(p.ventana) > 0) serie = serie.slice(-Number(p.ventana)); // v9.35: solo los últimos N sorteos
    const n = Math.min(10, Math.max(1, Number(p.n) || 3));
    if (est.tipo === 'frecuencia') { const cnt = {}; serie.forEach(s => s.forEach(x => (cnt[x] = (cnt[x] || 0) + 1))); c = [...Array(100).keys()].sort((a, b) => (cnt[b] || 0) - (cnt[a] || 0) || a - b).slice(0, n); }
    else { const ult = {}; serie.forEach((s, i) => s.forEach(x => (ult[x] = i))); c = [...Array(100).keys()].sort((a, b) => (ult[a] ?? -1) - (ult[b] ?? -1) || a - b).slice(0, n); }
  } else {
    const f = labFuente(dias, idxDia, clave, fuente); if (!f) return null;
    if (est.tipo === 'jaladera') c = labJal(f[0]);
    else if (est.tipo === 'gemelos') c = f.map(labGem);
    else if (est.tipo === 'espejo') c = f.map(labEsp).filter((x, i) => x !== f[i]);
    else if (est.tipo === 'repite') c = f;
    else if (est.tipo === 'vecinos') c = labVecinos(f[0]);
    else if (est.tipo === 'rodean') { const t = f[0] % 10, u = Math.floor(f[0] / 10); c = [t * 10 + (u + 9) % 10, t * 10 + (u + 1) % 10, ((t + 9) % 10) * 10 + u, ((t + 1) % 10) * 10 + u]; }
    else if (est.tipo === 'decena') c = [...Array(10).keys()].map(i => Math.floor(f[0] / 10) * 10 + i);
    else if (est.tipo === 'terminal') c = [...Array(10).keys()].map(i => i * 10 + f[0] % 10);
  }
  if (!c) return null;
  c = [...new Set(c.map(Number).filter(x => x >= 0 && x <= 99))];
  return c.length ? c : null;
}
// cada número = un punto de RD$1 → paga 60/8/4 según en qué premio salga
function labCobro(cands, real) {
  const P = AUTO.pagos.punto; let premio = 0, aciertos = 0;
  real.forEach((x, i) => { if (cands.includes(x)) premio += P[i] || 0; });
  const s = new Set(real); cands.forEach(x => { if (s.has(x)) aciertos++; });
  return { premio, aciertos };
}
function labAzar(n) { const s = new Set(); while (s.size < n) s.add(Math.floor(Math.random() * 100)); return [...s]; }

// ══════════ 🎰 KINO EN EL LABORATORIO (v9.11) ══════════
// Tickets de 10 números (RD$25). Premios Leidsa: 0 aciertos RD$80 · 5→60 · 6→300 · 7→1,000 · 8→10,000 · 9→150,000 · 10→25M
const KINO_PAGO = { 0: 80, 5: 60, 6: 300, 7: 1000, 8: 10000, 9: 150000, 10: 25000000 }, KINO_COSTO = 25;
const KINO_LAB = [
  { id: 'k-jaladora', nombre: 'Kino · Tabla jaladora', desc: 'Los 10 que más han salido AL DÍA SIGUIENTE de los 20 de ayer' },
  { id: 'k-vecinos', nombre: 'Kino · Vecinos ±1 de ayer', desc: 'Los que están al lado (−1 / +1) de los de ayer y más se repiten' },
  { id: 'k-espejo', nombre: 'Kino · Espejo de ayer', desc: 'Los de ayer al revés (17 → 71)' },
  { id: 'k-terminacion', nombre: 'Kino · Jaladora por terminación', desc: 'Las 2 terminaciones (último dígito) que más jalan las de ayer' },
  { id: 'k-decena', nombre: 'Kino · Decena caliente de ayer', desc: 'La decena (1er dígito) que más salió ayer, sin repetir los de ayer' },
  { id: 'k-suma', nombre: 'Kino · Suma de dígitos de ayer', desc: 'Números cuya suma de dígitos termina igual que la del 1er bolo de ayer' },
  { id: 'k-equivalente', nombre: 'Kino · Equivalente de ayer', desc: 'Los de ayer con cada dígito cambiado por su equivalente: 0↔5 · 1↔6 · 2↔7 · 3↔8 · 4↔9 (10 → 65)' },
  { id: 'k-digitos', nombre: 'Kino · Jaladora por dígito', desc: 'Cada dígito de ayer por separado (el 10 → el 1 y el 0): qué dígitos jalan al día siguiente; juega los números con los dígitos más jalados' },
];
const kinoNombre = id => (KINO_LAB.find(k => k.id === id) || {}).nombre || id;
function kinoCobro(nums, real) { const s = new Set(real); const aciertos = nums.filter(n => s.has(n)).length; return { aciertos, premio: KINO_PAGO[aciertos] || 0 }; }
function kinoSerie(antesDe) { // [{fecha, nums}] en orden, solo días anteriores a 'antesDe' — TODO el historial (Supabase + memoria)
  const porFecha = {};
  for (const d of histTeoria.filas) porFecha[d.fecha] = d;
  for (const d of estado.historico) if (d.especiales && d.especiales.superkino && (d.especiales.superkino.numeros || []).length >= 20) porFecha[d.fecha] = d;
  return Object.values(porFecha).filter(d => d.fecha < antesDe).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    .map(d => ({ fecha: d.fecha, nums: ((d.especiales && d.especiales.superkino && d.especiales.superkino.numeros) || []).map(Number) }))
    .filter(x => x.nums.length >= 20);
}
function kinoMax(serie) { return serie.some(x => x.nums.some(n => n > 80)) ? 84 : 80; }
function kinoTablaJaladora(serie) {
  const J = {}; for (let i = 1; i < serie.length; i++) for (const x of serie[i - 1].nums) { const c = J[x] = J[x] || {}; for (const y of serie[i].nums) c[y] = (c[y] || 0) + 1; }
  return J;
}
function kinoTicket(id, serie, w) {
  if (serie.length < 15) return null;
  if (w) { const R0 = kinoMax(serie); const sr = serie.map(x => x.nums); return kxTicket(kxFeatures(sr, sr.length, R0), w, R0).sort((a, b) => a - b); } // v9.36 🧬
  const R = kinoMax(serie), ayer = serie[serie.length - 1].nums, fq = {};
  for (const x of serie) for (const n of x.nums) fq[n] = (fq[n] || 0) + 1;
  const todos = []; for (let n = 1; n <= R; n++) todos.push(n);
  const porFq = arr => [...arr].sort((a, b) => (fq[b] || 0) - (fq[a] || 0) || a - b);
  const porScore = sc => todos.filter(n => sc[n] !== undefined).sort((a, b) => sc[b] - sc[a] || (fq[b] || 0) - (fq[a] || 0) || a - b);
  let c = [];
  if (id === 'k-jaladora') { const J = kinoTablaJaladora(serie), sc = {}; for (const x of ayer) for (const [y, v] of Object.entries(J[x] || {})) sc[y] = (sc[y] || 0) + v; c = porScore(sc); }
  else if (id === 'k-vecinos') { const sc = {}; for (const x of ayer) for (const y of [x - 1, x + 1]) if (y >= 1 && y <= R && !ayer.includes(y)) sc[y] = (sc[y] || 0) + 1; c = porScore(sc); }
  else if (id === 'k-espejo') c = [...new Set(ayer.map(x => +String(x).padStart(2, '0').split('').reverse().join('')))].filter(y => y >= 1 && y <= R && !ayer.includes(y));
  else if (id === 'k-terminacion') {
    const JT = {}; for (let i = 1; i < serie.length; i++) for (const x of serie[i - 1].nums) { const t = JT[x % 10] = JT[x % 10] || {}; for (const y of serie[i].nums) t[y % 10] = (t[y % 10] || 0) + 1; }
    const st = {}; for (const x of ayer) for (const [t, v] of Object.entries(JT[x % 10] || {})) st[t] = (st[t] || 0) + v;
    const t2 = Object.keys(st).sort((a, b) => st[b] - st[a]).slice(0, 2).map(Number);
    c = porFq(todos.filter(n => t2.includes(n % 10)));
  } else if (id === 'k-decena') {
    const dd = {}; for (const x of ayer) dd[Math.floor(x / 10)] = (dd[Math.floor(x / 10)] || 0) + 1;
    const d1 = +Object.keys(dd).sort((a, b) => dd[b] - dd[a] || a - b)[0];
    c = porFq(todos.filter(n => Math.floor(n / 10) === d1 && !ayer.includes(n)));
  } else if (id === 'k-suma') { const sd = String(ayer[0]).split('').reduce((a, b) => a + +b, 0) % 10; c = porFq(todos.filter(n => (Math.floor(n / 10) + n % 10) % 10 === sd)); }
  else if (id === 'k-equivalente') { const eq = d => (d + 5) % 10; c = porFq([...new Set(ayer.map(x => eq(Math.floor(x / 10)) * 10 + eq(x % 10)))].filter(y => y >= 1 && y <= R && !ayer.includes(y))); }
  else if (id === 'k-digitos') {
    const dg = n => [Math.floor(n / 10), n % 10]; const JD = {};
    for (let i = 1; i < serie.length; i++) { const db = serie[i].nums.flatMap(dg); for (const d of serie[i - 1].nums.flatMap(dg)) { const c2 = JD[d] = JD[d] || {}; for (const e of db) c2[e] = (c2[e] || 0) + 1; } }
    const sc = {}; for (const d of ayer.flatMap(dg)) for (const [e, v] of Object.entries(JD[d] || {})) sc[e] = (sc[e] || 0) + v;
    const base = {}; for (const n of todos) for (const d of dg(n)) base[d] = (base[d] || 0) + 1;
    const w = d => (sc[d] || 0) / (base[d] || 1);
    c = [...todos].sort((a, b) => (w(Math.floor(b / 10)) + w(b % 10)) - (w(Math.floor(a / 10)) + w(a % 10)) || (fq[b] || 0) - (fq[a] || 0) || a - b);
  }
  c = c.slice(0, 10);
  for (const n of porFq(todos)) { if (c.length >= 10) break; if (!c.includes(n)) c.push(n); } // si faltan, se completa con los más frecuentes
  return c.sort((a, b) => a - b);
}
function kinoDigitos(serie, ultimos = 30) { // tabla de dígitos: terminación (último dígito) y decena (1er dígito)
  const sub = serie.slice(-ultimos), R = kinoMax(serie), cuantos = { t: {}, d: {} };
  for (let n = 1; n <= R; n++) { cuantos.t[n % 10] = (cuantos.t[n % 10] || 0) + 1; cuantos.d[Math.floor(n / 10)] = (cuantos.d[Math.floor(n / 10)] || 0) + 1; }
  const mk = (clave, f) => Object.keys(cuantos[clave]).map(Number).sort((a, b) => a - b).map(dig => {
    let veces = 0; sub.forEach(x => { veces += x.nums.filter(n => f(n) === dig).length; });
    const esperado = sub.length * 20 * cuantos[clave][dig] / R;
    const ayer = sub.length ? sub[sub.length - 1].nums.filter(n => f(n) === dig).length : 0;
    return { digito: dig, veces, esperado: +esperado.toFixed(1), diferencia: +(veces - esperado).toFixed(1), ayer, ayer_esperado: +(20 * cuantos[clave][dig] / R).toFixed(1) };
  });
  return { sorteos: sub.length, terminaciones: mk('t', n => n % 10), decenas: mk('d', n => Math.floor(n / 10)) };
}

// ══════════ 🧬 EXPLORADOR EVOLUTIVO DEL KINO (v9.36) ══════════
// Cada estrategia = pesos sobre 11 señales por número (caliente, atrasado, repite, vecino, espejo, equivalente, jaladora, terminación, decena…).
// Todos los días crea 60 estrategias, las cruza y muta 40 generaciones (2,400+ probadas) BUSCANDO en el 60% viejo de los Kinos,
// y CONFIRMA las 5 mejores en el 40% nuevo que nunca vio (z ≥ 2.33, Bonferroni). Lo que aprende se guarda como semilla y sigue
// evolucionando al día siguiente. Lo que se confirma entra al 🎰 Kino del laboratorio para medirse en vivo; si en vivo no aguanta, se pausa.
// 🧬 Explorador evolutivo del Kino — módulo puro (sin dependencias)
function kxFeatures(series, i, R) { // usa solo series[0..i-1]; devuelve matriz [feat][n] normalizada (z por sorteo)
  const prev = series.slice(0, i); const ay = prev[prev.length - 1] || []; const aySet = new Set(ay);
  const F = {};
  const freq = W => { const c = new Array(R + 1).fill(0); for (const d of prev.slice(-W)) for (const n of d) c[n]++; return c; };
  F.f10 = freq(10); F.f30 = freq(30); F.fall = freq(prev.length);
  const last = new Array(R + 1).fill(-1); prev.forEach((d, j) => d.forEach(n => (last[n] = j)));
  F.gap = last.map(l => prev.length - 1 - l);
  F.ayer = Array.from({ length: R + 1 }, (_, n) => (aySet.has(n) ? 1 : 0));
  F.vecino = Array.from({ length: R + 1 }, (_, n) => (aySet.has(n - 1) ? 1 : 0) + (aySet.has(n + 1) ? 1 : 0));
  const esp = n => (n % 10) * 10 + Math.floor(n / 10), eq = n => ((Math.floor(n / 10) + 5) % 10) * 10 + (n % 10 + 5) % 10;
  F.espejo = new Array(R + 1).fill(0); for (const n of ay) { const m = esp(n); if (m <= R) F.espejo[m]++; }
  F.equiv = new Array(R + 1).fill(0); for (const n of ay) { const m = eq(n); if (m >= 1 && m <= R) F.equiv[m]++; }
  // tabla jaladora: n salió el día siguiente de cada número de ayer
  F.jala = new Array(R + 1).fill(0);
  for (let j = 1; j < prev.length; j++) { const a = new Set(prev[j - 1]); let c = 0; for (const x of ay) if (a.has(x)) c++; if (c) for (const n of prev[j]) F.jala[n] += c; }
  const term = new Array(10).fill(0); for (const n of ay) term[n % 10]++;
  F.term = Array.from({ length: R + 1 }, (_, n) => term[n % 10]);
  const dec = new Array(10).fill(0); for (const n of ay) dec[Math.floor(n / 10)]++;
  F.decena = Array.from({ length: R + 1 }, (_, n) => dec[Math.floor(n / 10)]);
  for (const k of Object.keys(F)) { // z-score sobre 1..R
    const v = F[k].slice(1, R + 1); const m = v.reduce((a, b) => a + b, 0) / R; const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / R) || 1;
    F[k] = F[k].map((x, n) => (n === 0 ? 0 : (x - m) / sd));
  }
  // v9.40: desempate neutral (seudoazar fijo por sorteo) — antes los empates favorecían a los números bajos y eso engañaba las pruebas
  F._tb = Array.from({ length: R + 1 }, (_, n) => ((n * 2654435761 + i * 40503) >>> 0) % 100003);
  return F;
}
const KX_FEATS = ['f10', 'f30', 'fall', 'gap', 'ayer', 'vecino', 'espejo', 'equiv', 'jala', 'term', 'decena'];
const KX_NOMBRE = { f10: 'caliente 10', f30: 'caliente 30', fall: 'frecuencia total', gap: 'atrasado', ayer: 'repite ayer', vecino: 'vecino ±1 de ayer', espejo: 'espejo de ayer', equiv: 'equivalente de ayer', jala: 'tabla jaladora', term: 'terminación de ayer', decena: 'decena de ayer' };
function kxTicket(F, w, R, P = 10) {
  const sc = []; for (let n = 1; n <= R; n++) { let s = 0; for (const k of KX_FEATS) if (w[k]) s += w[k] * F[k][n]; sc.push([n, Math.round(s * 1e6) / 1e6]); }
  const tb = F._tb || []; return sc.sort((a, b) => b[1] - a[1] || (tb[b[0]] || 0) - (tb[a[0]] || 0)).slice(0, P).map(x => x[0]);
}
function kxEval(cache, w, a0, a1) { let h = 0, n = 0, ex = 0, v = 0, a5 = 0; const dist = {};
  for (let i = a0; i < a1; i++) { const c = cache[i]; if (!c) continue; const P = c.P || 10, D = c.D || 20; const t = kxTicket(c.F, w, c.R, P); const real = c.real; let k = 0; for (const x of t) if (real.has(x)) k++;
    h += k; n++; const p = D / c.R; ex += P * p; v += P * p * (1 - p) * (c.R - P) / (c.R - 1); dist[k] = (dist[k] || 0) + 1; if (k >= Math.ceil(P / 2)) a5++; }
  return { prom: n ? +(h / n).toFixed(2) : 0, z: v ? +((h - ex) / Math.sqrt(v)).toFixed(2) : 0, n, dist, azar: n ? +(ex / n).toFixed(2) : 0, cinco_mas: a5 };
}
function kxRandW(rnd) { const w = {}; for (const k of KX_FEATS) { const r = rnd(); w[k] = r < 0.55 ? 0 : Math.round((rnd() * 4 - 2) * 2) / 2; } return w; }
function kxMutate(w, rnd) { const z = { ...w }; const k = KX_FEATS[Math.floor(rnd() * KX_FEATS.length)]; z[k] = rnd() < 0.3 ? 0 : Math.round(((z[k] || 0) + (rnd() * 2 - 1)) * 2) / 2; return z; }
function kxCross(a, b, rnd) { const w = {}; for (const k of KX_FEATS) w[k] = rnd() < 0.5 ? a[k] : b[k]; return w; }
function kxDesc(w) { return KX_FEATS.filter(k => w[k]).map(k => `${w[k] > 0 ? '+' : '−'}${Math.abs(w[k])} ${KX_NOMBRE[k]}`).join(', ') || '(vacía)'; }
async function kxEvolucionar(series, Rs, opts = {}) { // series: [[20 nums]], Rs: rango por sorteo
  let seed = opts.seed || Date.now() % 2147483647; const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const N = series.length, desde = 15, corte = Math.floor(desde + (N - desde) * 0.6);
  const cache = []; for (let i = desde; i < N; i++) cache[i] = { F: kxFeatures(series, i, Rs[i]), R: Rs[i], real: new Set(series[i]), D: opts.D, P: opts.P };
  const POP = opts.pop || 60, GEN = opts.gen || 40; let pop = Array.from({ length: POP }, () => kxRandW(rnd));
  (opts.semillas || []).slice(0, Math.floor(POP / 2)).forEach((w, i) => { pop[i] = { ...w }; }); // lo que aprendió antes sigue evolucionando
  let probadas = 0;
  const fit = w => { probadas++; return kxEval(cache, w, desde, corte).z; };
  let scored = pop.map(w => [w, fit(w)]);
  for (let g = 0; g < GEN; g++) {
    await new Promise(r => setImmediate(r)); // no bloquea el servidor
    scored.sort((a, b) => b[1] - a[1]); const elite = scored.slice(0, Math.floor(POP / 4)).map(x => x[0]);
    const nueva = [...elite]; while (nueva.length < POP) { const r = rnd(); const a = elite[Math.floor(rnd() * elite.length)];
      nueva.push(r < 0.4 ? kxMutate(a, rnd) : r < 0.8 ? kxCross(a, elite[Math.floor(rnd() * elite.length)], rnd) : kxRandW(rnd)); }
    scored = nueva.map(w => [w, fit(w)]);
  }
  scored.sort((a, b) => b[1] - a[1]); const vistos = new Set(); const top = [];
  for (const [w] of scored) { const key = kxDesc(w); if (vistos.has(key) || !KX_FEATS.some(k => w[k])) continue; vistos.add(key); top.push(w); if (top.length >= 5) break; }
  const umbral = 2.33; // 5 candidatas → Bonferroni 5% ≈ z 2.33
  return { sorteos: N, busqueda: corte - desde, confirmacion: N - corte, probadas, umbral,
    mejores: top.map(w => ({ w, receta: kxDesc(w), busqueda: kxEval(cache, w, desde, corte), confirmacion: kxEval(cache, w, corte, N) }))
      .map(x => ({ ...x, ok: x.confirmacion.z >= umbral })) };
}

const KX_MAX_ACTIVAS = 5;
// ══ v9.40: el mismo motor 🧬 sirve para varios juegos ══
const EVO = {
  kino: { clave: 'superkino', etiqueta: 'Kino', D: 20, P: 10, costo: 25, mem: 'kinoevo-memoria', tipo: 'kino-evo', pref: 'kevo', nombre: 'Kino',
    serie: h => kinoSerie(h), Rs: s => s.map(x => (x.fecha >= '2026-09-20' ? 84 : 80)), Rhoy: s => kinoMax(s), vivo: () => kinoVivo(), lab: '🎰 Kino' },
  loto5: { clave: 'loto5', etiqueta: 'Loto 5', D: 5, P: 5, costo: 20, mem: 'l5evo-memoria', tipo: 'loto5-evo', pref: 'l5evo', nombre: 'Loto 5',
    serie: h => loto5Serie(h), Rs: s => s.map(() => 38), Rhoy: () => 38, vivo: () => loto5Vivo(), lab: '🎱 Loto 5' },
};
const evoUltimo = {}, evoRevisado = {};
async function evoMemoria(j) { const l = await labCargar(); const m = l.find(e => e.id === EVO[j].mem); return (m && m.parametros) || { semillas: [], corridas: 0, probadas_total: 0 }; }
async function kinoEvoGuardar(filas) { await axios.post(`${SUPABASE_URL}/rest/v1/estrategias?on_conflict=id`, filas, { headers: { ...SB_HEADERS(), Prefer: 'resolution=merge-duplicates,return=minimal' }, timeout: 15000 }); await labCargar(true); }
async function evoExplorar(j, opts = {}) {
  const G = EVO[j]; await cargarHistTeoria(); const hoy = fechaRD(); const serie = G.serie(hoy);
  if (serie.length < 40) return { error: 'historial corto', sorteos: serie.length };
  const mem = await evoMemoria(j); const activas = (await labCargar()).filter(e => e.tipo === G.tipo);
  const semillas = [...activas.map(e => e.parametros.w), ...(mem.semillas || [])].filter(Boolean);
  const seed = opts.seed || (Date.now() % 2147483646) + 1;
  const r = await kxEvolucionar(serie.map(x => x.nums), G.Rs(serie), { seed, semillas, D: G.D, P: G.P });
  const firmas = new Set(activas.map(e => kxDesc(e.parametros.w || {})));
  r.mejores.forEach(m => { m.ya_estaba = firmas.has(m.receta); });
  const out = { juego: j, fecha: hoy, seed, sorteos: r.sorteos, busqueda: `${serie[15].fecha} → ${serie[15 + r.busqueda - 1].fecha}`, confirmacion: `${serie[serie.length - r.confirmacion].fecha} → ${serie[serie.length - 1].fecha}`,
    probadas: r.probadas, umbral: r.umbral, corridas: (mem.corridas || 0) + 1, probadas_total: (mem.probadas_total || 0) + r.probadas, mejores: r.mejores };
  if (opts.guardar !== false && SUPABASE_ACTIVO) { // aprende: las mejores de hoy son semillas de mañana
    const sem = [...r.mejores.map(m => m.w), ...(mem.semillas || [])].filter((w, i, a) => a.findIndex(x => kxDesc(x) === kxDesc(w)) === i).slice(0, 15);
    try { await kinoEvoGuardar([{ id: G.mem, nombre: `🧬 memoria del explorador ${G.nombre}`, tipo: `${G.tipo}-memoria`, activa: false, loterias: [G.clave],
      parametros: { semillas: sem, corridas: out.corridas, probadas_total: out.probadas_total, ultima: hoy } }]); } catch (e) {}
  }
  evoUltimo[j] = out; return out;
}
async function evoVigilar(j) { // en vivo: si después de 40 sorteos no supera al azar, se pausa (sus pesos siguen como semilla)
  const G = EVO[j]; const vivo = await G.vivo() || []; const pausadas = [];
  for (const e of (await labCargar()).filter(x => x.tipo === G.tipo && x.activa !== false)) {
    const v = vivo.find(x => x.id === e.id); if (!v || v.sorteos < 40) continue;
    if (v.prom_aciertos <= v.azar_esperado) pausadas.push({ ...e, activa: false });
  }
  if (pausadas.length) try { await kinoEvoGuardar(pausadas); } catch (e) { console.error('⚠️ kinoEvoGuardar pausadas:', e.message); }
  return pausadas;
}
async function evoDiario(j) { // todos los días desde las 7:00 AM — no se cansa
  if (!SUPABASE_ACTIVO) return; const G = EVO[j];
  const hoy = fechaRD(); if (minutosActualesRD() < 7 * 60 || evoRevisado[j] === hoy) return;
  evoRevisado[j] = hoy; if (yaEnviado(`${j}-evo`)) return;
  const r = await evoExplorar(j); await marcarEnviado(`${j}-evo`); if (r.error) return;
  const pausadas = await evoVigilar(j);
  const nuevas = r.mejores.filter(m => m.ok && !m.ya_estaba);
  const activas = (await labCargar()).filter(e => e.tipo === G.tipo && e.activa !== false).length;
  const agregar = nuevas.slice(0, Math.max(0, KX_MAX_ACTIVAS - activas)).map((m, i) => ({ id: `${G.pref}-${hoy}-${i + 1}`, nombre: `${G.etiqueta} · 🧬 Evolutiva ${hoy.slice(5)}${nuevas.length > 1 ? ` #${i + 1}` : ''}`,
    tipo: G.tipo, activa: true, loterias: [G.clave], parametros: { w: m.w, receta: m.receta, confirmacion: m.confirmacion, nacio: hoy } }));
  if (agregar.length) try { await kinoEvoGuardar(agregar); } catch (e) { console.error('⚠️ kinoEvoGuardar nuevas:', e.message); }
  if (!TG_ACTIVO) return;
  const top = r.mejores[0]; const T = G.etiqueta.toUpperCase();
  if (agregar.length) await enviarTelegram(`🧬🌟 <b>EXPLORADOR ${T} — ¡UNA ESTRATEGIA PASÓ LAS DOS PRUEBAS!</b> — ${hoy}\n\n` +
    agregar.map(a => `• <b>${a.nombre}</b>\n   ${a.parametros.receta}\n   en sorteos que nunca vio: prom ${a.parametros.confirmacion.prom} aciertos (azar ${a.parametros.confirmacion.azar}, z ${a.parametros.confirmacion.z})`).join('\n') +
    `\n\n<i>Entró al ${G.lab} del laboratorio y se mide en vivo con su control al azar. Si en 40 sorteos no supera al azar, se pausa sola.</i>`);
  else if (diaSemanaRD() === 'Sun' || pausadas.length) await enviarTelegram(`🧬 <b>EXPLORADOR ${T}</b> — resumen ${hoy}\n\n` +
    `Corrida #${r.corridas} · ${r.probadas_total.toLocaleString('en-US')} estrategias probadas en total · ${r.sorteos} sorteos de historial.\n` +
    `Mejor de hoy: <b>${top.receta}</b>\nbuscando ${top.busqueda.prom} aciertos · confirmando <b>${top.confirmacion.prom}</b> (azar ${top.confirmacion.azar}) ${top.ok ? '✅' : '❌'}\n` +
    (pausadas.length ? `\n⏸ Pausadas por no aguantar en vivo: ${pausadas.map(p => p.nombre).join(', ')}\n` : '') + `\n<i>Sigue buscando todos los días; solo avisa cuando algo se confirma.</i>`);
}
const kinoExplorador = o => evoExplorar('kino', o), kinoEvoMemoria = () => evoMemoria('kino');
async function kinoExploradorDiario() { await evoDiario('kino'); await evoDiario('loto5'); }
app.get('/api/kino-explorador', async (req, res) => { try { res.json(req.query.ultimo === '1' && evoUltimo.kino ? evoUltimo.kino : await evoExplorar('kino', { guardar: req.query.guardar === '1' })); } catch (e) { res.status(500).json({ error: e.message }); } });
app.get('/api/loto5-explorador', async (req, res) => { try { res.json(req.query.ultimo === '1' && evoUltimo.loto5 ? evoUltimo.loto5 : await evoExplorar('loto5', { guardar: req.query.guardar === '1' })); } catch (e) { res.status(500).json({ error: e.message }); } });
async function evoListaDe(j) { // las evolutivas confirmadas + la 'mejor del explorador' en prueba
  const G = EVO[j]; let evo = [];
  try { evo = (await labCargar()).filter(e => e.tipo === G.tipo && e.activa !== false)
    .map(e => ({ id: e.id, nombre: e.nombre, desc: `🧬 ${e.parametros.receta} · confirmada con ${e.parametros.confirmacion ? e.parametros.confirmacion.prom : '?'} aciertos (azar ${e.parametros.confirmacion ? e.parametros.confirmacion.azar : '?'})`, w: e.parametros.w })); } catch (e) {}
  try { const mem = await evoMemoria(j); if (mem.semillas && mem.semillas[0]) evo.unshift({ id: `${G.pref}-mejor`, nombre: `${G.etiqueta} · 🧬 Mejor del explorador (en prueba)`,
    desc: `🧬 La receta #1 del bot evolutivo (cambia mientras aprende): ${kxDesc(mem.semillas[0])}. Todavía NO confirmada — se mide aquí en vivo contra el azar.`, w: mem.semillas[0] }); } catch (e) {}
  return evo;
}
async function kinoLista() { return [...KINO_LAB, ...(await evoListaDe('kino'))]; }
// v9.37–9.40: tickets del bot evolutivo — recetas aprendidas + variantes, aplicadas al sorteo de hoy, con su prueba honesta
async function evoTickets(j, q) {
  const G = EVO[j]; await cargarHistTeoria(); let mem = await evoMemoria(j); let corrida = null;
  if (q.nuevo === '1' || !(mem.semillas || []).length) { corrida = await evoExplorar(j, { guardar: true }); if (corrida.error) return corrida; mem = await evoMemoria(j);
    if (!(mem.semillas || []).length) mem = { ...mem, semillas: corrida.mejores.map(m => m.w), corridas: corrida.corridas, probadas_total: corrida.probadas_total }; }
  const hoy = fechaRD(), serie = G.serie(hoy), sr = serie.map(x => x.nums), Rs = G.Rs(serie);
  const N = sr.length, desde = 15, corte = Math.floor(desde + (N - desde) * 0.6), cache = [];
  for (let i = desde; i < N; i++) cache[i] = { F: kxFeatures(sr, i, Rs[i]), R: Rs[i], real: new Set(sr[i]), D: G.D, P: G.P };
  const R = G.Rhoy(serie), Fhoy = kxFeatures(sr, N, R), vistos = new Set(), recetas = new Set(), tickets = [];
  const cuantos = Math.max(1, Math.min(20, Number(q.n) || 5));
  let sd = 12345 + N; const rnd = () => ((sd = (sd * 48271) % 2147483647) / 2147483647);
  const base = (mem.semillas || []).filter(Boolean), cands = [...base];
  for (let i = 0; i < 300 && base.length; i++) { let w = base[i % base.length]; const m = 1 + Math.floor(rnd() * 3); for (let k = 0; k < m; k++) w = kxMutate(w, rnd); cands.push(w); }
  const evals = cands.filter(w => KX_FEATS.some(k => w[k])).map(w => ({ w, b: kxEval(cache, w, desde, corte) })).sort((a, b) => b.b.z - a.b.z);
  // tickets variados — 'max' viene en escala de 10 (3 = muy variados, 5 = variados, 9 = parecidos) y se ajusta al tamaño del ticket
  const tope = G.P - 1; const maxComp = Math.max(0, Math.min(tope, q.max !== undefined ? Math.round(Number(q.max) * G.P / 10) : Math.round(G.P / 2)));
  const prep = evals.map(({ w, b }) => ({ w, b, rec: kxDesc(w), numeros: kxTicket(Fhoy, w, R, G.P).sort((a, b) => a - b) }));
  for (let lim = maxComp; lim <= tope && tickets.length < cuantos; lim++) for (const x of prep) {
    if (tickets.length >= cuantos) break;
    const k = x.numeros.join('-'); if (vistos.has(k) || recetas.has(x.rec)) continue;
    if (tickets.some(t => t.numeros.filter(n => x.numeros.includes(n)).length > lim)) continue;
    vistos.add(k); recetas.add(x.rec); const c = kxEval(cache, x.w, corte, N);
    tickets.push({ receta: x.rec, numeros: x.numeros, comparte_max: lim, busqueda: { prom: x.b.prom, azar: x.b.azar }, confirmacion: { prom: c.prom, azar: c.azar, z: c.z, sorteos: c.n, cinco_mas: c.cinco_mas }, confirmada: c.z >= 2.33 });
  }
  const out = { juego: j, fecha: hoy, corridas: mem.corridas || 0, probadas_total: mem.probadas_total || 0, sorteos: N, evoluciono_ahora: !!corrida, costo: G.costo, tickets };
  if (j === 'loto5') out.mas = loto5Mas(serie); // bolo Más sugerido (frío de 10)
  return out;
}
app.get('/api/kino-evo/tickets', async (req, res) => { try { res.json(await evoTickets('kino', req.query)); } catch (e) { res.status(500).json({ error: e.message }); } });
app.get('/api/loto5-evo/tickets', async (req, res) => { try { res.json(await evoTickets('loto5', req.query)); } catch (e) { res.status(500).json({ error: e.message }); } });

// ══════════ 🎱 LOTO 5 DE LA PRIMERA EN EL LABORATORIO (v9.40) ══════════
// 5 números del 1 al 38 (RD$20) + bolo Más del 1 al 10 (RD$30 con Más). Se mide por aciertos (falta la tabla de premios).
const L5_COSTO = 20;
const LOTO5_LAB = [
  { id: 'l5-frios10', nombre: 'Loto 5 · Fríos de 10 sorteos', desc: 'Los 5 que MENOS han salido en los últimos 10 sorteos', w: { f10: -1 } },
  { id: 'l5-calientes10', nombre: 'Loto 5 · Calientes de 10 sorteos', desc: 'Los 5 que MÁS han salido en los últimos 10 sorteos', w: { f10: 1 } },
  { id: 'l5-terminacion', nombre: 'Loto 5 · Terminación de ayer', desc: 'Números con la terminación (último dígito) que más salió ayer', w: { term: 1 } },
  { id: 'l5-atrasados', nombre: 'Loto 5 · Atrasados', desc: 'Los 5 que más sorteos llevan sin salir', w: { gap: 1 } },
];
function loto5Serie(antesDe) {
  const porFecha = {};
  for (const d of histTeoria.filas) porFecha[d.fecha] = d;
  for (const d of estado.historico) if (d.especiales && d.especiales.loto5 && (d.especiales.loto5.numeros || []).length >= 5) porFecha[d.fecha] = d;
  return Object.values(porFecha).filter(d => d.fecha < antesDe).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    .map(d => { const n = ((d.especiales && d.especiales.loto5 && d.especiales.loto5.numeros) || []).map(Number); return { fecha: d.fecha, nums: n.slice(0, 5), mas: n[5] || null }; })
    .filter(x => x.nums.length >= 5 && new Set(x.nums).size === 5);
}
function loto5Mas(serie) { const c = {}; for (let m = 1; m <= 10; m++) c[m] = 0; serie.slice(-10).forEach(x => { if (x.mas) c[x.mas]++; });
  const min = Math.min(...Object.values(c)); const fr = Object.keys(c).map(Number).filter(m => c[m] === min); return fr[(serie.length * 7) % fr.length]; }
async function loto5Lista() { return [...LOTO5_LAB, ...(await evoListaDe('loto5'))]; }
function loto5Ticket(w, serie) { if (serie.length < 15) return null; const sr = serie.map(x => x.nums); return kxTicket(kxFeatures(sr, sr.length, 38), w, 38, 5).sort((a, b) => a - b); }
async function loto5Generar() {
  if (!SUPABASE_ACTIVO) return;
  const s = estado.especiales && estado.especiales.loto5; if (!s || (s.numeros && s.numeros.length >= 5)) return;
  const hora = horaDeHoy('loto5', s.hora); if (!enVentana(hora)) return;
  const hoy = fechaRD(); await cargarHistTeoria(); const serie = loto5Serie(hoy); if (serie.length < 15) return;
  let hechos; try { hechos = new Set((await leerJugadas(`fecha=eq.${hoy}&clave=eq.loto5&origen=eq.lab&select=grupo`)).map(f => f.grupo)); } catch (e) { return; }
  const mas = loto5Mas(serie); const nuevas = [];
  for (const k of await loto5Lista()) {
    const g = `lab5|${k.id}`; if (hechos.has(g)) continue;
    const c = loto5Ticket(k.w, serie); if (!c) continue;
    const base = { clave: 'loto5', fecha: hoy, tipo: 'lab', hora_sorteo: hora, generado_rd: horaRD(), grupo: g, metodo: k.id, notificado: true, evaluado: false };
    const az = new Set(); while (az.size < 5) az.add(1 + Math.floor(Math.random() * 38));
    nuevas.push({ ...base, id: `lab-${hoy}-${k.id}`, origen: 'lab', numeros: [...c, mas] });
    nuevas.push({ ...base, id: `labctl-${hoy}-${k.id}`, origen: 'labctl', numeros: [...[...az].sort((a, b) => a - b), 1 + Math.floor(Math.random() * 10)], grupo: g + '|ctl' });
  }
  if (nuevas.length) await upsertJugadas(nuevas);
}
function loto5Cobro(nums, real) { const r5 = new Set(real.slice(0, 5).map(Number)); return { aciertos: nums.slice(0, 5).filter(n => r5.has(Number(n))).length, premio: 0 }; }
async function loto5ResumenTexto(hoy) {
  let filas; try { filas = await leerJugadas(`fecha=eq.${hoy}&clave=eq.loto5&origen=in.(lab,labctl)&evaluado=eq.true&select=metodo,origen,aciertos`); } catch (e) { return ''; }
  if (!filas.length) return '';
  const l = (await loto5Lista()).map(k => { const m = filas.find(f => f.metodo === k.id && f.origen === 'lab'), c = filas.find(f => f.metodo === k.id && f.origen === 'labctl');
    if (!m) return null; return `${m.aciertos >= 3 ? '🟢' : '⚪'} ${k.nombre.replace('Loto 5 · ', '')}: ${m.aciertos} de 5 · azar ${c ? c.aciertos : '?'}`; }).filter(Boolean);
  return `\n\n🎱 <b>LOTO 5 DEL LABORATORIO</b> (azar ≈ 0.66 por ticket)\n${l.join('\n')}`;
}
async function loto5Vivo() {
  let filas; try { filas = await leerJugadasTodas(`clave=eq.loto5&origen=in.(lab,labctl)&evaluado=eq.true&select=id,metodo,origen,numeros,aciertos,resultado,fecha`); } catch (e) { return null; }
  const v = {}; for (const f of filas) { const a = v[f.metodo] = v[f.metodo] || { sorteos: 0, aciertos: 0, mas: 0, ctl_aciertos: 0, ctl_sorteos: 0, tres: 0 };
    if (f.origen === 'labctl') { a.ctl_sorteos++; a.ctl_aciertos += +f.aciertos || 0; } else { a.sorteos++; a.aciertos += +f.aciertos || 0; if ((+f.aciertos || 0) >= 3) a.tres++;
      if (f.resultado && f.numeros && Number(f.resultado[5]) === Number(f.numeros[5])) a.mas++; } }
  return (await loto5Lista()).map(k => { const a = v[k.id] || { sorteos: 0, aciertos: 0, mas: 0, ctl_aciertos: 0, ctl_sorteos: 0, tres: 0 };
    return { id: k.id, nombre: k.nombre, desc: k.desc, sorteos: a.sorteos, prom_aciertos: a.sorteos ? +(a.aciertos / a.sorteos).toFixed(2) : null, azar_esperado: 0.66,
      tres_o_mas: a.tres, mas_pego: a.mas, ctl_prom: a.ctl_sorteos ? +(a.ctl_aciertos / a.ctl_sorteos).toFixed(2) : null }; });
}
app.get('/api/lab/loto5', async (req, res) => {
  try {
    await cargarHistTeoria(); const hoy = fechaRD(); const serie = loto5Serie(hoy);
    let reg = {}; try { (await leerJugadas(`fecha=eq.${hoy}&clave=eq.loto5&origen=eq.lab&select=metodo,numeros,generado_rd,evaluado,aciertos`)).forEach(f => { reg[f.metodo] = f; }); } catch (e) {}
    const s = estado.especiales && estado.especiales.loto5; const mas = loto5Mas(serie);
    const hoyT = (await loto5Lista()).map(k => { const r = reg[k.id]; const t = r ? null : loto5Ticket(k.w, serie); const nums = r ? r.numeros.map(Number) : (t ? [...t, mas] : null);
      return { id: k.id, nombre: k.nombre, desc: k.desc, numeros: nums ? nums.slice(0, 5) : null, mas: nums ? nums[5] : null, registrado: !!r, registrado_a: r ? r.generado_rd : null, evaluado: r ? r.evaluado : false, aciertos: r ? r.aciertos : null }; });
    res.json({ fecha: hoy, hora: s ? horaDeHoy('loto5', s.hora) : null, resultado_hoy: s && s.numeros && s.numeros.length >= 5 ? s.numeros.map(Number) : null,
      sorteos_historial: serie.length, ayer: serie.length ? serie[serie.length - 1] : null, hoy: hoyT, vivo: await loto5Vivo(), costo: L5_COSTO });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
async function kinoGenerar() {
  if (!SUPABASE_ACTIVO) return;
  const s = estado.especiales && estado.especiales.superkino; if (!s || (s.numeros && s.numeros.length >= 20)) return;
  const hora = horaDeHoy('superkino', s.hora); if (!enVentana(hora)) return;
  const hoy = fechaRD(); await cargarHistTeoria(); const serie = kinoSerie(hoy); if (serie.length < 15) return;
  const R = kinoMax(serie); const nuevas = [];
  if (labHechosFecha !== hoy) {
    labHechos.clear(); labHechosFecha = hoy;
    try { (await leerJugadas(`fecha=eq.${hoy}&origen=eq.lab&select=grupo`)).forEach(f => labHechos.add(f.grupo)); } catch (e) { labHechosFecha = null; return; }
  }
  for (const k of await kinoLista()) {
    const g = `labk|${k.id}`; if (labHechos.has(g)) continue;
    const c = kinoTicket(k.id, serie, k.w); if (!c) continue;
    const base = { clave: 'superkino', fecha: hoy, tipo: 'lab', hora_sorteo: hora, generado_rd: horaRD(), grupo: g, metodo: k.id, notificado: true, evaluado: false };
    const az = new Set(); while (az.size < 10) az.add(1 + Math.floor(Math.random() * R));
    nuevas.push({ ...base, id: `lab-${hoy}-${k.id}`, origen: 'lab', numeros: c });
    nuevas.push({ ...base, id: `labctl-${hoy}-${k.id}`, origen: 'labctl', numeros: [...az].sort((a, b) => a - b), grupo: g + '|ctl' });
    labHechos.add(g);
  }
  if (nuevas.length) await upsertJugadas(nuevas);
}
async function kinoVivo() {
  let filas; try { filas = await leerJugadasTodas(`clave=eq.superkino&origen=in.(lab,labctl)&evaluado=eq.true&select=id,metodo,origen,numeros,premio,aciertos,fecha`); } catch (e) { return null; }
  const v = {}; for (const f of filas) { const a = v[f.metodo] = v[f.metodo] || { sorteos: 0, aciertos: 0, cobro: 0, ctl_aciertos: 0, ctl_cobro: 0, ctl_sorteos: 0 };
    if (f.origen === 'labctl') { a.ctl_sorteos++; a.ctl_aciertos += +f.aciertos || 0; a.ctl_cobro += +f.premio || 0; } else { a.sorteos++; a.aciertos += +f.aciertos || 0; a.cobro += +f.premio || 0; } }
  return (await kinoLista()).map(k => { const a = v[k.id] || { sorteos: 0, aciertos: 0, cobro: 0, ctl_aciertos: 0, ctl_cobro: 0, ctl_sorteos: 0 };
    return { id: k.id, nombre: k.nombre, desc: k.desc, sorteos: a.sorteos, prom_aciertos: a.sorteos ? +(a.aciertos / a.sorteos).toFixed(2) : null, azar_esperado: 2.38,
      jugado: a.sorteos * KINO_COSTO, cobro: a.cobro, ctl_prom: a.ctl_sorteos ? +(a.ctl_aciertos / a.ctl_sorteos).toFixed(2) : null, ctl_cobro: a.ctl_cobro }; });
}
async function kinoResumenTexto(hoy) {
  let filas; try { filas = await leerJugadas(`fecha=eq.${hoy}&clave=eq.superkino&origen=in.(lab,labctl)&evaluado=eq.true&select=metodo,origen,premio,aciertos`); } catch (e) { return ''; }
  if (!filas.length) return '';
  const hoyL = (await kinoLista()).map(k => { const m = filas.find(f => f.metodo === k.id && f.origen === 'lab'), c = filas.find(f => f.metodo === k.id && f.origen === 'labctl');
    if (!m) return null; return `${m.premio > 0 ? '🟢' : '⚪'} ${k.nombre.replace('Kino · ', '')}: ${m.aciertos} aciertos${m.premio ? ` · cobra RD$${m.premio}` : ''} · azar ${c ? c.aciertos : '?'}`; }).filter(Boolean);
  const vivo = await kinoVivo() || [];
  const acum = vivo.filter(x => x.sorteos).map(x => `• ${x.nombre.replace('Kino · ', '')}: ${x.sorteos} sorteos · prom ${x.prom_aciertos} (azar 2.38) · RD$${x.cobro} de RD$${x.jugado}`);
  return `\n\n🎰 <b>KINO DEL LABORATORIO</b> (tickets de RD$25)\n${hoyL.join('\n')}${acum.length ? `\n\n📈 <b>Kino acumulado</b>\n${acum.join('\n')}` : ''}`;
}
app.get('/api/lab/kino', async (req, res) => {
  await cargarHistTeoria(); const hoy = fechaRD(); const serie = kinoSerie(hoy);
  let reg = {}; try { (await leerJugadas(`fecha=eq.${hoy}&clave=eq.superkino&origen=eq.lab&select=metodo,numeros,generado_rd,evaluado,aciertos,premio`)).forEach(f => { reg[f.metodo] = f; }); } catch (e) {}
  const s = estado.especiales && estado.especiales.superkino;
  const hoyT = (await kinoLista()).map(k => { const r = reg[k.id]; return { id: k.id, nombre: k.nombre, desc: k.desc, numeros: r ? r.numeros.map(Number) : kinoTicket(k.id, serie, k.w),
    registrado: !!r, registrado_a: r ? r.generado_rd : null, evaluado: r ? r.evaluado : false, aciertos: r ? r.aciertos : null, premio: r ? r.premio : null }; });
  const J = kinoTablaJaladora(serie); const R = kinoMax(serie);
  const jaladora = {}; for (let n = 1; n <= R; n++) jaladora[n] = Object.entries(J[n] || {}).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 5).map(([y, v]) => ({ numero: +y, veces: v }));
  res.json({ fecha: hoy, hora: s ? horaDeHoy('superkino', s.hora) : null, resultado_hoy: s && s.numeros && s.numeros.length >= 20 ? s.numeros.map(Number) : null,
    sorteos_historial: serie.length, rango: `1-${R}`, ayer: serie.length ? serie[serie.length - 1] : null, hoy: hoyT, vivo: await kinoVivo(), digitos: kinoDigitos(serie), jaladora, pagos: KINO_PAGO, costo: KINO_COSTO });
});

// ── jugar en vivo (dentro de la ventana antes de cada sorteo) ──
const labHechos = new Set(); let labHechosFecha = null;
const labNums = new Map(); // grupo → números registrados (para actualizar las de 'lotería anterior')
async function labGenerar() {
  if (!SUPABASE_ACTIVO) return;
  const ests = (await labCargar()).filter(e => e.activa !== false && LAB_TIPOS[e.tipo]);
  if (!ests.length) { try { await kinoGenerar(); } catch (e) { console.error('⚠️ generar lab:', e.message); } try { await loto5Generar(); } catch (e) { console.error('⚠️ generar lab:', e.message); } return; }
  const hoy = fechaRD();
  if (labHechosFecha !== hoy) {
    labHechos.clear(); labNums.clear(); labHechosFecha = hoy;
    try { (await leerJugadas(`fecha=eq.${hoy}&origen=eq.lab&select=grupo,numeros`)).forEach(f => { labHechos.add(f.grupo); labNums.set(f.grupo, JSON.stringify((f.numeros || []).map(Number))); }); } catch (e) { labHechosFecha = null; return; }
  }
  const dias = [...estado.historico].filter(d => d.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).concat([{ fecha: hoy, sorteos: estado.sorteos, especiales: estado.especiales }]);
  const idx = dias.length - 1; const nuevas = [];
  for (const est of ests) for (const clave of labLoterias(est)) {
    const s = labSorteoHoy(clave); const g = `lab|${est.id}|${clave}`;
    if (!s || (s.numeros && s.numeros.length >= labMin(clave))) continue;
    // 'equivde' se registra apenas sale su quiniela de origen (el sorteo especial es después)
    if ((!['equivde', 'explorador'].includes(est.tipo) || (est.parametros || {}).ayer) && !enVentana(horaDeHoy(clave, s.hora))) continue;
    // v9.18: las que usan 'la lotería anterior' se actualizan si sale otra lotería antes del sorteo (hasta 2 min antes),
    // así en vivo se mide igual que en la prueba con el historial
    const usaAnterior = (LAB_TIPOS[est.tipo].params || []).includes('fuente') && ((est.parametros || {}).fuente || 'anterior') === 'anterior';
    if (labHechos.has(g)) {
      if (!usaAnterior) continue;
      const falta = horaTextoAMinutos(horaDeHoy(clave, s.hora)) - minutosActualesRD(); if (falta < 2) continue;
      const c2 = labCandidatos(est, dias, idx, clave); if (!c2 || JSON.stringify(c2) === labNums.get(g)) continue;
      const base2 = { clave, fecha: hoy, tipo: 'lab', hora_sorteo: s.hora, generado_rd: horaRD(), grupo: g, metodo: est.id, notificado: true, evaluado: false };
      nuevas.push({ ...base2, id: `lab-${hoy}-${est.id}-${clave}`, origen: 'lab', numeros: c2 });
      nuevas.push({ ...base2, id: `labctl-${hoy}-${est.id}-${clave}`, origen: 'labctl', numeros: labAzar(c2.length), grupo: g + '|ctl' });
      labNums.set(g, JSON.stringify(c2));
      continue;
    }
    const c = labCandidatos(est, dias, idx, clave); if (!c) continue;
    const base = { clave, fecha: hoy, tipo: 'lab', hora_sorteo: s.hora, generado_rd: horaRD(), grupo: g, metodo: est.id, notificado: true, evaluado: false };
    nuevas.push({ ...base, id: `lab-${hoy}-${est.id}-${clave}`, origen: 'lab', numeros: c });
    nuevas.push({ ...base, id: `labctl-${hoy}-${est.id}-${clave}`, origen: 'labctl', numeros: labAzar(c.length), grupo: g + '|ctl' });
    labHechos.add(g); labNums.set(g, JSON.stringify(c));
  }
  if (nuevas.length) await upsertJugadas(nuevas);
  try { await kinoGenerar(); } catch (e) { console.log('kino lab:', e.message); }
  try { await loto5Generar(); } catch (e) { console.log('loto5 lab:', e.message); }
}
async function labEvaluar() {
  if (!SUPABASE_ACTIVO) return;
  const desde = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  let pend; try { pend = await leerJugadasTodas(`evaluado=eq.false&origen=in.(lab,labctl)&fecha=gte.${desde}&select=*`); } catch (e) { return; }
  const listas = [];
  for (const j of pend) {
    const esKino = j.clave === 'superkino';
    if (j.clave === 'loto5') { const r5 = resultadoDe('especiales', 'loto5', j.fecha); if (!r5 || r5.length < 5) continue;
      const { premio, aciertos } = loto5Cobro((j.numeros || []).map(Number), r5); listas.push({ ...j, resultado: r5, aciertos, premio, gano: aciertos >= 3, evaluado: true, evaluado_en: new Date().toISOString() }); continue; }
    const real = esKino ? resultadoDe('especiales', 'superkino', j.fecha) : resultadoDe(LAB_ESPECIALES[j.clave] ? 'especiales' : 'sorteos', j.clave, j.fecha);
    if (!real || real.length < (esKino ? 20 : labMin(j.clave))) continue;
    const { premio, aciertos } = esKino ? kinoCobro((j.numeros || []).map(Number), real) : labCobro((j.numeros || []).map(Number), real);
    listas.push({ ...j, resultado: real, aciertos, premio, gano: premio > 0, evaluado: true, evaluado_en: new Date().toISOString() });
  }
  if (!listas.length) return;
  if (!(await upsertJugadas(listas))) return;
  // aviso por Telegram cuando una estrategia del laboratorio pega
  // v9.19: solo se avisa cuando GANA de verdad (cobra más de lo que jugó); los aciertos chiquitos van en el resumen de la noche
  const pegaron = listas.filter(j => j.origen === 'lab' && j.premio > (j.clave === 'superkino' ? KINO_COSTO : (j.numeros || []).length));
  if (pegaron.length && TG_ACTIVO) {
    const nombres = Object.fromEntries((await labCargar()).map(e => [e.id, e.nombre])); (await kinoLista()).forEach(k => { nombres[k.id] = k.nombre; });
    const f2 = n => String(n).padStart(2, '0');
    await enviarTelegram(`🧪 <b>¡GANÓ EN EL LABORATORIO!</b> (en papel)\n\n` + pegaron.map(j =>
      `🎯 <b>${nombres[j.metodo] || j.metodo}</b> — ${j.clave === 'superkino' ? 'Super Kino TV' : ((labSorteoHoy(j.clave) || {}).nombre || j.clave)}\n     Jugó: ${j.numeros.map(f2).join('-')}${j.clave === 'superkino' ? ` · ${j.aciertos} aciertos` : ` · salió ${j.resultado.map(f2).join('-')}`}\n     Cobraría <b>RD$${j.premio}</b> por RD$${j.clave === 'superkino' ? KINO_COSTO : j.numeros.length} jugados`).join('\n\n'));
  }
}

// ── backtest sobre todo el historial ──
function labBacktest(est, dias) {
  let jug = 0, costo = 0, cobro = 0, ac = 0, esp = 0, vari = 0, ctlCobro = 0, ganadas = 0;
  const lots = labLoterias(est);
  for (let i = 0; i < dias.length; i++) for (const clave of lots) {
    const s = labSorteoDe(dias[i], clave); if (!s || !s.numeros || s.numeros.length < labMin(clave)) continue;
    const c = labCandidatos(est, dias, i, clave); if (!c) continue;
    const real = s.numeros.slice(0, labMin(clave)).map(Number); const r = labCobro(c, real); const p = new Set(real).size / 100;
    jug++; costo += c.length; cobro += r.premio; ac += r.aciertos; esp += c.length * p; vari += c.length * p * (1 - p); if (r.premio > 0) ganadas++;
    ctlCobro += labCobro(labAzar(c.length), real).premio;
  }
  return { jugadas: jug, costo, cobro, ganadas, retorno: costo ? +(cobro / costo).toFixed(3) : null, aciertos: ac, esperado: +esp.toFixed(1),
           pct_vs_azar: esp ? Math.round(100 * ac / esp) : null, z: vari ? +((ac - esp) / Math.sqrt(vari)).toFixed(2) : null,
           control_retorno: costo ? +(ctlCobro / costo).toFixed(3) : null };
}
function labDiasCompletos() {
  const porFecha = {};
  for (const d of histTeoria.filas) porFecha[d.fecha] = d;
  for (const d of estado.historico) porFecha[d.fecha] = d;
  delete porFecha[estado.fecha];
  return Object.values(porFecha).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}
const labBtCache = {}; // id → {fecha, firma, res}

// ── API ──
app.get('/api/lab/tipos', (req, res) => res.json({ tipos: LAB_TIPOS, fuentes: LAB_FUENTES, loterias_auto: AUTO.loterias,
  loterias: Object.fromEntries(Object.entries(crearSorteos()).map(([k, s]) => [k, s.nombre])) }));
app.get('/api/lab/estrategias', async (req, res) => { const e = await labCargar(true); res.json({ estrategias: e, tabla_ok: labTablaOk }); });
app.post('/api/lab/estrategias', async (req, res) => {
  const b = req.body || {};
  if (!b.nombre || !LAB_TIPOS[b.tipo]) return res.status(400).json({ error: 'Falta nombre o tipo válido' });
  const fila = { id: b.id || `${b.tipo}-${Date.now().toString(36)}`, nombre: String(b.nombre).slice(0, 60), tipo: b.tipo,
    parametros: b.parametros || {}, loterias: b.loterias === 'todas' ? 'todas' : Array.isArray(b.loterias) && b.loterias.length ? b.loterias.filter(k => LAB_HORA[k] || LAB_ESPECIALES[k]) : 'auto', activa: b.activa !== false };
  if (fila.tipo === 'fe') fila.parametros.numeros = (fila.parametros.numeros || []).map(Number).filter(x => x >= 0 && x <= 99).slice(0, 20);
  try {
    await axios.post(`${SUPABASE_URL}/rest/v1/estrategias?on_conflict=id`, fila, { headers: { ...SB_HEADERS(), Prefer: 'resolution=merge-duplicates,return=minimal' }, timeout: 15000 });
    delete labBtCache[fila.id]; await labCargar(true); res.json({ ok: true, estrategia: fila });
  } catch (e) { res.status(500).json({ error: `${e.response?.status || ''} ${JSON.stringify(e.response?.data || e.message).slice(0, 200)}` }); }
});
app.post('/api/lab/borrar', async (req, res) => {
  const id = req.body && req.body.id; if (!id) return res.status(400).json({ error: 'Falta id' });
  try { await axios.delete(`${SUPABASE_URL}/rest/v1/estrategias?id=eq.${encodeURIComponent(id)}`, { headers: SB_HEADERS(), timeout: 15000 }); await labCargar(true); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// Números de HOY de cada estrategia activa, para los sorteos que todavía no han salido
app.get('/api/lab/hoy', async (req, res) => {
  const ests = (await labCargar(true)).filter(e => e.activa !== false && LAB_TIPOS[e.tipo]);
  const hoy = fechaRD();
  const dias = [...estado.historico].filter(d => d.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).concat([{ fecha: hoy, sorteos: estado.sorteos, especiales: estado.especiales }]);
  // lo que YA quedó registrado hoy en Mis Jugadas (esos números ya no cambian)
  const reg = {};
  try { (await leerJugadas(`fecha=eq.${hoy}&origen=eq.lab&select=grupo,numeros,generado_rd`)).forEach(f => { reg[f.grupo] = f; }); } catch (e) {}
  const out = [];
  for (const est of ests) for (const clave of labLoterias(est)) {
    const s = labSorteoHoy(clave); if (!s || (s.numeros && s.numeros.length >= labMin(clave))) continue;
    const r = reg[`lab|${est.id}|${clave}`];
    const c = r ? (r.numeros || []).map(Number) : labCandidatos(est, dias, dias.length - 1, clave); if (!c || !c.length) continue;
    out.push({ estrategia: est.id, nombre: est.nombre, clave, loteria: s.nombre, hora: horaDeHoy(clave, s.hora), minutos: horaTextoAMinutos(horaDeHoy(clave, s.hora)), numeros: c,
      registrado: !!r, registrado_a: r ? r.generado_rd || null : null });
  }
  out.sort((a, b) => (a.minutos ?? 9999) - (b.minutos ?? 9999));
  res.json({ fecha: hoy, jugadas: out, nota: "Los ✅ ya están registrados y no cambian. Los ⏳ todavía pueden cambiar hasta que se registren (~75 min antes)." });
});
app.get('/api/lab/ranking', async (req, res) => {
  const ests = await labCargar(true);
  await cargarHistTeoria();
  const dias = labDiasCompletos();
  const dias90 = Math.min(365, Math.max(1, parseInt(req.query.dias, 10) || 90));
  const desde = new Date(Date.now() - (dias90 - 1) * 86400000 - 4 * 3600000).toISOString().slice(0, 10);
  let filas = [];
  try { filas = await leerJugadasTodas(`fecha=gte.${desde}&origen=in.(lab,labctl)&evaluado=eq.true&select=id,metodo,origen,numeros,resultado,aciertos,premio`); } catch (e) {}
  const vivo = {};
  for (const f of filas) {
    const v = vivo[f.metodo] = vivo[f.metodo] || { jugadas: 0, costo: 0, cobro: 0, ganadas: 0, aciertos: 0, esperado: 0, ctl_costo: 0, ctl_cobro: 0 };
    const n = (f.numeros || []).length;
    if (f.origen === 'labctl') { v.ctl_costo += n; v.ctl_cobro += Number(f.premio) || 0; continue; }
    const p = new Set(f.resultado || []).size / 100;
    v.jugadas++; v.costo += n; v.cobro += Number(f.premio) || 0; v.ganadas += f.premio > 0 ? 1 : 0; v.aciertos += f.aciertos || 0; v.esperado += n * p;
  }
  const out = ests.map(e => {
    const firma = JSON.stringify([e.tipo, e.parametros, labLoterias(e)]);
    let bt = labBtCache[e.id];
    if (!bt || bt.fecha !== fechaRD() || bt.firma !== firma) bt = labBtCache[e.id] = { fecha: fechaRD(), firma, res: labBacktest(e, dias) };
    const v = vivo[e.id] || null;
    return { ...e, tipo_nombre: LAB_TIPOS[e.tipo]?.nombre, loterias_usadas: labLoterias(e), historial: bt.res,
      vivo: v && { ...v, retorno: v.costo ? +(v.cobro / v.costo).toFixed(3) : null, control_retorno: v.ctl_costo ? +(v.ctl_cobro / v.ctl_costo).toFixed(3) : null } };
  });
  res.json({ dias_historial: dias.length, desde_vivo: desde, tabla_ok: labTablaOk, estrategias: out,
    nota: 'retorno = lo que devuelve cada RD$1 (1.0 = quedó igual). Jugando puntos al azar el retorno esperado es ≈0.72.' });
});
// resumen por Telegram (una vez por noche)
let labResumenEnviado = null;
async function labResumenNoche() {
  if (!TG_ACTIVO || !SUPABASE_ACTIVO) return;
  const hoy = fechaRD();
  if (labResumenEnviado === hoy || minutosActualesRD() < 23 * 60 + 20) return;
  labResumenEnviado = hoy;
  if (yaEnviado('lab')) return;
  let filas; try { filas = (await leerJugadas(`fecha=eq.${hoy}&origen=in.(lab,labctl)&evaluado=eq.true&select=metodo,origen,numeros,premio,aciertos,clave`)).filter(f => f.clave !== 'superkino' && f.clave !== 'loto5'); } catch (e) { return; }
  const kinoTxt = (await kinoResumenTexto(hoy)) + (await loto5ResumenTexto(hoy));
  if (!filas.length && !kinoTxt) return;
  await marcarEnviado('lab');
  const ests = Object.fromEntries((await labCargar()).map(e => [e.id, e.nombre]));
  const agg = {};
  for (const f of filas) { const a = agg[f.metodo] = agg[f.metodo] || { c: 0, w: 0, cc: 0, cw: 0, hits: [] };
    const n = (f.numeros || []).length; if (f.origen === 'labctl') { a.cc += n; a.cw += +f.premio || 0; } else { a.c += n; a.w += +f.premio || 0; if (f.premio > 0) a.hits.push((labSorteoHoy(f.clave) || {}).nombre || f.clave); } }
  const lineas = Object.entries(agg).sort((a, b) => (b[1].w - b[1].c) - (a[1].w - a[1].c)).map(([id, a]) =>
    `${a.w > a.c ? '🟢' : a.w > 0 ? '🟡' : '⚪'} <b>${ests[id] || id}</b>: jugó RD$${a.c} · cobró RD$${a.w}${a.hits.length ? ` (${a.hits.join(', ')})` : ''} · azar cobró RD$${a.cw}`);
  const vig = await labVigilar();
  await enviarTelegram(`🧪 <b>LABORATORIO DE ESTRATEGIAS</b> — ${hoy}\n<i>En papel: cada número = un punto de RD$1</i>\n\n${lineas.join('\n')}${vig}${kinoTxt}`);
}

// ── VIGILANTE (v9.9): con suficientes sorteos EN VIVO, pausa sola la estrategia que pierde
// claramente contra el azar y avisa la que va claramente por encima.
// Cada número = punto RD$1 que paga 60/8/4 → el azar devuelve 0.72 por peso, desviación ≈ 6.02 por número.
async function leerJugadasTodas(query, max = 200000) { // Supabase devuelve máx. 1000 filas por consulta → se lee por páginas
  const out = []; for (let off = 0; off < max; off += 1000) {
    const p = await leerJugadas(`${query}${/(^|&)order=/.test(query) ? '' : '&order=id.asc'}&limit=1000&offset=${off}`); out.push(...p); if (p.length < 1000) break; }
  return out;
}
const LAB_MIN_SORTEOS = 60, LAB_Z_PAUSA = -2, LAB_Z_BUENA = 2;
function labVivo(filas, desde) {
  // se juzga por ACIERTOS (cada número tiene 3% de salir en algún premio) y el dinero como 2da condición
  const r = { sorteos: 0, nums: 0, cobro: 0, aciertos: 0 };
  for (const f of filas) { if (desde && f.fecha < desde) continue; r.sorteos++; r.nums += (f.numeros || []).length; r.cobro += Number(f.premio) || 0; r.aciertos += Number(f.aciertos) || 0; }
  r.ret = r.nums ? r.cobro / r.nums : null;
  r.esperados = +(0.03 * r.nums).toFixed(1);
  r.z = r.nums ? +((r.aciertos - 0.03 * r.nums) / Math.sqrt(r.nums * 0.03 * 0.97)).toFixed(2) : 0;
  return r;
}
async function labVigilar() {
  let filas; try { filas = await leerJugadasTodas(`origen=eq.lab&evaluado=eq.true&select=id,metodo,numeros,premio,aciertos,fecha`); } catch (e) { return ''; }
  const por = {}; for (const f of filas) if (!String(f.metodo).startsWith('k-')) (por[f.metodo] = por[f.metodo] || []).push(f);
  const ests = (await labCargar(true)).filter(e => e.activa !== false);
  const lin = []; let cambio = false;
  for (const e of ests) {
    const v = labVivo(por[e.id] || [], e.creado ? String(e.creado).slice(0, 10) : null);
    if (!v.sorteos) continue;
    let marca = '';
    if (v.sorteos >= LAB_MIN_SORTEOS && v.z <= LAB_Z_PAUSA && v.ret < 0.72) {
      try { await axios.patch(`${SUPABASE_URL}/rest/v1/estrategias?id=eq.${encodeURIComponent(e.id)}`, { activa: false }, { headers: SB_HEADERS(), timeout: 15000 }); cambio = true; marca = ' ⏸ <b>PAUSADA</b> (pierde claramente contra el azar)'; } catch (er) {}
    } else if (v.sorteos >= LAB_MIN_SORTEOS && v.z >= LAB_Z_BUENA && v.ret > 0.72) marca = ' 🌟 va por encima del azar (sigue a prueba)';
    else if (v.sorteos < LAB_MIN_SORTEOS) marca = ` · faltan ${LAB_MIN_SORTEOS - v.sorteos} sorteos para juzgarla`;
    lin.push(`• ${e.nombre}: ${v.sorteos} sorteos · aciertos ${v.aciertos} (azar ~${v.esperados}) · ret ${v.ret.toFixed(2)}${marca}`);
  }
  if (cambio) await labCargar(true);
  return lin.length ? `\n\n📈 <b>En vivo desde que empezó</b>\n${lin.join('\n')}` : '';
}
app.get('/api/lab/vivo', async (req, res) => {
  let filas; try { filas = await leerJugadasTodas(`origen=eq.lab&evaluado=eq.true&select=id,metodo,numeros,premio,aciertos,fecha`); } catch (e) { return res.status(500).json({ error: e.message }); }
  const por = {}; for (const f of filas) (por[f.metodo] = por[f.metodo] || []).push(f);
  const ests = await labCargar(true);
  res.json({ regla: `Con ${LAB_MIN_SORTEOS}+ sorteos: aciertos con z ≤ ${LAB_Z_PAUSA} y retorno < 0.72 → se pausa sola; z ≥ ${LAB_Z_BUENA} y retorno > 0.72 → se avisa como prometedora.`,
    estrategias: ests.map(e => ({ id: e.id, nombre: e.nombre, activa: e.activa !== false, ...labVivo(por[e.id] || [], e.creado ? String(e.creado).slice(0, 10) : null) })) });
});


// ── 🔔 AVISOS POR LOTERÍA (suscripciones por Telegram) ─────────────────────
// Cada persona le escribe al bot /avisar <lotería> y recibe SOLO el resultado cuando sale (sin predicciones).
// Guarda únicamente el chat_id y la clave de la lotería (tabla "avisos" en Supabase). /parar borra todo.
const AVISOS_MAX_POR_CHAT = 25;
const normTxt = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function listaAvisable() {
  const out = [];
  for (const [k, v] of Object.entries(estado.sorteos || {})) out.push({ clave: k, nombre: v.nombre });
  for (const [k, v] of Object.entries(estado.cuartetas || {})) out.push({ clave: k, nombre: v.nombre });
  for (const [k, v] of Object.entries(estado.especiales || {})) out.push({ clave: k, nombre: v.nombre });
  return out;
}
// Interpreta "3", "nacional", "anguila 9" o "todas" contra la lista. Devuelve { todas } | { claves, nombres } | { error }
function resolverLoterias(arg, L) {
  const a = normTxt(arg);
  if (!a) return { error: 'vacio' };
  if (a === 'todas' || a === 'todo' || a === 'todos') return { todas: true };
  if (/^\d+$/.test(a)) { const x = L[Number(a) - 1]; return x ? { claves: [x.clave], nombres: [x.nombre] } : { error: 'Ese número no existe. Mira la lista con /loterias' }; }
  const m = L.filter(x => normTxt(x.nombre).includes(a));
  if (!m.length) return { error: `No encontré "${arg}". Mira la lista con /loterias` };
  if (m.length > 6) return { error: 'Eso es muy general. Escribe más del nombre o usa el número de /loterias' };
  return { claves: m.map(x => x.clave), nombres: m.map(x => x.nombre) };
}

// Acepta varias loterías separadas por coma: "5, 9, nacional". Devuelve lo mismo que resolverLoterias.
function resolverVarias(arg, L) {
  const partes = String(arg || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean);
  if (partes.length <= 1) return resolverLoterias(arg, L);
  const claves = [], nombres = [], fallos = [];
  for (const t of partes) {
    const r = resolverLoterias(t, L);
    if (r.todas) return { todas: true };
    if (r.error) { fallos.push(t); continue; }
    r.claves.forEach((c, i) => { if (!claves.includes(c)) { claves.push(c); nombres.push(r.nombres[i]); } });
  }
  if (fallos.length) return { error: `No encontré: ${fallos.join(', ')}. Mira la lista con /loterias` };
  return { claves, nombres };
}
const sbAvisos = (q) => `${SUPABASE_URL}/rest/v1/avisos${q || ''}`;
async function avisosDe(chatId) { const r = await axios.get(sbAvisos(`?chat_id=eq.${chatId}&select=clave`), { headers: SB_HEADERS(), timeout: 15000 }); return r.data.map(x => x.clave); }
async function avisosAgregar(chatId, claves) { await axios.post(sbAvisos('?on_conflict=chat_id,clave'), claves.map(c => ({ chat_id: chatId, clave: c })), { headers: { ...SB_HEADERS(), Prefer: 'resolution=ignore-duplicates,return=minimal' }, timeout: 15000 }); }
async function avisosQuitar(chatId, claves) { let q = `?chat_id=eq.${chatId}`; if (claves) q += `&clave=in.(${claves.join(',')})`; await axios.delete(sbAvisos(q), { headers: SB_HEADERS(), timeout: 15000 }); }

async function comandoAvisos(chatId, comando, arg) {
  if (!SUPABASE_ACTIVO) return 'Los avisos no están disponibles en este momento.';
  const L = listaAvisable();
  const nombreDe = k => (L.find(x => x.clave === k) || {}).nombre || k;
  try {
    if (comando === '/loterias') {
      return '📋 <b>Loterías</b> (usa el número o el nombre):\n\n' + L.map((x, i) => `${i + 1}. ${x.nombre}`).join('\n') + '\n\nEjemplos: <code>/avisar 5</code> · <code>/avisar nacional</code> · <code>/avisar 5,9,12</code> (varias con coma) · <code>/avisar todas</code>';
    }
    if (comando === '/misavisos') {
      const mis = await avisosDe(chatId);
      if (!mis.length) return 'No tienes avisos. Escribe /loterias para ver la lista y /avisar para activar uno.';
      return mis.includes('todas') ? '🔔 Recibes aviso de <b>todas</b> las loterías. /parar para quitarlos.' : '🔔 <b>Tus avisos:</b>\n' + mis.map(k => `• ${nombreDe(k)}`).join('\n') + '\n\n/parar para quitarlos.';
    }
    if (comando === '/avisar') {
      const r = resolverVarias(arg, L);
      if (r.error === 'vacio') return 'Dime cuál: <code>/avisar nacional</code>, <code>/avisar 5</code> o <code>/avisar todas</code>. La lista está en /loterias';
      if (r.error) return r.error;
      const mis = await avisosDe(chatId);
      if (r.todas) { await avisosAgregar(chatId, ['todas']); return '🔔 Listo: te aviso el resultado de <b>todas</b> las loterías apenas salgan. Solo información. /parar para quitarlo.'; }
      if (new Set([...mis, ...r.claves]).size > AVISOS_MAX_POR_CHAT) return `Máximo ${AVISOS_MAX_POR_CHAT} avisos por persona. Usa /avisar todas o quita alguno con /parar.`;
      await avisosAgregar(chatId, r.claves);
      return `🔔 Listo, te aviso cuando salga: <b>${r.nombres.join(', ')}</b>. Solo el resultado, sin predicciones. /parar para quitarlo.`;
    }
    if (comando === '/parar' || comando === '/noavisar') {
      if (!arg || normTxt(arg) === 'todas' || normTxt(arg) === 'todo') { await avisosQuitar(chatId); return '🔕 Listo, ya no recibirás avisos. Cuando quieras, /avisar otra vez.'; }
      const r = resolverVarias(arg, L);
      if (r.error) return r.error;
      await avisosQuitar(chatId, r.claves);
      return `🔕 Quitado: <b>${r.nombres.join(', ')}</b>.`;
    }
  } catch (e) {
    console.error('⚠️ avisos:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    return 'Los avisos todavía no están activos. Intenta más tarde.';
  }
  return null;
}

// Envía a cada suscriptor SOLO los resultados nuevos de las loterías que pidió (un mensaje por persona).
async function avisarSuscriptores(nuevos) {
  if (!SUPABASE_ACTIVO || !TG_TOKEN || !nuevos.length) return;
  const claves = nuevos.map(n => n.clave);
  let filas;
  try { const r = await axios.get(sbAvisos(`?or=(clave.in.(${claves.join(',')}),clave.eq.todas)&select=chat_id,clave`), { headers: SB_HEADERS(), timeout: 15000 }); filas = r.data; } catch (e) { return; }
  const porChat = {};
  for (const f of filas) { const o = (porChat[f.chat_id] = porChat[f.chat_id] || new Set()); o.add(f.clave); }
  const f2 = x => String(x).padStart(2, '0');
  const linea = n => `${n.tipo === 'cuarteta' ? '🎲' : n.tipo === 'especial' ? '🎰' : '✅'} <b>${n.nombre}</b> — <b>${n.numeros.map(f2).join('-')}</b> <i>(${n.hora})</i>`;
  for (const [chatId, set] of Object.entries(porChat)) {
    const mios = nuevos.filter(n => set.has('todas') || set.has(n.clave));
    if (!mios.length) continue;
    const texto = `🔔 <b>Resultado${mios.length > 1 ? 's' : ''}</b>\n\n${mios.map(linea).join('\n')}\n\n🌐 reydis.github.io/reydis-bot\n<i>Solo información, no es una predicción. /parar para dejar de recibir avisos.</i>`;
    try { await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: Number(chatId), text: texto, parse_mode: 'HTML', disable_web_page_preview: true }, { timeout: 8000 }); }
    catch (e) { if (e.response && [400, 403].includes(e.response.status)) { try { await avisosQuitar(Number(chatId)); } catch (x) {} } } // bloqueó el bot o borró el chat → se limpia
    await new Promise(r => setTimeout(r, 60)); // por debajo del límite de Telegram
  }
}


// ── 🎟️ TICKETS DEL SUPER KINO (el bot revisa tu ticket solo) ────────────────
// /ticket 4,17,23,38,55,61,70,2,9,81  → guarda tus 10 números para el próximo sorteo (8:55 PM).
// Al salir el Kino, el bot cuenta los aciertos y te dice cuánto paga. Sin dinero real, solo información.
// ⚠️ Premios del Súper Kino TV por RD$25 jugados. Pendiente confirmar con la tabla oficial de Leidsa: cambiar aquí si hace falta.
const KINO_TICKET = { precio: 25, pick: 10, lo: 1, hi: 84, max: 3 };
const KINO_TICKET_PAGOS = { 0: 80, 5: 60, 6: 300, 7: 1000, 8: 10000, 9: 150000, 10: 25000000 };
const sbTickets = (q) => `${SUPABASE_URL}/rest/v1/tickets${q || ''}`;
const dinero = n => 'RD$' + Number(n).toLocaleString('en-US');
function parseTicketKino(arg) {
  const t = String(arg || '').replace(/^\s*(super\s*)?kino\b/i, '').trim();
  const nums = (t.match(/\d+/g) || []).map(Number);
  if (!nums.length) return { error: 'vacio' };
  if (nums.length !== KINO_TICKET.pick) return { error: `El Kino lleva ${KINO_TICKET.pick} números y mandaste ${nums.length}.` };
  if (nums.some(n => n < KINO_TICKET.lo || n > KINO_TICKET.hi)) return { error: `Los números van del ${KINO_TICKET.lo} al ${KINO_TICKET.hi}.` };
  if (new Set(nums).size !== nums.length) return { error: 'Hay números repetidos en tu ticket.' };
  return { nums: nums.sort((a, b) => a - b) };
}
// Hora del Súper Kino según el día: los domingos Leidsa sortea a las 3:55 PM
const horaKinoDe = fecha => (new Date(fecha + 'T12:00:00Z').getUTCDay() === 0 ? (AUTO.horasDomingo.superkino || '3:55 PM') : '8:55 PM');
// Si ya pasó el sorteo de hoy (8:55 PM; 3:55 PM los domingos), el ticket cuenta para el de mañana.
function fechaSorteoTicket() {
  const [h, m] = horaRD().split(':').map(Number);
  const hoy = fechaRD();
  const corte = (horaTextoAMinutos(horaKinoDe(hoy)) ?? (20 * 60 + 55));
  if (h * 60 + m < corte) return hoy;
  const d = new Date(hoy + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
async function comandoTickets(chatId, comando, arg) {
  if (!SUPABASE_ACTIVO) return 'Los tickets no están disponibles en este momento.';
  const f = x => String(x).padStart(2, '0');
  try {
    if (comando === '/ticket') {
      const r = parseTicketKino(arg);
      if (r.error === 'vacio') return `🎟️ <b>Ticket del Súper Kino</b>\nEscribe tus ${KINO_TICKET.pick} números separados por coma:\n<code>/ticket 4,17,23,38,55,61,70,2,9,81</code>\nDespués del sorteo de las 8:55 PM te digo cuántos acertaste. /mistickets para verlos.`;
      if (r.error) return r.error + ' Ejemplo: <code>/ticket 4,17,23,38,55,61,70,2,9,81</code>';
      const fecha = fechaSorteoTicket();
      const pend = await axios.get(sbTickets(`?chat_id=eq.${chatId}&revisado=eq.false&select=id`), { headers: SB_HEADERS(), timeout: 15000 });
      if (pend.data.length >= KINO_TICKET.max) return `Ya tienes ${KINO_TICKET.max} tickets esperando sorteo. Bórralos con /borrarticket o espera el resultado.`;
      await axios.post(sbTickets(), [{ chat_id: chatId, juego: 'superkino', numeros: r.nums.join(','), fecha }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
      return `🎟️ Guardado para el Súper Kino del <b>${fecha}</b> (${horaKinoDe(fecha)}):\n<b>${r.nums.map(f).join(' - ')}</b>\nTe aviso apenas salga el sorteo. Solo información, sin dinero real. /mistickets · /borrarticket`;
    }
    if (comando === '/mistickets') {
      const r = await axios.get(sbTickets(`?chat_id=eq.${chatId}&select=numeros,fecha,revisado,aciertos&order=creado.desc&limit=8`), { headers: SB_HEADERS(), timeout: 15000 });
      if (!r.data.length) return 'No tienes tickets. Guarda uno con <code>/ticket 4,17,23,38,55,61,70,2,9,81</code>';
      return '🎟️ <b>Tus tickets del Kino</b>\n\n' + r.data.map(t => `${t.fecha}: ${t.numeros.split(',').map(f).join('-')} — ${t.revisado ? `<b>${t.aciertos} aciertos</b>` : 'esperando sorteo'}`).join('\n');
    }
    if (comando === '/borrarticket') {
      await axios.delete(sbTickets(`?chat_id=eq.${chatId}&revisado=eq.false`), { headers: SB_HEADERS(), timeout: 15000 });
      return '🗑️ Listo, borré tus tickets que estaban esperando sorteo.';
    }
  } catch (e) {
    console.error('⚠️ tickets:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    return 'Los tickets todavía no están activos. Intenta más tarde.';
  }
  return null;
}
// Cuando sale el Kino: revisa los tickets pendientes de hoy (o anteriores) y avisa a cada dueño (un mensaje por persona).
async function revisarTicketsKino(nuevos) {
  const kino = nuevos.find(n => n.clave === 'superkino');
  if (!SUPABASE_ACTIVO || !TG_TOKEN || !kino || !kino.numeros || kino.numeros.length < 20) return;
  let tickets;
  try { const r = await axios.get(sbTickets(`?juego=eq.superkino&revisado=eq.false&fecha=lte.${fechaRD()}&select=id,chat_id,numeros,metodo,origen,fecha&order=id.asc`), { headers: SB_HEADERS(), timeout: 15000 }); tickets = r.data; } catch (e) { return; }
  const salieron = new Set(kino.numeros.map(Number));
  const virt = tickets.filter(t => t.origen === 'kino-virtual'); tickets = tickets.filter(t => t.origen !== 'kino-virtual');
  for (const t of virt) { const h = t.numeros.split(',').map(Number).filter(n => salieron.has(n)).length; try { await axios.patch(sbTickets(`?id=eq.${t.id}`), { revisado: true, aciertos: h, pago: KINO_TICKET_PAGOS[h] || 0 }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 }); } catch (x) {} } // 🧪 virtuales: en silencio, solo marcador
  if (!tickets.length) return;
  const f = x => String(x).padStart(2, '0');
  const porChat = {};
  for (const t of tickets) { const k = t.origen === 'kino-personal' ? 'ojo' : t.origen === 'kino-foto' ? 'ojofoto' : String(t.chat_id); (porChat[k] = porChat[k] || []).push(t); } // el Kino personal y tus tickets por foto se revisan en el grupo Ojo
  for (const [chatId, lista] of Object.entries(porChat)) {
    let jugado = 0, devuelto = 0, hayPersonal = false;
    const lineas = [], parches = [];
    lista.forEach((t, i) => {
      const mios = t.numeros.split(',').map(Number);
      const hits = mios.filter(n => salieron.has(n));
      const pago = KINO_TICKET_PAGOS[hits.length] || 0;
      const personal = t.origen === 'kino-personal' || t.origen === 'kino-foto';
      if (personal) { hayPersonal = true; jugado += KINO_TICKET.precio; devuelto += pago; }
      const marcados = mios.map(n => salieron.has(n) ? `<b>${f(n)}</b>✅` : f(n)).join(' ');
      lineas.push(`${chatId === 'ojofoto' ? `<b>Línea ${i + 1}</b>` : personal ? `<b>Ticket ${i + 1}</b>${t.metodo ? ` · ${t.metodo}` : ''}` : '🎟️ <b>Tu ticket</b>'}\n${marcados}\n→ <b>${hits.length} ${hits.length === 1 ? 'acierto' : 'aciertos'}</b>${pago > 0 ? ` · paga <b>${dinero(pago)}</b>${pago > 100000 ? ' <i>(antes de impuestos)</i>' : ''}` : ' · no pagó'}`);
      parches.push({ id: t.id, hits: hits.length, pago });
    });
    let texto;
    if (chatId === 'ojo' && hayPersonal) { // 🧾 recibo del Kino personal (mismo estilo que los demás tickets del Ojo)
      const fch = lista[0].fecha || fechaRD(), ord = [...salieron].sort((x, y) => x - y);
      const R = [rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('SÚPER KINO TV'), rcCentro('RESULTADO DE TUS TICKETS'), rcLinea('='), rcDer('SORTEO', `${rcFecha(fch)} ${horaKinoDe(fch)}`), rcLinea(), 'SALIERON'];
      for (let k = 0; k < ord.length; k += 5) R.push(' ' + ord.slice(k, k + 5).map(f).join('  '));
      R.push(rcLinea());
      lista.forEach((t, i) => {
        const mios = t.numeros.split(',').map(Number).map(n => (salieron.has(n) ? '*' : ' ') + f(n)), h = parches[i].hits, pg = parches[i].pago;
        R.push(`LÍNEA ${i + 1} · ${String(t.metodo || '').toUpperCase()}`.slice(0, RC), mios.slice(0, 5).join(' '), mios.slice(5, 10).join(' '), rcDer(`${h} ACIERTO${h === 1 ? '' : 'S'}`, pg > 0 ? dinero(pg) : 'NO PAGÓ'), '');
      });
      R.pop(); R.push(rcLinea(), rcDer('JUGADO', dinero(jugado)), rcDer('DEVUELTO', dinero(devuelto)), rcDer('RESULTADO', signoRD(devuelto - jugado)), rcLinea('='), rcCentro('* = SALIÓ · SOLO INFORMACIÓN'), rcLinea('='));
      texto = rcEnvolver(R) + '\n<i>Verifica siempre con tu ticket oficial.</i>';
    } else {
      texto = `🎟️ <b>${chatId === 'ojofoto' ? '📷 Resultado de tu ticket jugado (Súper Kino)' : hayPersonal ? 'Rey, así les fue a tus tickets del Súper Kino' : 'Resultado de tu ticket del Súper Kino'}</b>\n\n${lineas.join('\n\n')}`;
    if (hayPersonal) texto += `\n\n💵 Jugado ${dinero(jugado)} · devuelto <b>${dinero(devuelto)}</b>`;
    texto += `\n\n<i>Salieron: ${[...salieron].sort((a, b) => a - b).map(f).join(' ')}</i>\n<i>Información solamente. Verifica siempre con tu ticket oficial.</i>`;
    }
    try {
      await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: (chatId === 'ojo' || chatId === 'ojofoto') ? Number(process.env.OJO_CHAT_ID || TG_CHAT_IDS[0]) : Number(chatId), text: texto, parse_mode: 'HTML', disable_web_page_preview: true }, { timeout: 8000 });
    } catch (e) { if (e.response && [400, 403].includes(e.response.status)) { if (chatId === 'ojo' || chatId === 'ojofoto') continue; try { await axios.delete(sbTickets(`?chat_id=eq.${chatId}`), { headers: SB_HEADERS(), timeout: 15000 }); } catch (x) {} continue; } }
    for (const q of parches) { try { await axios.patch(sbTickets(`?id=eq.${q.id}`), { revisado: true, aciertos: q.hits, pago: q.pago }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 }); } catch (x) {} }
    await new Promise(r => setTimeout(r, 60));
  }
}

// ── 🤖 BOT KINO PERSONAL ─────────────────────────────────────────────────────
// Justo después del sorteo: (1) describe cómo salió (frente a lo que daría el azar), (2) genera 4 tickets para el
// próximo sorteo (3 métodos + 1 azar de control, RD$100), (3) mañana los compara y lleva el marcador por método.
// El marcador sirve para saber con números si algún método le gana al azar. No promete nada.
const KINO_ERA = '2026-09-20';                 // desde aquí el Kino tiene 84 bolas
const KINO_ESPERADO_ACIERTOS = KINO_TICKET.pick * 20 / KINO_TICKET.hi; // 10 elegidos × 20 sorteados / 84 ≈ 2.38
function kinoSerieEra() {
  const filas = [...estado.historico].filter(d => d.fecha >= KINO_ERA && d.especiales && d.especiales.superkino && d.especiales.superkino.numeros && d.especiales.superkino.numeros.length >= 20 && d.especiales.superkino.numeros.every(n => Number(n) >= 1 && Number(n) <= 84))
    .map(d => ({ fecha: d.fecha, nums: d.especiales.superkino.numeros.map(Number) }));
  const hoy = fechaRD(), e = estado.especiales && estado.especiales.superkino;
  if (e && e.numeros && e.numeros.length >= 20 && !filas.some(x => x.fecha === hoy)) filas.push({ fecha: hoy, nums: e.numeros.map(Number) });
  return filas.sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}
function kinoAnalisis(hoyNums, previas, fecha) {
  const f = x => String(x).padStart(2, '0');
  const orden = [...hoyNums].sort((a, b) => a - b);
  const suma = orden.reduce((s, x) => s + x, 0);
  const pares = orden.filter(x => x % 2 === 0).length;
  const bajos = orden.filter(x => x <= 42).length;
  const ult = previas.length ? previas[previas.length - 1] : [];
  const repetidos = orden.filter(x => ult.includes(x));
  let calientes = null, atrasados = null;
  if (previas.length >= 10) {
    const caliSet = new Set(rankingFrecuencia(previas, 1, 84).slice(0, 20));
    const atraSet = new Set(atrasadosDe(previas, 1, 84).slice(0, 20));
    calientes = orden.filter(x => caliSet.has(x)).length; atrasados = orden.filter(x => atraSet.has(x)).length;
  }
  const L = [rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('SÚPER KINO TV'), rcCentro('ANÁLISIS DEL SORTEO'), rcLinea('='), rcDer('SORTEO', `${rcFecha(fecha || fechaRD())} ${horaKinoDe(fecha || fechaRD())}`), rcLinea(), 'SALIERON'];
  for (let k = 0; k < orden.length; k += 5) L.push(' ' + orden.slice(k, k + 5).map(f).join('  '));
  L.push(rcLinea(), rcDer('SUMA', suma), rcDer('PARES / IMPARES', `${pares} / ${20 - pares}`), rcDer('BAJOS / ALTOS', `${bajos} / ${20 - bajos}`));
  if (previas.length) { L.push(rcDer('REPETIDOS DEL ANTERIOR', repetidos.length)); if (repetidos.length) L.push(' ' + repetidos.map(f).join('  ')); }
  if (calientes != null) L.push(rcDer('DE LOS 20 MÁS FRECUENTES', calientes), rcDer('DE LOS 20 MÁS ATRASADOS', atrasados));
  L.push(rcLinea('='), rcCentro('SOLO INFORMACIÓN'), rcLinea('='));
  return rcEnvolver(L);
}
// ── Catálogo de métodos del Kino personal ─────────────────────────────────────
// Cada día se prueban los 3 métodos MENOS probados del catálogo + el "azar" de control, así todos juntan datos
// parejos. Ninguno puede asegurar nada: cada sorteo es independiente. El marcador (/kinohistorial) dice, con la
// matemática del azar al lado, si alguno se separa de la suerte de verdad.
const kinoFrecIn = (S, k) => { const c = {}; S.slice(-k).forEach(n => n.forEach(x => (c[x] = (c[x] || 0) + 1))); return c; };
const KINO_METODOS = {
  'frecuencia': (S, c) => c.rank.slice(0, c.pick),
  'atrasados': (S, c) => atrasadosDe(S, c.lo, c.hi).slice(0, c.pick),
  'repite-ultimo': (S, c) => (c.ult.length >= c.pick ? [...c.ult].sort((a, b) => c.rank.indexOf(a) - c.rank.indexOf(b)).slice(0, c.pick) : c.rank.slice(c.pick, c.pick * 2)),
  'calientes-10': (S, c) => { const f = kinoFrecIn(S, 10); return [...c.todos].sort((a, b) => (f[b] || 0) - (f[a] || 0) || c.rank.indexOf(a) - c.rank.indexOf(b)); },
  'frios-10': (S, c) => { const f = kinoFrecIn(S, 10); return [...c.todos].sort((a, b) => (f[a] || 0) - (f[b] || 0) || c.rank.indexOf(a) - c.rank.indexOf(b)); },
  'vecinos-ultimo': (S, c) => { const v = new Set(); c.ult.forEach(n => { if (n - 1 >= c.lo) v.add(n - 1); if (n + 1 <= c.hi) v.add(n + 1); }); return [...v].filter(n => !c.ult.includes(n)).sort((a, b) => c.rank.indexOf(a) - c.rank.indexOf(b)); },
  'equilibrado': (S, c) => { const mid = Math.floor((c.lo + c.hi) / 2), m = c.pick >> 1; return [...c.rank.filter(n => n <= mid).slice(0, m), ...c.rank.filter(n => n > mid).slice(0, c.pick - m)]; },
  'caliente-y-frio': (S, c) => { const f = kinoFrecIn(S, 10), m = c.pick >> 1; const cal = [...c.todos].sort((a, b) => (f[b] || 0) - (f[a] || 0) || a - b).slice(0, m); const fri = [...c.todos].sort((a, b) => (f[a] || 0) - (f[b] || 0) || a - b).filter(n => !cal.includes(n)).slice(0, c.pick - m); return [...cal, ...fri]; },
  'ciclo-vencido': (S, c) => { const ult = {}, gaps = {}; S.forEach((nums, i) => nums.forEach(n => { if (ult[n] !== undefined) (gaps[n] = gaps[n] || []).push(i - ult[n]); ult[n] = i; })); const ratio = n => { const g = gaps[n]; if (!g || !g.length) return 0; return (S.length - 1 - (ult[n] ?? -1)) / (g.reduce((a, b) => a + b, 0) / g.length); }; return [...c.todos].sort((a, b) => ratio(b) - ratio(a) || a - b); },
  'repetidos-2de3': (S, c) => { const f = kinoFrecIn(S, 3); return [...c.todos].filter(n => (f[n] || 0) >= 2).sort((a, b) => c.rank.indexOf(a) - c.rank.indexOf(b)); },
  'dispersos': (S, c) => { const tam = Math.ceil((c.hi - c.lo + 1) / c.pick), out = []; for (let b = 0; b < c.pick; b++) { const bloque = c.rank.filter(n => n >= c.lo + b * tam && n < c.lo + (b + 1) * tam); if (bloque.length) out.push(bloque[0]); } return out; },
};
async function kinoUsos() { // cuántos tickets lleva cada método (para rotar)
  try {
    const r = await axios.get(sbTickets('?origen=eq.kino-personal&select=metodo&limit=10000'), { headers: SB_HEADERS(), timeout: 15000 });
    const u = {}; r.data.forEach(t => { u[t.metodo] = (u[t.metodo] || 0) + 1; }); return u;
  } catch (e) { return {}; }
}
// Que los 4 tickets no se parezcan entre sí: máx. KINO_MAX_TRASLAPE números repetidos entre dos tickets.
// No cambia lo que se espera acertar (2.4 por línea) pero sube un poco la chance de que alguna línea pague.
const KINO_MAX_TRASLAPE = 3;
function kinoDiversificar(tickets, rank, lo, hi) {
  const pos = n => { const i = rank.indexOf(n); return i < 0 ? 999 : i; };
  const todos = () => new Set(tickets.flatMap(t => t.numeros));
  for (let i = 1; i < tickets.length; i++) for (let j = 0; j < i; j++) {
    let guarda = 0;
    while (guarda++ < 20) {
      const comunes = tickets[i].numeros.filter(n => tickets[j].numeros.includes(n));
      if (comunes.length <= KINO_MAX_TRASLAPE) break;
      const quitar = comunes.sort((a, b) => pos(b) - pos(a))[0], usados = todos();
      let nuevo = rank.find(n => !usados.has(n));
      if (nuevo === undefined) for (let n = lo; n <= hi; n++) if (!usados.has(n)) { nuevo = n; break; }
      if (nuevo === undefined) break;
      tickets[i].numeros = tickets[i].numeros.map(n => n === quitar ? nuevo : n).sort((x, y) => x - y);
    }
  }
  return tickets;
}
function kinoGenerar4(serieNums, usos = {}) {
  const { lo, hi, pick } = KINO_TICKET;
  const ord = a => [...a].sort((x, y) => x - y);
  const rank = rankingFrecuencia(serieNums, lo, hi);
  const todos = []; for (let n = lo; n <= hi; n++) todos.push(n);
  const ctx = { lo, hi, pick, rank, todos, ult: serieNums.length ? serieNums[serieNums.length - 1] : [] };
  const completar = a => { const u = [...new Set(a)].slice(0, pick); for (const n of rank) { if (u.length >= pick) break; if (!u.includes(n)) u.push(n); } return ord(u); };
  const nombres = Object.keys(KINO_METODOS);
  const toca = [...nombres].sort((a, b) => (usos[a] || 0) - (usos[b] || 0) || nombres.indexOf(a) - nombres.indexOf(b)).slice(0, 3);
  const tickets = toca.map(m => ({ metodo: m, numeros: completar(KINO_METODOS[m](serieNums, ctx)) }));
  const vistos = new Set(); let extra = pick;
  for (const t of tickets) {
    while (vistos.has(t.numeros.join(',')) && extra < rank.length) { t.numeros = ord([...t.numeros.slice(0, -1), rank[extra++]].filter((x, i, a) => a.indexOf(x) === i)); if (t.numeros.length < pick) t.numeros = ord(aleatorios(pick, lo, hi)); }
    vistos.add(t.numeros.join(','));
  }
  kinoDiversificar(tickets, rank, lo, hi);
  // ticket 4 = combinado: los números que más métodos repiten; si hay empate, se toma de cada ticket por turnos (no se diversifica: la idea es juntar lo de los otros)
  const votos = {}; tickets.forEach(t => t.numeros.forEach(n => { votos[n] = (votos[n] || 0) + 1; }));
  const orden = []; for (let i = 0; i < pick; i++) tickets.forEach(t => { const n = t.numeros[i]; if (!orden.includes(n)) orden.push(n); });
  const comb = orden.map((n, i) => ({ n, i })).sort((x, y) => (votos[y.n] - votos[x.n]) || (x.i - y.i)).slice(0, pick).map(x => x.n);
  tickets.push({ metodo: 'combinado', numeros: ord(comb.length === pick ? comb : completar(comb)) });
  return tickets;
}
// Veredicto honesto de un método: aciertos totales contra lo que daría el azar (hipergeométrica: 10 de 84, salen 20)
function kinoVeredicto(n, hits) {
  const MIN = 30, media = KINO_TICKET.pick * 20 / 84, varT = KINO_TICKET.pick * (20 / 84) * (64 / 84) * ((84 - KINO_TICKET.pick) / 83);
  if (n < MIN) return `⚪ faltan ${MIN - n} tickets para juzgarlo`;
  const z = (hits - n * media) / Math.sqrt(n * varT);
  return z >= 2 ? `🟢 z=${z.toFixed(1)}: por encima del azar (sigue a prueba)` : z <= -2 ? `🔴 z=${z.toFixed(1)}: por debajo del azar` : `🟡 z=${z.toFixed(1)}: como el azar`;
}
async function kinoPersonalPostSorteo(nuevos) {
  const kino = nuevos.find(n => n.clave === 'superkino');
  if (!SUPABASE_ACTIVO || !TG_ACTIVO || !kino || !kino.numeros || kino.numeros.length < 20) return;
  const dueno = TG_CHAT_IDS[0], f = x => String(x).padStart(2, '0');
  const serie = kinoSerieEra(), hoy = fechaRD();
  const previas = serie.filter(x => x.fecha < hoy).map(x => x.nums);
  await ojoEnviar(kinoAnalisis(kino.numeros.map(Number), previas));
}
// Los 4 tickets del Kino personal llegan a las 8:10 PM del día del sorteo (45 min antes; 3:10 PM los domingos), junto con el extra del día
async function kinoPersonalDia() {
  if (!SUPABASE_ACTIVO || !TG_ACTIVO) return;
  const hoy = fechaRD(), ahora = minutosActualesRD();
  const sorteoMin = horaTextoAMinutos(horaKinoDe(hoy)) ?? (20 * 60 + 55);
  if (ahora < sorteoMin - 45 || ahora > sorteoMin - 5 || yaEnviado('kino-4|' + hoy)) return;
  const s = estado.especiales && estado.especiales.superkino; if (s && s.numeros && s.numeros.length >= 20) return; // ya salió
  try { const ya = await axios.get(sbTickets(`?origen=eq.kino-personal&metodo=neq.dia&fecha=eq.${hoy}&select=id&limit=1`), { headers: SB_HEADERS(), timeout: 15000 }); if (ya.data.length) { await marcarEnviado('kino-4|' + hoy); return; } } catch (e) { return; }
  const previas = kinoSerieEra().filter(x => x.fecha < hoy).map(x => x.nums);
  if (previas.length < 10) { await marcarEnviado('kino-4|' + hoy); await ojoEnviar('🤖 Todavía tengo pocos sorteos de la era de 84 bolas para armar tickets. Cuando haya 10 o más, empiezo.'); return; }
  const tickets = kinoGenerar4(previas, await kinoUsos());
  try {
    await axios.post(sbTickets(), tickets.map(t => ({ chat_id: TG_CHAT_IDS[0], juego: 'superkino', numeros: t.numeros.join(','), fecha: hoy, metodo: t.metodo, origen: 'kino-personal' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) { console.error('⚠️ kino-personal:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return; }
  await marcarEnviado('kino-4|' + hoy);
  await ojoEnviar(`🤖 <b>Rey, estos son tus 4 tickets para el Súper Kino de hoy</b> (${horaKinoDe(hoy)})\n\n` + rcKino(hoy, tickets) + `\n<i>Cuando salga el sorteo te digo cuántos acertó cada uno. /kino · /kinohistorial\nEl "combinado" junta los números que más repiten los otros 3 tickets.</i>`);
}
// /kino ahora: analiza el último sorteo que ya salió y arma los 4 tickets para el próximo (sin esperar al sorteo de las 8:55 PM)
async function kinoPersonalAhora(chatId) {
  const f = x => String(x).padStart(2, '0');
  const serie = kinoSerieEra();
  if (serie.length < 11) return '🤖 Todavía tengo pocos sorteos de la era de 84 bolas para armar tickets (necesito 11 o más).';
  const ult = serie[serie.length - 1], previas = serie.slice(0, -1).map(x => x.nums);
  const proxima = fechaSorteoTicket();
  try {
    const ya = await axios.get(sbTickets(`?origen=eq.kino-personal&metodo=neq.dia&fecha=eq.${proxima}&select=id&limit=1`), { headers: SB_HEADERS(), timeout: 15000 });
    if (ya.data.length) return `🤖 Ya tienes tus 4 tickets para el Súper Kino del ${proxima}. Escribe /kino para verlos.`;
  } catch (e) { return 'No pude revisar los tickets ahora. Intenta de nuevo en un momento.'; }
  const tickets = kinoGenerar4(serie.map(x => x.nums), await kinoUsos());
  try {
    await axios.post(sbTickets(), tickets.map(t => ({ chat_id: chatId, juego: 'superkino', numeros: t.numeros.join(','), fecha: proxima, metodo: t.metodo, origen: 'kino-personal' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) { console.error('⚠️ kino-ahora:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return 'No pude guardar los tickets. Intenta de nuevo.'; }
  const analisisTxt = `🔎 <b>Análisis del último sorteo (${ult.fecha})</b>\n\n` + kinoAnalisis(ult.nums, previas, ult.fecha);
  const ticketsTxt = `🤖 <b>Rey, estos son tus 4 tickets para el Súper Kino del ${proxima}</b> (${horaKinoDe(proxima)})\n\n` + rcKino(proxima, tickets) + `\n<i>Cuando salga el sorteo te digo cuántos acertó cada uno. /kino · /kinohistorial\nEl "combinado" junta los números que más repiten los otros 3 tickets. </i>`;
  const ojoDest = process.env.OJO_CHAT_ID;
  if (ojoDest && String(chatId) !== String(ojoDest)) { await ojoEnviar(analisisTxt); await ojoEnviar(ticketsTxt); return '👁 Listo, te lo mandé al grupo Ojo.'; } // el Kino personal vive en el grupo Ojo
  try { await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: analisisTxt, parse_mode: 'HTML', disable_web_page_preview: true }, { timeout: 8000 }); } catch (e) {}
  return ticketsTxt;
}
async function comandoKinoPersonal(chatId, comando, arg) {
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  const f = x => String(x).padStart(2, '0');
  try {
    if (comando === '/kino' && /^ahora/i.test(String(arg || '').trim())) return await kinoPersonalAhora(chatId);
    if (comando === '/kino') {
      const r = await axios.get(sbTickets(`?origen=eq.kino-personal&revisado=eq.false&select=numeros,metodo,fecha&order=id.asc`), { headers: SB_HEADERS(), timeout: 15000 });
      if (!r.data.length) return '🤖 No hay tickets esperando sorteo. Los nuevos salen justo después del Súper Kino.';
      return `🤖 <b>Tus 4 tickets para el Súper Kino del ${r.data[0].fecha}</b>\n\n` + r.data.map((t, i) => `<b>${i + 1}. ${t.metodo}</b>\n${t.numeros.split(',').map(f).join(' - ')}`).join('\n\n');
    }
    const r = await axios.get(sbTickets(`?origen=eq.kino-personal&revisado=eq.true&select=fecha,metodo,aciertos,pago&order=fecha.desc&limit=2000`), { headers: SB_HEADERS(), timeout: 15000 });
    if (!r.data.length) return '📒 Todavía no hay tickets revisados. Cuando salga el primer sorteo con tus tickets, aparece aquí el marcador.';
    const por = {}; let jug = 0, dev = 0;
    for (const t of r.data) { const m = (por[t.metodo] = por[t.metodo] || { n: 0, hits: 0, pago: 0 }); m.n++; m.hits += t.aciertos || 0; m.pago += t.pago || 0; jug += KINO_TICKET.precio; dev += t.pago || 0; }
    const dias = new Set(r.data.map(t => t.fecha)).size;
    const filas = Object.entries(por).map(([k, m]) => `• <b>${k}</b>: ${m.n} tickets · ${(m.hits / m.n).toFixed(2)} aciertos de promedio · devolvió ${dinero(m.pago)} de ${dinero(m.n * KINO_TICKET.precio)}${k === 'azar' ? '' : '\n   ' + kinoVeredicto(m.n, m.hits)}`);
    const rec = r.data.slice(0, 8).map(t => `${t.fecha} ${t.metodo}: ${t.aciertos}${t.pago ? ` (${dinero(t.pago)})` : ''}`);
    return `📒 <b>Marcador Kino personal</b> (${dias} días)\n\n${filas.join('\n')}\n\n💵 Total: jugado ${dinero(jug)} · devuelto <b>${dinero(dev)}</b> (${(100 * dev / jug).toFixed(0)}%)\n🎲 Azar puro: ${KINO_ESPERADO_ACIERTOS.toFixed(2)} aciertos por ticket y ~56% devuelto.\n\n<b>Últimos:</b>\n${rec.join('\n')}\n\n<i>Con 11 métodos en prueba, alguno llegará a z=2 solo por casualidad: cuenta únicamente si se sostiene durante meses. El ticket azar es la vara de medir.</i>`;
  } catch (e) { console.error('⚠️ kino-personal:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return 'El marcador todavía no está activo. Intenta más tarde.'; }
}

// ── 👁 OJO: vigilancia personal de los 5 números del día ───────────────────
// El bot sigue TODO el día los 5 números del Radar (los mismos de la página) más los que tú agregues con
// /ojo 27 43. Te escribe SOLO a ti (chat del dueño) cuando una señal cumple sus condiciones:
//   👁  un número tuyo salió (1ª vez hoy)      👁👁 se repitió en otra lotería      🔥 3 o más veces
//   🎲  palé completo / palé con los dos números ya salidos      🔗 súper palé en juego o completo
//   ⏰  antes de un sorteo, si hay números calientes (2+ salidas) o un palé con los dos ya salidos
// Siempre dice qué loterías faltan y cada aviso se mide contra el azar (tabla ojo_avisos).
const OJO = { ventanaMin: 30, minManana: 7 * 60 + 30, maxManana: 15 * 60, minCierre: 23 * 60 + 45, dias: 30, minDias: 10, pesos: [60, 8, 4], maxExtras: 10 };
const OJO_PL = 1 - Math.pow(0.99, 3);            // un número tiene ≈2.97% de salir en una quiniela
const OJO_PARES_PL = 3 / 4950;                    // una pareja concreta en un sorteo: ≈0.06%
const OJO_SUPER = [['leidsa', 'nacional'], ['real_t', 'gana_mas']];
const sbOjo = (tabla, q) => `${SUPABASE_URL}/rest/v1/${tabla}${q || ''}`;
const f2o = n => String(n).padStart(2, '0');
const ojoAzar = k => 1 - Math.pow(1 - OJO_PL, k);

let ojoCache = { fecha: null, nums: [] };
function ojoRadarDelDia() {
  const hoy = fechaRD();
  if (ojoCache.fecha === hoy) return ojoCache.nums;
  const dias = [];
  for (const d of [...estado.historico].filter(x => x.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
    const quin = [];
    for (const s of Object.values(d.sorteos || {})) {
      const n = s && Array.isArray(s.numeros) && s.numeros.length >= 3 ? s.numeros.slice(0, 3).map(x => parseInt(x, 10)) : null;
      if (n && n.every(x => Number.isInteger(x) && x >= 0 && x <= 99)) quin.push(n);
    }
    if (quin.length) dias.push(quin);
  }
  if (dias.length < OJO.minDias) return []; // sin historial suficiente: no se cachea
  const pts = Array(100).fill(0);
  for (const quin of dias.slice(-OJO.dias)) for (const nums of quin) nums.forEach((n, i) => { pts[n] += OJO.pesos[i] || 0; });
  const top = pts.map((p, n) => ({ n, p })).sort((a, b) => b.p - a.p || a.n - b.n).slice(0, 5).map(x => x.n);
  ojoCache = { fecha: hoy, nums: top };
  return top;
}
async function ojoExtras() {
  if (!SUPABASE_ACTIVO) return [];
  try { const r = await axios.get(sbOjo('ojo_extra', '?select=numero&order=creado.asc'), { headers: SB_HEADERS(), timeout: 15000 }); return r.data.map(x => +x.numero); } catch (e) { return []; }
}
async function ojoVigilados() {
  await metodoCargar();
  const radarReal = ojoRadarDelDia(); // el Radar de siempre (las demos del Radar y la prueba lo siguen usando)
  const radar = METODO_PRINCIPAL === 'anguila' ? await angPicksPrincipal() : radarReal; // los 5 que vigila el Ojo según el método principal
  const extra = (await ojoExtras()).filter(n => !radar.includes(n));
  return { radar, radarReal, extra, todos: [...radar, ...extra], metodo: METODO_PRINCIPAL };
}
// Anguila de cada hora que Loteka vende en palé y súper palé. El bot ya las guarda aparte (estado.anguilas);
// aquí se suman a las 20 quinielas SOLO para el Ojo y las demos de palé/súper. No cambian el radar ni las estadísticas de las 20.
// Para sumar otra hora basta agregar su clave (ang_08, ang_09, ang_11, ang_12, ang_14, ang_15 son las de la mañana/tarde temprana).
const ANGUILAS_PALE = ['ang_16', 'ang_17', 'ang_19', 'ang_20', 'ang_22'];
function sorteosOjo() {
  const o = { ...estado.sorteos };
  for (const k of ANGUILAS_PALE) { const a = (estado.anguilas || {})[k]; if (a) o[k] = a; }
  return o;
}
function sorteosOjoDia(fecha) { // sorteos de un día (hoy en vivo o del historial) con las Anguilas por hora
  if (fecha === fechaRD()) return sorteosOjo();
  const d = estado.historico.find(x => x.fecha === fecha);
  if (!d || !d.sorteos) return null;
  const o = { ...d.sorteos };
  for (const k of ANGUILAS_PALE) { const a = (d.anguilas || {})[k]; if (a) o[k] = a; }
  return o;
}
function ojoSalidasHoy() { // { numero: [{ clave, nombre, pos }] } con lo que ya salió hoy en las quinielas
  const o = {};
  for (const [k, s] of Object.entries(sorteosOjo())) {
    if (!s.numeros || s.numeros.length < 3 || !ojoDesdeCorte(k, s)) continue;
    s.numeros.slice(0, 3).map(Number).forEach((n, i) => { const a = (o[n] = o[n] || []); if (!a.some(x => x.clave === k)) a.push({ clave: k, nombre: s.nombre, pos: i + 1 }); });
  }
  return o;
}
function ojoPendientes() { // loterías que todavía no tienen resultado (o que acaban de jugarse y aún no se leen)
  const ahora = minutosActualesRD(), out = [];
  for (const [k, s] of Object.entries(sorteosOjo())) {
    if (s.numeros && s.numeros.length >= 3) continue;
    const hora = horaDeHoy(k, s.hora), m = horaTextoAMinutos(hora);
    if (m === null || m < ahora - 15) continue;
    out.push({ clave: k, nombre: s.nombre, hora, m });
  }
  return out.sort((a, b) => a.m - b.m);
}
const ojoListaPend = (pend, max = 8) => pend.slice(0, max).map(p => `${p.nombre} (${p.hora})`).join(', ') + (pend.length > max ? ` … +${pend.length - max} más` : '');
const ojoDonde = (arr, conPos) => arr.map(a => conPos ? `${a.nombre} (${['1ra', '2da', '3ra'][a.pos - 1]})` : a.nombre).join(', ');
function ojoPares(nums, sal) {
  const out = [];
  for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++) {
    const a = nums[i], b = nums[j], la = sal[a] || [], lb = sal[b] || [];
    out.push({ a, b, la, lb, juntos: la.filter(x => lb.some(y => y.clave === x.clave)), ambos: la.length > 0 && lb.length > 0 });
  }
  return out;
}
// Cola de envío por chat: un mensaje a la vez, ~1.2 s entre uno y otro, y reintento si Telegram dice "demasiado rápido" (429) o falla un momento.
// Antes, dos avisos pegados (p. ej. dos tickets que ganan al mismo tiempo) podían perder el segundo.
const TG_COLAS = new Map();
function tgEnviarCola(chatId, texto, etiqueta) {
  const previa = TG_COLAS.get(String(chatId)) || Promise.resolve();
  const tarea = previa.catch(() => {}).then(async () => {
    for (let intento = 1; intento <= 4; intento++) {
      try { await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: texto, parse_mode: 'HTML', disable_web_page_preview: true }, { timeout: 8000 }); break; }
      catch (e) {
        const st = e.response && e.response.status, espera = st === 429 ? ((e.response.data && e.response.data.parameters && e.response.data.parameters.retry_after) || 3) * 1000 + 300 : 1500 * intento;
        if (intento === 4 || (st && st < 500 && st !== 429)) { console.error(`⚠️ ${etiqueta}:`, e.message); break; }
        console.error(`⚠️ ${etiqueta} (intento ${intento}, reintento en ${espera} ms):`, e.message);
        await new Promise(r => setTimeout(r, espera));
      }
    }
    await new Promise(r => setTimeout(r, 1200));
  });
  TG_COLAS.set(String(chatId), tarea);
  return tarea;
}
async function ojoEnviar(texto) {
  const dueno = process.env.OJO_CHAT_ID || TG_CHAT_IDS[0]; // grupo privado "OJO" si está configurado
  if (!TG_ACTIVO || !dueno) return;
  await tgEnviarCola(dueno, texto, 'ojo-enviar');
}
async function ojoLeer(q) { // Supabase devuelve máx. 1000 filas por consulta
  const out = [];
  for (let off = 0; off < 20000; off += 1000) {
    const r = await axios.get(sbOjo('ojo_avisos', `${q}&limit=1000&offset=${off}`), { headers: SB_HEADERS(), timeout: 15000 });
    out.push(...r.data); if (r.data.length < 1000) break;
  }
  return out;
}
async function ojoRecord(nivel) {
  if (!SUPABASE_ACTIVO) return null;
  try {
    const filas = await ojoLeer(`?evaluado=eq.true&nivel=eq.${nivel}&select=salio,esperado`);
    return { n: filas.length, hits: filas.filter(x => x.salio).length, esperado: filas.reduce((s, x) => s + (Number(x.esperado) || 0), 0) };
  } catch (e) { return null; }
}
const ojoRecordTxt = r => r && r.n ? `📊 Récord de este tipo de aviso: <b>${r.hits} de ${r.n}</b> salieron después (el azar daba ≈ ${r.esperado.toFixed(1)})` : '📊 Todavía no hay récord de este tipo de aviso: lo empezamos hoy.';

// Cierra los avisos viejos: ¿el número salió en alguna de las loterías que faltaban cuando se avisó?
async function ojoEvaluar() {
  if (!SUPABASE_ACTIVO) return;
  const hoy = fechaRD();
  const r = await axios.get(sbOjo('ojo_avisos', '?evaluado=eq.false&select=id,fecha,numero,pendientes&limit=500'), { headers: SB_HEADERS(), timeout: 15000 });
  for (const row of r.data) {
    const claves = String(row.pendientes || '').split(',').filter(Boolean);
    const fuente = sorteosOjoDia(row.fecha);
    if (!fuente) continue;
    let conRes = 0, salio = false;
    for (const k of claves) {
      const s = fuente[k]; if (!s || !s.numeros || s.numeros.length < 3) continue;
      conRes++; if (s.numeros.slice(0, 3).map(Number).includes(+row.numero)) salio = true;
    }
    if (row.fecha >= hoy && conRes < claves.length) continue; // todavía faltan sorteos de hoy
    if (!conRes) { await axios.delete(sbOjo('ojo_avisos', `?id=eq.${row.id}`), { headers: SB_HEADERS(), timeout: 15000 }); continue; }
    await axios.patch(sbOjo('ojo_avisos', `?id=eq.${row.id}`), { evaluado: true, salio, esperado: +ojoAzar(conRes).toFixed(5) }, { headers: SB_HEADERS(), timeout: 15000 });
  }
}

// 🔎 Análisis con el historial: ¿qué pasó otras veces cuando un número salió y todavía quedaban sorteos?
// Siempre contra el azar. Con ~20 loterías y 100 números, alguna combinación se verá "alta" por pura casualidad.
const ojoHoras = () => { const h = {}; for (const [k, s] of Object.entries(sorteosOjo())) { const m = horaTextoAMinutos(s.hora); if (m !== null) h[k] = m; } return h; };
const ojoDiasHist = () => { const hoy = fechaRD(); return estado.historico.filter(d => d.fecha < hoy && d.sorteos); };
let ojoPoolCache = { fecha: null, v: null };
function ojoPool() { // cualquier número: tras su primera salida del día, ¿vuelve a salir después ese mismo día?
  const hoy = fechaRD(); if (ojoPoolCache.fecha === hoy) return ojoPoolCache.v;
  const horas = ojoHoras(); let casos = 0, reps = 0, esp = 0;
  for (const d of ojoDiasHist()) {
    const lista = Object.entries(d.sorteos).filter(([k, x]) => x && x.numeros && x.numeros.length >= 3 && horas[k] !== undefined).map(([k, x]) => ({ m: horas[k], nums: x.numeros.slice(0, 3).map(Number) })).sort((a, b) => a.m - b.m);
    const L = lista.length, prim = {}, ult = {};
    lista.forEach((x, i) => x.nums.forEach(n => { if (prim[n] === undefined) prim[n] = i; ult[n] = i; }));
    for (const n of Object.keys(prim)) { const desp = L - 1 - prim[n]; if (desp < 1) continue; casos++; if (ult[n] > prim[n]) reps++; esp += 1 - Math.pow(1 - OJO_PL, desp); }
  }
  const v = casos ? { casos, reps, esp } : null; ojoPoolCache = { fecha: hoy, v }; return v;
}
function ojoBinSup(n, p, k) { // P(X >= k), X ~ Binomial(n, p)
  if (k <= 0) return 1; if (!(p > 0)) return 0; if (p >= 1) return 1;
  let pm = Math.pow(1 - p, n), tot = 0;
  for (let x = 0; x <= n; x++) { if (x >= k) tot += pm; pm *= (n - x) / (x + 1) * p / (1 - p); }
  return Math.min(1, tot);
}
const ojoPtxt = p => p < 0.01 ? '&lt;0.01' : p.toFixed(2);
function ojoAnalisis(n, pend, corto) {
  const horas = ojoHoras(), porLot = {}; let M = 0, R = 0, E = 0, dias = 0;
  for (const d of ojoDiasHist()) {
    const lista = Object.entries(d.sorteos).filter(([k, x]) => x && x.numeros && x.numeros.length >= 3 && horas[k] !== undefined).map(([k, x]) => ({ k, m: horas[k], hit: x.numeros.slice(0, 3).map(Number).includes(n) })).sort((a, b) => a.m - b.m);
    if (lista.length) dias++;
    for (const x of lista) { const o = (porLot[x.k] = porLot[x.k] || { n: 0, hits: 0 }); o.n++; if (x.hit) o.hits++; }
    const i = lista.findIndex(x => x.hit); if (i < 0) continue;
    const desp = lista.length - 1 - i; if (desp < 1) continue;
    M++; if (lista.slice(i + 1).some(x => x.hit)) R++; E += 1 - Math.pow(1 - OJO_PL, desp);
  }
  const f = f2o, lin = [];
  if (!corto && M >= 3) { const pR = ojoBinSup(M, Math.min(0.999, E / M), R); lin.push(`📈 El <b>${f(n)}</b>: las ${M} veces que salió con sorteos por delante (últimos ${dias} días), volvió a salir ese mismo día <b>${R}</b> (el azar daba ≈ ${E.toFixed(1)} · p=${ojoPtxt(pR)}${pR > 0.05 ? ' → como el azar' : ''}).`); }
  const P = ojoPool();
  if (!corto && P) lin.push(`📊 Con cualquier número (${P.casos} casos): volvió a salir ese día en <b>${(100 * P.reps / P.casos).toFixed(0)}%</b> (el azar daba ${(100 * P.esp / P.casos).toFixed(0)}%).`);
  const K = Math.max(1, pend.length);
  const top = pend.map(p => { const o = porLot[p.clave]; if (!o) return null; const pr = ojoBinSup(o.n, OJO_PL, o.hits); return { p, hits: o.hits, n: o.n, exp: o.n * OJO_PL, pr, padj: 1 - Math.pow(1 - pr, K) }; }).filter(x => x && x.hits >= 1 && x.hits > x.exp).sort((a, b) => a.padj - b.padj).slice(0, 3);
  const pasa = top.some(x => x.padj < 0.05);
  if (corto) { const veces = top.filter(x => x.hits >= 3).slice(0, 3); return veces.length ? `🔎 Donde más ha salido el <b>${f(n)}</b> (últimos ${dias} días), entre las de hoy que vienen: ` + veces.map(x => `${x.p.nombre} <b>${x.hits}×</b>`).join(' · ') + ' <i>(historial, no predicción)</i>' : ''; }
  lin.push(top.length ? `🔎 De las que faltan, donde más ha salido el ${f(n)}: ` + top.map(x => `${x.p.nombre} <b>${x.hits} de ${x.n}</b>`).join(' · ') : `🔎 Para el ${f(n)} no hay una lotería de las que faltan donde haya salido tres veces o más.`);
  return lin.join('\n');
}

// 👁 Después de cada resultado nuevo: ¿salió uno de tus números? ¿se armó un palé o un súper palé?
async function ojoPostSorteo(nuevos) {
  if (!TG_ACTIVO || !SUPABASE_ACTIVO) return;
  const draws = nuevos.filter(n => n.tipo === 'sorteo' && n.numeros && n.numeros.length >= 3 && !yaEnviado(`ojo|${n.clave}`));
  if (!draws.length) return;
  const nuevasClaves = new Set(draws.map(d => d.clave));
  await marcarEnviado(draws.map(d => `ojo|${d.clave}`));
  const vig = await ojoVigilados();
  if (!vig.todos.length) return;
  try { await ojoEvaluar(); } catch (e) { console.error('⚠️ ojoEvaluar:', e.message); }
  const sal = ojoSalidasHoy(), pend = ojoPendientes(), hoy = fechaRD();
  const bloques = [], filas = [], tocados = new Set();

  for (const n of vig.todos) {
    const apar = sal[n] || [], enEste = apar.filter(a => nuevasClaves.has(a.clave));
    if (!enEste.length) continue;
    tocados.add(n);
    const nivel = Math.min(apar.length, 3);
    const cab = nivel === 1 ? '👁 <b>OJO</b>' : nivel === 2 ? '👁👁 <b>OJO FUERTE</b>' : '🔥 <b>OJO MÁXIMO</b>';
    const antes = apar.filter(a => !nuevasClaves.has(a.clave));
    let t = `${cab} — el <b>${f2o(n)}</b>${vig.extra.includes(n) ? ' (manual)' : ' (de tus 5)'} salió en ${ojoDonde(enEste, true)}`;
    if (antes.length) t += `\nAntes hoy: ${ojoDonde(antes, true)} · en total <b>${apar.length}×</b>`;
    if (pend.length) {
      const an = ojoAnalisis(n, pend, true); if (an) t += `\n\n${an}`;
      filas.push({ fecha: hoy, numero: n, nivel, pendientes: pend.map(p => p.clave).join(','), esperado: +ojoAzar(pend.length).toFixed(5), origen: vig.extra.includes(n) ? 'manual' : 'radar' });
    }
    bloques.push({ nivel, texto: t });
  }
  // Récord por nivel (una consulta por nivel distinto)
  const recs = {}; for (const b of bloques) if (!(b.nivel in recs)) recs[b.nivel] = await ojoRecord(b.nivel);
  const partes = bloques.map(b => b.texto);

  // 🎲 Palés
  const palLin = [];
  for (const p of ojoPares(vig.todos, sal)) {
    if (!tocados.has(p.a) && !tocados.has(p.b)) continue;
    const juntosNuevos = p.juntos.filter(x => nuevasClaves.has(x.clave));
    if (juntosNuevos.length) {
      palLin.push(`🎲✅ <b>PALÉ ${f2o(p.a)}-${f2o(p.b)}</b> salió junto en ${juntosNuevos.map(x => { const pa = (p.la.find(y => y.clave === x.clave) || {}).pos, pb = (p.lb.find(y => y.clave === x.clave) || {}).pos; return `${x.nombre} (${['1ra', '2da', '3ra'][pa - 1]} y ${['1ra', '2da', '3ra'][pb - 1]})`; }).join(', ')}`);
    }
  }
  if (palLin.length) partes.push(palLin.join('\n'));

  // 🔗 Súper palé: el 1.er premio de dos loterías distintas el mismo día, con dos de tus números (cualquier combinación de quinielas)
  const supLin = [];
  const prim1 = k => { const S = sorteosOjo()[k]; return S && S.numeros && S.numeros.length >= 3 && ojoDesdeCorte(k, S) ? +S.numeros[0] : null; };
  for (const ka of nuevasClaves) {
    const x = prim1(ka); if (x === null || !vig.todos.includes(x)) continue;
    for (const kb of Object.keys(sorteosOjo())) {
      if (kb === ka || (nuevasClaves.has(kb) && kb < ka)) continue; // si las dos son nuevas, se avisa una sola vez
      const y = prim1(kb);
      if (y !== null && y !== x && vig.todos.includes(y)) supLin.push(`🔗✅ <b>SÚPER PALÉ · números ${f2o(x)} y ${f2o(y)}</b>: 1ra de ${sorteosOjo()[ka].nombre} + 1ra de ${sorteosOjo()[kb].nombre}`);
    }
  }
  if (supLin.length) partes.push(supLin.join('\n'));

  if (!partes.length) return;
  if (filas.length) { try { await axios.post(sbOjo('ojo_avisos'), filas, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 }); } catch (e) { console.error('⚠️ ojo-avisos:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); } }
  await ojoEnviar(partes.join('\n\n'));
}

// Mañana, antes de cada sorteo y cierre del día
// ── 🎱 LOTO 5 DEMO (desde 10 dic 2026): 5 tickets al día de RD$20 (los 4 métodos del laboratorio + 1 de azar como control), banca ficticia de RD$1,000 ──
// Sin la bola extra (Loto 5+). Premios oficiales de La Primera por RD$20: 2 aciertos RD$20 · 3 RD$100 · 4 RD$5,000 · 5 RD$3,000,000. El sorteo es a las 7:00 PM.
// Se guarda en tickets (origen 'loto5-demo', una fila por ticket). Si la banca baja de lo que cuesta el día, sigue contando de forma virtual (lo importante es lo jugado y lo cobrado).
const L5_DEMO = { banca: 1000, costo: 20, desde: '2026-12-10', sorteoMin: 19 * 60, armarMin: 18 * 60 + 10, limiteArmar: 18 * 60 + 50, pagos: { 2: 20, 3: 100, 4: 5000, 5: 3000000 } };
// Solo los métodos que el azar NO le ganó en el backtest de 132 sorteos (z >= 0): terminación de ayer, calientes de 30 y los 5 de ayer. Se quitaron fríos 10, atrasados y calientes 10 (z negativo).
const L5_DEMO_METODOS = [{ id: 'l5-terminacion', w: { term: 1 } }, { id: 'l5-calientes30', w: { f30: 1 } }, { id: 'l5-ayer', w: { ayer: 1 } }];
const L5_NOMBRE = { 'l5-calientes30': 'CALIENTES 30', 'l5-ayer': 'LOS 5 DE AYER', 'l5-calientes10': 'CALIENTES 10', 'l5-frios10': 'FRÍOS 10', 'l5-atrasados': 'ATRASADOS', 'l5-terminacion': 'TERMINACIÓN', combinado: 'COMBINADO', azar: 'CONTROL' };
const l5Premio = k => L5_DEMO.pagos[k] || 0;
const l5f = x => String(x).padStart(2, '0');
function l5Azar(fecha) { // ticket de control: 5 números al azar, siempre el mismo para una misma fecha (si el servidor reinicia no cambia)
  let h = 2166136261; for (const c of 'l5-' + fecha) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822519) ^ Math.imul(h ^ (h >>> 13), 3266489917); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  const s = new Set(); while (s.size < 5) s.add(1 + Math.floor(rnd() * 38)); return [...s].sort((a, b) => a - b);
}
function l5ResultadoDia(fecha) { // los 5 números principales del Loto 5 de esa fecha (sin la bola extra), o null si todavía no sale
  const ok = n => (Array.isArray(n) && n.length >= 5 ? n.map(Number).slice(0, 5) : null);
  let r = null;
  if (fecha === fechaRD()) r = ok(estado.especiales && estado.especiales.loto5 && estado.especiales.loto5.numeros);
  if (!r) { const d = (estado.historico || []).find(x => x.fecha === fecha); r = ok(d && d.especiales && d.especiales.loto5 && d.especiales.loto5.numeros); }
  if (!r) { const d = ((histTeoria && histTeoria.filas) || []).find(x => x.fecha === fecha); r = ok(d && d.especiales && d.especiales.loto5 && d.especiales.loto5.numeros); }
  return r;
}
async function loto5DemoSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.loto5-demo&fecha=gte.${L5_DEMO.desde}&select=id,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=20000`), { headers: SB_HEADERS(), timeout: 15000 });
  const filas = r.data, jugado = filas.length * L5_DEMO.costo, cobrado = filas.reduce((s, x) => s + (Number(x.pago) || 0), 0);
  return { filas, jugado, cobrado, saldo: L5_DEMO.banca - jugado + cobrado };
}
async function loto5DemoArmar() { // una vez al día, desde las 6:10 PM (ya con todo lo del día calculado) y antes de las 6:50 PM: 4 métodos + control
  const hoy = fechaRD(), ahora = minutosActualesRD();
  if (hoy < L5_DEMO.desde || ahora < L5_DEMO.armarMin || ahora > L5_DEMO.limiteArmar || yaEnviado('l5-demo-ticket')) return;
  try { const ya = await axios.get(sbTickets(`?origen=eq.loto5-demo&fecha=eq.${hoy}&select=id&limit=1`), { headers: SB_HEADERS(), timeout: 15000 }); if (ya.data.length) { await marcarEnviado('l5-demo-ticket'); return; } } catch (e) { return; }
  if (estado.especiales && estado.especiales.loto5 && (estado.especiales.loto5.numeros || []).length >= 5) { await marcarEnviado('l5-demo-ticket'); return; } // hoy ya salió
  await cargarHistTeoria(); const serie = loto5Serie(hoy);
  if (serie.length < 15) return;
  const tk = L5_DEMO_METODOS.map(k => ({ metodo: k.id, nums: loto5Ticket(k.w, serie) })).filter(t => t.nums && t.nums.length === 5);
  { // ticket 5 = combinado: los números que más métodos repiten; si hay empate, se toma de cada método por turnos
    const votos = {}; tk.forEach(t => t.nums.forEach(n => { votos[n] = (votos[n] || 0) + 1; }));
    const orden = []; for (let i = 0; i < 5; i++) tk.forEach(t => { const n = t.nums[i]; if (!orden.includes(n)) orden.push(n); });
    const comb = orden.map((n, i) => ({ n, i })).sort((a, b) => (votos[b.n] - votos[a.n]) || (a.i - b.i)).slice(0, 5).map(x => x.n).sort((a, b) => a - b);
    if (comb.length === 5) tk.push({ metodo: 'combinado', nums: comb });
  }
  const sd = await loto5DemoSaldo(), antes = sd.saldo, costo = tk.length * L5_DEMO.costo, despues = antes - costo;
  try {
    await axios.post(sbTickets(), tk.map(t => ({ chat_id: 0, juego: 'loto5', numeros: t.nums.join(','), fecha: hoy, metodo: t.metodo, origen: 'loto5-demo' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ loto5-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('l5-demo-error')) { await marcarEnviado('l5-demo-error'); await ojoEnviar('⚠️ No pude guardar los tickets demo del Loto 5. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('l5-demo-ticket');
  const L = [rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('LOTO 5 · LA PRIMERA'), rcCentro('DEMO · SIN BOLA EXTRA'), rcLinea('='), rcDer('SORTEO', `${rcFecha(hoy)} 07:00 PM`), rcLinea()];
  tk.forEach((t, i) => L.push(`LÍNEA ${i + 1} · ${L5_NOMBRE[t.metodo] || t.metodo}`.slice(0, 32), ' ' + t.nums.map(l5f).join('  '), ''));
  L.pop(); L.push(rcLinea(), rcDer(`${tk.length} LÍNEAS x RD$${L5_DEMO.costo}`, dinero(costo)), rcDer('TOTAL', dinero(costo)), rcLinea(), rcDer('BANCA ANTES', dinero(Math.max(0, antes))), rcDer('BANCA DESPUÉS', dinero(Math.max(0, despues))));
  if (despues < 0) L.push(rcCentro('SIN FONDO · SIGUE VIRTUAL'));
  L.push(rcLinea(), 'PAGA POR RD$20:', ' 2 aciertos      RD$20', ' 3 aciertos     RD$100', ' 4 aciertos   RD$5,000', ' 5 aciertos RD$3,000,000', rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('='));
  await ojoEnviar(rcEnvolver(L) + `\n<i>El sorteo es hoy a las 7:00 PM. Cuando salga te digo cuánto acertó cada línea. /demo</i>`);
}
async function loto5DemoLiquidar() { // cuando sale el Loto 5: aciertos y pago de cada línea, y un solo mensaje por día
  const sd = await loto5DemoSaldo(), hoy = fechaRD(), pend = sd.filas.filter(x => !x.revisado);
  if (!pend.length) return;
  const porFecha = {}; for (const f of pend) (porFecha[f.fecha] = porFecha[f.fecha] || []).push(f);
  for (const [fecha, filas] of Object.entries(porFecha)) {
    const res = l5ResultadoDia(fecha);
    if (!res && fecha >= hoy) continue; // todavía no sortea
    const salio = new Set(res || []), lin = []; let cob = 0, jug = 0;
    for (const f of filas) {
      const nums = String(f.numeros).split(',').map(Number), k = res ? nums.filter(n => salio.has(n)).length : 0, pago = l5Premio(k);
      await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: k, pago }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
      cob += pago; jug += L5_DEMO.costo;
      lin.push(`${(L5_NOMBRE[f.metodo] || f.metodo).padEnd(15).slice(0, 15)} ${nums.map(n => (salio.has(n) ? '*' : '') + l5f(n)).join(' ')}`.slice(0, 40) + `\n   ${k} acierto${k === 1 ? '' : 's'}${pago ? ' · ' + dinero(pago) : ''}`);
    }
    const nuevo = await loto5DemoSaldo();
    if (yaEnviado('l5-demo-res|' + fecha)) continue; await marcarEnviado('l5-demo-res|' + fecha);
    const mejor = Math.max(0, ...filas.map(f => (res ? String(f.numeros).split(',').map(Number).filter(n => salio.has(n)).length : 0)));
    await ojoEnviar(`🎱 <b>LOTO 5 DEMO — ${fecha}</b>\n${res ? `Salieron: <b>${res.map(l5f).join(' · ')}</b>` : 'Sin resultado guardado de ese sorteo'}\n\n<pre>${lin.join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>\n(* = número que salió)\n\nJugó ${dinero(jug)} · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>${mejor >= 3 ? '\n🎉 ¡Hubo una línea con 3 o más aciertos!' : ''}\n🏦 Banca: <b>${dinero(Math.max(0, nuevo.saldo))}</b>${nuevo.saldo < 0 ? ` (sin fondo; resultado acumulado ${signoRD(nuevo.saldo - L5_DEMO.banca)}, sigue virtual)` : ''}`);
  }
}
function loto5DemoTexto(sd) {
  const por = {}; for (const f of sd.filas) { const d = (por[f.fecha] = por[f.fecha] || { jug: 0, cob: 0, k: 0, pend: 0 }); d.jug += L5_DEMO.costo; d.cob += Number(f.pago) || 0; d.k += f.aciertos || 0; if (!f.revisado) d.pend++; }
  const dias = Object.entries(por).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 7);
  const aciertos = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0), con2 = sd.filas.filter(x => (x.aciertos || 0) >= 2).length;
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Banca: <b>${dinero(Math.max(0, sd.saldo))}</b> (empezó con ${dinero(L5_DEMO.banca)})${sd.saldo < 0 ? ' · sin fondo, sigue virtual' : ''}\n🎯 Aciertos: <b>${aciertos}</b> en ${sd.filas.length} líneas jugadas · líneas con 2 o más: <b>${con2}</b>\n\n` +
    dias.map(([f, d]) => `• ${f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)}${d.pend ? ' · en juego' : ''}`).join('\n');
}
async function loto5DemoResumen() {
  const sd = await loto5DemoSaldo();
  if (!sd.filas.length) return '🎱 El Loto 5 demo todavía no ha jugado.';
  return `🎱 <b>Loto 5 demo</b>\n${loto5DemoTexto(sd)}`;
}
// ── 🎰 LOTO LEIDSA DEMO (desde 16 dic 2026): miércoles y sábado (8:55 PM), 2 líneas de RD$50, banca ficticia de RD$1,000 ──
// Llega al Ojo 2 horas antes del sorteo (6:55 PM). Línea 1 = combinación poco popular (no sube la probabilidad: solo evita compartir premio); línea 2 = calientes de los últimos 30 sorteos.
// Premios de referencia (Leidsa): 3 aciertos RD$50 · 4 aciertos RD$1,000. Con 5 y 6 aciertos el premio es variable (pozo): se anota el acierto y NO se suma dinero a la banca.
// Se guarda en tickets (origen 'loto-demo', una fila por línea).
const LT_DEMO = { banca: 1000, costo: 50, desde: '2026-12-16', dias: ['Wed', 'Sat'], sorteoMin: 20 * 60 + 55, antesMin: 120, limiteMin: 25, pagos: { 3: 50, 4: 1000 } };
const LT_NOMBRE = { 'lt-poco-popular': 'POCO POPULAR', 'lt-calientes30': 'CALIENTES 30' };
const ltPremio = k => LT_DEMO.pagos[k] || 0;
function ltSerie(antesDe) { // los 6 números del Loto de cada sorteo guardado, en orden de fecha
  const porFecha = {};
  for (const d of ((histTeoria && histTeoria.filas) || [])) porFecha[d.fecha] = d;
  for (const d of (estado.historico || [])) if (d.especiales && d.especiales.loto && (d.especiales.loto.numeros || []).length >= 6) porFecha[d.fecha] = d;
  return Object.values(porFecha).filter(d => d.fecha < antesDe).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    .map(d => ({ fecha: d.fecha, nums: ((d.especiales && d.especiales.loto && d.especiales.loto.numeros) || []).map(Number).slice(0, 6) }))
    .filter(x => x.nums.length === 6 && new Set(x.nums).size === 6 && x.nums.every(n => n >= 1 && n <= 40));
}
function ltResultadoDia(fecha) { // los 6 números del Loto de esa fecha (sin el Más), o null si todavía no sale
  const ok = n => (Array.isArray(n) && n.length >= 6 ? n.map(Number).slice(0, 6) : null);
  let r = null;
  if (fecha === fechaRD()) r = ok(estado.especiales && estado.especiales.loto && estado.especiales.loto.numeros);
  if (!r) { const d = (estado.historico || []).find(x => x.fecha === fecha); r = ok(d && d.especiales && d.especiales.loto && d.especiales.loto.numeros); }
  if (!r) { const d = ((histTeoria && histTeoria.filas) || []).find(x => x.fecha === fecha); r = ok(d && d.especiales && d.especiales.loto && d.especiales.loto.numeros); }
  return r;
}
function ltPocoPopular(fecha) { // 6 números del 1 al 40, siempre los mismos para una misma fecha; sin fechas puras, sin tres seguidos, sin patrones
  let h = 2166136261; for (const c of 'lt-' + fecha) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822519) ^ Math.imul(h ^ (h >>> 13), 3266489917); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  const buena = a => {
    if (a.filter(x => x > 31).length < 2) return false;
    for (let i = 2; i < a.length; i++) if (a[i] - a[i - 1] === 1 && a[i - 1] - a[i - 2] === 1) return false;
    const dif = a.slice(1).map((x, i) => x - a[i]); if (dif.every(d => d === dif[0])) return false;
    const dec = {}; a.forEach(x => { dec[Math.floor(x / 10)] = (dec[Math.floor(x / 10)] || 0) + 1; }); if (Object.values(dec).some(v => v >= 3)) return false;
    const imp = a.filter(x => x % 2).length; if (imp === 0 || imp === a.length) return false;
    if (a.every(x => x % 5 === 0) || a.every(x => x % 7 === 0)) return false;
    const term = {}; a.forEach(x => { term[x % 10] = (term[x % 10] || 0) + 1; }); if (Object.values(term).some(v => v >= 3)) return false;
    return true;
  };
  for (let i = 0; i < 5000; i++) { const st = new Set(); while (st.size < 6) st.add(1 + Math.floor(rnd() * 40)); const a = [...st].sort((x, y) => x - y); if (buena(a)) return a; }
  return [4, 13, 22, 28, 35, 39];
}
function ltCalientes(serie, n = 30) { // los 6 que más han salido en los últimos n sorteos (si empatan, el que salió más recientemente)
  const ult = serie.slice(-n), c = {}, rec = {};
  ult.forEach((x, i) => x.nums.forEach(v => { c[v] = (c[v] || 0) + 1; rec[v] = i; }));
  return Object.keys(c).map(Number).sort((a, b) => (c[b] - c[a]) || (rec[b] - rec[a]) || (a - b)).slice(0, 6).sort((a, b) => a - b);
}
async function ltDemoSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.loto-demo&fecha=gte.${LT_DEMO.desde}&select=id,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=20000`), { headers: SB_HEADERS(), timeout: 15000 });
  const filas = r.data, jugado = filas.length * LT_DEMO.costo, cobrado = filas.reduce((s, x) => s + (Number(x.pago) || 0), 0);
  return { filas, jugado, cobrado, saldo: LT_DEMO.banca - jugado + cobrado };
}
async function ltDemoArmar() { // miércoles y sábado, desde 2 horas antes del sorteo hasta 25 min antes
  const hoy = fechaRD(), ahora = minutosActualesRD();
  if (hoy < LT_DEMO.desde || !LT_DEMO.dias.includes(diaSemanaRD()) || ahora < LT_DEMO.sorteoMin - LT_DEMO.antesMin || ahora > LT_DEMO.sorteoMin - LT_DEMO.limiteMin || yaEnviado('lt-demo-ticket')) return;
  try { const ya = await axios.get(sbTickets(`?origen=eq.loto-demo&fecha=eq.${hoy}&select=id&limit=1`), { headers: SB_HEADERS(), timeout: 15000 }); if (ya.data.length) { await marcarEnviado('lt-demo-ticket'); return; } } catch (e) { return; }
  if (estado.especiales && estado.especiales.loto && (estado.especiales.loto.numeros || []).length >= 6) { await marcarEnviado('lt-demo-ticket'); return; } // hoy ya salió
  await cargarHistTeoria(); const serie = ltSerie(hoy);
  const tk = [{ metodo: 'lt-poco-popular', nums: ltPocoPopular(hoy) }];
  if (serie.length >= 10) { const cal = ltCalientes(serie); if (cal.length === 6 && cal.join() !== tk[0].nums.join()) tk.push({ metodo: 'lt-calientes30', nums: cal }); }
  const sd = await ltDemoSaldo(), antes = sd.saldo, costo = tk.length * LT_DEMO.costo, despues = antes - costo;
  try {
    await axios.post(sbTickets(), tk.map(t => ({ chat_id: 0, juego: 'loto', numeros: t.nums.join(','), fecha: hoy, metodo: t.metodo, origen: 'loto-demo' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ loto-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('lt-demo-error')) { await marcarEnviado('lt-demo-error'); await ojoEnviar('⚠️ No pude guardar los tickets demo del Loto. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('lt-demo-ticket');
  const L = [rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('LOTO · LEIDSA'), rcCentro('DEMO · SIN MÁS'), rcLinea('='), rcDer('SORTEO', `${rcFecha(hoy)} 08:55 PM`), rcLinea()];
  tk.forEach((t, i) => L.push(`LÍNEA ${i + 1} · ${LT_NOMBRE[t.metodo] || t.metodo}`.slice(0, 32), ' ' + t.nums.map(l5f).join('  '), ''));
  L.pop(); L.push(rcLinea(), rcDer(`${tk.length} LÍNEAS x RD$${LT_DEMO.costo}`, dinero(costo)), rcDer('TOTAL', dinero(costo)), rcLinea(), rcDer('BANCA ANTES', dinero(Math.max(0, antes))), rcDer('BANCA DESPUÉS', dinero(Math.max(0, despues))));
  if (despues < 0) L.push(rcCentro('SIN FONDO · SIGUE VIRTUAL'));
  L.push(rcLinea(), 'PAGA POR RD$50:', ' 3 aciertos       RD$50', ' 4 aciertos    RD$1,000', ' 5 aciertos     variable', ' 6 aciertos    acumulado', rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('='));
  await ojoEnviar(rcEnvolver(L) + `\n<i>El sorteo es hoy a las 8:55 PM (el Loto sale los miércoles y sábados). Con 5 o 6 aciertos el premio varía: te aviso para que lo revises. /demo</i>`);
}
async function ltDemoLiquidar() { // cuando sale el Loto: aciertos y pago de cada línea, un solo mensaje por sorteo
  const sd = await ltDemoSaldo(), hoy = fechaRD(), pend = sd.filas.filter(x => !x.revisado);
  if (!pend.length) return;
  const porFecha = {}; for (const f of pend) (porFecha[f.fecha] = porFecha[f.fecha] || []).push(f);
  for (const [fecha, filas] of Object.entries(porFecha)) {
    const res = ltResultadoDia(fecha);
    if (!res && fecha >= hoy) continue;
    const salio = new Set(res || []), lin = []; let cob = 0, jug = 0, mejor = 0;
    for (const f of filas) {
      const nums = String(f.numeros).split(',').map(Number), k = res ? nums.filter(n => salio.has(n)).length : 0, pago = ltPremio(k);
      await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: k, pago }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
      cob += pago; jug += LT_DEMO.costo; mejor = Math.max(mejor, k);
      lin.push(`${(LT_NOMBRE[f.metodo] || f.metodo).padEnd(15).slice(0, 15)} ${nums.map(n => (salio.has(n) ? '*' : '') + l5f(n)).join(' ')}`.slice(0, 40) + `\n   ${k} acierto${k === 1 ? '' : 's'}${pago ? ' · ' + dinero(pago) : ''}`);
    }
    const nuevo = await ltDemoSaldo();
    if (yaEnviado('lt-demo-res|' + fecha)) continue; await marcarEnviado('lt-demo-res|' + fecha);
    await ojoEnviar(`🎰 <b>LOTO DEMO — ${fecha}</b>\n${res ? `Salieron: <b>${res.map(l5f).join(' · ')}</b>` : 'Sin resultado guardado de ese sorteo'}\n\n<pre>${lin.join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>\n(* = número que salió)\n\nJugó ${dinero(jug)} · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>${mejor >= 5 ? '\n🎉 ¡Una línea con 5 o más aciertos! El premio es variable: revísalo en Leidsa; aquí no se suma a la banca.' : ''}\n🏦 Banca: <b>${dinero(Math.max(0, nuevo.saldo))}</b>`);
  }
}
function ltDemoTexto(sd) {
  const por = {}; for (const f of sd.filas) { const d = (por[f.fecha] = por[f.fecha] || { jug: 0, cob: 0, pend: 0 }); d.jug += LT_DEMO.costo; d.cob += Number(f.pago) || 0; if (!f.revisado) d.pend++; }
  const dias = Object.entries(por).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 7);
  const aciertos = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0), con3 = sd.filas.filter(x => (x.aciertos || 0) >= 3).length;
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Banca: <b>${dinero(Math.max(0, sd.saldo))}</b> (empezó con ${dinero(LT_DEMO.banca)})${sd.saldo < 0 ? ' · sin fondo, sigue virtual' : ''}\n🎯 Aciertos: <b>${aciertos}</b> en ${sd.filas.length} líneas jugadas · líneas con 3 o más: <b>${con3}</b>\n\n` +
    dias.map(([f, d]) => `• ${f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)}${d.pend ? ' · en juego' : ''}`).join('\n');
}
async function ltDemoResumen() {
  const sd = await ltDemoSaldo();
  if (!sd.filas.length) return '🎰 El Loto demo todavía no ha jugado (sorteos miércoles y sábado).';
  return `🎰 <b>Loto demo</b>\n${ltDemoTexto(sd)}`;
}
// ── 🎰 KINO · TICKET EXTRA "NÚMEROS DEL DÍA" (desde 10 dic 2026): con las quinielas que ya salieron hoy, antes del sorteo (8:55 PM; 3:55 PM los domingos) ──
// Sale desde 40 min antes del sorteo (8:15 PM; 3:15 PM los domingos) (después de Loteka 7:55 y las de las 7), aparte de los 4 tickets del día (RD$25 más). Primero van los 1.os premios de hoy (los que más se repiten en las quinielas), luego los demás números.
// El backtest (81 días) no mostró ventaja sobre el azar: es una prueba hacia adelante, medida igual que los otros métodos (promedio del azar: 2.38 aciertos).
async function kinoDiaExtra() {
  const hoy = fechaRD(), ahora = minutosActualesRD();
  const sorteoMin = horaTextoAMinutos(horaKinoDe(hoy)) ?? (20 * 60 + 55); // 8:55 PM; 3:55 PM los domingos
  if (hoy < '2026-12-10' || ahora < sorteoMin - 45 || ahora > sorteoMin - 5 || yaEnviado('kino-dia|' + hoy)) return;
  const { lo, hi, pick } = KINO_TICKET;
  try { const ya = await axios.get(sbTickets(`?origen=eq.kino-personal&metodo=eq.dia&fecha=eq.${hoy}&select=id&limit=1`), { headers: SB_HEADERS(), timeout: 15000 }); if (ya.data.length) { await marcarEnviado('kino-dia|' + hoy); return; } } catch (e) { return; }
  const cuenta = {}, primeros = [];
  for (const [k, s] of Object.entries(estado.sorteos || {})) {
    const n = (s && s.numeros || []).slice(0, 3).map(Number); if (n.length < 3 || n.some(v => !Number.isInteger(v))) continue;
    n.forEach(v => { if (v >= lo && v <= hi) cuenta[v] = (cuenta[v] || 0) + 1; });
    if (n[0] >= lo && n[0] <= hi && !primeros.includes(n[0])) primeros.push(n[0]);
  }
  const resto = Object.keys(cuenta).map(Number).filter(v => !primeros.includes(v));
  const ord = (a) => a.map((v, i) => ({ v, i })).sort((x, y) => (cuenta[y.v] - cuenta[x.v]) || (x.i - y.i)).map(x => x.v);
  const nums = [...ord(primeros), ...ord(resto)].slice(0, pick);
  if (nums.length < pick) return; // todavía hay pocas quinielas del día
  nums.sort((a, b) => a - b);
  try { await axios.post(sbTickets(), [{ chat_id: TG_CHAT_IDS[0], juego: 'superkino', numeros: nums.join(','), fecha: hoy, metodo: 'dia', origen: 'kino-personal' }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 }); }
  catch (e) { console.error('⚠️ kino-dia:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return; }
  await marcarEnviado('kino-dia|' + hoy);
  await ojoEnviar(`🎰 <b>Ticket extra del Súper Kino de hoy</b> (${horaKinoDe(hoy)})\nMétodo nuevo: los números que ya salieron en las quinielas de hoy.\n\n` + rcKino(hoy, [{ metodo: 'numeros del dia', numeros: nums }]) + `\n<i>Es un ticket más (RD$${KINO_TICKET.precio}). Cuando salga el sorteo te digo cuántos acertó, junto a los otros 4. /kinohistorial</i>`);
}
// ── 🔺 JUGADAS 3 DEMO (desde 13 dic 2026): torneo de 60 días con 3 números ──
// 4 boletos de 3 números (Radar, Anguila, Calientes de las 8, Azar como control). Cada uno juega Palé (3 parejas), Súper Palé (3 parejas) y Tripleta (1 tripleta)
// en las MISMAS 8 loterías fijas (las 8 loterías grandes de la lista con sorteo entre 1:00 PM y 9:00 PM; King queda fuera hasta confirmar su hora). Reglas fijas: no se cambian durante los 60 días.
// Cada método tiene 3 bancos demo de RD$1,000 (uno por juego). Si un banco no alcanza para el día, se recarga solo RD$1,000 y la recarga queda anotada: la ganancia real es cobrado − jugado, no el saldo.
// Se guarda en tickets: origen 'j3-demo' (una fila por método y juego; metodo = "metodo|juego|loterías") y origen 'j3-recarga' (una fila por recarga).
const J3 = { desde: '2026-12-13', banca: 1000, recarga: 1000, armarMin: 12 * 60 + 5, armarMax: 13 * 60, tope: 23 * 60 + 30,
  loterias: ['florida_d', 'gana_mas', 'new_york_t', 'suerte_t2', 'laprimera_n', 'loteka', 'leidsa', 'nacional'], // en orden de hora (el Súper Palé empareja cada una con la siguiente)
  palePaga: { '0-1': 1000, '0-2': 1000, '1-2': 100 }, superPaga: 3000, tripPaga: { 3: 20000, 2: 100 } };
const J3_METODOS = [['radar', 'RADAR'], ['anguila', 'ANGUILA'], ['calientes', 'CALIENTES 8'], ['azar', 'CONTROL']];
const J3_JUEGOS = [['pale', 'PALÉ'], ['super', 'SÚPER PALÉ'], ['tripleta', 'TRIPLETA']];
const j3f = n => String(n).padStart(2, '0');
const j3Comb = (a, k) => { const r = []; const f = (i, cur) => { if (cur.length === k) { r.push(cur.slice()); return; } for (let j = i; j < a.length; j++) { cur.push(a[j]); f(j + 1, cur); cur.pop(); } }; f(0, []); return r; };
function j3Costo(juego, n) { return juego === 'pale' ? 3 * n : juego === 'super' ? 3 * (n >= 3 ? n : n === 2 ? 1 : 0) : n; }
function j3Azar(fecha) { // boleto de control: siempre el mismo para una misma fecha
  let h = 2166136261; for (const c of 'j3-' + fecha) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822519) ^ Math.imul(h ^ (h >>> 13), 3266489917); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  const s = new Set(); while (s.size < 3) s.add(Math.floor(rnd() * 100)); return [...s].sort((a, b) => a - b);
}
function j3Calientes(hoy) { // los 3 números que más salieron en esas 8 loterías en los últimos 30 días
  const dias = [...estado.historico].filter(x => x.fecha < hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).slice(-30);
  if (dias.length < 10) return null;
  const cnt = Array(100).fill(0);
  for (const d of dias) for (const k of J3.loterias) { const s = (d.sorteos || {})[k]; if (s && s.numeros && s.numeros.length >= 3) s.numeros.slice(0, 3).forEach(n => { const x = parseInt(n, 10); if (x >= 0 && x <= 99) cnt[x]++; }); }
  return cnt.map((c, n) => ({ n, c })).sort((a, b) => b.c - a.c || a.n - b.n).slice(0, 3).map(x => x.n).sort((a, b) => a - b);
}
function j3Pago(juego, p, res) { // res = { clave: [1ra, 2da, 3ra] } → { pago, aciertos }
  let pago = 0, ac = 0; const claves = J3.loterias.filter(k => res[k]);
  if (juego === 'pale') { for (const k of claves) for (const [a, b] of j3Comb(p, 2)) { const ia = res[k].indexOf(a), ib = res[k].indexOf(b); if (ia >= 0 && ib >= 0 && ia !== ib) { pago += J3.palePaga[[ia, ib].sort().join('-')] || 0; ac++; } } }
  else if (juego === 'super') { const n = claves.length, lp = n >= 3 ? claves.map((k, i) => [k, claves[(i + 1) % n]]) : n === 2 ? [[claves[0], claves[1]]] : []; for (const [X, Y] of lp) for (const [a, b] of j3Comb(p, 2)) if ((res[X][0] === a && res[Y][0] === b) || (res[X][0] === b && res[Y][0] === a)) { pago += J3.superPaga; ac++; } }
  else { for (const k of claves) { const m = p.filter(x => res[k].includes(x)).length; if (J3.tripPaga[m]) { pago += J3.tripPaga[m]; ac++; } } }
  return { pago, aciertos: ac };
}
async function j3Filas() {
  const r = await axios.get(sbTickets(`?origen=in.(j3-demo,j3-recarga)&fecha=gte.${J3.desde}&select=id,origen,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=20000`), { headers: SB_HEADERS(), timeout: 15000 });
  return r.data;
}
function j3Bancos(filas) { // un banco por método y juego: saldo = banca + recargas − jugado + cobrado
  const b = {}; for (const [m] of J3_METODOS) for (const [jg] of J3_JUEGOS) b[m + '|' + jg] = { m, jg, jug: 0, cob: 0, rec: 0, n: 0 };
  for (const f of filas) {
    if (f.origen === 'j3-recarga') { const x = b[f.metodo]; if (x) { x.rec += Number(f.pago) || 0; x.n++; } continue; }
    const [m, jg, cl] = String(f.metodo).split('|'), x = b[m + '|' + jg]; if (!x) continue;
    x.jug += j3Costo(jg, String(cl || '').split(',').filter(Boolean).length); x.cob += Number(f.pago) || 0;
  }
  for (const x of Object.values(b)) x.saldo = J3.banca + x.rec - x.jug + x.cob;
  return b;
}
const j3Nombre = k => (estado.sorteos && estado.sorteos[k] && estado.sorteos[k].nombre) || k;
async function j3Armar() { // una vez al día entre las 12:05 PM y la 1:00 PM, con los números que ya salieron esa mañana
  const hoy = fechaRD(), ahora = minutosActualesRD();
  if (hoy < J3.desde || ahora < J3.armarMin || yaEnviado('j3-ticket')) return;
  const filas = await j3Filas();
  if (filas.some(f => f.origen === 'j3-demo' && f.fecha === hoy)) { await marcarEnviado('j3-ticket'); return; }
  if (ahora >= J3.armarMax) { await marcarEnviado('j3-ticket'); return; } // llegó tarde: ese día no cuenta
  const radar = ojoRadarDelDia().slice(0, 3), ang = (await angPicksPrincipal()).slice(0, 3), cal = j3Calientes(hoy), azar = j3Azar(hoy);
  if (radar.length < 3 || ang.length < 3 || !cal || cal.length < 3) return; // todavía faltan datos: se reintenta
  const pick = { radar: radar.slice().sort((a, b) => a - b), anguila: ang.slice().sort((a, b) => a - b), calientes: cal, azar };
  const bancos = j3Bancos(filas), recargas = [], nuevos = [];
  for (const [m] of J3_METODOS) for (const [jg] of J3_JUEGOS) {
    const b = bancos[m + '|' + jg], costo = j3Costo(jg, J3.loterias.length); let saldo = b.saldo;
    while (saldo < costo) { recargas.push({ chat_id: 0, juego: 'j3', numeros: '-', fecha: hoy, metodo: m + '|' + jg, origen: 'j3-recarga', revisado: true, pago: J3.recarga }); saldo += J3.recarga; }
    b.saldo = saldo - costo;
    nuevos.push({ chat_id: 0, juego: 'j3', numeros: pick[m].join(','), fecha: hoy, metodo: `${m}|${jg}|${J3.loterias.join(',')}`, origen: 'j3-demo' });
  }
  try {
    if (recargas.length) await axios.post(sbTickets(), recargas, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    await axios.post(sbTickets(), nuevos, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ j3-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('j3-error')) { await marcarEnviado('j3-error'); await ojoEnviar('⚠️ No pude guardar los boletos de Jugadas 3. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('j3-ticket');
  const costoMet = J3_JUEGOS.reduce((s, [jg]) => s + j3Costo(jg, J3.loterias.length), 0);
  const L = [rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('JUGADAS 3 · DEMO'), rcLinea('='), rcDer('FECHA', rcFecha(hoy)), rcLinea()];
  for (const [m, nom] of J3_METODOS) { const q = pick[m].map(j3f); L.push(nom, ' ' + q.join('  '), ` Parejas: ${q[0]}-${q[1]} ${q[0]}-${q[2]} ${q[1]}-${q[2]}`, ` Tripleta: ${q.join('-')}`, ''); }
  L.pop(); L.push(rcLinea(), 'JUEGA ESOS NÚMEROS EN CADA UNA:');
  for (const k of J3.loterias) L.push(rcDer(' ' + j3Nombre(k).slice(0, 20), (estado.sorteos[k] && estado.sorteos[k].hora) || ''));
  L.push(rcLinea(), 'PALÉ: 3 parejas en cada lotería.', 'SÚPER: 3 parejas en cada par de', ' loterías seguidas (la última', ' con la primera).', 'TRIPLETA: los 3 en cada una.', rcLinea(), rcDer('POR MÉTODO', dinero(costoMet)), rcDer(' Palé (3 parejas)', dinero(j3Costo('pale', 8))), rcDer(' Súper (3 parejas)', dinero(j3Costo('super', 8))), rcDer(' Tripleta', dinero(j3Costo('tripleta', 8))), rcDer('TOTAL DEL DÍA', dinero(costoMet * J3_METODOS.length)));
  if (recargas.length) L.push(rcCentro(`${recargas.length} RECARGA(S) DE BANCO`));
  L.push(rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('='));
  await ojoEnviar(rcEnvolver(L) + `\n<i>Un solo boleto por método, mismas 8 loterías para todos. Cuando salgan te digo cómo le fue a cada uno. /demo</i>`);
}
async function j3Liquidar() { // cuando salen las 8 loterías (o a las 11:30 PM): aciertos y pago de cada boleto, un solo mensaje por día
  const filas = await j3Filas(), pend = filas.filter(f => f.origen === 'j3-demo' && !f.revisado); if (!pend.length) return;
  const hoy = fechaRD(), ahora = minutosActualesRD();
  for (const fecha of [...new Set(pend.map(f => f.fecha))].sort()) {
    const fuente = sorteosOjoDia(fecha); if (!fuente) continue;
    const res = {}; let faltan = 0;
    for (const k of J3.loterias) { const s = fuente[k]; if (s && s.numeros && s.numeros.length >= 3) res[k] = s.numeros.slice(0, 3).map(x => parseInt(x, 10)); else faltan++; }
    if (fecha >= hoy && faltan > 0 && ahora < J3.tope) continue;
    const del = pend.filter(f => f.fecha === fecha), por = {};
    for (const f of del) {
      const [m, jg, cl] = String(f.metodo).split('|'), p = String(f.numeros).split(',').map(Number);
      const r = j3Pago(jg, p, res); const ok = String(cl).split(',').filter(k => res[k]).length;
      await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: r.aciertos, pago: r.pago }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
      (por[m] = por[m] || { p, jg: {}, ok })[jg] = { ac: r.aciertos, pago: r.pago, costo: j3Costo(jg, String(cl).split(',').length) };
    }
    const bancos = j3Bancos(await j3Filas());
    const L = [rcLinea('='), rcCentro('JUGADAS 3 · RESULTADO'), rcCentro(rcFecha(fecha)), rcLinea('=')];
    let jugT = 0, cobT = 0;
    for (const [m, nom] of J3_METODOS) {
      const x = por[m]; if (!x) continue; let jug = 0, cob = 0; for (const jg of Object.keys(x.jg)) { jug += x.jg[jg].costo; cob += x.jg[jg].pago; }
      jugT += jug; cobT += cob;
      const acum = J3_JUEGOS.reduce((s, [g]) => s + bancos[m + '|' + g].cob - bancos[m + '|' + g].jug, 0);
      L.push(`${nom}  ${x.p.map(j3f).join(' ')}`, rcDer(' Palé · Súper · Tripleta', `${x.jg.pale.ac}·${x.jg.super.ac}·${x.jg.tripleta.ac}`), rcDer(' Jugó / cobró', `${dinero(jug)} / ${dinero(cob)}`), rcDer(' Acumulado', signoRD(acum)), '');
    }
    L.pop(); L.push(rcLinea(), rcDer('TOTAL DEL DÍA', `${dinero(jugT)} / ${dinero(cobT)}`));
    if (faltan) L.push(rcCentro(`${faltan} LOTERÍA(S) SIN RESULTADO`));
    L.push(rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('='));
    await ojoEnviar(rcEnvolver(L));
  }
}
async function ojoTick() {
  if (!TG_ACTIVO || !SUPABASE_ACTIVO) return;
  const hoy = fechaRD(), ahora = minutosActualesRD();
  try { await ojoEvaluar(); } catch (e) { console.error('⚠️ ojoEvaluar cierre:', e.message); }
  try { await kinoPersonalDia(); } catch (e) { console.error('⚠️ kino-4:', e.message); }
  try { await kinoDiaExtra(); } catch (e) { console.error('⚠️ kino-dia:', e.message); }
  try { await ltDemoLiquidar(); await ltDemoArmar(); } catch (e) { console.error('⚠️ loto-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await loto5DemoLiquidar(); await loto5DemoArmar(); } catch (e) { console.error('⚠️ loto5-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await j3Liquidar(); await j3Armar(); } catch (e) { console.error('⚠️ j3-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  const vig = await ojoVigilados();
  if (!vig.todos.length && !vig.radarReal.length) return; // con el Anguila, antes de las 12:05 PM no hay números del día, pero las demos del Radar siguen
  const sal = ojoSalidasHoy(), pend = ojoPendientes();
  const nSorteos = Object.keys(sorteosOjo()).length;
  // 0) Demo del Palé (dinero ficticio): cierra lo que ya salió y arma el ticket del día
  try { await paleDemoLiquidar(); await paleDemoArmar(vig.radarReal); } catch (e) { console.error('⚠️ pale-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await recibosReenviarHoy(); } catch (e) { console.error('⚠️ recibos:', e.message); }
  try { await superDemoLiquidar(); await superDemoArmar(vig.radarReal); } catch (e) { console.error('⚠️ super-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await angTestLiquidar(); await angTestArmar(vig.radarReal); } catch (e) { console.error('⚠️ ang-test:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { // demos del método Anguila (Palé y Súper Palé): se arman con los números de la prueba entre las 12:05 PM y la 1:30 PM
    await paleAngLiquidar(); await superAngLiquidar();
    const pk = ANG_PICKS_HOY.fecha === fechaRD() ? ANG_PICKS_HOY.pick : null;
    if (pk && minutosActualesRD() < ANG_TEST.desde * 60 + 30) { await paleAngArmar(pk); await superAngArmar(pk); }
  } catch (e) { console.error('⚠️ demo-anguila:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await asupTick(vig.radarReal); } catch (e) { console.error('⚠️ proyecto-anguila:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await retoLiquidar(); await retoArmar(vig.radarReal); await retoQLiquidar(); await retoQArmar(vig.radarReal); } catch (e) { console.error('⚠️ reto-leidsa:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
  try { await superCompraAviso(vig.radarReal); } catch (e) { console.error('⚠️ aviso súper palé:', e.message); }

  // 1) Resumen de la mañana
  if (ahora >= OJO.minManana && ahora <= OJO.maxManana && !yaEnviado('ojo-manana') && pend.length) { // el Radar sale temprano; el Anguila a las 12:05 PM (angTestArmar)
    await marcarEnviado('ojo-manana');
    const radarPrincipal = vig.metodo === 'radar';
    const numsR = radarPrincipal ? vig.todos : vig.radarReal;
    await ojoEnviar(`👁 <b>OJO de hoy, Rey</b> — ${hoy}\n\n📡 Tus números (Radar): <b>${vig.radarReal.map(f2o).join(' · ')}</b>${radarPrincipal && vig.extra.length ? `\nManuales: <b>${vig.extra.map(f2o).join(' · ')}</b>` : ''}\n\nHoy hay ${nSorteos} sorteos de quiniela. ` + (radarPrincipal ? 'Te aviso cuando salga uno de tus números, cuando se repita y cuando se arme un palé o un súper palé. Nada más.' : 'Hoy los avisos siguen al método Anguila: sus números salen a las 12:05 PM.'));
    await ojoEnviarPalesSuper('📡 Radar', numsR, 'Cuentan los sorteos de todo el día.');
  }

  // 2) Antes del sorteo: solo si el historial muestra una señal estricta (casi nunca); nada de recordatorios repetidos
  {
    const prox = pend.filter(p => p.m - ahora > 0 && p.m - ahora <= OJO.ventanaMin && !yaEnviado(`ojo-pre|${p.clave}`));
    if (prox.length) {
      await marcarEnviado(prox.map(p => `ojo-pre|${p.clave}`));
      const horas = ojoHoras(), K = Math.max(1, Object.keys(sorteosOjo()).length * vig.todos.length), lin = [];
      for (const p of prox) for (const n of vig.todos) {
        let dias = 0, hits = 0;
        for (const d of ojoDiasHist()) { const x = d.sorteos[p.clave]; if (!x || !x.numeros || x.numeros.length < 3) continue; dias++; if (x.numeros.slice(0, 3).map(Number).includes(n)) hits++; }
        if (dias < 60 || hits < 3) continue;
        const padj = 1 - Math.pow(1 - ojoBinSup(dias, OJO_PL, hits), K);
        if (padj < 0.05) lin.push(`🔎 En <b>${p.nombre}</b> (${p.hora}, en ${p.m - ahora} min) el <b>${f2o(n)}</b> ha salido ${hits}× en ${dias} sorteos.`);
      }
      if (lin.length) await ojoEnviar(`⏰ <b>OJO</b>\n\n${lin.join('\n')}`);
    }
  }

  // 3) Cierre del día
  const hechos = Object.values(sorteosOjo()).filter(s => s.numeros && s.numeros.length >= 3).length;
  if (ahora >= OJO.minCierre && hechos >= 8 && !yaEnviado('ojo-cierre')) {
    await marcarEnviado('ojo-cierre');
    const salieron = vig.todos.filter(n => (sal[n] || []).length > 0);
    const espera = vig.todos.length * ojoAzar(hechos);
    const palesOk = ojoPares(vig.todos, sal).filter(p => p.juntos.length);
    const lin = vig.todos.map(n => `${(sal[n] || []).length ? '✅' : '▫️'} <b>${f2o(n)}</b>: ${(sal[n] || []).length ? `${sal[n].length}× — ${ojoDonde(sal[n], true)}` : 'no salió hoy'}`);
    let av = ''; try { const f = await ojoLeer(`?fecha=eq.${hoy}&evaluado=eq.true&select=salio,esperado`); if (f.length) av = `\n👁 Avisos de hoy: <b>${f.filter(x => x.salio).length} de ${f.length}</b> salieron después`; } catch (e) {}
    const prim1c = [], supOk = []; for (const [k, S] of Object.entries(sorteosOjo())) { if (S && S.numeros && S.numeros.length >= 3 && ojoDesdeCorte(k, S) && vig.todos.includes(+S.numeros[0])) prim1c.push({ n: +S.numeros[0], nombre: S.nombre }); }
    for (let i = 0; i < prim1c.length; i++) for (let j = i + 1; j < prim1c.length; j++) if (prim1c[i].n !== prim1c[j].n) supOk.push(`<b>${f2o(prim1c[i].n)}-${f2o(prim1c[j].n)}</b> (${prim1c[i].nombre} + ${prim1c[j].nombre})`);
    await ojoEnviar(`🌙 <b>OJO — cierre del día</b> ${hoy}\n\n${lin.join('\n')}\n\nSalieron <b>${salieron.length} de ${vig.todos.length}</b>\n🎲 Palés completos: ${palesOk.length ? palesOk.map(p => `<b>${f2o(p.a)}-${f2o(p.b)}</b> en ${p.juntos.map(x => x.nombre).join(', ')}`).join(' · ') : 'ninguno'}\n🔗 Súper palés completos: ${supOk.length ? supOk.join(' · ') : 'ninguno'}`);
  }
  try { await paleDemoCierre(); } catch (e) { console.error('⚠️ demo-cierre:', e.message); }
  try { await superDemoCierre(); } catch (e) { console.error('⚠️ super-cierre:', e.message); }
  try { await retoCierre(); await retoQCierre(); } catch (e) { console.error('⚠️ reto-cierre:', e.message); }
  try { await paleAngCierre(); await superAngCierre(); } catch (e) { console.error('⚠️ cierre-anguila:', e.message); }
  try { await demoReporte3Dias(); } catch (e) { console.error('⚠️ reporte-3-dias:', e.message); }
  // 4) Domingo, después del cierre: marcador semanal de las pruebas virtuales (sin dinero)
  if (diaSemanaRD() === 'Sun' && hechos >= 8 && yaEnviado('ojo-cierre') && !yaEnviado('ojo-semana')) {
    await marcarEnviado('ojo-semana');
    try { await ojoEnviar('📅 <b>Resumen de la semana</b>\n\n' + await virtualMarcador() + '\n\n' + await paleDemoResumen() + '\n\n' + await superDemoResumen() + '\n\n' + await paleAngResumen() + '\n\n' + await superAngResumen() + '\n\n' + await retoResumen() + '\n\n' + await angTestResumen()); } catch (e) { console.error('⚠️ resumen semanal:', e.message); }
  }
}

// ── 🧾 Recibos: tickets con aspecto de papel térmico (monoespaciado, 32 columnas) ──
const RC = 32;
const rcLinea = (c = '-') => c.repeat(RC);
const rcCentro = t => { t = String(t); return ' '.repeat(Math.max(0, Math.floor((RC - t.length) / 2))) + t; };
const rcDer = (izq, der) => { izq = String(izq); der = String(der); return izq + ' '.repeat(Math.max(1, RC - izq.length - der.length)) + der; };
const rcFecha = f => { const [y, m, d] = String(f).split('-'); return `${d}/${m}/${y}`; };
const rcEnvolver = lineas => '<pre>' + lineas.join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</pre>';
const rcNombre = p => String(p.nombre).replace(new RegExp('\\s*' + String(p.hora).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'), '');
const rcLoterias = jug => jug.map((p, i) => `${String(i + 1).padStart(2, '0')} ${rcNombre(p).padEnd(19).slice(0, 19)} ${String(p.hora).padStart(8)}`);
function rcParejas(radar) { const t = paleDemoPares(radar).map(([a, b]) => `${f2o(a)}-${f2o(b)}`), o = []; for (let i = 0; i < t.length; i += 4) o.push(' ' + t.slice(i, i + 4).join('  ')); return o; }
function rcTicketDemo({ juego, serie, titulo, etiqueta, radar, jug, detalle, costo, antes, despues, paga }) {
  const hoy = fechaRD();
  return rcEnvolver([rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro(titulo), rcLinea('='),
    rcDer('JUEGO', juego), rcDer('FECHA', rcFecha(hoy)), rcDer('HORA', horaRD()), rcDer('TICKET', `${serie}-${hoy.replace(/-/g, '')}`), rcLinea(),
    etiqueta || 'NÚMEROS DEL DÍA', ' ' + radar.map(f2o).join('  '), rcLinea(),
    'PAREJAS (RD$1 c/u)', ...rcParejas(radar), rcLinea(),
    `LOTERÍAS (${jug.length})`, ...rcLoterias(jug), rcLinea(),
    ...detalle, rcDer('TOTAL', dinero(costo)), rcLinea(),
    rcDer('BANCA ANTES', dinero(antes)), rcDer('BANCA DESPUÉS', dinero(despues)), rcLinea(),
    ...paga, rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('=')]);
}
function rcPremio(juego, items, banca) { // items: [{ l1, l2?, pareja, pos?, premio }]
  const L = [rcLinea('='), rcCentro('*** TICKET PREMIADO ***'), rcCentro('(práctica)'), rcLinea('='), rcDer('JUEGO', juego)];
  items.forEach((it, i) => { if (i) L.push(rcLinea()); L.push(...it.lineas, rcDer('PREMIO', dinero(it.premio))); });
  L.push(rcLinea(), rcDer('BANCA', dinero(banca)), rcLinea('='));
  return rcEnvolver(L);
}
function rcKino(fecha, tickets) {
  const f = x => String(x).padStart(2, '0'), L = [rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('SÚPER KINO TV'), rcLinea('='), rcDer('SORTEO', `${rcFecha(fecha)} ${horaKinoDe(fecha)}`), rcLinea()];
  tickets.forEach((t, i) => { const n = t.numeros.map(f); L.push(`LÍNEA ${i + 1} · ${String(t.metodo).toUpperCase()}`.slice(0, RC), ' ' + n.slice(0, 5).join(' '), ' ' + n.slice(5, 10).join(' '), ''); });
  L.pop(); L.push(rcLinea(), rcDer(`${tickets.length} LÍNEAS x RD$${KINO_TICKET.precio}`, dinero(KINO_TICKET.precio * tickets.length)), rcLinea('='));
  return rcEnvolver(L);
}
// ── 💵 PALÉ DEMO: dinero ficticio (banca RD$1,000). Cada día juega las 10 parejas de los 5 números en cada lotería que falta ──
// Paga por RD$1: 1ra+2da o 1ra+3ra → RD$1,000 · 2da+3ra → RD$100. Se guarda en la tabla tickets (origen 'pale-demo', una fila por lotería).
const PALE_DEMO = { banca: 2750, apuesta: 1, pagos: { '1-2': 1000, '1-3': 1000, '2-3': 100 }, etiqueta: { '1-2': '1ra y 2da', '1-3': '1ra y 3ra', '2-3': '2da y 3ra' } };
const PALE_DEMO_FILA = 10 * PALE_DEMO.apuesta; // 10 parejas por lotería
const signoRD = n => (n >= 0 ? '+' : '−') + dinero(Math.abs(n));
function paleDemoPares(nums) { const o = []; for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++) o.push([nums[i], nums[j]]); return o; }
function paleDemoPago(nums5, salio) { // salio = [1ra, 2da, 3ra]
  const pos = {}; salio.slice(0, 3).map(Number).forEach((n, i) => { if (pos[n] === undefined) pos[n] = i + 1; });
  const hits = []; let pago = 0;
  for (const [a, b] of paleDemoPares(nums5)) {
    if (pos[a] === undefined || pos[b] === undefined) continue;
    const k = [pos[a], pos[b]].sort((x, y) => x - y).join('-'), p = (PALE_DEMO.pagos[k] || 0) * PALE_DEMO.apuesta;
    hits.push({ a, b, k, pago: p }); pago += p;
  }
  return { pago, hits };
}
async function paleDemoSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.pale-demo&fecha=gte.${DEMO_DESDE}&select=id,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=20000`), { headers: SB_HEADERS(), timeout: 15000 });
  const filas = r.data, jugado = filas.length * PALE_DEMO_FILA, cobrado = filas.reduce((s, x) => s + (Number(x.pago) || 0), 0);
  return { filas, jugado, cobrado, saldo: PALE_DEMO.banca - jugado + cobrado };
}
async function paleDemoArmar(radar) { // una vez al día: juega las loterías que todavía no han sorteado
  const hoy = fechaRD();
  if (hoy < DEMO_DESDE) return; // el demo nuevo (bancas de RD$750) arranca el 8 dic
  if (minutosActualesRD() < OJO.minManana || yaEnviado('pale-demo-ticket') || radar.length < 5) return;
  const pend = ojoPendientes(); if (!pend.length) return;
  const sd = await paleDemoSaldo();
  const yaHoy = new Set(sd.filas.filter(x => x.fecha === hoy).map(x => x.metodo));
  let saldo = sd.saldo; const jug = [];
  for (const p of pend) { if (yaHoy.has(p.clave)) continue; if (saldo < PALE_DEMO_FILA) break; jug.push(p); saldo -= PALE_DEMO_FILA; }
  if (!jug.length) { await marcarEnviado('pale-demo-ticket'); return; }
  try {
    await axios.post(sbTickets(), jug.map(p => ({ chat_id: 0, juego: 'pale', numeros: radar.join(','), fecha: hoy, metodo: p.clave, origen: 'pale-demo' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ pale-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('pale-demo-error')) { await marcarEnviado('pale-demo-error'); await ojoEnviar('⚠️ No pude guardar el ticket demo del Palé. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('pale-demo-ticket');
  const costo = jug.length * PALE_DEMO_FILA, parcial = jug.length < pend.filter(p => !yaHoy.has(p.clave)).length;
  await ojoEnviar(rcTicketDemo({ juego: 'PALÉ', serie: 'P', titulo: 'DEMO · MÉTODO RADAR', etiqueta: 'NÚMEROS · RADAR DEL DÍA', radar, jug, detalle: [rcDer(`${jug.length * 10} JUGADAS x RD$${PALE_DEMO.apuesta}`, dinero(costo))], costo, antes: sd.saldo, despues: saldo, paga: ['PAGA POR RD$1:', rcDer(' 1ra+2da / 1ra+3ra', dinero(PALE_DEMO.pagos['1-2'])), rcDer(' 2da+3ra', dinero(PALE_DEMO.pagos['2-3']))] }));
}
async function paleDemoLiquidar() { // revisa los tickets con resultado; solo avisa cuando sale un palé
  const sd = await paleDemoSaldo(), hoy = fechaRD(), pend = sd.filas.filter(x => !x.revisado);
  if (!pend.length) return;
  const premios = []; let cerrados = 0;
  for (const f of pend) {
    const fuente = sorteosOjoDia(f.fecha);
    if (!fuente) continue;
    const s = fuente[f.metodo], hayRes = s && s.numeros && s.numeros.length >= 3;
    if (!hayRes && f.fecha >= hoy) continue; // todavía no sortea
    const r = hayRes ? paleDemoPago(String(f.numeros).split(',').map(Number), s.numeros) : { pago: 0, hits: [] };
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: r.hits.length, pago: r.pago }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cerrados++;
    if (r.hits.length) premios.push({ lineas: [rcDer('LOTERÍA', s.nombre), ...r.hits.flatMap((h, i) => [...(i ? [rcLinea('.')] : []), rcDer('PAREJA', `${f2o(h.a)}-${f2o(h.b)}`), rcDer('POSICIÓN', PALE_DEMO.etiqueta[h.k])])], premio: r.pago });
  }
  if (!cerrados) return;
  const nuevo = await paleDemoSaldo();
  if (premios.length) await ojoEnviar(rcPremio('PALÉ', premios, nuevo.saldo));
  if (nuevo.saldo < PALE_DEMO_FILA && nuevo.filas.every(x => x.revisado)) await ojoEnviar(`🏁 <b>Se acabó la banca demo del Palé</b>\n${paleDemoTexto(nuevo)}`);
}
function paleDemoTexto(sd) {
  const por = {}; for (const f of sd.filas) { const d = (por[f.fecha] = por[f.fecha] || { jug: 0, cob: 0, hits: 0, pend: 0 }); d.jug += PALE_DEMO_FILA; d.cob += Number(f.pago) || 0; d.hits += f.aciertos || 0; if (!f.revisado) d.pend++; }
  const dias = Object.entries(por).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 7);
  const neto = sd.cobrado - sd.jugado, hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(neto)}</b>\n🏦 Banca: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(PALE_DEMO.banca)})\n🎲 Palés que salieron: <b>${hits}</b> en ${sd.filas.length} sorteos jugados\n\n` + dias.map(([f, d]) => `• ${f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)}${d.pend ? ` · ${d.pend} sin resultado` : ''}`).join('\n');
}
async function paleDemoResumen() {
  const sd = await paleDemoSaldo();
  if (!sd.filas.length) return '💵 La banca demo del Palé todavía no ha jugado.';
  return `💵 <b>Banca demo del Palé</b>\n${paleDemoTexto(sd)}`;
}
// ── 📍 ACIERTOS POR LOTERÍA Y HORARIO (desde 8 dic): dónde han caído los palés y súper palés de las 4 bancas demo. Solo para medir hacia adelante: no cambia ningún método. ──
async function demoAciertosPorLoteria() {
  const [pr, sr, pa, sa] = await Promise.all([paleDemoSaldo(), superDemoSaldo(), paleAngSaldo(), superAngSaldo()]);
  const T = {}; const get = k => (T[k] = T[k] || { pale: 0, jug: 0, sup: 0 });
  for (const sd of [pr, pa]) for (const f of sd.filas) { const t = get(f.metodo); if (f.revisado) t.jug++; t.pale += f.aciertos || 0; }
  for (const [sd, parse] of [[sr, superDemoParse], [sa, superAngParse]]) for (const f of sd.filas) for (const key of parse(f).avisados) { const par = String(key).split('@')[1]; if (!par) continue; for (const k of par.split('+')) get(k).sup++; }
  const info = k => { const e = (estado.sorteos && estado.sorteos[k]) || (estado.anguilas && estado.anguilas[k]) || {}; return { nombre: e.nombre || k, hora: e.hora || '', min: horaTextoAMinutos(e.hora) }; };
  const con = Object.entries(T).filter(([, t]) => t.pale + t.sup > 0).map(([k, t]) => ({ k, ...t, ...info(k) })).sort((a, b) => (a.min ?? 9999) - (b.min ?? 9999));
  const totP = Object.values(T).reduce((a, t) => a + t.pale, 0), totS = Object.values(T).reduce((a, t) => a + t.sup, 0), loterias = Object.values(T).filter(t => t.jug > 0).length;
  if (!con.length) return `📍 <b>Aciertos por lotería y horario</b> (desde ${DEMO_DESDE})\nTodavía no ha salido ningún palé ni súper palé.`;
  return `📍 <b>Aciertos por lotería y horario</b> (desde ${DEMO_DESDE}, por hora del sorteo)\n` + con.map(x => `• ${x.hora ? x.hora + ' · ' : ''}${x.nombre}: ${x.pale ? `🎲 ${x.pale} palé${x.pale > 1 ? 's' : ''}` : ''}${x.pale && x.sup ? ' · ' : ''}${x.sup ? `🔗 ${x.sup} en súper palé` : ''}`).join('\n') + `\n\nTotal: ${totP} palés y ${totS} súper palés repartidos entre ${con.length} de ${loterias} loterías jugadas.`;
}
async function paleDemoCierre() { // después del cierre del día: lo jugado, lo cobrado y la banca
  if (!yaEnviado('ojo-cierre') || yaEnviado('ojo-demo-cierre')) return;
  const hoy = fechaRD(), sd = await paleDemoSaldo(), h = sd.filas.filter(x => x.fecha === hoy);
  if (!h.length) return;
  await marcarEnviado('ojo-demo-cierre');
  const jug = h.length * PALE_DEMO_FILA, cob = h.reduce((s, x) => s + (Number(x.pago) || 0), 0), hits = h.reduce((s, x) => s + (x.aciertos || 0), 0), sinRes = h.filter(x => !x.revisado).length;
  await ojoEnviar(`💵 <b>Demo Palé — cierre de hoy</b>\n\nJugó ${dinero(jug)} en ${h.length} loterías · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>\n🎲 Palés que salieron hoy: <b>${hits}</b>${sinRes ? `\n(${sinRes} sorteo${sinRes > 1 ? 's' : ''} sin resultado)` : ''}\n\n🏦 Banca: <b>${dinero(sd.saldo)}</b> · acumulado ${signoRD(sd.cobrado - sd.jugado)}`);
}
// ── 💰 DEMO NUEVO (desde 9 dic 2026): 4 bancas (Palé y Súper Palé × Radar y Anguila). Empezaron con RD$750 c/u (RD$3,000) y el 10 dic se les agregaron RD$2,000 a cada una: RD$2,750 c/u = RD$11,000. ~RD$1,000 al día en total ──
// Súper Palé: cada lotería se junta con la siguiente por hora (la última con la primera) → 25 pares x 10 parejas = 250 jugadas de RD$1.
const DEMO_DESDE = '2026-12-08'; // el día 1 cuenta los tickets de hoy 8 dic (Radar temprano y Anguila 12:05), jugados con las predicciones publicadas antes de los sorteos
const superParesLot = claves => { const n = claves.length; if (n < 2) return []; if (n === 2) return [[claves[0], claves[1]]]; return claves.map((k, i) => [k, claves[(i + 1) % n]]); };
const superBoletosAnillo = k => 10 * (k < 2 ? 0 : k === 2 ? 1 : k);
async function demoReporte3Dias() { // cada 3 días de demo (11, 14, 17 dic…), después de los cierres: profit de las 4 bancas
  const hoy = fechaRD();
  if (hoy < DEMO_DESDE || !yaEnviado('ojo-cierre') || yaEnviado('demo-3dias')) return;
  const dias = Math.round((Date.parse(hoy + 'T00:00:00Z') - Date.parse(DEMO_DESDE + 'T00:00:00Z')) / 864e5);
  if ((dias + 1) % 3 !== 0) return;
  const ini = new Date(Date.parse(hoy + 'T00:00:00Z') - 2 * 864e5).toISOString().slice(0, 10);
  const [pr, sr, pa, sa] = await Promise.all([paleDemoSaldo(), superDemoSaldo(), paleAngSaldo(), superAngSaldo()]);
  const costoFila = { p: () => PALE_DEMO_FILA, s: f => superDemoBoletos(superDemoParse(f).claves.length) * SUPER_DEMO.apuesta };
  const bancos = [
    { n: '📡 Radar · Palé', sd: pr, c: costoFila.p, banca: PALE_DEMO.banca },
    { n: '📡 Radar · Súper Palé', sd: sr, c: costoFila.s, banca: SUPER_DEMO.banca },
    { n: '🅰️ Anguila · Palé', sd: pa, c: () => PALE_ANG_FILA, banca: PALE_ANG.banca },
    { n: '🅰️ Anguila · Súper Palé', sd: sa, c: f => superAngBoletos(superAngParse(f).claves.length) * SUPER_ANG.apuesta, banca: SUPER_ANG.banca }
  ];
  let totBanca = 0, totIni = 0, tot3 = 0; const lin = [];
  for (const b of bancos) {
    const rec = b.sd.filas.filter(f => f.fecha >= ini), n3 = rec.reduce((a, f) => a + (Number(f.pago) || 0) - b.c(f), 0), hits = b.sd.filas.reduce((a, f) => a + (f.aciertos || 0), 0);
    totBanca += b.sd.saldo; totIni += b.banca; tot3 += n3;
    lin.push(`${b.n}\n   últimos 3 días: <b>${signoRD(n3)}</b> · aciertos: ${hits}\n   🏦 banca: <b>${dinero(b.sd.saldo)}</b>${b.sd.saldo < 10 ? ' · sin fondo' : ''}`);
  }
  await marcarEnviado('demo-3dias');
  let porLot = ''; try { porLot = '\n\n' + await demoAciertosPorLoteria(); } catch (e) { console.error('⚠️ aciertos por lotería:', e.message); }
  await ojoEnviar(`💰 <b>DEMO · REPORTE DE 3 DÍAS</b> (${ini} al ${hoy})\n\n${lin.join('\n\n')}\n\n━━━━━━━━━━\nProfit de los 3 días: <b>${signoRD(tot3)}</b>\n🏦 Fondo total: <b>${dinero(totBanca)}</b> de ${dinero(totIni)} con los que empezó → <b>${signoRD(totBanca - totIni)}</b> acumulado${porLot}`);
}
// ── 🔗 SÚPER PALÉ DEMO: dinero ficticio (banca RD$6,000). Cada día juega las 10 parejas de números en cada pareja de loterías que faltan ──
// Boleto = una pareja de números + dos loterías distintas; gana si cada número sale de 1ra en una de las dos. Paga RD$3,000 por RD$1.
// Se guarda en tickets (origen 'super-demo', una fila por día: números|loterías jugadas|aciertos ya avisados).
const SUPER_DEMO = { banca: 2750, apuesta: 1, pago: 3000 };
const superDemoBoletos = superBoletosAnillo;
function superDemoParse(f) { const [n = '', l = '', a = ''] = String(f.numeros || '').split('|'); return { radar: n.split(',').filter(Boolean).map(Number), claves: l.split(',').filter(Boolean), avisados: new Set(a.split(';').filter(Boolean)) }; }
function superDemoHits(radar, claves, fuente) {
  const prim = {}; for (const k of claves) { const s = fuente[k]; if (s && s.numeros && s.numeros.length >= 3) prim[k] = +s.numeros[0]; }
  const hits = [];
  for (const [ka, kb] of superParesLot(claves)) {
    if (!(ka in prim) || !(kb in prim)) continue;
    const u = prim[ka], v = prim[kb];
    if (u !== v && radar.includes(u) && radar.includes(v)) { const [x, y] = [ka, kb].sort(); hits.push({ u, v, ka, kb, key: `${f2o(Math.min(u, v))}-${f2o(Math.max(u, v))}@${x}+${y}` }); }
  }
  return hits;
}
async function superDemoSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.super-demo&fecha=gte.${DEMO_DESDE}&select=id,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=5000`), { headers: SB_HEADERS(), timeout: 15000 });
  const filas = r.data; let jugado = 0, cobrado = 0;
  for (const f of filas) { jugado += superDemoBoletos(superDemoParse(f).claves.length) * SUPER_DEMO.apuesta; cobrado += Number(f.pago) || 0; }
  return { filas, jugado, cobrado, saldo: SUPER_DEMO.banca - jugado + cobrado };
}
async function superDemoArmar(radar) {
  const hoy = fechaRD();
  if (hoy < DEMO_DESDE) return; // el demo nuevo (bancas de RD$750) arranca el 8 dic
  if (minutosActualesRD() < OJO.minManana || yaEnviado('super-demo-ticket') || radar.length < 5) return;
  const pend = ojoPendientes(); if (pend.length < 2) return;
  const sd = await superDemoSaldo();
  if (sd.filas.some(x => x.fecha === hoy)) { await marcarEnviado('super-demo-ticket'); return; }
  let k = pend.length; while (k >= 2 && superDemoBoletos(k) * SUPER_DEMO.apuesta > sd.saldo) k--;
  if (k < 2) { await marcarEnviado('super-demo-ticket'); return; }
  const jug = pend.slice(0, k), boletos = superDemoBoletos(k), costo = boletos * SUPER_DEMO.apuesta, saldo = sd.saldo - costo;
  try {
    await axios.post(sbTickets(), [{ chat_id: 0, juego: 'super-pale', numeros: `${radar.join(',')}|${jug.map(p => p.clave).join(',')}|`, fecha: hoy, metodo: 'dia', origen: 'super-demo' }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ super-demo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('super-demo-error')) { await marcarEnviado('super-demo-error'); await ojoEnviar('⚠️ No pude guardar el ticket demo del Súper Palé. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('super-demo-ticket');
  await ojoEnviar(rcTicketDemo({ juego: 'SÚPER PALÉ', serie: 'S', titulo: 'DEMO · MÉTODO RADAR', etiqueta: 'NÚMEROS · RADAR DEL DÍA', radar, jug, detalle: [`${superParesLot(jug.map(p => p.clave)).length} PARES DE LOTERÍAS x 10`, rcDer(`${boletos.toLocaleString('en-US')} BOLETOS x RD$${SUPER_DEMO.apuesta}`, dinero(costo))], costo, antes: sd.saldo, despues: saldo, paga: ['GANA SI CADA NÚMERO SALE', 'DE 1ra EN LAS DOS LOTERÍAS', rcDer('PAGA POR RD$1:', dinero(SUPER_DEMO.pago))] }));
}
async function superDemoLiquidar() {
  const sd = await superDemoSaldo(), hoy = fechaRD(), premios = []; let cambio = false;
  for (const f of sd.filas.filter(x => !x.revisado)) {
    const fuente = sorteosOjoDia(f.fecha);
    if (!fuente) continue;
    const p = superDemoParse(f), anillo = new Set(superParesLot(p.claves).map(([a, b]) => [a, b].sort().join('+'))), antesN = p.avisados.size;
    for (const k of [...p.avisados]) if (!anillo.has(String(k).split('@')[1])) p.avisados.delete(k); // aciertos de la regla vieja (todas las parejas) fuera del anillo: ya no cuentan
    const limpiado = p.avisados.size !== antesN, hits = superDemoHits(p.radar, p.claves, fuente), nuevos = hits.filter(h => !p.avisados.has(h.key));
    const completo = f.fecha < hoy || p.claves.every(k => fuente[k] && fuente[k].numeros && fuente[k].numeros.length >= 3);
    if (!nuevos.length && !completo && !limpiado) continue;
    nuevos.forEach(h => p.avisados.add(h.key));
    const nombre = k => (fuente[k] && fuente[k].nombre) || k;
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { numeros: `${p.radar.join(',')}|${p.claves.join(',')}|${[...p.avisados].join(';')}`, aciertos: p.avisados.size, pago: p.avisados.size * SUPER_DEMO.pago * SUPER_DEMO.apuesta, ...(completo ? { revisado: true } : {}) }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cambio = true;
    for (const h of nuevos) premios.push({ lineas: [rcDer('PAREJA', h.key.split('@')[0]), 'LOTERÍAS (1ra de cada una)', ' ' + nombre(h.ka), ' ' + nombre(h.kb)], premio: SUPER_DEMO.pago * SUPER_DEMO.apuesta });
  }
  if (!cambio) return;
  const nuevo = await superDemoSaldo();
  if (premios.length) await ojoEnviar(rcPremio('SÚPER PALÉ', premios, nuevo.saldo));
  if (nuevo.saldo < superDemoBoletos(2) * SUPER_DEMO.apuesta && nuevo.filas.every(x => x.revisado)) await ojoEnviar(`🏁 <b>Se acabó la banca demo del Súper Palé</b>\n${superDemoTexto(nuevo)}`);
}
function superDemoTexto(sd) {
  const dias = sd.filas.map(f => ({ f: f.fecha, jug: superDemoBoletos(superDemoParse(f).claves.length) * SUPER_DEMO.apuesta, cob: Number(f.pago) || 0, hits: f.aciertos || 0, pend: !f.revisado })).sort((a, b) => (a.f < b.f ? 1 : -1)).slice(0, 7);
  const hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Banca: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(SUPER_DEMO.banca)})\n🔗 Súper palés que salieron: <b>${hits}</b> en ${sd.filas.length} día${sd.filas.length > 1 ? 's' : ''} jugado${sd.filas.length > 1 ? 's' : ''}\n\n` + dias.map(d => `• ${d.f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)} (${d.hits} acierto${d.hits === 1 ? '' : 's'})${d.pend ? ' · en juego' : ''}`).join('\n');
}
async function superDemoResumen() {
  const sd = await superDemoSaldo();
  if (!sd.filas.length) return '🔗 La banca demo del Súper Palé todavía no ha jugado.';
  return `🔗 <b>Banca demo del Súper Palé</b>\n${superDemoTexto(sd)}`;
}
async function superDemoCierre() {
  if (!yaEnviado('ojo-cierre') || yaEnviado('ojo-super-cierre')) return;
  const hoy = fechaRD(), sd = await superDemoSaldo(), f = sd.filas.find(x => x.fecha === hoy);
  if (!f) return;
  await marcarEnviado('ojo-super-cierre');
  const k = superDemoParse(f).claves.length, jug = superDemoBoletos(k) * SUPER_DEMO.apuesta, cob = Number(f.pago) || 0;
  await ojoEnviar(`🔗 <b>Demo Súper Palé — cierre de hoy</b>\n\nJugó ${dinero(jug)} (${k} loterías, ${superDemoBoletos(k).toLocaleString('en-US')} boletos) · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>\n🔗 Súper palés que salieron hoy: <b>${f.aciertos || 0}</b>\n\n🏦 Banca: <b>${dinero(sd.saldo)}</b> · acumulado ${signoRD(sd.cobrado - sd.jugado)}`);
}

// ── 🅰️ DEMOS DEL MÉTODO ANGUILA: las mismas bancas demo de Palé (RD$1,000) y Súper Palé (RD$6,000), pero jugando los 5 números de la prueba de las Anguila de la mañana ──
// Es una copia de las demos del Radar con otro origen en la tabla tickets ('pale-ang' y 'super-ang'), otras etiquetas y otro horario (se arman entre las 12:05 PM y la 1:30 PM).
const PALE_ANG = { banca: 2750, apuesta: 1, pagos: { '1-2': 1000, '1-3': 1000, '2-3': 100 }, etiqueta: { '1-2': '1ra y 2da', '1-3': '1ra y 3ra', '2-3': '2da y 3ra' } };
const PALE_ANG_FILA = 10 * PALE_ANG.apuesta; // 10 parejas por lotería
function paleAngPares(nums) { const o = []; for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++) o.push([nums[i], nums[j]]); return o; }
function paleAngPago(nums5, salio) { // salio = [1ra, 2da, 3ra]
  const pos = {}; salio.slice(0, 3).map(Number).forEach((n, i) => { if (pos[n] === undefined) pos[n] = i + 1; });
  const hits = []; let pago = 0;
  for (const [a, b] of paleAngPares(nums5)) {
    if (pos[a] === undefined || pos[b] === undefined) continue;
    const k = [pos[a], pos[b]].sort((x, y) => x - y).join('-'), p = (PALE_ANG.pagos[k] || 0) * PALE_ANG.apuesta;
    hits.push({ a, b, k, pago: p }); pago += p;
  }
  return { pago, hits };
}
async function paleAngSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.pale-ang&fecha=gte.${DEMO_DESDE}&select=id,fecha,metodo,numeros,revisado,aciertos,pago&order=id.asc&limit=20000`), { headers: SB_HEADERS(), timeout: 15000 });
  const filas = r.data, jugado = filas.length * PALE_ANG_FILA, cobrado = filas.reduce((s, x) => s + (Number(x.pago) || 0), 0);
  return { filas, jugado, cobrado, saldo: PALE_ANG.banca - jugado + cobrado };
}
async function paleAngArmar(radar) { // una vez al día: juega las loterías que todavía no han sorteado
  const hoy = fechaRD();
  if (hoy < DEMO_DESDE) return; // el demo nuevo (bancas de RD$750) arranca el 8 dic
  if (minutosActualesRD() < ANG_TEST.corte * 60 + 5 || yaEnviado('pale-ang-ticket') || radar.length < 5) return;
  const pend = ojoPendientes(); if (!pend.length) return;
  const sd = await paleAngSaldo();
  const yaHoy = new Set(sd.filas.filter(x => x.fecha === hoy).map(x => x.metodo));
  let saldo = sd.saldo; const jug = [];
  for (const p of pend) { if (yaHoy.has(p.clave)) continue; if (saldo < PALE_ANG_FILA) break; jug.push(p); saldo -= PALE_ANG_FILA; }
  if (!jug.length) { await marcarEnviado('pale-ang-ticket'); return; }
  try {
    await axios.post(sbTickets(), jug.map(p => ({ chat_id: 0, juego: 'pale', numeros: radar.join(','), fecha: hoy, metodo: p.clave, origen: 'pale-ang' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ pale-ang:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('pale-ang-error')) { await marcarEnviado('pale-ang-error'); await ojoEnviar('⚠️ No pude guardar el ticket demo del Palé · Anguila. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('pale-ang-ticket');
  const costo = jug.length * PALE_ANG_FILA, parcial = jug.length < pend.filter(p => !yaHoy.has(p.clave)).length;
  await ojoEnviar(rcTicketDemo({ juego: 'PALÉ', serie: 'PA', titulo: 'DEMO · MÉTODO ANGUILA', etiqueta: 'NÚMEROS · ANGUILA AM', radar, jug, detalle: [rcDer(`${jug.length * 10} JUGADAS x RD$${PALE_ANG.apuesta}`, dinero(costo))], costo, antes: sd.saldo, despues: saldo, paga: ['PAGA POR RD$1:', rcDer(' 1ra+2da / 1ra+3ra', dinero(PALE_ANG.pagos['1-2'])), rcDer(' 2da+3ra', dinero(PALE_ANG.pagos['2-3']))] }));
}
async function paleAngLiquidar() { // revisa los tickets con resultado; solo avisa cuando sale un palé
  const sd = await paleAngSaldo(), hoy = fechaRD(), pend = sd.filas.filter(x => !x.revisado);
  if (!pend.length) return;
  const premios = []; let cerrados = 0;
  for (const f of pend) {
    const fuente = sorteosOjoDia(f.fecha);
    if (!fuente) continue;
    const s = fuente[f.metodo], hayRes = s && s.numeros && s.numeros.length >= 3;
    if (!hayRes && f.fecha >= hoy) continue; // todavía no sortea
    const r = hayRes ? paleAngPago(String(f.numeros).split(',').map(Number), s.numeros) : { pago: 0, hits: [] };
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: r.hits.length, pago: r.pago }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cerrados++;
    if (r.hits.length) premios.push({ lineas: [rcDer('LOTERÍA', s.nombre), ...r.hits.flatMap((h, i) => [...(i ? [rcLinea('.')] : []), rcDer('PAREJA', `${f2o(h.a)}-${f2o(h.b)}`), rcDer('POSICIÓN', PALE_ANG.etiqueta[h.k])])], premio: r.pago });
  }
  if (!cerrados) return;
  const nuevo = await paleAngSaldo();
  if (premios.length) await ojoEnviar(rcPremio('PALÉ · ANGUILA', premios, nuevo.saldo));
  if (nuevo.saldo < PALE_ANG_FILA && nuevo.filas.every(x => x.revisado)) await ojoEnviar(`🏁 <b>Se acabó la banca demo del Palé · Anguila</b>\n${paleAngTexto(nuevo)}`);
}
function paleAngTexto(sd) {
  const por = {}; for (const f of sd.filas) { const d = (por[f.fecha] = por[f.fecha] || { jug: 0, cob: 0, hits: 0, pend: 0 }); d.jug += PALE_ANG_FILA; d.cob += Number(f.pago) || 0; d.hits += f.aciertos || 0; if (!f.revisado) d.pend++; }
  const dias = Object.entries(por).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 7);
  const neto = sd.cobrado - sd.jugado, hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(neto)}</b>\n🏦 Banca: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(PALE_ANG.banca)})\n🎲 Palés que salieron: <b>${hits}</b> en ${sd.filas.length} sorteos jugados\n\n` + dias.map(([f, d]) => `• ${f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)}${d.pend ? ` · ${d.pend} sin resultado` : ''}`).join('\n');
}
async function paleAngResumen() {
  const sd = await paleAngSaldo();
  if (!sd.filas.length) return '💵 La banca demo del Palé · Anguila todavía no ha jugado.';
  return `💵 <b>Banca demo del Palé · Anguila</b>\n${paleAngTexto(sd)}`;
}
async function paleAngCierre() { // después del cierre del día: lo jugado, lo cobrado y la banca
  if (!yaEnviado('ojo-cierre') || yaEnviado('ojo-pale-ang-cierre')) return;
  const hoy = fechaRD(), sd = await paleAngSaldo(), h = sd.filas.filter(x => x.fecha === hoy);
  if (!h.length) return;
  await marcarEnviado('ojo-pale-ang-cierre');
  const jug = h.length * PALE_ANG_FILA, cob = h.reduce((s, x) => s + (Number(x.pago) || 0), 0), hits = h.reduce((s, x) => s + (x.aciertos || 0), 0), sinRes = h.filter(x => !x.revisado).length;
  await ojoEnviar(`💵 <b>Demo Palé · Anguila — cierre de hoy</b>\n\nJugó ${dinero(jug)} en ${h.length} loterías · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>\n🎲 Palés que salieron hoy: <b>${hits}</b>${sinRes ? `\n(${sinRes} sorteo${sinRes > 1 ? 's' : ''} sin resultado)` : ''}\n\n🏦 Banca: <b>${dinero(sd.saldo)}</b> · acumulado ${signoRD(sd.cobrado - sd.jugado)}`);
}
// ── 🔗 SÚPER PALÉ DEMO · ANGUILA (copia de la demo del Radar, pero con los 5 números de las Anguila de la mañana)
// (cabecera original:) SÚPER PALÉ DEMO: dinero ficticio (banca RD$6,000). Cada día juega las 10 parejas de números en cada pareja de loterías que faltan ──
// Boleto = una pareja de números + dos loterías distintas; gana si cada número sale de 1ra en una de las dos. Paga RD$3,000 por RD$1.
// Se guarda en tickets (origen 'super-ang', una fila por día: números|loterías jugadas|aciertos ya avisados).
const SUPER_ANG = { banca: 2750, apuesta: 1, pago: 3000 };
const superAngBoletos = superBoletosAnillo;
function superAngParse(f) { const [n = '', l = '', a = ''] = String(f.numeros || '').split('|'); return { radar: n.split(',').filter(Boolean).map(Number), claves: l.split(',').filter(Boolean), avisados: new Set(a.split(';').filter(Boolean)) }; }
function superAngHits(radar, claves, fuente) {
  const prim = {}; for (const k of claves) { const s = fuente[k]; if (s && s.numeros && s.numeros.length >= 3) prim[k] = +s.numeros[0]; }
  const hits = [];
  for (const [ka, kb] of superParesLot(claves)) {
    if (!(ka in prim) || !(kb in prim)) continue;
    const u = prim[ka], v = prim[kb];
    if (u !== v && radar.includes(u) && radar.includes(v)) { const [x, y] = [ka, kb].sort(); hits.push({ u, v, ka, kb, key: `${f2o(Math.min(u, v))}-${f2o(Math.max(u, v))}@${x}+${y}` }); }
  }
  return hits;
}
async function superAngSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.super-ang&fecha=gte.${DEMO_DESDE}&select=id,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=5000`), { headers: SB_HEADERS(), timeout: 15000 });
  const filas = r.data; let jugado = 0, cobrado = 0;
  for (const f of filas) { jugado += superAngBoletos(superAngParse(f).claves.length) * SUPER_ANG.apuesta; cobrado += Number(f.pago) || 0; }
  return { filas, jugado, cobrado, saldo: SUPER_ANG.banca - jugado + cobrado };
}
// ── 🎯 RETO LEIDSA: demo aparte (no toca ningún método original). Reglas de Leidsa en línea (leidsa.com/play):
// Súper Palé = "[lotería] + Leidsa", RD$1 por combinación, el orden no importa, paga RD$3,000 por RD$1.
// Cada día, desde las 7:30 AM, juega los 2 primeros números del Radar en cada pareja "lotería + Leidsa" que siga abierta (tope RD$8/día).
// Fondo demo RD$25 (el mismo balance real que tiene en Leidsa). Se guarda en tickets (origen 'reto-leidsa', una fila por día: números|loterías|aciertos ya avisados).
// ⚠️ La lista RETO.loterias y sus horas de cierre se editan aquí: 'cierra' (opcional, ej. '1:30 PM') manda sobre la hora del sorteo. Quita o agrega según lo que muestre Leidsa en línea.
const RETO = {
  banca: 2025, /* 25 iniciales + RD$2,000 añadidos el 24 dic 2026 */ apuesta: 1, pago: 3000, tope: 8, desde: '2026-12-16', margen: 5, numeros: 2,
  loterias: [{ k: 'laprimera' }, { k: 'lotedom' }, { k: 'suerte' }, { k: 'real_t' }, { k: 'gana_mas' }, { k: 'laprimera_n' }, { k: 'loteka' }, { k: 'nacional' }]
};
function retoFmt(m) { const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0'); return `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`; }
function retoCierreMin(cfg) { // minuto en que cierra la pareja "X + Leidsa": lo primero que ocurra entre las dos loterías, menos el margen
  const so = sorteosOjo(), sx = so[cfg.k], sl = so.leidsa;
  const mx = cfg.cierra ? horaTextoAMinutos(cfg.cierra) : (sx ? horaTextoAMinutos(horaDeHoy(cfg.k, sx.hora)) : null);
  const ml = sl ? horaTextoAMinutos(horaDeHoy('leidsa', sl.hora)) : null;
  if (mx === null || ml === null) return null;
  return Math.min(mx, ml) - RETO.margen;
}
const retoNombre = k => ((sorteosOjo()[k] || {}).nombre || k);
function retoParse(f) { const [n = '', l = '', a = ''] = String(f.numeros || '').split('|'); return { nums: n.split(',').filter(Boolean).map(Number), claves: l.split(',').filter(Boolean), avisados: new Set(a.split(';').filter(Boolean)) }; }
function retoHits(nums, claves, fuente) {
  const L = fuente.leidsa, l1 = L && L.numeros && L.numeros.length >= 3 ? +L.numeros[0] : null, hits = [];
  if (l1 === null || nums.length < 2) return hits;
  const [a, b] = nums;
  for (const k of claves) {
    const s = fuente[k]; if (!s || !s.numeros || s.numeros.length < 3) continue;
    const x = +s.numeros[0];
    if ((x === a && l1 === b) || (x === b && l1 === a)) hits.push({ k, x, l1, key: `${f2o(a)}-${f2o(b)}@${k}` });
  }
  return hits;
}
async function retoSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.reto-leidsa&fecha=gte.${RETO.desde}&select=id,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=2000`), { headers: SB_HEADERS(), timeout: 15000 });
  let jugado = 0, cobrado = 0;
  for (const f of r.data) { jugado += retoParse(f).claves.length * RETO.apuesta; cobrado += Number(f.pago) || 0; }
  return { filas: r.data, jugado, cobrado, saldo: RETO.banca - jugado + cobrado };
}
async function retoArmar(radar) {
  const hoy = fechaRD(), ahora = minutosActualesRD();
  if (hoy < RETO.desde || ahora < OJO.minManana || yaEnviado('reto-ticket') || !radar || radar.length < RETO.numeros) return;
  const sd = await retoSaldo();
  if (sd.filas.some(x => x.fecha === hoy)) { await marcarEnviado('reto-ticket'); return; }
  const abiertas = RETO.loterias.map(c => ({ k: c.k, cierre: retoCierreMin(c) })).filter(p => p.cierre !== null && p.cierre > ahora).sort((a, b) => a.cierre - b.cierre);
  const k = Math.min(abiertas.length, RETO.tope, Math.floor(sd.saldo / RETO.apuesta));
  if (k < 1) { await marcarEnviado('reto-ticket'); const ultF = sd.filas.reduce((m, x) => (x.fecha > m ? x.fecha : m), ''), ayerF = new Date(Date.parse(hoy + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10); if (sd.saldo < RETO.apuesta && ultF === ayerF && !yaEnviado('reto-fin')) { await marcarEnviado('reto-fin'); await ojoEnviar(`🏁 <b>Se acabó el fondo del Reto Leidsa</b>\n${retoTexto(sd)}`); } return; }
  const jug = abiertas.slice(0, k), nums = radar.slice(0, RETO.numeros), costo = k * RETO.apuesta, despues = sd.saldo - costo;
  try {
    await axios.post(sbTickets(), [{ chat_id: 0, juego: 'super-pale', numeros: `${nums.join(',')}|${jug.map(p => p.k).join(',')}|`, fecha: hoy, metodo: 'dia', origen: 'reto-leidsa' }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ reto-leidsa:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('reto-error')) { await marcarEnviado('reto-error'); await ojoEnviar('⚠️ No pude guardar el ticket del Reto Leidsa. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('reto-ticket');
  const lineas = jug.map((p, i) => `${String(i + 1).padStart(2, '0')} ${retoNombre(p.k).slice(0, 17).padEnd(17)} ${retoFmt(p.cierre).padStart(8)}`);
  const rec = rcEnvolver([rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('RETO LEIDSA · DEMO'), rcLinea('='),
    rcDer('JUEGO', 'SÚPER PALÉ'), rcDer('FECHA', rcFecha(hoy)), rcDer('HORA', horaRD()), rcDer('TICKET', `RL-${hoy.replace(/-/g, '')}`), rcLinea(),
    'NÚMEROS · RADAR', ' ' + nums.map(f2o).join('  '), rcLinea(),
    `JUGAR "LOTERÍA + LEIDSA" (${k})`, rcDer(' LOTERÍA', 'CIERRA'), ...lineas, rcLinea(),
    rcDer(`${k} COMBINACIONES x RD$${RETO.apuesta}`, dinero(costo)), rcLinea(),
    rcDer('FONDO ANTES', dinero(sd.saldo)), rcDer('FONDO DESPUÉS', dinero(despues)), rcLinea(),
    'GANA SI LOS 2 NÚMEROS SALEN', 'DE 1ra: UNO EN LA LOTERÍA', 'Y EL OTRO EN LEIDSA (SIN ORDEN)', rcDer('PAGA POR RD$1:', dinero(RETO.pago)), rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('=')]);
  await ojoEnviar(rec + `\n🎯 <b>Reto Leidsa de hoy</b>: en leidsa.com/play, en cada lotería de la lista, pestaña <b>Súper Palé</b>, elige <b>${nums.map(f2o).join(' y ')}</b> (RD$1). Hora límite en la lista; cierra la más temprana primero.`);
}
async function retoLiquidar() {
  const sd = await retoSaldo(), hoy = fechaRD(), premios = []; let cambio = false;
  for (const f of sd.filas.filter(x => !x.revisado)) {
    const fuente = sorteosOjoDia(f.fecha); if (!fuente) continue;
    const p = retoParse(f), nuevos = retoHits(p.nums, p.claves, fuente).filter(h => !p.avisados.has(h.key));
    const lei = fuente.leidsa, leiListo = lei && lei.numeros && lei.numeros.length >= 3;
    const completo = f.fecha < hoy || (leiListo && p.claves.every(k => fuente[k] && fuente[k].numeros && fuente[k].numeros.length >= 3));
    if (!nuevos.length && !completo) continue;
    nuevos.forEach(h => p.avisados.add(h.key));
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { numeros: `${p.nums.join(',')}|${p.claves.join(',')}|${[...p.avisados].join(';')}`, aciertos: p.avisados.size, pago: p.avisados.size * RETO.pago * RETO.apuesta, ...(completo ? { revisado: true } : {}) }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cambio = true;
    for (const h of nuevos) premios.push({ lineas: [rcDer('NÚMEROS', p.nums.map(f2o).join('-')), 'LOTERÍAS (1ra de cada una)', ' ' + (fuente[h.k] ? fuente[h.k].nombre : h.k) + ` → ${f2o(h.x)}`, ' Leidsa → ' + f2o(h.l1)], premio: RETO.pago * RETO.apuesta });
  }
  if (!cambio) return;
  const nuevo = await retoSaldo();
  if (premios.length) await ojoEnviar(rcPremio('RETO LEIDSA · SÚPER PALÉ', premios, nuevo.saldo));
}
function retoTexto(sd) {
  const dias = sd.filas.map(f => ({ f: f.fecha, jug: retoParse(f).claves.length * RETO.apuesta, cob: Number(f.pago) || 0, hits: f.aciertos || 0, pend: !f.revisado, nums: retoParse(f).nums })).sort((a, b) => (a.f < b.f ? 1 : -1)).slice(0, 7);
  const hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Fondo: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(RETO.banca)})\n🎯 Súper palés que salieron: <b>${hits}</b> en ${sd.filas.length} día${sd.filas.length === 1 ? '' : 's'} jugado${sd.filas.length === 1 ? '' : 's'}` + (dias.length ? '\n\n' + dias.map(d => `• ${d.f}: ${d.nums.map(f2o).join('-')} · jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)} (${d.hits} acierto${d.hits === 1 ? '' : 's'})${d.pend ? ' · en juego' : ''}`).join('\n') : '');
}
async function retoResumen() {
  const sd = await retoSaldo();
  if (!sd.filas.length) return `🎯 <b>Reto Leidsa</b>\nArranca el ${RETO.desde} con ${dinero(RETO.banca)}: 2 números del Radar en "lotería + Leidsa", RD$1 cada pareja, máximo ${dinero(RETO.tope)} al día.`;
  const su = retoSueltos(sd.filas);
  return `🎯 <b>Reto Leidsa</b>\n${retoTexto(sd)}` + (su.slots ? `\n🔎 Aciertos sueltos: <b>${su.hits}</b> en ${su.slots} sorteos (un número del Reto salió de 1ro)` : '') + '\n\n' + await retoQResumen();
}
async function retoCierre() {
  if (!yaEnviado('ojo-cierre') || yaEnviado('ojo-reto-cierre')) return;
  const hoy = fechaRD(), sd = await retoSaldo(), f = sd.filas.find(x => x.fecha === hoy);
  if (!f) return;
  await marcarEnviado('ojo-reto-cierre');
  const p = retoParse(f), jug = p.claves.length * RETO.apuesta, cob = Number(f.pago) || 0;
  await ojoEnviar(`🎯 <b>Reto Leidsa — cierre de hoy</b>\n\nNúmeros ${p.nums.map(f2o).join(' y ')} · jugó ${dinero(jug)} (${p.claves.length} parejas) · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>\n🎯 Súper palés hoy: <b>${f.aciertos || 0}</b>${(() => { const su = retoSueltos([f]); return su.slots ? `\n🔎 Aciertos sueltos hoy: <b>${su.hits}</b> en ${su.slots} sorteos` : ''; })()}\n\n🏦 Fondo: <b>${dinero(sd.saldo)}</b> · acumulado ${signoRD(sd.cobrado - sd.jugado)}`);
}
async function comandoReto(chatId) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  try { return await retoResumen(); } catch (e) { console.error('⚠️ reto:', e.message); return 'No pude leer el Reto ahora. Intenta en un momento.'; }
}
// ── 🎯 Aciertos sueltos del Reto Leidsa: cuántas veces uno de los 2 números salió de 1ro en alguno de los sorteos jugados (se mide más rápido que la pareja completa) ──
function retoSueltos(filas) {
  let hits = 0, slots = 0;
  for (const f of filas) {
    const fuente = sorteosOjoDia(f.fecha); if (!fuente) continue;
    const p = retoParse(f);
    for (const k of [...p.claves, 'leidsa']) { const s = fuente[k]; if (s && s.numeros && s.numeros.length >= 3) { slots++; if (p.nums.includes(+s.numeros[0])) hits++; } }
  }
  return { hits, slots };
}
// ── 🎯 RETO QUINIELA (demo aparte): 1 número del Radar en cada lotería de la lista, RD$1 c/u, tope RD$8/día, fondo RD$25. Paga 60/8/4 por RD$1 (1.º/2.º/3.º) ──
const RETOQ = { banca: 2025, /* 25 iniciales + RD$2,000 añadidos el 24 dic 2026 */ apuesta: 1, pagos: [60, 8, 4], tope: 8 };
function retoQCierreMin(cfg) { const s = sorteosOjo()[cfg.k], m = cfg.cierra ? horaTextoAMinutos(cfg.cierra) : (s ? horaTextoAMinutos(horaDeHoy(cfg.k, s.hora)) : null); return m === null ? null : m - RETO.margen; }
function retoQParse(f) { const [n = '', l = '', a = ''] = String(f.numeros || '').split('|'); return { num: n === '' ? null : Number(n), claves: l.split(',').filter(Boolean), avisados: new Set(a.split(';').filter(Boolean)) }; }
const retoQPago = p => [...p.avisados].reduce((s, k) => s + (RETOQ.pagos[+String(k).split(':')[1]] || 0) * RETOQ.apuesta, 0);
async function retoQSaldo() {
  const r = await axios.get(sbTickets(`?origen=eq.reto-quiniela&fecha=gte.${RETO.desde}&select=id,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=2000`), { headers: SB_HEADERS(), timeout: 15000 });
  let jugado = 0, cobrado = 0;
  for (const f of r.data) { jugado += retoQParse(f).claves.length * RETOQ.apuesta; cobrado += Number(f.pago) || 0; }
  return { filas: r.data, jugado, cobrado, saldo: RETOQ.banca - jugado + cobrado };
}
async function retoQArmar(radar) {
  const hoy = fechaRD(), ahora = minutosActualesRD();
  if (hoy < RETO.desde || ahora < OJO.minManana || yaEnviado('retoq-ticket') || !radar || !radar.length) return;
  const sd = await retoQSaldo();
  if (sd.filas.some(x => x.fecha === hoy)) { await marcarEnviado('retoq-ticket'); return; }
  const abiertas = RETO.loterias.map(c => ({ k: c.k, cierre: retoQCierreMin(c) })).filter(p => p.cierre !== null && p.cierre > ahora).sort((a, b) => a.cierre - b.cierre);
  const k = Math.min(abiertas.length, RETOQ.tope, Math.floor(sd.saldo / RETOQ.apuesta));
  if (k < 1) { await marcarEnviado('retoq-ticket'); return; }
  const jug = abiertas.slice(0, k), n = radar[0], costo = k * RETOQ.apuesta, despues = sd.saldo - costo;
  try {
    await axios.post(sbTickets(), [{ chat_id: 0, juego: 'quiniela', numeros: `${n}|${jug.map(p => p.k).join(',')}|`, fecha: hoy, metodo: 'dia', origen: 'reto-quiniela' }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ reto-quiniela:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('retoq-error')) { await marcarEnviado('retoq-error'); await ojoEnviar('⚠️ No pude guardar el ticket del Reto Quiniela. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('retoq-ticket');
  const lineas = jug.map((p, i) => `${String(i + 1).padStart(2, '0')} ${retoNombre(p.k).slice(0, 17).padEnd(17)} ${retoFmt(p.cierre).padStart(8)}`);
  const rec = rcEnvolver([rcLinea('='), rcCentro('REYDIS RADAR PRO'), rcCentro('RETO QUINIELA · DEMO'), rcLinea('='),
    rcDer('JUEGO', 'QUINIELA'), rcDer('FECHA', rcFecha(hoy)), rcDer('HORA', horaRD()), rcDer('TICKET', `RQ-${hoy.replace(/-/g, '')}`), rcLinea(),
    'NÚMERO · RADAR', ' ' + f2o(n), rcLinea(),
    `JUGAR EN (${k})`, rcDer(' LOTERÍA', 'CIERRA'), ...lineas, rcLinea(),
    rcDer(`${k} JUGADAS x RD$${RETOQ.apuesta}`, dinero(costo)), rcLinea(),
    rcDer('FONDO ANTES', dinero(sd.saldo)), rcDer('FONDO DESPUÉS', dinero(despues)), rcLinea(),
    'PAGA POR RD$1:', rcDer(' 1.er PREMIO', dinero(RETOQ.pagos[0])), rcDer(' 2.º PREMIO', dinero(RETOQ.pagos[1])), rcDer(' 3.er PREMIO', dinero(RETOQ.pagos[2])), rcLinea('='), rcCentro('SOLO PRÁCTICA · SIN DINERO'), rcLinea('=')]);
  await ojoEnviar(rec);
}
async function retoQLiquidar() {
  const sd = await retoQSaldo(), hoy = fechaRD(), premios = []; let cambio = false;
  for (const f of sd.filas.filter(x => !x.revisado)) {
    const fuente = sorteosOjoDia(f.fecha); if (!fuente) continue;
    const p = retoQParse(f), nuevos = [];
    for (const k of p.claves) {
      const s = fuente[k]; if (!s || !s.numeros || s.numeros.length < 3) continue;
      const pos = s.numeros.slice(0, 3).map(Number).indexOf(p.num); if (pos < 0) continue;
      const key = `${f2o(p.num)}@${k}:${pos}`; if (!p.avisados.has(key)) nuevos.push({ k, pos, key, nombre: s.nombre });
    }
    const completo = f.fecha < hoy || p.claves.every(k => fuente[k] && fuente[k].numeros && fuente[k].numeros.length >= 3);
    if (!nuevos.length && !completo) continue;
    nuevos.forEach(h => p.avisados.add(h.key));
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { numeros: `${p.num}|${p.claves.join(',')}|${[...p.avisados].join(';')}`, aciertos: p.avisados.size, pago: retoQPago(p), ...(completo ? { revisado: true } : {}) }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cambio = true;
    for (const h of nuevos) premios.push({ lineas: [rcDer('NÚMERO', f2o(p.num)), ' ' + h.nombre, rcDer(' SALIÓ DE', `${h.pos + 1}.º`)], premio: RETOQ.pagos[h.pos] * RETOQ.apuesta });
  }
  if (!cambio) return;
  const nuevo = await retoQSaldo();
  if (premios.length) await ojoEnviar(rcPremio('RETO QUINIELA', premios, nuevo.saldo));
}
function retoQTexto(sd) {
  const dias = sd.filas.map(f => { const p = retoQParse(f); return { f: f.fecha, n: p.num, jug: p.claves.length * RETOQ.apuesta, cob: Number(f.pago) || 0, hits: f.aciertos || 0, pend: !f.revisado }; }).sort((a, b) => (a.f < b.f ? 1 : -1)).slice(0, 7);
  const hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Fondo: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(RETOQ.banca)})\n🎯 Premios que salieron: <b>${hits}</b> en ${sd.filas.length} día${sd.filas.length === 1 ? '' : 's'} jugado${sd.filas.length === 1 ? '' : 's'}` + (dias.length ? '\n\n' + dias.map(d => `• ${d.f}: ${f2o(d.n)} · jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)} (${d.hits} premio${d.hits === 1 ? '' : 's'})${d.pend ? ' · en juego' : ''}`).join('\n') : '');
}
async function retoQResumen() {
  const sd = await retoQSaldo();
  if (!sd.filas.length) return `🎯 <b>Reto Quiniela</b>\nArranca el ${RETO.desde} con ${dinero(RETOQ.banca)}: el número 1 del Radar en cada lotería de la lista, RD$1 cada una, máximo ${dinero(RETOQ.tope)} al día. Paga 60/8/4.`;
  return `🎯 <b>Reto Quiniela</b>\n${retoQTexto(sd)}`;
}
async function retoQCierre() {
  if (!yaEnviado('ojo-cierre') || yaEnviado('ojo-retoq-cierre')) return;
  const hoy = fechaRD(), sd = await retoQSaldo(), f = sd.filas.find(x => x.fecha === hoy);
  if (!f) return;
  await marcarEnviado('ojo-retoq-cierre');
  const p = retoQParse(f), jug = p.claves.length * RETOQ.apuesta, cob = Number(f.pago) || 0;
  await ojoEnviar(`🎯 <b>Reto Quiniela — cierre de hoy</b>\n\nNúmero ${f2o(p.num)} · jugó ${dinero(jug)} (${p.claves.length} loterías) · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>\n🎯 Premios hoy: <b>${f.aciertos || 0}</b>\n\n🏦 Fondo: <b>${dinero(sd.saldo)}</b> · acumulado ${signoRD(sd.cobrado - sd.jugado)}`);
}

// ── 🎯 /api/reto: datos de Jugadas 4 · Reto Leidsa para la app (solo lectura, dinero ficticio) ──
async function retoDatosApp() {
  const hoyF = fechaRD(), out = { desde: RETO.desde, dias: 15, hoy: hoyF, retos: [] };
  const defs = [
    { id: 'leidsa', nombre: 'Súper Palé · lotería + Leidsa', banca: RETO.banca, saldo: retoSaldo, parse: f => { const p = retoParse(f); return { nums: p.nums, claves: p.claves }; }, extra: ['leidsa'] },
    { id: 'quiniela', nombre: 'Quiniela', banca: RETOQ.banca, saldo: retoQSaldo, parse: f => { const p = retoQParse(f); return { nums: p.num === null ? [] : [p.num], claves: p.claves }; }, extra: [] }
  ];
  for (const d of defs) {
    const sd = await d.saldo(); let sueltos = 0, slots = 0, aciertos = 0;
    const dias = sd.filas.map(f => { const p = d.parse(f); aciertos += f.aciertos || 0; const fu = sorteosOjoDia(f.fecha) || {};
      for (const k of [...p.claves, ...d.extra]) { const x = fu[k]; if (x && x.numeros && x.numeros.length >= 3) { slots++; if (p.nums.includes(+x.numeros[0])) sueltos++; } }
      return { fecha: f.fecha, nums: p.nums, jugo: p.claves.length * RETO.apuesta, cobro: Number(f.pago) || 0, aciertos: f.aciertos || 0, cerrado: !!f.revisado }; }).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
    const ult = sd.filas.length ? sd.filas[sd.filas.length - 1] : null; let hoy = null;
    if (ult) {
      const p = d.parse(ult), fu = sorteosOjoDia(ult.fecha) || {};
      const fila = k => { const x = fu[k]; return { clave: k, nombre: x ? x.nombre : k, hora: x ? horaDeHoy(k, x.hora) : '', res: x && x.numeros && x.numeros.length >= 3 ? x.numeros.slice(0, 3).map(Number) : null }; };
      hoy = { fecha: ult.fecha, nums: p.nums, cerrado: !!ult.revisado, jugadas: [...d.extra.map(fila), ...p.claves.map(fila)] };
    }
    out.retos.push({ id: d.id, nombre: d.nombre, banca: d.banca, jugado: sd.jugado, cobrado: sd.cobrado, saldo: sd.saldo, aciertos, sueltos, slots, hoy, dias: dias.slice(0, 14) });
  }
  return out;
}
app.get('/api/reto', async (req, res) => { if (!SUPABASE_ACTIVO) return res.json({ retos: [], desde: RETO.desde }); try { res.json(await retoDatosApp()); } catch (e) { console.error('⚠️ /api/reto:', e.message); res.status(500).json({ error: e.message }); } });
// ── 🛒 AVISO DE COMPRA DEL SÚPER PALÉ (12:30 PM): qué loterías siguen abiertas y hasta qué hora comprar. Solo informa; no cambia ningún método. ──
async function superCompraAviso(radar) {
  const am = minutosActualesRD();
  if (am >= OJO.minManana && am < 12 * 60 && Array.isArray(radar) && radar.length >= 5 && !yaEnviado('super-compra-am')) { // 7:30 AM: con el Radar, cuando todas las loterías siguen abiertas
    const abiertas = ojoPendientes().filter(p => p.m > am + 5); if (abiertas.length < 2) return;
    await marcarEnviado('super-compra-am');
    const prs = []; for (let i = 0; i < radar.length; i++) for (let j = i + 1; j < radar.length; j++) prs.push(`${f2o(radar[i])}-${f2o(radar[j])}`);
    await ojoEnviar(`🛒 <b>Súper Palé de hoy — Radar</b>\n\n📡 Números: <b>${radar.map(f2o).join(' · ')}</b>\n🔗 Parejas: ${prs.join('  ')}\n\n⏰ Para que entren todas las loterías, compra antes de <b>${abiertas[0].hora}</b> (${abiertas[0].nombre}).\nLas de la noche cierran más tarde: Loteka ${retoFmt(horaTextoAMinutos(horaDeHoy('loteka', '7:55 PM')) - 5)}, Leidsa y Nacional hasta las 8:50 PM.\n<i>Cada pareja vale hasta la hora de la primera de las dos loterías.</i>`);
    return;
  }
  const ahora = minutosActualesRD();
  if (ahora < 12 * 60 + 30 || ahora > 14 * 60 || yaEnviado('super-compra')) return;
  const pk = ANG_PICKS_HOY.fecha === fechaRD() ? ANG_PICKS_HOY.pick : null;
  const pend = ojoPendientes().filter(p => p.m > ahora + 5); if (!pk || pend.length < 2) return; // solo las que aún se pueden comprar (cierran ≥5 min después de ahora)
  await marcarEnviado('super-compra');
  const lista = pend.map(p => `• ${p.hora} · ${p.nombre}`).join('\n');
  const tarde = pend.filter(p => p.m >= 19 * 60 + 45), nTarde = tarde.length;
  const hLim = (arr) => arr.length ? arr[0].hora : '';
  const pares = arr => { const r = []; for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) r.push(`${f2o(arr[i])}-${f2o(arr[j])}`); return r.join('  '); };
  await ojoEnviar(`🛒 <b>Súper Palé de hoy — para comprar a tiempo</b>\n\n🅰️ Anguila: <b>${pk.map(f2o).join(' · ')}</b>\n📡 Radar: <b>${(radar || []).map(f2o).join(' · ')}</b>\n\n<b>Loterías abiertas ahora</b> (cada una cierra 5 minutos antes de su sorteo; las horas son las del sorteo):\n${lista}\n\n⏰ Cada pareja de loterías vale <b>hasta la hora de la primera</b> de las dos. Si compras a las 7:45 PM solo quedan ${nTarde} lotería${nTarde === 1 ? '' : 's'} (${tarde.map(x => x.nombre).join(', ') || 'ninguna'}) y las de la tarde ya no entran.\n💡 Para que entren todas, compra antes de ${hLim(pend)}.\n\n🔗 Parejas de números (Anguila): ${pares(pk)}\n<i>Gana si cada número sale de 1ra en una de las dos loterías.</i>`);
}
async function superAngArmar(radar) {
  const hoy = fechaRD();
  if (hoy < DEMO_DESDE) return; // el demo nuevo (bancas de RD$750) arranca el 8 dic
  if (minutosActualesRD() < ANG_TEST.corte * 60 + 5 || yaEnviado('super-ang-ticket') || radar.length < 5) return;
  const pend = ojoPendientes(); if (pend.length < 2) return;
  const sd = await superAngSaldo();
  if (sd.filas.some(x => x.fecha === hoy)) { await marcarEnviado('super-ang-ticket'); return; }
  let k = pend.length; while (k >= 2 && superAngBoletos(k) * SUPER_ANG.apuesta > sd.saldo) k--;
  if (k < 2) { await marcarEnviado('super-ang-ticket'); return; }
  const jug = pend.slice(0, k), boletos = superAngBoletos(k), costo = boletos * SUPER_ANG.apuesta, saldo = sd.saldo - costo;
  try {
    await axios.post(sbTickets(), [{ chat_id: 0, juego: 'super-pale', numeros: `${radar.join(',')}|${jug.map(p => p.clave).join(',')}|`, fecha: hoy, metodo: 'dia', origen: 'super-ang' }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) {
    console.error('⚠️ super-ang:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message);
    if (!yaEnviado('super-ang-error')) { await marcarEnviado('super-ang-error'); await ojoEnviar('⚠️ No pude guardar el ticket demo del Súper Palé · Anguila. Aviso a Claude para revisarlo.'); }
    return;
  }
  await marcarEnviado('super-ang-ticket');
  await ojoEnviar(rcTicketDemo({ juego: 'SÚPER PALÉ', serie: 'SA', titulo: 'DEMO · MÉTODO ANGUILA', etiqueta: 'NÚMEROS · ANGUILA AM', radar, jug, detalle: [`${superParesLot(jug.map(p => p.clave)).length} PARES DE LOTERÍAS x 10`, rcDer(`${boletos.toLocaleString('en-US')} BOLETOS x RD$${SUPER_ANG.apuesta}`, dinero(costo))], costo, antes: sd.saldo, despues: saldo, paga: ['GANA SI CADA NÚMERO SALE', 'DE 1ra EN LAS DOS LOTERÍAS', rcDer('PAGA POR RD$1:', dinero(SUPER_ANG.pago))] }));
}
async function superAngLiquidar() {
  const sd = await superAngSaldo(), hoy = fechaRD(), premios = []; let cambio = false;
  for (const f of sd.filas.filter(x => !x.revisado)) {
    const fuente = sorteosOjoDia(f.fecha);
    if (!fuente) continue;
    const p = superAngParse(f), anillo = new Set(superParesLot(p.claves).map(([a, b]) => [a, b].sort().join('+'))), antesN = p.avisados.size;
    for (const k of [...p.avisados]) if (!anillo.has(String(k).split('@')[1])) p.avisados.delete(k); // aciertos de la regla vieja (todas las parejas) fuera del anillo: ya no cuentan
    const limpiado = p.avisados.size !== antesN, hits = superAngHits(p.radar, p.claves, fuente), nuevos = hits.filter(h => !p.avisados.has(h.key));
    const completo = f.fecha < hoy || p.claves.every(k => fuente[k] && fuente[k].numeros && fuente[k].numeros.length >= 3);
    if (!nuevos.length && !completo && !limpiado) continue;
    nuevos.forEach(h => p.avisados.add(h.key));
    const nombre = k => (fuente[k] && fuente[k].nombre) || k;
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { numeros: `${p.radar.join(',')}|${p.claves.join(',')}|${[...p.avisados].join(';')}`, aciertos: p.avisados.size, pago: p.avisados.size * SUPER_ANG.pago * SUPER_ANG.apuesta, ...(completo ? { revisado: true } : {}) }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cambio = true;
    for (const h of nuevos) premios.push({ lineas: [rcDer('PAREJA', h.key.split('@')[0]), 'LOTERÍAS (1ra de cada una)', ' ' + nombre(h.ka), ' ' + nombre(h.kb)], premio: SUPER_ANG.pago * SUPER_ANG.apuesta });
  }
  if (!cambio) return;
  const nuevo = await superAngSaldo();
  if (premios.length) await ojoEnviar(rcPremio('SÚPER PALÉ · ANGUILA', premios, nuevo.saldo));
  if (nuevo.saldo < superAngBoletos(2) * SUPER_ANG.apuesta && nuevo.filas.every(x => x.revisado)) await ojoEnviar(`🏁 <b>Se acabó la banca demo del Súper Palé · Anguila</b>\n${superAngTexto(nuevo)}`);
}
function superAngTexto(sd) {
  const dias = sd.filas.map(f => ({ f: f.fecha, jug: superAngBoletos(superAngParse(f).claves.length) * SUPER_ANG.apuesta, cob: Number(f.pago) || 0, hits: f.aciertos || 0, pend: !f.revisado })).sort((a, b) => (a.f < b.f ? 1 : -1)).slice(0, 7);
  const hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Banca: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(SUPER_ANG.banca)})\n🔗 Súper palés que salieron: <b>${hits}</b> en ${sd.filas.length} día${sd.filas.length > 1 ? 's' : ''} jugado${sd.filas.length > 1 ? 's' : ''}\n\n` + dias.map(d => `• ${d.f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)} (${d.hits} acierto${d.hits === 1 ? '' : 's'})${d.pend ? ' · en juego' : ''}`).join('\n');
}
async function superAngResumen() {
  const sd = await superAngSaldo();
  if (!sd.filas.length) return '🔗 La banca demo del Súper Palé · Anguila todavía no ha jugado.';
  return `🔗 <b>Banca demo del Súper Palé · Anguila</b>\n${superAngTexto(sd)}`;
}
async function superAngCierre() {
  if (!yaEnviado('ojo-cierre') || yaEnviado('ojo-super-ang-cierre')) return;
  const hoy = fechaRD(), sd = await superAngSaldo(), f = sd.filas.find(x => x.fecha === hoy);
  if (!f) return;
  await marcarEnviado('ojo-super-ang-cierre');
  const k = superAngParse(f).claves.length, jug = superAngBoletos(k) * SUPER_ANG.apuesta, cob = Number(f.pago) || 0;
  await ojoEnviar(`🔗 <b>Demo Súper Palé · Anguila — cierre de hoy</b>\n\nJugó ${dinero(jug)} (${k} loterías, ${superAngBoletos(k).toLocaleString('en-US')} boletos) · cobró ${dinero(cob)} → <b>${signoRD(cob - jug)}</b>\n🔗 Súper palés que salieron hoy: <b>${f.aciertos || 0}</b>\n\n🏦 Banca: <b>${dinero(sd.saldo)}</b> · acumulado ${signoRD(sd.cobrado - sd.jugado)}`);
}


// Reenvío único (6/12/2026): los tickets que ya se armaron hoy, en el formato de recibo nuevo (no cambia la banca)
async function recibosReenviarHoy() {
  const hoy = fechaRD();
  if (hoy !== '2026-12-06' || yaEnviado('recibos-nuevos')) return;
  const lot = k => { const s = sorteosOjo()[k]; return s ? { clave: k, nombre: s.nombre, hora: horaDeHoy(k, s.hora) } : null; };
  const ps = await paleDemoSaldo(), ss = await superDemoSaldo();
  const pf = ps.filas.filter(x => x.fecha === hoy), sf = ss.filas.find(x => x.fecha === hoy);
  if (!pf.length && !sf) return;
  await marcarEnviado('recibos-nuevos');
  if (pf.length) {
    const jug = pf.map(x => lot(x.metodo)).filter(Boolean), costo = pf.length * PALE_DEMO_FILA, cob = pf.reduce((a, x) => a + (Number(x.pago) || 0), 0), antes = ps.saldo + costo - cob;
    await ojoEnviar('🧾 <b>Tu ticket del Palé de hoy, en formato recibo</b>\n' + rcTicketDemo({ juego: 'PALÉ', serie: 'P', titulo: 'TICKET DE PRÁCTICA · DEMO', radar: String(pf[0].numeros).split(',').map(Number), jug, detalle: [rcDer(`${jug.length * 10} JUGADAS x RD$${PALE_DEMO.apuesta}`, dinero(costo))], costo, antes, despues: antes - costo, paga: ['PAGA POR RD$1:', rcDer(' 1ra+2da / 1ra+3ra', dinero(PALE_DEMO.pagos['1-2'])), rcDer(' 2da+3ra', dinero(PALE_DEMO.pagos['2-3']))] }));
  }
  if (sf) {
    const p = superDemoParse(sf), jug = p.claves.map(lot).filter(Boolean), boletos = superDemoBoletos(jug.length), costo = boletos * SUPER_DEMO.apuesta, antes = ss.saldo + costo - (Number(sf.pago) || 0);
    await ojoEnviar('🧾 <b>Tu ticket del Súper Palé de hoy, en formato recibo</b>\n' + rcTicketDemo({ juego: 'SÚPER PALÉ', serie: 'S', titulo: 'TICKET DE PRÁCTICA · DEMO', radar: p.radar, jug, detalle: [`${superParesLot(jug.map(p => p.clave)).length} PARES DE LOTERÍAS x 10`, rcDer(`${boletos.toLocaleString('en-US')} BOLETOS x RD$${SUPER_DEMO.apuesta}`, dinero(costo))], costo, antes, despues: antes - costo, paga: ['GANA SI CADA NÚMERO SALE', 'DE 1ra EN LAS DOS LOTERÍAS', rcDer('PAGA POR RD$1:', dinero(SUPER_DEMO.pago))] }));
  }
}
// /historial: revisa la calidad del historial guardado (huecos de fechas y días con resultados idénticos a otro día)
async function comandoHistorial(chatId) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  const dias = [...(estado.historico || [])].filter(d => d && d.fecha && d.sorteos).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  if (!dias.length) return 'No tengo historial cargado ahora.';
  const dMs = f => Date.parse(f + 'T12:00:00Z'), fmt = ms => new Date(ms).toISOString().slice(0, 10);
  const tiene = new Set(dias.map(d => d.fecha)), huecos = []; let ini = null;
  for (let t = dMs(dias[0].fecha); t <= dMs(dias[dias.length - 1].fecha); t += 86400000) {
    const f = fmt(t);
    if (!tiene.has(f)) { if (!ini) ini = f; } else if (ini) { huecos.push([ini, fmt(t - 86400000)]); ini = null; }
  }
  const firma = d => Object.entries(d.sorteos).filter(([, s]) => s && Array.isArray(s.numeros) && s.numeros.length >= 3).map(([k, s]) => `${k}:${s.numeros.slice(0, 3).join('-')}`).sort().join('|');
  const grupos = {}, nLot = [];
  for (const d of dias) { const g = firma(d); const n = g ? g.split('|').length : 0; nLot.push(n); if (n >= 3) (grupos[g] = grupos[g] || []).push(d.fecha); }
  const rep = Object.values(grupos).filter(a => a.length > 1);
  const diasRep = rep.reduce((s, a) => s + a.length, 0);
  const muestra = ['leidsa', 'nacional', 'loteka'].map(k => `${k}: ` + [dias[0], dias[Math.floor(dias.length / 2)], dias[dias.length - 1]].map(d => { const s = d.sorteos[k]; return `${d.fecha.slice(5)} ${s && s.numeros && s.numeros.length >= 3 ? s.numeros.slice(0, 3).map(f2o).join('-') : '—'}`; }).join(' · ')).join('\n');
  const prom = (nLot.reduce((a, b) => a + b, 0) / nLot.length).toFixed(1);
  return `📚 <b>Revisión del historial</b>\n\n${dias.length} días guardados (${dias[0].fecha} → ${dias[dias.length - 1].fecha}) · ${prom} loterías por día\n\n` +
    `🕳️ Huecos de fechas: ${huecos.length ? huecos.map(([a, b]) => a === b ? a : `${a} → ${b}`).join(', ') : 'ninguno'}\n` +
    `♻️ Días con resultados idénticos a otro día: <b>${diasRep}</b>${rep.length ? '\n' + rep.slice(0, 5).map(a => '• ' + a.slice(0, 4).join(' = ') + (a.length > 4 ? ` … (${a.length})` : '')).join('\n') : ''}\n\n` +
    `<b>Muestra (primer día · día del medio · último día):</b>\n${muestra}`;
}
// ── 🔀 MÉTODO PRINCIPAL: 'anguila' (los 5 de las Anguila de la mañana, salen a las 12:05 PM) o 'radar' (los 5 de siempre, temprano) ──
// Decide qué 5 números vigila el Ojo y qué muestra la web. Se cambia desde Telegram con /metodo y se guarda en Supabase (tickets, origen 'config-metodo').
// Las 4 demos (Palé/Súper × Radar/Anguila) y la prueba hacia adelante siguen igual con cualquiera de los dos.
let METODO_PRINCIPAL = 'anguila', METODO_CARGADO = false, ANG_PICKS_INTENTO = 0;
async function metodoCargar() {
  if (METODO_CARGADO || !SUPABASE_ACTIVO) return;
  try {
    const r = await axios.get(sbTickets('?origen=eq.config-metodo&select=metodo&order=id.desc&limit=1'), { headers: SB_HEADERS(), timeout: 15000 });
    if (r.data[0] && ['anguila', 'radar'].includes(r.data[0].metodo)) METODO_PRINCIPAL = r.data[0].metodo;
    METODO_CARGADO = true;
  } catch (e) { console.error('⚠️ metodo:', e.message); }
}
async function metodoGuardar(m) {
  await axios.post(sbTickets(), [{ chat_id: 0, juego: 'pale', numeros: '-', fecha: fechaRD(), metodo: m, origen: 'config-metodo', revisado: true }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  METODO_PRINCIPAL = m; METODO_CARGADO = true;
}
async function angPicksPrincipal() { // los 5 del Anguila de hoy (memoria; si el bot se reinició, de Supabase o recalculados con las Anguila de la mañana)
  const hoy = fechaRD();
  if (ANG_PICKS_HOY.fecha === hoy && ANG_PICKS_HOY.pick) return ANG_PICKS_HOY.pick;
  if (minutosActualesRD() < ANG_TEST.corte * 60 + 5 || Date.now() - ANG_PICKS_INTENTO < 60000) return [];
  ANG_PICKS_INTENTO = Date.now();
  try {
    const ya = await axios.get(sbTickets(`?origen=eq.ang-test&fecha=eq.${hoy}&metodo=eq.anguila&select=numeros&limit=1`), { headers: SB_HEADERS(), timeout: 15000 });
    const pick = ya.data[0] ? String(ya.data[0].numeros).split('|')[0].split(',').map(Number) : angTestPicks();
    if (pick && pick.length === 5) ANG_PICKS_HOY = { fecha: hoy, pick };
  } catch (e) { console.error('⚠️ ang-picks:', e.message); }
  return ANG_PICKS_HOY.fecha === hoy && ANG_PICKS_HOY.pick ? ANG_PICKS_HOY.pick : [];
}
function ojoDesdeCorte(k, s) { // con el Anguila de principal solo cuentan los sorteos desde la 1:00 PM (los números salen a las 12:05)
  if (METODO_PRINCIPAL !== 'anguila') return true;
  const m = /^ang_(\d+)$/.exec(k);
  const min = m ? +m[1] * 60 : (s && s.hora ? horaTextoAMinutos(s.hora) : null);
  return min == null ? true : min >= ANG_TEST.desde * 60;
}
async function ojoEnviarPalesSuper(etiqueta, nums, nota) { // dos mensajes aparte: las 10 parejas del Palé y las del Súper Palé
  const n = nums.slice(0, 5).map(f2o), pares = [];
  for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) pares.push(`${n[i]}-${n[j]}`);
  if (!pares.length) return;
  await ojoEnviar(`🎲 <b>PALÉ · ${etiqueta}</b> — ${fechaRD()}\n\n${pares.join('   ')}\n\nDos números en el mismo sorteo. ${nota || ''}`.trim());
  await ojoEnviar(`🔗 <b>SÚPER PALÉ · ${etiqueta}</b> — ${fechaRD()}\n\n${pares.join('   ')}\n\nEl 1.er premio de dos loterías distintas (solo quinielas), con cualquiera de estas parejas. ${nota || ''}`.trim());
}
function angOjoTextoHoy(pick) {
  const n = pick.map(f2o), pares = [];
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) pares.push(`${n[i]}-${n[j]}`);
  return `👁 <b>OJO de hoy, Rey</b> — ${fechaRD()}\n\n🅰️ Tus números (Anguila): <b>${n.join(' · ')}</b>\n\nCuentan los sorteos desde la 1:00 PM. Te aviso cuando salga uno de tus números, cuando se repita y cuando se arme un palé o un súper palé. Nada más.`;
}
async function comandoMetodo(chatId, arg) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  await metodoCargar();
  const nombre = m => (m === 'anguila' ? '🅰️ Anguila (números a las 12:05 PM)' : '📡 Radar (números temprano)');
  const t = String(arg || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const ayuda = `\nPara cambiarlo: <code>/metodo anguila</code> o <code>/metodo radar</code>`;
  if (!t) return `🔀 <b>Método principal:</b> ${nombre(METODO_PRINCIPAL)}${ayuda}`;
  const nuevo = /^anguila/.test(t) ? 'anguila' : /^radar/.test(t) ? 'radar' : null;
  if (!nuevo) return `No entendí. Usa <code>/metodo anguila</code> o <code>/metodo radar</code>.`;
  if (nuevo === METODO_PRINCIPAL) return `🔀 Ya está en ${nombre(nuevo)}.`;
  try { await metodoGuardar(nuevo); } catch (e) { console.error('⚠️ metodo-guardar:', e.message); return 'No pude guardar el cambio. Intenta en un momento.'; }
  const sit = await dispararSitio('cambio de método');
  const vig = await ojoVigilados();
  return `✅ <b>Método principal:</b> ${nombre(nuevo)}\n` +
    (vig.radar.length ? `Tus números de hoy: <b>${vig.radar.map(f2o).join(' · ')}</b>\n` : `Los números de hoy salen a las 12:05 PM.\n`) +
    `Las 4 demos y la prueba siguen igual.\nLa web se actualiza en unos minutos${sit && sit.ok ? '' : ' (no pude pedir la publicación: se actualiza sola en la próxima hora)'}.`;
}
// ── 🧪 PRUEBA HACIA ADELANTE: ¿la pista de las Anguila de la mañana le gana al Radar y al azar? (no cambia ningún aviso ni la demo) ──
// Cada día, entre las 12:05 PM y la 1:00 PM, guarda 5 números con las Anguila de las 8, 9 y 11 AM (pesos 60/8/4 como el Radar), los 5 del Radar actual y 5 al azar.
// Al día siguiente cuenta, en los sorteos de la 1:00 PM en adelante: cuántos de los 5 números salieron, cuántos palés (los dos números en el mismo sorteo) y cuántos súper palés
// (los dos como 1.er premio de dos loterías distintas), y lo compara con lo que el azar esperaba esos días. Si el bot llega tarde ese día, no cuenta (no se hace trampa).
let ANG_PICKS_HOY = { fecha: '', pick: null }; // los 5 números de la prueba de hoy (los usan las demos del método Anguila)
const ANG_TEST = { corte: 12, desde: 13, nombres: { anguila: '🅰️ Anguila de la mañana', radar: '📡 Radar actual', azar: '🎲 Azar (control)' } };
function angTestPicks() {
  const a = estado.anguilas || {}, pts = new Map(); let n = 0;
  for (const k of Object.keys(a)) {
    const m = /^ang_(\d+)$/.exec(k); if (!m || +m[1] >= ANG_TEST.corte) continue;
    const sx = a[k]; if (!sx || !sx.numeros || sx.numeros.length < 3) continue;
    n++; sx.numeros.slice(0, 3).forEach((x, i) => pts.set(Number(x), (pts.get(Number(x)) || 0) + ([60, 8, 4][i] || 0)));
  }
  if (n < 3) return null;
  const top = [...pts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(x => x[0]);
  return top.length === 5 ? top : null;
}
async function angTestArmar(radar) {
  const min = minutosActualesRD();
  if (min < ANG_TEST.corte * 60 + 5 || yaEnviado('ang-test') || !radar || radar.length < 5) return;
  if (min >= ANG_TEST.desde * 60) { await marcarEnviado('ang-test'); return; } // llegó tarde: ese día no cuenta
  const hoy = fechaRD();
  const ya = await axios.get(sbTickets(`?origen=eq.ang-test&fecha=eq.${hoy}&select=metodo,numeros&limit=10`), { headers: SB_HEADERS(), timeout: 15000 });
  const fila = ya.data.find(f => f.metodo === 'anguila');
  if (fila) { ANG_PICKS_HOY = { fecha: hoy, pick: String(fila.numeros).split('|')[0].split(',').map(Number) }; await marcarEnviado('ang-test'); return; } // el bot se reinició: ya estaba guardado
  const pick = angTestPicks(); if (!pick) return;
  const azar = new Set(); while (azar.size < 5) azar.add(Math.floor(Math.random() * 100));
  await axios.post(sbTickets(), [['anguila', pick], ['radar', radar.slice(0, 5).map(Number)], ['azar', [...azar]]].map(([m, nums]) => ({ chat_id: 0, juego: 'pale', numeros: nums.join(','), fecha: hoy, metodo: m, origen: 'ang-test' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  ANG_PICKS_HOY = { fecha: hoy, pick };
  await marcarEnviado('ang-test');
  await ojoEnviar(METODO_PRINCIPAL === 'anguila' ? angOjoTextoHoy(pick) : angTestTextoHoy(pick));
  await ojoEnviarPalesSuper('🅰️ Anguila', pick, 'Los sorteos de la mañana no cuentan: los números salen a las 12:05 PM.');
}
function angTestTextoHoy(pick) { // los 5 números de la prueba y sus 10 palés (los mismos 10 pares sirven para el súper palé)
  const n = pick.map(f2o), pares = [];
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) pares.push(`${n[i]}-${n[j]}`);
  return `🧪 <b>Prueba · Anguila de la mañana</b>\nNúmeros: <b>${n.join(' · ')}</b>\nSolo para la prueba (sorteos desde la 1:00 PM): no cambia ningún aviso.`;
}
async function angTestLiquidar() {
  const hoy = fechaRD();
  const r = await axios.get(sbTickets('?origen=eq.ang-test&select=id,fecha,metodo,numeros,revisado&order=id.asc&limit=5000'), { headers: SB_HEADERS(), timeout: 15000 });
  for (const f of r.data) {
    if (f.revisado || f.fecha >= hoy) continue; // ya contado, o el día todavía no termina
    const fuente = sorteosOjoDia(f.fecha); if (!fuente) continue;
    const ts = [];
    for (const [k, sx] of Object.entries(fuente)) {
      if (!sx || !sx.numeros || sx.numeros.length < 3) continue;
      const m = /^ang_(\d+)$/.exec(k), h = m ? +m[1] : (horaTextoAMinutos(sx.hora) != null ? horaTextoAMinutos(sx.hora) / 60 : null);
      if (h != null && h >= ANG_TEST.desde) ts.push({ ang: !!m, nums: sx.numeros.slice(0, 3).map(Number) });
    }
    const nums = String(f.numeros).split(',').map(Number);
    const base = f.numeros.split('|')[0];
    if (ts.length < 3) { await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: 0, pago: 0, numeros: base + '|sd' }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 }); continue; }
    const q = ts.filter(t => !t.ang), nQ = q.length, nT = ts.length;
    const n = nums.filter(x => q.some(t => t.nums.includes(x))).length;
    let p = 0, sp = 0;
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
      const a = nums[i], b = nums[j];
      if (ts.some(t => t.nums.includes(a) && t.nums.includes(b))) p++;
      for (let u = 0; u < nT; u++) for (let v = u + 1; v < nT; v++) if ((ts[u].nums[0] === a && ts[v].nums[0] === b) || (ts[u].nums[0] === b && ts[v].nums[0] === a)) sp++;
    }
    const en = 5 * (1 - Math.pow(0.97, nQ)), ep = 10 * (1 - Math.pow(1 - 1 / 1650, nT)), es = 10 * (nT * (nT - 1) / 2) * 2 / 10000;
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { revisado: true, aciertos: n, pago: sp * 3000, numeros: `${base}|n=${n};p=${p};s=${sp};en=${en.toFixed(3)};ep=${ep.toFixed(4)};es=${es.toFixed(4)}` }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  }
}
async function angTestResumen() {
  const r = await axios.get(sbTickets('?origen=eq.ang-test&select=fecha,metodo,numeros,revisado&order=id.asc&limit=5000'), { headers: SB_HEADERS(), timeout: 15000 });
  const por = {};
  for (const f of r.data) {
    if (!f.revisado) continue;
    const m = /\|n=(\d+);p=(\d+);s=(\d+);en=([\d.]+);ep=([\d.]+);es=([\d.]+)/.exec(f.numeros); if (!m) continue;
    const x = (por[f.metodo] = por[f.metodo] || { d: 0, n: 0, p: 0, s: 0, en: 0, ep: 0, es: 0 });
    x.d++; x.n += +m[1]; x.p += +m[2]; x.s += +m[3]; x.en += +m[4]; x.ep += +m[5]; x.es += +m[6];
  }
  const hoyF = r.data.find(f => f.fecha === fechaRD() && f.metodo === 'anguila');
  const hoyTxt = hoyF ? angTestTextoHoy(String(hoyF.numeros).split('|')[0].split(',').map(Number)) + '\n\n' : '';
  const dias = Math.max(0, ...Object.values(por).map(x => x.d));
  if (!dias) return hoyTxt + '🧪 <b>Prueba hacia adelante</b> (Anguila de la mañana vs Radar)\nTodavía no hay días completos. El primero se cuenta mañana.';
  const lin = ['anguila', 'radar', 'azar'].filter(k => por[k]).map(k => { const x = por[k]; return `${ANG_TEST.nombres[k]}: números <b>${x.n}</b> (esperado ${x.en.toFixed(1)}) · palés <b>${x.p}</b> (${x.ep.toFixed(2)}) · súper <b>${x.s}</b> (${x.es.toFixed(2)})`; });
  return hoyTxt + `🧪 <b>Prueba hacia adelante</b> · ${dias} día${dias === 1 ? '' : 's'} (sorteos desde la 1:00 PM)\n${lin.join('\n')}\n` + (dias < 30 ? 'Son pocos días: todavía no se puede decir nada.' : 'Ya hay suficientes días para mirar la tendencia.') + '\nEs una prueba aparte: no cambia ningún aviso.';
}
async function comandoPrueba(chatId) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  try { return await angTestResumen(); } catch (e) { console.error('⚠️ prueba:', e.message); return 'No pude leer la prueba ahora. Intenta en un momento.'; }
}
async function comandoDemo(chatId) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  try { const [a, b, c, d] = await Promise.all([paleDemoSaldo(), superDemoSaldo(), paleAngSaldo(), superAngSaldo()]); const tot = a.saldo + b.saldo + c.saldo + d.saldo, ini = PALE_DEMO.banca + SUPER_DEMO.banca + PALE_ANG.banca + SUPER_ANG.banca; return `💰 <b>FONDO DEMO TOTAL: ${dinero(tot)}</b> (empezó con ${dinero(ini)} el ${DEMO_DESDE}) → <b>${signoRD(tot - ini)}</b>\n\n` + await paleDemoResumen() + '\n\n' + await superDemoResumen() + '\n\n' + await paleAngResumen() + '\n\n' + await superAngResumen() + '\n\n' + await loto5DemoResumen() + '\n\n' + await ltDemoResumen() + '\n\n' + await demoAciertosPorLoteria() + '\n\n' + await retoResumen(); } catch (e) { console.error('⚠️ demo:', e.message); return 'No pude leer la banca demo ahora. Intenta en un momento.'; }
}

// Comando /ojo (solo dueño): estado, agregar números, quitar, récord
async function comandoOjo(chatId, arg) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  const t = String(arg || '').trim().toLowerCase();
  const nums = [...new Set((t.match(/\b\d{1,2}\b/g) || []).map(Number).filter(n => n >= 0 && n <= 99))];
  try {
    if (/^(parar|borrar|limpiar|quitar todos)/.test(t)) {
      await axios.delete(sbOjo('ojo_extra', '?numero=gte.0'), { headers: SB_HEADERS(), timeout: 15000 });
      return '👁 Listo, quité todos tus números manuales. Sigo vigilando los 5 del Radar.';
    }
    if (/^quitar/.test(t)) {
      if (!nums.length) return 'Dime cuáles: <code>/ojo quitar 27 43</code>';
      await axios.delete(sbOjo('ojo_extra', `?numero=in.(${nums.join(',')})`), { headers: SB_HEADERS(), timeout: 15000 });
      return `👁 Quitado: <b>${nums.map(f2o).join(' · ')}</b>.`;
    }
    if (/^(record|récord|historial)/.test(t)) {
      const lin = [];
      for (const [nv, nombre] of [[1, '👁 salió 1 vez hoy'], [2, '👁👁 se repitió'], [3, '🔥 3 o más veces']]) {
        const r = await ojoRecord(nv);
        lin.push(r && r.n ? `${nombre}: <b>${r.hits} de ${r.n}</b> salieron después · azar ≈ ${r.esperado.toFixed(1)}` : `${nombre}: sin datos todavía`);
      }
      return `📒 <b>Récord de los avisos OJO</b>\n(¿el número volvió a salir en alguna de las loterías que faltaban?)\n\n${lin.join('\n')}\n\n<i>Con pocos avisos no se distingue una racha del azar. Si un nivel se mantiene claramente por encima durante cientos de avisos, ahí hay algo; si no, es suerte.</i>`;
    }
    if (nums.length) {
      const actuales = await ojoExtras();
      const nuevos = nums.filter(n => !actuales.includes(n) && !ojoRadarDelDia().includes(n));
      if (actuales.length + nuevos.length > OJO.maxExtras) return `Máximo ${OJO.maxExtras} números manuales. Quita alguno con <code>/ojo quitar 27</code>.`;
      if (nuevos.length) await axios.post(sbOjo('ojo_extra', '?on_conflict=numero'), nuevos.map(n => ({ numero: n })), { headers: { ...SB_HEADERS(), Prefer: 'resolution=ignore-duplicates,return=minimal' }, timeout: 15000 });
      return `👁 Vigilando además: <b>${[...new Set([...actuales, ...nuevos])].map(f2o).join(' · ') || '—'}</b>\nTe aviso cuando salgan, se repitan o armen palé con los demás. <code>/ojo parar</code> los quita.`;
    }
    // /ojo sin nada: estado de hoy
    const vig = await ojoVigilados();
    if (!vig.radar.length) return '👁 Todavía no tengo suficiente historial para calcular los números del día.';
    const sal = ojoSalidasHoy(), pend = ojoPendientes();
    const lin = vig.todos.map(n => `<b>${f2o(n)}</b>${vig.extra.includes(n) ? ' (manual)' : ''}: ${(sal[n] || []).length ? `${sal[n].length}× — ${ojoDonde(sal[n], true)}` : 'todavía no ha salido'}`);
    const palOk = ojoPares(vig.todos, sal).filter(p => p.juntos.length), palSep = ojoPares(vig.todos, sal).filter(p => p.ambos && !p.juntos.length);
    return `👁 <b>Tus números de hoy</b> — ${fechaRD()}\n\n${lin.join('\n')}\n\n` +
      (palOk.length ? `🎲✅ Palés completos: ${palOk.map(p => `${f2o(p.a)}-${f2o(p.b)} (${p.juntos.map(x => x.nombre).join(', ')})`).join(' · ')}\n` : '') +
      (palSep.length ? `🎲 Con los dos ya salidos (separados): ${palSep.map(p => `${f2o(p.a)}-${f2o(p.b)}`).join(', ')}\n` : '') +
      (pend.length ? `\nFaltan ${pend.length} sorteos. Próximos: ${ojoListaPend(pend, 5)}` : '\nYa no quedan sorteos por jugar hoy.') +
      `\n\n<i>/ojo 27 43 agrega números · /ojo quitar 27 · /ojo parar · /ojo record</i>`;
  } catch (e) { console.error('⚠️ ojo:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return 'El ojo todavía no está activo (falta crear las tablas en Supabase).'; }
}

// ── 🔬 AUDITORÍA del Súper Kino (solo mide, no predice) ───────────────────
// /auditoria            corre las pruebas sobre todo el historial de 84 bolas y guarda el resultado
// /auditoria historial  muestra las últimas corridas (tabla `auditorias`)
// Pruebas: 1) uniformidad de las 84 bolas (χ² + bola más desviada con corrección por 84 pruebas)
//          2) repetidos del sorteo anterior contra la distribución hipergeométrica teórica
//          3) suma, pares y altos/bajos contra lo que da el azar
//          4) CUSUM por método de tus tickets (alarma si un método se aleja del azar de forma sostenida)
// Con 6 pruebas simultáneas el umbral es p < 0.05/6 ≈ 0.008: lo demás es casualidad esperada.
const AUD = { desde: '2026-09-20', minSorteos: 30, minTickets: 20, kCusum: 0.5, hCusum: 5 };
const sbAud = q => `${SUPABASE_URL}/rest/v1/auditorias${q || ''}`;
function audLGamma(x) { // Lanczos
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015;
  for (const ci of c) s += ci / ++y;
  return -t + Math.log(2.5066282746310005 * s / x);
}
function audGammaQ(a, x) { // gamma incompleta regularizada superior Q(a,x)
  if (x <= 0) return 1;
  if (x < a + 1) { let sum = 1 / a, del = sum, ap = a; for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; } return 1 - sum * Math.exp(-x + a * Math.log(x) - audLGamma(a)); }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break; }
  return Math.exp(-x + a * Math.log(x) - audLGamma(a)) * h;
}
const audChi2P = (x, gl) => audGammaQ(gl / 2, x / 2);
function audErfc(x) { const z = Math.abs(x), t = 1 / (1 + 0.5 * z); const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); return x >= 0 ? r : 2 - r; }
const audZP = z => audErfc(Math.abs(z) / Math.SQRT2); // p de dos colas
const audLC = (n, k) => audLGamma(n + 1) - audLGamma(k + 1) - audLGamma(n - k + 1);
const audHyper = (N, K, n, k) => (k < Math.max(0, n - (N - K)) || k > Math.min(n, K)) ? 0 : Math.exp(audLC(K, k) + audLC(N - K, n - k) - audLC(N, n));
const audP = p => p < 0.001 ? p.toExponential(1) : p.toFixed(3);
const audS = z => (z >= 0 ? '+' : '') + z.toFixed(1);

function auditoriaCalcular(serie, tickets) { // serie: [{fecha, nums}] (84 bolas) · tickets: [{fecha, metodo, aciertos}]
  const N = serie.length, R = 84, D = 20, p = D / R, r = { n: N, pruebas: [] };
  // 1) uniformidad por bola
  const cont = new Array(R + 1).fill(0); serie.forEach(x => x.nums.forEach(n => { cont[n]++; }));
  const E = N * p, V = N * p * (1 - p); let chi = 0; const zs = [];
  for (let b = 1; b <= R; b++) { chi += (cont[b] - E) ** 2 / V; zs.push({ b, c: cont[b], z: (cont[b] - E) / Math.sqrt(V) }); }
  chi *= (R - 1) / R; // las 84 bolas no son independientes (siempre salen 20): sin este factor el χ² sale inflado
  r.unif = { chi, gl: R - 1, p: audChi2P(chi, R - 1), esperado: E };
  zs.sort((a, b) => Math.abs(b.z) - Math.abs(a.z)); r.top = zs.slice(0, 3);
  r.bola = { z: zs[0].z, p: Math.min(1, audZP(zs[0].z) * R), b: zs[0].b };
  // 2) repetidos vs el sorteo anterior (hipergeométrica 84/20/20)
  const obs = {}; let suma = 0; const M = N - 1;
  for (let i = 1; i < N; i++) { const prev = new Set(serie[i - 1].nums); const k = serie[i].nums.filter(n => prev.has(n)).length; obs[k] = (obs[k] || 0) + 1; suma += k; }
  const bins = []; let cur = { lo: 0, hi: -1, e: 0, o: 0 };
  for (let k = 0; k <= D; k++) { cur.hi = k; cur.e += M * audHyper(R, D, D, k); cur.o += obs[k] || 0; if (cur.e >= 5) { bins.push(cur); cur = { lo: k + 1, hi: k, e: 0, o: 0 }; } }
  if (cur.e > 0 && bins.length) { const l = bins[bins.length - 1]; l.hi = D; l.e += cur.e; l.o += cur.o; }
  let chiR = 0; bins.forEach(b => { chiR += (b.o - b.e) ** 2 / b.e; });
  const glR = Math.max(1, bins.length - 1);
  r.rep = { prom: M ? suma / M : 0, azar: D * D / R, chi: chiR, gl: glR, p: M >= 20 ? audChi2P(chiR, glR) : 1, m: M };
  // 3) suma, pares, altos
  const finito = (R - D) / (R - 1); // factor de población finita
  const varS = D * ((R * R - 1) / 12) * finito, sdS = Math.sqrt(varS / N);
  const mediaSuma = serie.reduce((a, x) => a + x.nums.reduce((s, n) => s + n, 0), 0) / N;
  const zSuma = (mediaSuma - D * (R + 1) / 2) / sdS;
  const varB = D * 0.5 * 0.5 * finito, sdB = Math.sqrt(varB / N);
  const mediaPar = serie.reduce((a, x) => a + x.nums.filter(n => n % 2 === 0).length, 0) / N;
  const mediaAlto = serie.reduce((a, x) => a + x.nums.filter(n => n > R / 2).length, 0) / N;
  r.suma = { prom: mediaSuma, azar: D * (R + 1) / 2, z: zSuma, p: audZP(zSuma) };
  r.par = { prom: mediaPar, z: (mediaPar - 10) / sdB, p: audZP((mediaPar - 10) / sdB) };
  r.alto = { prom: mediaAlto, z: (mediaAlto - 10) / sdB, p: audZP((mediaAlto - 10) / sdB) };
  // 4) CUSUM por método de los tickets personales
  const mu = 10 * D / R, sd = Math.sqrt(10 * p * (1 - p) * ((R - 10) / (R - 1)));
  const por = {}; (tickets || []).slice().sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0)).forEach(t => { (por[t.metodo] = por[t.metodo] || []).push(+t.aciertos || 0); });
  r.cusum = Object.entries(por).map(([m, arr]) => {
    let up = 0, dn = 0, mx = 0, mn = 0; arr.forEach(a => { const z = (a - mu) / sd; up = Math.max(0, up + z - AUD.kCusum); dn = Math.max(0, dn - z - AUD.kCusum); mx = Math.max(mx, up); mn = Math.max(mn, dn); });
    return { metodo: m, n: arr.length, arriba: mx, abajo: mn, alarma: arr.length >= AUD.minTickets && (mx > AUD.hCusum || mn > AUD.hCusum) };
  }).sort((a, b) => b.n - a.n);
  // veredicto: 6 pruebas simultáneas
  const alfa = 0.05 / 6;
  const lista = [['uniformidad de bolas', r.unif.p], ['bola más desviada', r.bola.p], ['repetidos', r.rep.p], ['suma', r.suma.p], ['pares/impares', r.par.p], ['altos/bajos', r.alto.p]];
  r.alfa = alfa; r.fuera = lista.filter(([, pv]) => pv < alfa).map(([n, pv]) => ({ n, p: pv }));
  r.menorP = Math.min(...lista.map(x => x[1]));
  return r;
}
function auditoriaTexto(r) {
  const f2 = x => x.toFixed(2);
  const ok = pv => (pv < r.alfa ? '⚠️' : '✅');
  const top = r.top.map(x => `${String(x.b).padStart(2, '0')} (${x.c} veces, ${audS(x.z)}σ)`).join(' · ');
  const cus = r.cusum.filter(c => c.n >= AUD.minTickets);
  let t = `🔬 <b>AUDITORÍA del Súper Kino</b>\n${r.n} sorteos de 84 bolas (desde ${AUD.desde})\n`;
  t += `\n1️⃣ <b>Uniformidad</b> ${ok(r.unif.p)} χ²=${r.unif.chi.toFixed(1)} (gl ${r.unif.gl}) · p=${audP(r.unif.p)}\n   Esperado por bola: ${r.unif.esperado.toFixed(1)} veces. Más desviadas: ${top}\n   Con 84 bolas siempre hay una que se ve rara: la más extrema da p=${audP(r.bola.p)} ya corregido ${ok(r.bola.p)}`;
  t += `\n\n2️⃣ <b>Repetidos del sorteo anterior</b> ${ok(r.rep.p)} promedio ${f2(r.rep.prom)} (azar ${f2(r.rep.azar)}) · forma completa χ² p=${audP(r.rep.p)}`;
  t += `\n\n3️⃣ <b>Suma / paridad / altos</b>\n   ${ok(r.suma.p)} suma ${r.suma.prom.toFixed(0)} (azar ${r.suma.azar.toFixed(0)}, z=${audS(r.suma.z)}) · ${ok(r.par.p)} pares ${f2(r.par.prom)} (azar 10, z=${audS(r.par.z)}) · ${ok(r.alto.p)} altos ${f2(r.alto.prom)} (azar 10, z=${audS(r.alto.z)})`;
  t += `\n\n4️⃣ <b>CUSUM de tus métodos</b> (alarma si pasa de ${AUD.hCusum})\n`;
  t += cus.length ? cus.map(c => `   ${c.alarma ? '⚠️' : '✅'} ${c.metodo}: ${c.n} tickets · máx ↑${c.arriba.toFixed(1)} ↓${c.abajo.toFixed(1)}`).join('\n') : `   ⚪ Aún ningún método tiene ${AUD.minTickets} tickets revisados.`;
  t += `\n\n<b>Veredicto:</b> `;
  t += r.fuera.length ? `⚠️ se sale del azar: ${r.fuera.map(x => `${x.n} (p=${audP(x.p)})`).join(', ')}. No lo tomes como hecho: se confirma solo si sigue así con sorteos nuevos (fuera de muestra).` : `✅ Sin evidencia de sesgo. Nada pasa el umbral p&lt;${r.alfa.toFixed(4)} (6 pruebas a la vez). El sorteo se comporta como azar.`;
  if (cus.some(c => c.alarma)) t += `\n⚠️ CUSUM en alarma: ${cus.filter(c => c.alarma).map(c => c.metodo).join(', ')}. Con 11 métodos puede ser casualidad; mira si se mantiene.`;
  t += `\n\n🔎 Más pruebas (backtest de tus métodos, atrasados, repeticiones): /auditoria profunda`;
  t += `\n\n<i>Esto solo audita. Aunque hubiera un sesgo pequeño, el Kino devuelve ≈56%: no cambia que sea un juego de entretenimiento.</i>`;
  return t;
}
async function auditoriaGuardar(r) {
  if (!SUPABASE_ACTIVO) return;
  if (await audYaGuardada(r.n, 'basica')) return; // una sola fila por cantidad de sorteos
  try {
    await axios.post(sbAud(), { fecha: fechaRD(), sorteos: r.n, veredicto: r.fuera.length ? 'alerta' : 'ok', menor_p: r.menorP, detalle: { unif_p: r.unif.p, bola_p: r.bola.p, rep_prom: r.rep.prom, rep_p: r.rep.p, suma_z: r.suma.z, par_z: r.par.z, alto_z: r.alto.z, fuera: r.fuera, cusum: r.cusum.filter(c => c.alarma).map(c => c.metodo) } }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) { console.error('⚠️ auditoria guardar:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
}
// ── 🔬 AUDITORÍA PROFUNDA: /auditoria profunda ──────────────────────────────
// Más pruebas con todo el historial, siempre sin mirar adelante:
//  1) Backtest de los 11 métodos del Kino personal: qué habrían dado cada día pasado usando solo lo anterior
//  2) Atrasados / calientes: chance de que una bola salga según cuántos sorteos llevaba sin salir
//  3) Repetición contra el sorteo de hace 1…7 sorteos
//  4) Vecinos juntos (27 con 28 en el mismo sorteo)
// Son 24 pruebas a la vez: umbral p < 0.05/24. Lo que quede por encima es casualidad esperada.
const AUDP = { arranque: 15, minSorteos: 40, buckets: [[0, 0, 'salió el sorteo anterior'], [1, 2, 'llevaba 1–2 sin salir'], [3, 5, 'llevaba 3–5 sin salir'], [6, 9, 'llevaba 6–9 sin salir'], [10, 999, 'llevaba 10+ sin salir']], lags: [1, 2, 3, 4, 5, 6, 7] };
function audTicketMetodo(m, S) { // el mismo ticket que armaría el bot con el pasado S
  const { lo, hi, pick } = KINO_TICKET;
  const rank = rankingFrecuencia(S, lo, hi), todos = []; for (let n = lo; n <= hi; n++) todos.push(n);
  const ctx = { lo, hi, pick, rank, todos, ult: S.length ? S[S.length - 1] : [] };
  const u = [...new Set(KINO_METODOS[m](S, ctx))].slice(0, pick);
  for (const n of rank) { if (u.length >= pick) break; if (!u.includes(n)) u.push(n); }
  return u;
}
function auditoriaProfunda(serie) {
  const N = serie.length, R = 84, D = 20, p = D / R, S = serie.map(x => x.nums);
  const r = { n: N, tests: [] };
  const add = (nombre, z) => { r.tests.push({ nombre, z, p: audZP(z) }); };
  // 1) backtest
  const mu = 10 * D / R, varT = 10 * p * (1 - p) * ((R - 10) / (R - 1)), sd = Math.sqrt(varT);
  const pagaAzar = (() => { let s = 0; const h = k => Math.exp(audLC(D, k) + audLC(R - D, 10 - k) - audLC(R, 10)); s += h(0); for (let k = 5; k <= 10; k++) s += h(k); return s; })();
  r.pagaAzar = pagaAzar; r.metodos = [];
  for (const m of Object.keys(KINO_METODOS)) {
    let n = 0, hits = 0, paga = 0;
    for (let t = AUDP.arranque; t < N; t++) {
      const past = S.slice(0, t), real = new Set(S[t]);
      let tk; try { tk = audTicketMetodo(m, past); } catch (e) { continue; }
      const a = tk.filter(x => real.has(x)).length; n++; hits += a; if (a === 0 || a >= 5) paga++;
    }
    if (!n) continue;
    const z = (hits / n - mu) / (sd / Math.sqrt(n));
    r.metodos.push({ metodo: m, n, prom: hits / n, z, paga: paga / n });
    add(`método ${m}`, z);
  }
  // 2) rezago de cada bola → chance de salir
  const bk = AUDP.buckets.map(() => ({ o: 0, s: 0 })); const gap = new Array(R + 1).fill(-1); // -1 = aún no apareció
  for (let t = 0; t < N; t++) {
    const en = new Set(S[t]);
    for (let b = 1; b <= R; b++) {
      if (gap[b] >= 0) { const i = AUDP.buckets.findIndex(([a, c]) => gap[b] >= a && gap[b] <= c); if (i >= 0) { bk[i].o++; if (en.has(b)) bk[i].s++; } }
      gap[b] = en.has(b) ? 0 : (gap[b] >= 0 ? gap[b] + 1 : -1);
    }
  }
  r.rezago = AUDP.buckets.map(([, , nom], i) => { const o = bk[i].o, f = o ? bk[i].s / o : 0, z = o >= 30 ? (f - p) / Math.sqrt(p * (1 - p) / o) : 0; return { nom, o, f, z }; });
  r.rezago.forEach(x => { if (x.o >= 30) add(`rezago: ${x.nom}`, x.z); });
  // 3) repetición a k sorteos
  const varH = D * p * (1 - p) * ((R - D) / (R - 1)); r.lags = [];
  for (const k of AUDP.lags) {
    let suma = 0, M = 0; for (let t = k; t < N; t++) { const prev = new Set(S[t - k]); suma += S[t].filter(n => prev.has(n)).length; M++; }
    if (M < 20) continue; const prom = suma / M, z = (prom - D * p) / Math.sqrt(varH / M); r.lags.push({ k, prom, z, M }); add(`repetición a ${k} sorteo${k > 1 ? 's' : ''}`, z);
  }
  // 4) vecinos juntos (azar por simulación)
  const vec = nums => { const s = new Set(nums); let c = 0; for (let b = 1; b < R; b++) if (s.has(b) && s.has(b + 1)) c++; return c; };
  let sim = 0, sim2 = 0; const SIMS = 3000; for (let i = 0; i < SIMS; i++) { const c = vec(aleatorios(D, 1, R)); sim += c; sim2 += c * c; }
  const mn = sim / SIMS, vn = Math.max(1e-9, sim2 / SIMS - mn * mn);
  const mo = S.reduce((a, x) => a + vec(x), 0) / N; r.vecinos = { prom: mo, azar: mn, z: (mo - mn) / Math.sqrt(vn / N) }; add('vecinos juntos', r.vecinos.z);
  r.alfa = 0.05 / r.tests.length; r.fuera = r.tests.filter(t => t.p < r.alfa); r.menorP = Math.min(...r.tests.map(t => t.p));
  return r;
}
function auditoriaProfundaTexto(r) {
  const ok = x => (x.p < r.alfa ? '⚠️' : '✅'), f2 = x => x.toFixed(2), pc = x => (100 * x).toFixed(1) + '%';
  let t = `🔬 <b>AUDITORÍA PROFUNDA del Súper Kino</b>\n${r.n} sorteos · ${r.tests.length} pruebas a la vez (umbral p&lt;${r.alfa.toFixed(4)})\n`;
  t += `\n1️⃣ <b>Backtest de tus métodos</b> (cada día, usando solo el pasado)\nAzar: ${f2(10 * 20 / 84)} aciertos por línea · paga ${pc(r.pagaAzar)}\n`;
  t += r.metodos.map(m => { const x = r.tests.find(q => q.nombre === `método ${m.metodo}`); return `${ok(x)} ${m.metodo}: ${f2(m.prom)} (z=${audS(m.z)}) · paga ${pc(m.paga)} · ${m.n} días`; }).join('\n');
  t += `\n\n2️⃣ <b>¿Atrasados o calientes?</b> Chance de que una bola salga hoy (azar ${pc(20 / 84)})\n`;
  t += r.rezago.map(x => { const q = r.tests.find(y => y.nombre === `rezago: ${x.nom}`); return `${q ? ok(q) : '⚪'} ${x.nom}: ${pc(x.f)} (z=${audS(x.z)}, ${x.o} casos)`; }).join('\n');
  t += `\n\n3️⃣ <b>Repetidos a k sorteos</b> (azar ${f2(400 / 84)})\n`;
  t += r.lags.map(l => { const q = r.tests.find(y => y.nombre === `repetición a ${l.k} sorteo${l.k > 1 ? 's' : ''}`); return `${ok(q)} ${l.k}: ${f2(l.prom)} (z=${audS(l.z)})`; }).join(' · ');
  t += `\n\n4️⃣ <b>Vecinos juntos</b> ${ok({ p: audZP(r.vecinos.z) })} ${f2(r.vecinos.prom)} por sorteo (azar ${f2(r.vecinos.azar)}, z=${audS(r.vecinos.z)})`;
  t += `\n\n<b>Veredicto:</b> `;
  t += r.fuera.length ? `⚠️ se sale del azar: ${r.fuera.map(x => `${x.nombre} (p=${audP(x.p)})`).join(', ')}. No es un hecho todavía: se confirma si se mantiene con sorteos nuevos.` : `✅ Ningún método, rezago ni patrón pasa el umbral. Con ${r.tests.length} pruebas, lo esperable por casualidad es ~1 de cada 20 corridas con algo suelto. Aquí no hay nada: jugar con cualquiera de estos métodos es igual que jugar al azar.`;
  t += `\n\n<i>Solo audita. Cada línea cobra por sí sola (0 o 5+ aciertos): el Kino devuelve ≈56%.</i>`;
  return t;
}
async function audYaGuardada(n, tipo) { // evita filas repetidas: una por cantidad de sorteos y tipo
  try {
    const h = await axios.get(sbAud('?select=sorteos,detalle&order=creado.desc&limit=200'), { headers: SB_HEADERS(), timeout: 15000 });
    return h.data.some(a => +a.sorteos === n && ((a.detalle && a.detalle.tipo) || 'basica') === tipo);
  } catch (e) { return false; }
}
async function auditoriaProfundaGuardar(r) {
  if (!SUPABASE_ACTIVO || await audYaGuardada(r.n, 'profunda')) return;
  try {
    await axios.post(sbAud(), { fecha: fechaRD(), sorteos: r.n, veredicto: r.fuera.length ? 'alerta' : 'ok', menor_p: r.menorP, detalle: { tipo: 'profunda', pruebas: r.tests.length, fuera: r.fuera.map(x => x.nombre), metodos: Object.fromEntries(r.metodos.map(m => [m.metodo, +m.z.toFixed(2)])) } }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) { console.error('⚠️ auditoria profunda guardar:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
}
// ── 🔗 CRUCE ENTRE LOTERÍAS (/cruce) ─────────────────────────────────────────
// Pregunta: ¿alguna lotería copia o depende de otra? Si cada sorteo es independiente,
// dos loterías comparten número (o primer premio) solo por azar. Se mide cuántos días
// pasa de verdad contra lo que da el azar, mezclando al azar los días de cada lotería.
const CRUCE = { minDias: 30, simulaciones: 300, minLoterias: 4 };
function cruceSerie(filas) {
  const porClave = {}; // clave -> { nombre, dias: Map(fecha -> [n1,n2,n3]) }
  for (const d of filas) {
    if (!d || !d.sorteos || !/^\d{4}-\d{2}-\d{2}$/.test(d.fecha || '')) continue;
    for (const [k, s] of Object.entries(d.sorteos)) {
      if (!s || !Array.isArray(s.numeros) || s.numeros.length < 3) continue;
      const n = s.numeros.slice(0, 3).map(x => parseInt(x, 10));
      if (!n.every(x => Number.isInteger(x) && x >= 0 && x <= 99)) continue;
      (porClave[k] = porClave[k] || { nombre: s.nombre || k, dias: new Map() }).dias.set(d.fecha, n);
    }
  }
  return porClave;
}
function cruceCalcular(filas, opc = {}) {
  const R = opc.simulaciones || CRUCE.simulaciones;
  let seed = opc.seed || 12345;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ser = cruceSerie(filas);
  const claves = Object.keys(ser).filter(k => ser[k].dias.size >= CRUCE.minDias).sort();
  if (claves.length < CRUCE.minLoterias) return { ok: false, loterias: claves.length };
  const idx = {}; claves.forEach((k, i) => idx[k] = i);
  const fechas = [...new Set(claves.flatMap(k => [...ser[k].dias.keys()]))].sort();
  // vals[i][d] = números de la lotería i el día d (o null)
  const vals = claves.map(k => fechas.map(f => ser[k].dias.get(f) || null));
  const pares = [];
  for (let i = 0; i < claves.length; i++) for (let j = i + 1; j < claves.length; j++) {
    const comunes = []; for (let d = 0; d < fechas.length; d++) if (vals[i][d] && vals[j][d]) comunes.push(d);
    if (comunes.length >= CRUCE.minDias) pares.push({ i, j, comunes });
  }
  const comp = (a, b) => ({ comp: (a[0] === b[0] || a[0] === b[1] || a[0] === b[2] || a[1] === b[0] || a[1] === b[1] || a[1] === b[2] || a[2] === b[0] || a[2] === b[1] || a[2] === b[2]) ? 1 : 0, prim: a[0] === b[0] ? 1 : 0 });
  const medir = (v) => { // v = vals (posiblemente mezclados) → por par {comp, prim}
    const out = new Array(pares.length);
    for (let p = 0; p < pares.length; p++) {
      const { i, j, comunes } = pares[p]; let c = 0, f = 0;
      for (const d of comunes) { const a = v[i][d], b = v[j][d]; const m = comp(a, b); c += m.comp; f += m.prim; }
      out[p] = [c, f];
    }
    return out;
  };
  const obs = medir(vals);
  // Nulo: mezclar los días de cada lotería por separado (conserva su frecuencia propia, rompe el vínculo)
  const suma = pares.map(() => [0, 0]), sumaCuad = pares.map(() => [0, 0]);
  const totC = [], totF = [];
  const diasDe = vals.map(v => { const a = []; for (let d = 0; d < fechas.length; d++) if (v[d]) a.push(d); return a; });
  for (let s = 0; s < R; s++) {
    const mez = vals.map((v, i) => {
      const dd = diasDe[i], perm = dd.slice();
      for (let k = perm.length - 1; k > 0; k--) { const r = Math.floor(rnd() * (k + 1)); const t = perm[k]; perm[k] = perm[r]; perm[r] = t; }
      const nuevo = new Array(fechas.length).fill(null);
      dd.forEach((d, k) => { nuevo[d] = v[perm[k]]; });
      return nuevo;
    });
    const m = medir(mez); let tc = 0, tf = 0;
    for (let p = 0; p < pares.length; p++) { for (let q = 0; q < 2; q++) { suma[p][q] += m[p][q]; sumaCuad[p][q] += m[p][q] * m[p][q]; } tc += m[p][0]; tf += m[p][1]; }
    totC.push(tc); totF.push(tf);
  }
  const binSup = (n, p, k) => { if (k <= 0) return 1; if (p <= 0) return 0; if (p >= 1) return 1; let pm = Math.pow(1 - p, n), tot = 0; for (let x = 0; x <= n; x++) { if (x >= k) tot += pm; pm *= (n - x) / (x + 1) * p / (1 - p); } return Math.min(1, tot); }; // P(X>=k), X~Binomial(n,p)
  const normSup = z => 0.5 * audErfc(z / Math.SQRT2); // P(Z >= z)
  const stats = (arr, obsT) => { const mu = arr.reduce((a, b) => a + b, 0) / arr.length; const v = arr.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (arr.length - 1); const sd = Math.sqrt(v) || 1e-9; const z = (obsT - mu) / sd; return { obs: obsT, esperado: mu, z, p: normSup(z) }; };
  const detalle = pares.map((pr, p) => {
    const r = { a: ser[claves[pr.i]].nombre, b: ser[claves[pr.j]].nombre, n: pr.comunes.length };
    [['comp', 0], ['prim', 1]].forEach(([nom, q]) => {
      const mu = suma[p][q] / R, v = Math.max(sumaCuad[p][q] / R - mu * mu, 0) * R / (R - 1), sd = Math.sqrt(v) || 1e-9, z = (obs[p][q] - mu) / sd;
      r[nom] = { obs: obs[p][q], esperado: mu, z, p: binSup(pr.comunes.length, Math.min(0.999, Math.max(mu / pr.comunes.length, 1e-6)), obs[p][q]) };
    });
    return r;
  });
  const alfa = 0.05 / (pares.length * 2);
  const mejor = (nom) => [...detalle].sort((x, y) => x[nom].p - y[nom].p || y[nom].z - x[nom].z).slice(0, 3);
  return { ok: true, loterias: claves.length, pares: pares.length, dias: fechas.length, alfa,
    global: { comp: stats(totC, obs.reduce((a, b) => a + b[0], 0)), prim: stats(totF, obs.reduce((a, b) => a + b[1], 0)) },
    mejorComp: mejor('comp'), mejorPrim: mejor('prim'),
    fuera: detalle.filter(x => x.comp.p < alfa || x.prim.p < alfa).map(x => ({ a: x.a, b: x.b, comp: x.comp, prim: x.prim })) };
}
function cruceTexto(r) {
  if (!r.ok) return `🔗 Hacen falta al menos ${CRUCE.minLoterias} loterías con ${CRUCE.minDias} días de datos y hay ${r.loterias}.`;
  const pv = p => p < 0.001 ? '<0.001'.replace('<', '&lt;') : p.toFixed(3);
  const lin = (x, nom) => `• ${x.a} + ${x.b}: ${x[nom].obs} días (azar ${x[nom].esperado.toFixed(1)} de ${x.n}) · p=${pv(x[nom].p)}`;
  const g = r.global;
  const e = (r.fuera.length) ? `⚠️ <b>Pareja(s) fuera del azar</b> (p&lt;${r.alfa.toFixed(5)}):\n${r.fuera.map(x => `• ${x.a} + ${x.b}`).join('\n')}\nConfírmalo con más días antes de creerlo.` : `✅ <b>Ninguna pareja se sale del azar</b> (umbral p&lt;${r.alfa.toFixed(5)}, ya corregido por mirar ${r.pares * 2} comparaciones).`;
  return `🔗 <b>Cruce entre loterías</b>\n${r.loterias} loterías · ${r.pares} parejas · ${r.dias} días\n\n<b>En total</b>\n• Comparten algún número: ${g.comp.obs} veces (azar ${g.comp.esperado.toFixed(0)}) · p=${pv(g.comp.p)}\n• Mismo primer premio: ${g.prim.obs} veces (azar ${g.prim.esperado.toFixed(0)}) · p=${pv(g.prim.p)}\n\n${e}\n\n<b>Las 3 parejas que más comparten número</b>\n${r.mejorComp.map(x => lin(x, 'comp')).join('\n')}\n\n<b>Las 3 con más primeros premios iguales</b>\n${r.mejorPrim.map(x => lin(x, 'prim')).join('\n')}\n\n<i>Con tantas parejas, siempre habrá alguna que parezca rara por casualidad: por eso solo cuenta lo que pasa el umbral. Si hay copia entre dos loterías, aparece como p muy bajo y se repite en corridas siguientes.</i>`;
}
// ── /donde: en qué loterías le ha salido más a tus números (solo historial) ──
function dondeSeries() { // { clave: { nombre, dias: [[n1,n2,n3], ...] } } con todo el historial de quinielas
  const por = {};
  for (const d of [...estado.historico].sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
    for (const [k, s] of Object.entries(d.sorteos || {})) {
      const n = s && Array.isArray(s.numeros) && s.numeros.length >= 3 ? s.numeros.slice(0, 3).map(x => parseInt(x, 10)) : null;
      if (!n || !n.every(x => Number.isInteger(x) && x >= 0 && x <= 99)) continue;
      (por[k] = por[k] || { nombre: s.nombre || k, dias: [] }).dias.push(n);
    }
  }
  return por;
}
async function comandoDonde(chatId, arg) {
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  const t = String(arg || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const tipo = /super/.test(t) ? 'super' : /pale/.test(t) ? 'pale' : /quin/.test(t) ? 'quiniela' : null;
  if (!tipo) return '📍 <b>/donde</b> te dice en qué loterías le ha salido más a tus números:\n<code>/donde quiniela</code> · <code>/donde pale</code> · <code>/donde super pale</code>';
  const vig = await ojoVigilados();
  const nums = vig.todos;
  if (!nums.length) return '📍 Todavía no tengo suficiente historial para elegir tus números del día.';
  const S = dondeSeries(), claves = Object.keys(S).filter(k => S[k].dias.length >= 30);
  if (!claves.length) return '📍 Todavía no hay historial suficiente (30 días por lotería).';
  const pct = (k, n) => (n ? (100 * k / n).toFixed(1) : '0') + '%';
  const pie = '';
  if (tipo === 'quiniela') {
    const lin = nums.map(x => {
      const r = claves.map(k => ({ k, n: S[k].dias.length, h: S[k].dias.filter(d => d.includes(x)).length })).sort((a, b) => b.h / b.n - a.h / a.n || b.h - a.h).slice(0, 3);
      return `<b>${f2o(x)}</b>: ` + r.map(y => `${S[y.k].nombre} (${y.h} de ${y.n} · ${pct(y.h, y.n)})`).join(' · ');
    });
    return `📍 <b>Dónde sale más cada número</b> (entre las 3 primeras)\n\n${lin.join('\n')}${pie}`;
  }
  const fechaCorta2 = f => { const m = String(f || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[3]}/${+m[2]}` : ''; };
  const ordenFecha = [...estado.historico].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  const nombreDe = k => (S[k] && S[k].nombre) || k;
  const nuevoDia = d => { const t = {}; for (const [k, s] of Object.entries(d.sorteos || {})) { const n = s && Array.isArray(s.numeros) && s.numeros.length >= 3 ? s.numeros.slice(0, 3).map(x => parseInt(x, 10)) : null; if (n && n.every(x => Number.isInteger(x) && x >= 0 && x <= 99)) t[k] = n; } return t; };
  if (tipo === 'pale') {
    const lin = []; let sin = 0;
    for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++) {
      const a = nums[i], b = nums[j], por = {};
      for (const d of ordenFecha) for (const [k, n] of Object.entries(nuevoDia(d))) if (n.includes(a) && n.includes(b)) { const o = (por[k] = por[k] || { h: 0, ult: d.fecha }); o.h++; o.ult = d.fecha; }
      const r = Object.entries(por).sort((x, y) => y[1].h - x[1].h).slice(0, 3);
      if (!r.length) { sin++; continue; }
      lin.push(`<b>${f2o(a)}-${f2o(b)}</b>: ` + r.map(([k, o]) => `${nombreDe(k)} (${o.h}× · última ${fechaCorta2(o.ult)})`).join(' · '));
    }
    return `📍 <b>Dónde SÍ han salido juntos tus palés</b> (misma lotería, mismo día)\n\n${lin.length ? lin.join('\n') : 'Ninguna de tus parejas ha salido junta en el historial.'}${sin && lin.length ? `\n\n<i>Otras ${sin} parejas no han salido juntas nunca.</i>` : ''}${pie}`;
  }
  // Súper Palé: la 1ra de una lotería + la 1ra de otra, el mismo día (cualquier combinación de dos loterías)
  const combos = {};
  for (const d of ordenFecha) {
    const dia = nuevoDia(d), prim = Object.entries(dia).map(([k, n]) => [k, n[0]]);
    for (let x = 0; x < nums.length; x++) for (let y = x + 1; y < nums.length; y++) {
      const a = nums[x], b = nums[y], LA = prim.filter(([, n]) => n === a).map(([k]) => k), LB = prim.filter(([, n]) => n === b).map(([k]) => k);
      for (const la of LA) for (const lb of LB) {
        if (la === lb) continue;
        const key = `${a}-${b}|${[la, lb].sort().join('|')}`, o = (combos[key] = combos[key] || { a, b, la, lb, h: 0, ult: d.fecha }); o.h++; o.ult = d.fecha;
      }
    }
  }
  const lista = Object.values(combos).sort((x, y) => y.h - x.h || (y.ult > x.ult ? 1 : -1)).slice(0, 8);
  const hits = lista.length ? lista.map(c => `<b>${f2o(c.a)}-${f2o(c.b)}</b>: ${f2o(c.a)} en 1ra de ${nombreDe(c.la)} + ${f2o(c.b)} en 1ra de ${nombreDe(c.lb)} (${c.h}× · última ${fechaCorta2(c.ult)})`).join('\n') : 'Ninguna de tus parejas coincidió en la 1ra de dos loterías el mismo día.';
  const prim = nums.map(x => {
    const r = claves.map(k => ({ k, n: S[k].dias.length, h: S[k].dias.filter(d => d[0] === x).length })).filter(y => y.h > 0).sort((a, b) => b.h / b.n - a.h / a.n || b.h - a.h).slice(0, 3);
    return `<b>${f2o(x)}</b>: ` + (r.length ? r.map(y => `${nombreDe(y.k)} (${y.h} de ${y.n})`).join(' · ') : 'no ha salido en 1ra');
  });
  return `📍 <b>Dónde SÍ han coincidido en 1ra</b> (Súper Palé: dos loterías, el mismo día)\n\n${hits}\n\n<b>Dónde ha salido cada número en 1ra</b>\n${prim.join('\n')}${pie}`;
}
async function comandoCruce(chatId) {
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  try {
    await cargarHistTeoria();
    const porFecha = {};
    for (const d of histTeoria.filas) porFecha[d.fecha] = d;
    for (const d of estado.historico) porFecha[d.fecha] = d;
    return cruceTexto(cruceCalcular(Object.values(porFecha)));
  } catch (e) { console.log('[CRUCE]', e.message); return 'No pude hacer el cruce ahora. Prueba en un rato.'; }
}

async function comandoAuditoria(chatId, arg) {
  if (!SUPABASE_ACTIVO) return 'No disponible en este momento.';
  if (!TG_CHAT_IDS.includes(String(chatId)) && String(chatId) !== String(process.env.OJO_CHAT_ID || '')) return 'Este comando es personal.';
  try {
    if (/^hist/i.test(String(arg || '').trim())) {
      const h = await axios.get(sbAud('?select=fecha,sorteos,veredicto,menor_p,detalle,creado&order=creado.desc&limit=10'), { headers: SB_HEADERS(), timeout: 15000 });
      if (!h.data.length) return '📒 Todavía no hay auditorías guardadas. Escribe /auditoria para hacer la primera.';
      const filas = h.data.map(a => { const d = a.detalle || {}; if (d.tipo === 'profunda') return `${a.veredicto === 'ok' ? '✅' : '⚠️'} ${a.fecha} · ${a.sorteos} sorteos · PROFUNDA (${d.pruebas} pruebas) · menor p=${audP(+a.menor_p)}${(d.fuera || []).length ? ' · ' + d.fuera.join(', ') : ''}`; return `${a.veredicto === 'ok' ? '✅' : '⚠️'} ${a.fecha} · ${a.sorteos} sorteos · χ² bolas p=${audP(+d.unif_p)} · repetidos ${(+d.rep_prom).toFixed(2)} (p=${audP(+d.rep_p)}) · suma z=${audS(+d.suma_z)}`; });
      const alertas = h.data.filter(a => a.veredicto !== 'ok').length;
      return `📒 <b>Historial de auditorías</b> (últimas ${h.data.length})\n\n${filas.join('\n')}\n\n${alertas ? `⚠️ ${alertas} corrida(s) con alerta. Si no se repite en corridas siguientes, era casualidad.` : '✅ Todas normales.'}`;
    }
    const profunda = /^prof/i.test(String(arg || '').trim());
    await cargarHistTeoria();
    const serie = kinoSerie('9999-12-31').filter(x => x.fecha >= AUD.desde && x.nums.length === 20 && x.nums.every(n => n >= 1 && n <= 84));
    if (serie.length < AUD.minSorteos) return `🔬 Solo hay ${serie.length} sorteos de 84 bolas; se necesitan ${AUD.minSorteos} para que las pruebas digan algo.`;
    if (profunda) {
      if (serie.length < AUDP.minSorteos) return `🔬 Para la auditoría profunda hacen falta ${AUDP.minSorteos} sorteos de 84 bolas y hay ${serie.length}.`;
      const rp = auditoriaProfunda(serie); await auditoriaProfundaGuardar(rp); return auditoriaProfundaTexto(rp);
    }
    let tk = []; try { tk = (await axios.get(sbTickets('?origen=eq.kino-personal&revisado=eq.true&select=fecha,metodo,aciertos&order=fecha.asc&limit=5000'), { headers: SB_HEADERS(), timeout: 15000 })).data; } catch (e) {}
    const r = auditoriaCalcular(serie, tk);
    await auditoriaGuardar(r);
    return auditoriaTexto(r);
  } catch (e) { console.error('⚠️ auditoria:', e.message); return 'La auditoría falló. Intenta más tarde.'; }
}

// ── 📷 TICKET JUGADO (foto o /jugado) + 🧪 TICKETS VIRTUALES ────────────────
// 📷 Mandas la foto de tu ticket del Súper Kino al grupo Ojo → el bot lee fecha y líneas → te dice qué leyó →
//    confirmas con /ok → lo revisa por línea (cada línea cobra sola: 0 o 5+ aciertos). Si el sorteo ya salió, responde al instante.
//    Sin clave de lectura (ANTHROPIC_API_KEY en Render) usa /jugado con tus números. Solo el dueño o el grupo Ojo.
// 🧪 Después de cada Kino arma sin dinero un ticket por método (11) + 1 de azar, los revisa solo y lleva el marcador (/virtual).
const FOTO = { espera: 15 * 60 * 1000, modelo: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5' };
const FOTO_PROMPT = 'Eres un lector de tickets de lotería dominicana. Del ticket de la foto extrae: el juego (SuperKinoTv = "superkino"), la fecha del sorteo (YYYY-MM-DD), la hora del sorteo (HH:MM) y, para CADA línea de juego, los 10 números en el orden impreso. Si un número no se ve con total certeza, escribe null en su lugar: nunca adivines. Responde SOLO con JSON: {"juego":"","fecha":"","hora":"","lineas":[[10 números],...]}';
const fotoPend = new Map(); // chatId → { lineas, fecha, creado }
const fotoPermitido = chatId => TG_CHAT_IDS.includes(String(chatId)) || (!!process.env.OJO_CHAT_ID && String(chatId) === String(process.env.OJO_CHAT_ID));
const tgTexto = (chatId, texto) => axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: texto, parse_mode: 'HTML', disable_web_page_preview: true }, { timeout: 8000 }).catch(() => {});
function fotoValidarLineas(lineas) {
  const ok = [], mal = [];
  (Array.isArray(lineas) ? lineas : []).forEach((l, i) => {
    const nums = (Array.isArray(l) ? l : []).map(Number);
    const bien = nums.length === KINO_TICKET.pick && nums.every(n => Number.isInteger(n) && n >= KINO_TICKET.lo && n <= KINO_TICKET.hi) && new Set(nums).size === nums.length;
    if (bien) ok.push({ n: i + 1, nums: [...nums].sort((a, b) => a - b) }); else mal.push(i + 1);
  });
  return { ok, mal };
}
async function fotoLeerImagen(b64, tipo) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { sinClave: true };
  const r = await axios.post('https://api.anthropic.com/v1/messages', { model: FOTO.modelo, max_tokens: 900, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: tipo || 'image/jpeg', data: b64 } }, { type: 'text', text: FOTO_PROMPT }] }] }, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, timeout: 60000 });
  const m = (r.data.content || []).map(c => c.text || '').join('').match(/\{[\s\S]*\}/);
  if (!m) return { ilegible: true };
  try { return { data: JSON.parse(m[0]) }; } catch (e) { return { ilegible: true }; }
}
async function fotoLeerTicket(msg) {
  if (!process.env.ANTHROPIC_API_KEY) return { sinClave: true };
  const fi = await axios.get(`https://api.telegram.org/bot${TG_TOKEN}/getFile`, { params: { file_id: msg.photo[msg.photo.length - 1].file_id }, timeout: 15000 });
  const img = await axios.get(`https://api.telegram.org/file/bot${TG_TOKEN}/${fi.data.result.file_path}`, { responseType: 'arraybuffer', timeout: 30000 });
  return fotoLeerImagen(Buffer.from(img.data).toString('base64'), 'image/jpeg');
}
async function manejarFotoTicket(msg) {
  const chatId = msg.chat.id;
  if (!TG_TOKEN || !fotoPermitido(chatId)) return;
  let lec;
  try { lec = await fotoLeerTicket(msg); } catch (e) { console.error('⚠️ foto-ticket:', e.response ? e.response.status : e.message); return tgTexto(chatId, '📷 No pude leer la foto ahora. Intenta de nuevo en un momento, o manda tus números con <code>/jugado 02 05 07 …</code>.'); }
  if (lec.sinClave) return tgTexto(chatId, '📷 Para leer fotos falta activar la lectura (la clave ANTHROPIC_API_KEY en Render).\nMientras tanto manda tus líneas escritas: <code>/jugado 02 05 07 16 27 33 46 49 64 84 06 08 23 28 48 53 55 65 66 74</code> (cada 10 números es una línea).');
  const d = lec.data || {};
  if (lec.ilegible || (d.juego && !/kino/i.test(String(d.juego)))) return tgTexto(chatId, '📷 No pude leer un ticket del Súper Kino en esa foto. Mándala de frente, con buena luz y sin sombras, o usa <code>/jugado</code>.');
  const { ok, mal } = fotoValidarLineas(d.lineas);
  if (!ok.length) return tgTexto(chatId, '📷 No pude leer ninguna línea completa. Mándala otra vez más de frente y con buena luz, o usa <code>/jugado</code>.');
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha || '')) ? d.fecha : fechaSorteoTicket();
  fotoPend.set(String(chatId), { lineas: ok, fecha, creado: Date.now() });
  const f = x => String(x).padStart(2, '0'), hoy = new Date(fechaRD() + 'T12:00:00Z'), dif = Math.abs((new Date(fecha + 'T12:00:00Z') - hoy) / 86400000);
  let t = `📷 <b>Leí tu ticket del Súper Kino</b> (sorteo ${fecha}${d.hora ? ' ' + d.hora : ''})\n\n` + ok.map(l => `<b>Línea ${l.n}</b>: ${l.nums.map(f).join(' ')}`).join('\n');
  if (mal.length) t += `\n\n⚠️ No pude leer bien la${mal.length > 1 ? 's' : ''} línea${mal.length > 1 ? 's' : ''} ${mal.join(', ')} (no se guardará${mal.length > 1 ? 'n' : ''}).`;
  if (dif > 3) t += `\n\n⚠️ La fecha leída (${fecha}) está lejos de hoy: revísala.`;
  t += `\n\nSi está <b>todo bien</b> responde /ok · si algo está mal /cancelar y manda otra foto, o usa /jugado con tus números. (15 minutos)`;
  return tgTexto(chatId, t);
}
async function fotoGuardar(chatId, lineas, fecha) { // lineas: [{n, nums}]
  const f = x => String(x).padStart(2, '0');
  const existentes = new Set();
  for (const o of ['kino-personal', 'kino-foto']) {
    try { (await axios.get(sbTickets(`?origen=eq.${o}&fecha=eq.${fecha}&select=numeros,metodo`), { headers: SB_HEADERS(), timeout: 15000 })).data.forEach(t => existentes.add(t.numeros)); } catch (e) {}
  }
  const nuevas = lineas.filter(l => !existentes.has(l.nums.join(','))), repes = lineas.filter(l => existentes.has(l.nums.join(',')));
  const serie = kinoSerieEra().find(x => x.fecha === fecha);
  const salieron = serie ? new Set(serie.nums) : null;
  const filas = nuevas.map(l => {
    const hits = salieron ? l.nums.filter(n => salieron.has(n)).length : 0;
    return { chat_id: chatId, juego: 'superkino', numeros: l.nums.join(','), fecha, metodo: 'foto', origen: 'kino-foto', ...(salieron ? { revisado: true, aciertos: hits, pago: KINO_TICKET_PAGOS[hits] || 0 } : {}) };
  });
  if (filas.length) await axios.post(sbTickets(), filas, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  let t = '';
  if (repes.length) t += `ℹ️ ${repes.length === 1 ? 'La línea' : 'Las líneas'} ${repes.map(l => l.n).join(', ')} ya estaba${repes.length > 1 ? 'n' : ''} registrada${repes.length > 1 ? 's' : ''} (la armó el bot o ya la habías confirmado), no la dupliqué.\n\n`;
  if (!filas.length) return t + 'No quedó nada nuevo por guardar.';
  if (!salieron) return t + `🎟️ Guardé ${filas.length} línea${filas.length > 1 ? 's' : ''} para el Súper Kino del <b>${fecha}</b>. Cuando salga el sorteo te digo cuántos acertó cada una.`;
  let jugado = 0, devuelto = 0;
  const lin = filas.map((r, i) => {
    const mios = r.numeros.split(',').map(Number); jugado += KINO_TICKET.precio; devuelto += r.pago;
    return `<b>Línea ${nuevas[i].n}</b>\n${mios.map(n => salieron.has(n) ? `<b>${f(n)}</b>✅` : f(n)).join(' ')}\n→ <b>${r.aciertos} ${r.aciertos === 1 ? 'acierto' : 'aciertos'}</b>${r.pago > 0 ? ` · paga <b>${dinero(r.pago)}</b>${r.pago > 100000 ? ' <i>(antes de impuestos)</i>' : ''}` : ' · no pagó'}`;
  });
  return t + `📷 <b>Resultado de tu ticket (sorteo ${fecha})</b>\n\n${lin.join('\n\n')}\n\n💵 Jugado ${dinero(jugado)} · devuelto <b>${dinero(devuelto)}</b>\n<i>Cada línea cobra sola (0 o 5+ aciertos): los aciertos de una línea no se suman a otra. El azar devuelve ~56%. Verifica siempre con tu ticket oficial.</i>`;
}
// ── 🧪 virtuales ────────────────────────────────────────────────────────────
async function kinoVirtualGenerar(fecha) {
  if (!SUPABASE_ACTIVO) return { error: true };
  const serie = kinoSerieEra();
  if (serie.length < 11) return { pocos: true };
  const ya = await axios.get(sbTickets(`?origen=eq.kino-virtual&fecha=eq.${fecha}&select=id&limit=1`), { headers: SB_HEADERS(), timeout: 15000 });
  if (ya.data.length) return { ya: true };
  const S = serie.map(x => x.nums), filas = [];
  for (const m of Object.keys(KINO_METODOS)) { try { filas.push({ metodo: m, nums: audTicketMetodo(m, S).sort((a, b) => a - b) }); } catch (e) {} }
  filas.push({ metodo: 'azar-virtual', nums: aleatorios(KINO_TICKET.pick, KINO_TICKET.lo, KINO_TICKET.hi).sort((a, b) => a - b) });
  await axios.post(sbTickets(), filas.map(t => ({ chat_id: 0, juego: 'superkino', numeros: t.nums.join(','), fecha, metodo: t.metodo, origen: 'kino-virtual' })), { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  return { n: filas.length };
}
async function kinoVirtualPostSorteo(nuevos) { // en silencio: sin mensajes, solo junta datos
  const kino = (nuevos || []).find(n => n.clave === 'superkino');
  if (!SUPABASE_ACTIVO || !kino || !kino.numeros || kino.numeros.length < 20) return;
  try { await kinoVirtualGenerar(fechaSorteoTicket()); } catch (e) { console.error('⚠️ virtual:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); }
}
function virtualVeredicto(n, hits) { // 12 comparaciones a la vez: hace falta z de 3 para que cuente
  const media = KINO_TICKET.pick * 20 / 84, varT = KINO_TICKET.pick * (20 / 84) * (64 / 84) * ((84 - KINO_TICKET.pick) / 83);
  if (n < 30) return { z: null, txt: `⚪ faltan ${30 - n} para juzgarlo` };
  const z = (hits - n * media) / Math.sqrt(n * varT);
  return { z, txt: z >= 3 ? `🟢 z=${z.toFixed(1)} sobre el azar (a confirmar)` : z <= -3 ? `🔴 z=${z.toFixed(1)} bajo el azar` : `🟡 z=${z.toFixed(1)} como el azar` };
}
async function virtualDatos() { // [{metodo, n, hits, paga, prom, z, txt}] ordenado de mejor a peor
  const r = await axios.get(sbTickets('?origen=eq.kino-virtual&revisado=eq.true&select=metodo,aciertos,pago&limit=20000'), { headers: SB_HEADERS(), timeout: 20000 });
  const por = {};
  for (const t of r.data) { const m = (por[t.metodo] = por[t.metodo] || { n: 0, hits: 0, paga: 0 }); m.n++; m.hits += t.aciertos || 0; if ((t.pago || 0) > 0) m.paga++; }
  return Object.entries(por).map(([k, m]) => { const v = virtualVeredicto(m.n, m.hits); return { metodo: k, n: m.n, hits: m.hits, paga: m.paga, prom: m.hits / m.n, z: v.z, txt: v.txt }; }).sort((a, b) => (b.z ?? -99) - (a.z ?? -99) || b.n - a.n);
}
async function virtualMarcador() {
  const filas = await virtualDatos();
  if (!filas.length) return '🧪 Todavía no hay tickets virtuales revisados. Se arman después de cada Súper Kino (sin dinero) y se revisan solos en el siguiente sorteo. Para empezar hoy: <code>/virtual ahora</code>';
  const dias = Math.max(...filas.map(m => m.n));
  return `🧪 <b>Marcador virtual</b> (sin dinero · ${dias} día${dias > 1 ? 's' : ''})\nAzar: ${(KINO_TICKET.pick * 20 / 84).toFixed(2)} aciertos por línea · paga 10.8%\n\n` + filas.map(m => `• <b>${m.metodo}</b>: ${m.n} tickets · ${m.prom.toFixed(2)} · paga ${(100 * m.paga / m.n).toFixed(0)}% · ${m.txt}`).join('\n') + `\n\n<i>Con 12 comparaciones a la vez hace falta z≥3 para que algo cuente, y aun así se confirma con más días. Para ver el pasado completo: /auditoria profunda</i>`;
}
async function comandoFoto(chatId, comando, arg) {
  if (!SUPABASE_ACTIVO || !fotoPermitido(chatId)) return null;
  const k = String(chatId);
  try {
    if (comando === '/cancelar') { const h = fotoPend.delete(k); return h ? '🗑️ Listo, descarté lo que leí. Manda otra foto o usa /jugado.' : 'No hay nada pendiente por confirmar.'; }
    if (comando === '/ok') {
      const p = fotoPend.get(k);
      if (!p || Date.now() - p.creado > FOTO.espera) { fotoPend.delete(k); return 'No tengo ninguna lectura pendiente (o ya pasaron 15 minutos). Manda la foto otra vez o usa /jugado.'; }
      fotoPend.delete(k);
      return await fotoGuardar(chatId, p.lineas, p.fecha);
    }
    if (comando === '/jugado') {
      const nums = (String(arg || '').match(/\d+/g) || []).map(Number);
      if (!nums.length) return '🎟️ <b>Tu ticket jugado</b>\nEscribe los números de cada línea (10 por línea), todos seguidos:\n<code>/jugado 02 05 07 16 27 33 46 49 64 84 06 08 23 28 48 53 55 65 66 74</code>\nCada 10 números es una línea (hasta 12). La revisión llega sola cuando salga el sorteo.';
      if (nums.length % KINO_TICKET.pick) return `El Kino lleva ${KINO_TICKET.pick} números por línea y mandaste ${nums.length}: no cuadra en grupos de ${KINO_TICKET.pick}. Revisa que no falte ninguno.`;
      const lineas = []; for (let i = 0; i < nums.length; i += KINO_TICKET.pick) lineas.push(nums.slice(i, i + KINO_TICKET.pick));
      if (lineas.length > 12) return 'Máximo 12 líneas por mensaje.';
      const { ok, mal } = fotoValidarLineas(lineas);
      if (mal.length) return `La línea ${mal.join(', ')} tiene números repetidos o fuera de 1–84. Revísala y manda de nuevo.`;
      return await fotoGuardar(chatId, ok, fechaSorteoTicket());
    }
    if (comando === '/virtual') {
      if (/^ahora/i.test(String(arg || '').trim())) {
        const g = await kinoVirtualGenerar(fechaSorteoTicket());
        return g.pocos ? '🧪 Todavía hay pocos sorteos de 84 bolas.' : g.ya ? `🧪 Los virtuales del ${fechaSorteoTicket()} ya estaban armados.` : g.error ? 'No disponible ahora.' : `🧪 Armé ${g.n} tickets virtuales (11 métodos + azar) para el Súper Kino del ${fechaSorteoTicket()}. Sin dinero: se revisan solos. /virtual para el marcador.`;
      }
      return await virtualMarcador();
    }
  } catch (e) { console.error('⚠️ comandoFoto:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return 'No pude hacerlo ahora. Intenta de nuevo en un momento.'; }
  return null;
}

// ── 🖥️ PANEL DEL KINO EN LA PÁGINA ─────────────────────────────────────────
// Público (sin datos personales): GET /api/kino-panel → auditoría del azar, historial de auditorías y marcador virtual.
// Privado (clave PANEL_CLAVE en Render, cabecera x-panel-clave): tus tickets, y verificar un ticket con la cámara desde la página.
const PANEL = { cache: null, clave: '', fallos: new Map(), pend: new Map() };
function panelClaveOk(req, res) {
  const esperada = process.env.PANEL_CLAVE;
  if (!esperada) { res.status(503).json({ error: 'Falta configurar PANEL_CLAVE en Render.' }); return false; }
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  let f = PANEL.fallos.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - f.t > 15 * 60 * 1000) f = { n: 0, t: Date.now() };
  if (f.n >= 8) { PANEL.fallos.set(ip, f); res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' }); return false; }
  const cr = require('crypto'), h = x => cr.createHash('sha256').update(String(x)).digest();
  if (!cr.timingSafeEqual(h(req.headers['x-panel-clave'] || (req.query && req.query.clave) || ''), h(esperada))) { f.n++; PANEL.fallos.set(ip, f); res.status(401).json({ error: 'Clave incorrecta.' }); return false; }
  return true;
}
const panelDestino = () => Number(process.env.OJO_CHAT_ID || TG_CHAT_IDS[0]);
app.get('/api/kino-panel', async (req, res) => {
  try {
    await cargarHistTeoria();
    const serie = kinoSerie('9999-12-31').filter(x => x.fecha >= AUD.desde && x.nums.length === 20 && x.nums.every(n => n >= 1 && n <= 84));
    const clave = serie.length + ':' + (serie.length ? serie[serie.length - 1].fecha : '');
    if (!PANEL.cache || PANEL.clave !== clave) {
      const b = serie.length >= AUD.minSorteos ? auditoriaCalcular(serie, []) : null, p = serie.length >= AUDP.minSorteos ? auditoriaProfunda(serie) : null;
      if (b) delete b.cusum;
      PANEL.cache = { basica: b, profunda: p }; PANEL.clave = clave;
    }
    let virtual = [], historial = [];
    if (SUPABASE_ACTIVO) {
      try { virtual = await virtualDatos(); } catch (e) {}
      try { historial = (await axios.get(sbAud('?select=fecha,sorteos,veredicto,menor_p,detalle&order=creado.desc&limit=12'), { headers: SB_HEADERS(), timeout: 15000 })).data; } catch (e) {}
    }
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ actualizado: new Date().toISOString(), sorteos: serie.length, desde: AUD.desde, ultimo: serie.length ? serie[serie.length - 1].fecha : null, azarSugerido: 10 * 20 / 84, auditoria: PANEL.cache, virtual, historial });
  } catch (e) { console.error('⚠️ kino-panel:', e.message); res.status(500).json({ error: 'No disponible ahora.' }); }
});
app.post('/api/kino-privado', async (req, res) => {
  if (!panelClaveOk(req, res)) return;
  if (!SUPABASE_ACTIVO) return res.status(503).json({ error: 'No disponible.' });
  try {
    let t = [];
    for (const o of ['kino-personal', 'kino-foto']) t = t.concat((await axios.get(sbTickets(`?origen=eq.${o}&select=id,fecha,metodo,origen,numeros,revisado,aciertos,pago&order=id.desc&limit=40`), { headers: SB_HEADERS(), timeout: 15000 })).data);
    t.sort((a, b) => b.id - a.id); t = t.slice(0, 40);
    const rev = t.filter(x => x.revisado);
    res.json({ tickets: t.map(x => ({ fecha: x.fecha, metodo: x.metodo, origen: x.origen, numeros: x.numeros, revisado: !!x.revisado, aciertos: x.aciertos, pago: x.pago })), jugado: rev.length * KINO_TICKET.precio, devuelto: rev.reduce((s, x) => s + (x.pago || 0), 0) });
  } catch (e) { res.status(500).json({ error: 'No disponible ahora.' }); }
});
app.post('/api/ticket-foto', async (req, res) => {
  if (!panelClaveOk(req, res)) return;
  try {
    const m = String((req.body && req.body.imagen) || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return res.status(400).json({ error: 'No pude leer la imagen. Usa una foto JPG o PNG.' });
    if (m[2].length > 5.5 * 1024 * 1024) return res.status(413).json({ error: 'La foto es muy grande.' });
    const lec = await fotoLeerImagen(m[2], m[1]);
    if (lec.sinClave) return res.status(503).json({ error: 'Falta activar la lectura (ANTHROPIC_API_KEY en Render). Mientras tanto usa /jugado en el grupo Ojo.' });
    const d = lec.data || {};
    if (lec.ilegible || (d.juego && !/kino/i.test(String(d.juego)))) return res.status(422).json({ error: 'No pude leer un ticket del Súper Kino en esa foto. Tómala de frente, con buena luz y sin sombras.' });
    const { ok, mal } = fotoValidarLineas(d.lineas);
    if (!ok.length) return res.status(422).json({ error: 'No pude leer ninguna línea completa. Intenta otra foto más de frente.' });
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha || '')) ? d.fecha : fechaSorteoTicket();
    const id = require('crypto').randomBytes(8).toString('hex');
    PANEL.pend.set(id, { lineas: ok, fecha, creado: Date.now() });
    for (const [k, v] of PANEL.pend) if (Date.now() - v.creado > FOTO.espera) PANEL.pend.delete(k);
    res.json({ id, fecha, hora: d.hora || null, lineas: ok, mal });
  } catch (e) { console.error('⚠️ ticket-foto web:', e.response ? e.response.status : e.message); res.status(500).json({ error: 'No pude leer la foto ahora. Intenta de nuevo.' }); }
});
app.post('/api/ticket-foto/confirmar', async (req, res) => {
  if (!panelClaveOk(req, res)) return;
  try {
    const id = String((req.body && req.body.id) || ''), p = PANEL.pend.get(id);
    if (!p || Date.now() - p.creado > FOTO.espera) { PANEL.pend.delete(id); return res.status(410).json({ error: 'Ya pasaron 15 minutos. Toma la foto otra vez.' }); }
    PANEL.pend.delete(id);
    res.json({ texto: await fotoGuardar(panelDestino(), p.lineas, p.fecha) });
  } catch (e) { console.error('⚠️ ticket-foto confirmar:', e.message); res.status(500).json({ error: 'No pude guardarlo ahora.' }); }
});

// ── WEBHOOK Telegram ───────────────────────────────────────────────────────
const WEBHOOK_SECRETO = TG_TOKEN ? require('crypto').createHash('sha256').update('reydis-webhook|' + TG_TOKEN).digest('hex').slice(0, 48) : '';
let webhookConSecreto = false; // solo se exige el secreto después de registrarlo con éxito (evita dejar al bot sin recibir comandos)
app.post('/api/telegram-webhook', async (req, res) => {
  if (webhookConSecreto && req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRETO) return res.sendStatus(403);
  res.sendStatus(200); 
  try {
    const msg = req.body && req.body.message;
    if (!msg) return;
    if (!msg.text) { if (msg.photo && msg.photo.length) await manejarFotoTicket(msg); return; } // 📷 foto de un ticket
    const chatId = msg.chat.id;
    const [cmd, ...resto] = msg.text.trim().split(/\s+/);
    const comando = cmd.toLowerCase().replace(/@\w+$/, '');
    const argComando = resto.join(' ');

    if (comando === '/start') {
      await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: `🇩🇴 <b>REYDIS RADAR PRO</b> 📡\n\nTu chat ID: <code>${chatId}</code>`, parse_mode: 'HTML' });
    } else if (comando === '/proyectoanguila' && [process.env.OJO_CHAT_ID, process.env.ANGUILA_CHAT_ID].filter(Boolean).map(String).includes(String(chatId))) {
      const id = process.env.ANGUILA_CHAT_ID; let t = `🅰️ <b>Proyecto Anguila</b>\n${id ? `Chat configurado (termina en ${String(id).slice(-4)}). Te mando una prueba allá.` : 'ANGUILA_CHAT_ID NO está configurado: los tickets llegan al Ojo.'}`;
      try { for (const v of Object.values(ASUP.vars)) { const sd = await asupSaldo(v); t += `\n${v.icono} ${v.nombre}: ${sd.filas.length} día${sd.filas.length === 1 ? '' : 's'} jugado${sd.filas.length === 1 ? '' : 's'} · banca ${dinero(sd.saldo)}`; } } catch (e) { t += '\n(no pude leer los tickets: ' + e.message + ')'; }
      await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: t, parse_mode: 'HTML' });
      if (id) await anguilaEnviar('🅰️ <b>Proyecto Anguila</b>: prueba de conexión ✅\nAquí llegarán los tickets de Súper Palé (Radar y Anguila, cada uno de dos formas), los premios y el cierre del día.');
    } else if (comando === '/hoy') {
      await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: `🇩🇴 <b>RESULTADOS</b> — ${fechaRD()}\n\nConsulta la web para ver en tiempo real.`, parse_mode: 'HTML' });
    } else if (['/ojo', '/kino', '/kinohistorial', '/auditoria', '/cruce', '/donde', '/demo', '/reto', '/prueba', '/metodo', '/historial', '/ok', '/cancelar', '/jugado', '/virtual'].includes(comando) && process.env.OJO_CHAT_ID && String(chatId) === String(process.env.OJO_CHAT_ID)) {
      const resp = comando === '/ojo' ? await comandoOjo(chatId, argComando) : comando === '/auditoria' ? await comandoAuditoria(chatId, argComando) : comando === '/cruce' ? await comandoCruce(chatId) : comando === '/donde' ? await comandoDonde(chatId, argComando) : comando === '/prueba' ? await comandoPrueba(chatId) : comando === '/metodo' ? await comandoMetodo(chatId, argComando) : comando === '/reto' ? await comandoReto(chatId) : comando === '/demo' ? await comandoDemo(chatId) : comando === '/historial' ? await comandoHistorial(chatId) : ['/ok', '/cancelar', '/jugado', '/virtual'].includes(comando) ? await comandoFoto(chatId, comando, argComando) : await comandoKinoPersonal(chatId, comando, argComando); // el grupo privado OJO acepta /ojo y el Kino personal
      if (resp) await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: resp, parse_mode: 'HTML', disable_web_page_preview: true });
    } else if (msg.chat.type === 'private' && ['/loterias', '/misavisos', '/avisar', '/parar', '/noavisar', '/ticket', '/mistickets', '/borrarticket', '/kino', '/kinohistorial', '/ojo', '/auditoria', '/cruce', '/donde', '/demo', '/reto', '/prueba', '/metodo', '/historial', '/ok', '/cancelar', '/jugado', '/virtual'].includes(comando)) {
      const resp = comando === '/ojo' ? await comandoOjo(chatId, argComando) : comando === '/auditoria' ? await comandoAuditoria(chatId, argComando) : comando === '/cruce' ? await comandoCruce(chatId) : comando === '/donde' ? await comandoDonde(chatId, argComando) : comando === '/prueba' ? await comandoPrueba(chatId) : comando === '/metodo' ? await comandoMetodo(chatId, argComando) : comando === '/reto' ? await comandoReto(chatId) : comando === '/demo' ? await comandoDemo(chatId) : comando === '/historial' ? await comandoHistorial(chatId) : ['/ok', '/cancelar', '/jugado', '/virtual'].includes(comando) ? await comandoFoto(chatId, comando, argComando) : ['/kino', '/kinohistorial'].includes(comando) ? await comandoKinoPersonal(chatId, comando, argComando) : ['/ticket', '/mistickets', '/borrarticket'].includes(comando) ? await comandoTickets(chatId, comando, argComando) : await comandoAvisos(chatId, comando, argComando);
      if (resp) await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { chat_id: chatId, text: resp, parse_mode: 'HTML', disable_web_page_preview: true });
    }
  } catch (e) { console.error('⚠️ comando de Telegram:', e.message); }
});


// ── 🅰️ PROYECTO ANGUILA SÚPER (24 dic 2026): dos tickets de Súper Palé por separado, para medir cada día su desempeño.
// Estrategia RADAR (los 5 números del Radar, ticket de la mañana) y estrategia ANGUILA (los 5 de Anguila, ticket de las 12:05).
// Cada ticket compra TODAS las parejas de loterías donde al menos una es Anguila (Anguila con cada otra lotería y Anguila con Anguila), con las 10 parejas de números.
// Banca demo RD$10,000 cada uno. Gana RD$3,000 por RD$1 si cada número sale de 1ra en las dos loterías. Todo va a su propio chat (ANGUILA_CHAT_ID) o, si no existe, al Ojo.
const ASUP = { banca: 20000, apuesta: 1, pago: 3000, desde: '2026-12-24',
  vars: { radar: { origen: 'asup-radar', serie: 'AR', nombre: 'RADAR', titulo: 'PROYECTO ANGUILA · RADAR', etiqueta: 'NÚMEROS · RADAR DEL DÍA', icono: '📡' },
          anguila: { origen: 'asup-ang', serie: 'AN', nombre: 'ANGUILA', titulo: 'PROYECTO ANGUILA · ANGUILA', etiqueta: 'NÚMEROS · ANGUILA AM', icono: '🅰️' },
          // (Radar 2 y Anguila 2 —sin Anguila-Anguila— se retiraron el 31 dic: sus resultados se calculan en el sitio a partir de los tickets Radar y Anguila, sin gastar más banca)
          // Tickets chicos: solo 6 loterías fijas (elegidas el 28 dic con datos históricos), todas las parejas entre ellas, banca RD$3,000
          // Tickets ESPECIALES (31 dic): 6 loterías elegidas MIRANDO EL PASADO (donde más súper palés salieron en 59 días). No cuentan como prueba justa; se piden como curiosidad.
          radarE: { origen: 'asup-radar-esp', serie: 'ARE', nombre: 'RADAR ESPECIAL', titulo: 'TICKET ESPECIAL · RADAR', etiqueta: 'NÚMEROS · RADAR DEL DÍA', icono: '⭐', banca: 3000, desde: '2026-12-31', fijas: ['king_n', 'anguila_t', 'loteka', 'new_york_n', 'ang_17', 'ang_22'] },
          anguilaE: { origen: 'asup-ang-esp', serie: 'ANE', nombre: 'ANGUILA ESPECIAL', titulo: 'TICKET ESPECIAL · ANGUILA', etiqueta: 'NÚMEROS · ANGUILA AM', icono: '⭐', banca: 3000, desde: '2026-12-31', fijas: ['ang_16', 'ang_19', 'anguila_t', 'king_n', 'anguila_n', 'loteka'] },
          radar6: { origen: 'asup-radar6', serie: 'AR6', nombre: 'RADAR 6', titulo: 'PROYECTO ANGUILA · RADAR 6', etiqueta: 'NÚMEROS · RADAR DEL DÍA', icono: '📡', banca: 3000, desde: '2026-12-29', fijas: ['lotedom', 'king_t', 'real_t', 'suerte_t2', 'leidsa', 'nacional'] },
          anguila6: { origen: 'asup-ang6', serie: 'AN6', nombre: 'ANGUILA 6', titulo: 'PROYECTO ANGUILA · ANGUILA 6', etiqueta: 'NÚMEROS · ANGUILA AM', icono: '🅰️', banca: 3000, desde: '2026-12-29', fijas: ['anguila_t', 'ang_16', 'ang_17', 'anguila_n', 'king_n', 'ang_22'] } } };
// Días de fiesta en que, según el historial, ciertas loterías no sortean (se comprobó el 24 dic 2026 y el 31 dic 2025): no se compran boletos de ellas. El 1 ene casi no sortea nadie: no se arma ticket.
const ASUP_SIN_SORTEO = { '12-31': ['gana_mas', 'leidsa', 'nacional'], '12-24': ['gana_mas', 'leidsa', 'nacional'] }, ASUP_SIN_TICKET = ['01-01', '12-25'];
const asupEsAng = k => /^anguila_/.test(k) || ANGUILAS_PALE.includes(k);
function asupPares(claves, o) { // o = la variante: con "fijas" se juegan todas las parejas entre esas loterías; si no, las que tienen al menos una Anguila (o solo Anguila con no-Anguila si sinAA)
  const out = [], sinAA = o && o.sinAA, fijas = o && o.fijas;
  if (fijas) claves = claves.filter(k => fijas.includes(k));
  for (let i = 0; i < claves.length; i++) for (let j = i + 1; j < claves.length; j++) { const a = asupEsAng(claves[i]), b = asupEsAng(claves[j]); if (fijas || (sinAA ? (a !== b) : (a || b))) out.push([claves[i], claves[j]]); }
  return out;
}
const asupBoletos = (claves, o) => asupPares(claves, o).length * 10 * ASUP.apuesta;
async function anguilaEnviar(texto) { // chat propio "Proyecto Anguila"; sin configurar, va al Ojo
  const id = process.env.ANGUILA_CHAT_ID;
  if (!id) return ojoEnviar(texto);
  if (!TG_ACTIVO) return;
  await tgEnviarCola(id, texto, 'anguila-enviar');
}
const asupParse = f => { const [n = '', l = '', a = ''] = String(f.numeros || '').split('|'); return { nums: n.split(',').filter(Boolean).map(Number), claves: l.split(',').filter(Boolean), avisados: new Set(a.split(';').filter(Boolean)) }; };
function asupHits(nums, claves, fuente, opc) {
  const prim = {}; for (const k of claves) { const s = fuente[k]; if (s && s.numeros && s.numeros.length >= 3) prim[k] = +s.numeros[0]; }
  const hits = [];
  for (const [ka, kb] of asupPares(claves, opc)) {
    if (!(ka in prim) || !(kb in prim)) continue;
    const u = prim[ka], v = prim[kb];
    if (u !== v && nums.includes(u) && nums.includes(v)) { const [x, y] = [ka, kb].sort(); hits.push({ u, v, ka, kb, key: `${f2o(Math.min(u, v))}-${f2o(Math.max(u, v))}@${x}+${y}` }); }
  }
  return hits;
}
async function asupSaldo(v) {
  const r = await axios.get(sbTickets(`?origen=eq.${v.origen}&fecha=gte.${ASUP.desde}&select=id,fecha,numeros,revisado,aciertos,pago&order=id.asc&limit=5000`), { headers: SB_HEADERS(), timeout: 15000 });
  let jugado = 0, cobrado = 0;
  for (const f of r.data) { jugado += asupBoletos(asupParse(f).claves, v); cobrado += Number(f.pago) || 0; }
  return { filas: r.data, jugado, cobrado, saldo: (v.banca || ASUP.banca) - jugado + cobrado };
}
async function asupArmar(v, nums) {
  const hoy = fechaRD(), etq = 'asup-ticket-' + v.origen;
  if (hoy < (v.desde || ASUP.desde) || yaEnviado(etq) || !nums || nums.length < 5) return;
  if (ASUP_SIN_TICKET.includes(hoy.slice(5))) { await marcarEnviado(etq); return; }
  const sinS = ASUP_SIN_SORTEO[hoy.slice(5)] || [];
  const pend = ojoPendientes().filter(p => !sinS.includes(p.clave)); if (pend.length < 2) return;
  const sd = await asupSaldo(v);
  if (sd.filas.some(x => x.fecha === hoy)) { await marcarEnviado(etq); return; }
  const pendV = v.fijas ? pend.filter(p => v.fijas.includes(p.clave)) : pend;
  const claves = pendV.map(p => p.clave), pares = asupPares(claves, v).length, costo = pares * 10 * ASUP.apuesta;
  if (!pares || costo > sd.saldo) { await marcarEnviado(etq); if (!yaEnviado('asup-fin-' + v.origen) && sd.saldo < costo) { await marcarEnviado('asup-fin-' + v.origen); await anguilaEnviar(`🏁 <b>Se acabó la banca del Proyecto Anguila · ${v.nombre}</b>\n${asupTexto(v, sd)}`); } return; }
  try {
    await axios.post(sbTickets(), [{ chat_id: 0, juego: 'super-pale', numeros: `${nums.join(',')}|${claves.join(',')}|`, fecha: hoy, metodo: 'dia', origen: v.origen }], { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
  } catch (e) { console.error('⚠️ asup:', e.response ? JSON.stringify(e.response.data).slice(0, 200) : e.message); return; }
  await marcarEnviado(etq);
  await anguilaEnviar(rcTicketDemo({ juego: 'SÚPER PALÉ', serie: v.serie, titulo: v.titulo, etiqueta: v.etiqueta, radar: nums, jug: pendV, detalle: [`${pares} PARES DE LOTERÍAS x 10`, rcDer(`${(pares * 10).toLocaleString('en-US')} BOLETOS x RD$${ASUP.apuesta}`, dinero(costo)), ...(v.fijas ? [`TODAS LAS PAREJAS ENTRE LAS ${claves.length}`] : v.sinAA ? ['CADA ANGUILA CON LAS LOTERÍAS', 'QUE NO SON ANGUILA'] : ['CADA ANGUILA CON TODAS', 'Y ANGUILA CON ANGUILA'])], costo, antes: sd.saldo, despues: sd.saldo - costo, paga: ['GANA SI CADA NÚMERO SALE', 'DE 1ra EN LAS DOS LOTERÍAS', rcDer('PAGA POR RD$1:', dinero(ASUP.pago))] }));
}
async function asupLiquidar(v) {
  const sd = await asupSaldo(v), hoy = fechaRD(), premios = []; let cambio = false;
  for (const f of sd.filas.filter(x => !x.revisado)) {
    const fuente = sorteosOjoDia(f.fecha); if (!fuente) continue;
    const p = asupParse(f), hits = asupHits(p.nums, p.claves, fuente, v), nuevos = hits.filter(h => !p.avisados.has(h.key));
    const completo = f.fecha < hoy || p.claves.every(k => fuente[k] && fuente[k].numeros && fuente[k].numeros.length >= 3);
    if (!nuevos.length && !completo) continue;
    nuevos.forEach(h => p.avisados.add(h.key));
    const nombre = k => (fuente[k] && fuente[k].nombre) || k;
    await axios.patch(sbTickets(`?id=eq.${f.id}`), { numeros: `${p.nums.join(',')}|${p.claves.join(',')}|${[...p.avisados].join(';')}`, aciertos: p.avisados.size, pago: p.avisados.size * ASUP.pago * ASUP.apuesta, ...(completo ? { revisado: true } : {}) }, { headers: { ...SB_HEADERS(), Prefer: 'return=minimal' }, timeout: 15000 });
    cambio = true;
    const lot = (k, n) => { const nm = nombre(k), hr = fuente[k] && fuente[k].hora; return rcDer(` ${f2o(n)} → ${nm}`, hr && !nm.includes(hr) ? hr : ''); };
    for (const h of nuevos) premios.push({ lineas: [rcDer('SÚPER PALÉ', h.key.split('@')[0]), '1ra DE CADA LOTERÍA:', lot(h.ka, h.u), lot(h.kb, h.v)], premio: ASUP.pago * ASUP.apuesta });
  }
  if (!cambio) return;
  const nuevo = await asupSaldo(v);
  if (premios.length) await anguilaEnviar(rcPremio('ANGUILA SÚPER · ' + v.nombre.replace(/ \(.*\)/, '') + (v.sinAA ? ' 2' : ''), premios, nuevo.saldo));
}
function asupTexto(v, sd) {
  const dias = sd.filas.map(f => ({ f: f.fecha, jug: asupBoletos(asupParse(f).claves, v), cob: Number(f.pago) || 0, hits: f.aciertos || 0, pend: !f.revisado })).sort((a, b) => (a.f < b.f ? 1 : -1)).slice(0, 7);
  const hits = sd.filas.reduce((s, x) => s + (x.aciertos || 0), 0);
  return `Jugado ${dinero(sd.jugado)} · cobrado ${dinero(sd.cobrado)} → <b>${signoRD(sd.cobrado - sd.jugado)}</b>\n🏦 Banca: <b>${dinero(sd.saldo)}</b> (empezó con ${dinero(v.banca || ASUP.banca)})\n🔗 Súper palés que salieron: <b>${hits}</b> en ${sd.filas.length} día${sd.filas.length === 1 ? '' : 's'} jugado${sd.filas.length === 1 ? '' : 's'}\n\n` + dias.map(d => `• ${d.f}: jugó ${dinero(d.jug)} · cobró ${dinero(d.cob)} (${d.hits} acierto${d.hits === 1 ? '' : 's'})${d.pend ? ' · en juego' : ''}`).join('\n');
}
const asupCierresHechos = new Set(); // fechas cuyo cierre ya se envió (además se guarda en la base para sobrevivir reinicios)
async function asupCierreTodos() { // cierre de la noche: compara todos los tickets en un solo mensaje
  // Ya no depende del cierre del grupo Ojo: se envía desde las 11:45 PM; si ese día no salió (servicio dormido, etc.), se manda al día siguiente con el día ya cerrado.
  const hoyRD = fechaRD(), ahora = minutosActualesRD();
  const ayer = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - 24 * 3600 * 1000));
  const hoy = ahora >= OJO.minCierre ? hoyRD : ayer; // antes de las 11:45 PM solo queda pendiente el de ayer (se verifica en la base: si ya se mandó, no se repite)
  if (asupCierresHechos.has(hoy)) return;
  const etq = 'asup-cierre-todos', idSys = `sys|${hoy}|${etq}`;
  if (SUPABASE_ACTIVO) { try { const r = await leerJugadas(`id=eq.${encodeURIComponent(idSys)}&select=id`); if (r && r.length) { asupCierresHechos.add(hoy); return; } } catch (e) { return; } }
  const filas = [];
  for (const v of Object.values(ASUP.vars)) { const sd = await asupSaldo(v), f = sd.filas.find(x => x.fecha === hoy); filas.push({ v, sd, f }); }
  if (!filas.some(x => x.f)) return;
  asupCierresHechos.add(hoy);
  if (SUPABASE_ACTIVO) await upsertJugadas([{ id: idSys, clave: 'sistema', fecha: hoy, tipo: 'sistema', numeros: [], origen: 'sistema', grupo: etq, notificado: true, evaluado: true }]);
  const L = [`🅰️ <b>Proyecto Anguila — cierre ${hoy === hoyRD ? 'de hoy' : 'del ' + hoy.slice(8) + '/' + hoy.slice(5, 7)}</b>`, ''];
  let mejor = null;
  for (const { v, sd, f } of filas) {
    const acum = sd.cobrado - sd.jugado;
    if (!f && hoy < (v.desde || ASUP.desde)) continue;
    if (!f) { L.push(`${v.icono} <b>${v.nombre}</b>\n   Sin ticket hoy · banca ${dinero(sd.saldo)} · acumulado ${signoRD(acum)}`, ''); continue; }
    const jug = asupBoletos(asupParse(f).claves, v), cob = Number(f.pago) || 0, dia = cob - jug;
    if (!mejor || dia > mejor.dia) mejor = { v, dia };
    L.push(`${v.icono} <b>${v.nombre}</b>\n   Jugó ${dinero(jug)} · cobró ${dinero(cob)} → <b>${signoRD(dia)}</b> · súper palés hoy: ${f.aciertos || 0}\n   🏦 Banca ${dinero(sd.saldo)} · acumulado ${signoRD(acum)}`, '');
  }
  if (mejor) L.push(mejor.dia > 0 ? `🏆 Mejor de hoy: <b>${mejor.v.nombre}</b> (${signoRD(mejor.dia)})` : `Hoy ninguno ganó: el que menos perdió fue <b>${mejor.v.nombre}</b> (${signoRD(mejor.dia)})`);
  await anguilaEnviar(L.join('\n'));
}
async function asupTick(radarReal) {
  const { radar, anguila, radar6, anguila6, radarE, anguilaE } = ASUP.vars;
  for (const v of Object.values(ASUP.vars)) await asupLiquidar(v);
  if (minutosActualesRD() >= OJO.minManana) { await asupArmar(radar, radarReal); await asupArmar(radar6, radarReal); await asupArmar(radarE, radarReal); }
  const pk = ANG_PICKS_HOY.fecha === fechaRD() ? ANG_PICKS_HOY.pick : null;
  if (pk && minutosActualesRD() < ANG_TEST.desde * 60 + 30) { await asupArmar(anguila, pk); await asupArmar(anguila6, pk); await asupArmar(anguilaE, pk); }
  await asupCierreTodos();
}

// ── Protección anti-crash ──────────────────────────────────────────────────
process.on('uncaughtException', (err) => console.error('⚠️ [uncaughtException]', err.message));
process.on('unhandledRejection', (reason) => console.error('⚠️ [unhandledRejection]', reason));

// ── API oficial de enloteria.com (SOLO OBSERVA: no escribe en el historial; sirve para ver slugs y comparar) ──
// Token en la variable de entorno ENLOTERIA_TOKEN (nunca en el código ni en logs).
const ENL_API = { base: 'https://enloteria.com/api/v1', etag: null, vistos: new Set(), eventos: [], slugs: {}, ultimo: null, ultimoError: null, sondeos: 0, n304: 0 };
const enlHeaders = () => ({ Authorization: `Bearer ${process.env.ENLOTERIA_TOKEN}`, 'User-Agent': 'ReydisRadar/1.0 (+https://reydis.github.io/reydis-bot/)', Accept: 'application/json' });
// Loterías que YA seguimos (no se tocan) y claves para las nuevas (solo historial; no entran a Radar/Anguila/demo)
const ENL_CORE = new Set(['lotedom','la-primera','la-suerte','real','gana-mas','la-suerte-6pm','la-primera-noche','loteka','leidsa','nacional-noche','king-lottery-dia','king-lottery-noche','new-york-tarde','new-york-noche','florida-tarde','florida-noche']);
function enlClave(slug) {
  if (!slug || ENL_CORE.has(slug) || /^anguilla-/.test(slug)) return null;
  const x = EXTRA_LOT_LIST.find(e => e[3] === slug); if (x) return x[0];
  return 'ext_' + slug.replace(/-/g, '_');
}
function enlHoraTxt(closes) { // "2026-12-12T13:59:00-04:00" → "1:59 PM" (hora dominicana)
  const m = /T(\d{2}):(\d{2})/.exec(closes || ''); if (!m) return '';
  let h = parseInt(m[1], 10); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${m[2]} ${ap}`;
}
function enlExtraer(evt) { // → { clave, nombre, fecha, hora, nums } solo para loterías nuevas de 3 números
  const l = (evt && evt.data && evt.data.lottery) || {}, d = (evt && evt.data && evt.data.drawing) || {};
  const clave = enlClave(l.slug); if (!clave) return null;
  const nums = (d.numbers || []).map(n => String(n)); if (nums.length !== 3 || !nums.every(n => /^\d{1,2}$/.test(n))) return null;
  const fecha = (d.closes_at && d.closes_at.slice(0, 10)) || d.date; if (!fecha) return null;
  return { clave, nombre: l.name || l.slug, fecha, hora: enlHoraTxt(d.closes_at), nums: nums.map(n => parseInt(n, 10)) };
}
function enlRegistrar(evt) {
  if (!evt || !evt.id || ENL_API.vistos.has(evt.id)) return false;
  ENL_API.vistos.add(evt.id);
  const l = (evt.data && evt.data.lottery) || {}, d = (evt.data && evt.data.drawing) || {};
  const slug = l.slug || '?';
  const r = ENL_API.slugs[slug] = ENL_API.slugs[slug] || { nombre: l.name, pais: l.country, eventos: 0 };
  r.eventos++; r.ultimo = { fecha: d.date, numeros: d.numbers, cierra: d.closes_at, tipo: evt.type };
  try { if (evt.type !== 'drawing.deleted' && !evt.test) { const x = enlExtraer(evt); if (x && x.fecha === estado.fecha) { if (!estado.anguilas) estado.anguilas = crearAnguilasHora(); estado.anguilas[x.clave] = { nombre: x.nombre, hora: x.hora, numeros: x.nums, estado: 'disponible' }; } } } catch (e) {}
  ENL_API.eventos.push({ id: evt.id, tipo: evt.type, test: !!evt.test, slug, fecha: d.date, numeros: d.numbers, cierra: d.closes_at });
  if (ENL_API.eventos.length > 600) ENL_API.eventos.shift();
  return true;
}
async function enlSondear() {
  if (!process.env.ENLOTERIA_TOKEN) return;
  ENL_API.sondeos++;
  try {
    const h = enlHeaders(); if (ENL_API.etag) h['If-None-Match'] = ENL_API.etag;
    const r = await axios.get(`${ENL_API.base}/events/recent`, { headers: h, timeout: 15000, validateStatus: s => s === 200 || s === 304 });
    if (r.status === 304) { ENL_API.n304++; return; }
    ENL_API.etag = r.headers.etag || null;
    let nuevos = 0; for (const e of (r.data && r.data.events) || []) if (enlRegistrar(e)) nuevos++;
    ENL_API.ultimo = new Date().toISOString(); ENL_API.ultimoError = null;
    if (nuevos) console.log(`[ENL-API] ${nuevos} eventos nuevos`);
  } catch (e) { ENL_API.ultimoError = `${e.response?.status || ''} ${e.message}`.trim(); }
}
if (process.env.ENLOTERIA_TOKEN) { setTimeout(enlSondear, 5000); setInterval(enlSondear, 30000); }
app.get('/api/enloteria-eventos', (req, res) => {
  res.json({ token_configurado: !!process.env.ENLOTERIA_TOKEN, sondeos: ENL_API.sondeos, respuestas_304: ENL_API.n304, ultimo_ok: ENL_API.ultimo, ultimo_error: ENL_API.ultimoError,
    loterias_vistas: Object.keys(ENL_API.slugs).length, slugs: ENL_API.slugs, ultimos_eventos: ENL_API.eventos.slice(-20) });
});
// Trae el historial disponible (30 días) y solo lo CUENTA por slug (no guarda). Uso: /api/enloteria-historico?dias=30
app.get('/api/enloteria-historico', async (req, res) => {
  if (!process.env.ENLOTERIA_TOKEN) return res.status(400).json({ error: 'Falta ENLOTERIA_TOKEN en Render' });
  const dias = Math.min(parseInt(req.query.dias || '30', 10) || 30, 30);
  const desde = new Date(Date.now() - dias * 86400000).toISOString();
  const conteo = {}; let total = 0, paginas = 0, cursor = null, masViejo = null, masNuevo = null;
  try {
    for (; paginas < 40; paginas++) {
      const params = { limit: 500, 'types[]': 'drawing.published' };
      if (cursor) params.since = cursor; else params.since_time = desde;
      const r = await axios.get(`${ENL_API.base}/events`, { headers: enlHeaders(), params, timeout: 20000 });
      const evs = (r.data && r.data.events) || [];
      for (const e of evs) {
        const l = (e.data && e.data.lottery) || {}, d = (e.data && e.data.drawing) || {};
        const c = conteo[l.slug || '?'] = conteo[l.slug || '?'] || { nombre: l.name, pais: l.country, sorteos: 0, ejemplo: null };
        c.sorteos++; if (!c.ejemplo) c.ejemplo = { fecha: d.date, numeros: d.numbers };
        total++; if (d.date) { if (!masViejo || d.date < masViejo) masViejo = d.date; if (!masNuevo || d.date > masNuevo) masNuevo = d.date; }
      }
      cursor = r.data && r.data.next_cursor;
      if (!r.data || !r.data.has_more) break;
    }
    res.json({ dias, eventos: total, paginas: paginas + 1, desde_fecha: masViejo, hasta_fecha: masNuevo, loterias: Object.keys(conteo).length, por_loteria: conteo });
  } catch (e) { res.status(500).json({ error: `${e.response?.status || ''} ${e.message}`.trim(), detalle: e.response?.data || null, parcial: { total, conteo } }); }
});

// Importa el historial de la API (30 días) de las loterías NUEVAS de 3 números y lo guarda como historial. Uso: /api/enloteria-importar?dias=30&guardar=1
app.get('/api/enloteria-importar', async (req, res) => {
  if (!process.env.ENLOTERIA_TOKEN) return res.status(400).json({ error: 'Falta ENLOTERIA_TOKEN en Render' });
  if (estadoBackfill.activo) return res.status(409).json({ error: 'Ya hay un backfill corriendo' });
  const guardar = req.query.guardar === '1'; const dias = Math.min(parseInt(req.query.dias || '30', 10) || 30, 30);
  estadoBackfill = { activo: true, inicio: new Date().toISOString(), log: [], resumen: null };
  res.json({ iniciado: true, fuente: 'api-enloteria', modo: guardar ? 'GUARDAR' : 'SIMULACION', dias });
  const logBF = msg => { console.log(`[ENL-IMP] ${msg}`); estadoBackfill.log.push(msg); };
  try {
    const hoy = fechaRD(); const desde = new Date(Date.now() - dias * 86400000).toISOString();
    const datos = {}; let cursor = null, eventos = 0, usados = 0;
    for (let pg = 0; pg < 40; pg++) {
      const params = { limit: 500, 'types[]': ['drawing.published', 'drawing.updated'] };
      if (cursor) params.since = cursor; else params.since_time = desde;
      const r = await axios.get(`${ENL_API.base}/events`, { headers: enlHeaders(), params, timeout: 25000, paramsSerializer: p => Object.entries(p).flatMap(([k, v]) => Array.isArray(v) ? v.map(x => `${encodeURIComponent(k)}=${encodeURIComponent(x)}`) : [`${encodeURIComponent(k)}=${encodeURIComponent(v)}`]).join('&') });
      for (const e of (r.data && r.data.events) || []) { eventos++; const x = enlExtraer(e); if (!x || x.fecha >= hoy) continue; (datos[x.fecha] = datos[x.fecha] || {})[x.clave] = x; usados++; }
      logBF(`Página ${pg + 1}: ${eventos} eventos leídos, ${usados} de loterías nuevas`);
      cursor = r.data && r.data.next_cursor; if (!r.data || !r.data.has_more) break;
    }
    const fechas = Object.keys(datos).sort();
    if (!fechas.length) { logBF('Nada que procesar.'); return; }
    const existentes = {};
    if (SUPABASE_ACTIVO) {
      try {
        const cols = columnaAnguilas ? 'fecha,sorteos,cuartetas,especiales,anguilas' : 'fecha,sorteos,cuartetas,especiales';
        const r = await axios.get(`${SUPABASE_URL}/rest/v1/historico?select=${cols}&fecha=gte.${fechas[0]}&fecha=lte.${fechas[fechas.length - 1]}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, timeout: 20000 });
        for (const row of r.data) existentes[row.fecha] = row;
      } catch (e) { logBF(`AVISO Supabase: ${e.message}`); }
    }
    let nuevos = 0, dias_tocados = 0; const porClave = {};
    for (const f of fechas) {
      const base = existentes[f] || estado.historico.find(d => d.fecha === f) || { fecha: f, sorteos: crearSorteos(), cuartetas: crearCuartetas(), especiales: crearJuegosEspeciales() };
      base.sorteos = base.sorteos || crearSorteos();
      base.anguilas = { ...crearAnguilasHora(), ...(base.anguilas || {}) };
      let cambio = false;
      for (const [k, x] of Object.entries(datos[f])) {
        const act = base.anguilas[k];
        if (!act || !act.numeros || act.numeros.length < 3) { base.anguilas[k] = { nombre: x.nombre, hora: x.hora, numeros: x.nums, estado: 'disponible' }; nuevos++; porClave[k] = (porClave[k] || 0) + 1; cambio = true; }
      }
      if (cambio) { dias_tocados++; if (guardar) { await guardarEnSupabase(base); const idx = estado.historico.findIndex(d => d.fecha === f); if (idx >= 0) estado.historico[idx] = { ...estado.historico[idx], sorteos: base.sorteos, anguilas: base.anguilas }; } }
    }
    if (guardar) guardarEnDisco();
    estadoBackfill.resumen = { dias: fechas.length, dias_tocados, sorteos_nuevos: nuevos, loterias: Object.keys(porClave).length, por_clave: porClave };
    logBF(`✅ Listo: ${fechas.length} días · ${nuevos} sorteos nuevos de ${Object.keys(porClave).length} loterías ${guardar ? 'guardados' : '(simulación)'}`);
  } catch (e) { logBF(`❌ ERROR: ${e.response?.status || ''} ${e.message}`); }
  finally { estadoBackfill.activo = false; }
});

app.listen(PORT, async () => {
  console.log(`\n🚀 Reydis Engine v9.40-LOTO5-EVO en puerto ${PORT}`);
  await inicializarPersistenciaRemota();
  if (TG_ACTIVO) await enviarTelegram(`🚀 <b>REYDIS RADAR PRO</b> — Servidor Reiniciado y Conectado`);
  await sincronizar();

  const SELF_URL = process.env.RENDER_EXTERNAL_URL || `https://reydis-bot-service.onrender.com`;
  if (TG_TOKEN) { // registra el webhook con su candado (secret_token); allowed_updates se conserva
    try { const r = await axios.post(`https://api.telegram.org/bot${TG_TOKEN}/setWebhook`, { url: `${SELF_URL}/api/telegram-webhook`, secret_token: WEBHOOK_SECRETO }, { timeout: 10000 }); webhookConSecreto = !!(r.data && r.data.ok); console.log('🔐 Webhook de Telegram con secret_token:', webhookConSecreto); }
    catch (e) { console.error('⚠️ No pude registrar el secret_token del webhook:', e.response ? JSON.stringify(e.response.data).slice(0, 150) : e.message); }
  }
  setInterval(async () => { try { await axios.get(`${SELF_URL}/`, { timeout: 5000 }); } catch (e) {} }, 14 * 60 * 1000);
});
