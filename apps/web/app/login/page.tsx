import type { Metadata } from "next";
import { login } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Icon, type IconName } from "@/components/icons";
import { btn, input, label } from "@/components/ui";

export const metadata: Metadata = { title: "Entrar · Recepvia" };

const POINTS: [IconName, string][] = [
  ["chat", "Responde y agenda por WhatsApp, también de noche."],
  ["clock", "Recuerda las citas 24 h y 2 h antes."],
  ["chart", "Mide cuántas citas recupera cada mes."],
];

export default function LoginPage() {
  return (
    <main className="grid flex-1 lg:grid-cols-2">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-teal-800 p-12 text-white lg:flex">
        <div aria-hidden="true" className="absolute -top-32 -right-32 size-96 rounded-full bg-teal-700/60" />
        <div aria-hidden="true" className="absolute -bottom-40 -left-24 size-[28rem] rounded-full bg-teal-900/50" />
        <span className="relative flex items-center gap-2 text-lg font-semibold">
          <span className="grid size-8 place-items-center rounded-lg bg-white text-base font-bold text-teal-800">R</span>
          Recepvia
        </span>
        <div className="relative max-w-md">
          <p className="text-3xl leading-tight font-semibold tracking-tight">Recepción inteligente para clínicas.</p>
          <ul className="mt-8 flex flex-col gap-4">
            {POINTS.map(([icon, text]) => (
              <li key={text} className="flex items-center gap-3 text-teal-50">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/10">
                  <Icon name={icon} className="size-4.5" />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-teal-100/80">recepvia.com</p>
      </section>

      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <span className="mb-8 flex items-center gap-2 text-lg font-semibold text-stone-950 lg:hidden">
            <span className="grid size-8 place-items-center rounded-lg bg-teal-700 text-base font-bold text-white">R</span>
            Recepvia
          </span>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-950">Entrar al panel</h1>
          <p className="mt-1 text-sm text-stone-500">Usa el email y la contraseña de tu clínica.</p>
          <ActionForm action={login} className="mt-8 flex flex-col gap-5">
            <label className={label}>
              Email
              <input name="email" type="email" autoComplete="username" required className={input} />
            </label>
            <label className={label}>
              Contraseña
              <input name="password" type="password" autoComplete="current-password" required className={input} />
            </label>
            <button type="submit" className={`${btn} py-2.5`}>
              Entrar
            </button>
          </ActionForm>
        </div>
      </section>
    </main>
  );
}
