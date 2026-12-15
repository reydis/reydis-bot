// Respaldo de Supabase a archivos JSON. Se usa desde .github/workflows/respaldo-semanal.yml
// - historico: datos públicos (resultados) -> siempre se respalda.
// - tablas con datos personales (tickets, avisos, jugadas…): SOLO si existe el secret BACKUP_CLAVE (se cifran con esa clave).
const fs = require('fs');
const URL_ = (process.env.SUPABASE_URL || '').replace(/\/$/, ''), KEY = process.env.SUPABASE_KEY || '';
if (!URL_ || !KEY) { console.error('Faltan SUPABASE_URL / SUPABASE_KEY'); process.exit(1); }
const PUBLICAS = ['historico'];
const PRIVADAS = ['tickets', 'avisos', 'jugadas', 'estrategias', 'auditorias', 'ojo_avisos', 'ojo_extra'];
const tablas = process.env.BACKUP_CLAVE ? [...PUBLICAS, ...PRIVADAS] : PUBLICAS;
(async () => {
  fs.mkdirSync('respaldo', { recursive: true });
  let fallos = 0;
  for (const t of tablas) {
    const filas = [];
    try {
      for (let desde = 0; ; desde += 1000) {
        const r = await fetch(`${URL_}/rest/v1/${t}?select=*&order=id.asc`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Range: `${desde}-${desde + 999}`, 'Range-Unit': 'items' } });
        if (r.status === 404 || r.status === 400) { // la tabla puede no tener columna id: reintenta sin orden
          const r2 = await fetch(`${URL_}/rest/v1/${t}?select=*`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Range: `${desde}-${desde + 999}`, 'Range-Unit': 'items' } });
          if (!r2.ok) throw new Error('HTTP ' + r2.status);
          const j2 = await r2.json(); filas.push(...j2); if (j2.length < 1000) break; continue;
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json(); filas.push(...j); if (j.length < 1000) break;
      }
      fs.writeFileSync(`respaldo/${t}.json`, JSON.stringify(filas));
      console.log(`✅ ${t}: ${filas.length} filas`);
    } catch (e) { fallos++; console.error(`❌ ${t}: ${e.message}`); }
  }
  if (fallos === tablas.length) process.exit(1);
})();
