import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { ChatAsistente } from "@/components/asistente/ChatAsistente";
import { ConectarClaude } from "@/components/asistente/ConectarClaude";

export default function AsistentePage() {
  return (
    <div className="flex flex-col gap-4 max-w-3xl mx-auto h-[calc(100vh-7rem)]">
      <PageHeader
        title="Asistente"
        subtitle="Pregunta por proyectos, carga del equipo, pauta o reuniones. Las tareas que pidas quedan en Aprobaciones."
      />
      <Link href="/asistente/conocimiento" className="text-xs text-muted underline self-start -mt-2">
        Contexto del asistente: lo que sabe del equipo, los clientes y los procesos →
      </Link>
      <ConectarClaude />
      <div className="flex-1 min-h-0">
        <ChatAsistente />
      </div>
    </div>
  );
}
