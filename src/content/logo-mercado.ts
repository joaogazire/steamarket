/** Logo do steamarket na página /market/activelistings, à direita das abas: abre o menu de idioma e perfil. */
import icone from "../../icons/icone-32.png";
import { tx } from "../core/i18n.ts";
import cssPainel from "./estilo.css";
import { montarMenuAjustes, type MenuAjustes } from "./ajustes.ts";
import type { Idioma } from "../core/i18n.ts";
import type { Perfil } from "../core/preco-paciente.ts";

/** Link de uma aba do mercado (relativo, como a Steam escreve, ou absoluto). */
function ehAba(a: Element, nome: string): boolean {
  const h = a.getAttribute("href") ?? "";
  return h === nome || /^(?:https:\/\/steamcommunity\.com)?\/market\/([a-z]+)\/?$/.exec(h)?.[1] === nome;
}

/** A barra das abas de "My Listings" (anúncios ativos + ordens de compra), não o menu de idiomas. */
export function acharBarraVendas(doc: Document): HTMLElement | null {
  for (const a of doc.querySelectorAll("a[href]")) {
    if (!ehAba(a, "activelistings")) continue;
    const pai = a.parentElement;
    if (pai && [...pai.children].some((x) => x.tagName === "A" && ehAba(x, "buyorders"))) return pai;
  }
  return null;
}

/** Caixa do steamarket no fim da barra das abas (totais + logo), empurrada para a direita; cria uma vez. */
export function caixaMercado(doc: Document): HTMLElement | null {
  const existente = doc.getElementById("sv-barra-mercado");
  if (existente) return existente;
  const barra = acharBarraVendas(doc);
  if (!barra) return null;
  const caixa = doc.createElement("div");
  caixa.id = "sv-barra-mercado";
  caixa.style.cssText = "margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;";
  barra.style.flexWrap = "wrap";
  barra.style.alignItems = "center";
  barra.append(caixa);
  return caixa;
}

export interface LogoMercado {
  el: HTMLElement;
  logo: HTMLButtonElement;
  menu: MenuAjustes;
}

export function montarLogoMercado(
  doc: Document,
  op: { atual: () => Idioma; aoEscolher: (i: Idioma) => void; perfil: () => Perfil; aoEscolherPerfil: (p: Perfil) => void; rodape?: string },
): LogoMercado | null {
  if (doc.getElementById("sv-logo-mercado")) return null;
  const caixa = caixaMercado(doc);
  if (!caixa) return null;
  const el = doc.createElement("span");
  el.id = "sv-logo-mercado";
  el.style.cssText = "display:inline-flex;";
  const raiz = el.attachShadow({ mode: "closed" }); // o JS da página não alcança o menu
  const estilo = doc.createElement("style");
  estilo.textContent = cssPainel;
  const logo = doc.createElement("button");
  logo.type = "button";
  logo.className = "sv-logo";
  logo.setAttribute("aria-label", tx().dicaLogo);
  const img = doc.createElement("img");
  img.src = icone;
  img.alt = "steamarket";
  logo.append(img);
  raiz.append(estilo, logo);
  caixa.append(el);
  const menu = montarMenuAjustes(logo, raiz, op);
  doc.addEventListener("click", (e) => {
    if (!e.composedPath().includes(el)) menu.fechar();
  });
  return { el, logo, menu };
}
