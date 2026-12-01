#!/usr/bin/env node
/*
 * Descarga los casos de dengue del MINSA (Plataforma Nacional de Datos Abiertos)
 * y los resume en archivos JSON pequeños que la web lee.
 *
 * Lo ejecuta GitHub Actions todos los días (.github/workflows/publicar.yml).
 * No usa librerías externas: solo Node 20 o superior.
 *
 * Uso:
 *   node scripts/actualizar-datos.mjs                 descarga y procesa si el MINSA publicó algo nuevo
 *   node scripts/actualizar-datos.mjs --forzar        procesa aunque el archivo no haya cambiado
 *   node scripts/actualizar-datos.mjs --archivo x.csv usa un CSV ya descargado (para pruebas)
 *
 * Salidas:
 *   data/meta.json          resumen general, fuente y lista de años
 *   data/anios/AAAA.json    casos por distrito, semana y categoría de ese año
 *
 * Seguridad: solo descarga desde dominios del Estado peruano (gob.pe), valida las columnas
 * y el tamaño, y no escribe nada si el archivo llega incompleto o con muchos menos casos
 * que la versión anterior. Así una falla del MINSA nunca borra los datos publicados.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR_DATOS = path.join(RAIZ, 'data');
const DIR_ANIOS = path.join(DIR_DATOS, 'anios');
const META = path.join(DIR_DATOS, 'meta.json');

const DATASET_PAGINA = 'https://www.datosabiertos.gob.pe/dataset/vigilancia-epidemiol%C3%B3gica-de-dengue';
const DATASET_API = 'https://www.datosabiertos.gob.pe/api/3/action/package_show?id=vigilancia-epidemiol%C3%B3gica-de-dengue';
const CSV_RESPALDO = 'https://www.datosabiertos.gob.pe/sites/default/files/datos_abiertos_vigilancia_dengue_2000_2025_0.csv';
const SALA_URL = (anio, se) => `https://www.dge.gob.pe/portal/docs/vigilancia/sala/${anio}/SE${String(se).padStart(2, '0')}/dengue.pdf`;

const TAMANO_MAXIMO = 1.5 * 1024 ** 3;       // 1,5 GB
const AGENTE = 'Mozilla/5.0 (compatible; mapa-dengue-peru; +https://github.com)';
const COLUMNAS = ['departamento', 'provincia', 'distrito', 'enfermedad', 'ano', 'semana', 'tipo_dx', 'ubigeo', 'edad', 'tipo_edad', 'sexo'];

// Categorías fijas: tipo de diagnóstico × forma clínica (el orden importa, la web lo usa)
const DX = ['C', 'P'];                                   // confirmado, probable
const FORMAS = ['SIN SIGNOS', 'CON SIGNOS', 'GRAVE'];    // se busca el texto dentro de "enfermedad"
// Grupos de edad por etapa de vida (MINSA)
const EDADES = [[0, 11], [12, 17], [18, 29], [30, 59], [60, 200]];

const args = process.argv.slice(2);
const FORZAR = args.includes('--forzar');
const ARCHIVO_LOCAL = args.includes('--archivo') ? args[args.indexOf('--archivo') + 1] : null;

const log = (...m) => console.log('[datos]', ...m);
const leerJSON = (p, def = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return def; } };

function urlPermitida(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && (x.hostname === 'gob.pe' || x.hostname.endsWith('.gob.pe'));
  } catch { return false; }
}

async function pedir(url, opciones = {}, intentos = 3) {
  if (!urlPermitida(url)) throw new Error(`URL no permitida: ${url}`);
  let ultimo;
  for (let i = 1; i <= intentos; i++) {
    try {
      const r = await fetch(url, { ...opciones, headers: { 'User-Agent': AGENTE, ...(opciones.headers || {}) }, signal: AbortSignal.timeout(opciones.espera || 60_000) });
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      ultimo = e;
      log(`intento ${i} falló para ${url}: ${e.message}`);
      await new Promise(res => setTimeout(res, 3000 * i));
    }
  }
  throw ultimo;
}

// ---------- 1. Encontrar el enlace actual del CSV ----------
async function buscarCSV() {
  try {
    const r = await pedir(DATASET_API);
    const j = await r.json();
    const paquete = Array.isArray(j.result) ? j.result[0] : j.result;
    const csvs = (paquete?.resources || []).filter(x => /csv/i.test(x.format || '') || /\.csv($|\?)/i.test(x.url || ''));
    const elegido = csvs.find(x => /dengue/i.test(x.url)) || csvs[0];
    if (elegido && urlPermitida(elegido.url)) return elegido.url;
  } catch (e) { log('API del catálogo no disponible:', e.message); }
  try {
    const r = await pedir(DATASET_PAGINA);
    const html = await r.text();
    const m = html.match(/https:\/\/www\.datosabiertos\.gob\.pe\/sites\/default\/files\/[^"'\s<>]*dengue[^"'\s<>]*\.csv/i);
    if (m && urlPermitida(m[0])) return m[0];
  } catch (e) { log('Página del dataset no disponible:', e.message); }
  log('Uso el enlace conocido de respaldo.');
  return CSV_RESPALDO;
}

// ---------- 2. Último informe (sala situacional) del CDC ----------
function semanaAproximada(fecha = new Date()) {
  const inicio = Date.UTC(fecha.getUTCFullYear(), 0, 1);
  return Math.min(53, Math.max(1, Math.ceil(((fecha - inicio) / 86400000 + 1) / 7)));
}

async function buscarSala(anterior) {
  const hoy = new Date();
  const candidatos = [];
  const anio = hoy.getUTCFullYear(), se = semanaAproximada(hoy);
  for (let s = Math.min(53, se + 1); s >= Math.max(1, se - 14); s--) candidatos.push([anio, s]);
  if (se <= 14) for (let s = 53; s >= 40; s--) candidatos.push([anio - 1, s]);
  for (const [a, s] of candidatos) {
    if (anterior && (a < anterior.anio || (a === anterior.anio && s <= anterior.semana))) break;
    const url = SALA_URL(a, s);
    try {
      const r = await pedir(url, { method: 'HEAD', redirect: 'manual', espera: 20_000 }, 1);
      if (r.status === 200 && /pdf/i.test(r.headers.get('content-type') || '')) {
        log(`Sala situacional encontrada: ${a} SE${s}`);
        return { anio: a, semana: s, url };
      }
    } catch { /* se prueba la siguiente */ }
  }
  return anterior || null;
}

// ---------- 2b. Situación del año en curso, desde el informe semanal del CDC ----------
// El CSV de datos abiertos va atrasado. El informe semanal (PDF) trae una tabla limpia de
// casos por departamento y semana del año en curso. Se extrae con pdftotext (poppler-utils)
// y solo se acepta si todas las sumas cuadran con el total del Perú.
const ACTUAL = path.join(DIR_DATOS, 'actual.json');
const SIN_TILDES = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

function pdfATexto(ruta) {
  return new Promise((ok, mal) => {
    execFile('pdftotext', ['-enc', 'UTF-8', '-raw', ruta, '-'], { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }, (err, salida) => {
      if (err) mal(new Error(`pdftotext no disponible o falló: ${err.message}`)); else ok(salida);
    });
  });
}

export function leerInformeCDC(textoCrudo) {
  // La marca de agua "MINSA" / "CDC" se mezcla en el texto: se quita
  const lineas = textoCrudo.replace(/MINSA|CDC/g, '').split(/\r?\n/).map(l => l.trim().replace(/\s+/g, ' '));
  const plano = lineas.join(' ');
  const iTotal = lineas.findIndex(l => /^TOTAL PER[UÚ] (\d+ ){4,}\d+$/.test(l));
  if (iTotal < 0) throw new Error('No se encontró la tabla de casos por semana y departamento.');
  const numeros = l => l.match(/\d+/g).map(Number);
  const total = numeros(lineas[iTotal]);

  // Filas de departamentos (hacia arriba) hasta la cabecera de semanas
  const filas = [];
  let cab = null;
  for (let i = iTotal - 1; i >= Math.max(0, iTotal - 60); i--) {
    const l = lineas[i];
    const m = l.match(/^([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ .]+?) ((?:\d+ )+\d+)$/);
    if (m && m[2].split(' ').length === total.length) { filas.unshift({ nombre: SIN_TILDES(m[1].trim()), v: numeros(m[2]) }); continue; }
    if (/^(SE )?1 ?- ?\d+( \d+)+$/.test(l) || /^(SE )?(\d+ ){3,}\d+$/.test(l)) { cab = l.replace(/^SE /, ''); break; }
  }
  if (!cab || filas.length < 15) throw new Error('No se reconoció la cabecera o faltan departamentos.');
  const acum = cab.match(/^1 ?- ?(\d+)/);
  let semanas = numeros(acum ? cab.slice(acum[0].length) : cab);
  // A inicios de año la tabla junta el año anterior y el actual: ... 52 53 | 1 2 3 (con un total en medio)
  const reinicio = semanas.findIndex((s, i) => i > 0 && s < semanas[i - 1]);
  const segmentos = reinicio > 0
    ? [{ desde: 0, n: (acum ? 1 : 0) + reinicio }, { desde: (acum ? 1 : 0) + reinicio + 1, n: semanas.length - reinicio }]
    : [{ desde: 0, n: (acum ? 1 : 0) + semanas.length }];
  const nCols = segmentos.reduce((a, s) => a + s.n + 1, 0);
  if (total.length !== nCols) throw new Error(`Columnas inesperadas (${total.length} en vez de ${nCols}).`);

  // Controles: cada tramo de cada fila suma su total, y cada columna suma el total del Perú
  for (const f of filas) for (const s of segmentos) {
    const suma = f.v.slice(s.desde, s.desde + s.n).reduce((a, b) => a + b, 0);
    if (suma !== f.v[s.desde + s.n]) throw new Error(`La fila de ${f.nombre} no cuadra.`);
  }
  for (let c = 0; c < nCols; c++) {
    const suma = filas.reduce((a, f) => a + f.v[c], 0);
    if (suma !== total[c]) throw new Error(`La columna ${c + 1} no cuadra con el total del Perú.`);
  }
  // Solo interesa el año actual (el último tramo)
  const actual = segmentos[segmentos.length - 1];
  const conPrevio = segmentos.length === 1 && !!acum;
  if (reinicio > 0) semanas = semanas.slice(reinicio);
  const previo = conPrevio ? Number(acum[1]) : 0;
  const recortar = v => v.slice(actual.desde, actual.desde + actual.n + 1);
  total.splice(0, total.length, ...recortar(total));
  for (const f of filas) f.v = recortar(f.v);

  const encabezado = plano.match(/Hasta la SE (\d+) del (\d{4}), se han notificado (\d+) casos de dengue en el pa[ií]s, se report[oó] (\d+) defunciones(?: \((\d+) relacionadas a dengue y (\d+) en investigaci[oó]n\))?/);
  const anterior = plano.match(/En el (\d{4}) en la misma semana se ha notificado (\d+) casos/);
  const partir = v => ({ previo: conPrevio ? v[0] : 0, semanas: v.slice(conPrevio ? 1 : 0, -1), total: v[v.length - 1] });
  const res = {
    semanas, previoHasta: previo || null,
    peru: partir(total),
    deps: Object.fromEntries(filas.map(f => [f.nombre, partir(f.v)]))
  };
  if (encabezado) {
    if (Number(encabezado[3]) !== res.peru.total) throw new Error('El total del texto no coincide con el de la tabla.');
    Object.assign(res, { semana: Number(encabezado[1]), anio: Number(encabezado[2]), defunciones: Number(encabezado[4]) });
    if (encabezado[5]) Object.assign(res, { defuncionesConfirmadas: Number(encabezado[5]), defuncionesInvestigacion: Number(encabezado[6]) });
  }
  if (anterior) res.anioAnterior = { anio: Number(anterior[1]), casosMismaSemana: Number(anterior[2]) };
  return res;
}

async function actualizarActual(sala) {
  if (!sala?.url) return false;
  const previo = leerJSON(ACTUAL);
  if (previo && previo.anio === sala.anio && previo.semana >= sala.semana && !FORZAR) {
    log(`Informe del CDC ${sala.anio} SE${sala.semana} ya procesado.`);
    return false;
  }
  log(`Leyendo informe del CDC ${sala.anio} SE${sala.semana}…`);
  const r = await pedir(sala.url, { espera: 5 * 60_000 }, 2);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length > 80 * 1024 * 1024 || bytes.subarray(0, 4).toString() !== '%PDF') throw new Error('El archivo no es un PDF válido.');
  const tmp = path.join(os.tmpdir(), `cdc-dengue-${process.pid}.pdf`);
  fs.writeFileSync(tmp, bytes);
  try {
    const datos = leerInformeCDC(await pdfATexto(tmp));
    if (datos.anio && datos.anio !== sala.anio) throw new Error('El año del informe no coincide.');
    datos.anio = datos.anio || sala.anio;
    datos.semana = datos.semana || sala.semana;
    datos.fuente = sala.url;
    datos.procesado = new Date().toISOString();
    escribirSiCambia(ACTUAL, datos);
    log(`Año en curso: ${datos.peru.total} casos hasta la SE${datos.semana}, ${Object.keys(datos.deps).length} departamentos.`);
    return true;
  } finally { fs.rmSync(tmp, { force: true }); }
}

// ---------- 3. Leer y resumir el CSV ----------
// Lector CSV tolerante: el archivo del MINSA trae algunas comillas mal puestas
// (por ejemplo "PSJE. VICTORIA N"51"). Una comilla solo cierra el campo si la sigue una coma
// o el fin de línea; si no, se toma como parte del texto. Cada fila es una sola línea.
function dividirCSV(linea) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (q) {
      if (ch === '"') {
        const sig = linea[i + 1];
        if (sig === '"') { cur += '"'; i++; }
        else if (sig === ',' || sig === undefined) q = false;
        else cur += ch;
      } else cur += ch;
    } else if (ch === '"' && cur === '') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const limpiar = s => String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

// El MINSA a veces publica en Latin-1 y a veces en UTF-8: se lee byte a byte (latin1)
// y cada línea con caracteres especiales se reinterpreta como UTF-8 si es válida.
const utf8 = new TextDecoder('utf-8', { fatal: true });
function decodificar(linea) {
  if (!/[\x80-\xff]/.test(linea)) return linea;
  const bytes = Buffer.from(linea, 'latin1');
  try { return utf8.decode(bytes); } catch { return linea; }
}

async function resumir(flujo) {
  flujo.setEncoding('latin1');
  const rl = readline.createInterface({ input: flujo, crlfDelay: Infinity });
  let cab = null;
  const idx = {};
  const R = {
    filas: 0, validas: 0, descartadas: 0,
    anios: new Map(),     // anio -> { semanaMax, casos, dist: Map(ubigeo -> Map(clave -> n)), perfil: Map(dep -> arr) }
    nombres: new Map()    // ubigeo -> [dep, prov, dist]
  };
  for await (const cruda of rl) {
    const linea = decodificar(cruda);
    if (!cab) {
      cab = dividirCSV(linea.replace(/^﻿/, '')).map(c => c.trim().toLowerCase());
      for (const c of COLUMNAS) {
        idx[c] = cab.indexOf(c);
        if (idx[c] < 0) throw new Error(`Falta la columna "${c}". Columnas recibidas: ${cab.join(', ')}`);
      }
      continue;
    }
    if (!linea.trim()) continue;
    R.filas++;
    const f = dividirCSV(linea);
    if (f.length !== cab.length) { R.descartadas++; continue; }
    const anio = parseInt(f[idx.ano], 10), sem = parseInt(f[idx.semana], 10);
    const ub = String(f[idx.ubigeo] || '').replace(/\D/g, '').padStart(6, '0');
    const dx = DX.indexOf(limpiar(f[idx.tipo_dx]));
    const enf = limpiar(f[idx.enfermedad]);
    const forma = FORMAS.findIndex(t => enf.includes(t));
    if (!(anio >= 1990 && anio <= 2100) || !(sem >= 1 && sem <= 53) || ub === '000000' || ub.length !== 6 || dx < 0 || forma < 0) {
      R.descartadas++; continue;
    }
    R.validas++;
    const cat = dx * FORMAS.length + forma;
    let A = R.anios.get(anio);
    if (!A) R.anios.set(anio, A = { semanaMax: 0, casos: 0, dist: new Map(), perfil: new Map() });
    A.casos++;
    if (sem > A.semanaMax) A.semanaMax = sem;
    let D = A.dist.get(ub); if (!D) A.dist.set(ub, D = new Map());
    const clave = sem * 10 + cat;
    D.set(clave, (D.get(clave) || 0) + 1);

    // Perfil por departamento y categoría: [mujeres, hombres, edad0..edad4]
    const dep = ub.slice(0, 2);
    let P = A.perfil.get(dep); if (!P) A.perfil.set(dep, P = Array.from({ length: DX.length * FORMAS.length }, () => new Array(2 + EDADES.length).fill(0)));
    const sx = limpiar(f[idx.sexo]);
    if (sx === 'F') P[cat][0]++; else if (sx === 'M') P[cat][1]++;
    const te = limpiar(f[idx.tipo_edad]);
    let edad = parseInt(f[idx.edad], 10);
    if (te === 'M' || te === 'D') edad = 0;
    if (edad >= 0) { const g = EDADES.findIndex(([a, b]) => edad >= a && edad <= b); if (g >= 0) P[cat][2 + g]++; }

    // El archivo del MINSA trae la Ñ dañada (carácter �) en muchas filas: se repara
    if (!R.nombres.has(ub)) R.nombres.set(ub, [f[idx.departamento], f[idx.provincia], f[idx.distrito]].map(x => limpiar(x).replace(/�/g, 'Ñ')));
  }
  if (!cab) throw new Error('El archivo está vacío.');
  return R;
}

// ---------- 4. Escribir los JSON ----------
function escribirSiCambia(ruta, obj) {
  const texto = JSON.stringify(obj);
  if (fs.existsSync(ruta) && fs.readFileSync(ruta, 'utf8') === texto) return false;
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta + '.tmp', texto);
  fs.renameSync(ruta + '.tmp', ruta);
  return true;
}

function ubigeosDelMapa() {
  const g = leerJSON(path.join(DIR_DATOS, 'peru_distrital_simple.geojson'));
  return new Set((g?.features || []).map(f => f.properties.IDDIST));
}

function guardar(R, fuente, sala, metaAnterior) {
  const enMapa = ubigeosDelMapa();
  const anios = [...R.anios.keys()].sort((a, b) => a - b);
  let cambios = 0;
  for (const anio of anios) {
    const A = R.anios.get(anio);
    const d = {};
    for (const ub of [...A.dist.keys()].sort()) {
      // Lista plana: semana, categoría, casos, semana, categoría, casos, ...
      const arr = [];
      for (const [clave, n] of [...A.dist.get(ub)].sort((a, b) => a[0] - b[0])) arr.push(Math.floor(clave / 10), clave % 10, n);
      d[ub] = arr;
    }
    const perfil = Object.fromEntries([...A.perfil].sort());
    if (escribirSiCambia(path.join(DIR_ANIOS, `${anio}.json`), { anio, semanaMax: A.semanaMax, casos: A.casos, d, perfil })) cambios++;
  }
  // Distritos que no están en el mapa (por ejemplo, distritos creados hace poco): se guardan sus nombres
  const fueraMapa = {};
  for (const [ub, nom] of R.nombres) if (!enMapa.has(ub)) fueraMapa[ub] = nom;

  const ultimo = anios[anios.length - 1];
  const meta = {
    version: 1,
    actualizado: (cambios || !metaAnterior) ? new Date().toISOString() : metaAnterior.actualizado,
    fuente,
    sala,
    filas: R.filas, validas: R.validas, descartadas: R.descartadas,
    ultimoAnio: ultimo,
    ultimaSemana: R.anios.get(ultimo).semanaMax,
    anios: anios.map(a => ({ anio: a, casos: R.anios.get(a).casos, semanaMax: R.anios.get(a).semanaMax })),
    categorias: { dx: ['Confirmado', 'Probable'], formas: ['Sin signos de alarma', 'Con signos de alarma', 'Grave'] },
    edades: ['0 a 11 años', '12 a 17 años', '18 a 29 años', '30 a 59 años', '60 años o más'],
    fueraMapa
  };
  // Se borran años que ya no vienen en el archivo
  if (fs.existsSync(DIR_ANIOS)) for (const f of fs.readdirSync(DIR_ANIOS)) {
    const a = parseInt(f, 10);
    if (f.endsWith('.json') && !R.anios.has(a)) { fs.rmSync(path.join(DIR_ANIOS, f)); cambios++; }
  }
  if (escribirSiCambia(META, meta)) cambios++;
  return cambios;
}

// ---------- Programa principal ----------
async function principal() {
  const metaAnterior = leerJSON(META);
  const sala = await buscarSala(metaAnterior?.sala).catch(() => metaAnterior?.sala || null);
  const errores = [];
  // Cada fuente por separado: si una falla, la otra igual se actualiza
  if (!ARCHIVO_LOCAL || FORZAR) {
    try { await actualizarActual(sala); } catch (e) { errores.push(`Informe del CDC: ${e.message}`); }
  }
  try { await actualizarCSV(metaAnterior, sala); } catch (e) { errores.push(`Datos abiertos: ${e.message}`); }
  if (errores.length) throw new Error(errores.join(' | '));
}

async function actualizarCSV(metaAnterior, sala) {
  let flujo, fuente;
  if (ARCHIVO_LOCAL) {
    log('Leyendo archivo local', ARCHIVO_LOCAL);
    const st = fs.statSync(ARCHIVO_LOCAL);
    flujo = fs.createReadStream(ARCHIVO_LOCAL);
    fuente = { ...(metaAnterior?.fuente || {}), url: metaAnterior?.fuente?.url || CSV_RESPALDO, dataset: DATASET_PAGINA, bytes: st.size };
  } else {
    const url = await buscarCSV();
    log('CSV:', url);
    const cab = await pedir(url, { method: 'HEAD' });
    const firma = {
      url, dataset: DATASET_PAGINA,
      modificado: cab.headers.get('last-modified') ? new Date(cab.headers.get('last-modified')).toISOString() : null,
      etag: cab.headers.get('etag'),
      bytes: Number(cab.headers.get('content-length')) || null
    };
    const igual = metaAnterior?.fuente && metaAnterior.fuente.url === firma.url && firma.etag &&
      metaAnterior.fuente.etag === firma.etag && metaAnterior.fuente.bytes === firma.bytes;
    if (igual && !FORZAR) {
      log('El MINSA no ha publicado cambios desde la última revisión.');
      if (JSON.stringify(sala) !== JSON.stringify(metaAnterior.sala)) {
        escribirSiCambia(META, { ...metaAnterior, sala });
        log('Se actualizó solo el enlace a la sala situacional.');
      }
      return;
    }
    if (firma.bytes && firma.bytes > TAMANO_MAXIMO) throw new Error(`Archivo demasiado grande (${firma.bytes} bytes).`);
    log(`Descargando ${firma.bytes ? (firma.bytes / 1e6).toFixed(1) + ' MB' : 'tamaño desconocido'}…`);
    const r = await pedir(url, { espera: 20 * 60_000 }, 2);
    if (!r.ok) throw new Error(`No se pudo descargar el CSV: HTTP ${r.status}`);
    let recibidos = 0;
    const contador = new TransformStream({
      transform(trozo, ctl) {
        recibidos += trozo.byteLength;
        if (recibidos > TAMANO_MAXIMO) ctl.error(new Error('El archivo supera el tamaño máximo.'));
        else ctl.enqueue(trozo);
      }
    });
    flujo = Readable.fromWeb(r.body.pipeThrough(contador));
    fuente = firma;
    fuente._recibidos = () => recibidos;
  }

  const R = await resumir(flujo);
  if (fuente._recibidos) {
    const rec = fuente._recibidos(); delete fuente._recibidos;
    if (fuente.bytes && rec !== fuente.bytes) throw new Error(`Descarga incompleta: ${rec} de ${fuente.bytes} bytes.`);
  }
  log(`${R.filas} filas leídas, ${R.validas} válidas, ${R.descartadas} descartadas.`);

  // Controles de calidad: nunca reemplazar datos buenos con datos rotos
  if (R.validas < R.filas * 0.9) throw new Error('Más del 10 % de filas no se pudieron interpretar. No se actualiza.');
  if (metaAnterior?.validas && R.validas < metaAnterior.validas * 0.7 && !FORZAR) {
    throw new Error(`El archivo nuevo tiene muchos menos casos (${R.validas}) que el anterior (${metaAnterior.validas}). No se actualiza; usa --forzar si es correcto.`);
  }
  const cambios = guardar(R, fuente, sala, metaAnterior);
  log(cambios ? `Listo: ${cambios} archivo(s) actualizados.` : 'Listo: sin cambios en los datos.');
}

// Solo se ejecuta si se llama directamente (así se puede importar leerInformeCDC en pruebas)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch(e => { console.error('[datos] ERROR:', e.message); process.exit(1); });
}
