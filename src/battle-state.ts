// Reads the Pokémon Showdown client's live battle state (the page `app` global)
// into a normalized, calc-friendly snapshot. This module runs in the page's MAIN
// world, so `window.app` is directly accessible.
//
// We are defensive about the client's object shapes: only `speciesForme`, `boosts`,
// `level`, `status`, `item`, `ability`, `moves`/`moveTrack` and `fainted` are read,
// each guarded, because the precise client `Pokemon` shape can vary across builds.

import type { GenerationNum, StatsTable } from "@smogon/calc";
import type { Spread, Status, Weather } from "./calc/engine";
import { storedSpreads, idify } from "./team-storage";

// The parts of the PS client we read. Nearly everything is optional because these
// objects come from the page and their shape isn't guaranteed.
interface PSPokemon {
  speciesForme: string;
  name?: string;
  details?: string;
  level?: number;
  hp?: number;
  maxhp?: number;
  condition?: string;
  status?: Status;
  item?: string;
  ability?: string;
  baseAbility?: string;
  boosts?: Partial<StatsTable>;
  stats?: Omit<StatsTable, "hp">;
  moves?: string[];
  moveTrack?: (string | [name: string, ppUsed: number])[];
  fainted?: boolean;
}
interface PSSide {
  active?: (PSPokemon | null)[];
  pokemon?: PSPokemon[];
  sideConditions?: Record<string, unknown>;
}
interface PSDexCollection {
  get(nameOrId: string): { name?: string } | null | undefined;
}
interface PSBattle {
  id?: string;
  gen?: GenerationNum;
  tier?: string;
  turn?: number;
  weather: string;
  dex: { items: PSDexCollection; abilities: PSDexCollection; moves: PSDexCollection };
  // Null when spectating; getBattle() only returns battles where it is set.
  myPokemon: PSPokemon[] | null;
  mySide?: PSSide;
  farSide?: PSSide;
}

declare global {
  interface Window {
    app?: { curRoom?: { battle?: PSBattle } | null };
  }
}

export interface SideConditions {
  isReflect?: boolean;
  isLightScreen?: boolean;
}

interface TeamEntry {
  species: string;
  level: number;
  item: string;
  ability: string;
  status: Status;
  boosts: Partial<StatsTable>;
}
export interface MyTeamEntry extends TeamEntry {
  moves: string[];
  fainted: boolean;
  storedSet: Spread | null;
  realStats: StatsTable | null;
}
export interface TheirTeamEntry extends TeamEntry {
  revealedMoves: string[];
  hpPct: number;
  isActive: boolean;
}

export interface Snapshot {
  gen: GenerationNum;
  tier: string;
  field: { weather: Weather | ""; mySide: SideConditions; farSide: SideConditions };
  mine: { team: MyTeamEntry[]; activeIndex: number };
  theirs: { team: TheirTeamEntry[]; activeIndex: number };
}

const WEATHER_MAP: Record<string, Weather> = {
  sandstorm: "Sand",
  sunnyday: "Sun",
  raindance: "Rain",
  hail: "Hail",
};

function getBattle(): PSBattle | null {
  const app = window.app;
  if (!app || !app.curRoom || !app.curRoom.battle) return null;
  const battle = app.curRoom.battle;
  if (!battle.myPokemon) return null;
  return battle;
}

// The client stores items/abilities/moves as IDs (e.g. "choiceband", "rockslide"),
// but @smogon/calc expects display names ("Choice Band"). `dex.<collection>.get`
// accepts either form and returns the canonical entry, so it normalizes both.
function dexName(collection: PSDexCollection, val: string | undefined): string {
  if (!val) return "";
  try {
    const entry = collection.get(val);
    return entry && entry.name ? entry.name : val;
  } catch (e) {
    return val;
  }
}

// Is there a battle room currently focused with usable state?
export function hasActiveBattle(): boolean {
  return getBattle() != null;
}

function toName(forme: string | undefined): string {
  return forme || "";
}

function parseLevelFromDetails(details: string | undefined): number {
  if (!details) return 100;
  const m = /L(\d+)/.exec(details);
  return m ? parseInt(m[1], 10) : 100;
}

function hpPct(pkmn: PSPokemon): number {
  if (!pkmn) return 100;
  if (typeof pkmn.hp === "number" && typeof pkmn.maxhp === "number" && pkmn.maxhp > 0) {
    return Math.round((pkmn.hp / pkmn.maxhp) * 100);
  }
  return 100;
}

function normalizeStatus(status: Status | undefined): Status {
  // Client uses short codes (brn, par, slp, frz, psn, tox); @smogon/calc wants the same.
  return status || "";
}

// Revealed move names for an opponent client Pokemon (best-effort).
function revealedMoves(pkmn: PSPokemon): string[] {
  if (!pkmn) return [];
  const out: string[] = [];
  if (Array.isArray(pkmn.moveTrack)) {
    for (const entry of pkmn.moveTrack) {
      const name = Array.isArray(entry) ? entry[0] : entry;
      if (name) out.push(name);
    }
  } else if (Array.isArray(pkmn.moves)) {
    out.push(...pkmn.moves);
  }
  return out;
}

// Extract our own final stats from a request-side Pokémon entry, if present.
// HP comes from maxhp (or the "cur/max" condition string); the rest from .stats.
function myRealStats(p: PSPokemon): StatsTable | null {
  const s = p.stats;
  if (!s || s.atk == null) return null;
  let hp = p.maxhp;
  if (hp == null && typeof p.condition === "string") {
    const m = /\/(\d+)/.exec(p.condition);
    if (m) hp = parseInt(m[1], 10);
  }
  if (hp == null) return null;
  return { hp, atk: s.atk, def: s.def, spa: s.spa, spd: s.spd, spe: s.spe };
}

function readSideCond(side: PSSide | undefined): SideConditions {
  const cond = side && side.sideConditions ? side.sideConditions : {};
  return {
    isReflect: !!cond.reflect,
    isLightScreen: !!cond.lightscreen,
  };
}

// Build the snapshot. Returns null when there is no usable battle.
export function readSnapshot(): Snapshot | null {
  const battle = getBattle();
  if (!battle) return null;

  const gen = battle.gen || 3;
  const dex = battle.dex;

  // Exact spreads from the Teambuilder, if this team was built in this browser.
  // Format id is parsed from the room id, e.g. "battle-gen3ou-123" -> "gen3ou".
  const formatId = (battle.id || "").split("-")[1] || "";
  const myFormes = (battle.myPokemon || []).map((p) => p.speciesForme);
  const stored = storedSpreads(formatId, myFormes);

  // --- My team (full info from the server request) ---
  const myActiveForme =
    battle.mySide && battle.mySide.active && battle.mySide.active[0]
      ? battle.mySide.active[0].speciesForme
      : null;
  const myActiveBoosts =
    battle.mySide && battle.mySide.active && battle.mySide.active[0]
      ? battle.mySide.active[0].boosts || {}
      : {};

  const myTeam: MyTeamEntry[] = (battle.myPokemon || []).map((p) => ({
    species: toName(p.speciesForme),
    level: p.level || 100,
    item: dexName(dex.items, p.item),
    ability: dexName(dex.abilities, p.ability || p.baseAbility),
    status: normalizeStatus(p.status),
    moves: (Array.isArray(p.moves) ? p.moves : []).map((m) => dexName(dex.moves, m)),
    fainted: !!p.fainted,
    boosts: {},
    // Exact spread from the Teambuilder when available; else final stats so the
    // panel can infer the spread (the request never includes EVs/IVs directly).
    storedSet: stored ? stored[idify(p.speciesForme)] || null : null,
    realStats: myRealStats(p),
  }));
  let myActiveIndex = myTeam.findIndex((p) => p.species === myActiveForme);
  if (myActiveIndex === -1) myActiveIndex = 0;
  if (myTeam[myActiveIndex]) myTeam[myActiveIndex].boosts = myActiveBoosts;

  // --- Opponent team (only revealed info) ---
  const farSide: PSSide = battle.farSide || {};
  const farActive = farSide.active && farSide.active[0] ? farSide.active[0] : null;
  const farPokemon = Array.isArray(farSide.pokemon) ? farSide.pokemon : [];
  // Make sure the active mon is represented even if `pokemon` is sparse.
  const seen = new Set<string>();
  const theirTeam: TheirTeamEntry[] = [];
  const pushTheir = (p: PSPokemon | null, isActive: boolean) => {
    if (!p) return;
    const species = toName(p.speciesForme || p.name);
    const key = species + (isActive ? "*" : "");
    if (seen.has(species)) return;
    seen.add(species);
    theirTeam.push({
      species,
      level: p.level || parseLevelFromDetails(p.details),
      status: normalizeStatus(p.status),
      boosts: p.boosts || {},
      revealedMoves: revealedMoves(p).map((m) => dexName(dex.moves, m)),
      item: dexName(dex.items, p.item),
      ability: dexName(dex.abilities, p.ability || p.baseAbility),
      hpPct: hpPct(p),
      isActive: !!isActive,
    });
  };
  pushTheir(farActive, true);
  for (const p of farPokemon) pushTheir(p, p === farActive);
  let theirActiveIndex = theirTeam.findIndex((p) => p.isActive);
  if (theirActiveIndex === -1) theirActiveIndex = 0;

  return {
    gen,
    tier: battle.tier || (battle.id || ""),
    field: {
      weather: WEATHER_MAP[battle.weather] || "",
      mySide: readSideCond(battle.mySide),
      farSide: readSideCond(battle.farSide),
    },
    mine: { team: myTeam, activeIndex: myActiveIndex },
    theirs: { team: theirTeam, activeIndex: theirActiveIndex },
  };
}

// A cheap signature used to detect when the snapshot meaningfully changed
// (battle id, turn, and the two active species), so the panel can re-sync.
export function snapshotSignature(): string {
  const battle = getBattle();
  if (!battle) return "none";
  const my =
    battle.mySide && battle.mySide.active && battle.mySide.active[0]
      ? battle.mySide.active[0].speciesForme
      : "?";
  const their =
    battle.farSide && battle.farSide.active && battle.farSide.active[0]
      ? battle.farSide.active[0].speciesForme
      : "?";
  return [battle.id, battle.turn, my, their, battle.weather].join("|");
}
