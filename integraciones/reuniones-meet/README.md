# Reuniones → Aprobaciones

Solo se procesa lo que entra a la carpeta compartida **Reuniones ASYGNUZ** (de juanmari838@gmail.com). Nadie expone sus reuniones personales.

- **Cuenta de reuniones (automático):** una cuenta que se usa solo para reuniones de trabajo. Manuel agenda y manda desde ahí el link de toda reunión de ASYGNUZ. En esa cuenta el script copia solo sus Notas de Gemini a la carpeta. Necesita Gemini (Google AI Pro o Workspace con Gemini).
- **Cualquier otra reunión de trabajo (manual):** quien tenga las notas las arrastra a la carpeta: Notas de Gemini (moverlas, copiarlas o "Agregar acceso directo") o una transcripción de Fathom, Zoom, .txt, .vtt, .srt, .md.
- **Envío al dashboard:** solo la cuenta dueña de la carpeta. Revisa cada 5 minutos todo lo que hay en la carpeta y manda lo que no ha enviado. Se identifica con su token de Google; el dashboard solo acepta las cuentas de `REUNIONES_GOOGLE_EMAILS` en Vercel.

## Instalar

Es un solo proyecto de Apps Script compartido. Cada persona guarda su propio avance.

1. **JM (dueño de la carpeta):** en el proyecto, elige `instalar` → Ejecutar → Permitir. Crea la carpeta y empieza a mandar lo que entre.
2. JM comparte la carpeta y el proyecto como **Editor** con la cuenta de reuniones.
3. **Cuenta de reuniones:** abre el proyecto, elige `instalarCuentaDeReuniones` → Ejecutar → Permitir.

Si la configuración de Google lo pide: Configuración avanzada → Ir a Reuniones al dashboard → Permitir.

## En cada reunión de trabajo

Activar **Tomar notas con Gemini** con transcripción, y al cerrar decir los compromisos con nombre y fecha.
