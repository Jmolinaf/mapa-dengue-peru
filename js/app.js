/* Dengue en el Perú · mapa interactivo
   Lee los resúmenes que genera scripts/actualizar-datos.mjs (data/meta.json y data/anios/AAAA.json).
   Todo corre en el navegador; no hay servidor ni datos personales. */
(() => {
  'use strict';

  // ---------- Configuración ----------
  const COLORES = { verde: '#2e9d4f', amarillo: '#e6b400', rojo: '#d6342c', gris: '#d5dad7' };
  const CALOR = ['#fff7d6', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#8c2d04'];
  const SERIE = '#257de0', SERIE_CLARA = '#b6d5f8', REFERENCIA = '#6b7570';
  const UMBRALES = { distrito: { amarillo: 10, rojo: 100 }, departamento: { amarillo: 500, rojo: 5000 } };
  const ANIOS_COMPARACION = 5;
  const NF = 3; // número de formas clínicas (sin signos, con signos, grave)

  // ---------- Estado ----------
  const E = {
    meta: null, estado: null,
    anios: new Map(),          // anio -> datos del año (cache)
    distritos: new Map(),      // ubigeo -> { ubigeo, dist, prov, dep, depId, enMapa }
    deps: new Map(),           // depId -> nombre
    f: { anio: null, desde: 1, hasta: 53, dep: '', dx: new Set([0, 1]), forma: new Set([0, 1, 2]), modo: 'semaforo', nivel: 'distrito', criterio: 'casos' },
    calc: null, max: 0,
    mapa: null, capaDist: null, capaDep: null,
    graf: null, grafAnios: null, mini: null, play: null, seleccion: null
  };

  // ---------- Utilidades ----------
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').trim();
  const fmt = n => Math.round(Number(n || 0)).toLocaleString('es-PE');
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const titulo = s => String(s ?? '').toLowerCase().replace(/(^|[\s(-])\p{L}/gu, m => m.toUpperCase());
  const fecha = iso => { const d = new Date(iso); return isNaN(d) ? null : d.toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' }); };
  const fechaHora = iso => { const d = new Date(iso); return isNaN(d) ? null : d.toLocaleString('es-PE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  const mesDeSemana = (anio, s) => new Date(Date.UTC(anio, 0, 1 + (s - 1) * 7 + 3)).toLocaleString('es-PE', { month: 'long', timeZone: 'UTC' }).toLowerCase();
  const enlaceSeguro = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)gob\.pe$/.test(x.hostname) ? x.href : null; } catch { return null; } };
  const nombreDep = id => titulo(E.deps.get(id) || id);

  async function leerJSON(url, opcional = false) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) { if (opcional) return null; throw new Error(`No se pudo leer ${url} (${r.status})`); }
    return r.json();
  }

  // ---------- Inicio ----------
  async function iniciar() {
    crearMapa();
    const [meta, estado, actual, gDist, gDep] = await Promise.all([
      leerJSON('data/meta.json'),
      leerJSON('data/estado.json', true).catch(() => null),
      leerJSON('data/actual.json', true).catch(() => null),
      leerJSON('data/peru_distrital_simple.geojson'),
      leerJSON('data/peru_departamental_simple.geojson')
    ]);
    E.meta = meta; E.estado = estado; E.actual = actual && actual.peru ? actual : null;
    mostrarEstado();
    indexarGeo(gDist, gDep);
    try { if (E.actual) pintarAhora(gDep); } catch (e) { console.error('Sección del año en curso:', e); }
    E.capaDist = L.geoJSON(gDist, { style: estilo('distrito'), onEachFeature: eventos('distrito') });
    E.capaDep = L.geoJSON(gDep, { style: estilo('departamento'), onEachFeature: eventos('departamento') });
    E.capaDist.addTo(E.mapa);
    E.mapa.fitBounds(E.capaDep.getBounds());
    llenarSelectores();
    conectarControles();
    await elegirAnio(meta.ultimoAnio);
    $('#cargando').hidden = true;
    pintarHistoria();
    // En segundo plano: años anteriores para comparar
    precargarComparacion(meta.ultimoAnio).then(() => { pintarCurva(); pintarResumen(); });
  }

  function crearMapa() {
    E.mapa = L.map('mapa', { zoomSnap: 0.25, preferCanvas: true, scrollWheelZoom: false }).setView([-9.2, -75], 5);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      maxZoom: 18, className: 'mapa-base'
    }).addTo(E.mapa);
    // La rueda del mouse solo hace zoom después de hacer clic en el mapa (para no atrapar el scroll de la página)
    E.mapa.on('click', () => E.mapa.scrollWheelZoom.enable());
    E.mapa.on('mouseout', () => E.mapa.scrollWheelZoom.disable());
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

  function llenarSelectores() {
    const selA = $('#f-anio');
    [...E.meta.anios].reverse().forEach(a => selA.add(new Option(a.anio, a.anio)));
    const selDep = $('#f-dep');
    [...E.deps.entries()].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, nom]) => selDep.add(new Option(titulo(nom), id)));
    const dl = $('#lista-distritos');
    const ops = [...E.distritos.values()].map(d => `${titulo(d.dist)} (${titulo(d.prov)}, ${titulo(d.dep)})`).sort();
    dl.replaceChildren(...ops.map(v => { const o = document.createElement('option'); o.value = v; return o; }));

    const casillas = (contenedor, nombres, clave) => {
      nombres.forEach((n, i) => {
        const lab = document.createElement('label');
        const inp = document.createElement('input');
        inp.type = 'checkbox'; inp.value = i; inp.checked = true;
        inp.addEventListener('change', () => {
          const marcados = [...contenedor.querySelectorAll('input:checked')].map(x => +x.value);
          if (!marcados.length) { inp.checked = true; return; } // al menos una opción
          E.f[clave] = new Set(marcados);
          actualizar();
        });
        lab.append(inp, ' ' + n);
        contenedor.append(lab);
      });
    };
    casillas($('#f-dx'), E.meta.categorias.dx, 'dx');
    casillas($('#f-forma'), E.meta.categorias.formas, 'forma');
  }

  // ---------- Estado de los datos ----------
  function mostrarEstado() {
    const m = E.meta;
    const partes = [`Datos oficiales del MINSA hasta la <b>semana ${m.ultimaSemana} de ${m.ultimoAnio}</b>`];
    if (m.fuente?.modificado) partes.push(`el MINSA actualizó su archivo el ${esc(fecha(m.fuente.modificado))}`);
    if (E.estado?.revisado) {
      partes.push(`última revisión automática: ${esc(fechaHora(E.estado.revisado))}`);
      if (E.estado.resultado === 'failure') $('.punto-vivo').classList.add('error');
    }
    $('#estado-texto').innerHTML = partes.join(' · ');
    $('#pie-actualizacion').textContent = `Datos procesados: ${fmt(m.validas)} casos notificados de ${m.anios[0].anio} a ${m.ultimoAnio}.` +
      (m.actualizado ? ` Último cambio en los datos de esta página: ${fecha(m.actualizado)}.` : '');

    const hoy = new Date().getFullYear();
    if (m.ultimoAnio < hoy) {
      const aviso = $('#aviso-desfase');
      const A = E.actual;
      if (A && A.anio > m.ultimoAnio) {
        aviso.innerHTML = `<b>Situación ${A.anio}:</b> los casos de este año (hasta la semana ${A.semana}) vienen del informe semanal del CDC-MINSA y se ven <a href="#ahora">por departamento</a>. ` +
          `El detalle por distrito llega hasta ${m.ultimoAnio}, porque el MINSA aún no publica ${A.anio} en datos abiertos; la página se pondrá al día sola cuando lo haga.`;
      } else {
        const sala = m.sala && enlaceSeguro(m.sala.url);
        aviso.innerHTML = `<b>Importante:</b> el MINSA todavía no publica en datos abiertos los casos de ${hoy}; esta página muestra hasta ${m.ultimoAnio} y se pondrá al día sola cuando lo haga.` +
          (sala ? ` Para ver la situación de esta semana, revisa el <a href="${esc(sala)}" target="_blank" rel="noopener noreferrer">informe oficial del CDC de la semana ${esc(m.sala.semana)} de ${esc(m.sala.anio)} (PDF)</a>.` : '');
      }
      aviso.hidden = false;
    }
  }

  // ---------- Año en curso (informe semanal del CDC, por departamento) ----------
  const suma = (arr, desde, hasta) => arr.slice(Math.max(0, desde), Math.max(0, hasta)).reduce((a, b) => a + b, 0);

  function pintarAhora(gDep) {
    const A = E.actual;
    const n = A.semanas.length;
    // La última semana del informe siempre está incompleta (llegan notificaciones atrasadas): no se usa para la tendencia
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
    const semRec = hayTend ? `${A.semanas[fin - 4]} a ${A.semanas[fin - 1]}` : `${A.semanas[0]} a ${A.semanas[Math.max(0, fin - 1)]}`;
    E.ahora = { deps, peru, fin, semRec, sel: null };

    $('#ahora').hidden = false;
    $('#ahora-etiqueta').textContent = `Ahora · ${A.anio} hasta la semana ${A.semana}`;
    $('#ahora-titulo').textContent = `¿Cómo va el dengue en ${A.anio}?`;

    // Indicadores
    $('#a-casos').textContent = fmt(peru.total);
    $('#a-casos-l').textContent = `Casos en ${A.anio} hasta la semana ${A.semana}`;
    const ant = A.anioAnterior;
    if (ant?.casosMismaSemana) {
      const r = peru.total / ant.casosMismaSemana;
      $('#a-veces').textContent = r >= 1.5 ? `${r.toLocaleString('es-PE', { maximumFractionDigits: 1 })} veces` : `${r >= 1 ? '+' : ''}${Math.round((r - 1) * 100)} %`;
      $('#a-veces').className = 'kpi-v ' + (r > 1 ? 'sube' : 'baja');
      $('#a-veces-l').textContent = `que en ${ant.anio} a la misma semana (${fmt(ant.casosMismaSemana)} casos)`;
    }
    if (A.defunciones != null) {
      $('#a-def').textContent = fmt(A.defunciones);
      $('#a-def-l').textContent = A.defuncionesConfirmadas != null
        ? `Fallecidos: ${fmt(A.defuncionesConfirmadas)} confirmados por dengue y ${fmt(A.defuncionesInvestigacion)} en investigación`
        : 'Fallecidos por dengue';
    }
    let iPico = 0; peru.semanas.forEach((v, i) => { if (v > peru.semanas[iPico]) iPico = i; });
    $('#a-ultima').textContent = fmt(peru.semanas[iPico]);
    $('#a-ultima-l').textContent = `Casos en la semana ${A.semanas[iPico]}, la más alta del año hasta ahora`;
    const kt = $('#a-tend');
    kt.textContent = textoVariacion(peru.t.v);
    kt.className = 'kpi-v ' + (peru.t.v > 0 ? 'sube' : peru.t.v < 0 ? 'baja' : '');

    // Resumen en palabras
    const orden = [...deps.values()].sort((a, b) => b.total - a.total);
    const crecen = [...deps.values()].filter(d => d.t.rec >= 200 && d.t.v !== null && isFinite(d.t.v)).sort((a, b) => b.t.v - a.t.v);
    let txt = `Hasta la semana ${A.semana} de ${A.anio} se notificaron <b>${fmt(peru.total)} casos de dengue</b> en el Perú`;
    if (ant?.casosMismaSemana) {
      const r = peru.total / ant.casosMismaSemana;
      txt += r >= 1.5 ? `, <b>${r.toLocaleString('es-PE', { maximumFractionDigits: 1 })} veces más</b> que a la misma fecha de ${ant.anio}` : `, frente a ${fmt(ant.casosMismaSemana)} a la misma fecha de ${ant.anio}`;
    }
    txt += A.defunciones != null ? `, y <b>${fmt(A.defunciones)} fallecidos</b>.` : '.';
    if (orden.length >= 3) txt += ` Los departamentos con más casos son <b>${esc(orden[0].nombre)}</b> (${fmt(orden[0].total)}), ${esc(orden[1].nombre)} (${fmt(orden[1].total)}) y ${esc(orden[2].nombre)} (${fmt(orden[2].total)}).`;
    if (hayTend && peru.t.v !== null) {
      txt += ` En las últimas 4 semanas completas (${semRec}) hubo ${fmt(peru.t.rec)} casos, <b>${Math.abs(Math.round(peru.t.v))} % ${peru.t.v >= 0 ? 'más' : 'menos'}</b> que en las 4 anteriores: ` +
        (peru.t.v > 10 ? 'el brote <b>sigue creciendo</b>.' : peru.t.v < -10 ? 'el brote <b>empieza a bajar</b>.' : 'los casos se mantienen.');
      if (crecen.length && crecen[0].t.v > 20) txt += ` Donde más rápido suben: ${crecen.slice(0, 3).map(d => `${esc(d.nombre)} (+${Math.round(d.t.v)} %)`).join(', ')}.`;
    }
    $('#ahora-resumen').innerHTML = txt;

    // Mapa por departamento: color según los casos de las últimas 4 semanas completas
    const maxRec = Math.max(1, ...[...deps.values()].map(d => d.t.rec));
    const mapa = L.map('mapa-ahora', { zoomSnap: 0.25, preferCanvas: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      maxZoom: 12, className: 'mapa-base'
    }).addTo(mapa);
    mapa.on('click', () => mapa.scrollWheelZoom.enable());
    mapa.on('mouseout', () => mapa.scrollWheelZoom.disable());
    const capa = L.geoJSON(gDep, {
      style: f => {
        const d = deps.get(f.properties.FIRST_IDDP);
        return { fillColor: colorCalor(d && d.t.rec, maxRec) || '#f2f4f3', fillOpacity: d && d.t.rec ? 0.85 : 0.5, color: '#5d6763', weight: 1 };
      },
      onEachFeature: (f, l) => {
        l.bindTooltip(() => {
          const d = deps.get(f.properties.FIRST_IDDP);
          if (!d) return `<b>${esc(titulo(f.properties.NOMBDEP))}</b><br>Sin casos reportados en ${A.anio}`;
          return `<b>${esc(d.nombre)}</b><br>${fmt(d.total)} casos en ${A.anio}<br>${fmt(d.t.rec)} en las semanas ${semRec}` +
            (d.t.v !== null ? `<br>Tendencia: ${textoVariacion(d.t.v)}` : '');
        }, { sticky: true, className: 'tip' });
        l.on({
          mouseover: e => { e.target.setStyle({ weight: 2.5, color: '#1c2321' }); e.target.bringToFront(); },
          mouseout: e => capa.resetStyle(e.target),
          click: () => seleccionarAhora(f.properties.FIRST_IDDP)
        });
      }
    }).addTo(mapa);
    mapa.fitBounds(capa.getBounds());
    $('#leyenda-ahora').innerHTML = `<b>Casos en las semanas ${semRec}</b>
      <div class="barra-calor" style="background:linear-gradient(90deg,${CALOR.join(',')})"></div>
      <div class="extremos"><span>Pocos</span><span>${fmt(maxRec)}</span></div>
      <div class="it"><i style="background:#f2f4f3"></i> Sin casos</div>`;

    // Tabla
    $('#ahora-tabla').innerHTML = orden.map(d => {
      const cls = d.t.v > 0 ? 'sube' : d.t.v < 0 ? 'baja' : '';
      return `<tr data-id="${esc(d.id)}" tabindex="0"><td>${esc(d.nombre)}</td><td>${fmt(d.total)}</td><td>${fmt(d.t.rec)}</td><td class="${cls}">${textoVariacion(d.t.v)}</td></tr>`;
    }).join('');
    const abrir = tr => tr && seleccionarAhora(tr.dataset.id);
    $('#ahora-tabla').addEventListener('click', e => abrir(e.target.closest('tr[data-id]')));
    $('#ahora-tabla').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(e.target.closest('tr[data-id]')); } });
    $('#ahora-todo').addEventListener('click', () => seleccionarAhora(null));

    const fuente = enlaceSeguro(A.fuente);
    $('#ahora-fuente').innerHTML = `Fuente: informe semanal (sala situacional) de dengue del CDC-MINSA, semana ${A.semana} de ${A.anio}` +
      (fuente ? ` · <a href="${esc(fuente)}" target="_blank" rel="noopener noreferrer">ver el PDF oficial</a>` : '') +
      `. Se lee automáticamente cada semana y solo se publica si los totales por departamento cuadran con el total del Perú.`;
    seleccionarAhora(null);
  }

  function seleccionarAhora(id) {
    const A = E.actual, Z = E.ahora;
    const d = id ? Z.deps.get(id) : null;
    if (id && !d) return;
    Z.sel = id;
    const serie = d || Z.peru;
    const lugar = d ? d.nombre : 'todo el Perú';
    $('#ahora-curva-titulo').textContent = `Casos por semana en ${A.anio} · ${lugar}`;
    $('#ahora-todo').hidden = !d;
    $$('#ahora-tabla tr').forEach(tr => tr.classList.toggle('activa', tr.dataset.id === id));

    const n = A.semanas.length;
    let txt = `Cada barra es una semana. La última (semana ${A.semanas[n - 1]}, en gris claro) casi siempre se ve más baja porque <b>todavía llegan notificaciones atrasadas</b>; no significa que el brote esté bajando.`;
    if (serie.previo) txt += ` Antes de la semana ${A.semanas[0]} ya se habían notificado ${fmt(serie.previo)} casos.`;
    if (serie.t.v !== null) txt += ` En ${esc(lugar)}, las últimas 4 semanas completas tuvieron ${fmt(serie.t.rec)} casos (${textoVariacion(serie.t.v)} frente a las 4 anteriores).`;
    $('#ahora-curva-explica').innerHTML = txt;

    const colores = A.semanas.map((_, i) => i === n - 1 ? SERIE_CLARA : SERIE);
    if (!E.grafAhora) {
      E.grafAhora = new Chart($('#g-ahora'), {
        type: 'bar',
        data: { labels: A.semanas, datasets: [{ label: 'Casos', data: serie.semanas, backgroundColor: colores, borderRadius: 3 }] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
          plugins: { legend: { display: false }, tooltip: { callbacks: {
            title: i => `Semana ${i[0].label} (${mesDeSemana(A.anio, +i[0].label)})`,
            label: i => `${fmt(i.raw)} casos${i.dataIndex === n - 1 ? ' (semana incompleta)' : ''}`
          } } },
          scales: { x: { grid: { display: false }, title: { display: true, text: 'Semana epidemiológica' } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#eef1ef' }, border: { display: false } } }
        }
      });
    } else {
      E.grafAhora.data.datasets[0].data = serie.semanas;
      E.grafAhora.update();
    }
  }

  // ---------- Datos por año ----------
  async function cargarAnio(anio) {
    if (E.anios.has(anio)) return E.anios.get(anio);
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
    anioCompleto(false);
    actualizar();
    pintarResumen();
    if (E.grafAnios) pintarHistoria();
    precargarComparacion(anio).then(() => { if (E.f.anio === anio) { pintarCurva(); pintarResumen(); } });
  }

  const pasaFiltro = c => E.f.dx.has(Math.floor(c / NF)) && E.f.forma.has(c % NF);
  const semanaMaxima = () => E.anios.get(E.f.anio)?.semanaMax || 52;

  // ---------- Cálculo ----------
  function calcular() {
    const f = E.f, datos = E.anios.get(f.anio);
    const dist = new Map(), dep = new Map();
    const curva = new Array(54).fill(0);
    let graves = 0;
    const nuevo = () => ({ casos: 0, rec: 0, prev: 0, sem: new Array(54).fill(0) });
    const r0 = f.hasta - 3, p0 = f.hasta - 7;
    for (const [ub, arr] of Object.entries(datos?.d || {})) {
      const depId = ub.slice(0, 2);
      let a = null, b = null;
      for (let i = 0; i < arr.length; i += 3) {
        const s = arr[i], c = arr[i + 1], n = arr[i + 2];
        if (!pasaFiltro(c)) continue;
        if (!a) { a = dist.get(ub) || nuevo(); dist.set(ub, a); b = dep.get(depId) || nuevo(); dep.set(depId, b); }
        a.sem[s] += n; b.sem[s] += n;
        const dentro = s >= f.desde && s <= f.hasta;
        if (!f.dep || depId === f.dep) {
          curva[s] += n;
          if (dentro && c % NF >= 1) graves += n;
        }
        if (dentro) { a.casos += n; b.casos += n; }
        if (s >= r0 && s <= f.hasta) { a.rec += n; b.rec += n; }
        if (s >= p0 && s < r0) { a.prev += n; b.prev += n; }
      }
    }
    E.calc = { dist, dep, curva, graves };
  }

  // Curva semanal de un año con los filtros actuales (para comparar)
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
    const suma = new Array(54).fill(0);
    for (const a of previos) curvaDe(a).forEach((v, i) => { suma[i] += v; });
    return { valores: suma.map(v => v / previos.length), desde: previos[0], hasta: previos[previos.length - 1], n: previos.length };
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

  // ---------- Mapa ----------
  function datoDe(nivel, p) {
    if (!E.calc) return null;
    return nivel === 'distrito' ? E.calc.dist.get(p.IDDIST) : E.calc.dep.get(p.FIRST_IDDP);
  }

  function estilo(nivel) {
    return feat => {
      const x = datoDe(nivel, feat.properties);
      const fuera = E.f.dep && nivel === 'distrito' && feat.properties.IDDPTO !== E.f.dep;
      const fill = E.f.modo === 'calor' ? (colorCalor(x && x.casos, E.max) || '#f2f4f3') : COLORES[semaforo(x, nivel)];
      return {
        fillColor: fill, fillOpacity: fuera ? 0.2 : (x && x.casos ? 0.85 : 0.45),
        color: nivel === 'distrito' ? '#ffffff' : '#7a8580', weight: nivel === 'distrito' ? 0.4 : 1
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
        return `<b>${nom}</b><br>${fmt(x ? x.casos : 0)} casos (SE ${E.f.desde}–${E.f.hasta})<br><span class="punto" style="background:${COLORES[s]}"></span> ${NOMBRE_SEMAFORO[s]}`;
      }, { sticky: true, className: 'tip' });
      capa.on({
        mouseover: e => { e.target.setStyle({ weight: 2.5, color: '#1c2321' }); e.target.bringToFront(); },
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
    if (E.f.modo === 'calor') {
      caja.innerHTML = `<b>Casos en el período</b>
        <div class="barra-calor" style="background:linear-gradient(90deg,${CALOR.join(',')})"></div>
        <div class="extremos"><span>Pocos</span><span>${fmt(E.max)}</span></div>
        <div class="it"><i style="background:#f2f4f3"></i> Sin casos</div>`;
      return;
    }
    let txt;
    if (E.f.criterio === 'tendencia') {
      txt = { rojo: `Sube más de ${+$('#u-sube').value || 0} %`, amarillo: 'Sube un poco', verde: 'Baja o se mantiene' };
    } else {
      const am = +$('#u-amarillo').value, ro = +$('#u-rojo').value;
      txt = { rojo: `${fmt(ro)} casos o más`, amarillo: `${fmt(am)} a ${fmt(ro - 1)} casos`, verde: `1 a ${fmt(am - 1)} casos` };
    }
    caja.innerHTML = `<b>Semáforo por ${E.f.nivel}</b>` +
      ['rojo', 'amarillo', 'verde'].map(c => `<div class="it"><i style="background:${COLORES[c]}"></i>${NOMBRE_SEMAFORO[c]}: ${txt[c]}</div>`).join('') +
      `<div class="it"><i style="background:${COLORES.gris}"></i>Sin casos</div>`;
  }

  // ---------- Indicadores ----------
  function pintarKPIs() {
    let total = 0, conCasos = 0, rojos = 0, rec = 0, prev = 0;
    for (const [u, x] of E.calc.dist) {
      if (E.f.dep && u.slice(0, 2) !== E.f.dep) continue;
      total += x.casos; rec += x.rec; prev += x.prev;
      if (x.casos > 0) conCasos++;
      if (semaforo(x, 'distrito') === 'rojo') rojos++;
    }
    $('#k-total').textContent = fmt(total);
    $('#k-dist').textContent = fmt(conCasos);
    $('#k-rojo').textContent = fmt(rojos);
    $('#k-grave').textContent = fmt(E.calc.graves);
    $('#k-grave-pct').textContent = total ? ` (${pct(E.calc.graves, total)} % del total)` : '';
    const v = variacion({ rec, prev });
    const k = $('#k-tend');
    k.textContent = textoVariacion(v);
    k.style.color = v === null ? '' : v > 0 ? 'var(--rojo)' : 'var(--verde)';
  }

  // ---------- Curva semanal ----------
  function pintarCurva() {
    const c = E.calc.curva, max = Math.max(semanaMaxima(), E.f.hasta);
    const prom = promedioPrevio();
    const etiquetas = [], datos = [], colores = [], ref = [];
    for (let s = 1; s <= max; s++) {
      etiquetas.push(s); datos.push(c[s]);
      colores.push(s >= E.f.desde && s <= E.f.hasta ? SERIE : SERIE_CLARA);
      ref.push(prom ? Math.round(prom.valores[s] * 10) / 10 : null);
    }
    const lugar = E.f.dep ? nombreDep(E.f.dep) : 'todo el Perú';
    $('#titulo-curva').textContent = `Casos por semana en ${E.f.anio} · ${lugar}`;

    // Explicación en palabras
    let pico = 0; for (let s = 1; s <= max; s++) if (c[s] > (c[pico] || 0)) pico = s;
    let txt = `Cada barra es una semana del año. Las barras <b>más oscuras</b> son el período que estás viendo (semanas ${E.f.desde} a ${E.f.hasta}).`;
    if (pico) txt += ` La semana con más casos fue la <b>${pico}</b> (${esc(mesDeSemana(E.f.anio, pico))}), con ${fmt(c[pico])}.`;
    if (prom) {
      const totalAnio = c.reduce((a, b) => a + b, 0), totalProm = prom.valores.reduce((a, b) => a + b, 0);
      const v = totalProm ? (totalAnio - totalProm) / totalProm * 100 : null;
      txt += ` La <b>línea gris</b> es el promedio de ${prom.n === 1 ? prom.desde : `${prom.desde} a ${prom.hasta}`}: cuando las barras la superan, hubo más casos de lo habitual.`;
      if (v !== null && isFinite(v)) txt += ` En total, ${E.f.anio} tuvo <b>${Math.abs(Math.round(v))} % ${v >= 0 ? 'más' : 'menos'}</b> casos que ese promedio.`;
    }
    $('#explica-curva').innerHTML = txt;

    const nombreProm = prom ? `Promedio ${prom.n === 1 ? prom.desde : `${prom.desde}–${prom.hasta}`}` : '';
    const sets = [
      { type: 'bar', label: `Casos ${E.f.anio}`, data: datos, backgroundColor: colores, borderRadius: 3, order: 2 },
      { type: 'line', label: nombreProm, data: ref, borderColor: REFERENCIA, borderWidth: 2, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 4, tension: .3, order: 1, hidden: !prom }
    ];
    if (!E.graf) {
      E.graf = new Chart($('#g-semanas'), {
        data: { labels: etiquetas, datasets: sets },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: true, position: 'top', align: 'end', labels: { boxWidth: 12, filter: i => i.text && !(i.datasetIndex === 1 && !promedioPrevio()) } },
            tooltip: { callbacks: { title: i => `Semana ${i[0].label} (${mesDeSemana(E.f.anio, +i[0].label)})`, label: i => i.raw == null ? null : `${i.dataset.label}: ${fmt(i.raw)} casos` } }
          },
          scales: {
            x: { grid: { display: false }, title: { display: true, text: 'Semana epidemiológica' }, ticks: { maxTicksLimit: 18 } },
            y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#eef1ef' }, border: { display: false } }
          },
          onClick: (_, el) => {
            if (!el.length) return;
            detenerAnimacion();
            const s = el[0].index + 1;
            E.f.desde = E.f.hasta = s;
            $('#f-sem-desde').value = s; $('#f-sem-hasta').value = s;
            actualizar();
          }
        }
      });
    } else {
      E.graf.data.labels = etiquetas;
      E.graf.data.datasets[0].data = datos;
      E.graf.data.datasets[0].label = sets[0].label;
      E.graf.data.datasets[0].backgroundColor = colores;
      Object.assign(E.graf.data.datasets[1], { data: ref, label: nombreProm, hidden: !prom });
      E.graf.update();
    }
  }

  // ---------- Ranking ----------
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
    $('#titulo-ranking').textContent = `${E.f.nivel === 'distrito' ? 'Distritos' : 'Departamentos'} con más casos`;
    $('#ranking').innerHTML = filas.slice(0, 30).map((r, i) => {
      const s = semaforo(r.x, r.n);
      return `<tr data-id="${esc(r.id)}" data-n="${r.n}" tabindex="0"><td>${i + 1}</td><td>${esc(r.nom)}${r.sub ? `<br><small class="nota">${esc(r.sub)}</small>` : ''}</td>
       <td>${fmt(r.x.casos)}</td><td><span class="punto" style="background:${COLORES[s]}" title="${NOMBRE_SEMAFORO[s]}"></span><span class="vh">${NOMBRE_SEMAFORO[s]}</span></td></tr>`;
    }).join('') || '<tr><td colspan="4" class="nota">Sin casos con estos filtros.</td></tr>';
  }

  // ---------- Detalle de un lugar ----------
  function mostrarDetalle(nivel, id) {
    E.seleccion = { nivel, id };
    if (!E.calc) return;
    const x = (nivel === 'distrito' ? E.calc.dist.get(id) : E.calc.dep.get(id)) || { casos: 0, rec: 0, prev: 0, sem: new Array(54).fill(0) };
    let nombre, ruta;
    if (nivel === 'distrito') {
      const d = E.distritos.get(id);
      nombre = d ? titulo(d.dist) : `Ubigeo ${id}`;
      ruta = d ? `${titulo(d.prov)}, ${titulo(d.dep)} · Ubigeo ${id}` : '';
    } else { nombre = nombreDep(id); ruta = 'Departamento'; }
    const s = semaforo(x, nivel), v = variacion(x);

    let frase = `Entre las semanas ${E.f.desde} y ${E.f.hasta} de ${E.f.anio} se notificaron <b>${fmt(x.casos)}</b> casos.`;
    if (x.rec || x.prev) {
      frase += ` En las últimas 4 semanas del período hubo ${fmt(x.rec)}`;
      frase += v === Infinity ? ', cuando en las 4 anteriores no hubo ninguno.' :
        v > 0 ? `, <b>más</b> que en las 4 anteriores (${fmt(x.prev)}).` :
        v < 0 ? `, <b>menos</b> que en las 4 anteriores (${fmt(x.prev)}).` : ', igual que en las 4 anteriores.';
    }
    $('#detalle').innerHTML = `
      <h2>Detalle</h2>
      <div class="lugar">${esc(nombre)}</div><div class="ruta">${esc(ruta)}</div>
      <p><span class="chip ${s}">${NOMBRE_SEMAFORO[s]}</span></p>
      <p class="frase">${frase}</p>
      <div class="cifras">
        <div><b>${fmt(x.casos)}</b><span>Casos SE ${E.f.desde} a ${E.f.hasta}</span></div>
        <div><b>${textoVariacion(v)}</b><span>Cambio en 4 semanas</span></div>
      </div>
      <div class="mini"><canvas id="g-mini" role="img" aria-label="Casos por semana en ${esc(nombre)}"></canvas></div>`;
    if (E.mini) E.mini.destroy();
    const hasta = Math.max(semanaMaxima(), E.f.hasta);
    E.mini = new Chart($('#g-mini'), {
      type: 'line',
      data: {
        labels: Array.from({ length: hasta }, (_, i) => i + 1),
        datasets: [{ data: x.sem.slice(1, hasta + 1), borderColor: SERIE, borderWidth: 2, backgroundColor: 'rgba(37,125,224,.12)', fill: true, pointRadius: 0, pointHoverRadius: 4, tension: .3 }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => `Semana ${i[0].label}`, label: i => `${fmt(i.raw)} casos` } } },
        scales: { x: { ticks: { maxTicksLimit: 6 }, grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0, maxTicksLimit: 4 }, border: { display: false } } }
      }
    });
  }

  function enfocar(nivel, id) {
    const capa = nivel === 'distrito' ? E.capaDist : E.capaDep;
    capa.eachLayer(l => {
      const p = l.feature.properties;
      if ((nivel === 'distrito' ? p.IDDIST : p.FIRST_IDDP) === id) {
        E.mapa.fitBounds(l.getBounds(), { maxZoom: nivel === 'distrito' ? 11 : 8, padding: [20, 20] });
        l.setStyle({ weight: 3, color: '#1c2321' });
        setTimeout(() => capa.resetStyle(l), 1500);
      }
    });
    mostrarDetalle(nivel, id);
  }

  // ---------- Resumen en palabras (arriba de la página) ----------
  function totalesAnio(anio) {
    const datos = E.anios.get(anio);
    if (!datos) return null;
    const porDep = new Map(), sem = new Array(54).fill(0);
    let total = 0;
    for (const [ub, arr] of Object.entries(datos.d)) {
      const dep = ub.slice(0, 2);
      for (let i = 0; i < arr.length; i += 3) { total += arr[i + 2]; sem[arr[i]] += arr[i + 2]; porDep.set(dep, (porDep.get(dep) || 0) + arr[i + 2]); }
    }
    return { total, porDep, sem, semanaMax: datos.semanaMax };
  }

  function pintarResumen() {
    const a = E.f.anio, t = totalesAnio(a);
    if (!t) return;
    const ultimo = a === E.meta.ultimoAnio;
    $('#intro-etiqueta').textContent = `Resumen ${a}`;
    const [depTop, nTop] = [...t.porDep].sort((x, y) => y[1] - x[1])[0] || [];
    let pico = 1; for (let s = 1; s < 54; s++) if (t.sem[s] > t.sem[pico]) pico = s;
    let txt = `En ${a} se notificaron <b>${fmt(t.total)} casos de dengue</b> en el Perú`;
    txt += ultimo && t.semanaMax < 52 ? ` (hasta la semana ${t.semanaMax}).` : '.';
    if (depTop) txt += ` <b>${esc(nombreDep(depTop))}</b> fue el departamento con más casos: ${fmt(nTop)}, el ${pct(nTop, t.total)} % del país.`;
    txt += ` El peor momento fue la semana ${pico}, en ${esc(mesDeSemana(a, pico))}, con ${fmt(t.sem[pico])} casos.`;
    const ant = E.meta.anios.find(x => x.anio === a - 1);
    if (ant && ant.casos) {
      const v = (t.total - ant.casos) / ant.casos * 100;
      txt += ` Frente a ${a - 1}, los casos ${v >= 0 ? 'subieron' : 'bajaron'} un <b>${Math.abs(Math.round(v))} %</b>.`;
    }
    $('#resumen').innerHTML = txt;
  }

  // ---------- Historia: casos por año ----------
  function pintarHistoria() {
    const anios = E.meta.anios;
    const orden = [...anios].sort((a, b) => b.casos - a.casos);
    const primero = anios[0], ult = anios[anios.length - 1];
    $('#explica-historia').innerHTML =
      `Desde ${primero.anio}, el MINSA registra <b>${fmt(E.meta.validas)} casos</b> en sus datos abiertos. ` +
      `Los años con más casos fueron <b>${orden[0].anio}</b> (${fmt(orden[0].casos)}) y <b>${orden[1].anio}</b> (${fmt(orden[1].casos)}). ` +
      `Los grandes brotes suelen coincidir con lluvias y calor intensos en la costa norte y la selva, como el Niño costero de 2017 y 2023. ` +
      `La barra azul fuerte es el año que estás viendo en el mapa.` +
      (ult.semanaMax < 52 ? ` ${ult.anio} solo tiene datos hasta la semana ${ult.semanaMax}.` : '');
    const colores = anios.map(a => a.anio === E.f.anio ? SERIE : SERIE_CLARA);
    if (E.grafAnios) {
      E.grafAnios.data.datasets[0].backgroundColor = colores;
      E.grafAnios.update();
      return;
    }
    E.grafAnios = new Chart($('#g-anios'), {
      type: 'bar',
      data: { labels: anios.map(a => a.anio), datasets: [{ label: 'Casos', data: anios.map(a => a.casos), backgroundColor: colores, borderRadius: 3 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => `Año ${i[0].label}`, label: i => `${fmt(i.raw)} casos` } } },
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { callback: v => fmt(v) }, grid: { color: '#eef1ef' }, border: { display: false } } },
        onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : 'default'; },
        onClick: (_, el) => {
          if (!el.length) return;
          elegirAnio(anios[el[0].index].anio).then(() => $('#tablero').scrollIntoView());
        }
      }
    });
  }

  // ---------- Perfil: quiénes se enferman ----------
  function pintarPerfil() {
    const datos = E.anios.get(E.f.anio);
    if (!datos) return;
    const m = E.meta;
    // perfil[dep][categoria] = [mujeres, hombres, edad0..edad4]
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
        <div class="barra-fila"><span>${esc(n)}</span><span class="valor">${fmt(valores[i])} · ${pct(valores[i], total)} %</span>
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
    $('#explica-quienes').innerHTML = base.n ? (
      `De cada 100 casos, <b>${pct(base.sexo[0], base.n)} fueron mujeres</b> y ${pct(base.sexo[1], base.n)} hombres. ` +
      `El grupo con más casos fue el de <b>${esc(m.edades[gTop])}</b> (${pct(base.edad[gTop], base.n)} %). ` +
      `<b>${pct(g.forma[1] + g.forma[2], totF)} de cada 100</b> tuvieron signos de alarma o fueron graves: ` +
      `por eso es clave reconocer los signos de alarma a tiempo. Estas cifras cuentan todo el año, con los filtros de diagnóstico y gravedad que elegiste.`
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
    const h = semanaMaxima();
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
    b.style.top = Math.min(window.innerHeight - b.offsetHeight - 8, r.bottom + 6) + 'px';
    b.querySelector('.cerrar').focus();
  }

  // ---------- Controles ----------
  function conectarControles() {
    $('#f-anio').addEventListener('change', e => elegirAnio(+e.target.value));
    const sem = () => {
      detenerAnimacion();
      let d = Math.min(53, Math.max(1, +$('#f-sem-desde').value || 1));
      let h = Math.min(53, Math.max(1, +$('#f-sem-hasta').value || 53));
      if (d > h) [d, h] = [h, d];
      E.f.desde = d; E.f.hasta = h;
      $('#f-sem-desde').value = d; $('#f-sem-hasta').value = h;
      actualizar();
    };
    $('#f-sem-desde').addEventListener('change', sem);
    $('#f-sem-hasta').addEventListener('change', sem);
    $('#btn-anio').addEventListener('click', () => { detenerAnimacion(); anioCompleto(); });
    $('#btn-ult4').addEventListener('click', () => { detenerAnimacion(); ultimas4(); });
    $('#btn-play').addEventListener('click', animar);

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
    };
    $('#ranking').addEventListener('click', e => abrirFila(e.target.closest('tr[data-id]')));
    $('#ranking').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirFila(e.target.closest('tr[data-id]')); } });

    // Ayuda
    $$('.ayuda').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); mostrarAyuda(b); }));
    $('#burbuja .cerrar').addEventListener('click', () => { $('#burbuja').hidden = true; });
    document.addEventListener('click', e => { if (!e.target.closest('#burbuja')) $('#burbuja').hidden = true; });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#burbuja').hidden = true; });

    // Foto de la ovitrampa (opcional)
    const img = $('#img-trampa');
    const sinFoto = () => $('#foto-trampa').classList.add('sin-foto');
    img.addEventListener('error', sinFoto);
    if (img.complete && !img.naturalWidth) sinFoto();
  }

  function cambiarNivel(n) {
    $$('[data-nivel]').forEach(x => { x.classList.toggle('activo', x.dataset.nivel === n); x.setAttribute('aria-pressed', x.dataset.nivel === n); });
    E.f.nivel = n;
    $('#u-amarillo').value = UMBRALES[n].amarillo;
    $('#u-rojo').value = UMBRALES[n].rojo;
    E.seleccion = null;
    $('#detalle').innerHTML = '<h2>Detalle</h2><p class="nota">Toca un lugar en el mapa o en la tabla para ver su detalle.</p>';
    actualizar();
  }

  function detenerAnimacion() {
    if (!E.play) return;
    clearInterval(E.play); E.play = null;
    $('#btn-play').textContent = '▶ Animar el año';
  }

  function animar() {
    if (E.play) { detenerAnimacion(); return; }
    const fin = semanaMaxima();
    let s = 1;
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

  iniciar().catch(err => {
    console.error(err);
    const c = $('#cargando');
    c.hidden = false;
    c.textContent = location.protocol === 'file:'
      ? 'Abre la página con un servidor local (Live Server en VS Code), no con doble clic sobre el archivo.'
      : 'No se pudieron cargar los datos. Recarga la página en unos minutos.';
    $('#estado-texto').textContent = 'No se pudieron cargar los datos.';
  });
})();
