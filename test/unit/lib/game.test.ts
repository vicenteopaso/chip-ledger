import { describe, expect, it } from "vitest";

import {
  activePlayers,
  canStartGame,
  cashOutRate,
  cashOutValue,
  countedChips,
  countedValue,
  createGame,
  initialOf,
  GameStateSchema,
  issuedChips,
  playerName,
  pot,
  stackValue,
  totalBuyins,
} from "@/lib/game";
import { randomId, sequentialIds } from "@/lib/ids";
import { defaultGame, gameWith } from "@/test/unit/fixtures";

describe("createGame", () => {
  it("REQ-0001-26: defaults to 4 players, 10 EUR, spread on, and chips balanced for the buy-in", () => {
    const game = createGame(sequentialIds("x"));
    expect(game).toMatchObject({
      screen: "setup",
      count: 4,
      buyIn: 10,
      currency: "EUR",
      scale: true,
      uniformValue: false,
      autoChips: true,
    });
    expect(game.players).toHaveLength(10);
    expect(game.players.every((p) => p.buyins === 1 && p.name === "")).toBe(true);
    expect(game.chips.map((c) => [c.color, c.count, c.value])).toEqual([
      ["white", 22, 0.1],
      ["red", 13, 0.2],
      ["blue", 13, 0.4],
    ]);
    expect(game.uniformChip).toEqual({ count: 40, value: 0.25 });
    expect(stackValue(game)).toBeCloseTo(10, 10);
    expect(GameStateSchema.safeParse(game).success).toBe(true);
  });

  it("gives every player and chip a distinct id", () => {
    const game = createGame(randomId);
    const ids = [...game.players, ...game.chips].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("GameStateSchema", () => {
  it("REQ-0001-29: games saved before balancing existed load unbalanced", () => {
    const older: Record<string, unknown> = { ...defaultGame() };
    delete older.autoChips;
    const parsed = GameStateSchema.safeParse(older);
    expect(parsed.success && parsed.data.autoChips).toBe(false);
  });

  it("REQ-0001-30: accepts every listed currency and rejects others", () => {
    expect(GameStateSchema.safeParse({ ...defaultGame(), currency: "CLP" }).success).toBe(true);
    expect(GameStateSchema.safeParse({ ...defaultGame(), currency: "XXX" }).success).toBe(false);
  });

  it("REQ-0001-28: games saved before the same-value option load with it off", () => {
    const older: Record<string, unknown> = { ...defaultGame() };
    delete older.uniformValue;
    const parsed = GameStateSchema.safeParse(older);
    expect(parsed.success && parsed.data.uniformValue).toBe(false);
  });

  it("REQ-0002-33: games saved before the sharing choice load sharing by chips", () => {
    const older: Record<string, unknown> = { ...defaultGame() };
    delete older.spreadBy;
    const parsed = GameStateSchema.safeParse(older);
    expect(parsed.success && parsed.data.spreadBy).toBe("chips");
    expect(GameStateSchema.safeParse({ ...defaultGame(), spreadBy: "dice" }).success).toBe(false);
  });

  it("REQ-0001-26: rejects duplicate chip colors", () => {
    const game = defaultGame();
    const chips = game.chips.map((chip) => ({ ...chip, color: "red" as const }));
    expect(GameStateSchema.safeParse({ ...game, chips }).success).toBe(false);
  });

  it("REQ-0001-03, -26: rejects a player count outside 2–10 or beyond the saved slots", () => {
    const game = defaultGame();
    expect(GameStateSchema.safeParse({ ...game, count: 1 }).success).toBe(false);
    expect(GameStateSchema.safeParse({ ...game, count: 11 }).success).toBe(false);
    expect(GameStateSchema.safeParse({ ...game, count: 2 }).success).toBe(true);
    expect(GameStateSchema.safeParse({ ...game, count: 10 }).success).toBe(true);
    const five = game.players.slice(0, 5);
    expect(GameStateSchema.safeParse({ ...game, count: 6, players: five }).success).toBe(false);
    expect(GameStateSchema.safeParse({ ...game, players: game.players.slice(0, 1) }).success).toBe(
      false,
    );
  });

  it("REQ-0001-26: reports why a game is rejected", () => {
    const game = defaultGame();
    const chips = game.chips.map((chip) => ({ ...chip, color: "red" as const }));
    const dupes = GameStateSchema.safeParse({ ...game, chips });
    expect(dupes.error?.issues).toContainEqual(
      expect.objectContaining({ path: ["chips"], message: "Chip colors must be unique" }),
    );
    const five = game.players.slice(0, 5);
    const over = GameStateSchema.safeParse({ ...game, count: 6, players: five });
    expect(over.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ["count"],
        message: "Player count exceeds the player slots",
      }),
    );
  });

  it("AC-0001-17: a game saved with six slots loads with ten", () => {
    const game = defaultGame();
    const six = game.players.slice(0, 6).map((p, i) => ({ ...p, name: `P${String(i + 1)}` }));
    const parsed = GameStateSchema.safeParse({ ...game, count: 5, players: six });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.count).toBe(5);
    expect(parsed.data.players).toHaveLength(10);
    expect(parsed.data.players.slice(0, 6).map((p) => p.name)).toEqual(six.map((p) => p.name));
    expect(parsed.data.players.slice(6).map((p) => [p.id, p.name, p.buyins])).toEqual([
      ["slot-7", "", 1],
      ["slot-8", "", 1],
      ["slot-9", "", 1],
      ["slot-10", "", 1],
    ]);
  });
});

describe("selectors", () => {
  it("REQ-0001-03: names blank players by slot number", () => {
    const game = defaultGame();
    const [first, second] = game.players;
    if (!first || !second) throw new Error("fixture");
    const named = { ...second, name: "  Ben " };
    const withName = { ...game, players: [first, named, ...game.players.slice(2)] };
    expect(playerName(withName, first)).toBe("Player 1");
    expect(playerName(withName, named)).toBe("Ben");
  });

  it("REQ-0001-03: only the first `count` players are active", () => {
    expect(activePlayers(gameWith({ count: 5 }))).toHaveLength(5);
  });

  it("REQ-0001-09, -11: computes stack, rate, buy-ins and pot", () => {
    const game = gameWith({ buyIn: 40 });
    expect(stackValue(game)).toBe(20);
    expect(cashOutRate(game)).toBe(2);
    expect(totalBuyins(game)).toBe(4);
    expect(pot(game)).toBe(160);
  });

  it("REQ-0001-11: uses a rate of 1 when the stack is worth nothing", () => {
    const game = gameWith({ chips: [{ id: "white", color: "white", count: 0, value: 1 }] });
    expect(cashOutRate(game)).toBe(1);
  });

  it("REQ-0001-11, -12: values a player's chips and counts issued vs counted", () => {
    const game = defaultGame();
    const players = game.players.map((p, i) =>
      i === 0 ? { ...p, counts: { white: 40, red: 2 } } : p,
    );
    const counted = { ...game, players };
    const [first] = players;
    const [white] = game.chips;
    if (!first || !white) throw new Error("fixture");
    expect(cashOutValue(counted, first)).toBe(11);
    expect(issuedChips(counted, white)).toBe(80);
    expect(countedChips(counted, white)).toBe(40);
    expect(countedValue(counted)).toBe(11);
  });

  it("REQ-0001-07: allows starting only with a buy-in and a stack worth something", () => {
    expect(canStartGame(defaultGame())).toBe(true);
    expect(canStartGame(gameWith({ buyIn: 0 }))).toBe(false);
    expect(
      canStartGame(gameWith({ chips: [{ id: "red", color: "red", count: 0, value: 1 }] })),
    ).toBe(false);
  });
});

describe("initialOf", () => {
  it("AC-0005-04, REQ-0005-06: is the first letter, upper-cased", () => {
    expect(initialOf("ana")).toBe("A");
    expect(initialOf("  Alex ")).toBe("A");
    expect(initialOf("élodie")).toBe("É");
  });

  it("REQ-0005-06: keeps a whole character and is empty for a blank name", () => {
    expect(initialOf("🂡 Ace")).toBe("🂡");
    expect(initialOf("   ")).toBe("");
  });
});
