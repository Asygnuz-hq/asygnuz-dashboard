// Permiso de Instagram (inicio de sesión de Instagram) para publicar. Aparte
// de publicarInstagram.ts para que lo puedan leer rutas que no publican.
export const PERMISO_PUBLICAR = "instagram_business_content_publish";

// Los que pide "Conectar Instagram" hoy (ver buildInstagramAuthUrl).
export const PERMISOS_INSTAGRAM_BASE = [
  "instagram_business_basic",
  "instagram_business_manage_insights",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
];
