import { PageHeader } from "@/components/PageHeader";
import { ChatAsistente } from "@/components/asistente/ChatAsistente";

export default function AsistentePage() {
  return (
    <div className="flex flex-col gap-4 max-w-3xl mx-auto h-[calc(100vh-7rem)]">
      <PageHeader
        title="Asistente"
        subtitle="Pregunta por proyectos, carga del equipo, pauta o reuniones. Las tareas que pidas quedan en Aprobaciones."
      />
      <div className="flex-1 min-h-0">
        <ChatAsistente />
      </div>
    </div>
  );
}
