# Transcripciones de Meet → Aprobaciones

Meet deja por cada reunión un documento **Notas de Gemini** (pestañas *Las notas* y *Transcripción*) en el Drive de quien la organiza: en la cuenta de JM queda en **Google Meet/<reunión>/**; en otras cuentas, en **Meet Recordings**. Esa carpeta no se puede cambiar, y no hace falta: el script busca esos documentos en todo el Drive. Este script corre en esa cuenta cada 5 minutos y manda las transcripciones nuevas a `/api/reuniones/ingresar`. No usa claves: se identifica con el token de la cuenta de Google y el dashboard solo acepta las cuentas de `REUNIONES_GOOGLE_EMAILS` (Vercel).

## Instalar (una vez por cada persona que organiza reuniones)

1. Con la cuenta que organiza las reuniones, abre https://script.new y ponle de nombre "Reuniones al dashboard".
2. Engranaje (Configuración del proyecto) → marca "Mostrar el archivo de manifiesto appsscript.json en el editor".
3. Pega `appsscript.json` y `Codigo.gs` (reemplaza todo lo que haya).
4. Elige la función `instalar` y dale Ejecutar. Google pide permisos: Revisar permisos → tu cuenta → Permitir.
5. Agrega el correo de esa cuenta a `REUNIONES_GOOGLE_EMAILS` en Vercel (separados por coma) y vuelve a publicar.

## Para que Meet transcriba

En la reunión: Actividades → Transcripciones → Iniciar transcripción. O en el evento de Calendar, "Transcripción automática". En la cuenta de JM (juanmari838@gmail.com) ya está activo con Gemini: activa "Tomar notas con Gemini" y la transcripción al empezar la reunión.
