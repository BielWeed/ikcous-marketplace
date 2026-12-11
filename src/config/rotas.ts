import type { View } from "@/types";

// Declaração ÚNICA das telas que o leitor de endereço do App.tsx reconhece.
// A hospedagem (scripts/hospedagem.mjs) gera as entradas estáticas a partir
// do espelho desta lista; tests/front/hospedagem-rotas.test.ts confronta os
// dois lados. Ordem preservada do App.tsx para o diff de revisão ser legível.
// Fora daqui, de propósito: `product`, `admin-sros` e `referral` existem no
// tipo View mas nunca foram entradas reconhecidas — documentado, não corrigido.
// Também fora (06/11/2026): `order-success` e `recently-viewed`. Nenhuma tela do
// app navega até elas: digitar o endereço mostrava "Pedido Realizado!" a quem
// não comprou nada, ou uma tela em branco. Como endereço desconhecido, caem na
// Home. A confirmação de compra é interna do checkout.
export const TELAS_DE_ENTRADA = [
  "home",
  "cart",
  "product-detail",
  "checkout",
  "profile",
  "admin",
  "search",
  "auth",
  "login",
  "favorites",
  "notifications",
  "orders",
  "order-details",
  "account-settings",
  "admin-dashboard",
  "admin-products",
  "admin-product-form",
  "admin-fornecedores",
  "admin-orders",
  "admin-pdv",
  "admin-crm",
  "admin-financeiro",
  "admin-devolucoes",
  "admin-coupons",
  "admin-coupon-form",
  "admin-banners",
  "admin-carousels",
  "admin-app-color",
  "admin-free-shipping-card",
  "admin-shipping",
  "admin-shipping-national",
  "admin-settings",
  "admin-reviews",
  "admin-qa",
  "admin-customers",
  "admin-user-detail",
  "admin-push",
  "admin-notifications",
  "admin-whatsapp-config",
  "admin-about-store",
  "address-form",
  "admin-login",
  "user-profile",
  "about-store",
  "terms",
  "privacy",
  "returns-policy",
] as const satisfies readonly View[];

export type TelaDeEntrada = (typeof TELAS_DE_ENTRADA)[number];

// Declaração ÚNICA das telas que carregam `?id=` na URL.
// Compartilhada entre `App.tsx` e `src/lib/atalho-do-icone.ts`.
export const TELAS_COM_ID_NA_URL: ReadonlySet<View> = new Set<View>([
  "product-detail",
  "user-profile",
  "order-details",
  "admin-product-form",
  "admin-coupon-form",
  "admin-user-detail",
  "admin-orders",
  "admin-devolucoes",
  "admin-push",
  "address-form",
]);
