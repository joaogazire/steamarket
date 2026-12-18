// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { tx } from "../core/i18n.ts";
import { idDoQuadrado } from "./overlay.ts";
import { criarPendentes } from "./pendentes.ts";
import type { Pendencia } from "./relistar.ts";

const p: Pendencia = { listingId: "9001", appid: "2923300", nome: "Banana", preco: 18, meuPreco: 17, fonte: "steam", antes: [], sumiu: true, motivo: "recusada" };

function armazem() {
  const dados: Record<string, unknown> = {};
  return { dados, get: async (k: string) => ({ [k]: dados[k] }), set: async (i: Record<string, unknown>) => void Object.assign(dados, structuredClone(i)) };
}
const textos = (c: ReturnType<typeof criarPendentes>) => c.raiz()?.querySelector(".caixa")?.textContent ?? "";
const botao = (c: ReturnType<typeof criarPendentes>, classe: string) => c.raiz()!.querySelector<HTMLButtonElement>(`.${classe}`)!;
afterEach(() => document.body.replaceChildren());

describe("caixa dos itens fora do anúncio", () => {
  it("diz qual item e o preço antigo, e continua ali depois de recarregar", async () => {
    const a = armazem();
    await criarPendentes(document, a, "1", async () => null).guardar(p);
    document.body.replaceChildren();
    const nova = criarPendentes(document, a, "1", async () => null);
    await nova.carregar();
    expect(textos(nova)).toContain(tx().foraTitulo("Banana"));
    expect(textos(nova)).toContain("0,17");
    expect(textos(nova)).toContain("recusada");
    expect(botao(nova, "tentar").textContent).toContain("0,18");
  });
  it("clique duplo tenta uma vez só; o motivo novo aparece; dispensar apaga", async () => {
    const a = armazem();
    let soltar!: () => void;
    const espera = new Promise<void>((ok) => (soltar = ok));
    const tentar = vi.fn(async () => (await espera, { ok: false as const, motivo: "ainda ocupada" }));
    const c = criarPendentes(document, a, "1", tentar, false);
    await c.guardar(p);
    const primeiro = botao(c, "tentar");
    primeiro.click();
    primeiro.click();
    expect(botao(c, "tentar").disabled).toBe(true);
    soltar();
    await vi.waitFor(() => expect(textos(c)).toContain("ainda ocupada"));
    expect(tentar).toHaveBeenCalledTimes(1);
    botao(c, "dispensar").click();
    await vi.waitFor(() => expect(document.getElementById("sv-pendentes")).toBeNull());
    expect(a.dados["pendentes:1"]).toEqual([]);
  });
  it("some enquanto o próprio relistar está rodando, e ignora clique sintético", async () => {
    const tentar = vi.fn(async () => null);
    const c = criarPendentes(document, armazem(), "1", tentar);
    c.ocupar("9001");
    await c.guardar(p);
    expect(document.getElementById("sv-pendentes")).toBeNull();
    c.terminou("9001");
    botao(c, "tentar").click();
    expect(tentar).not.toHaveBeenCalled();
  });
});

describe("quadrado do inventário com id longo", () => {
  it("reconhece o clique num Banana", () => {
    const el = document.createElement("div");
    el.className = "item";
    el.id = "2923300_2_619916869494130646";
    expect(idDoQuadrado(el)).toBe(el.id);
  });
});
