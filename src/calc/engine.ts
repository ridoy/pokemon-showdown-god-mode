// Thin wrapper around @smogon/calc that the UI talks to.
import {
  calculate,
  Generations,
  Pokemon,
  Move,
  Field,
  ITEMS,
  ABILITIES,
  MOVES,
  type GenerationNum,
  type Result,
  type State,
  type StatsTable,
} from "@smogon/calc";

type Generation = ReturnType<typeof Generations.get>;
type PokemonOptions = NonNullable<ConstructorParameters<typeof Pokemon>[2]>;

export type Weather = NonNullable<State.Field["weather"]>;
export type Status = NonNullable<State.Pokemon["status"]>;

// An EV/IV spread plus nature: everything needed to reproduce final stats.
export interface Spread {
  nature: string;
  evs: StatsTable;
  ivs: StatsTable;
}

export interface PokemonConfig {
  species: string;
  level?: number;
  nature?: string;
  item?: string;
  ability?: string;
  status?: Status;
  evs?: Partial<StatsTable>;
  ivs?: Partial<StatsTable>;
  boosts?: Partial<StatsTable>;
  curHP?: number;
}

export interface FieldConfig {
  weather?: Weather | "";
  attackerSide?: State.Side;
  defenderSide?: State.Side;
}

// Display-ready outcome of one move. `error` is set when the calc failed.
export interface MoveResult {
  move: string;
  isDamaging: boolean;
  minRaw: number;
  maxRaw: number;
  minPct: number;
  maxPct: number;
  koText: string;
  desc: string;
  error?: string;
}

const genCache: Partial<Record<GenerationNum, Generation>> = {};
export function getGen(num: GenerationNum): Generation {
  if (!genCache[num]) genCache[num] = Generations.get(num);
  return genCache[num];
}

// Sorted name lists for the editor dropdowns, per generation.
export function itemList(num: GenerationNum): string[] {
  return (ITEMS[num] || []).slice().sort();
}
export function abilityList(num: GenerationNum): string[] {
  return (ABILITIES[num] || []).slice().sort();
}
export function moveList(num: GenerationNum): string[] {
  return Object.keys(MOVES[num] || {}).sort();
}

// Build a @smogon/calc Pokemon from a plain config object produced by the panel.
export function buildPokemon(num: GenerationNum, cfg: PokemonConfig): Pokemon {
  const gen = getGen(num);
  const opts: PokemonOptions = {
    level: cfg.level || 100,
    nature: cfg.nature || "Hardy",
    evs: cfg.evs,
    ivs: cfg.ivs,
    boosts: cfg.boosts,
  };
  if (cfg.item) opts.item = cfg.item;
  if (cfg.ability) opts.ability = cfg.ability;
  if (cfg.status) opts.status = cfg.status;
  if (cfg.curHP != null) opts.curHP = cfg.curHP;
  return new Pokemon(gen, cfg.species, opts);
}

// Build a Field for a singles battle.
export function buildField(num: GenerationNum, cfg?: FieldConfig): Field {
  cfg = cfg || {};
  return new Field({
    gameType: "Singles",
    weather: cfg.weather || undefined,
    attackerSide: cfg.attackerSide || {},
    defenderSide: cfg.defenderSide || {},
  });
}

// Calculate one move. Never throws: failures come back with `error` set.
export function calcMove(
  num: GenerationNum,
  attacker: Pokemon,
  defender: Pokemon,
  moveName: string,
  field: Field
): MoveResult {
  const gen = getGen(num);
  try {
    const move = new Move(gen, moveName);
    const result = calculate(gen, attacker, defender, move, field);
    const [minRaw, maxRaw] = result.range();
    const maxHP = result.defender.stats.hp;
    const pct = (raw: number) => Math.round((raw * 1000) / maxHP) / 10;
    let ko: ReturnType<Result["kochance"]> | null = null;
    try {
      ko = result.kochance();
    } catch (e) {
      ko = null;
    }
    return {
      move: move.name,
      isDamaging: maxRaw > 0,
      minRaw,
      maxRaw,
      minPct: pct(minRaw),
      maxPct: pct(maxRaw),
      koText: ko && ko.text ? ko.text : "",
      desc: safeDesc(result),
    };
  } catch (e) {
    return {
      move: moveName,
      isDamaging: false,
      minRaw: 0,
      maxRaw: 0,
      minPct: 0,
      maxPct: 0,
      koText: "",
      desc: "",
      error: String(e && (e as Error).message ? (e as Error).message : e),
    };
  }
}

type NonHpStat = Exclude<keyof StatsTable, "hp">;

// Nature -> [boostedStat, loweredStat] (calc stat keys). Empty = neutral.
const NATURE_EFFECTS: Record<string, [up?: NonHpStat, down?: NonHpStat]> = {
  Hardy: [], Lonely: ["atk", "def"], Brave: ["atk", "spe"], Adamant: ["atk", "spa"], Naughty: ["atk", "spd"],
  Bold: ["def", "atk"], Docile: [], Relaxed: ["def", "spe"], Impish: ["def", "spa"], Lax: ["def", "spd"],
  Timid: ["spe", "atk"], Hasty: ["spe", "def"], Serious: [], Jolly: ["spe", "spa"], Naive: ["spe", "spd"],
  Modest: ["spa", "atk"], Mild: ["spa", "def"], Quiet: ["spa", "spe"], Bashful: [], Rash: ["spa", "spd"],
  Calm: ["spd", "atk"], Gentle: ["spd", "def"], Sassy: ["spd", "spe"], Careful: ["spd", "spa"], Quirky: [],
};

// Reverse-engineer an EV spread + nature from a Pokémon's known final stats
// (the client exposes these for your own team, but not the EVs). Assumes 31 IVs,
// which is universal in Gen 3 competitive play. Returns { nature, evs, ivs } or
// null if no spread reproduces the stats. Any matching spread reproduces the
// exact stats, so the damage calc is correct even when the nature is ambiguous.
export function inferSpread(
  num: GenerationNum,
  species: string,
  level: number,
  realStats: StatsTable | null
): Spread | null {
  if (!realStats || realStats.hp == null) return null;
  const gen = getGen(num);
  let base: Readonly<StatsTable>;
  try {
    base = new Pokemon(gen, species).species.baseStats;
  } catch (e) {
    return null;
  }
  if (!base) return null;
  const lvl = level || 100;
  const IV = 31;
  const calcStat = (b: number, ev: number, mult: number, isHP: boolean) => {
    const common = Math.floor(((2 * b + IV + Math.floor(ev / 4)) * lvl) / 100);
    return isHP ? common + lvl + 10 : Math.floor((common + 5) * mult);
  };
  // Find the smallest canonical (multiple of 4) EV reproducing `target`.
  const findEV = (b: number, target: number, mult: number, isHP: boolean) => {
    for (let ev = 0; ev <= 252; ev += 4) if (calcStat(b, ev, mult, isHP) === target) return ev;
    return -1;
  };

  const hpEv = findEV(base.hp, realStats.hp, 1, true);
  if (hpEv < 0) return null;

  const others: NonHpStat[] = ["atk", "def", "spa", "spd", "spe"];
  let best: { nature: string; evs: StatsTable; total: number; neutral: boolean } | null = null;
  for (const nature of Object.keys(NATURE_EFFECTS)) {
    const [up, down] = NATURE_EFFECTS[nature];
    const evs = { hp: hpEv, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
    let ok = true;
    let total = hpEv;
    for (const s of others) {
      if (realStats[s] == null) { ok = false; break; }
      const mult = s === up ? 1.1 : s === down ? 0.9 : 1.0;
      const ev = findEV(base[s], realStats[s], mult, false);
      if (ev < 0) { ok = false; break; }
      evs[s] = ev;
      total += ev;
    }
    if (!ok || total > 510) continue;
    // Prefer the smallest total EVs (what players actually run); tie-break neutral.
    const neutral = NATURE_EFFECTS[nature].length === 0;
    if (!best || total < best.total || (total === best.total && neutral && !best.neutral)) {
      best = { nature, evs, total, neutral };
    }
  }
  if (!best) return null;
  return {
    nature: best.nature,
    evs: best.evs,
    ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
  };
}

function safeDesc(result: Result): string {
  try {
    return result.desc();
  } catch (e) {
    return "";
  }
}
