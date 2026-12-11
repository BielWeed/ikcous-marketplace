import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { lerSupabaseUrl } from "@/lib/env-valores";
import { semInvisiveis } from "@/lib/texto-sem-invisiveis";
import { cn } from "@/lib/utils";
import type { EditorDeMinhaLoja } from "@/views/admin/AdminAboutStoreView";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

// Editor do horário de atendimento (store_config.business_hours), EXTRAÍDO
// de AdminSettingsView em 20/09/2026: a tela "Sobre a Loja"
// (AdminAboutStoreView) edita o mesmo campo com o MESMO componente — o campo
// é um só no banco; não nasceram duas lógicas de salvamento. Corte e cola
// literal do que vivia lá (BusinessHoursEditor memo + wrapper
// BusinessHoursSection com guarda de admin), contrato inalterado:
// { onDirtyChange, active } e save próprio silencioso com toast.
// Meia-noite se escreve "24h" ou "24:00" (hora 24 só sem minutos). Prazo
// ("em 48h", "em até 24h") não é hora do relógio e fica fora da checagem;
// "até 25h" sozinho continua sendo hora (o "às 9h até 25h" é horário). O texto
// chega com os espaços já colapsados (semInvisiveis), por isso um só \s basta.
function temHorarioImpossivel(texto: string): boolean {
  const semPrazos = texto.replace(
    /\bem\s+(?:at[eé]\s)?\d{1,2}(?::\d{2}|h\d{2}|h)\b/gi,
    " ",
  );
  for (const [, horas, minutos] of semPrazos.matchAll(
    /\b(\d{1,2})(?:(?::|h)(\d{2})|h)\b/gi,
  )) {
    const hora = Number(horas);
    const minuto = Number(minutos ?? 0);
    if (hora > 24 || (hora === 24 && minuto > 0) || minuto > 59) return true;
  }
  return false;
}

const BusinessHoursEditor = memo(function BusinessHoursEditor({
  onDirtyChange,
  active = true,
  onRegistrarSalvamento,
}: {
  onDirtyChange: (dirty: boolean) => void;
  active?: boolean;
  onRegistrarSalvamento?: (editor: EditorDeMinhaLoja) => void;
}) {
  const { config, updateConfig } = useStore();
  const saved = config.businessHours ?? "";
  const [baseline, setBaseline] = useState(saved);
  const [value, setValue] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const lifecycle = useRef({ mounted: true, active, serial: 0 });
  const savingSerialRef = useRef<number | null>(null);
  if (lifecycle.current.active && !active) lifecycle.current.serial++;
  lifecycle.current.active = active;
  useEffect(() => {
    // Sair da aba invalida o pedido, mas preserva o texto para uma nova tentativa.
    if (!active) setSaving(false);
  }, [active]);
  const lastIncoming = useRef(saved);
  const dirty = value !== baseline;
  const escolhido = semInvisiveis(value);
  const horarioInvalido = dirty && temHorarioImpossivel(escolhido);
  // Incoming data only refreshes a pristine editor. A shipping refresh cannot erase typing.
  useEffect(() => {
    if (saved === lastIncoming.current) return;
    lastIncoming.current = saved;
    if (!dirty && !saving) {
      setBaseline(saved);
      setValue(saved);
    }
  }, [saved, dirty, saving]);
  useEffect(() => {
    onDirtyChange(dirty || saving);
  }, [dirty, saving, onDirtyChange]);
  useEffect(() => {
    const life = lifecycle.current;
    life.mounted = true;
    return () => {
      life.mounted = false;
      life.serial++;
    };
  }, []);
  useLayoutEffect(() => {
    onRegistrarSalvamento?.({ alterado: dirty, salvar: save });
  });

  async function save(): Promise<boolean> {
    const life = lifecycle.current;
    if (
      saving ||
      !active ||
      horarioInvalido ||
      savingSerialRef.current === life.serial
    ) {
      return false;
    }
    const serial = ++life.serial;
    savingSerialRef.current = serial;
    const isCurrent = () =>
      life.mounted && life.active && life.serial === serial;
    setSaving(true);
    setError(false);
    try {
      const success = await updateConfig(
        { businessHours: escolhido || null },
        { isCurrent, silent: true },
      );
      if (!isCurrent()) return false;
      if (success) {
        setBaseline(escolhido);
        setValue(escolhido);
        toast.success("Horário de atendimento salvo");
        return true;
      }
      setError(true);
      return false;
    } catch {
      if (isCurrent()) setError(true);
      return false;
    } finally {
      if (isCurrent()) {
        savingSerialRef.current = null;
        setSaving(false);
      }
    }
  }
  return (
    <div
      data-minha-loja-horario=""
      className={cn("space-y-3 text-sm text-zinc-300")}
    >
      <label
        htmlFor="store-business-hours"
        className="block text-[11px] font-black uppercase tracking-wider text-zinc-400"
      >
        Dias e horários
      </label>
      <input
        id="store-business-hours"
        value={value}
        disabled={saving || !active}
        onChange={(event) => setValue(event.target.value)}
        aria-invalid={horarioInvalido || undefined}
        aria-describedby={
          horarioInvalido ? "store-business-hours-error" : undefined
        }
        placeholder="Ex: Ter a Sáb, 9h às 18h"
        className="h-11 w-full rounded-xl border border-admin-border bg-black/50 px-3.5 text-sm text-white"
      />
      {horarioInvalido && (
        <p id="store-business-hours-error" role="alert">
          Confira o horário: a hora vai de 0 a 23 e os minutos, de 00 a 59.
          Meia-noite se escreve 24h ou 00h. Para um prazo, escreva "em 48h" ou
          "em até 48h".
        </p>
      )}
      {error && (
        <p role="alert">
          Não foi possível confirmar que o horário foi salvo. O texto foi
          preservado.
        </p>
      )}
      <div data-minha-loja-horario-acoes="" className="flex flex-wrap gap-3">
        {!onRegistrarSalvamento && (
          <button
            type="button"
            disabled={saving || !active || !dirty || horarioInvalido}
            onClick={() => void save()}
            className="min-h-11 rounded-xl bg-foreground px-4 font-black text-background disabled:opacity-40"
          >
            {saving ? "Salvando…" : "Salvar horário"}
          </button>
        )}
        <button
          type="button"
          disabled={saving || !active || !dirty}
          onClick={() => {
            setBaseline(saved);
            setValue(saved);
            setError(false);
          }}
          className="min-h-11 rounded-xl border border-solid border-admin-border-strong bg-white/5 px-4 font-bold text-white disabled:opacity-40"
        >
          Descartar horário
        </button>
      </div>
    </div>
  );
});

export function BusinessHoursSection({
  onDirtyChange,
  active,
  onRegistrarSalvamento,
}: {
  onDirtyChange: (dirty: boolean) => void;
  active?: boolean;
  onRegistrarSalvamento?: (editor: EditorDeMinhaLoja) => void;
}) {
  const { user, session, isAdmin, adminStatus } = useAuth();
  const allowed =
    isAdmin &&
    adminStatus === "admin" &&
    !!user &&
    session?.user.id === user.id;
  useEffect(() => {
    if (!allowed) onDirtyChange(false);
  }, [allowed, onDirtyChange]);
  if (!allowed)
    return <p role="alert">Entre como administrador para editar o horário.</p>;
  return (
    <BusinessHoursEditor
      key={`${lerSupabaseUrl()}|${user.id}`}
      onDirtyChange={onDirtyChange}
      onRegistrarSalvamento={onRegistrarSalvamento}
      active={active}
    />
  );
}
