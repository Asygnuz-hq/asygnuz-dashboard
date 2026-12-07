# Asistente de WhatsApp: instalación de Evolution API

Evolution conecta el número del asistente (un teléfono aparte, con una SIM que se puede reemplazar) y le manda cada mensaje al dashboard (`POST /api/whatsapp/evento`). El dashboard decide qué hacer según la lista de personas y grupos de `/whatsapp`.

## Antes de empezar

- El servidor `kaneo-server-us` (e2-medium: 2 vCPU, 4 GB) tiene espacio para esto. Hoy usa 1,6 GB de RAM y el 81 % del disco.
- Haber corrido en Supabase `schema-propuestas-ia.sql` y `schema-whatsapp-asistente.sql`.
- El teléfono del asistente con WhatsApp (o WhatsApp Business) instalado y la SIM activa.

## Pasos en el servidor

1. **Liberar espacio.** Se libera la caché de compilación y las imágenes que no se usan (unos 2,7 GB). No toca contenedores ni datos:

   ```bash
   sudo docker builder prune -f
   sudo docker image prune -f
   ```

2. **Crear la base de Evolution** dentro del Postgres de n8n:

   ```bash
   sudo docker exec -it n8n_postgres psql -U n8n -d n8n_db -c "CREATE DATABASE evolution;"
   ```

3. **Copiar los archivos** a `/home/juanmanuel/automation-deploy/evolution/`, crear `.env` a partir de `env.example` y llenar los valores.

4. **Levantar Evolution:**

   ```bash
   cd /home/juanmanuel/automation-deploy/evolution
   sudo docker compose up -d
   sudo docker logs -f evolution_api   # debe decir que el servidor está escuchando en 8080
   ```

5. **Publicarlo con HTTPS.** Agregar al final de `/home/juanmanuel/kaneo-deploy/Caddyfile`:

   ```
   evolution-35-231-56-44.sslip.io {
       reverse_proxy evolution_api:8080
   }
   ```

   y recargar Caddy:

   ```bash
   sudo docker exec kaneo_caddy caddy reload --config /etc/caddy/Caddyfile
   ```

6. **Crear la instancia y vincular el teléfono.** Desde el administrador web (`https://evolution-35-231-56-44.sslip.io/manager`, con la `AUTHENTICATION_API_KEY`), crea la instancia `asistente` con conexión Baileys. En el teléfono: WhatsApp → Dispositivos vinculados → Vincular un dispositivo, y escanea el código QR.

7. **Conectar el webhook** con el dashboard (cambia `CLAVE_EVOLUTION` y `SECRETO_WEBHOOK`):

   ```bash
   curl -X POST https://evolution-35-231-56-44.sslip.io/webhook/set/asistente \
     -H "apikey: CLAVE_EVOLUTION" -H "Content-Type: application/json" \
     -d '{"webhook":{"enabled":true,"url":"https://app.asygnuz.com/api/whatsapp/evento?clave=SECRETO_WEBHOOK","byEvents":false,"base64":false,"events":["MESSAGES_UPSERT"]}}'
   ```

## Variables en Vercel

| Variable | Valor |
| --- | --- |
| `EVOLUTION_API_URL` | `https://evolution-35-231-56-44.sslip.io` |
| `EVOLUTION_API_KEY` | La misma `AUTHENTICATION_API_KEY` del `.env` |
| `EVOLUTION_INSTANCIA` | `asistente` |
| `WHATSAPP_WEBHOOK_SECRET` | Un secreto nuevo (`openssl rand -hex 32`), el mismo del paso 7 |
| `WHATSAPP_BOT_NUMERO` | El número del asistente, solo dígitos con indicativo |
| `WHATSAPP_BOT_LID` | Opcional: el LID del asistente, si las menciones en grupos no lo detectan |

## Primera prueba

1. En `/whatsapp`, agrégate con rol Admin.
2. Escríbele al asistente por chat 1 a 1: "¿cómo está la carga del equipo?".
3. Agrega el número al grupo interno y, en `/whatsapp`, ponlo como Interno y en modo Mención. Escribe "@Asistente ¿quién tiene tareas vencidas?".
4. A las 7 p. m. llega el resumen del día a Aprobaciones y a tu chat.

## Si WhatsApp bloquea el número

Consigue otra SIM, vincúlala a la misma instancia (paso 6) y agrega el número nuevo a los grupos. Los mensajes y resúmenes guardados siguen en el dashboard.
