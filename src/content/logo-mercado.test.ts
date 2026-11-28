import { describe, expect, it, vi } from "vitest";
import { acharBarraVendas, montarLogoMercado } from "./logo-mercado.ts";

/** Abas da página nova (/market/activelistings): links relativos, classes da Steam são hashes. */
const pagina = (): string => `
<div class="Cq7FQuRHhs0-">
  <div class="AShqAv8lMaM-" style="display:flex">
    <a class="SxMdVrGe9aY-" href="activelistings"><span>My Active Sell Listings (173)</span></a>
    <a class="SxMdVrGe9aY-" href="buyorders"><span>My Active Buy Orders (0)</span></a>
    <a class="SxMdVrGe9aY-" href="history"><span>My Market History</span></a>
  </div>
  <div class="KHOD4K-lWWs-"></div>
</div>
<div class="h2hJmhz41JY-"><a href="https://steamcommunity.com/market/activelistings?l=german">Deutsch</a></div>`;

describe("acharBarraVendas", () => {
  it("acha a barra das abas (vendas + ordens de compra), não o menu de idiomas", () => {
    document.body.innerHTML = pagina();
    expect(acharBarraVendas(document)?.className).toBe("AShqAv8lMaM-");
  });
  it("aceita o link absoluto", () => {
    document.body.innerHTML = pagina().replace('href="activelistings"', 'href="https://steamcommunity.com/market/activelistings"').replace('href="buyorders"', 'href="/market/buyorders"');
    expect(acharBarraVendas(document)?.className).toBe("AShqAv8lMaM-");
  });
  it("sem as abas → null", () => {
    document.body.innerHTML = "<div>x</div>";
    expect(acharBarraVendas(document)).toBeNull();
  });
});

describe("montarLogoMercado", () => {
  const op = () => ({ atual: () => "pt" as const, aoEscolher: vi.fn(), perfil: () => "paciente" as const, aoEscolherPerfil: vi.fn() });
  it("põe o logo à direita do título e só uma vez", () => {
    document.body.innerHTML = pagina();
    const a = montarLogoMercado(document, op());
    expect(a).not.toBeNull();
    const barra = acharBarraVendas(document)!;
    // caixa do steamarket no fim da barra das abas, empurrada para a direita; o logo vai dentro dela
    const caixa = barra.querySelector<HTMLElement>(":scope > #sv-barra-mercado")!;
    expect(caixa.style.marginLeft).toBe("auto");
    expect(caixa.querySelectorAll("#sv-logo-mercado")).toHaveLength(1);
    expect(barra.style.flexWrap).toBe("wrap");
    expect(montarLogoMercado(document, op())).toBeNull();
    expect(document.querySelectorAll("#sv-logo-mercado")).toHaveLength(1);
  });
  it("sem as abas não monta nada", () => {
    document.body.innerHTML = "<div>x</div>";
    expect(montarLogoMercado(document, op())).toBeNull();
  });
  it("clicar no logo abre o menu (idioma e perfil)", () => {
    document.body.innerHTML = pagina();
    const a = montarLogoMercado(document, op())!;
    a.logo.click();
    expect(a.logo.getAttribute("aria-expanded")).toBe("true");
  });
});
