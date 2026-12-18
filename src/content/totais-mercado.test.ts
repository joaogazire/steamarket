import { describe, expect, it } from "vitest";
import { montarTotais, type EstadoTotais } from "./totais-mercado.ts";
import { montarLogoMercado } from "./logo-mercado.ts";

const pagina = (): string => `
<div class="AShqAv8lMaM-"><a href="activelistings">My Active Sell Listings (3)</a><a href="buyorders">My Active Buy Orders (0)</a></div>`;

const estado = (): EstadoTotais => ({ anunciado: { preco: 352700, liquido: 305900, n: 3 }, sugerido: { preco: 400000, liquido: 347800, n: 2, faltam: 1 }, progresso: { feitos: 2, total: 3 } });

describe("totais na caixa do steamarket, na barra das abas", () => {
  it("anunciado, sugerido e logo, nessa ordem, dentro da caixa", () => {
    document.body.innerHTML = pagina();
    montarLogoMercado(document, { atual: () => "pt", aoEscolher: () => undefined, perfil: () => "maximo", aoEscolherPerfil: () => undefined });
    montarTotais(document)!.atualizar(estado());
    const filhos = [...document.querySelector("#sv-barra-mercado")!.children];
    const iA = filhos.indexOf(document.querySelector(".sv-tot-anunciado")!);
    expect(iA).toBe(0);
    expect(filhos.indexOf(document.querySelector(".sv-tot-sugerido")!)).toBe(iA + 1);
    expect(filhos.indexOf(document.querySelector("#sv-logo-mercado")!)).toBe(iA + 2);
  });
  it("mostra o total sugerido do steamarket, com o progresso enquanto calcula, e esconde sem sugestão", () => {
    document.body.innerHTML = pagina();
    const t = montarTotais(document)!;
    t.atualizar(estado());
    const s = document.querySelector<HTMLElement>(".sv-tot-sugerido")!;
    expect(s.textContent).toContain("Steamarket");
    expect(s.textContent).toContain("R$ 4.000,00");
    expect(s.textContent).toContain("R$ 3.478,00");
    // progresso pelo anel do inventário, não pelo texto "calculando 2/3"
    expect(s.textContent).not.toContain("calculando");
    const anel = s.querySelector<HTMLElement>(".sv-anel")!;
    expect(anel.hidden).toBe(false);
    expect(anel.title).toBe("2 de 3 itens");
    expect(anel.textContent).toBe("66%");
    t.atualizar({ ...estado(), progresso: { feitos: 3, total: 3 } });
    expect(s.querySelector<HTMLElement>(".sv-anel")?.hidden ?? true).toBe(true);
    t.atualizar({ ...estado(), sugerido: null });
    expect(s.hidden).toBe(true);
  });
  it("mostra o preço total e quanto recebo", () => {
    document.body.innerHTML = pagina();
    montarTotais(document)!.atualizar(estado());
    const a = document.querySelector(".sv-tot-anunciado")!;
    expect(a.textContent).toContain("R$ 3.527,00");
    expect(a.textContent).toContain("R$ 3.059,00");
  });
  it("falha na leitura: avisa e não mostra valor nenhum", () => {
    document.body.innerHTML = pagina();
    montarTotais(document)!.falhou();
    const a = document.querySelector(".sv-tot-anunciado")!;
    expect(a.textContent).toBe("Anúncios: não consegui ler agora");
    expect(a.textContent).not.toContain("R$");
    expect(document.querySelector<HTMLElement>(".sv-tot-sugerido")!.hidden).toBe(true);
  });
  it("monta uma vez só; repetir apenas atualiza; sem as abas não monta", () => {
    document.body.innerHTML = pagina();
    montarTotais(document)!.atualizar(estado());
    montarTotais(document)!.atualizar(estado());
    expect(document.querySelectorAll(".sv-tot-anunciado")).toHaveLength(1);
    document.body.innerHTML = "<div>x</div>";
    expect(montarTotais(document)).toBeNull();
  });
});
