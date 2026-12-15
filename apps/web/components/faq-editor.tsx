"use client";
// Preguntas frecuentes como tarjetas tema → respuesta. Envía el mismo campo "faq" de antes ("tema: texto" por línea),
// así la Server Action y la API no cambian. Los temas conocidos guardan su clave corta (p. ej. "telefono", que el
// asistente usa en urgencias) y se muestran con un nombre amable.
import { useState } from "react";
import { Icon } from "@/components/icons";

const FAQ_TOPICS: Record<string, { label: string; example: string; why?: string }> = {
  horario: { label: "Horario de atención", example: "Lunes a viernes de 8:00 a. m. a 6:00 p. m. Sábados de 8:00 a. m. a 12:00 m." },
  telefono: { label: "Teléfono de la clínica", example: "809 555 1234", why: "Lo da el asistente en una urgencia." },
  pagos: { label: "Formas de pago", example: "Efectivo, tarjeta y transferencia." },
  seguros: { label: "Seguros médicos", example: "Aceptamos los principales seguros; confirma tu cobertura con recepción." },
  ubicacion: { label: "Cómo llegar", example: "Frente al parque, segundo piso del edificio azul." },
  parqueo: { label: "Parqueo", example: "Parqueo gratis para pacientes." },
  preparacion: { label: "Antes de la cita", example: "Llega 10 minutos antes y trae tu cédula y carnet del seguro." },
};

type Row = { key: string; text: string };
const field =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none focus:ring-3 focus:ring-teal-600/15";

export function FaqEditor({ faq }: { faq: Record<string, string> | null }) {
  const [rows, setRows] = useState<Row[]>(() => Object.entries(faq ?? {}).map(([key, text]) => ({ key, text })));
  const update = (i: number, r: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const missing = Object.keys(FAQ_TOPICS).filter((k) => !rows.some((r) => r.key === k));
  // Una línea por tema; sin ":" en el tema ni saltos en la respuesta, que romperían el formato.
  const value = rows
    .filter((r) => r.key.trim() && r.text.trim())
    .map((r) => `${r.key.replace(/:/g, "").trim()}: ${r.text.replace(/\s*\n\s*/g, " ").trim()}`)
    .join("\n");

  return (
    <div className="flex flex-col gap-3">
      <input type="hidden" name="faq" value={value} />
      {!rows.some((r) => r.key === "telefono") && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
          Falta el teléfono de la clínica: en una urgencia el asistente no podrá dar un número al que llamar.
        </p>
      )}

      <div className="grid gap-3 xl:grid-cols-2">
      {rows.map((r, i) => {
        const known = FAQ_TOPICS[r.key];
        return (
          <div key={i} className="rounded-xl border border-stone-200 bg-stone-50/60 p-4">
            <div className="flex items-center gap-3">
              {known ? (
                <p className="flex-1 text-sm font-semibold text-stone-900">
                  {known.label}
                  {known.why && <span className="ml-2 text-xs font-normal text-stone-500">{known.why}</span>}
                </p>
              ) : (
                <input
                  aria-label="Tema"
                  value={r.key}
                  maxLength={40}
                  required
                  placeholder="Tema, p. ej.: Garantía de los trabajos"
                  onChange={(e) => update(i, { key: e.target.value })}
                  className={`${field} flex-1 font-semibold`}
                />
              )}
              <button
                type="button"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200 hover:text-red-700"
                title="Quitar"
              >
                <Icon name="close" className="size-4" />
                <span className="sr-only">Quitar {known?.label ?? r.key}</span>
              </button>
            </div>
            <textarea
              aria-label={`Respuesta: ${known?.label ?? r.key}`}
              value={r.text}
              rows={2}
              maxLength={1000}
              required
              placeholder={known?.example ?? "Lo que el asistente debe responder"}
              onChange={(e) => update(i, { text: e.target.value })}
              className={`${field} mt-2 resize-y`}
            />
          </div>
        );
      })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-stone-500">Añadir:</span>
        {missing.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setRows((rs) => [...rs, { key: k, text: "" }])}
            className="flex items-center gap-1 rounded-full border border-stone-300 bg-white px-3 py-1 text-sm text-stone-700 hover:border-teal-600 hover:bg-teal-50 hover:text-teal-900"
          >
            <Icon name="plus" className="size-3.5" /> {FAQ_TOPICS[k].label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setRows((rs) => [...rs, { key: "", text: "" }])}
          className="flex items-center gap-1 rounded-full border border-dashed border-stone-400 px-3 py-1 text-sm text-stone-700 hover:border-teal-600 hover:text-teal-900"
        >
          <Icon name="plus" className="size-3.5" /> Otro tema
        </button>
      </div>
    </div>
  );
}
