import { nanoid } from 'nanoid';
import { Faction, IArmy } from 'types/army';
import { IModifierInstance, IModifierInstanceParameter } from 'types/modifiers';
import { IUnitParameter, IWeaponProfileParameter } from 'types/unit';

export interface ICatalogResult {
  battletome: IArmy;
  warnings: string[];
}

export const normalizeRepositoryUrl = (value: string): string => {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a valid GitHub repository or raw catalog directory URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP(S) directory URL without credentials, query parameters, or a fragment.');
  }
  if (url.hostname === 'github.com') {
    const match = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/?$/);
    if (!match || url.port) {
      throw new Error('Use a GitHub repository root URL or a raw catalog directory URL.');
    }
    const repository = match[2].replace(/\.git$/, '');
    if (!repository || repository === '.' || repository === '..') {
      throw new Error('Use a GitHub repository root URL or a raw catalog directory URL.');
    }
    return `https://raw.githubusercontent.com/${match[1]}/${repository}/main/`;
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.toString();
};

const xmlDocument = (xml: string): Document => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'catalogue') {
    throw new Error('The response is not a valid XML catalogue.');
  }
  return doc;
};

const named = (element: Element, tag: string, name: string): Element | undefined =>
  Array.from(element.querySelectorAll(tag)).find((child) => child.getAttribute('name') === name);

const characteristic = (element: Element, name: string): string =>
  named(element, 'characteristic', name)?.textContent?.trim() ?? '';

const numberValue = (value: string, field: string): number => {
  const normalized = value.trim().replace(/\+$/, '');
  const result = /^[-–—]$/.test(normalized) && field === 'Rend' ? 0 : Number(normalized);
  if (!normalized || !Number.isFinite(result)) throw new Error(`Invalid ${field}: ${value || 'missing'}`);
  return result;
};

const defaultAmounts = (element: Element): number[] | undefined => {
  const value = element.getAttribute('defaultAmount');
  if (!value) return undefined;
  const amounts = value.split(',').map((part) => numberValue(part, 'model count'));
  if (amounts.some((amount) => amount < 0)) throw new Error('Invalid model count');
  return amounts;
};

const modifier = (id: string, options: IModifierInstance['options']): IModifierInstance => ({
  id, options, active: true, uuid: nanoid(),
});

const readWeapon = (
  profile: Element,
  entry: Element,
  modelAmounts: number[] | undefined,
  models: number,
  champion: boolean,
): IWeaponProfileParameter | undefined => {
  const type = profile.getAttribute('typeName');
  if (type !== 'Melee Weapon' && type !== 'Ranged Weapon') return undefined;
  const name = `${profile.getAttribute('name') || 'Weapon'}${type === 'Ranged Weapon' ? ' (ranged)' : ''}`;
  const amounts = defaultAmounts(entry);
  const numModels = modelAmounts && amounts && modelAmounts.length === amounts.length
    ? modelAmounts.reduce((sum, amount, index) => sum + amount * amounts[index], 0)
    : models;
  const attacks = characteristic(profile, 'Atk');
  const damage = characteristic(profile, 'Dmg');
  if (!attacks || !damage) throw new Error(`Missing attacks or damage for ${name}`);
  const ability = characteristic(profile, 'Ability').replace(/\s/g, '');
  const modifiers: IModifierInstance[] = [];
  if (champion && !ability.includes('Companion')) {
    modifiers.push(modifier('LEADER_BONUS', { characteristic: 'attacks', bonus: 1, numLeaders: 1 }));
  }
  if (ability.includes('Crit(Mortal)')) {
    modifiers.push(modifier('MORTAL_WOUNDS', {
      characteristic: 'to_hit', on: 6, mortalWounds: damage, unmodified: true, inAddition: false,
    }));
  }
  if (ability.includes('Crit(Auto-wound)')) {
    modifiers.push(modifier('AUTO_WOUND', { characteristic: 'to_hit', on: 6, unmodified: true }));
  }
  if (ability.includes('Crit(2Hits)')) {
    modifiers.push(modifier('EXPLODING', { characteristic: 'to_hit', on: 6, extraHits: 1, unmodified: true }));
  }
  if (ability.includes('Charge(+1Damage)')) {
    modifiers.push({ ...modifier('BONUS_CHARGE', { characteristic: 'damage', bonus: 1 }), active: false });
  }
  return {
    name,
    active: true,
    num_models: numModels,
    attacks,
    to_hit: numberValue(characteristic(profile, 'Hit'), `${name} hit`),
    to_wound: numberValue(characteristic(profile, 'Wnd'), `${name} wound`),
    rend: numberValue(characteristic(profile, 'Rnd'), 'Rend'),
    damage,
    modifiers,
  };
};

const readUnit = (element: Element, points: number, canReinforce: boolean): IUnitParameter[] => {
  const name = element.getAttribute('name') || '';
  if (!name) throw new Error('Unit has no name');
  const health = numberValue(characteristic(element, 'Health'), 'health');
  const save = numberValue(characteristic(element, 'Save'), 'save');
  if (health <= 0 || save <= 0) throw new Error('Health and save must be positive');
  const champion = Boolean(element.querySelector('categoryLink[name="CHAMPION"]'));
  const modifiers: IModifierInstanceParameter[] = [];
  const ward = element.querySelector('categoryLink[name^="WARD"]');
  if (ward) {
    const wardValue = (ward.getAttribute('name') || '').match(/\((\d+)\+\)/);
    if (!wardValue) throw new Error('Invalid ward value');
    modifiers.push({ id: 'TARGET_FNP', active: true, options: { on: Number(wardValue[1]) } });
  }
  if (element.querySelector('categoryLink[name="NIGHTHAUNT"], categoryLink[name="ETHEREAL"]')) {
    modifiers.push({ id: 'TARGET_ETHEREAL', active: true, options: {} });
  }

  let modelNodes = Array.from(element.querySelectorAll('selectionEntry[type="model"]'));
  if (!modelNodes.length) {
    const model = named(element, 'selectionEntry', name);
    if (!model) throw new Error('Model definition not found');
    modelNodes = [model];
  }

  const definitions = modelNodes.map((model) => {
    const amounts = defaultAmounts(model);
    const constraints = Array.from(model.children).find((child) => child.localName === 'constraints');
    const min = constraints?.querySelector('constraint[type="min"]')?.getAttribute('value');
    const models = amounts
      ? amounts.reduce((sum, amount) => sum + amount, 0)
      : numberValue(min || '', 'model count');
    if (models <= 0) throw new Error('Model count must be positive');
    const entries = Array.from(model.children).find((child) => child.localName === 'selectionEntries');
    const wargear = named(model, 'selectionEntryGroup', 'Wargear Options');
    const weapons = (entry: Element) => Array.from(entry.querySelectorAll('profile'))
      .map((profile) => readWeapon(profile, entry, amounts, models, champion))
      .filter((weapon): weapon is IWeaponProfileParameter => weapon !== undefined);
    const common = entries
      ? Array.from(entries.querySelectorAll('selectionEntry[type="upgrade"]')).flatMap(weapons)
      : [];
    const choices = wargear
      ? Array.from(wargear.querySelectorAll('selectionEntry[type="upgrade"]'))
        .filter((entry) => !entry.querySelector('selectionEntry[type="upgrade"]'))
        .map((entry) => ({ name: entry.getAttribute('name') || 'Option', weapons: weapons(entry) }))
        .filter((choice) => choice.weapons.length > 0)
      : [];
    return { models, common, choices };
  });

  const base: IUnitParameter = {
    name, points, health, save, models: definitions.reduce((sum, definition) => sum + definition.models, 0),
    active: false, reinforced: false, attacksModifier: 0, modifiers, weapon_profiles: [],
  };
  let variations = [base];
  definitions.forEach(({ common, choices }) => {
    variations = variations.map((unit) => ({ ...unit, weapon_profiles: [...(unit.weapon_profiles || []), ...common] }));
    if (choices.length) {
      variations = choices.flatMap((choice) => variations.map((unit) => ({
        ...unit, name: `${unit.name} (${choice.name})`,
        weapon_profiles: [...(unit.weapon_profiles || []), ...choice.weapons],
      })));
    }
  });
  if (variations.every((unit) => !unit.weapon_profiles?.length)) throw new Error('No supported weapon profiles found');

  const withCharge = variations.flatMap((unit) => {
    const profiles = unit.weapon_profiles || [];
    if (!profiles.some((profile) => profile.modifiers.some((item) => item.id === 'BONUS_CHARGE'))) return [unit];
    const regular = { ...unit, weapon_profiles: profiles.map((profile) => ({
      ...profile, modifiers: profile.modifiers.filter((item) => item.id !== 'BONUS_CHARGE'),
    })) };
    const charged = { ...unit, name: `${unit.name} (charged)`, weapon_profiles: profiles.map((profile) => {
      if (!profile.modifiers.some((item) => item.id === 'BONUS_CHARGE')) return profile;
      return {
        ...profile, name: `${profile.name} (charged)`, damage: `${profile.damage}+1`,
        modifiers: profile.modifiers.filter((item) => item.id !== 'BONUS_CHARGE').map((item) =>
          item.id === 'MORTAL_WOUNDS'
            ? { ...item, options: { ...item.options, mortalWounds: `${item.options.mortalWounds}+1` } }
            : item),
      };
    }) };
    return [regular, charged];
  });
  return canReinforce ? withCharge.flatMap((unit) => [
    unit,
    {
      ...unit, name: `${unit.name} [R]`, reinforced: true, points: unit.points * 2, models: unit.models * 2,
      weapon_profiles: unit.weapon_profiles?.map((profile) => ({ ...profile, num_models: profile.num_models * 2 })),
    },
  ]) : withCharge;
};

export const parseBattletomeCatalog = (faction: Faction, costsXml: string, libraryXml: string): ICatalogResult => {
  const costsDoc = xmlDocument(costsXml);
  const libraryDoc = xmlDocument(libraryXml);
  const costs = new Map<string, number>();
  const reinforced = new Set<string>();
  Array.from(costsDoc.querySelectorAll('entryLink')).forEach((entry) => {
    const name = entry.getAttribute('name');
    const cost = entry.querySelector('cost')?.getAttribute('value');
    if (!name || cost === null || cost === undefined) return;
    const value = numberValue(cost, `${name} points`);
    costs.set(name, Math.max(costs.get(name) ?? value, value));
    if (named(entry, 'entryLink', 'Reinforced')) reinforced.add(name);
  });
  const warnings: string[] = [];
  const units = Array.from(libraryDoc.querySelectorAll('selectionEntry[type="unit"]'))
    .filter((entry) => !Array.from(entry.querySelectorAll('categoryLink')).some((category) =>
      ['FACTION TERRAIN', 'MANIFESTATION', 'ENDLESS SPELL'].includes(category.getAttribute('name') || ''),
    ))
    .flatMap((entry) => {
      const name = entry.getAttribute('name') || 'Unnamed unit';
      try {
        const points = costs.get(name);
        if (points === undefined) throw new Error('Points not found');
        return readUnit(entry, points, reinforced.has(name));
      } catch (error) {
        warnings.push(`${name}: ${error instanceof Error ? error.message : 'Could not parse unit'}`);
        return [];
      }
    });
  if (!units.length) throw new Error(`No supported units found${warnings.length ? ` (${warnings.length} skipped)` : ''}.`);
  return { battletome: { faction, label: 'Repository', units }, warnings };
};

export const loadBattletomeCatalog = async (
  baseUrl: string,
  faction: Faction,
  signal?: AbortSignal,
): Promise<ICatalogResult> => {
  const base = normalizeRepositoryUrl(baseUrl);
  if (signal?.aborted) throw new Error('Catalogue request cancelled.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 30000);
  const read = async (filename: string): Promise<string> => {
    const response = await fetch(new URL(encodeURIComponent(filename), base).toString(), {
      credentials: 'omit', signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${filename}: HTTP ${response.status}`);
    return response.text();
  };
  try {
    const [costs, library] = await Promise.all([
      read(`${faction}.cat`), read(`${faction} - Library.cat`),
    ]);
    return parseBattletomeCatalog(faction, costs, library);
  } catch (error) {
    if (timedOut) throw new Error('Catalogue request timed out.');
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
};
