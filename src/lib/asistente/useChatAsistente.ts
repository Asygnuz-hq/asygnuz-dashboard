"use client";

import { useState } from "react";

export type MensajeVista = { rol: "usuario" | "asistente"; texto: string; propuestas?: string[] };

// Estado y envío del chat del asistente. Lo comparten la burbuja del
// dashboard (/api/asistente) y la del portal de clientes
// (/api/portal/asistente): cambia el diseño, no el comportamiento.
export function useChatAsistente(endpoint: string, extra?: Record<string, string>) {
  const [mensajes, setMensajes] = useState<MensajeVista[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar(pregunta: string): Promise<void> {
    const limpia = pregunta.trim();
    if (!limpia || enviando) return;
    const historial: MensajeVista[] = [...mensajes, { rol: "usuario", texto: limpia }];
    setMensajes(historial);
    setEnviando(true);
    setError(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Solo los últimos 20 mensajes: alcanza para el contexto y acota el costo.
        body: JSON.stringify({ ...extra, mensajes: historial.slice(-20).map(({ rol, texto }) => ({ rol, texto })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "El asistente no pudo responder.");
        return;
      }
      setMensajes((m) => [...m, { rol: "asistente", texto: data.texto, propuestas: data.propuestas }]);
    } catch {
      setError("No hubo conexión con el servidor.");
    } finally {
      setEnviando(false);
    }
  }

  function reiniciar() {
    setMensajes([]);
    setError(null);
  }

  return { mensajes, enviando, error, enviar, reiniciar };
}
