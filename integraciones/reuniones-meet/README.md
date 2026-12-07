# Reuniones → Aprobaciones (una carpeta para todos)

Todo pasa por la carpeta compartida **Reuniones ASYGNUZ** (de juanmari838@gmail.com). Lo que entra ahí, el dashboard lo procesa: Claude arma el acta y propone tareas en Aprobaciones.

- **Automático:** cada persona que organiza reuniones (JM, Manuel, Andrés) instala este script en su cuenta. Cada 5 minutos copia sus **Notas de Gemini** nuevas (notas + transcripción) a la carpeta.
- **A mano:** cualquiera puede soltar en la carpeta otra transcripción (Google Doc, .txt, .vtt, .srt, .md), por ejemplo de Fathom o Zoom.
- **Quién manda al dashboard:** solo la cuenta dueña de la carpeta. Se identifica con su token de Google (sin claves); el dashboard solo acepta las cuentas de `REUNIONES_GOOGLE_EMAILS` en Vercel.

## Instalar (una vez por persona)

1. JM instala primero (crea la carpeta) y la comparte como **Editor** con Manuel y Andrés.
2. Cada persona, con su cuenta: https://script.new → nombre "Reuniones al dashboard".
3. Engranaje → marca "Mostrar el archivo de manifiesto appsscript.json en el editor".
4. Pega `appsscript.json` y `Codigo.gs` (reemplaza todo).
5. Elige `instalar` → Ejecutar → Revisar permisos → su cuenta → (Configuración avanzada → Ir a Reuniones al dashboard) → Permitir.

## En cada reunión

Activa **Tomar notas con Gemini** con transcripción. Sin Gemini, se puede soltar la transcripción a mano en la carpeta.
