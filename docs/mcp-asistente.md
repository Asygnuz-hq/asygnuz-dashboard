# Conector MCP del asistente

Claude (claude.ai, Claude Code u otro cliente MCP) lee el dashboard con los permisos de quien se conecta:

| Módulo (lo que exige) | Herramientas |
|---|---|
| Operación | contexto_asygnuz, proyectos_y_personas, tareas_de_proyecto, carga_del_equipo, reuniones_recientes, aprobaciones, parrilla, proponer_tarea |
| Marketing y Pauta o Financiero | clientes_con_pauta, pauta_de_cliente, informe_de_pauta |
| Financiero | resumen_financiero, cuentas_por_cobrar, ingresos_del_mes, ingresos_por_cliente, saldos_cuentas, movimientos_cuenta, clientes_financiero, deudas_personales (solo ASYGNUZ) |
| Nómina | equipo_actual, pago_disenadores_mes, resumen_nomina_mes, detalle_disenador, historial_nominas |
| CRM (+ prospeccion / casos_negocio) | resumen_pipeline_crm, leads_recientes, resumen_prospeccion, prospectos, detalle_prospecto, negocios_crm |
| Operación + gestiona portales | portales_de_clientes, piezas_por_aprobar, resumen_de_portal, avance_de_cliente (además pauta) |
| Marketing + gestiona portales | bandeja_sin_responder, flujos_de_instagram |

Los módulos se recalculan en cada llamada (organización ∩ persona, como `modulos_habilitados_tenant()`): quitarle un módulo a alguien en Permisos lo corta al instante. Las vistas SQL no traen `tenant_id`, así que las herramientas leen las tablas base filtradas por organización y sin borrados (`src/lib/mcp/modulos/`). De la bandeja solo sale una vista previa de 140 caracteres; nunca tokens, rutas de Storage ni el JSON crudo de Meta.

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
