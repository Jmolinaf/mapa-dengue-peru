# Dengue en el Perú · mapa interactivo

Página web que muestra los casos de dengue por distrito y departamento del Perú, con semáforo,
tendencias, comparación con años anteriores y el perfil de quiénes se enferman. Los datos vienen
del MINSA y **se actualizan solos**: no tienes que subir nada a mano.

## Cómo funciona

```
MINSA (datosabiertos.gob.pe)          GitHub Actions (todos los días, 8:00 Lima)         GitHub Pages
CSV de 118 MB, sin permiso    ──►     scripts/actualizar-datos.mjs                ──►    la web lee
para leerlo desde el navegador         · ¿el MINSA publicó algo nuevo?                    data/meta.json y
                                       · si sí: descarga, valida y resume                 data/anios/AAAA.json
                                       · guarda ~1 MB de JSON en data/                    (~1 MB en total)
```

¿Por qué no lee el MINSA directamente desde el navegador? El archivo pesa 118 MB y el servidor
del MINSA no permite que otras páginas lo lean (no envía cabeceras CORS). Por eso un proceso de
GitHub lo descarga, lo resume y publica solo lo necesario.

### Dos fuentes: el año en curso y el detalle por distrito

| Fuente | Qué trae | Frecuencia | Archivo en la web |
|---|---|---|---|
| Informe semanal (sala situacional) del CDC-MINSA, PDF | **Año en curso**: casos por departamento y semana, total del país y fallecidos | Cada semana | `data/actual.json` → sección «Ahora» |
| Datos abiertos del MINSA, CSV | **Detalle por distrito**, edad, sexo y gravedad desde 2000 | Cuando el MINSA lo publica (hoy llega hasta 2025) | `data/meta.json`, `data/anios/` |

La tarea diaria busca el informe semanal más reciente del CDC, extrae la tabla «Dengue según semana
epidemiológica y departamentos» con `pdftotext` y **solo la publica si cada fila y cada columna suman
exactamente el total del Perú**. Si el CDC cambia el formato y no cuadra, la web sigue mostrando la última
semana buena y la tarea queda marcada en rojo en la pestaña Actions para que lo revises.

Para probarlo en tu computadora necesitas `pdftotext` (viene con Git para Windows en `/ucrt64/bin`, o instala poppler).

## Estructura

```
index.html                       Página
css/estilos.css                  Diseño
js/app.js                        Mapa, gráficos y explicaciones
vendor/                          Leaflet 1.9.4 y Chart.js 4.4.1 (copias locales, verificadas)
data/meta.json                   Resumen general (lo genera el script)
data/anios/AAAA.json             Casos por distrito, semana y categoría (lo genera el script)
data/*.geojson                   Límites de distritos y departamentos (peru-geojson, MPL 2.0)
scripts/actualizar-datos.mjs     Descarga y resume los datos del MINSA (Node 20+, sin dependencias)
.github/workflows/publicar.yml   Tarea diaria: actualizar datos y publicar la web
img/ovitrampa.jpg                (opcional) foto de tu trampa
```

## Publicarla en GitHub (una sola vez)

1. Crea un repositorio **público** en github.com, por ejemplo `mapa-dengue-peru`.
2. Sube **el contenido de esta carpeta** (donde está `index.html`) a la rama `main`.
   En VS Code: **Control de código fuente → Inicializar repositorio → Confirmar → Publicar rama**.
   O en la terminal:
   ```
   git init -b main
   git add .
   git commit -m "Primera versión"
   git remote add origin https://github.com/TU_USUARIO/mapa-dengue-peru.git
   git push -u origin main
   ```
3. En GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. En **Settings → Actions → General → Workflow permissions** deja marcado
   *Read and write permissions* (el proceso necesita guardar los datos nuevos).
5. Ve a la pestaña **Actions → "Actualizar datos y publicar" → Run workflow** para la primera publicación.
6. En uno o dos minutos la web queda en `https://TU_USUARIO.github.io/mapa-dengue-peru/`.

Desde ahí no tienes que hacer nada: cada día se revisa el MINSA y se vuelve a publicar.
Si quieres ver qué pasó, abre la pestaña **Actions**. Si el MINSA no responde un día, la web sigue
mostrando los últimos datos buenos y el punto de estado pasa de verde a amarillo.

> GitHub pausa las tareas programadas de repositorios sin actividad durante 60 días.
> Si ves que se detuvo, entra a Actions y pulsa **Enable workflow**.

## Probarla en tu computadora

Con la extensión **Live Server** de VS Code: clic derecho en `index.html` → **Open with Live Server**.
(No funciona con doble clic: el navegador bloquea la lectura de archivos locales.)

Para actualizar los datos a mano: `node scripts/actualizar-datos.mjs` (requiere Node 20 o superior).

## Seguridad

- **Sin servidor, sin base de datos, sin contraseñas ni datos personales.** El CSV del MINSA no trae nombres;
  la web solo publica conteos agregados por distrito y semana.
- **Política de seguridad de contenido (CSP):** la página solo ejecuta código propio; los únicos servicios externos
  son las fuentes de Google Fonts (Fraunces y Plus Jakarta Sans) y las imágenes del mapa base de OpenStreetMap.
- **Sin CDN:** Leaflet y Chart.js están copiados en `vendor/` y se verificaron contra la firma de npm.
- **Todo texto que viene de los datos se escapa** antes de mostrarse (protege contra inyección de código).
- **El script solo descarga desde dominios `gob.pe`**, limita el tamaño, valida columnas y **no reemplaza los datos**
  si el archivo llega incompleto o con muchos menos casos que antes.
- **GitHub Actions con permisos mínimos** y acciones fijadas por hash; Dependabot avisa cuando hay actualizaciones.

## Personalizar

- **Sección de la ovitrampa:** está oculta. Para mostrarla, en `index.html` quita `hidden` de `<section id="invento" ...>`, agrega una pestaña en la barra inferior,
  cambia `TU_CORREO@ejemplo.com` por tu correo y pon una foto en `img/ovitrampa.jpg`.
- **Umbrales del semáforo:** al inicio de `js/app.js`, en `UMBRALES`.
- **Colores (paleta peruana) y tipografía:** al inicio de `css/estilos.css`.

## Fuentes y avisos

- Casos: CDC-MINSA, [Plataforma Nacional de Datos Abiertos](https://www.datosabiertos.gob.pe/dataset/vigilancia-epidemiol%C3%B3gica-de-dengue), licencia ODC-BY. Son datos preliminares; la fuente oficial es el MINSA.
- Límites: [peru-geojson](https://github.com/juaneladio/peru-geojson), licencia MPL 2.0 (ver `data/LICENCIA-geojson-MPL-2.0.txt`).
- Mapa base: © colaboradores de OpenStreetMap.
- Se muestran casos, no tasas por habitante.
- El semáforo usa umbrales ajustables y referenciales. No reemplaza las alertas oficiales.
