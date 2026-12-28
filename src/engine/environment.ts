import {
  EVENT_IDS,
  EVENTS,
  GOODS,
  GOOD_IDS,
  RULES,
  SEASONS,
  SEASON_IDS,
  SEASON_WEATHERS,
  WEATHER,
  type EventId,
  type WeatherId,
} from './config';
import type { Rng } from './rng';
import type { GameState, PlayerId, RoundEnvironment } from './types';

export function weightedWeatherPick(rng: Rng, options: { weather: WeatherId; weight: number }[]): WeatherId {
  const total = options.reduce((s, o) => s + o.weight, 0);
  let r = rng.next() * total;
  for (const o of options) {
    r -= o.weight;
    if (r < 0) return o.weather;
  }
  return options[options.length - 1].weather;
}

/** Pick a wrong weather (different from the real one) for a false tip. */
export function pickWrongWeather(rng: Rng, seasonIndex: number, actual: WeatherId): WeatherId {
  const options = SEASON_WEATHERS[SEASON_IDS[seasonIndex]].filter((o) => o.weather !== actual);
  return weightedWeatherPick(rng, options);
}

/**
 * Roll the environment of one round:
 *  - forecast: weighted pick for the season.
 *  - weather: equals the forecast with 75% probability, otherwise a different season weather.
 *  - event: none in round 0; from round 1 on, 30% chance of a random event.
 *  - warehouse_fire targets one random active player.
 */
export function rollEnvironment(state: GameState, roundIndex: number, rng: Rng): RoundEnvironment {
  const seasonIndex = Math.floor(roundIndex / RULES.roundsPerSeason);
  const options = SEASON_WEATHERS[SEASON_IDS[seasonIndex]];

  const forecast = weightedWeatherPick(rng, options);
  let weather: WeatherId = forecast;
  if (rng.next() >= RULES.forecastAccuracy) {
    weather = weightedWeatherPick(
      rng,
      options.filter((o) => o.weather !== forecast),
    );
  }

  let event: EventId | null = null;
  if (roundIndex > 0 && rng.next() < RULES.eventChance) {
    event = EVENT_IDS[Math.floor(rng.next() * EVENT_IDS.length)];
  }

  let eventTarget: PlayerId | null = null;
  if (event === 'warehouse_fire') {
    const active = [...state.order].sort().filter((id) => state.players[id] && !state.players[id].idle);
    if (active.length > 0) eventTarget = active[Math.floor(rng.next() * active.length)];
  }

  return { roundIndex, seasonIndex, forecast, weather, event, eventTarget };
}

/** Short Arabic summary of the weather demand multipliers. */
export function describeWeather(weather: WeatherId): string {
  const w = WEATHER[weather];
  const parts = GOOD_IDS.filter((g) => w.demand[g] !== 1).map((g) => `${GOODS[g].nameAr} ×${w.demand[g]}`);
  return `${w.emoji} ${w.nameAr} — ${parts.join('، ')}`;
}

export function eventName(event: EventId): string {
  return EVENTS[event].nameAr;
}

export function seasonName(seasonIndex: number): string {
  return SEASONS[SEASON_IDS[seasonIndex]].nameAr;
}
