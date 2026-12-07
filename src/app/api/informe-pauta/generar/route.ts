import { z } from "zod";
import { bodyValido } from "@/lib/api/validarBody";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { requireMarketingPauta } from "@/lib/informe/auth";
import { generarInformeSemanal } from "@/lib/informe/semanal";
import { ejecutarVigia } from "@/lib/informe/vigia";
import { mensajeDeErrorClaude } from "@/lib/propuestas/extraccion";
import { sinSecretos } from "@/lib/ia/claude";

export const maxDuration = 300;

const schema = z.object({
  tipo: z.enum(["informe", "vigia"]),
  forzar: z.boolean().optional(),
});

// POST /api/informe-pauta/generar — para no esperar al cron: un admin de
// ASYGNUZ genera el informe de la semana pasada (si no existe, o lo rehace
// con forzar) o corre el vigía ahora.
export async function POST(request: Request) {
  const auth = await requireMarketingPauta();
  if (auth instanceof Response) return auth;
  if (!auth.esAdmin || auth.tenantId !== ASYGNUZ_TENANT_ID) {
    return Response.json({ error: "Solo un admin de ASYGNUZ puede generar el informe." }, { status: 403 });
  }

  const validado = await bodyValido(request, schema);
  if (validado instanceof Response) return validado;

  try {
    if (validado.data.tipo === "vigia") return Response.json(await ejecutarVigia());
    return Response.json(await generarInformeSemanal({ forzar: validado.data.forzar === true }));
  } catch (err) {
    console.error("[informe-pauta/generar]", err);
    const mensaje = mensajeDeErrorClaude(err) ?? (err instanceof Error ? sinSecretos(err.message) : "No se pudo generar.");
    return Response.json({ error: mensaje }, { status: 502 });
  }
}
