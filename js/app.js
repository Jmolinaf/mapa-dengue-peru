/* Dengue en el Perú · mapa interactivo
   Lee los resúmenes que genera scripts/actualizar-datos.mjs:
   data/actual.json (año en curso, por departamento), data/meta.json y data/anios/AAAA.json (por distrito).
   Todo corre en el navegador; no hay servidor ni datos personales. */
(() => {
  'use strict';

  // ---------- Configuración ----------
  const COLORES = { verde: '#2e8b57', amarillo: '#e5a50a', rojo: '#d62839', gris: '#d9d2c7' };
  // Intensidad: un solo tono (maíz morado), de claro a oscuro
  const CALOR = ['#f3eaf6', '#e0c9ea', '#c9a3da', '#ac78c4', '#8e4faa', '#6e3390', '#4e1f6b', '#33114a'];
  const SIN_CASOS = '#efe8dd';
  const SERIE = '#6e3390', SERIE_CLARA = '#dcc8e8', REFERENCIA = '#b5791a', TINTA = '#2a1b17';
  const UMBRALES = { distrito: { amarillo: 10, rojo: 100 }, departamento: { amarillo: 500, rojo: 5000 } };
  const ANIOS_COMPARACION = 5;
  const NF = 3; // formas clínicas: sin signos, con signos, grave
  const VISTAS = ['inicio', 'mapa', 'historia', 'aprende', 'datos'];
  const ALIAS_VISTA = { ahora: 'inicio', tablero: 'mapa', quienes: 'historia', acerca: 'datos' };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic'];

  // ---------- Estado ----------
  const E = {
    meta: null, estado: null, actual: null, ahora: null,
    anios: new Map(), distritos: new Map(), deps: new Map(),
    f: { anio: null, desde: 1, hasta: 53, dep: '', dx: new Set([0, 1]), forma: new Set([0, 1, 2]), modo: 'semaforo', nivel: 'distrito', criterio: 'casos' },
    calc: null, max: 0,
    mapa: null, capaDist: null, capaDep: null, mapaAhora: null, capaAhora: null, ajustados: new Set(),
    graf: null, grafAnios: null, grafAhora: null, mini: null, play: null, seleccion: null, vista: null
  };

  // ---------- Utilidades ----------
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const fmt = n => Math.round(Number(n || 0)).toLocaleString('es-PE');
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const titulo = s => String(s ?? '').toLowerCase().replace(/(^|[\s(-])\p{L}/gu, m => m.toUpperCase());
  const nombreDep = id => titulo(E.deps.get(id) || id);
  const enlaceSeguro = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)gob\.pe$/.test(x.hostname) ? x.href : null; } catch { return null; } };
  const fechaLarga = d => `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}${d.getUTCFullYear() !== new Date().getFullYear() ? ` de ${d.getUTCFullYear()}` : ''}`;
  const fecha = iso => { const d = new Date(iso); return isNaN(d) ? null : d.toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' }); };
  const fechaHora = iso => { const d = new Date(iso); return isNaN(d) ? null : d.toLocaleString('es-PE', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }); };
  // Cifras cortas para los ejes: 14 000 -> "14 mil"
  const abreviar = n => n >= 1e6 ? `${(n / 1e6).toLocaleString('es-PE', { maximumFractionDigits: 1 })} M` : n >= 1000 ? `${(n / 1000).toLocaleString('es-PE', { maximumFractionDigits: 1 })} mil` : fmt(n);
  const veces = r => r.toLocaleString('es-PE', { maximumFractionDigits: 1 });

  // Semanas epidemiológicas (domingo a sábado; la semana 1 es la que contiene el 4 de enero)
  function inicioSemana(anio, s) {
    const jan4 = new Date(Date.UTC(anio, 0, 4));
    return new Date(jan4.getTime() - jan4.getUTCDay() * 864e5 + (s - 1) * 7 * 864e5);
  }
  const finSemana = (anio, s) => new Date(inicioSemana(anio, s).getTime() + 6 * 864e5);
  function rangoSemana(anio, s) {
    const a = inicioSemana(anio, s), b = finSemana(anio, s);
    return a.getUTCMonth() === b.getUTCMonth()
      ? `del ${a.getUTCDate()} al ${b.getUTCDate()} de ${MESES[b.getUTCMonth()]}`
      : `del ${a.getUTCDate()} de ${MESES[a.getUTCMonth()]} al ${b.getUTCDate()} de ${MESES[b.getUTCMonth()]}`;
  }
  const mesDeSemana = (anio, s) => MESES[new Date(inicioSemana(anio, s).getTime() + 3 * 864e5).getUTCMonth()];
  // Etiqueta del eje X: el nombre del mes solo en la primera semana de cada mes
  const tickMes = (anio, semanas) => (_, i) => {
    const m = new Date(inicioSemana(anio, semanas[i]).getTime() + 3 * 864e5).getUTCMonth();
    const mPrev = i > 0 ? new Date(inicioSemana(anio, semanas[i - 1]).getTime() + 3 * 864e5).getUTCMonth() : -1;
    return m !== mPrev ? MESES_CORTOS[m] : '';
  };

  async function leerJSON(url, opcional = false) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) { if (opcional) return null; throw new Error(`No se pudo leer ${url} (${r.status})`); }
    return r.json();
  }

  // ---------- Gráficos: estilo general y notas escritas sobre las barras ----------
  Chart.defaults.font.family = '"Plus Jakarta Sans", system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = '#6b5a52';
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: TINTA, padding: 12, cornerRadius: 10, displayColors: false,
    titleFont: { weight: '700', size: 13 }, bodyFont: { size: 13 }, caretSize: 6
  });
  // Plugin propio: escribe una nota corta encima de una barra o punto (ej. "Semana más alta")
  Chart.register({
    id: 'notas',
    afterDatasetsDraw(chart, _args, opts) {
      const items = opts?.items || [];
      const { ctx, chartArea } = chart;
      for (const n of items) {
        if (n.opcional && chart.width < 560) continue;
        const el = chart.getDatasetMeta(n.ds || 0).data[n.i];
        if (!el || !isFinite(el.y) || chart.getDatasetMeta(n.ds || 0).hidden) continue;
        ctx.save();
        ctx.font = '700 12px "Plus Jakarta Sans", system-ui, sans-serif';
        const w = ctx.measureText(n.texto).width + 14, h = 22;
        let x = Math.min(Math.max(el.x, chartArea.left + w / 2), chartArea.right - w / 2);
        const yBase = n.valor != null ? chart.scales.y.getPixelForValue(n.valor) : el.y;
        let y = Math.max(yBase - (n.valor != null ? 20 : 12) - h, chartArea.top - 4);
        ctx.fillStyle = n.fondo || TINTA;
        ctx.beginPath(); ctx.roundRect(x - w / 2, y, w, h, 7); ctx.fill();
        ctx.fillStyle = n.color || '#fff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(n.texto, x, y + h / 2 + .5);
        ctx.restore();
      }
    }
  });
  // Plugin propio: flecha de tendencia sobre las barras (ej. «▲ +121 % en el último mes»)
  Chart.register({
    id: 'tendencia',
    afterDatasetsDraw(chart, _args, o) {
      if (!o || o.i0 == null) return;
      const meta = chart.getDatasetMeta(0), a = meta.data[o.i0], b = meta.data[o.i1];
      if (!a || !b) return;
      const { ctx, chartArea } = chart;
      const x0 = a.x, y0 = Math.max(chartArea.top + 30, a.y - 16);
      const x1 = b.x - 6, y1 = Math.max(chartArea.top + 4, b.y - (chart.width < 560 ? 18 : 60));
      ctx.save();
      ctx.strokeStyle = o.color; ctx.fillStyle = o.color; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      const ang = Math.atan2(y1 - y0, x1 - x0), L = 12;
      ctx.beginPath();
      ctx.moveTo(x1 + 2 * Math.cos(ang), y1 + 2 * Math.sin(ang));
      ctx.lineTo(x1 - L * Math.cos(ang - .45), y1 - L * Math.sin(ang - .45));
      ctx.lineTo(x1 - L * Math.cos(ang + .45), y1 - L * Math.sin(ang + .45));
      ctx.closePath(); ctx.fill();
      // Etiqueta junto al inicio de la flecha
      ctx.font = '800 13px "Plus Jakarta Sans", system-ui, sans-serif';
      const w = ctx.measureText(o.texto).width + 16, h = 24;
      let lx = Math.max(chartArea.left, Math.min((x0 + x1) / 2 - w - 6, chartArea.right - w));
      let ly = Math.max(chartArea.top, (y0 + y1) / 2 - h - 4);
      ctx.beginPath(); ctx.roundRect(lx, ly, w, h, 8); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(o.texto, lx + 8, ly + h / 2 + .5);
      ctx.restore();
    }
  });
  const ejeY = () => ({ beginAtZero: true, grace: '12%', ticks: { callback: v => abreviar(v), maxTicksLimit: 6 }, grid: { color: '#f1e9de' }, border: { display: false } });

  // ---------- Inicio ----------
  async function iniciar() {
    const [meta, estado, actual, gDist, gDep] = await Promise.all([
      leerJSON('data/meta.json'),
      leerJSON('data/estado.json', true).catch(() => null),
      leerJSON('data/actual.json', true).catch(() => null),
      leerJSON('data/peru_distrital_simple.geojson'),
      leerJSON('data/peru_departamental_simple.geojson')
    ]);
    E.meta = meta; E.estado = estado; E.actual = actual && actual.peru ? actual : null;
    indexarGeo(gDist, gDep);
    mostrarEstado();
    try { if (E.actual) pintarAhora(gDep); else sinAhora(); } catch (e) { console.error('Vista Hoy:', e); sinAhora(); }

    crearMapa();
    E.capaDist = L.geoJSON(gDist, { style: estilo('distrito'), onEachFeature: eventos('distrito') });
    E.capaDep = L.geoJSON(gDep, { style: estilo('departamento'), onEachFeature: eventos('departamento') });
    E.capaDist.addTo(E.mapa);
    llenarSelectores();
    conectarControles();
    await elegirAnio(anioEnCurso() || meta.ultimoAnio);
    $('#cargando').hidden = true;
    pintarHistoria();
    irA('inicio', false);
    precargarComparacion(meta.ultimoAnio).then(() => { pintarCurva(); pintarResumen(); });
    // Cuando cargan las fuentes de Google, se redibujan los gráficos con la tipografía correcta
    document.fonts?.ready.then(() => Object.values(Chart.instances).forEach(c => c.update('none')));
  }

  function capaBase(mapa) {
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      maxZoom: 14, className: 'mapa-base'
    }).addTo(mapa);
    // La rueda del mouse solo hace zoom después de tocar el mapa (así no atrapa el desplazamiento de la página)
    mapa.on('click', () => mapa.scrollWheelZoom.enable());
    mapa.on('mouseout', () => mapa.scrollWheelZoom.disable());
  }

  function crearMapa() {
    E.mapa = L.map('mapa-distritos', { zoomSnap: 0.25, preferCanvas: true, scrollWheelZoom: false }).setView([-9.2, -75], 5);
    capaBase(E.mapa);
  }

  function indexarGeo(gDist, gDep) {
    for (const f of gDep.features) E.deps.set(f.properties.FIRST_IDDP, f.properties.NOMBDEP);
    for (const f of gDist.features) {
      const p = f.properties;
      E.distritos.set(p.IDDIST, { ubigeo: p.IDDIST, dist: p.NOMBDIST, prov: p.NOMBPROV, dep: p.NOMBDEP, depId: p.IDDPTO, enMapa: true });
    }
    for (const [ub, [dep, prov, dist]] of Object.entries(E.meta.fueraMapa || {})) {
      if (!E.distritos.has(ub)) E.distritos.set(ub, { ubigeo: ub, dist, prov, dep, depId: ub.slice(0, 2), enMapa: false });
    }
  }

  // ---------- Navegación por vistas (barra inferior) ----------
  function vistaDeHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    return VISTAS.includes(h) ? h : ALIAS_VISTA[h] || 'inicio';
  }

  function irA(v, subir = true) {
    if (!VISTAS.includes(v)) v = 'inicio';
    E.vista = v;
    for (const s of $$('.vista')) s.hidden = s.dataset.vista !== v;
    for (const a of $$('.barra-inferior a')) {
      if (a.dataset.ir === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    if (subir) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    cerrarFiltros();
    // Los mapas creados mientras su vista estaba oculta necesitan recalcular su tamaño
    requestAnimationFrame(() => {
      if (v === 'mapa' && E.mapa) {
        E.mapa.invalidateSize();
        if (!E.ajustados.has('mapa') && E.capaDep) { ajustarPeru(E.mapa, E.capaDep); E.ajustados.add('mapa'); }
      }
      if (v === 'inicio' && E.mapaAhora) {
        E.mapaAhora.invalidateSize();
        if (!E.ajustados.has('ahora')) { ajustarPeru(E.mapaAhora, E.capaAhora); E.ajustados.add('ahora'); }
      }
      Object.values(Chart.instances).forEach(c => c.resize());
    });
    const titulos = { inicio: 'Hoy', mapa: 'Mapa por distrito', historia: 'Historia', aprende: 'Aprende', datos: 'Datos' };
    document.title = `${titulos[v]} · Dengue en el Perú`;
  }

  // ---------- Estado de los datos ----------
  function mostrarEstado() {
    const m = E.meta, A = E.actual;
    // La cabecera muestra si los casos suben o bajan (lo completa pintarAhora); sin datos del año, la fecha
    $('#estado-corto').textContent = A ? `Semana ${A.semana} de ${A.anio}` : `Datos hasta ${m.ultimoAnio}`;
    if (E.estado?.resultado === 'failure') $('#estado-pill').classList.add('error');

    const partes = [];
    if (A) partes.push(`Los datos de <b>${A.anio}</b> llegan hasta la <b>semana ${A.semana}</b> (${esc(rangoSemana(A.anio, A.semana))}).`);
    partes.push(`El detalle por distrito llega hasta <b>${m.ultimoAnio}</b>${m.fuente?.modificado ? `; el MINSA actualizó ese archivo el ${esc(fecha(m.fuente.modificado))}` : ''}.`);
    if (E.estado?.revisado) partes.push(`Última revisión automática: ${esc(fechaHora(E.estado.revisado))}.`);
    $('#estado-texto').innerHTML = partes.join(' ');
    $('#pie-actualizacion').textContent = `En total se procesaron ${fmt(m.validas)} casos notificados entre ${m.anios[0].anio} y ${m.ultimoAnio}.`;

    const hoy = new Date().getFullYear();
    if (m.ultimoAnio < hoy) {
      const aviso = $('#aviso-desfase');
      if (A && A.anio > m.ultimoAnio) {
        aviso.innerHTML = `<b>¿Y por distrito?</b> Para ${A.anio} el MINSA solo publica datos por departamento. El mapa por distrito llega hasta ${m.ultimoAnio} y se pondrá al día solo cuando el MINSA publique ${A.anio}. <a href="#mapa">Ver el mapa por distrito →</a>`;
      } else {
        const sala = m.sala && enlaceSeguro(m.sala.url);
        aviso.innerHTML = `<b>Importante:</b> el MINSA aún no publica los casos de ${hoy}.` +
          (sala ? ` Mira el <a href="${esc(sala)}" target="_blank" rel="noopener noreferrer">informe oficial de la semana ${esc(m.sala.semana)} (PDF)</a>.` : '');
      }
      aviso.hidden = false;
    }
  }

  // ======================================================================
  //  VISTA HOY: año en curso por departamento (informe semanal del CDC)
  // ======================================================================
  const suma = (arr, desde, hasta) => arr.slice(Math.max(0, desde), Math.max(0, hasta)).reduce((a, b) => a + b, 0);

  function sinAhora() {
    $('#ahora-titular').textContent = 'Dengue en el Perú';
    $('#ahora-resumen').textContent = 'Todavía no hay un informe del año en curso. Mira el mapa por distrito con los últimos datos disponibles.';
    $('#cifras-ahora').hidden = true;
    $$('#v-inicio .tarjeta-grafico').forEach(x => { x.hidden = true; });
  }

  function pintarAhora(gDep) {
    const A = E.actual;
    const n = A.semanas.length;
    // La última semana siempre está incompleta (llegan reportes atrasados): no se usa para la tendencia
    const fin = n - 1;
    const hayTend = fin >= 8;
    const tendDe = s => {
      if (!hayTend) return { rec: suma(s, 0, fin), prev: 0, v: null };
      const rec = suma(s, fin - 4, fin), prev = suma(s, fin - 8, fin - 4);
      return { rec, prev, v: variacion({ rec, prev }) };
    };
    const idPorNombre = new Map([...E.deps].map(([id, nom]) => [norm(nom), id]));
    const deps = new Map();
    for (const [nom, d] of Object.entries(A.deps)) {
      const id = idPorNombre.get(norm(nom));
      if (id) deps.set(id, { ...d, id, nombre: titulo(nom), t: tendDe(d.semanas) });
    }
    const peru = { ...A.peru, t: tendDe(A.peru.semanas) };
    const sIni = hayTend ? A.semanas[fin - 4] : A.semanas[0], sFin = A.semanas[Math.max(0, fin - 1)];
    const mesTxt = `${inicioSemana(A.anio, sIni).getUTCDate()} de ${MESES[inicioSemana(A.anio, sIni).getUTCMonth()]} al ${fechaLarga(finSemana(A.anio, sFin))}`;
    E.ahora = { deps, peru, fin, sIni, sFin, mesTxt, sel: null, todos: false };

    // Titular y resumen en palabras
    const v = peru.t.v;
    $('#ahora-etiqueta').textContent = `Perú · ${A.anio} · datos hasta el ${fechaLarga(finSemana(A.anio, A.semana))}`;
    $('#ahora-titular').textContent = v === null ? `Así va el dengue en ${A.anio}` :
      v > 10 ? 'El dengue sigue subiendo en el Perú' : v < -10 ? 'El dengue empieza a bajar en el Perú' : 'El dengue se mantiene alto en el Perú';
    const ant = A.anioAnterior;
    const orden = [...deps.values()].sort((a, b) => b.total - a.total);
    let txt = `En lo que va de ${A.anio} se reportaron <b>${fmt(peru.total)} casos</b>`;
    if (ant?.casosMismaSemana) {
      const r = peru.total / ant.casosMismaSemana;
      txt += r >= 1.5 ? `: <b>${veces(r)} veces más</b> que el año pasado a estas alturas` : `, frente a ${fmt(ant.casosMismaSemana)} el año pasado a estas alturas`;
    }
    txt += '.';
    if (hayTend && v !== null && isFinite(v)) {
      const cambio = v >= 100 ? '<b>más del doble</b> que' : v >= 0 ? `<b>${Math.round(v)} % más</b> que` : `<b>${Math.abs(Math.round(v))} % menos</b> que`;
      txt += ` Solo en el último mes (${esc(mesTxt)}) hubo <b>${fmt(peru.t.rec)}</b>, ${cambio} el mes anterior.`;
    }
    if (orden.length >= 3) txt += ` Los departamentos más afectados son <b>${esc(orden[0].nombre)}</b>, <b>${esc(orden[1].nombre)}</b> y <b>${esc(orden[2].nombre)}</b>.`;
    $('#ahora-resumen').innerHTML = txt;

    // Cifras grandes
    $('#a-casos').textContent = fmt(peru.total);
    $('#a-casos-l').textContent = `casos en ${A.anio}`;
    $('#a-casos-s').textContent = `hasta el ${fechaLarga(finSemana(A.anio, A.semana))}`;
    if (ant?.casosMismaSemana) {
      const r = peru.total / ant.casosMismaSemana;
      $('#a-veces').textContent = r >= 1.5 ? `${veces(r)} veces` : `${r >= 1 ? '+' : ''}${Math.round((r - 1) * 100)} %`;
      $('#a-veces-l').textContent = r >= 1 ? 'más que el año pasado' : 'frente al año pasado';
      $('#a-veces-s').textContent = `${ant.anio} a la misma fecha: ${fmt(ant.casosMismaSemana)}`;
    }
    // Casos por día: los de la última semana completa. Si siguen subiendo, la tarjeta se pone roja y parpadea
    const iSem = Math.max(0, fin - 1);
    $('#a-dia').textContent = fmt(peru.semanas[iSem] / 7);
    const subiendo = v !== null && v > 0;
    $('#cifra-dia').classList.toggle('alerta-viva', subiendo);
    $('#a-dia-l').innerHTML = `casos nuevos por día` + (v !== null ? `<br><span class="marca-tend">${subiendo ? '▲ siguen subiendo' : '▼ están bajando'}</span>` : '');
    const diasAnio = Math.round((finSemana(A.anio, A.semana) - inicioSemana(A.anio, 1)) / 864e5) + 1;
    $('#a-dia-s').textContent = `En todo ${A.anio}, el promedio es de ${fmt(peru.total / diasAnio)} por día`;
    pintarCabecera(v, A);
    if (A.defunciones != null) {
      $('#a-def').textContent = fmt(A.defunciones);
      $('#a-def-s').textContent = A.defuncionesConfirmadas != null
        ? `${fmt(A.defuncionesConfirmadas)} confirmadas por dengue y ${fmt(A.defuncionesInvestigacion)} en estudio` : 'por dengue en lo que va del año';
    }

    // Mapa por departamento: color según los casos del último mes
    const maxRec = Math.max(1, ...[...deps.values()].map(d => d.t.rec));
    // Solo el Perú: sin el mapa mundial de fondo y sin poder alejarse hacia otros países
    E.mapaAhora = L.map('mapa-ahora', { zoomSnap: 0.1, preferCanvas: true, scrollWheelZoom: false, attributionControl: false, maxBoundsViscosity: 1 });
    $('#mapa-ahora').classList.add('mapa-solo');
    E.mapaAhora.on('click', () => E.mapaAhora.scrollWheelZoom.enable());
    E.mapaAhora.on('mouseout', () => E.mapaAhora.scrollWheelZoom.disable());
    E.capaAhora = L.geoJSON(gDep, {
      style: f => {
        const d = deps.get(f.properties.FIRST_IDDP);
        const sel = E.ahora.sel === f.properties.FIRST_IDDP;
        const crece = d && d.t.v !== null && d.t.v > 10;
        return {
          fillColor: colorCalor(d && d.t.rec, maxRec) || SIN_CASOS, fillOpacity: .92,
          color: sel ? TINTA : crece ? COLORES.rojo : '#ffffff', weight: sel ? 3.5 : crece ? 2 : 1.2
        };
      },
      onEachFeature: (f, l) => {
        l.bindTooltip(() => {
          const d = deps.get(f.properties.FIRST_IDDP);
          if (!d) return `<b>${esc(titulo(f.properties.NOMBDEP))}</b><br>Sin casos reportados en ${A.anio}`;
          return `<b>${esc(d.nombre)}</b><br>${fmt(d.t.rec)} casos en el último mes<br>${fmt(d.total)} en todo ${A.anio}` +
            (d.t.v !== null ? `<br>${d.t.v > 0 ? '<span class="sube">▲ Subiendo</span>' : '<span class="baja">▼ Bajando</span>'} ${textoVariacion(d.t.v).replace(/^[▲▼=] /, '')}` : '');
        }, { sticky: true, className: 'tip' });
        l.on({
          mouseover: e => { e.target.setStyle({ weight: 3, color: TINTA }); e.target.bringToFront(); },
          mouseout: e => E.capaAhora.resetStyle(e.target),
          click: () => seleccionarAhora(f.properties.FIRST_IDDP, true)
        });
      }
    }).addTo(E.mapaAhora);
    E.mapaAhora.setView([-9.2, -75], 5);
    if (!$('#v-inicio').hidden) { ajustarPeru(E.mapaAhora, E.capaAhora); E.ajustados.add('ahora'); }
    $('#leyenda-ahora').innerHTML = `<b>Casos en el último mes</b>
      <div class="barra-calor" style="background:linear-gradient(90deg,${CALOR.join(',')})"></div>
      <div class="extremos"><span>Menos</span><span>Más (${fmt(maxRec)})</span></div>
      <div class="it"><i style="background:#fff;border:2px solid ${COLORES.rojo}"></i>Borde rojo: los casos suben</div>`;
    $('#ahora-mapa-explica').innerHTML = `cuanto <b>más oscuro</b> el departamento, más casos tuvo en el último mes (${esc(mesTxt)}). Tócalo para ver su curva arriba.`;

    pintarRankingAhora();
    $('#ahora-ver-todos').addEventListener('click', () => { E.ahora.todos = !E.ahora.todos; pintarRankingAhora(); });
    $('#ahora-todo').addEventListener('click', () => seleccionarAhora(null));

    const fuente = enlaceSeguro(A.fuente);
    $('#ahora-fuente').innerHTML = `Fuente: informe semanal de dengue del CDC‑MINSA, semana ${A.semana} de ${A.anio}` +
      (fuente ? ` · <a href="${esc(fuente)}" target="_blank" rel="noopener noreferrer">ver el informe oficial (PDF)</a>` : '') +
      `. Esta página lo lee sola cada semana y solo lo publica si los totales cuadran.`;
    pintarAlerta();
    $('#aviso-incompleta').innerHTML = avisoIncompleta();
    $('#aviso-incompleta').hidden = false;
    seleccionarAhora(null);
    // «Lo normal»: promedio de los 5 años anteriores en las mismas semanas (se carga en segundo plano)
    const previos = E.meta.anios.map(a => a.anio).filter(a => a < A.anio).slice(-ANIOS_COMPARACION);
    Promise.all(previos.map(a => cargarAnio(a).catch(() => null))).then(() => {
      E.ahora.previos = previos.filter(a => E.anios.has(a));
      seleccionarAhora(E.ahora.sel);
      pintarAlerta();
    });
  }

  // Aviso: la última semana del informe todavía está incompleta y el MINSA la irá completando
  function avisoIncompleta() {
    const A = E.actual;
    if (!A) return '';
    return `<b>⏳ Semana incompleta:</b> los casos de la semana ${esc(rangoSemana(A.anio, A.semana))} todavía están llegando. ` +
      `El MINSA la irá completando en sus próximos informes, así que esa cifra va a subir. ` +
      `Por eso las tendencias de esta página se calculan solo con <b>semanas completas</b>.`;
  }

  // Ajusta un mapa para que el Perú llene el recuadro y no se pueda salir de él
  function ajustarPeru(mapa, capa) {
    const b = capa.getBounds();
    mapa.invalidateSize();
    mapa.setMinZoom(0);
    mapa.fitBounds(b, { padding: [6, 6] });
    mapa.setMaxBounds(b.pad(0.25));
    mapa.setMinZoom(Math.max(0, mapa.getZoom() - 0.4));
  }

  // Indicador de la cabecera: ¿suben o bajan los casos? (se ve en todas las pestañas)
  function pintarCabecera(v, A) {
    const p = $('#estado-pill');
    p.classList.remove('sube', 'baja');
    if (v === null) return;
    const hasta = fechaLarga(finSemana(A.anio, A.semana));
    if (v > 5) { p.classList.add('sube'); $('#estado-corto').innerHTML = '▲ <span class="largo">Casos </span>en aumento'; }
    else if (v < -5) { p.classList.add('baja'); $('#estado-corto').innerHTML = '▼ <span class="largo">Casos </span>en descenso'; }
    else $('#estado-corto').textContent = '= Casos estables';
    p.title = `${textoVariacion(v)} en el último mes frente al anterior (datos hasta el ${hasta})`;
    p.setAttribute('aria-label', `Tendencia: ${p.title}`);
  }

  // Semanas de un año pasado, sumando todas las categorías (para el Perú o un departamento)
  function semanasDe(anio, depId) {
    E.semCache ||= new Map();
    let c = E.semCache.get(anio);
    if (!c) {
      const datos = E.anios.get(anio);
      if (!datos) return null;
      c = { peru: new Array(54).fill(0), deps: new Map() };
      for (const [ub, arr] of Object.entries(datos.d)) {
        const dep = ub.slice(0, 2);
        let a = c.deps.get(dep); if (!a) c.deps.set(dep, a = new Array(54).fill(0));
        for (let i = 0; i < arr.length; i += 3) { c.peru[arr[i]] += arr[i + 2]; a[arr[i]] += arr[i + 2]; }
      }
      E.semCache.set(anio, c);
    }
    return depId ? (c.deps.get(depId) || new Array(54).fill(0)) : c.peru;
  }

  function normalAhora(depId) {
    const prev = E.ahora?.previos;
    if (!prev?.length) return null;
    const A = E.actual;
    const valores = A.semanas.map(w => prev.reduce((acc, a) => acc + (semanasDe(a, depId)?.[w] || 0), 0) / prev.length);
    return { valores, desde: prev[0], hasta: prev[prev.length - 1] };
  }

  // Alerta visual: cómo cerró la última semana completa y qué está pasando esta semana
  function pintarAlerta() {
    const A = E.actual, Z = E.ahora, s = Z.peru.semanas, n = s.length, fin = Z.fin;
    if (fin < 2) return;
    const iU = fin - 1, iA = fin - 2, iHoy = n - 1;
    let iMax = 0; for (let i = 0; i < fin; i++) if (s[i] > s[iMax]) iMax = i;
    const sube = s[iU] > s[iA];
    const caja = $('#alerta-ahora');
    caja.classList.toggle('baja', !sube);
    const sem = i => rangoSemana(A.anio, A.semanas[i]);
    let titulo, cuerpo;
    if (iMax === iU) {
      titulo = `⚠ La semana ${sem(iU)} cerró con la cifra más alta del año: ${fmt(s[iU])} casos`;
    } else if (sube) {
      titulo = `⚠ Los casos volvieron a subir: la semana ${sem(iU)} cerró con ${fmt(s[iU])} casos`;
    } else {
      titulo = `Buena señal: la semana ${sem(iU)} cerró con menos casos (${fmt(s[iU])})`;
    }
    cuerpo = `La semana anterior había tenido ${fmt(s[iA])}${sube ? ` (subió ${Math.round((s[iU] - s[iA]) / s[iA] * 100)} %)` : ` (bajó ${Math.round((s[iA] - s[iU]) / s[iA] * 100)} %)`}.`;
    const normal = normalAhora(null);
    if (normal && normal.valores[iU] > 0) {
      const r = s[iU] / normal.valores[iU];
      if (r >= 1.5) cuerpo += ` Es <b>${veces(r)} veces</b> lo normal para esta época del año.`;
    }
    cuerpo += ` La semana siguiente (${sem(iHoy)}) <b>todavía está por cerrar</b> y ya suma ${fmt(s[iHoy])} casos. `;
    cuerpo += sube || iMax === iU
      ? '<b>Tomemos precauciones para que la cifra baje:</b>'
      : '<b>No bajemos la guardia, sigamos con las precauciones:</b>';
    $('#alerta-titulo').textContent = titulo;
    $('#alerta-cuerpo').innerHTML = cuerpo;
    caja.hidden = false;
  }

  // Mini curva (SVG) con las semanas completas de un departamento
  function miniCurva(sem, fin, sube) {
    const pts = sem.slice(0, fin);
    const max = Math.max(...pts, 1);
    const coords = pts.map((v, i) => `${(i / Math.max(1, pts.length - 1) * 60 + 2).toFixed(1)},${(22 - v / max * 20).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 64 24" aria-hidden="true"><polyline class="${sube ? 'sube' : 'baja'}" points="${coords}"/></svg>`;
  }

  function pintarRankingAhora() {
    const Z = E.ahora;
    const orden = [...Z.deps.values()].sort((a, b) => b.total - a.total);
    const max = orden[0]?.total || 1;
    const visibles = Z.todos ? orden : orden.slice(0, 8);
    const cont = $('#ahora-ranking');
    cont.innerHTML = visibles.map(d => {
      const cls = d.t.v > 0 ? 'sube' : d.t.v < 0 ? 'baja' : '';
      return `<button type="button" class="fila-barra${Z.sel === d.id ? ' activa' : ''}" data-id="${esc(d.id)}" aria-label="${esc(d.nombre)}: ${fmt(d.total)} casos, ${esc(textoVariacion(d.t.v))} en el último mes">
        <span class="nombre">${esc(d.nombre)}</span>
        <span class="pista"><span style="width:${(d.total / max * 100).toFixed(1)}%"></span></span>
        <span class="num">${fmt(d.total)}</span>
        ${miniCurva(d.semanas, Z.fin, d.t.v > 0)}
        <span class="tend ${cls}">${textoVariacion(d.t.v)}</span></button>`;
    }).join('');
    cont.querySelectorAll('.fila-barra').forEach(b => b.addEventListener('click', () => seleccionarAhora(b.dataset.id, true)));
    const btn = $('#ahora-ver-todos');
    btn.hidden = orden.length <= 8;
    btn.textContent = Z.todos ? 'Ver solo los 8 primeros' : `Ver los ${orden.length} departamentos`;
  }

  function seleccionarAhora(id, subirAlGrafico = false) {
    const A = E.actual, Z = E.ahora;
    const d = id ? Z.deps.get(id) : null;
    if (id && !d) return;
    Z.sel = id;
    E.capaAhora?.setStyle(E.capaAhora.options.style);
    $$('#ahora-ranking .fila-barra').forEach(b => b.classList.toggle('activa', b.dataset.id === id));
    const serie = d || Z.peru;
    const lugar = d ? d.nombre : 'todo el Perú';
    $('#ahora-curva-lugar').textContent = d ? d.nombre : 'Todo el Perú';
    $('#ahora-todo').hidden = !d;

    const n = A.semanas.length, fin = Z.fin, s = serie.semanas;
    let iPico = 0; for (let i = 0; i < fin; i++) if (s[i] > s[iPico]) iPico = i;
    // Título que dice la conclusión
    const r = s[0] ? s[Math.max(0, fin - 1)] / s[0] : null;
    let t;
    if (r && r >= 2) t = `Los casos por semana se multiplicaron por ${r < Math.round(r) ? 'casi ' : ''}${Math.round(r)} desde ${mesDeSemana(A.anio, A.semanas[0])}`;
    else if (serie.t.v > 10) t = 'Los casos siguen subiendo';
    else if (serie.t.v < -10) t = 'Los casos están bajando';
    else t = 'Los casos se mantienen';
    $('#ahora-curva-titulo').textContent = d ? `${d.nombre}: ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t;

    const normal = normalAhora(d ? d.id : null);
    const nomNormal = normal ? `Lo normal (promedio ${normal.desde}–${normal.hasta})` : '';
    $('#ahora-leyenda').innerHTML = `<span><i style="background:${SERIE}"></i>Casos de cada semana</span>` +
      `<span><i style="background:${SERIE_CLARA}"></i>Semana que aún no cierra</span>` +
      (normal ? `<span><i class="linea"></i>${esc(nomNormal)}</span>` : '') +
      (serie.t.v !== null ? `<span><i style="background:${serie.t.v > 0 ? COLORES.rojo : COLORES.verde};height:4px"></i>Tendencia del último mes</span>` : '');
    let exp = `cada barra es <b>una semana</b>; cuanto más alta, más personas con dengue. ` +
      `La semana más alta fue ${esc(rangoSemana(A.anio, A.semanas[iPico]))}, con <b>${fmt(s[iPico])} casos</b>. ` +
      `La <b>flecha</b> muestra hacia dónde van los casos en el último mes. ` +
      `La última barra (más clara) es la semana que <b>aún no cierra</b>: todavía llegan reportes, por eso se ve más baja.`;
    if (normal) {
      const rN = normal.valores[fin - 1] ? s[fin - 1] / normal.valores[fin - 1] : null;
      exp += ` La <b>línea punteada</b> es lo que sería normal en estas semanas (promedio de ${normal.desde} a ${normal.hasta})` +
        (rN && rN >= 1.5 ? `: hoy estamos <b>${veces(rN)} veces por encima</b>.` : '.');
    }
    if (serie.previo) exp += ` Antes de ${mesDeSemana(A.anio, A.semanas[0])} ya se habían reportado ${fmt(serie.previo)} casos en ${esc(lugar)}.`;
    $('#ahora-curva-explica').innerHTML = exp;

    const colores = A.semanas.map((_, i) => i === n - 1 ? SERIE_CLARA : SERIE);
    const notas = [{ i: iPico, texto: 'Semana más alta', opcional: iPico === fin - 1 }];
    if (n - 1 !== iPico) notas.push({ i: n - 1, texto: 'Aún no cierra', fondo: '#efe3f5', color: SERIE });
    const tend = serie.t.v !== null && fin >= 5 && isFinite(serie.t.v)
      ? { i0: fin - 4, i1: fin - 1, texto: `${serie.t.v > 0 ? '▲ +' : '▼ '}${Math.round(serie.t.v)} % en el último mes`, color: serie.t.v > 0 ? COLORES.rojo : COLORES.verde }
      : null;
    const sets = [
      { type: 'bar', label: 'Casos', data: s, backgroundColor: colores, borderRadius: 5, borderSkipped: 'start', maxBarThickness: 46, order: 2 },
      { type: 'line', label: nomNormal, data: normal ? normal.valores.map(x => Math.round(x)) : [], borderColor: REFERENCIA, borderWidth: 2.5, borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 4, tension: .35, order: 1, hidden: !normal }
    ];
    if (!E.grafAhora) {
      E.grafAhora = new Chart($('#g-ahora'), {
        data: { labels: A.semanas, datasets: sets },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 350 },
          interaction: { mode: 'index', intersect: false },
          layout: { padding: { top: 8 } },
          plugins: {
            legend: { display: false }, notas: { items: notas }, tendencia: tend,
            tooltip: { callbacks: {
              title: i => `Semana ${rangoSemana(A.anio, +i[0].label)}`,
              label: i => i.datasetIndex === 0
                ? `${fmt(i.raw)} casos${i.dataIndex === n - 1 ? ' (aún llegan reportes)' : ''}`
                : `Lo normal: ${fmt(i.raw)}`
            } }
          },
          scales: {
            x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: tickMes(A.anio, A.semanas), font: { weight: '600' } }, border: { color: '#e8dccb' } },
            y: { ...ejeY(), grace: '38%' }
          }
        }
      });
    } else {
      E.grafAhora.data.datasets[0].data = s;
      Object.assign(E.grafAhora.data.datasets[1], { data: sets[1].data, label: nomNormal, hidden: !normal });
      E.grafAhora.options.plugins.notas.items = notas;
      E.grafAhora.options.plugins.tendencia = tend;
      E.grafAhora.update();
    }
    if (subirAlGrafico) $('#g-ahora').closest('.tarjeta-grafico').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ======================================================================
  //  VISTA MAPA: detalle por distrito (datos abiertos)
  // ======================================================================
  function llenarSelectores() {
    const selA = $('#f-anio');
    if (anioEnCurso()) selA.add(new Option(`${E.actual.anio} (en curso)`, E.actual.anio));
    [...E.meta.anios].reverse().forEach(a => selA.add(new Option(a.anio, a.anio)));
    const selDep = $('#f-dep');
    [...E.deps.entries()].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, nom]) => selDep.add(new Option(titulo(nom), id)));
    const ops = [...E.distritos.values()].map(d => `${titulo(d.dist)} (${titulo(d.prov)}, ${titulo(d.dep)})`).sort();
    $('#lista-distritos').replaceChildren(...ops.map(v => { const o = document.createElement('option'); o.value = v; return o; }));

    const casillas = (contenedor, nombres, clave) => {
      nombres.forEach((nom, i) => {
        const lab = document.createElement('label');
        const inp = document.createElement('input');
        inp.type = 'checkbox'; inp.value = i; inp.checked = true;
        inp.addEventListener('change', () => {
          const marcados = [...contenedor.querySelectorAll('input:checked')].map(x => +x.value);
          if (!marcados.length) { inp.checked = true; return; }
          E.f[clave] = new Set(marcados);
          actualizar();
        });
        lab.append(inp, ' ' + nom);
        contenedor.append(lab);
      });
    };
    casillas($('#f-dx'), E.meta.categorias.dx, 'dx');
    casillas($('#f-forma'), E.meta.categorias.formas, 'forma');
  }

  // Año en curso: el informe del CDC solo trae datos por región (departamento)
  const anioEnCurso = () => (E.actual && E.actual.anio > E.meta.ultimoAnio) ? E.actual.anio : null;
  const esEnCurso = () => E.f.anio === anioEnCurso();

  function idDeDepartamento(nombre) {
    const n = norm(nombre);
    for (const [id, nom] of E.deps) if (norm(nom) === n) return id;
    return null;
  }

  // Convierte el informe del CDC al mismo formato que los años del MINSA, con una «región» por departamento
  function anioDesdeInforme() {
    const A = E.actual;
    const d = {}, previo = {};
    for (const [nom, v] of Object.entries(A.deps)) {
      const id = idDeDepartamento(nom);
      if (!id) continue;
      const arr = [];
      v.semanas.forEach((n, i) => { if (n) arr.push(A.semanas[i], 0, n); });
      d[`${id}0000`] = arr;
      if (v.previo) previo[id] = v.previo;
    }
    return { anio: A.anio, semanaMax: A.semana, casos: A.peru.total, d, previo, previoHasta: A.previoHasta || 0, primeraSemana: A.semanas[0], perfil: null, enCurso: true };
  }

  async function cargarAnio(anio) {
    if (E.anios.has(anio)) return E.anios.get(anio);
    if (anio === anioEnCurso()) { const d = anioDesdeInforme(); E.anios.set(anio, d); return d; }
    if (!E.meta.anios.some(a => a.anio === anio)) return null;
    const d = await leerJSON(`data/anios/${anio}.json`);
    E.anios.set(anio, d);
    return d;
  }

  async function precargarComparacion(anio) {
    const previos = E.meta.anios.map(a => a.anio).filter(a => a < anio).slice(-ANIOS_COMPARACION);
    await Promise.all(previos.map(a => cargarAnio(a).catch(() => null)));
  }

  async function elegirAnio(anio) {
    detenerAnimacion();
    E.f.anio = anio;
    $('#f-anio').value = anio;
    await cargarAnio(anio);
    // En el año en curso: solo regiones, sin filtros de diagnóstico ni gravedad
    const enCurso = esEnCurso();
    if (enCurso) await cargarAnio(E.meta.ultimoAnio).catch(() => null); // para comparar con el año pasado
    $('#nota-en-curso').hidden = !enCurso;
    if (enCurso) $('#nota-en-curso').innerHTML = avisoIncompleta() +
      ' El informe trae los casos <b>por región</b> (sin distritos, diagnóstico ni gravedad), por eso este año se ve por regiones. Incluye una <b>estimación</b> de las próximas semanas y la comparación con el año pasado.';
    $('#f-dx').disabled = $('#f-forma').disabled = enCurso;
    $('[data-nivel="distrito"]').disabled = enCurso;
    if (enCurso && E.f.nivel !== 'departamento') { E.nivelAntes = E.f.nivel; cambiarNivel('departamento', false); }
    else if (!enCurso && E.nivelAntes) { cambiarNivel(E.nivelAntes, false); E.nivelAntes = null; }
    anioCompleto(false);
    actualizar();
    pintarResumen();
    if (E.grafAnios) pintarHistoria();
    precargarComparacion(anio).then(() => { if (E.f.anio === anio) { pintarCurva(); pintarResumen(); } });
  }

  const pasaFiltro = c => esEnCurso() || (E.f.dx.has(Math.floor(c / NF)) && E.f.forma.has(c % NF));
  const semanaMaxima = () => E.anios.get(E.f.anio)?.semanaMax || 52;

  function calcular() {
    const f = E.f, datos = E.anios.get(f.anio);
    const dist = new Map(), dep = new Map();
    const curva = new Array(54).fill(0);
    let graves = 0;
    const nuevo = () => ({ casos: 0, rec: 0, prev: 0, sem: new Array(54).fill(0) });
    // En el año en curso, la última semana todavía está incompleta: la tendencia usa solo semanas completas
    const hT = datos?.enCurso ? Math.min(f.hasta, datos.semanaMax - 1) : f.hasta;
    const r0 = hT - 3, p0 = hT - 7;
    for (const [ub, arr] of Object.entries(datos?.d || {})) {
      const depId = ub.slice(0, 2);
      let a = null, b = null;
      for (let i = 0; i < arr.length; i += 3) {
        const s = arr[i], c = arr[i + 1], n = arr[i + 2];
        if (!pasaFiltro(c)) continue;
        if (!a) { a = dist.get(ub) || nuevo(); dist.set(ub, a); b = dep.get(depId) || nuevo(); dep.set(depId, b); }
        a.sem[s] += n; b.sem[s] += n;
        const dentro = s >= f.desde && s <= f.hasta;
        if (!f.dep || depId === f.dep) { curva[s] += n; if (dentro && c % NF >= 1) graves += n; }
        if (dentro) { a.casos += n; b.casos += n; }
        if (s >= r0 && s <= hT) { a.rec += n; b.rec += n; }
        if (s >= p0 && s < r0) { a.prev += n; b.prev += n; }
      }
    }
    // Año en curso: las semanas 1 a N vienen sumadas en un solo número por región
    if (datos?.previo && f.desde <= 1 && f.hasta >= datos.previoHasta) {
      for (const [depId, n] of Object.entries(datos.previo)) {
        const ub = `${depId}0000`;
        const a = dist.get(ub) || nuevo(); dist.set(ub, a);
        const b = dep.get(depId) || nuevo(); dep.set(depId, b);
        a.casos += n; b.casos += n;
      }
    }
    E.calc = { dist, dep, curva, graves };
  }

  function curvaDe(anio) {
    const datos = E.anios.get(anio);
    if (!datos) return null;
    const c = new Array(54).fill(0);
    for (const [ub, arr] of Object.entries(datos.d)) {
      if (E.f.dep && ub.slice(0, 2) !== E.f.dep) continue;
      for (let i = 0; i < arr.length; i += 3) if (pasaFiltro(arr[i + 1])) c[arr[i]] += arr[i + 2];
    }
    return c;
  }

  function promedioPrevio() {
    const previos = E.meta.anios.map(a => a.anio).filter(a => a < E.f.anio).slice(-ANIOS_COMPARACION).filter(a => E.anios.has(a));
    if (!previos.length) return null;
    const total = new Array(54).fill(0);
    for (const a of previos) curvaDe(a).forEach((v, i) => { total[i] += v; });
    return { valores: total.map(v => v / previos.length), desde: previos[0], hasta: previos[previos.length - 1], n: previos.length };
  }

  function variacion(x) {
    if (!x || (!x.prev && !x.rec)) return null;
    if (!x.prev) return Infinity;
    return (x.rec - x.prev) / x.prev * 100;
  }
  const textoVariacion = v => v === null ? '–' : v === Infinity ? 'Nuevos' : `${v > 0 ? '▲ +' : v < 0 ? '▼ ' : '= '}${Math.round(v)} %`;

  function semaforo(x, nivel) {
    if (!x || x.casos <= 0) return 'gris';
    if (E.f.criterio === 'tendencia') {
      const v = variacion(x), min = +$('#u-minimo').value || 1, sube = +$('#u-sube').value || 0;
      if (v === null) return 'verde';
      if (x.rec >= min && v > sube) return 'rojo';
      if (v > 0) return 'amarillo';
      return 'verde';
    }
    const am = +$('#u-amarillo').value || UMBRALES[nivel].amarillo;
    const ro = +$('#u-rojo').value || UMBRALES[nivel].rojo;
    return x.casos >= ro ? 'rojo' : x.casos >= am ? 'amarillo' : 'verde';
  }
  const NOMBRE_SEMAFORO = { rojo: 'Rojo', amarillo: 'Amarillo', verde: 'Verde', gris: 'Sin casos' };

  function colorCalor(c, max) {
    if (!c || !max) return null;
    const t = Math.log1p(c) / Math.log1p(max);
    return CALOR[Math.min(CALOR.length - 1, Math.floor(t * CALOR.length))];
  }

  function datoDe(nivel, p) {
    if (!E.calc) return null;
    return nivel === 'distrito' ? E.calc.dist.get(p.IDDIST) : E.calc.dep.get(p.FIRST_IDDP);
  }

  function estilo(nivel) {
    return feat => {
      const x = datoDe(nivel, feat.properties);
      const fuera = E.f.dep && nivel === 'distrito' && feat.properties.IDDPTO !== E.f.dep;
      const fill = E.f.modo === 'calor' ? (colorCalor(x && x.casos, E.max) || SIN_CASOS) : COLORES[semaforo(x, nivel)];
      return {
        fillColor: fill, fillOpacity: fuera ? 0.18 : (x && x.casos ? 0.88 : 0.5),
        color: '#ffffff', weight: nivel === 'distrito' ? 0.4 : 1.2
      };
    };
  }

  function eventos(nivel) {
    return (feat, capa) => {
      capa.bindTooltip(() => {
        const p = feat.properties, x = datoDe(nivel, p);
        const nom = nivel === 'distrito'
          ? `${esc(titulo(p.NOMBDIST))}<br><small>${esc(titulo(p.NOMBPROV))}, ${esc(titulo(p.NOMBDEP))}</small>`
          : esc(titulo(p.NOMBDEP));
        const s = semaforo(x, nivel);
        return `<b>${nom}</b><br>${fmt(x ? x.casos : 0)} casos<br><i class="punto ${s}"></i>${NOMBRE_SEMAFORO[s]}`;
      }, { sticky: true, className: 'tip' });
      capa.on({
        mouseover: e => { e.target.setStyle({ weight: 2.5, color: TINTA }); e.target.bringToFront(); },
        mouseout: e => (nivel === 'distrito' ? E.capaDist : E.capaDep).resetStyle(e.target),
        click: () => mostrarDetalle(nivel, nivel === 'distrito' ? feat.properties.IDDIST : feat.properties.FIRST_IDDP)
      });
    };
  }

  function pintarMapa() {
    let m = 0;
    for (const x of (E.f.nivel === 'distrito' ? E.calc.dist : E.calc.dep).values()) if (x.casos > m) m = x.casos;
    E.max = m;
    const capa = E.f.nivel === 'distrito' ? E.capaDist : E.capaDep;
    const otra = E.f.nivel === 'distrito' ? E.capaDep : E.capaDist;
    if (E.mapa.hasLayer(otra)) E.mapa.removeLayer(otra);
    if (!E.mapa.hasLayer(capa)) capa.addTo(E.mapa);
    capa.setStyle(estilo(E.f.nivel));
    pintarLeyenda();
  }

  function pintarLeyenda() {
    const caja = $('#leyenda');
    const nivel = E.f.nivel === 'distrito' ? 'distrito' : 'región';
    if (E.f.modo === 'calor') {
      caja.innerHTML = `<b>Casos por ${nivel}</b>
        <div class="barra-calor" style="background:linear-gradient(90deg,${CALOR.join(',')})"></div>
        <div class="extremos"><span>Menos</span><span>Más (${fmt(E.max)})</span></div>
        <div class="it"><i style="background:${SIN_CASOS}"></i> Sin casos</div>`;
      return;
    }
    let txt;
    if (E.f.criterio === 'tendencia') {
      txt = { rojo: `Subió más de ${+$('#u-sube').value || 0} %`, amarillo: 'Subió un poco', verde: 'Bajó o se mantuvo' };
    } else {
      const am = +$('#u-amarillo').value, ro = +$('#u-rojo').value;
      txt = { rojo: `${fmt(ro)} casos o más`, amarillo: `${fmt(am)} a ${fmt(ro - 1)} casos`, verde: `1 a ${fmt(am - 1)} casos` };
    }
    caja.innerHTML = `<b>Semáforo por ${nivel}</b>` +
      ['rojo', 'amarillo', 'verde'].map(c => `<div class="it"><i style="background:${COLORES[c]}"></i><span><b style="display:inline">${NOMBRE_SEMAFORO[c]}:</b> ${txt[c]}</span></div>`).join('') +
      `<div class="it"><i style="background:${COLORES.gris}"></i>Sin casos</div>`;
  }

  function pintarKPIs() {
    let total = 0, conCasos = 0, rojos = 0, rec = 0, prev = 0;
    for (const [u, x] of E.calc.dist) {
      if (E.f.dep && u.slice(0, 2) !== E.f.dep) continue;
      total += x.casos; rec += x.rec; prev += x.prev;
      if (x.casos > 0) conCasos++;
      if (semaforo(x, esEnCurso() ? 'departamento' : 'distrito') === 'rojo') rojos++;
    }
    const enCurso = esEnCurso();
    $('#k-total').textContent = fmt(total);
    $('#k-dist').textContent = fmt(conCasos);
    $('#k-dist-l').textContent = enCurso ? 'regiones con casos' : 'distritos con casos';
    $('#k-rojo').textContent = fmt(rojos);
    $('#k-rojo-l').textContent = enCurso ? 'regiones en rojo' : 'distritos en rojo';
    $('#k-grave').textContent = enCurso ? '–' : fmt(E.calc.graves);
    $('#k-grave-l').textContent = enCurso ? 'gravedad: aún sin datos en el informe' : 'con signos de alarma o graves';
    $('#k-grave-pct').textContent = !enCurso && total ? ` (${pct(E.calc.graves, total)} %)` : '';
    const v = variacion({ rec, prev });
    $('#k-tend-l').textContent = esEnCurso() ? 'último mes completo vs anterior' : 'último mes vs mes anterior';
    const k = $('#k-tend');
    k.textContent = textoVariacion(v);
    k.className = v === null ? '' : v > 0 ? 'sube' : 'baja';
  }

  // En pantallas angostas, el eje muestra un mes sí y otro no para que no se pisen
  function tickMesCompacto(anio, getLabels) {
    return function (v, i) {
      const t = tickMes(anio, getLabels())(v, i);
      return t && this.chart.width < 520 && MESES_CORTOS.indexOf(t) % 2 ? '' : t;
    };
  }

  // Relleno rayado para las barras estimadas
  function rayado(color) {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(214,40,57,.12)'; x.fillRect(0, 0, 8, 8);
    x.strokeStyle = color; x.lineWidth = 2;
    x.beginPath(); x.moveTo(-2, 10); x.lineTo(10, -2); x.moveTo(-2, 2); x.lineTo(2, -2); x.moveTo(6, 10); x.lineTo(10, 6); x.stroke();
    return x.createPattern(c, 'repeat');
  }

  // Estimación sencilla: cómo podría cerrar la semana en curso y la siguiente,
  // según el ritmo de crecimiento de las 3 últimas semanas completas (con su margen)
  function estimar(s) {
    const n = s.length, base = s[n - 2];
    const ratios = [];
    for (let k = n - 4; k <= n - 2; k++) if (k > 0 && s[k - 1] > 0) ratios.push(Math.min(2, Math.max(.5, s[k] / s[k - 1])));
    if (ratios.length < 2 || !base) return null;
    const g = Math.exp(ratios.reduce((a, r) => a + Math.log(r), 0) / ratios.length);
    const lo = Math.min(...ratios), hi = Math.max(...ratios), hoy = s[n - 1];
    const cierre = Math.max(hoy, base * g), cierreLo = Math.max(hoy, base * lo), cierreHi = Math.max(hoy, base * hi);
    return { g, cierre, cierreLo, cierreHi, sig: cierre * g, sigLo: cierreLo * lo, sigHi: cierreHi * hi };
  }

  // Plugin propio: «bigotes» con el margen de la estimación
  Chart.register({
    id: 'rangos',
    afterDatasetsDraw(chart, _a, o) {
      const items = o?.items || [];
      const { ctx } = chart, y = chart.scales.y;
      for (const r of items) {
        const el = chart.getDatasetMeta(0).data[r.i] || chart.getDatasetMeta(1).data[r.i];
        if (!el) continue;
        const yLo = y.getPixelForValue(r.lo), yHi = y.getPixelForValue(r.hi), w = 7;
        ctx.save(); ctx.strokeStyle = COLORES.rojo; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(el.x, yLo); ctx.lineTo(el.x, yHi);
        ctx.moveTo(el.x - w, yLo); ctx.lineTo(el.x + w, yLo); ctx.moveTo(el.x - w, yHi); ctx.lineTo(el.x + w, yHi);
        ctx.stroke(); ctx.restore();
      }
    }
  });

  function pintarCurva() {
    if (esEnCurso()) return pintarCurvaEnCurso();
    const c = E.calc.curva, max = Math.max(semanaMaxima(), E.f.hasta);
    const prom = promedioPrevio();
    const semanas = [], datos = [], colores = [], ref = [];
    for (let s = 1; s <= max; s++) {
      semanas.push(s); datos.push(c[s]);
      colores.push(s >= E.f.desde && s <= E.f.hasta ? SERIE : SERIE_CLARA);
      ref.push(prom ? Math.round(prom.valores[s] * 10) / 10 : null);
    }
    const lugar = E.f.dep ? nombreDep(E.f.dep) : 'todo el Perú';
    $('#curva-lugar').textContent = `${E.f.dep ? nombreDep(E.f.dep) : 'Todo el Perú'} · ${E.f.anio}`;

    let pico = 0; for (let s = 1; s <= max; s++) if (c[s] > (c[pico] || 0)) pico = s;
    const totalAnio = c.reduce((a, b) => a + b, 0);
    let vProm = null;
    if (prom) { const tp = prom.valores.reduce((a, b) => a + b, 0); vProm = tp ? (totalAnio - tp) / tp * 100 : null; }
    $('#titulo-curva').textContent = vProm !== null && isFinite(vProm) && Math.abs(vProm) >= 10
      ? `En ${E.f.anio} hubo ${Math.abs(Math.round(vProm))} % ${vProm > 0 ? 'más' : 'menos'} casos de lo normal`
      : pico ? `El momento más difícil de ${E.f.anio} fue en ${mesDeSemana(E.f.anio, pico)}` : `Casos por semana en ${E.f.anio}`;

    const nombreProm = prom ? `Lo normal: promedio de ${prom.n === 1 ? prom.desde : `${prom.desde} a ${prom.hasta}`}` : '';
    $('#leyenda-curva').innerHTML = `<span><i style="background:${SERIE}"></i>Casos de cada semana</span>` +
      (E.f.desde > 1 || E.f.hasta < semanaMaxima() ? `<span><i style="background:${SERIE_CLARA}"></i>Fuera del periodo elegido</span>` : '') +
      (prom ? `<span><i class="linea"></i>${esc(nombreProm)}</span>` : '');
    let txt = `cada barra es <b>una semana</b> de ${E.f.anio} en ${esc(lugar)}.`;
    if (pico) txt += ` La semana con más casos fue ${esc(rangoSemana(E.f.anio, pico))}, con <b>${fmt(c[pico])}</b>.`;
    if (prom) txt += ` La <b>línea punteada</b> es lo “normal” (el promedio de los años anteriores): si las barras la superan, hubo más casos de lo habitual.`;
    txt += ` La estimación de las próximas semanas solo aparece en el año en curso.`;
    $('#explica-curva').innerHTML = txt;

    E.graf?.destroy();
    E.graf = new Chart($('#g-semanas'), {
      data: {
        labels: semanas, datasets: [
          { type: 'bar', label: `Casos ${E.f.anio}`, data: datos, backgroundColor: colores, borderRadius: 4, borderSkipped: 'start', order: 2 },
          { type: 'line', label: nombreProm, data: ref, borderColor: REFERENCIA, borderWidth: 2.5, borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 4, tension: .35, order: 1, hidden: !prom }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: E.play ? false : { duration: 300 },
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 8 } },
        plugins: {
          legend: { display: false }, notas: { items: pico ? [{ i: pico - 1, texto: 'Pico' }] : [] },
          tooltip: { callbacks: {
            title: i => `Semana ${rangoSemana(E.f.anio, +i[0].label)}`,
            label: i => i.raw == null ? null : i.datasetIndex === 0 ? `${fmt(i.raw)} casos` : `Lo normal: ${fmt(i.raw)}`
          } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: tickMesCompacto(E.f.anio, () => semanas), font: { weight: '600' } }, border: { color: '#e8dccb' } },
          y: ejeY()
        },
        onClick: (_, el) => elegirSemana(el, semanas)
      }
    });
  }

  function elegirSemana(el, semanas) {
    if (!el.length) return;
    const s = semanas[el[0].index];
    if (!s || s > semanaMaxima()) return;
    detenerAnimacion();
    E.f.desde = E.f.hasta = s;
    $('#f-sem-desde').value = s; $('#f-sem-hasta').value = s;
    actualizar();
  }

  // Año en curso: semanas reportadas + estimación de cierre + el año pasado en las mismas semanas
  function pintarCurvaEnCurso() {
    const datosAnio = E.anios.get(E.f.anio), c = E.calc.curva;
    const sem = [];
    for (let w = datosAnio.primeraSemana; w <= datosAnio.semanaMax; w++) sem.push(w);
    const s = sem.map(w => c[w]);
    const n = s.length, sigSem = sem[n - 1] + 1;
    const est = estimar(s);
    const labels = est ? [...sem, sigSem] : sem;
    const antAnio = E.meta.ultimoAnio;
    const ant = semanasDe(antAnio, E.f.dep || null);
    const lugar = E.f.dep ? nombreDep(E.f.dep) : 'todo el Perú';
    $('#curva-lugar').textContent = `${E.f.dep ? nombreDep(E.f.dep) : 'Todo el Perú'} · ${E.f.anio} (en curso)`;

    const reportado = [...s.map((v, i) => i === n - 1 ? v : v), ...(est ? [null] : [])];
    const estimado = labels.map((_, i) => !est ? null : i === n - 1 ? Math.max(0, Math.round(est.cierre - s[n - 1])) : i === n ? Math.round(est.sig) : null);
    const pasado = ant ? labels.map(w => ant[w] ?? null) : [];
    const colores = sem.map((w, i) => i === n - 1 ? SERIE_CLARA : (w >= E.f.desde && w <= E.f.hasta ? SERIE : SERIE_CLARA));

    // Título y explicación
    const base = s[n - 2];
    if (est) {
      $('#titulo-curva').textContent = est.sig >= base
        ? `Si sigue este ritmo, la próxima semana podría tener unos ${abreviar(Math.round(est.sig / 100) * 100)} casos`
        : `Los casos empiezan a bajar: la próxima semana podría tener unos ${abreviar(Math.round(est.sig / 100) * 100)}`;
    } else $('#titulo-curva').textContent = `Casos por semana en ${E.f.anio}`;
    const rAnt = ant && ant[sem[n - 2]] ? base / ant[sem[n - 2]] : null;
    $('#leyenda-curva').innerHTML = `<span><i style="background:${SERIE}"></i>Casos reportados</span>` +
      `<span><i style="background:${SERIE_CLARA}"></i>Semana en curso</span>` +
      (est ? `<span><i style="background:repeating-linear-gradient(45deg,${COLORES.rojo} 0 2px,#fbe3e6 2px 5px)"></i>Estimado (con margen)</span>` : '') +
      (ant ? `<span><i style="background:${REFERENCIA};height:3px"></i>${antAnio} en las mismas semanas</span>` : '');
    let txt = `las barras moradas son los casos <b>ya reportados</b> cada semana en ${esc(lugar)}.`;
    if (est) {
      txt += ` La parte <b>rayada en rojo</b> es una <b>estimación</b>: cómo podría cerrar la semana en curso (${esc(rangoSemana(E.f.anio, sem[n - 1]))}, unos ${fmt(est.cierre)}) y la siguiente (unos ${fmt(est.sig)}), ` +
        `si los casos siguen creciendo al ritmo de las últimas 3 semanas (${est.g >= 1 ? '+' : ''}${Math.round((est.g - 1) * 100)} % por semana). Las rayitas verticales marcan el margen: entre ${fmt(est.sigLo)} y ${fmt(est.sigHi)} para la próxima semana.`;
    }
    if (ant) txt += ` La <b>línea marrón</b> es ${antAnio} en las mismas semanas` + (rAnt && rAnt >= 1.5 ? `: la última semana completa tuvo <b>${veces(rAnt)} veces más casos</b> que en ${antAnio}.` : '.');
    const prev = E.f.dep ? datosAnio.previo[E.f.dep] : Object.values(datosAnio.previo).reduce((a, b) => a + b, 0);
    if (prev) txt += ` Antes de la semana ${datosAnio.primeraSemana} ya se habían reportado ${fmt(prev)} casos (el informe no los separa por semana).`;
    txt += ' <i>Es un cálculo sencillo de esta página, no un pronóstico oficial del MINSA.</i>';
    $('#explica-curva').innerHTML = txt;

    const notas = [{ i: n - 1, ds: 1, valor: est ? est.cierreHi : null, texto: 'Aún no cierra', fondo: '#efe3f5', color: SERIE, opcional: true }];
    if (est) notas.push({ i: n, ds: 1, valor: est.sigHi, texto: `≈ ${abreviar(Math.round(est.sig / 100) * 100)}`, fondo: COLORES.rojo });
    if (ant) notas.push({ i: Math.max(0, n - 6), ds: 2, texto: String(antAnio), fondo: REFERENCIA });

    E.graf?.destroy();
    E.graf = new Chart($('#g-semanas'), {
      data: {
        labels, datasets: [
          { type: 'bar', label: 'Reportados', data: reportado, backgroundColor: colores, borderRadius: 0, stack: 'casos', order: 2 },
          { type: 'bar', label: 'Estimado', data: estimado, backgroundColor: rayado(COLORES.rojo), borderColor: COLORES.rojo, borderWidth: 1.5, borderRadius: 4, stack: 'casos', order: 2 },
          { type: 'line', label: String(antAnio), data: pasado, borderColor: REFERENCIA, borderWidth: 2.5, pointRadius: 2.5, pointBackgroundColor: REFERENCIA, tension: .3, stack: 'ref', order: 1, hidden: !ant }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: E.play ? false : { duration: 300 },
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 8 } },
        plugins: {
          legend: { display: false }, notas: { items: notas },
          rangos: { items: est ? [{ i: n - 1, lo: est.cierreLo, hi: est.cierreHi }, { i: n, lo: est.sigLo, hi: est.sigHi }] : [] },
          tooltip: { callbacks: {
            title: i => `Semana ${rangoSemana(E.f.anio, +i[0].label)}${+i[0].label > sem[n - 1] ? ' (próxima)' : ''}`,
            label: i => {
              if (i.raw == null || i.raw === 0 && i.datasetIndex === 1) return null;
              if (i.datasetIndex === 0) return `Reportados: ${fmt(i.raw)}`;
              if (i.datasetIndex === 1) return i.dataIndex === n
                ? `Estimado: unos ${fmt(est.sig)} (entre ${fmt(est.sigLo)} y ${fmt(est.sigHi)})`
                : `Podría cerrar en unos ${fmt(est.cierre)} (entre ${fmt(est.cierreLo)} y ${fmt(est.cierreHi)})`;
              return `${antAnio}, misma semana: ${fmt(i.raw)}`;
            }
          } }
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: tickMesCompacto(E.f.anio, () => labels), font: { weight: '600' } }, border: { color: '#e8dccb' } },
          y: { ...ejeY(), stacked: true, grace: '20%' }
        },
        onClick: (_, el) => elegirSemana(el, labels)
      }
    });
  }

  function pintarRanking() {
    const filas = [];
    if (E.f.nivel === 'distrito') {
      for (const [u, x] of E.calc.dist) {
        if (!x.casos || (E.f.dep && u.slice(0, 2) !== E.f.dep)) continue;
        const d = E.distritos.get(u);
        filas.push({ id: u, nom: d ? titulo(d.dist) : `Ubigeo ${u}`, sub: d ? `${titulo(d.prov)}, ${titulo(d.dep)}${d.enMapa ? '' : ' · sin forma en el mapa'}` : '', x, n: 'distrito' });
      }
    } else {
      for (const [id, x] of E.calc.dep) if (x.casos) filas.push({ id, nom: nombreDep(id), sub: '', x, n: 'departamento' });
    }
    filas.sort((a, b) => b.x.casos - a.x.casos);
    $('#titulo-ranking').textContent = `${E.f.nivel === 'distrito' ? 'Distritos' : 'Regiones'} con más casos`;
    $('#ranking').innerHTML = filas.slice(0, 30).map((r, i) => {
      const s = semaforo(r.x, r.n);
      return `<tr data-id="${esc(r.id)}" data-n="${r.n}" tabindex="0"><td>${i + 1}</td><td>${esc(r.nom)}${r.sub ? `<br><small>${esc(r.sub)}</small>` : ''}</td>
       <td>${fmt(r.x.casos)}</td><td><i class="punto ${s}" title="${NOMBRE_SEMAFORO[s]}"></i><span class="vh">${NOMBRE_SEMAFORO[s]}</span></td></tr>`;
    }).join('') || '<tr><td colspan="4" class="nota">Sin casos con estos filtros.</td></tr>';
  }

  function mostrarDetalle(nivel, id) {
    E.seleccion = { nivel, id };
    if (!E.calc) return;
    const x = (nivel === 'distrito' ? E.calc.dist.get(id) : E.calc.dep.get(id)) || { casos: 0, rec: 0, prev: 0, sem: new Array(54).fill(0) };
    let nombre, ruta;
    if (nivel === 'distrito') {
      const d = E.distritos.get(id);
      nombre = d ? titulo(d.dist) : `Ubigeo ${id}`;
      ruta = d ? `${titulo(d.prov)}, ${titulo(d.dep)}` : '';
    } else { nombre = nombreDep(id); ruta = 'Región'; }
    const s = semaforo(x, nivel), v = variacion(x);
    // Periodo en palabras, con el mes de inicio y de fin (ej. «Del 25 de octubre al 21 de noviembre de 2026»)
    let periodo;
    if (E.f.desde === 1 && E.f.hasta >= semanaMaxima()) periodo = esEnCurso() ? `En lo que va de ${E.f.anio}` : `En todo ${E.f.anio}`;
    else {
      const ini = inicioSemana(E.f.anio, E.f.desde), fin = finSemana(E.f.anio, E.f.hasta);
      const iniTxt = ini.getUTCMonth() === fin.getUTCMonth() ? `${ini.getUTCDate()}` : `${ini.getUTCDate()} de ${MESES[ini.getUTCMonth()]}`;
      periodo = `Del ${iniTxt} al ${fin.getUTCDate()} de ${MESES[fin.getUTCMonth()]} de ${E.f.anio}`;
    }
    let frase = `${esc(periodo)} se reportaron <b>${fmt(x.casos)} casos</b>.`;
    if (x.rec || x.prev) {
      const um = esEnCurso() ? 'En el último mes completo' : 'En el último mes';
      frase += v === Infinity ? ` ${um} aparecieron casos nuevos, cuando antes no había.` :
        v > 0 ? ` ${um} los casos <b class="sube">subieron</b> (${fmt(x.prev)} → ${fmt(x.rec)}).` :
        v < 0 ? ` ${um} los casos <b class="baja">bajaron</b> (${fmt(x.prev)} → ${fmt(x.rec)}).` : ` ${um} se mantuvieron igual.`;
      if (esEnCurso() && E.f.hasta >= semanaMaxima()) frase += ` <span class="incompleta">Incluye la semana ${esc(rangoSemana(E.f.anio, semanaMaxima()))}, que aún está incompleta.</span>`;
    }
    $('#detalle').innerHTML = `
      <div class="lugar">${esc(nombre)}</div><div class="ruta">${esc(ruta)}</div>
      <p style="margin-top:8px"><span class="chip ${s}">${NOMBRE_SEMAFORO[s]}</span></p>
      <p class="frase">${frase}</p>
      <div class="mini"><canvas id="g-mini" role="img" aria-label="Casos por semana en ${esc(nombre)}"></canvas></div>`;
    if (E.mini) E.mini.destroy();
    const hasta = Math.max(semanaMaxima(), E.f.hasta);
    const desdeSem = E.anios.get(E.f.anio)?.primeraSemana || 1;
    const semanas = Array.from({ length: hasta - desdeSem + 1 }, (_, i) => i + desdeSem);
    E.mini = new Chart($('#g-mini'), {
      type: 'line',
      // Los datos empiezan en la misma semana que las etiquetas (en 2026, la semana 31)
      data: { labels: semanas, datasets: [{ data: x.sem.slice(desdeSem, hasta + 1), borderColor: SERIE, borderWidth: 2.5, backgroundColor: 'rgba(110,51,144,.14)', fill: true, pointRadius: 0, pointHoverRadius: 5, tension: .35 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => `Semana ${rangoSemana(E.f.anio, +i[0].label)}`, label: i => `${fmt(i.raw)} casos` } } },
        scales: {
          x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: (v, i) => { const t = tickMes(E.f.anio, semanas)(v, i); return esEnCurso() || ['Ene', 'Abr', 'Jul', 'Oct'].includes(t) ? t : ''; } } },
          y: { beginAtZero: true, ticks: { maxTicksLimit: 3, callback: v => abreviar(v) }, border: { display: false }, grid: { color: '#f1e9de' } }
        }
      }
    });
  }

  function enfocar(nivel, id) {
    const capa = nivel === 'distrito' ? E.capaDist : E.capaDep;
    capa.eachLayer(l => {
      const p = l.feature.properties;
      if ((nivel === 'distrito' ? p.IDDIST : p.FIRST_IDDP) === id) {
        E.mapa.fitBounds(l.getBounds(), { maxZoom: nivel === 'distrito' ? 11 : 8, padding: [20, 20] });
        l.setStyle({ weight: 3, color: TINTA });
        setTimeout(() => capa.resetStyle(l), 1500);
      }
    });
    mostrarDetalle(nivel, id);
  }

  function totalesAnio(anio) {
    const datos = E.anios.get(anio);
    if (!datos) return null;
    const porDep = new Map(), sem = new Array(54).fill(0);
    let total = 0;
    for (const [ub, arr] of Object.entries(datos.d)) {
      const dep = ub.slice(0, 2);
      for (let i = 0; i < arr.length; i += 3) { total += arr[i + 2]; sem[arr[i]] += arr[i + 2]; porDep.set(dep, (porDep.get(dep) || 0) + arr[i + 2]); }
    }
    for (const [dep, n] of Object.entries(datos.previo || {})) { total += n; porDep.set(dep, (porDep.get(dep) || 0) + n); }
    return { total, porDep, sem, semanaMax: datos.semanaMax };
  }

  function pintarResumen() {
    const a = E.f.anio, t = totalesAnio(a);
    if (!t) return;
    const enCurso = esEnCurso();
    $('#intro-etiqueta').textContent = enCurso ? `Mapa por región · ${a} (en curso)` : `Mapa por distrito · ${a}`;
    $('#mapa-titular').textContent = enCurso ? `¿Qué regiones tienen más dengue en ${a}?` : '¿Qué distritos tuvieron más dengue?';
    const [depTop, nTop] = [...t.porDep].sort((x, y) => y[1] - x[1])[0] || [];
    let pico = 1; for (let s = 1; s < 54; s++) if (t.sem[s] > t.sem[pico]) pico = s;
    let txt = enCurso
      ? `En lo que va de ${a} (hasta el ${fechaLarga(finSemana(a, t.semanaMax))}) se reportaron <b>${fmt(t.total)} casos</b> de dengue.`
      : `En ${a} se reportaron <b>${fmt(t.total)} casos</b> de dengue.`;
    if (depTop) txt += ` <b>${esc(nombreDep(depTop))}</b> tuvo más casos que cualquier otra región: ${pct(nTop, t.total)} de cada 100.`;
    txt += ` El peor momento fue en <b>${esc(mesDeSemana(a, pico))}</b>.`;
    const ant = E.meta.anios.find(x => x.anio === a - 1);
    if (enCurso && E.actual.anioAnterior?.casosMismaSemana) {
      const r = t.total / E.actual.anioAnterior.casosMismaSemana;
      txt += ` Son <b>${veces(r)} veces</b> los casos que hubo en ${a - 1} a la misma fecha.`;
    } else if (ant && ant.casos) {
      const v = (t.total - ant.casos) / ant.casos * 100;
      txt += ` Frente a ${a - 1}, los casos ${v >= 0 ? 'subieron' : 'bajaron'} un ${Math.abs(Math.round(v))} %.`;
    }
    txt += enCurso
      ? ` <b>Para ${a} el MINSA solo publica datos por región</b>; el detalle por distrito llegará cuando publique sus datos abiertos. Toca una región para ver su detalle.`
      : ' Toca un distrito para ver su detalle.';
    $('#resumen').innerHTML = txt;
  }

  // ======================================================================
  //  VISTA HISTORIA
  // ======================================================================
  function pintarHistoria() {
    const anios = E.meta.anios.map(a => ({ anio: a.anio, casos: a.casos, enCurso: false }));
    const A = E.actual;
    if (A && A.anio > E.meta.ultimoAnio) anios.push({ anio: A.anio, casos: A.peru.total, enCurso: true });
    const orden = [...anios].sort((a, b) => b.casos - a.casos);
    const completos = anios.filter(a => !a.enCurso);
    const ordenC = [...completos].sort((a, b) => b.casos - a.casos);
    const enCurso = anios.find(a => a.enCurso);
    $('#historia-grafico-titulo').textContent = `${ordenC[0].anio} y ${ordenC[1].anio} fueron los peores años de dengue`;
    let txt = `Desde ${anios[0].anio}, el dengue ha tenido años tranquilos y años con <b>grandes brotes</b>. ` +
      `Los peores fueron <b>${ordenC[0].anio}</b> (${fmt(ordenC[0].casos)} casos) y <b>${ordenC[1].anio}</b> (${fmt(ordenC[1].casos)}). ` +
      `Los brotes grandes suelen llegar con <b>lluvias y calor fuera de lo normal</b>, como el Niño costero de 2017 y 2023.`;
    if (enCurso) {
      const puesto = orden.findIndex(a => a.enCurso) + 1;
      txt += ` <b>${enCurso.anio}</b> ya suma ${fmt(enCurso.casos)} casos y todavía no termina: hoy es el <b>${puesto}.º peor año</b> registrado.`;
    }
    $('#explica-historia').innerHTML = txt;
    $('#leyenda-anios').innerHTML = `<span><i style="background:${SERIE}"></i>Año que estás viendo en el mapa (${E.f.anio})</span>` +
      `<span><i style="background:#c9a3da"></i>Otros años</span>` +
      (enCurso ? `<span><i style="background:${COLORES.rojo}"></i>${enCurso.anio} (aún en curso)</span>` : '');

    const colores = anios.map(a => a.enCurso ? COLORES.rojo : a.anio === E.f.anio ? SERIE : '#c9a3da');
    const notas = [{ i: anios.indexOf(ordenC[0]), texto: 'El peor año' }];
    if (enCurso) notas.push({ i: anios.length - 1, texto: 'En curso', fondo: COLORES.rojo });
    if (E.grafAnios) {
      E.grafAnios.data.datasets[0].backgroundColor = colores;
      E.grafAnios.update();
      return;
    }
    E.grafAnios = new Chart($('#g-anios'), {
      type: 'bar',
      data: { labels: anios.map(a => a.anio), datasets: [{ label: 'Casos', data: anios.map(a => a.casos), backgroundColor: colores, borderRadius: 5, borderSkipped: 'start' }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        layout: { padding: { top: 10 } },
        plugins: {
          legend: { display: false }, notas: { items: notas },
          tooltip: { callbacks: { title: i => `Año ${i[0].label}${anios[i[0].dataIndex].enCurso ? ' (aún en curso)' : ''}`, label: i => `${fmt(i.raw)} casos` } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, autoSkipPadding: 8, font: { weight: '600' } }, border: { color: '#e8dccb' } },
          y: ejeY()
        },
        onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : 'default'; },
        onClick: (_, el) => {
          if (!el.length) return;
          const a = anios[el[0].index];
          elegirAnio(a.anio).then(() => { location.hash = '#mapa'; });
        }
      }
    });
  }

  function pintarPerfil() {
    const anioPerfil = esEnCurso() ? E.meta.ultimoAnio : E.f.anio;
    const datos = E.anios.get(anioPerfil);
    if (!datos?.perfil) return;
    const m = E.meta;
    const sumar = (ignorarDx, ignorarForma) => {
      const tot = { forma: [0, 0, 0], dx: [0, 0], sexo: [0, 0], edad: new Array(m.edades.length).fill(0), n: 0 };
      for (const [dep, cats] of Object.entries(datos.perfil)) {
        if (E.f.dep && dep !== E.f.dep) continue;
        cats.forEach((v, c) => {
          const dx = Math.floor(c / NF), fo = c % NF;
          if (!ignorarDx && !E.f.dx.has(dx)) return;
          if (!ignorarForma && !E.f.forma.has(fo)) return;
          const n = v[0] + v[1];
          tot.forma[fo] += n; tot.dx[dx] += n; tot.n += n;
          tot.sexo[0] += v[0]; tot.sexo[1] += v[1];
          for (let g = 0; g < m.edades.length; g++) tot.edad[g] += v[2 + g];
        });
      }
      return tot;
    };
    const base = sumar(false, false);
    const barras = (sel, nombres, valores) => {
      const total = valores.reduce((a, b) => a + b, 0), max = Math.max(...valores, 1);
      $(sel).innerHTML = nombres.map((n, i) => `
        <div class="barra-fila"><span>${esc(n)}</span><span class="valor">${pct(valores[i], total)} % <small>(${fmt(valores[i])})</small></span>
        <div class="pista"><span style="width:${(valores[i] / max * 100).toFixed(1)}%"></span></div></div>`).join('');
    };
    barras('#p-gravedad', m.categorias.formas, sumar(false, true).forma);
    barras('#p-dx', m.categorias.dx, sumar(true, false).dx);
    barras('#p-sexo', ['Mujeres', 'Hombres'], base.sexo);
    barras('#p-edad', m.edades, base.edad);

    const lugar = E.f.dep ? `en ${nombreDep(E.f.dep)}` : 'en el Perú';
    $('#titulo-quienes').textContent = `¿Quiénes se enfermaron ${lugar} en ${E.f.anio}?`;
    const g = sumar(false, true), totF = g.forma.reduce((a, b) => a + b, 0);
    const gTop = base.edad.indexOf(Math.max(...base.edad));
    const graves = pct(g.forma[1] + g.forma[2], totF);
    $('#explica-quienes').innerHTML = base.n ? (
      `El dengue afecta a <b>todas las edades</b>, pero el grupo con más casos fue el de <b>${esc(m.edades[gTop])}</b>. ` +
      `Se enfermaron casi por igual mujeres (${pct(base.sexo[0], base.n)} %) y hombres (${pct(base.sexo[1], base.n)} %). ` +
      `<b>${graves} de cada 100</b> personas tuvieron signos de alarma o un cuadro grave: por eso es clave <a href="#aprende">reconocer los signos de alarma</a>.`
    ) : 'No hay casos con estos filtros.';
  }

  // ---------- Actualizar todo ----------
  function actualizar() {
    if (!E.anios.has(E.f.anio)) return;
    calcular();
    pintarMapa();
    pintarKPIs();
    pintarCurva();
    pintarRanking();
    pintarPerfil();
    if (E.seleccion) mostrarDetalle(E.seleccion.nivel, E.seleccion.id);
  }

  function anioCompleto(repintar = true) {
    E.f.desde = 1; E.f.hasta = semanaMaxima();
    $('#f-sem-desde').value = E.f.desde; $('#f-sem-hasta').value = E.f.hasta;
    if (repintar) actualizar();
  }

  function ultimas4() {
    const h = esEnCurso() ? semanaMaxima() - 1 : semanaMaxima();
    E.f.hasta = h; E.f.desde = Math.max(1, h - 3);
    $('#f-sem-desde').value = E.f.desde; $('#f-sem-hasta').value = E.f.hasta;
    actualizar();
  }

  // ---------- Ayuda contextual ----------
  function mostrarAyuda(boton) {
    const dd = document.querySelector(`#g-${boton.dataset.ayuda} dd`);
    if (!dd) return;
    const b = $('#burbuja');
    $('#burbuja-texto').innerHTML = dd.innerHTML; // texto fijo de esta misma página
    b.hidden = false;
    const r = boton.getBoundingClientRect();
    b.style.left = Math.max(8, Math.min(window.innerWidth - b.offsetWidth - 8, r.left)) + 'px';
    b.style.top = Math.max(8, Math.min(window.innerHeight - b.offsetHeight - 90, r.bottom + 8)) + 'px';
    b.querySelector('.cerrar').focus();
  }

  function abrirFiltros() { $('#panel-filtros').classList.add('abierto'); $('#btn-filtros').setAttribute('aria-expanded', 'true'); }
  function cerrarFiltros() { $('#panel-filtros')?.classList.remove('abierto'); $('#btn-filtros')?.setAttribute('aria-expanded', 'false'); }

  // ---------- Controles ----------
  function conectarControles() {
    window.addEventListener('hashchange', () => irA(vistaDeHash()));

    $('#f-anio').addEventListener('change', e => elegirAnio(+e.target.value));
    const sem = () => {
      detenerAnimacion();
      let d = Math.min(53, Math.max(1, +$('#f-sem-desde').value || 1));
      let h = Math.min(53, Math.max(1, +$('#f-sem-hasta').value || 53));
      if (d > h) [d, h] = [h, d];
      const datosA = E.anios.get(E.f.anio);
      if (datosA?.previoHasta) {
        if (d > 1 && d <= datosA.previoHasta) d = datosA.previoHasta + 1;
        if (h <= datosA.previoHasta) h = datosA.previoHasta + 1;
        h = Math.min(h, datosA.semanaMax);
      }
      E.f.desde = d; E.f.hasta = h;
      $('#f-sem-desde').value = d; $('#f-sem-hasta').value = h;
      actualizar();
    };
    $('#f-sem-desde').addEventListener('change', sem);
    $('#f-sem-hasta').addEventListener('change', sem);
    $('#btn-anio').addEventListener('click', () => { detenerAnimacion(); anioCompleto(); });
    $('#btn-ult4').addEventListener('click', () => { detenerAnimacion(); ultimas4(); });
    $('#btn-play').addEventListener('click', () => { cerrarFiltros(); animar(); });

    $('#f-dep').addEventListener('change', e => {
      E.f.dep = e.target.value;
      if (E.f.dep) enfocar('departamento', E.f.dep);
      else { E.mapa.fitBounds(E.capaDep.getBounds()); E.seleccion = null; }
      actualizar();
    });
    $('#f-buscar').addEventListener('change', e => {
      const v = norm(e.target.value);
      if (!v) return;
      const d = [...E.distritos.values()].find(d => norm(`${d.dist} (${d.prov}, ${d.dep})`) === v) ||
                [...E.distritos.values()].find(d => norm(d.dist) === v);
      if (!d) return;
      cerrarFiltros();
      if (esEnCurso()) { enfocar('departamento', d.depId); return; }
      if (E.f.nivel !== 'distrito') cambiarNivel('distrito');
      if (d.enMapa) enfocar('distrito', d.ubigeo); else mostrarDetalle('distrito', d.ubigeo);
    });
    $$('[data-modo]').forEach(b => b.addEventListener('click', () => {
      $$('[data-modo]').forEach(x => { x.classList.toggle('activo', x === b); x.setAttribute('aria-pressed', x === b); });
      E.f.modo = b.dataset.modo;
      pintarMapa();
    }));
    $$('[data-nivel]').forEach(b => b.addEventListener('click', () => cambiarNivel(b.dataset.nivel)));
    $('#f-criterio').addEventListener('change', e => {
      E.f.criterio = e.target.value;
      $('#reglas-casos').hidden = E.f.criterio !== 'casos';
      $('#reglas-tendencia').hidden = E.f.criterio !== 'tendencia';
      actualizar();
    });
    ['#u-amarillo', '#u-rojo', '#u-sube', '#u-minimo'].forEach(s => $(s).addEventListener('input', actualizar));

    const abrirFila = tr => {
      if (!tr) return;
      const d = E.distritos.get(tr.dataset.id);
      if (tr.dataset.n === 'distrito' && d && !d.enMapa) mostrarDetalle('distrito', tr.dataset.id);
      else enfocar(tr.dataset.n, tr.dataset.id);
      if (window.innerWidth < 1100) $('#detalle').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    $('#ranking').addEventListener('click', e => abrirFila(e.target.closest('tr[data-id]')));
    $('#ranking').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirFila(e.target.closest('tr[data-id]')); } });

    // Hoja de filtros (celular y pantallas medianas)
    $('#btn-filtros').addEventListener('click', e => { e.stopPropagation(); abrirFiltros(); });
    $('#cerrar-filtros').addEventListener('click', cerrarFiltros);
    document.addEventListener('click', e => {
      const p = $('#panel-filtros');
      if (p.classList.contains('abierto') && !p.contains(e.target) && !e.target.closest('#btn-filtros') && !e.target.closest('#burbuja')) cerrarFiltros();
    });

    // Ayuda
    $$('.ayuda').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); mostrarAyuda(b); }));
    $('#burbuja .cerrar').addEventListener('click', () => { $('#burbuja').hidden = true; });
    document.addEventListener('click', e => { if (!e.target.closest('#burbuja') && !e.target.closest('.ayuda')) $('#burbuja').hidden = true; });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#burbuja').hidden = true; cerrarFiltros(); } });

    // Foto de la ovitrampa (sección oculta por ahora)
    const img = $('#img-trampa');
    const sinFoto = () => $('#foto-trampa').classList.add('sin-foto');
    img.addEventListener('error', sinFoto);
    if (img.complete && !img.naturalWidth) sinFoto();
  }

  function cambiarNivel(n, repintar = true) {
    $$('[data-nivel]').forEach(x => { x.classList.toggle('activo', x.dataset.nivel === n); x.setAttribute('aria-pressed', x.dataset.nivel === n); });
    E.f.nivel = n;
    $('#u-amarillo').value = UMBRALES[n].amarillo;
    $('#u-rojo').value = UMBRALES[n].rojo;
    E.seleccion = null;
    $('#detalle').innerHTML = '<h2>Detalle</h2><p class="nota">Toca un lugar en el mapa o en la lista para ver su detalle.</p>';
    if (repintar) actualizar();
  }

  function detenerAnimacion() {
    if (!E.play) return;
    clearInterval(E.play); E.play = null;
    $('#btn-play').textContent = '▶ Ver cómo avanzó, semana a semana';
  }

  function animar() {
    if (E.play) { detenerAnimacion(); return; }
    const fin = semanaMaxima();
    let s = E.anios.get(E.f.anio)?.primeraSemana || 1;
    $('#btn-play').textContent = '■ Detener';
    const paso = () => {
      E.f.desde = Math.max(1, s - 3); E.f.hasta = s;
      $('#f-sem-desde').value = E.f.desde; $('#f-sem-hasta').value = E.f.hasta;
      actualizar();
      if (++s > fin) detenerAnimacion();
    };
    paso();
    E.play = setInterval(paso, 600);
  }

  // Intro del zancudo: solo la primera vez en cada visita
  try {
    if (sessionStorage.getItem('introVista')) $('#intro')?.remove();
    else { sessionStorage.setItem('introVista', '1'); setTimeout(() => $('#intro')?.remove(), 5600); }
  } catch { setTimeout(() => $('#intro')?.remove(), 5600); }
  // Tocar la intro (o pulsar una tecla) la cierra antes
  const cerrarIntro = () => {
    const i = $('#intro');
    if (!i) return;
    i.classList.add('cerrando');
    setTimeout(() => i.remove(), 380);
  };
  $('#intro')?.addEventListener('click', cerrarIntro);
  document.addEventListener('keydown', cerrarIntro, { once: true });

  // Botón «i» en la esquina de cada gráfico: muestra u oculta su explicación
  $$('.tarjeta-grafico').forEach((card, k) => {
    const lect = card.querySelector('.lectura');
    if (!lect) return;
    lect.id ||= `lectura-${k}`;
    lect.hidden = true;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'info'; b.textContent = 'i';
    b.setAttribute('aria-label', '¿Cómo leer este gráfico?');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', lect.id);
    b.title = '¿Cómo leer este gráfico?';
    b.addEventListener('click', () => {
      lect.hidden = !lect.hidden;
      b.setAttribute('aria-expanded', String(!lect.hidden));
    });
    card.prepend(b);
  });

  // Muestra la vista correcta desde el primer momento (antes de que terminen de cargar los datos)
  // Al abrir la página siempre se empieza en «Hoy»
  if (location.hash && location.hash !== '#inicio') history.replaceState(null, '', '#inicio');
  for (const s of $$('.vista')) s.hidden = s.dataset.vista !== 'inicio';
  for (const a of $$('.barra-inferior a')) if (a.dataset.ir === 'inicio') a.setAttribute('aria-current', 'page');

  iniciar().catch(err => {
    console.error(err);
    const c = $('#cargando');
    c.hidden = false;
    c.textContent = location.protocol === 'file:'
      ? 'Abre la página con un servidor local (Live Server en VS Code), no con doble clic sobre el archivo.'
      : 'No se pudieron cargar los datos. Recarga la página en unos minutos.';
    $('#ahora-resumen').textContent = 'No se pudieron cargar los datos. Recarga la página en unos minutos.';
    $('#estado-corto').textContent = 'Sin conexión';
  });
})();
