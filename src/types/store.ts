import { Faction, IArmy } from './army';
import type { IModifierDefinition, IModifierInstance } from './modifiers';
import type { INotification } from './notification';
import type { ISequenceSimulationResult, TSequenceStep } from './sequenceSimulator';
import type { ISimulationResult } from './simulations';
import type { StatsResults, TResults } from './stats';
import type { IUnit } from './unit';

export type TError = boolean | string | null;

export interface IModifiersStore {
  pending: boolean;
  items: IModifierDefinition[];
  error: TError;
}

export interface ITargetModifiersStore {
  pending: boolean;
  items: IModifierDefinition[];
  error: TError;
}

export type IUnitStore = IUnit[];

export interface ITargetStore {
  modifiers: IModifierInstance[];
}

export interface IStatsStore {
  pending: boolean;
  payload: TResults;
  damageResults: StatsResults;
  effectiveHealthResults: StatsResults;
  rankingDamageResults: StatsResults;
  rankingEffectiveHealthResults: StatsResults;
  per100Points: boolean;
  error: TError;
}

export interface ISimulationsStore {
  pending: boolean;
  results: ISimulationResult[];
  error: TError;
}

export interface ISequenceSimulatorStore {
  pending: boolean;
  steps: TSequenceStep[];
  results: ISequenceSimulationResult | null;
  error: TError;
}

export type INotificationsStore = INotification[];

export type TPlayerSide = 'Self' | 'Opponent';

export interface IListAnalysisPlayerStore {
  armyListText: string;
  analysisText: string;
}

export type IListAnalysisByPlayerStore = Record<TPlayerSide, IListAnalysisPlayerStore>;

export interface IConfigStore {
  /** Whether the app is in dark mode or not */
  darkMode: boolean;
  /** Whether to display the desktop graphs as tabbed, or a list */
  desktopGraphList: boolean;
  /** The number of simulations to run */
  numSimulations: number;
  /** Whether to use the rail version of the left navigation for lg breakpoints */
  useRailLg: boolean;
  importReplace: boolean;
  exportFilename: string;
  btRepositoryUrl: string;
  otherPlayerArmy: IUnit[];
  activePlayer: TPlayerSide;
  /** List-analysis draft text and analysis output keyed by player */
  listAnalysisByPlayer: IListAnalysisByPlayerStore;
}

export interface IBattletomesStore {
  battletomes: IArmy[];
  rankingFaction: Faction;
}

export interface IStore {
  modifiers: IModifiersStore;
  targetModifiers: ITargetModifiersStore;
  units: IUnitStore;
  battletomes: IBattletomesStore;
  target: ITargetStore;
  stats: IStatsStore;
  sequenceSimulator: ISequenceSimulatorStore;
  simulations: ISimulationsStore;
  notifications: INotificationsStore;
  config: IConfigStore;
}
