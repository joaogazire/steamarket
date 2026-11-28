import { describe, expect, it, vi } from "vitest";
import type { Resposta } from "../background/roteador.ts";
import { GRUPO_FUNDO, criarColetaFundo } from "./coleta-fundo.ts";
import type { AbaJogo } from "./contexto.ts";

const ativo = (appid: number, nome: string, assetid: string) => ({ assetid, appid, contextid: "2", market_hash_name: nome, marketable: true });
const jogos: AbaJogo[] = [
  { appid: "730", contextid: "2", nome: "CS2" },
  { appid: "570", contextid: "2", nome: "Dota 2" },
  { appid: "440", contextid: "2", nome: "TF2" },
];
const inventarios: Record<string, unknown> = {
  "570": [ativo(570, "Arcana", "1"), ativo(570, "Arcana", "2"), ativo(570, "Courier", "3")],
  "440": [ativo(440, "Chave", "4")],
};

type Msg = { tipo: string; appid: string; nome?: string; grupoId: string; prioridade?: string };

function montar(opc: { atual?: string | null; responder?: (m: Msg) => Resposta | Promise<Resposta> } = {}) {
  const enviados: Msg[] = [];
  let emVoo = 0;
  let maxEmVoo = 0;
  const status: (string | null)[] = [];
  let atual = opc.atual === undefined ? "730_2" : opc.atual;
  const padrao = (m: Msg): Resposta =>
    m.tipo === "inventario" ? { ok: true, dados: (inventarios[m.appid] ?? []) as never } : { ok: true, dados: [] };
  const enviar = vi.fn(async (m: unknown) => {
    const msg = m as Msg;
    enviados.push(msg);
    emVoo++;
    maxEmVoo = Math.max(maxEmVoo, emVoo);
    await Promise.resolve();
    try {
      return await (opc.responder ?? padrao)(msg);
    } finally {
      emVoo--;
    }
  });
  const aoParar = vi.fn();
  const f = criarColetaFundo({
    steamid: "76561198000000000",
    jogos: () => jogos,
    atual: () => atual,
    enviar,
    status: (j, x, y) => void status.push(j === null ? null : `${j} ${x}/${y}`),
    aoParar,
  });
  return { f, enviados, status, aoParar, maxEmVoo: () => maxEmVoo, trocar: (j: string) => void (atual = j), padrao };
}

describe("coleta de fundo", () => {
  it("pula o jogo na tela, busca inventário e histórico de cada item dos outros, um pedido por vez, com prioridade baixa", async () => {
    const t = montar();
    await t.f.rodar();
    expect(t.enviados.map((m) => `${m.tipo}:${m.appid}:${m.nome ?? ""}`)).toEqual([
      "inventario:570:",
      "historico:570:Arcana",
      "historico:570:Courier",
      "inventario:440:",
      "historico:440:Chave",
    ]);
    expect(t.enviados.every((m) => m.prioridade === "baixa" && m.grupoId === GRUPO_FUNDO)).toBe(true);
    expect(t.maxEmVoo()).toBe(1);
  });

  it("mostra o progresso x/y por jogo e limpa no fim", async () => {
    const t = montar();
    await t.f.rodar();
    expect(t.status).toEqual(["Dota 2 0/2", "Dota 2 1/2", "TF2 0/1", null]);
  });

  it("para de vez em erro de sessão e avisa", async () => {
    const t = montar({ responder: (m) => (m.tipo === "historico" ? { ok: false, erro: "sessao", mensagem: "x" } : t.padrao(m)) });
    await t.f.rodar();
    expect(t.aoParar).toHaveBeenCalledTimes(1);
    const n = t.enviados.length;
    await t.f.rodar();
    expect(t.enviados.length).toBe(n);
  });

  it("inventário com erro (500): segue para o próximo jogo", async () => {
    const t = montar({ responder: (m) => (m.tipo === "inventario" && m.appid === "570" ? { ok: false, erro: "formato", mensagem: "status 500" } : t.padrao(m)) });
    await t.f.rodar();
    expect(t.enviados.map((m) => `${m.tipo}:${m.appid}`)).toEqual(["inventario:570", "inventario:440", "historico:440"]);
  });

  it("rodar de novo enquanto roda não duplica pedidos; nada se repete depois de terminar", async () => {
    const t = montar();
    await Promise.all([t.f.rodar(), t.f.rodar(), t.f.rodar()]);
    expect(t.enviados.length).toBe(5);
    expect(t.maxEmVoo()).toBe(1);
    await t.f.rodar();
    expect(t.enviados.length).toBe(5);
  });

  it("pausar (troca de jogo) sai da passada; ao retomar, pula o que já foi feito e o novo jogo na tela", async () => {
    let soltar!: () => void;
    const segura = new Promise<void>((ok) => (soltar = ok));
    let primeiro = true;
    const t = montar({
      responder: async (m) => {
        if (m.tipo === "historico" && primeiro) {
          primeiro = false;
          await segura;
        }
        return t.padrao(m);
      },
    });
    const p = t.f.rodar();
    await vi.waitFor(() => expect(t.enviados.length).toBe(2)); // inventario 570 + historico Arcana em voo
    t.f.pausar();
    t.trocar("570_2");
    const p2 = t.f.rodar(); // pedido durante o voo: espera a passada antiga sair
    soltar();
    await Promise.all([p, p2]);
    expect(t.maxEmVoo()).toBe(1);
    expect(t.enviados.map((m) => `${m.tipo}:${m.appid}:${m.nome ?? ""}`)).toEqual([
      "inventario:570:",
      "historico:570:Arcana",
      "inventario:730:", // o jogo que saiu da tela entra no fundo (o que ele já pediu vem do cache)
      "inventario:440:",
      "historico:440:Chave",
    ]);
  });

  it("cancelado (troca de jogo pela fila): sai sem marcar como feito", async () => {
    let cancelar = true;
    const t = montar({
      responder: (m) => {
        if (m.tipo === "historico" && cancelar) {
          cancelar = false;
          return { ok: false, erro: "cancelado", mensagem: "cancelado" };
        }
        return t.padrao(m);
      },
    });
    await t.f.rodar();
    expect(t.enviados.length).toBe(2);
    await t.f.rodar();
    expect(t.enviados.filter((m) => m.nome === "Arcana").length).toBe(2);
  });

  it("background fora do ar (sendMessage rejeita): não lança", async () => {
    const t = montar({ responder: () => Promise.reject(new Error("sem receptor")) });
    await expect(t.f.rodar()).resolves.toBeUndefined();
  });
});
