import { describe, expect, it } from "vitest";
import { lerContextoMercado } from "./contexto.ts";
import { REGRA_PADRAO } from "../core/tipos.ts";

const queryData = (moeda: unknown) =>
  JSON.stringify({ queries: [{ queryKey: ["AOWarningCookie"], state: { data: null } }, { queryKey: ["CurrentUserWalletDetails", 1], state: { data: { currency_code: moeda, wallet_country_code: "BR" } } }] });
const janela = (o: { steamid?: unknown; pais?: unknown; moeda?: unknown; qd?: unknown } = {}) => ({
  UserConfig: { logged_in: true, steamid: o.steamid ?? "76561198000000001", country_code: o.pais ?? "BR" },
  SSR: { hydrated: true, renderContext: { queryData: o.qd ?? queryData(o.moeda ?? 7) } },
});
const COOKIE = "Steam_Language=english; sessionid=abc123DEF; timezoneOffset=-10800,0";

describe("lerContextoMercado (página nova do mercado, sem g_steamID/g_rgWalletInfo)", () => {
  it("lê steamid do UserConfig, sessão do cookie, moeda da carteira no queryData e país", () => {
    expect(lerContextoMercado(janela(), COOKIE)).toEqual({ steamid: "76561198000000001", sessionid: "abc123DEF", moeda: 7, pais: "BR", proprio: true, regra: REGRA_PADRAO });
  });
  it("sem login, sem sessão, sem carteira ou com valores fora do formato: null", () => {
    expect(lerContextoMercado(janela({ steamid: "0" }), COOKIE)).toBeNull();
    expect(lerContextoMercado(janela(), "Steam_Language=english")).toBeNull();
    expect(lerContextoMercado(janela(), "sessionid=a;b")).not.toBeNull(); // só o valor até o ;
    expect(lerContextoMercado(janela(), "sessionid=<x>")).toBeNull();
    expect(lerContextoMercado(janela({ moeda: "7" }), COOKIE)).toBeNull();
    expect(lerContextoMercado(janela({ qd: "{não é json" }), COOKIE)).toBeNull();
    expect(lerContextoMercado(janela({ pais: "Brasil" }), COOKIE)).toBeNull();
    expect(lerContextoMercado({}, COOKIE)).toBeNull();
  });
  it("cookie com nome parecido (xsessionid) não conta", () => {
    expect(lerContextoMercado(janela(), "xsessionid=abc")).toBeNull();
  });
});
