// Reuniones de Google Meet → Aprobaciones del dashboard de ASYGNUZ.
//
// Meet deja en Drive, por cada reunión, un documento "Notas de Gemini" con dos
// pestañas (las notas y la transcripción). Según la cuenta, queda en
// "Google Meet/<reunión>/" o en "Meet Recordings". Este script corre en esa
// cuenta cada 5 minutos, busca esos documentos en todo el Drive y los manda
// al dashboard, que arma el acta y propone las tareas para aprobar. No usa
// claves: se identifica con el token de la cuenta de Google, y el dashboard
// solo acepta las cuentas autorizadas (REUNIONES_GOOGLE_EMAILS en Vercel).
//
// Instalar: pegar este archivo y appsscript.json, y correr instalar() una vez.

const DASHBOARD = "https://app.asygnuz.com/api/reuniones/ingresar";
const TITULOS = ["Notas de Gemini", "Notes by Gemini", "Gemini notes", "Transcript", "Transcripción"];
// Meet sigue escribiendo el documento unos minutos después de la reunión:
// solo se manda cuando lleva 10 minutos sin cambios.
const REPOSO_MS = 10 * 60 * 1000;
const DIAS_PRIMERA_VEZ = 7;

function instalar() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("revisar").timeBased().everyMinutes(5).create();
  PropertiesService.getScriptProperties().setProperty(
    "desde",
    new Date(Date.now() - DIAS_PRIMERA_VEZ * 86400000).toISOString()
  );
  revisar();
}

function revisar() {
  const props = PropertiesService.getScriptProperties();
  const desde = new Date(props.getProperty("desde") || Date.now() - 86400000);
  const hasta = new Date(Date.now() - REPOSO_MS);
  if (hasta <= desde) return;

  const titulos = TITULOS.map((t) => `title contains '${t}'`).join(" or ");
  const consulta =
    `mimeType = 'application/vnd.google-apps.document' and trashed = false and (${titulos})` +
    ` and modifiedDate > '${desde.toISOString()}' and modifiedDate <= '${hasta.toISOString()}'`;

  const token = ScriptApp.getIdentityToken();
  const archivos = DriveApp.searchFiles(consulta);
  let enviados = 0;
  while (archivos.hasNext()) {
    if (enviar(archivos.next(), token)) enviados++;
  }
  props.setProperty("desde", hasta.toISOString());
  if (enviados) console.log(`Enviadas ${enviados} reuniones.`);
}

// Texto de todas las pestañas del documento (notas y transcripción).
function textoDelDocumento(id) {
  const partes = [];
  const recorrer = (pestanas) =>
    pestanas.forEach((p) => {
      const texto = p.asDocumentTab().getBody().getText().trim();
      if (texto) partes.push(`=== ${p.getTitle()} ===\n${texto}`);
      recorrer(p.getChildTabs());
    });
  recorrer(DocumentApp.openById(id).getTabs());
  return partes.join("\n\n");
}

// El nombre de la reunión está en la carpeta ("Reu con lau - 2026/09/29 ...");
// si Meet no tenía título, la carpeta lleva el código (abc-defg-hij).
function tituloDeReunion(archivo, fecha) {
  const padres = archivo.getParents();
  const carpeta = padres.hasNext() ? padres.next().getName() : "";
  const nombre = carpeta.replace(/\s*-\s*\d{4}\/\d{2}\/\d{2}.*$/, "").trim();
  if (nombre && !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(nombre) && !/^(Google Meet|Meet Recordings|Grabaciones de Meet)$/i.test(nombre)) {
    return nombre.slice(0, 300);
  }
  return `Reunión del ${fecha}`;
}

function enviar(archivo, token) {
  const transcripcion = textoDelDocumento(archivo.getId());
  if (transcripcion.length < 200) return false;
  const fecha = Utilities.formatDate(archivo.getDateCreated(), "America/Bogota", "yyyy-MM-dd");
  const respuesta = UrlFetchApp.fetch(DASHBOARD, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      origen: "drive",
      origen_id: archivo.getId(),
      titulo: tituloDeReunion(archivo, fecha),
      fecha: fecha,
      enlace: archivo.getUrl(),
      transcripcion: transcripcion.slice(0, 400000),
    }),
    muteHttpExceptions: true,
  });
  const codigo = respuesta.getResponseCode();
  console.log(`${archivo.getName()} → ${codigo} ${respuesta.getContentText().slice(0, 200)}`);
  return codigo >= 200 && codigo < 300;
}

// Para probar a mano: manda las reuniones de los últimos 7 días que aún no
// hayan entrado (el dashboard ignora las repetidas).
function probar() {
  PropertiesService.getScriptProperties().setProperty(
    "desde",
    new Date(Date.now() - DIAS_PRIMERA_VEZ * 86400000).toISOString()
  );
  revisar();
}
