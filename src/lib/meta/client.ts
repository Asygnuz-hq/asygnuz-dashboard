// Cliente contra la Graph API de Meta (Marketing API). Corre siempre en
// servidor — el access_token de cada cliente nunca debe llegar al navegador.

import { leerConversiones, type AccionMeta } from "./conversiones";

const GRAPH_VERSION = "v21.0";
const GRAPH_URL = `https://graph.facebook.com/${GRAPH_VERSION}`;
// Base de la API de Instagram cuando se conecta por su propio login
// (instagram.com) en vez de por Facebook — usa un dominio y un token
// completamente distintos al de anuncios/páginas.
const GRAPH_INSTAGRAM_URL = `https://graph.instagram.com/${GRAPH_VERSION}`;

export type MetaConexion = {
  id: string;
  cliente_nombre: string;
  ad_account_id: string | null;
  page_id: string | null;
  instagram_business_id: string | null;
  access_token: string;
  token_expira_en: string | null;
  // Token separado del de anuncios — sale del login de Instagram
  // (ver buildInstagramAuthUrl), no del login de Facebook.
  instagram_access_token: string | null;
  instagram_username?: string | null;
  guia_marca?: string | null;
  instagram_scopes?: string[] | null;
};

export type MetaInsightRow = {
  campaign_name: string;
  spend: string;
  impressions: string;
  reach: string;
  clicks: string;
  cpc: string;
  cpm: string;
  ctr: string;
  frequency?: string;
  actions?: AccionMeta[];
  // Dinero de cada conversión (lo que vale la venta). Sin esto no hay ROAS:
  // Meta solo diría cuántas compras, no cuánto vendieron.
  action_values?: AccionMeta[];
  purchase_roas?: AccionMeta[];
  date_start?: string;
  date_stop?: string;
};

function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name} (configuración de Meta). Revisa .env.local.`);
  }
  return value;
}

// -------- OAuth: conectar la cuenta de un cliente --------

export function buildAuthUrl(state: string): string {
  const appId = env("META_APP_ID");
  const redirectUri = env("META_REDIRECT_URI");
  // Este flujo pasa por el diálogo de FACEBOOK (facebook.com/dialog/oauth),
  // que solo entiende permisos de anuncios/páginas. Los permisos de
  // Instagram (instagram_business_basic, etc.) pertenecen al producto
  // separado "Instagram API with Instagram Login", cuyo diálogo es
  // instagram.com — no se pueden pedir aquí, Facebook los rechaza con
  // "Invalid Scopes". El contenido orgánico de Instagram se conecta con un
  // flujo aparte (ver /api/meta/instagram-connect).
  // pages_read_engagement se agregó para poder leer publicaciones de la
  // Página de Facebook y usar la Business Discovery API (competencia
  // pública) — sin este permiso, ambas fallan con "missing permission".
  const scopes = ["ads_read", "pages_show_list", "business_management", "pages_read_engagement"].join(",");
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    scope: scopes,
    response_type: "code",
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

async function graphFetch<T>(
  path: string,
  params: Record<string, string> = {},
  base: string = GRAPH_URL
): Promise<T> {
  const url = new URL(`${base}${path}`);
  Object.entries(params).forEach(([k, v]) => {
    // Un valor vacío (o el string "undefined", que es lo que deja
    // searchParams.set cuando le pasan undefined) hace que Meta no pueda
    // resolver el contexto de la app y conteste "Unsupported request -
    // method type: get", un error que no dice nada de lo que pasó de
    // verdad. Mejor fallar acá, nombrando el parámetro.
    if (v === undefined || v === null || v === "" || v === "undefined" || v === "null") {
      throw new Error(`Graph API ${path} -> falta el parámetro "${k}" (llegó vacío)`);
    }
    url.searchParams.set(k, v);
  });
  const res = await fetch(url.toString(), { cache: "no-store" });
  const body = await res.json();
  if (!res.ok) {
    const mensaje = body?.error?.message ?? `HTTP ${res.status}`;
    // El código y el fbtrace_id son lo único que sirve para rastrear un
    // error con Meta: sin ellos el mensaje suelto no se puede investigar.
    const codigo = body?.error?.code ? ` [código ${body.error.code}]` : "";
    const traza = body?.error?.fbtrace_id ? ` (fbtrace ${body.error.fbtrace_id})` : "";
    throw new Error(`Graph API ${path} -> ${mensaje}${codigo}${traza}`);
  }
  return body as T;
}

// Igual que graphFetch pero por POST con el cuerpo form-urlencoded. Se usa
// como reintento cuando Meta rechaza un GET con "Unsupported request".
async function graphPostForm<T>(path: string, params: Record<string, string>, base: string): Promise<T> {
  const body = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === "" || v === "undefined" || v === "null") {
      throw new Error(`Graph API POST ${path} -> falta el parámetro "${k}" (llegó vacío)`);
    }
    body.set(k, v);
  });
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const mensaje = data?.error?.message ?? `HTTP ${res.status}`;
    const codigo = data?.error?.code ? ` [código ${data.error.code}]` : "";
    const traza = data?.error?.fbtrace_id ? ` (fbtrace ${data.error.fbtrace_id})` : "";
    throw new Error(`Graph API POST ${path} -> ${mensaje}${codigo}${traza}`);
  }
  return data as T;
}

export async function exchangeCodeForToken(code: string): Promise<string> {
  const appId = env("META_APP_ID");
  const appSecret = env("META_APP_SECRET");
  const redirectUri = env("META_REDIRECT_URI");
  const data = await graphFetch<{ access_token: string }>("/oauth/access_token", {
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  });
  return data.access_token;
}

// Fecha de vencimiento del token a partir de expires_in (segundos). Meta NO
// manda expires_in cuando el token no vence (p. ej. cuentas de negocio); antes
// eso daba new Date(NaN) → "Invalid time value" al conectar. null = no vence
// (el cron de refresco ignora los null).
export function fechaExpiracion(expires_in?: number | null): string | null {
  return typeof expires_in === "number" && Number.isFinite(expires_in) && expires_in > 0
    ? new Date(Date.now() + expires_in * 1000).toISOString()
    : null;
}

// Cambia el token de corta duración (~horas) por uno de larga duración
// (~60 días) — el que se guarda en Supabase.
export async function exchangeForLongLivedToken(shortLivedToken: string): Promise<{ access_token: string; expires_in?: number }> {
  const appId = env("META_APP_ID");
  const appSecret = env("META_APP_SECRET");
  return graphFetch("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortLivedToken,
  });
}

// -------- OAuth: conectar Instagram (login separado, instagram.com) --------
//
// Usa credenciales distintas a META_APP_ID/META_APP_SECRET: el "Instagram
// App ID" / "Instagram App Secret" que aparecen en el panel de Meta bajo
// Instagram > Configuración de la API. El token que resulta solo sirve
// contra graph.instagram.com, no contra graph.facebook.com.

export function buildInstagramAuthUrl(state: string): string {
  const appId = env("META_INSTAGRAM_APP_ID");
  const redirectUri = env("META_INSTAGRAM_REDIRECT_URI");
  const scopes = [
    "instagram_business_basic",
    "instagram_business_manage_insights",
    "instagram_business_manage_comments",
    "instagram_business_manage_messages",
  ].join(",");
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes,
    state,
  });
  return `https://www.instagram.com/oauth/authorize?${params.toString()}`;
}

// El intercambio inicial de código -> token es distinto al de Facebook:
// va por POST con form-urlencoded (no query params) a api.instagram.com,
// y de una vez devuelve el user_id de la cuenta de Instagram.
export async function exchangeInstagramCode(
  code: string
): Promise<{ accessToken: string; instagramUserId: string }> {
  const appId = env("META_INSTAGRAM_APP_ID");
  const appSecret = env("META_INSTAGRAM_APP_SECRET");
  const redirectUri = env("META_INSTAGRAM_REDIRECT_URI");

  const body = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
  });

  const res = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  // user_id llega como NÚMERO en el JSON y puede pasar de 2^53: JSON.parse lo
  // redondea y se guarda un ID que no existe (le pasó a la Dra. Ingrid:
  // ...681 quedó como ...680). Se saca del texto crudo, nunca del número.
  const texto = await res.text();
  const data = JSON.parse(texto);
  if (!res.ok) {
    throw new Error(`Instagram OAuth -> ${data?.error_message ?? texto}`);
  }
  const idCrudo = texto.match(/"user_id"\s*:\s*"?(\d+)"?/)?.[1] ?? String(data.user_id);

  // Instagram devuelve el token de dos formas según la configuración de la
  // app: plano ({access_token, user_id}) o envuelto ({data:[{...}]}). Si solo
  // se lee la plana, con la envuelta sale accessToken = undefined, el canje a
  // token largo se manda con access_token=undefined y Meta contesta
  // "Unsupported request - method type: get", que no dice nada del problema
  // real. Se aceptan las dos.
  const accessToken: string | undefined =
    data?.access_token ?? (Array.isArray(data?.data) ? data.data[0]?.access_token : undefined);
  if (!accessToken) {
    // Se nombran las llaves que llegaron, nunca sus valores: acá viaja el
    // token de la cuenta del cliente.
    const llaves = Object.keys(data ?? {}).join(", ") || "ninguna";
    throw new Error(
      `Instagram OAuth -> la respuesta no trae access_token (llaves recibidas: ${llaves})`
    );
  }

  return { accessToken, instagramUserId: idCrudo };
}

// id (como texto, exacto) y username de la cuenta dueña del token. Es la
// fuente confiable del ID: Graph devuelve los IDs como strings.
export async function fetchInstagramMe(
  accessToken: string
): Promise<{ id: string; userId: string | null; username: string | null }> {
  const data = await graphFetch<{ id: string; user_id?: string | number; username?: string }>(
    "/me",
    { fields: "id,user_id,username", access_token: accessToken },
    GRAPH_INSTAGRAM_URL
  );
  // user_id = id de cuenta profesional; es el que llega en los webhooks.
  return { id: String(data.id), userId: data.user_id != null ? String(data.user_id) : null, username: data.username ?? null };
}

// Suscribe la cuenta de Instagram a los avisos (webhooks) de la app. Configurar
// el webhook en Meta Developers no basta: con "Instagram API with Instagram
// Login" cada cuenta debe suscribirse con su propio token, o Meta no envía sus
// comentarios ni sus DMs. Requiere los permisos de comentarios y mensajes.
export async function suscribirInstagramAAvisos(accessToken: string): Promise<void> {
  const url = new URL(`${GRAPH_INSTAGRAM_URL}/me/subscribed_apps`);
  url.searchParams.set("subscribed_fields", "comments,messages,messaging_postbacks");
  url.searchParams.set("access_token", accessToken);
  const res = await fetch(url.toString(), { method: "POST", cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) {
    const mensaje = body?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`No se pudo suscribir la cuenta a los avisos de Meta: ${mensaje}`);
  }
}

// Cambia el token corto (~1h) por uno de larga duración (~60 días).
export async function exchangeInstagramLongLivedToken(
  shortLivedToken: string
): Promise<{ access_token: string; expires_in?: number }> {
  const appSecret = env("META_INSTAGRAM_APP_SECRET");
  const params = { grant_type: "ig_exchange_token", client_secret: appSecret, access_token: shortLivedToken };
  try {
    // La documentación de Meta dice GET y sin versión.
    return await graphFetch("/access_token", params, "https://graph.instagram.com");
  } catch (err) {
    const motivo = err instanceof Error ? err.message : String(err);
    if (!esRechazoDelMetodo(motivo)) throw err;
    // Con un token corto y válido Meta contesta "Unsupported request -
    // method type: get" (visto en producción el 2 de diciembre), aunque el
    // mismo endpoint acepta GET y POST con un token inválido (responde 190).
    // Se reintenta por POST antes de rendirse.
    return graphPostForm("/access_token", params, "https://graph.instagram.com");
  }
}

// Vida del token CORTO de Instagram: 1 hora. Comprobado en producción el 2 de
// diciembre: el token de One Star, guardado sin canje, venció a la hora exacta.
export const VIDA_TOKEN_CORTO_INSTAGRAM_SEG = 3600;

/**
 * Meta rechazó la llamada por el método ("Unsupported request - method type:
 * get", código 100). Con un token inválido el mismo endpoint contesta 190, así
 * que no es que el endpoint no exista.
 */
export function esRechazoDelMetodo(mensaje: string): boolean {
  return /unsupported request/i.test(mensaje) || /\[código 100\]/.test(mensaje);
}

/**
 * Renueva un token LARGO de Instagram por otros 60 días: ig_refresh_token, que
 * es lo que documenta Meta para tokens largos (el canje es solo de corto a
 * largo). Meta exige que tenga al menos 24 horas.
 */
export async function refrescarTokenInstagram(
  tokenLargo: string
): Promise<{ access_token: string; expires_in?: number }> {
  return graphFetch(
    "/refresh_access_token",
    { grant_type: "ig_refresh_token", access_token: tokenLargo },
    "https://graph.instagram.com"
  );
}

// El token que se guarda al conectar Instagram, con su vencimiento REAL.
//
// Si Meta entrega el token de 60 días, se guarda con su expires_in. Si no, se
// guarda el corto con su vida real (1 hora) y un aviso que lo dice claro: así
// nadie cree que la conexión quedó lista cuando se va a caer en una hora.
// (El 2 de diciembre se guardó un corto sin fecha y el portal de One Star se
// quedó vacío a la hora sin que nada lo avisara.)
export async function tokenInstagramDeLargaDuracion(
  tokenInicial: string
): Promise<{ access_token: string; expires_in?: number; aviso?: string }> {
  // Solo el tipo de token (IGAA = Instagram Login, EAA = Facebook), nunca el
  // token: ayuda a saber qué producto de Meta lo emitió.
  const tipo = tokenInicial.slice(0, 4);
  try {
    const largo = await exchangeInstagramLongLivedToken(tokenInicial);
    if (largo?.access_token) return largo;
  } catch (errCanje) {
    const motivo = errCanje instanceof Error ? errCanje.message : "error desconocido";
    return {
      access_token: tokenInicial,
      expires_in: VIDA_TOKEN_CORTO_INSTAGRAM_SEG,
      aviso: `Instagram quedó conectado SOLO POR 1 HORA: Meta no entregó el token de 60 días (token tipo ${tipo}). ${motivo}`,
    };
  }
  return {
    access_token: tokenInicial,
    expires_in: VIDA_TOKEN_CORTO_INSTAGRAM_SEG,
    aviso: `Instagram quedó conectado SOLO POR 1 HORA: Meta respondió el canje sin access_token (token tipo ${tipo}).`,
  };
}

/**
 * Por qué una conexión de Instagram no lee nada. Devuelve null si responde
 * bien, o el mensaje de Meta tal cual (sin el token). Para diagnosticar: las
 * funciones de lectura se tragan sus errores y dejan la pantalla vacía.
 */
export async function diagnosticarInstagram(conexion: MetaConexion): Promise<string | null> {
  if (!conexion.instagram_access_token) return "la conexión no tiene token de Instagram";
  if (!conexion.instagram_business_id) return "la conexión no tiene el id de la cuenta de Instagram";
  try {
    await graphFetch(
      "/me",
      { fields: "id,user_id,username", access_token: conexion.instagram_access_token },
      GRAPH_INSTAGRAM_URL
    );
  } catch (err) {
    return `token: ${err instanceof Error ? err.message : String(err)}`;
  }
  try {
    await graphFetch(
      `/${conexion.instagram_business_id}`,
      { fields: "id,username", access_token: conexion.instagram_access_token },
      GRAPH_INSTAGRAM_URL
    );
  } catch (err) {
    return `cuenta ${conexion.instagram_business_id}: ${err instanceof Error ? err.message : String(err)}`;
  }
  return null;
}

// Nombre de usuario de la cuenta que autorizó — solo para mostrarlo en el
// dashboard y confirmar que se conectó la cuenta correcta.
export async function fetchInstagramUsername(accessToken: string, instagramUserId: string): Promise<string> {
  const data = await graphFetch<{ username: string }>(
    `/${instagramUserId}`,
    { fields: "username", access_token: accessToken },
    GRAPH_INSTAGRAM_URL
  );
  return data.username;
}

export type InstagramPerfil = {
  id: string;
  username: string;
  followers_count?: number;
  media_count?: number;
};

export async function fetchInstagramPerfil(conexion: MetaConexion): Promise<InstagramPerfil | null> {
  if (!conexion.instagram_business_id || !conexion.instagram_access_token) return null;
  try {
    const data = await graphFetch<{
      id: string;
      username: string;
      followers_count?: number;
      media_count?: number;
    }>(
      `/${conexion.instagram_business_id}`,
      { fields: "id,username,followers_count,media_count", access_token: conexion.instagram_access_token },
      GRAPH_INSTAGRAM_URL
    );
    return {
      id: String(data.id),
      username: data.username,
      followers_count: data.followers_count !== undefined ? Number(data.followers_count) : undefined,
      media_count: data.media_count !== undefined ? Number(data.media_count) : undefined,
    };
  } catch {
    return null;
  }
}

export type CuentaDisponible = {
  ad_account_id: string;
  ad_account_name: string;
  business_name: string | null;
  page_id: string | null;
  page_name: string | null;
  instagram_business_id: string | null;
};

// Trae las cuentas de anuncios y páginas a las que el usuario que autorizó
// el login le dio acceso a la App — para que elija cuál conectar a qué
// cliente. Una misma persona (ej. la cuenta de Facebook de un familiar)
// puede tener acceso a varios portafolios de Business Manager distintos,
// así que se incluye el nombre del portafolio (business.name) para que se
// pueda distinguir de un vistazo cuál es la cuenta correcta.
export async function fetchCuentasDisponibles(accessToken: string): Promise<CuentaDisponible[]> {
  const cuentas = await graphFetch<{
    data: { account_id: string; name: string; business?: { name: string } }[];
  }>("/me/adaccounts", { access_token: accessToken, fields: "account_id,name,business" });
  const paginas = await graphFetch<{
    data: { id: string; name: string; instagram_business_account?: { id: string } }[];
  }>("/me/accounts", {
    access_token: accessToken,
    fields: "id,name,instagram_business_account",
  });

  const primeraPagina = paginas.data[0];

  return cuentas.data.map((c) => ({
    ad_account_id: `act_${c.account_id}`,
    ad_account_name: c.name,
    business_name: c.business?.name ?? null,
    page_id: primeraPagina?.id ?? null,
    page_name: primeraPagina?.name ?? null,
    instagram_business_id: primeraPagina?.instagram_business_account?.id ?? null,
  }));
}

// La Graph API devuelve el gasto en la moneda REAL de la cuenta de
// anuncios (puede ser COP, no siempre USD) — sin esto, el dashboard
// mostraba pesos colombianos con el símbolo de dólar, un error grave de
// interpretación, no solo de formato.
export async function fetchMonedaCuentaAnuncios(conexion: MetaConexion): Promise<string> {
  if (!conexion.ad_account_id) return "USD";
  try {
    const data = await graphFetch<{ currency: string }>(`/${conexion.ad_account_id}`, {
      access_token: conexion.access_token ?? "",
      fields: "currency",
    });
    return data.currency;
  } catch {
    return "USD";
  }
}

// -------- Métricas: leer una cuenta ya conectada --------

export type MetaInsightOpts = {
  since?: string;
  until?: string;
  level?: "campaign" | "ad" | "account";
  time_increment?: number | string;
  breakdowns?: string;
};

export type MetaAdInsightRow = {
  ad_id?: string;
  ad_name?: string;
  campaign_name: string;
  spend: string;
  impressions: string;
  reach: string;
  clicks: string;
  cpc: string;
  cpm: string;
  ctr: string;
  frequency?: string;
  actions?: AccionMeta[];
  action_values?: AccionMeta[];
  purchase_roas?: AccionMeta[];
  video_play_actions?: AccionMeta[];
  video_thruplay_watched_actions?: AccionMeta[];
  date_start?: string;
  date_stop?: string;
};

export async function fetchInsights(
  conexion: MetaConexion,
  opts: MetaInsightOpts = {}
): Promise<MetaInsightRow[]> {
  if (!conexion.ad_account_id) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene cuenta de anuncios asociada.`);
  }
  const fields = [
    "campaign_name",
    "spend",
    "impressions",
    "reach",
    "clicks",
    "cpc",
    "cpm",
    "ctr",
    "frequency",
    "actions",
    // Valor de las compras y ROAS que calcula Meta con su atribución. Sin
    // estos dos el dashboard no podía mostrar ROAS: nunca pedía el dinero.
    "action_values",
    "purchase_roas",
  ];
  if (opts.level === "ad") {
    // ThruPlay (15 s o el video completo) para el Hold Rate. Las vistas de
    // 3 segundos vienen en actions como 'video_view'.
    fields.push("ad_id", "ad_name", "video_play_actions", "video_thruplay_watched_actions");
  }

  const params: Record<string, string> = {
    access_token: conexion.access_token,
    level: opts.level ?? "campaign",
    fields: fields.join(","),
  };
  if (opts.time_increment !== undefined) {
    params.time_increment = String(opts.time_increment);
  }
  if (opts.breakdowns) {
    params.breakdowns = opts.breakdowns;
  }
  if (opts.since && opts.until) {
    params.time_range = JSON.stringify({ since: opts.since, until: opts.until });
  } else {
    params.date_preset = "last_30d";
  }
  const data = await graphFetch<{ data: MetaInsightRow[] }>(
    `/${conexion.ad_account_id}/insights`,
    params
  );
  return data.data ?? [];
}

export async function fetchInsightsDiarios(
  conexion: MetaConexion,
  opts: { since?: string; until?: string } = {}
): Promise<
  {
    fecha: string;
    gasto: number;
    impresiones: number;
    clics: number;
    resultados: number;
    compras: number;
    valorCompras: number;
  }[]
> {
  const filas = await fetchInsights(conexion, {
    ...opts,
    level: "account",
    time_increment: "1",
  });
  return filas.map((f: MetaInsightRow) => {
    // Antes esto sumaba TODAS las acciones del día (likes, reproducciones,
    // clics...) y la gráfica diaria no cuadraba con los totales del panel.
    const c = leerConversiones(f);
    return {
      fecha: f.date_start ?? "",
      gasto: Number(f.spend) || 0,
      impresiones: Number(f.impressions) || 0,
      clics: Number(f.clicks) || 0,
      resultados: c.resultados,
      compras: c.compras,
      valorCompras: c.valorCompras,
    };
  });
}

export async function fetchAdsCreativesInsights(
  conexion: MetaConexion,
  opts: { since?: string; until?: string } = {}
): Promise<MetaAdInsightRow[]> {
  const filas = await fetchInsights(conexion, {
    ...opts,
    level: "ad",
  });
  return filas as MetaAdInsightRow[];
}

// -------- Informe semanal y vigía de campañas --------

export type FilaCampana = {
  campaign_id?: string;
  campaign_name: string;
  spend: string;
  impressions?: string;
  clicks?: string;
  actions?: AccionMeta[];
  action_values?: AccionMeta[];
  purchase_roas?: AccionMeta[];
};

// Una sola llamada por cuenta y periodo, a nivel campaña y con el id de la
// campaña (fetchInsights no lo pide), para cruzar periodos sin depender del
// nombre.
export async function fetchInsightsPorCampana(
  conexion: MetaConexion,
  since: string,
  until: string
): Promise<FilaCampana[]> {
  if (!conexion.ad_account_id) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene cuenta de anuncios asociada.`);
  }
  const data = await graphFetch<{ data: FilaCampana[] }>(`/${conexion.ad_account_id}/insights`, {
    access_token: conexion.access_token,
    level: "campaign",
    fields: "campaign_id,campaign_name,spend,impressions,clicks,actions,action_values,purchase_roas",
    time_range: JSON.stringify({ since, until }),
    limit: "500",
  });
  return data.data ?? [];
}

export type EstadoCuentaAnuncios = {
  account_status?: number;
  disable_reason?: number;
  currency?: string;
  // Ambos en la unidad mínima de la moneda: solo se usan como proporción.
  spend_cap?: string;
  amount_spent?: string;
};

export async function fetchEstadoCuentaAnuncios(conexion: MetaConexion): Promise<EstadoCuentaAnuncios> {
  if (!conexion.ad_account_id) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene cuenta de anuncios asociada.`);
  }
  return graphFetch<EstadoCuentaAnuncios>(`/${conexion.ad_account_id}`, {
    access_token: conexion.access_token,
    fields: "account_status,disable_reason,currency,spend_cap,amount_spent",
  });
}

export type CampanaActiva = {
  id: string;
  name: string;
  effective_status?: string;
  // Presupuestos en la unidad mínima de la moneda: solo se usan como proporción.
  daily_budget?: string;
  lifetime_budget?: string;
  budget_remaining?: string;
};

export async function fetchCampanasActivas(conexion: MetaConexion): Promise<CampanaActiva[]> {
  if (!conexion.ad_account_id) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene cuenta de anuncios asociada.`);
  }
  const data = await graphFetch<{ data: CampanaActiva[] }>(`/${conexion.ad_account_id}/campaigns`, {
    access_token: conexion.access_token,
    fields: "id,name,effective_status,daily_budget,lifetime_budget,budget_remaining",
    effective_status: JSON.stringify(["ACTIVE"]),
    limit: "200",
  });
  return data.data ?? [];
}

// -------- Instagram: contenido orgánico (reels, imágenes, carruseles, historias) --------

export type InstagramMedia = {
  id: string;
  caption: string | null;
  media_type: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";
  // REELS / STORY / FEED (viene distinto según el tipo real de la publicación).
  media_product_type: string;
  timestamp: string;
  permalink: string;
  // thumbnail_url solo viene en videos/reels — para fotos hay que usar
  // media_url. Se combinan en imagenUrl para no tener que decidirlo en la UI.
  imagenUrl: string | null;
  metricas: Record<string, number>;
};

// Métricas válidas por tipo — pedirle a la Graph API una métrica que no
// aplica a ese tipo de media da error, así que se arma la lista según
// media_product_type en vez de pedir siempre las mismas.
function metricasParaTipo(mediaProductType: string): string[] {
  if (mediaProductType === "REELS") {
    // "plays" quedó obsoleta (Meta la reemplazó por "views") — pedirla
    // junto con las demás en un solo llamado hacía fallar TODO el paquete
    // (la API rechaza la lista completa si una sola métrica no es válida),
    // lo que dejaba en blanco hasta el alcance. Confirmado contra la API en
    // vivo: la lista vigente ya no incluye "plays". ig_reels_avg_watch_time
    // y ig_reels_video_view_total_time sí están vigentes (confirmado en vivo).
    // reels_skip_rate: % de reproducciones que se saltaron el reel en los
    // primeros 3 segundos — confirmado en vivo, combina bien con el resto.
    return [
      "reach",
      "likes",
      "comments",
      "shares",
      "saved",
      "views",
      "total_interactions",
      "ig_reels_avg_watch_time",
      "ig_reels_video_view_total_time",
      "reels_skip_rate",
    ];
  }
  if (mediaProductType === "STORY") {
    // Las historias expiran a las 24h — solo se pueden leer mientras siguen
    // activas. "exits"/"taps_forward"/"taps_back" quedaron obsoletas
    // (confirmado en vivo) — "navigation" es el reemplazo vigente: no
    // desglosa por tipo de acción, es un solo número (total de avances +
    // retrocesos + salidas), confirmado en vivo.
    return ["reach", "replies", "navigation", "total_interactions"];
  }
  // Publicaciones normales de feed: foto, video o carrusel. Se incluye
  // "views" también por si es un video de feed (no reel).
  return ["reach", "likes", "comments", "shares", "saved", "views", "total_interactions"];
}

async function pedirMetricaUnica(mediaId: string, metric: string, accessToken: string): Promise<number | null> {
  try {
    const data = await graphFetch<{ data: { name: string; values: { value: number }[] }[] }>(
      `/${mediaId}/insights`,
      { access_token: accessToken, metric },
      GRAPH_INSTAGRAM_URL
    );
    return data.data?.[0]?.values?.[0]?.value ?? null;
  } catch {
    return null;
  }
}

async function fetchInsightsDeMedia(mediaId: string, mediaProductType: string, accessToken: string): Promise<Record<string, number>> {
  const metricas = metricasParaTipo(mediaProductType);
  try {
    const data = await graphFetch<{ data: { name: string; values: { value: number }[] }[] }>(
      `/${mediaId}/insights`,
      { access_token: accessToken, metric: metricas.join(",") },
      GRAPH_INSTAGRAM_URL
    );
    const out: Record<string, number> = {};
    for (const m of data.data) {
      out[m.name] = m.values?.[0]?.value ?? 0;
    }
    return out;
  } catch {
    // Si UNA sola métrica de la lista no aplica a esta publicación, la API
    // rechaza el pedido completo y antes se perdían todas las demás. Ahora
    // se piden una por una para quedarse con las que sí respondan.
    const out: Record<string, number> = {};
    await Promise.all(
      metricas.map(async (metric) => {
        const valor = await pedirMetricaUnica(mediaId, metric, accessToken);
        if (valor !== null) out[metric] = valor;
      })
    );
    return out;
  }
}

// Trae las últimas publicaciones (feed + reels) de la cuenta de Instagram
// conectada, con sus métricas. Las historias no se incluyen aquí porque
// expiran a las 24h y /media no las lista — ver fetchInstagramStoriesActivas.
export async function fetchInstagramMedia(conexion: MetaConexion, limite = 50): Promise<InstagramMedia[]> {
  if (!conexion.instagram_business_id || !conexion.instagram_access_token) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene Instagram conectado.`);
  }
  const token = conexion.instagram_access_token;
  const lista = await graphFetch<{
    data: {
      id: string;
      caption?: string;
      media_type: InstagramMedia["media_type"];
      media_product_type: string;
      timestamp: string;
      permalink: string;
      thumbnail_url?: string;
      media_url?: string;
      like_count?: number;
      comments_count?: number;
    }[];
  }>(
    `/${conexion.instagram_business_id}/media`,
    {
      access_token: token,
      fields:
        "id,caption,media_type,media_product_type,timestamp,permalink,thumbnail_url,media_url,like_count,comments_count",
      limit: String(limite),
    },
    GRAPH_INSTAGRAM_URL
  );

  const conMetricas = await Promise.all(
    lista.data.map(async (m) => {
      const metricas = await fetchInsightsDeMedia(m.id, m.media_product_type, token);
      // like_count/comments_count vienen del objeto de la publicación, no
      // de Insights — casi nunca fallan, así que sirven de respaldo cuando
      // Insights no trae esas dos métricas para este tipo de publicación.
      if (metricas.likes === undefined && m.like_count !== undefined) metricas.likes = m.like_count;
      if (metricas.comments === undefined && m.comments_count !== undefined) metricas.comments = m.comments_count;
      return {
        id: m.id,
        caption: m.caption ?? null,
        media_type: m.media_type,
        media_product_type: m.media_product_type,
        timestamp: m.timestamp,
        permalink: m.permalink,
        imagenUrl: m.thumbnail_url ?? m.media_url ?? null,
        metricas,
      };
    })
  );

  return conMetricas;
}

// Datos básicos (texto, miniatura, enlace) de publicaciones concretas, sin pedir
// métricas. Las que Meta no devuelva (borradas, historias vencidas) se omiten.
export async function fetchInstagramMediaBasico(
  conexion: MetaConexion,
  mediaIds: string[]
): Promise<Record<string, { caption: string | null; permalink: string | null; imagenUrl: string | null }>> {
  const token = conexion.instagram_access_token;
  if (!token || mediaIds.length === 0) return {};
  const out: Record<string, { caption: string | null; permalink: string | null; imagenUrl: string | null }> = {};
  await Promise.all(
    mediaIds.map(async (id) => {
      try {
        const m = await graphFetch<{
          caption?: string;
          permalink?: string;
          thumbnail_url?: string;
          media_url?: string;
        }>(
          `/${id}`,
          { access_token: token, fields: "caption,permalink,thumbnail_url,media_url" },
          GRAPH_INSTAGRAM_URL
        );
        out[id] = {
          caption: m.caption ?? null,
          permalink: m.permalink ?? null,
          imagenUrl: m.thumbnail_url ?? m.media_url ?? null,
        };
      } catch {
        // publicación no disponible: el reporte la muestra solo con su id
      }
    })
  );
  return out;
}

// Historias activas ahora mismo (últimas 24h) — es la única ventana en la
// que la Graph API las expone, no hay forma de ver historias ya vencidas.
export async function fetchInstagramStoriesActivas(conexion: MetaConexion): Promise<InstagramMedia[]> {
  if (!conexion.instagram_business_id || !conexion.instagram_access_token) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene Instagram conectado.`);
  }
  const token = conexion.instagram_access_token;
  // El máximo real que devuelve este edge son las historias activas de las
  // últimas 24h (Meta no pagina más allá de eso) — se pide un límite alto
  // solo por si acaso, no debería recortar nada real.
  const lista = await graphFetch<{
    data: {
      id: string;
      media_type: InstagramMedia["media_type"];
      timestamp: string;
      permalink: string;
      thumbnail_url?: string;
    }[];
  }>(
    `/${conexion.instagram_business_id}/stories`,
    { access_token: token, fields: "id,media_type,timestamp,permalink,thumbnail_url", limit: "100" },
    GRAPH_INSTAGRAM_URL
  );

  return Promise.all(
    lista.data.map(async (m) => ({
      id: m.id,
      caption: null,
      media_type: m.media_type,
      media_product_type: "STORY",
      timestamp: m.timestamp,
      permalink: m.permalink,
      imagenUrl: m.thumbnail_url ?? null,
      metricas: await fetchInsightsDeMedia(m.id, "STORY", token),
    }))
  );
}

// -------- Página de Facebook: contenido orgánico --------

export type FacebookPost = {
  id: string;
  message: string | null;
  createdTime: string;
  permalink: string;
  imagenUrl: string | null;
  metricas: Record<string, number>;
};

// Necesita un token de PÁGINA (distinto del token de usuario que se
// guarda al conectar anuncios) — se obtiene al vuelo, nunca se guarda en
// Supabase, para no acumular tokens de más.
async function obtenerTokenDePagina(pageId: string, accessToken: string): Promise<string> {
  const data = await graphFetch<{ access_token: string }>(`/${pageId}`, {
    access_token: accessToken,
    fields: "access_token",
  });
  return data.access_token;
}

// Metricas de post de Facebook con nombres vigentes al 2026 — varias de
// las clásicas (post_impressions, post_engaged_users) quedaron obsoletas
// (confirmado en vivo), igual que pasó con Instagram.
const METRICAS_POST_FACEBOOK = ["post_clicks", "post_video_views", "post_reactions_by_type_total"];

async function fetchInsightsDePostFacebook(postId: string, pageToken: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(
    METRICAS_POST_FACEBOOK.map(async (metric) => {
      try {
        const data = await graphFetch<{ data: { name: string; values: { value: number | Record<string, number> }[] }[] }>(
          `/${postId}/insights`,
          { access_token: pageToken, metric }
        );
        const valor = data.data?.[0]?.values?.[0]?.value;
        if (typeof valor === "number") out[metric] = valor;
        else if (valor && typeof valor === "object") {
          // post_reactions_by_type_total viene desglosado por tipo (like, love, etc.) — se suma.
          out[metric] = Object.values(valor).reduce((a, b) => a + b, 0);
        }
      } catch {
        // Post muy viejo o sin datos para esa métrica todavía.
      }
    })
  );
  return out;
}

export async function fetchFacebookPagePosts(conexion: MetaConexion, limite = 25): Promise<FacebookPost[]> {
  if (!conexion.page_id || !conexion.access_token) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene Página de Facebook asociada.`);
  }
  const pageToken = await obtenerTokenDePagina(conexion.page_id, conexion.access_token);
  const lista = await graphFetch<{
    data: { id: string; message?: string; created_time: string; permalink_url: string; full_picture?: string }[];
  }>(`/${conexion.page_id}/posts`, {
    access_token: pageToken,
    fields: "id,message,created_time,permalink_url,full_picture",
    limit: String(limite),
  });

  return Promise.all(
    lista.data.map(async (p) => ({
      id: p.id,
      message: p.message ?? null,
      createdTime: p.created_time,
      permalink: p.permalink_url,
      imagenUrl: p.full_picture ?? null,
      metricas: await fetchInsightsDePostFacebook(p.id, pageToken),
    }))
  );
}

// -------- Demografía de audiencia --------

export type DemografiaResultado = { dimension: string[]; valor: number };
export type InstagramDemografia = {
  edadGenero: DemografiaResultado[] | null;
  ciudad: DemografiaResultado[] | null;
  pais: DemografiaResultado[] | null;
};

async function pedirDemografia(
  igId: string,
  token: string,
  breakdown: string
): Promise<DemografiaResultado[] | null> {
  try {
    const data = await graphFetch<{
      data: {
        total_value?: {
          breakdowns?: { dimension_keys: string[]; results: { dimension_values: string[]; value: number }[] }[];
        };
      }[];
    }>(
      `/${igId}/insights`,
      {
        access_token: token,
        metric: "engaged_audience_demographics",
        period: "lifetime",
        metric_type: "total_value",
        breakdown,
      },
      GRAPH_INSTAGRAM_URL
    );
    const resultados = data.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [];
    if (resultados.length === 0) return null;
    return resultados
      .map((r) => ({ dimension: r.dimension_values, valor: r.value }))
      .sort((a, b) => b.valor - a.valor);
  } catch {
    // Meta exige un mínimo de audiencia (~100 personas) por desglose —
    // cuentas chicas simplemente no tienen este dato todavía, no es un bug.
    return null;
  }
}

export async function fetchInstagramDemografia(conexion: MetaConexion): Promise<InstagramDemografia> {
  if (!conexion.instagram_business_id || !conexion.instagram_access_token) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene Instagram conectado.`);
  }
  const token = conexion.instagram_access_token;
  const igId = conexion.instagram_business_id;
  const [edadGenero, ciudad, pais] = await Promise.all([
    pedirDemografia(igId, token, "age,gender"),
    pedirDemografia(igId, token, "city"),
    pedirDemografia(igId, token, "country"),
  ]);
  return { edadGenero, ciudad, pais };
}

// -------- Tendencia de la cuenta (alcance / visitas al perfil / seguidores en el tiempo) --------

export type PuntoDiario = { fecha: string; valor: number };

// Métricas a nivel de CUENTA (no por publicación) — sirven para ver la
// evolución día a día, no solo el corte de los últimos 30 días. No todas
// las cuentas tienen historial suficiente ni todas las métricas están
// disponibles según el tipo de cuenta, así que se piden una por una y se
// devuelve solo lo que sí respondió (igual que con las publicaciones).
export async function fetchInstagramTendenciaCuenta(
  conexion: MetaConexion,
  dias = 30
): Promise<Record<string, PuntoDiario[]>> {
  if (!conexion.instagram_business_id || !conexion.instagram_access_token) {
    throw new Error(`La conexión "${conexion.cliente_nombre}" no tiene Instagram conectado.`);
  }
  const token = conexion.instagram_access_token;
  const ahora = Math.floor(Date.now() / 1000);
  const metricas = ["reach", "profile_views", "follower_count"];

  // Meta exige rangos de máximo 30 días por llamado. Si se piden más (ej. 90 días),
  // se parte en bloques de 30 días hacia atrás y se concatenan ordenados.
  const ventanas: { desde: number; hasta: number }[] = [];
  let finVentana = ahora;
  let diasRestantes = dias;
  while (diasRestantes > 0) {
    const bloque = Math.min(diasRestantes, 30);
    const inicioVentana = finVentana - bloque * 86400;
    ventanas.unshift({ desde: inicioVentana, hasta: finVentana });
    finVentana = inicioVentana;
    diasRestantes -= bloque;
  }

  const resultado: Record<string, PuntoDiario[]> = {};

  await Promise.all(
    metricas.map(async (metric) => {
      const puntosMap = new Map<string, number>();
      for (const v of ventanas) {
        try {
          const data = await graphFetch<{
            data: { name: string; values: { value: number; end_time: string }[] }[];
          }>(
            `/${conexion.instagram_business_id}/insights`,
            {
              access_token: token,
              metric,
              period: "day",
              since: String(v.desde),
              until: String(v.hasta),
            },
            GRAPH_INSTAGRAM_URL
          );
          const serie = data.data?.[0]?.values ?? [];
          for (const item of serie) {
            puntosMap.set(item.end_time, item.value);
          }
        } catch {
          // Si falla un bloque o la métrica no está disponible en este tier, continúa
        }
      }

      if (puntosMap.size > 0) {
        resultado[metric] = Array.from(puntosMap.entries())
          .map(([fecha, valor]) => ({ fecha, valor }))
          .sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime());
      }
    })
  );

  return resultado;
}

// -------- Envío de mensajes y respuestas en Instagram (Graph API) --------

export async function enviarMensajeInstagramDirecto(
  accessToken: string,
  instagramUserId: string,
  recipientId: string,
  texto: string
): Promise<{ messageId?: string }> {
  const url = `${GRAPH_INSTAGRAM_URL}/${instagramUserId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text: texto },
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data?.error?.message ?? JSON.stringify(data);
    throw new Error(`Error enviando mensaje Instagram (${res.status}): ${errorMsg}`);
  }
  return { messageId: data.message_id ?? data.id };
}

export async function enviarRespuestaPrivadaComentario(
  accessToken: string,
  instagramUserId: string,
  commentId: string,
  texto: string
): Promise<{ messageId?: string }> {
  const url = `${GRAPH_INSTAGRAM_URL}/${instagramUserId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: { text: texto },
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data?.error?.message ?? JSON.stringify(data);
    throw new Error(`Error enviando respuesta privada a comentario (${res.status}): ${errorMsg}`);
  }
  return { messageId: data.message_id ?? data.id };
}

export async function publicarRespuestaComentario(
  accessToken: string,
  commentId: string,
  texto: string
): Promise<{ commentId?: string }> {
  const url = `${GRAPH_INSTAGRAM_URL}/${commentId}/replies`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      message: texto,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data?.error?.message ?? JSON.stringify(data);
    throw new Error(`Error publicando respuesta a comentario (${res.status}): ${errorMsg}`);
  }
  return { commentId: data.id };
}
