import type { ReactNode } from "react";

import { useIlhaDeAtualizacaoAtiva } from "@/components/pwa/IlhaDeAtualizacao";
import { useToastDoHeader } from "@/utils/headerToast";

// O wrapper do header do cliente no App (antes: div literal em App.tsx).
// É ESTE elemento o dono do degrau transitório de z: `relative` com
// `z-[100]` / `z-[140]` cria o STACKING CONTEXT que compete na raiz contra o
// véu z-[130] do Sheet (portalado em document.body), sem usar `transform`
// (`gpu-accelerated`), que criaria containing block e prenderia filhos
// `position: fixed` (como o backdrop da SearchBar) dentro da barra.
// No celular (até 640px), um toast ativo (canal único em utils/headerToast.ts)
// sobe o wrapper para 140 para o cartão do aviso ficar clicável sobre o véu.
// A partir de 641px o cartão não existe (o aviso é o Toaster flutuante,
// z-99999), então a barra volta a 100 pela mesma consulta CSS que o esconde.
// A ilha de atualização continua no cabeçalho e por isso `atualizacaoAtiva`
// mantém z-[140] em qualquer largura.
// Régua da casa: barra 100/140-durante-toast-mobile-ou-atualizacao < BottomNav 120 < sheet 130 <
// barra de progresso 99999.
export function BarraSuperiorCliente({ children }: { children: ReactNode }) {
  const { ativo: toastAtivo } = useToastDoHeader();
  const atualizacaoAtiva = useIlhaDeAtualizacaoAtiva();
  let camada = "z-[100]";
  if (atualizacaoAtiva) camada = "z-[140]";
  else if (toastAtivo) camada = "z-[140] min-[641px]:z-[100]";
  return <div className={`relative flex-shrink-0 ${camada}`}>{children}</div>;
}
