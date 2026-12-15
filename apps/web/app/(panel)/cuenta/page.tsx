import type { Metadata } from "next";
import { Suspense } from "react";
import { changePassword } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Loading } from "@/components/loading";
import { PageHeader } from "@/components/page";
import { btn, card, h2, hint, input, label, muted } from "@/components/ui";
import { api, type Me } from "@/lib/api";

export const metadata: Metadata = { title: "Mi cuenta · Recepvia" };

export default function AccountPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Account />
    </Suspense>
  );
}

async function Account() {
  const me = await api<Me>("/auth/me");
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader title="Mi cuenta" subtitle={`${me.role === "ADMIN" ? "Administrador" : "Recepción"} de ${me.clinicName} · ${me.email}`} />
      <section className={card} aria-labelledby="clave">
        <h2 id="clave" className={h2}>
          Cambiar contraseña
        </h2>
        <p className={`${muted} mt-1`}>Al cambiarla se cierra la sesión en los demás equipos donde hayas entrado.</p>
        <ActionForm action={changePassword} reset saved="Contraseña cambiada" className="mt-4 flex flex-col gap-4">
          {/* El email oculto ayuda al gestor de contraseñas del navegador a guardar la nueva en la cuenta correcta. */}
          <input type="email" name="username" autoComplete="username" value={me.email} readOnly hidden />
          <label className={label}>
            Contraseña actual
            <input name="currentPassword" type="password" autoComplete="current-password" required maxLength={200} className={input} />
          </label>
          <label className={label}>
            Contraseña nueva
            <input name="newPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={200} className={input} />
            <span className={hint}>Al menos 10 caracteres. Una frase corta es fácil de recordar y difícil de adivinar.</span>
          </label>
          <label className={label}>
            Repite la contraseña nueva
            <input name="repeatPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={200} className={input} />
          </label>
          <div>
            <button type="submit" className={btn}>
              Cambiar contraseña
            </button>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
