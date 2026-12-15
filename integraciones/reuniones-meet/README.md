# Reuniones → Aprobaciones

Solo se procesa lo que entra a la carpeta compartida **Reuniones ASYGNUZ** (de juan.marin@asygnuz.com). Nadie expone sus reuniones personales.

- **Cuenta de reuniones (automático):** una cuenta que se usa solo para reuniones de trabajo. El script copia sus Notas de Gemini a la carpeta. Necesita Gemini (Workspace con Gemini o Google AI Pro).
- **Cualquier otra reunión de trabajo (manual):** quien tenga las notas las arrastra a la carpeta: Notas de Gemini (moverlas, copiarlas o "Agregar acceso directo") o una transcripción de Fathom, Zoom, .txt, .vtt, .srt, .md.
- **Envío al dashboard:** solo la cuenta dueña de la carpeta (`DUENO` en `Codigo.gs`). Revisa cada 5 minutos todo lo que hay en la carpeta y manda lo que no ha enviado. Se identifica con su token de Google; el dashboard solo acepta las cuentas de `REUNIONES_GOOGLE_EMAILS` en Vercel (hoy: juanmari838@gmail.com y juan.marin@asygnuz.com).

## Instalar

Es un solo proyecto de Apps Script compartido. Cada persona guarda su propio avance.

1. **JM, en juan.marin@asygnuz.com:** esa cuenta es de trabajo, así que es a la vez la dueña de la carpeta y una cuenta de reuniones. En el proyecto elige `instalarCuentaDeReuniones` → Ejecutar → Permitir. Crea la carpeta, copia sus Notas de Gemini y manda todo al dashboard.
2. **Otra cuenta @asygnuz.com que agende reuniones (opcional):** JM le comparte la carpeta y el proyecto como **Editor**; esa persona abre el proyecto y ejecuta `instalarCuentaDeReuniones`.

Si la configuración de Google lo pide: Configuración avanzada → Ir a Reuniones al dashboard → Permitir. Si dice "Esta app está bloqueada", hay que permitir el proyecto en la consola de administración de Google Workspace.

## En cada reunión de trabajo

Activar **Tomar notas con Gemini** con transcripción, y al cerrar decir los compromisos con nombre y fecha.

## Si una reunión no llega a Aprobaciones

En la cuenta dueña (juan.marin@asygnuz.com), en el proyecto de Apps Script:

1. Ejecuta `estado`: el registro dice por cada archivo de la carpeta si quedó `ok`, `omitido: …` (con el motivo) o `sin enviar`.
2. Ejecuta `reenviarCarpeta`: vuelve a mandar todo; el dashboard no duplica lo que ya tiene. El registro muestra la respuesta para cada archivo.
3. Del lado del dashboard, los rechazos quedan en los logs de Vercel con `[reuniones]`.
