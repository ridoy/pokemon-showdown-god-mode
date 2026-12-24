// Reads exact EV/IV/nature spreads from the Pokémon Showdown Teambuilder storage.
//
// The battle request only gives us final stats, but if the player built their team
// in this browser, the real spreads are saved in `window.Storage.teams` as packed
// team strings. We match the battle's team (by species set + format) to a stored
// team and pull the exact spreads. Runs in MAIN world, so `window.Storage` (the
// PS client's storage object, which shadows the native one) is reachable.

import type { StatsTable } from "@smogon/calc";
import type { Spread } from "./calc/engine";

// The parts of the PS client's storage object we read.
interface PSStoredSet {
  species?: string;
  name?: string;
  nature?: string;
  evs?: Partial<StatsTable>;
  ivs?: Partial<StatsTable>;
}
interface PSStoredTeam {
  format?: string;
  team?: string | PSStoredSet[];
}
interface PSStorage {
  teams?: PSStoredTeam[];
  unpackTeam?(packed: string): PSStoredSet[] | null;
}

// lib.dom types `window.Storage` as the native constructor that PS replaces.
function getStorage(): PSStorage | undefined {
  return window.Storage as unknown as PSStorage | undefined;
}

function idify(s: string | null | undefined): string {
  return ("" + (s || "")).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getTeams(): PSStoredTeam[] | null {
  const S = getStorage();
  // PS overrides window.Storage with its own object; the native one has no `.teams`.
  if (!S || !Array.isArray(S.teams)) return null;
  return S.teams;
}

function unpack(team: PSStoredTeam["team"]): PSStoredSet[] | null {
  const S = getStorage();
  if (typeof team === "string") {
    if (S && typeof S.unpackTeam === "function") {
      try {
        return S.unpackTeam(team);
      } catch (e) {
        return null;
      }
    }
    return null;
  }
  return Array.isArray(team) ? team : null;
}

// Find the stored team whose species match the given battle team (same format).
function findStoredTeam(formatId: string, speciesList: string[]): PSStoredSet[] | null {
  const teams = getTeams();
  if (!teams) return null;
  const want = speciesList.map(idify).filter(Boolean);
  if (!want.length) return null;
  for (const t of teams) {
    if (formatId && t.format && idify(t.format) !== idify(formatId)) continue;
    const sets = unpack(t.team);
    if (!sets || !sets.length) continue;
    const have = new Set(sets.map((s) => idify(s.species || s.name)));
    if (want.every((w) => have.has(w))) return sets;
  }
  return null;
}

// Return a map of speciesId -> { nature, evs, ivs } from the matched stored team,
// or null if no matching team is saved locally.
export function storedSpreads(formatId: string, speciesList: string[]): Record<string, Spread> | null {
  const sets = findStoredTeam(formatId, speciesList);
  if (!sets) return null;
  const map: Record<string, Spread> = {};
  for (const s of sets) {
    map[idify(s.species || s.name)] = {
      nature: s.nature || "Hardy",
      evs: Object.assign({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, s.evs || {}),
      ivs: Object.assign({ hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 }, s.ivs || {}),
    };
  }
  return map;
}

export { idify };
