import { describe, expect, it } from "vitest";
import { ErroCancelado, ErroLimite, criarFila } from "./fila.ts";

// Relógio falso: dormir() avança o tempo sem esperar de verdade.
function relogio() {
  let agora = 1_000_000;
  const esperas: number[] = [];
  return {
    esperas,
    agora: () => agora,
    dormir: async (ms: number) => {
      esperas.push(ms);
      agora += ms;
    },
  };
}

describe("fila PRC-04 / SEL-04: uma requisição por vez", () => {
  it("nunca executa duas tarefas ao mesmo tempo e mantém a ordem", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    let ativas = 0;
    let maxAtivas = 0;
    const ordem: number[] = [];
    const tarefa = (n: number) => async () => {
      ativas++;
      maxAtivas = Math.max(maxAtivas, ativas);
      await Promise.resolve();
      ordem.push(n);
      ativas--;
      return n;
    };
    const res = await Promise.all([fila.enfileirar(tarefa(1)), fila.enfileirar(tarefa(2)), fila.enfileirar(tarefa(3))]);
    expect(res).toEqual([1, 2, 3]);
    expect(maxAtivas).toBe(1);
    expect(ordem).toEqual([1, 2, 3]);
  });

  it("respeita a pausa mínima de 3 s entre tarefas", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const inicios: number[] = [];
    const t = () => async () => {
      inicios.push(r.agora());
    };
    await Promise.all([fila.enfileirar(t()), fila.enfileirar(t()), fila.enfileirar(t())]);
    expect(inicios[1]! - inicios[0]!).toBeGreaterThanOrEqual(3000);
    expect(inicios[2]! - inicios[1]!).toBeGreaterThanOrEqual(3000);
  });
});

describe("fila PRC-03 / SEL-04: 429 com recuo exponencial", () => {
  it("dobra a espera a cada 429 e tenta de novo", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    let falhas = 3;
    const tentativas: number[] = [];
    const v = await fila.enfileirar(async () => {
      tentativas.push(r.agora());
      if (falhas-- > 0) throw new ErroLimite();
      return "ok";
    });
    expect(v).toBe("ok");
    // intervalo entre tentativas (abaixo de "alta" a espera é dormida em fatias de até 3 s; o total é o mesmo)
    expect(tentativas.slice(1).map((t, i) => t - tentativas[i]!)).toEqual([3000, 6000, 12000]);
  });

  it("limita o recuo a 60 s e desiste após 8 novas tentativas com ErroLimite", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    for (const p of ["alta", "normal", "baixa"] as const) {
      const tentativas: number[] = [];
      await expect(
        fila.enfileirar(async () => {
          tentativas.push(r.agora());
          throw new ErroLimite();
        }, undefined, p),
      ).rejects.toBeInstanceOf(ErroLimite);
      expect(tentativas.slice(1).map((t, i) => t - tentativas[i]!)).toEqual([3000, 6000, 12000, 24000, 48000, 60000, 60000, 60000]);
    }
  });

  it("avisa a interface ao pausar", async () => {
    const r = relogio();
    const avisos: number[] = [];
    const fila = criarFila({ ...r, pausaMs: 3000, aoPausar: (ms) => avisos.push(ms) });
    let falhas = 1;
    await fila.enfileirar(async () => {
      if (falhas-- > 0) throw new ErroLimite();
    });
    expect(avisos).toEqual([3000]);
  });

  it("zera o recuo depois de um sucesso", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    let f1 = 2;
    await fila.enfileirar(async () => {
      if (f1-- > 0) throw new ErroLimite();
    });
    r.esperas.length = 0;
    let f2 = 1;
    await fila.enfileirar(async () => {
      if (f2-- > 0) throw new ErroLimite();
    });
    expect(r.esperas.filter((x) => x >= 3000 && x !== 3000)).toEqual([]);
    expect(r.esperas).toContain(3000);
  });

  it("outros erros passam direto, sem recuo", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    await expect(fila.enfileirar(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(r.esperas).toEqual([]);
  });
});

describe("fila: cancelar por grupo", () => {
  it("rejeita as tarefas pendentes do grupo e preserva as dos outros", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const executadas: string[] = [];
    const t = (nome: string) => async () => {
      executadas.push(nome);
    };
    const p1 = fila.enfileirar(t("a1"), "A");
    const p2 = fila.enfileirar(t("a2"), "A");
    const p3 = fila.enfileirar(t("b1"), "B");
    fila.cancelar("A");
    await expect(p2).rejects.toBeInstanceOf(ErroCancelado);
    await p3;
    await p1.catch(() => undefined);
    expect(executadas).toContain("b1");
    expect(executadas).not.toContain("a2");
  });
});

describe("fila: limite de pendentes", () => {
  it("rejeita com ErroLimite quando há mais de 200 tarefas esperando", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const todas: Promise<unknown>[] = [];
    for (let i = 0; i < 200; i++) todas.push(fila.enfileirar(async () => i).catch(() => undefined));
    await expect(fila.enfileirar(async () => 0)).rejects.toBeInstanceOf(ErroLimite);
    await Promise.all(todas);
  });
});

describe("fila: prioridade alta (venda) passa na frente dos históricos", () => {
  it("alta entra antes das normais pendentes, FIFO entre altas; a que já roda não é interrompida", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const ordem: string[] = [];
    let ativas = 0;
    let maxAtivas = 0;
    const t = (n: string) => async () => {
      ativas++;
      maxAtivas = Math.max(maxAtivas, ativas);
      await Promise.resolve();
      ordem.push(n);
      ativas--;
    };
    const ps = [
      fila.enfileirar(t("h1"), "g", "normal"),
      fila.enfileirar(t("h2"), "g"),
      fila.enfileirar(t("h3"), "g", "normal"),
      fila.enfileirar(t("v1"), "g", "alta"),
      fila.enfileirar(t("v2"), "g", "alta"),
    ];
    await Promise.all(ps);
    expect(ordem).toEqual(["h1", "v1", "v2", "h2", "h3"]);
    expect(maxAtivas).toBe(1);
  });

  it("mantém a pausa de 3 s entre tarefas mesmo com prioridade", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const inicios: number[] = [];
    const t = () => async () => void inicios.push(r.agora());
    await Promise.all([fila.enfileirar(t()), fila.enfileirar(t()), fila.enfileirar(t(), undefined, "alta")]);
    expect(inicios[1]! - inicios[0]!).toBeGreaterThanOrEqual(3000);
    expect(inicios[2]! - inicios[1]!).toBeGreaterThanOrEqual(3000);
  });

  it("429 numa tarefa alta recua e tenta de novo antes das normais", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const ordem: string[] = [];
    let falhou = false;
    const ps = [
      fila.enfileirar(async () => void ordem.push("h1")),
      fila.enfileirar(async () => void ordem.push("h2")),
      fila.enfileirar(async () => {
        if (!falhou) {
          falhou = true;
          throw new ErroLimite();
        }
        ordem.push("v1");
      }, undefined, "alta"),
    ];
    await Promise.all(ps);
    expect(ordem).toEqual(["h1", "v1", "h2"]);
    expect(r.esperas).toContain(3000);
  });

  it("cancelar por grupo também tira as de prioridade alta", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const p1 = fila.enfileirar(async () => 1, "a");
    const p2 = fila.enfileirar(async () => 2, "b", "alta");
    fila.cancelar("b");
    await expect(p2).rejects.toBeInstanceOf(ErroCancelado);
    await expect(p1).resolves.toBe(1);
  });
});

describe("fila: três níveis (alta > normal > baixa)", () => {
  it("baixa espera as normais e altas pendentes; FIFO dentro de cada nível", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const ordem: string[] = [];
    const t = (n: string) => async () => void ordem.push(n);
    await Promise.all([
      fila.enfileirar(t("b0"), "fundo", "baixa"), // já roda: não é interrompida
      fila.enfileirar(t("b1"), "fundo", "baixa"),
      fila.enfileirar(t("n1"), "g", "normal"),
      fila.enfileirar(t("b2"), "fundo", "baixa"),
      fila.enfileirar(t("a1"), "g", "alta"),
      fila.enfileirar(t("n2"), "g"),
    ]);
    expect(ordem).toEqual(["b0", "a1", "n1", "n2", "b1", "b2"]);
  });
});

describe("fila: recuo de 429 numa tarefa baixa não trava as de nível maior", () => {
  it("a alta que chega durante o recuo da baixa roda em ~3 s; a baixa tenta de novo depois, com o recuo", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const ordem: { n: string; t: number }[] = [];
    let alta: Promise<unknown> | null = null;
    let tentativas = 0;
    const baixa = fila.enfileirar(async () => {
      tentativas++;
      if (tentativas <= 3) {
        if (tentativas === 1) alta = fila.enfileirar(async () => void ordem.push({ n: "alta", t: r.agora() }), "g", "alta");
        throw new ErroLimite();
      }
      ordem.push({ n: "baixa", t: r.agora() });
    }, "fundo", "baixa");
    const inicio = r.agora();
    await baixa;
    await alta;
    expect(ordem.map((x) => x.n)).toEqual(["alta", "baixa"]);
    expect(ordem[0]!.t - inicio).toBeLessThanOrEqual(3000);
    // recuo mantido: 3 s + 6 s + 12 s depois do 1º 429
    expect(ordem[1]!.t - inicio).toBeGreaterThanOrEqual(21_000);
    expect(tentativas).toBe(4);
  });

  it("baixa em recuo pode ser cancelada (troca de jogo) e não roda de novo", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    let n = 0;
    let p2: Promise<unknown> | null = null;
    const p = fila.enfileirar(async () => {
      n++;
      if (n === 1) p2 = fila.enfileirar(async () => fila.cancelar("fundo"), "g", "normal");
      throw new ErroLimite();
    }, "fundo", "baixa");
    await expect(p).rejects.toBeInstanceOf(ErroCancelado);
    await p2;
    expect(n).toBe(1);
  });
});

describe("fila: cancelar alcança a tarefa em recuo de 429", () => {
  it("baixa em recuo, sem ninguém na fila: cancelar faz ela desistir antes da próxima tentativa", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    let n = 0;
    const p = fila.enfileirar(async () => {
      n++;
      if (n === 1) queueMicrotask(() => fila.cancelar("fundo"));
      throw new ErroLimite();
    }, "fundo", "baixa");
    await expect(p).rejects.toBeInstanceOf(ErroCancelado);
    expect(n).toBe(1);
  });

  it("cancelar outro grupo não mexe na tarefa em curso", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    let n = 0;
    const p = fila.enfileirar(async () => {
      n++;
      if (n === 1) {
        fila.cancelar("outro");
        throw new ErroLimite();
      }
      return "ok";
    }, "fundo", "baixa");
    await expect(p).resolves.toBe("ok");
  });

});

describe("fila: recuo de 429 numa normal (jogo na tela) não trava a venda", () => {
  it("a alta que chega durante o recuo da normal roda em ~3 s", async () => {
    const r = relogio();
    const fila = criarFila({ ...r, pausaMs: 3000 });
    const ordem: { n: string; t: number }[] = [];
    let alta: Promise<unknown> | null = null;
    let n = 0;
    const inicio = r.agora();
    await fila.enfileirar(async () => {
      if (n++ < 3) {
        if (n === 1) alta = fila.enfileirar(async () => void ordem.push({ n: "alta", t: r.agora() }), "g", "alta");
        throw new ErroLimite();
      }
      ordem.push({ n: "normal", t: r.agora() });
    }, "g", "normal");
    await alta;
    expect(ordem.map((x) => x.n)).toEqual(["alta", "normal"]);
    expect(ordem[0]!.t - inicio).toBeLessThanOrEqual(3000);
    expect(ordem[1]!.t - inicio).toBeGreaterThanOrEqual(21_000);
  });
});
