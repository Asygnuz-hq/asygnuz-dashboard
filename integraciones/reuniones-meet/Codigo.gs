// Transcripciones de Google Meet → Aprobaciones del dashboard de ASYGNUZ.
//
// Meet guarda cada transcripción como un Google Doc en la carpeta
// "Meet Recordings" (o "Grabaciones de Meet") del Drive de quien organiza la
// reunión. Este script corre en esa cuenta cada 5 minutos, toma las
// transcripciones nuevas y las manda al dashboard, que arma el acta y propone
// las tareas para aprobar. No usa claves: se identifica con el token de la
// cuenta de Google, y el dashboard solo acepta las cuentas autorizadas.
//
// Instalar: pegar este archivo y appsscript.json, y correr instalar() una vez.

const DASHBOARD = "https://app.asygnuz.com/api/reuniones/ingresar";
const CARPETAS = ["Meet Recordings", "Grabaciones de Meet"];
const ES_TRANSCRIPCION = /(transcript|transcripci[oó]n|transcri[cç][aã]o)/i;
// Meet sigue escribiendo el documento unos minutos después de la reunión:
// solo se manda cuando lleva 10 minutos sin cambios.
const REPOSO_MS = 10 * 60 * 1000;

function instalar() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("revisar").timeBased().everyMinutes(5).create();
  // La primera vez trae lo de los últimos 3 días.
  PropertiesService.getScriptProperties().setProperty("desde", new Date(Date.now() - 3 * 86400000).toISOString());
  revisar();
}

function revisar() {
  const props = PropertiesService.getScriptProperties();
  const desde = new Date(props.getProperty("desde") || Date.now() - 86400000);
  const hasta = new Date(Date.now() - REPOSO_MS);
  if (hasta <= desde) return;

  const token = ScriptApp.getIdentityToken();
  const consulta =
    "mimeType = 'application/vnd.google-apps.document' and trashed = false" +
    ` and modifiedDate > '${desde.toISOString()}' and modifiedDate <= '${hasta.toISOString()}'`;

  let enviados = 0;
  for (const nombre of CARPETAS) {
    const carpetas = DriveApp.getFoldersByName(nombre);
    while (carpetas.hasNext()) {
      const archivos = carpetas.next().searchFiles(consulta);
      while (archivos.hasNext()) {
        const archivo = archivos.next();
        if (!ES_TRANSCRIPCION.test(archivo.getName())) continue;
        if (enviar(archivo, token)) enviados++;
      }
    }
  }
  props.setProperty("desde", hasta.toISOString());
  if (enviados) console.log(`Enviadas ${enviados} transcripciones.`);
}

function enviar(archivo, token) {
  const transcripcion = DocumentApp.openById(archivo.getId()).getBody().getText();
  if (transcripcion.trim().length < 200) return false;
  const titulo = archivo
    .getName()
    .replace(/\s*[-–]\s*(transcript|transcripci[oó]n|transcri[cç][aã]o)\s*$/i, "")
    .trim()
    .slice(0, 300);
  const respuesta = UrlFetchApp.fetch(DASHBOARD, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      origen: "drive",
      origen_id: archivo.getId(),
      titulo: titulo || archivo.getName().slice(0, 300),
      fecha: Utilities.formatDate(archivo.getDateCreated(), "America/Bogota", "yyyy-MM-dd"),
      enlace: archivo.getUrl(),
      transcripcion: transcripcion.slice(0, 400000),
    }),
    muteHttpExceptions: true,
  });
  const codigo = respuesta.getResponseCode();
  console.log(`${archivo.getName()} → ${codigo} ${respuesta.getContentText().slice(0, 200)}`);
  return codigo >= 200 && codigo < 300;
}

// Para probar a mano sin esperar: manda las transcripciones de los últimos 3 días.
function probar() {
  PropertiesService.getScriptProperties().setProperty("desde", new Date(Date.now() - 3 * 86400000).toISOString());
  revisar();
}
