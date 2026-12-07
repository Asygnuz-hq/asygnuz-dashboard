// Reuniones de ASYGNUZ → Aprobaciones del dashboard.
//
// Todo pasa por UNA carpeta compartida, "Reuniones ASYGNUZ", de la cuenta de JM:
//  - Cada persona que organiza reuniones (JM, Manuel, Andrés) instala este mismo
//    script en su cuenta. Cada 5 minutos copia sus "Notas de Gemini" nuevas
//    (notas + transcripción) a la carpeta compartida.
//  - Cualquiera puede soltar ahí a mano otra transcripción (Google Doc, .txt,
//    .vtt, .srt, .md), por ejemplo una de Fathom o de Zoom.
//  - Solo la cuenta dueña de la carpeta (JM) manda al dashboard lo que entra a
//    la carpeta. Se identifica con su token de Google: no hay claves que copiar.
//
// Instalar: JM comparte este proyecto de Apps Script (y la carpeta) con cada
// persona; cada una lo abre, elige instalar y le da Ejecutar → Permitir. El
// activador corre con la cuenta de quien lo instaló, y cada persona guarda su
// propio avance (propiedades de usuario), así que no se pisan entre sí.

const DASHBOARD = "https://app.asygnuz.com/api/reuniones/ingresar";
const CARPETA = "Reuniones ASYGNUZ";
const DUENO = "juanmari838@gmail.com";
const TITULOS_GEMINI = ["Notas de Gemini", "Notes by Gemini", "Gemini notes", "Transcript", "Transcripción"];
// Meet sigue escribiendo el documento unos minutos después de la reunión.
const REPOSO_MS = 10 * 60 * 1000;
const DIAS_PRIMERA_VEZ = 7;

function yo() {
  return Session.getEffectiveUser().getEmail().toLowerCase();
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("revisar").timeBased().everyMinutes(5).create();
  PropertiesService.getUserProperties().setProperty(
    "desde",
    new Date(Date.now() - DIAS_PRIMERA_VEZ * 86400000).toISOString()
  );
  const carpeta = carpetaCentral();
  console.log(`Listo. Carpeta central: ${carpeta.getUrl()}`);
  if (yo() === DUENO) console.log("Esta cuenta es la dueña: también manda las reuniones al dashboard.");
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

  // 1. Copiar a la carpeta central mis Notas de Gemini nuevas.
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

  // 2. Solo la cuenta dueña manda al dashboard lo que entró a la carpeta.
  if (yo() === DUENO) {
    const token = ScriptApp.getIdentityToken();
    const nuevos = carpeta.searchFiles("trashed = false" + ventana);
    while (nuevos.hasNext()) {
      const f = nuevos.next();
      if (props.getProperty("enviado:" + f.getId())) continue;
      if (enviar(f, token)) props.setProperty("enviado:" + f.getId(), "1");
    }
  }
  props.setProperty("desde", hasta.toISOString());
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

function enviar(archivo, token) {
  const transcripcion = textoDelArchivo(archivo);
  if (transcripcion.trim().length < 200) {
    console.log(`Se omite (sin texto suficiente o formato no soportado): ${archivo.getName()}`);
    return false;
  }
  const nombre = archivo.getName().replace(/\.(txt|vtt|srt|md)$/i, "");
  const fechaEnNombre = nombre.match(/\d{4}-\d{2}-\d{2}/);
  const respuesta = UrlFetchApp.fetch(DASHBOARD, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      origen: "drive",
      origen_id: archivo.getId(),
      titulo: nombre.split(" · ")[0].slice(0, 300) || "Reunión",
      fecha: fechaEnNombre ? fechaEnNombre[0] : Utilities.formatDate(archivo.getDateCreated(), "America/Bogota", "yyyy-MM-dd"),
      enlace: archivo.getUrl(),
      transcripcion: transcripcion.slice(0, 400000),
    }),
    muteHttpExceptions: true,
  });
  const codigo = respuesta.getResponseCode();
  console.log(`${archivo.getName()} → ${codigo} ${respuesta.getContentText().slice(0, 200)}`);
  return codigo >= 200 && codigo < 300;
}

// Para probar a mano: revisa otra vez los últimos 7 días.
function probar() {
  PropertiesService.getUserProperties().setProperty(
    "desde",
    new Date(Date.now() - DIAS_PRIMERA_VEZ * 86400000).toISOString()
  );
  revisar();
}
