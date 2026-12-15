import type { HerramientaModulo } from "./base";
import { FINANCIERO } from "./financiero";
import { NOMINA } from "./nomina";
import { CRM } from "./crm";
import { PORTALES } from "./portales";

// Todas las herramientas por módulo del dashboard. Cada una se muestra solo
// si la persona tiene ese módulo hoy (ver visible() en base.ts).
export const HERRAMIENTAS_MODULOS: HerramientaModulo[] = [...FINANCIERO, ...NOMINA, ...CRM, ...PORTALES];
