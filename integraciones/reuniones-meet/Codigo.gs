// Reuniones de ASYGNUZ → Aprobaciones del dashboard.
//
// Todo pasa por UNA carpeta compartida, "Reuniones ASYGNUZ", de la cuenta de
// trabajo de JM (juan.marin@asygnuz.com).
// Solo se procesa lo que entra a esa carpeta: nadie expone sus reuniones
// personales.
//  - La CUENTA DE REUNIONES (la que agenda y manda el link de toda reunión de
//    trabajo) instala con instalarCuentaDeReuniones(): cada 5 minutos copia
//    sus "Notas de Gemini" nuevas a la carpeta. En esa cuenta solo hay
//    reuniones de trabajo, por eso se copian todas.
//  - Cualquier otra reunión de trabajo se arrastra a mano a la carpeta (las
//    Notas de Gemini, o una transcripción de Fathom, Zoom, .txt, .vtt, .md).
//  - La cuenta dueña de la carpeta (JM) instala con instalar(): manda al
//    dashboard lo que entra a la carpeta. No copia sus propias reuniones.
//    Se identifica con su token de Google: no hay claves que copiar.
//
// Instalar: JM comparte este proyecto de Apps Script (y la carpeta) con cada
// persona; cada una lo abre, elige instalar y le da Ejecutar → Permitir. El
// activador corre con la cuenta de quien lo instaló, y cada persona guarda su
// propio avance (propiedades de usuario), así que no se pisan entre sí.

const DASHBOARD = "https://app.asygnuz.com/api/reuniones/ingresar";
const CARPETA = "Reuniones ASYGNUZ";
const DUENO = "juan.marin@asygnuz.com";
const TITULOS_GEMINI = ["Notas de Gemini", "Notes by Gemini", "Gemini notes", "Transcript", "Transcripción"];
// Meet sigue escribiendo el documento unos minutos después de la reunión.
const REPOSO_MS = 10 * 60 * 1000;
const DIAS_PRIMERA_VEZ = 7;

function yo() {
  return Session.getEffectiveUser().getEmail().toLowerCase();
}

// Para la cuenta dueña de la carpeta (y cualquiera que solo quiera dejar
// corriendo el envío): procesa la carpeta, no copia sus reuniones.
function instalar() {
  PropertiesService.getUserProperties().deleteProperty("copiar");
  activar();
}

// Solo para la cuenta que agenda las reuniones de trabajo: además copia a la
// carpeta TODAS sus Notas de Gemini. No usar en una cuenta con reuniones
// personales.
function instalarCuentaDeReuniones() {
  PropertiesService.getUserProperties().setProperty("copiar", "1");
  activar();
}

function activar() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("revisar").timeBased().everyMinutes(5).create();
  PropertiesService.getUserProperties().setProperty(
    "desde",
    new Date(Date.now() - DIAS_PRIMERA_VEZ * 86400000).toISOString()
  );
  const carpeta = carpetaCentral();
  console.log(`Listo. Carpeta central: ${carpeta.getUrl()}`);
  if (yo() === DUENO) console.log("Esta cuenta es la dueña: manda al dashboard lo que entra a la carpeta.");
  if (props().getProperty("copiar") === "1") console.log("Cuenta de reuniones: copia sus Notas de Gemini a la carpeta.");
  revisar();
}

function carpetaCentral() {
  const carpetas = DriveApp.getFoldersByName(CARPETA);
  while (carpetas.hasNext()) {
    const c = carpetas.next();
    const dueno = c.getOwner();
    if (dueno && dueno.getEmail().toLowerCase() === DUENO) return c;
  }
  if (yo() === DUENO) return DriveApp.createFolder(CARPETA);
  throw new Error(`No encuentro la carpeta "${CARPETA}" de ${DUENO}. Pídele que te la comparta como editor.`);
}

function revisar() {
  const props = PropertiesService.getUserProperties();
  const desde = new Date(props.getProperty("desde") || Date.now() - 86400000);
  const hasta = new Date(Date.now() - REPOSO_MS);
  if (hasta <= desde) return;
  const ventana = ` and modifiedDate > '${desde.toISOString()}' and modifiedDate <= '${hasta.toISOString()}'`;
  const carpeta = carpetaCentral();

  // 1. Solo en la cuenta de reuniones: copiar sus Notas de Gemini nuevas.
  if (props.getProperty("copiar") === "1") copiarMisNotas(props, carpeta, ventana);

  // 2. Solo la cuenta dueña manda al dashboard lo que hay en la carpeta y aún
  // no se ha enviado. Se revisa todo (no por fecha): un archivo que alguien
  // MUEVE a la carpeta conserva su fecha de modificación vieja.
  if (yo() === DUENO) {
    const token = ScriptApp.getIdentityToken();
    const archivos = carpeta.getFiles();
    while (archivos.hasNext()) {
      const f = archivos.next();
      if (props.getProperty("enviado:" + f.getId())) continue;
      if (Date.now() - f.getLastUpdated().getTime() < REPOSO_MS) continue; // aún se está escribiendo
      const resultado = enviar(f, token);
      if (resultado !== "error") props.setProperty("enviado:" + f.getId(), resultado);
    }
  }
  props.setProperty("desde", hasta.toISOString());
}

function props() {
  return PropertiesService.getUserProperties();
}

function copiarMisNotas(props, carpeta, ventana) {
  const titulos = TITULOS_GEMINI.map((t) => `title contains '${t}'`).join(" or ");
  const mias = DriveApp.searchFiles(
    `mimeType = 'application/vnd.google-apps.document' and trashed = false and 'me' in owners and (${titulos})` + ventana
  );
  while (mias.hasNext()) {
    const f = mias.next();
    if (estaEn(f, carpeta) || props.getProperty("copiado:" + f.getId())) continue;
    f.makeCopy(nombreDeCopia(f), carpeta);
    props.setProperty("copiado:" + f.getId(), "1");
    console.log(`Copiada: ${f.getName()}`);
  }
}

function estaEn(archivo, carpeta) {
  const padres = archivo.getParents();
  while (padres.hasNext()) if (padres.next().getId() === carpeta.getId()) return true;
  return false;
}

// "Reu con lau · 2026-09-29 · manuel": la reunión sale de la carpeta que crea
// Meet ("Reu con lau - 2026/09/29 ..."); si no tenía título, lleva el código.
function nombreDeCopia(archivo) {
  const padres = archivo.getParents();
  const carpeta = padres.hasNext() ? padres.next().getName() : "";
  let reunion = carpeta.replace(/\s*-\s*\d{4}\/\d{2}\/\d{2}.*$/, "").trim();
  if (!reunion || /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(reunion) || /^(Google Meet|Meet Recordings|Grabaciones de Meet|Mi unidad|My Drive)$/i.test(reunion)) {
    reunion = "Reunión";
  }
  const fecha = Utilities.formatDate(archivo.getDateCreated(), "America/Bogota", "yyyy-MM-dd");
  return `${reunion} · ${fecha} · ${yo().split("@")[0]}`;
}

function textoDelArchivo(archivo) {
  const tipo = archivo.getMimeType();
  if (tipo === "application/vnd.google-apps.document") {
    const partes = [];
    const recorrer = (pestanas) =>
      pestanas.forEach((p) => {
        const texto = p.asDocumentTab().getBody().getText().trim();
        if (texto) partes.push(`=== ${p.getTitle()} ===\n${texto}`);
        recorrer(p.getChildTabs());
      });
    recorrer(DocumentApp.openById(archivo.getId()).getTabs());
    return partes.join("\n\n");
  }
  if (tipo.indexOf("text/") === 0 || /\.(txt|vtt|srt|md)$/i.test(archivo.getName())) {
    return archivo.getBlob().getDataAsString("UTF-8");
  }
  return ""; // PDF, Word, video: no se procesan.
}

// Devuelve "ok", "omitido" (sin texto o formato no soportado: no se reintenta)
// o "error" (falla de red o del dashboard: se reintenta en la próxima vuelta).
function enviar(archivo, token) {
  // Un acceso directo apunta a las notas originales: se procesa el original.
  const real =
    archivo.getMimeType() === "application/vnd.google-apps.shortcut"
      ? DriveApp.getFileById(archivo.getTargetId())
      : archivo;
  const transcripcion = textoDelArchivo(real);
  if (transcripcion.trim().length < 200) {
    console.log(`Se omite (sin texto suficiente o formato no soportado): ${archivo.getName()}`);
    return "omitido: sin texto";
  }
  const { titulo, fecha } = tituloYFecha(real);
  const respuesta = UrlFetchApp.fetch(DASHBOARD, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      origen: "drive",
      origen_id: real.getId(),
      titulo: titulo,
      fecha: fecha,
      enlace: real.getUrl(),
      transcripcion: transcripcion.slice(0, 400000),
    }),
    muteHttpExceptions: true,
  });
  const codigo = respuesta.getResponseCode();
  console.log(`${archivo.getName()} → ${codigo} ${respuesta.getContentText().slice(0, 200)}`);
  if (codigo >= 200 && codigo < 300) return "ok";
  // Se guarda el código: así estado() dice por qué no entró.
  return codigo >= 400 && codigo < 500 && codigo !== 401 && codigo !== 429 ? `omitido: HTTP ${codigo}` : "error";
}

// Título y fecha de la reunión:
//  - copia hecha por este script: "Reunión · 2026-09-29 · manuel";
//  - Notas de Gemini (movidas o en acceso directo): la carpeta que crea Meet
//    lleva el título del evento ("Lumia – pauta - 2026/09/29 ..."), si aún
//    está ahí;
//  - cualquier otro archivo: su nombre, sin extensión.
function tituloYFecha(archivo) {
  const nombre = archivo.getName().replace(/\.(txt|vtt|srt|md)$/i, "");
  const fechaCreacion = Utilities.formatDate(archivo.getDateCreated(), "America/Bogota", "yyyy-MM-dd");
  const enNombre = nombre.match(/\d{4}-\d{2}-\d{2}/);
  if (nombre.indexOf(" · ") > 0) {
    return { titulo: nombre.split(" · ")[0].slice(0, 300), fecha: enNombre ? enNombre[0] : fechaCreacion };
  }
  const esGemini = TITULOS_GEMINI.some((t) => nombre.indexOf(t) >= 0);
  if (esGemini) {
    const padres = archivo.getParents();
    const carpeta = padres.hasNext() ? padres.next().getName() : "";
    const reunion = carpeta.replace(/\s*-\s*\d{4}\/\d{2}\/\d{2}.*$/, "").trim();
    const util =
      reunion &&
      reunion !== CARPETA &&
      !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(reunion) &&
      !/^(Google Meet|Meet Recordings|Grabaciones de Meet|Mi unidad|My Drive)$/i.test(reunion);
    return { titulo: util ? reunion.slice(0, 300) : `Reunión del ${fechaCreacion}`, fecha: fechaCreacion };
  }
  return { titulo: nombre.slice(0, 300) || "Reunión", fecha: enNombre ? enNombre[0] : fechaCreacion };
}

// Para probar a mano: revisa otra vez los últimos 7 días.
function probar() {
  PropertiesService.getUserProperties().setProperty(
    "desde",
    new Date(Date.now() - DIAS_PRIMERA_VEZ * 86400000).toISOString()
  );
  revisar();
}

// Diagnóstico: qué pasó con cada archivo de la carpeta ("ok", "omitido…" o
// "sin enviar"). Correrlo en la cuenta dueña y mirar el registro.
function estado() {
  const props = PropertiesService.getUserProperties();
  const archivos = carpetaCentral().getFiles();
  while (archivos.hasNext()) {
    const f = archivos.next();
    console.log(`${f.getName()} → ${props.getProperty("enviado:" + f.getId()) || "sin enviar"}`);
  }
}

// Olvida qué se envió y vuelve a mandar toda la carpeta. Es seguro: el
// dashboard reconoce lo que ya tiene y no lo duplica. El registro muestra la
// respuesta del dashboard para cada archivo.
function reenviarCarpeta() {
  const props = PropertiesService.getUserProperties();
  Object.keys(props.getProperties())
    .filter((k) => k.indexOf("enviado:") === 0)
    .forEach((k) => props.deleteProperty(k));
  revisar();
}
