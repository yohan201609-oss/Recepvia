import type { Metadata } from "next";
import { login } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { btn, input, label } from "@/components/ui";

export const metadata: Metadata = { title: "Entrar · Recepvia" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold tracking-tight">Recepvia</h1>
        <p className="mt-1 text-sm text-zinc-500">Recepción inteligente para clínicas.</p>
        <ActionForm action={login} className="mt-8 flex flex-col gap-4 rounded-lg border border-zinc-200 bg-white p-6">
          <label className={label}>
            Email
            <input name="email" type="email" autoComplete="username" required className={input} />
          </label>
          <label className={label}>
            Contraseña
            <input name="password" type="password" autoComplete="current-password" required className={input} />
          </label>
          <button type="submit" className={btn}>
            Entrar
          </button>
        </ActionForm>
      </div>
    </main>
  );
}
