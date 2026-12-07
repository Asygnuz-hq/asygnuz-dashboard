"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// Permiso de la PERSONA (aprueba_propuestas en profiles), no del tenant:
// la bandeja de aprobaciones la usan JM y el PM, no todo el equipo.
export function useApruebaPropuestas() {
  const [puede, setPuede] = useState(false);

  useEffect(() => {
    let cancelado = false;
    async function load() {
      const supabase = createClient();
      const { data } = await supabase.rpc("aprueba_propuestas");
      if (!cancelado) setPuede(Boolean(data));
    }
    load();
    return () => {
      cancelado = true;
    };
  }, []);

  return puede;
}
