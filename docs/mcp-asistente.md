# Conector MCP del asistente

Claude (Claude Code u otro cliente MCP) usa las herramientas del asistente del dashboard: Kaneo (proyectos, tareas, carga), Aprobaciones, actas de reuniones y resúmenes de WhatsApp, parrilla de contenido y, si la persona tiene acceso, la pauta de Meta por cliente.

**Solo lee.** La única escritura es `proponer_tarea`, y la tarea queda en Aprobaciones hasta que Manuel la apruebe en el dashboard. Nada se crea en Kaneo ni en Meta desde aquí. En Aprobaciones se ve como `Claude (MCP) · Pidió: <persona>`.

## Instalar

1. Corre `supabase/schema-mcp-asistente.sql` en Supabase (SQL Editor).
2. En `/asistente` → **Conectar con Claude (MCP)** → Crear conexión. Copia el comando que aparece (el token se muestra una sola vez) y pégalo en la terminal:

```bash
claude mcp add --transport http --scope user asygnuz https://app.asygnuz.com/api/mcp --header "Authorization: Bearer asg_mcp_…"
```

3. Reinicia Claude Code y escribe `/mcp`: debe salir `asygnuz` conectado.

## Desde claude.ai (Conectores personalizados)

Requiere además `supabase/schema-mcp-oauth.sql`.

1. claude.ai → Configuración → Conectores → Agregar conector personalizado → URL `https://app.asygnuz.com/api/mcp` (sin Client ID ni secreto).
2. **Conectar**: abre el dashboard en la pantalla de permiso (`/asistente/autorizar`). Si no hay sesión, pide login y 2FA y vuelve sola. **Permitir**.
3. La conexión queda en `/asistente` → Conectar con Claude como "Claude (inicio de sesión)", revocable ahí.

Cómo funciona: OAuth 2.1 con registro dinámico (cliente público), PKCE S256 y código de un solo uso de 5 minutos. Solo se aceptan direcciones de regreso de claude.ai, claude.com o localhost. El token dura 30 días y se renueva solo hasta 90 días; después pide permiso otra vez. Rutas: `src/app/.well-known/*`, `src/app/api/oauth/*`, `src/app/(app)/asistente/autorizar`.

## Seguridad

- Token personal: ve lo mismo que la persona en el asistente (admin y pm ven pauta; equipo no). Vence a los 90 días; se revoca en la misma pantalla. Máximo 5 activos por persona.
- Si a la persona le quitan "aprueba propuestas" o cambia de organización, el token deja de entrar.
- Cada llamada queda en `mcp_auditoria` (herramienta, argumentos, si funcionó). Límite: 60 llamadas por minuto por token.
- Ruta: `src/app/api/mcp/route.ts` (sin sesiones ni SSE, solo POST). Lógica: `src/lib/mcp/`.
- No confundir con `mcp/asygnuz` (MCP local limitado a un portal de cliente, con tokens de `/portal-admin`).
