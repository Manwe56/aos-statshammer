import { Faction } from 'types/army';

import { loadBattletomeCatalog, normalizeRepositoryUrl, parseBattletomeCatalog } from './battletomeCatalog';

jest.mock('nanoid', () => ({ nanoid: () => 'test-id' }));

const costs = `<catalogue><entryLinks>
  <entryLink name="Example unit"><cost value="100" /><entryLinks><entryLink name="Reinforced" /></entryLinks></entryLink>
</entryLinks></catalogue>`;

const library = `<catalogue><selectionEntries><selectionEntry name="Example unit" type="unit">
  <profiles><profile><characteristics>
    <characteristic name="Health">2</characteristic><characteristic name="Save">4+</characteristic>
  </characteristics></profile></profiles>
  <categoryLinks><categoryLink name="CHAMPION" /><categoryLink name="WARD (5+)" /></categoryLinks>
  <selectionEntries><selectionEntry name="Model" type="model" defaultAmount="2">
    <selectionEntries><selectionEntry name="Weapon" type="upgrade"><profiles>
      <profile name="Blade" typeName="Melee Weapon"><characteristics>
        <characteristic name="Atk">3</characteristic><characteristic name="Hit">3+</characteristic>
        <characteristic name="Wnd">4+</characteristic><characteristic name="Rnd">1</characteristic>
        <characteristic name="Dmg">D3</characteristic>
        <characteristic name="Ability">Crit (Mortal), Charge (+1 Damage)</characteristic>
      </characteristics></profile>
    </profiles></selectionEntry></selectionEntries>
  </selectionEntry></selectionEntries>
</selectionEntry></selectionEntries></catalogue>`;

describe('battletome catalogues', () => {
  it('parses profiles, modifiers, charge and reinforced variants', () => {
    const result = parseBattletomeCatalog(Faction.SCE, costs, library);
    expect(result.warnings).toEqual([]);
    expect(result.battletome.units.map((unit) => unit.name)).toEqual([
      'Example unit', 'Example unit [R]', 'Example unit (charged)', 'Example unit (charged) [R]',
    ]);
    const [regular, reinforced, charged] = result.battletome.units;
    expect(regular).toMatchObject({
      points: 100, models: 2, health: 2, save: 4, reinforced: false,
      modifiers: [{ id: 'TARGET_FNP', options: { on: 5 } }],
      weapon_profiles: [{ attacks: '3', damage: 'D3', num_models: 2, rend: 1 }],
    });
    expect(regular.weapon_profiles![0].modifiers.map((item) => item.id)).toEqual(['LEADER_BONUS', 'MORTAL_WOUNDS']);
    expect(reinforced).toMatchObject({ points: 200, models: 4, reinforced: true, weapon_profiles: [{ num_models: 4 }] });
    expect(charged.weapon_profiles![0]).toMatchObject({
      damage: 'D3+1', modifiers: [{ id: 'LEADER_BONUS' }, { id: 'MORTAL_WOUNDS', options: { mortalWounds: 'D3+1' } }],
    });
  });

  it('reports skipped units and rejects malformed or empty catalogues', () => {
    const partialLibrary = library.replace('</selectionEntries></catalogue>',
      '<selectionEntry name="Missing points" type="unit" /></selectionEntries></catalogue>');
    expect(parseBattletomeCatalog(Faction.SCE, costs, partialLibrary).warnings)
      .toEqual(['Missing points: Points not found']);
    expect(() => parseBattletomeCatalog(Faction.SCE, costs, '<html />')).toThrow('valid XML catalogue');
    expect(() => parseBattletomeCatalog(Faction.SCE, costs, '<catalogue />')).toThrow('No supported units');
  });

  it('handles namespaced catalogues and a dash for zero rend', () => {
    const namespacedCosts = costs.replace('<catalogue>', '<catalogue xmlns="urn:catalogue">');
    const namespacedLibrary = library.replace('<catalogue>', '<catalogue xmlns="urn:catalogue">')
      .replace('<characteristic name="Rnd">1</characteristic>', '<characteristic name="Rnd">–</characteristic>');
    const result = parseBattletomeCatalog(Faction.SCE, namespacedCosts, namespacedLibrary);
    expect(result.battletome.units[0].weapon_profiles![0].rend).toBe(0);
  });

  it('validates raw directory URLs and fetches encoded catalogue filenames without credentials', async () => {
    expect(normalizeRepositoryUrl(' https://example.test/catalogs ')).toBe('https://example.test/catalogs/');
    expect(() => normalizeRepositoryUrl('https://user:password@example.test/')).toThrow();
    expect(() => normalizeRepositoryUrl('https://example.test/?token=secret')).toThrow();
    expect(() => normalizeRepositoryUrl('javascript:alert(1)')).toThrow();
    const originalFetch = window.fetch;
    const fetchMock = jest.fn((url: string) => Promise.resolve({
      ok: true, text: () => Promise.resolve(url.includes('Library.cat') ? library : costs),
    }));
    window.fetch = fetchMock as typeof fetch;
    try {
      const result = await loadBattletomeCatalog('https://example.test/catalogs', Faction.SCE);
      expect(result.battletome.units).toHaveLength(4);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://example.test/catalogs/Stormcast%20Eternals.cat',
        expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        'https://example.test/catalogs/Stormcast%20Eternals%20-%20Library.cat',
        expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) }),
      );
    } finally {
      window.fetch = originalFetch;
    }
  });

  it('converts GitHub repository links to raw main-branch directories without changing raw URLs', async () => {
    expect(normalizeRepositoryUrl('https://github.com/example-owner/example-repo'))
      .toBe('https://raw.githubusercontent.com/example-owner/example-repo/main/');
    expect(normalizeRepositoryUrl('https://github.com/example-owner/example-repo/'))
      .toBe('https://raw.githubusercontent.com/example-owner/example-repo/main/');
    expect(normalizeRepositoryUrl('https://github.com/example-owner/example-repo.git/'))
      .toBe('https://raw.githubusercontent.com/example-owner/example-repo/main/');
    expect(normalizeRepositoryUrl('https://raw.githubusercontent.com/example-owner/example-repo/custom/'))
      .toBe('https://raw.githubusercontent.com/example-owner/example-repo/custom/');
    expect(() => normalizeRepositoryUrl('https://github.com/example-owner/example-repo/tree/other')).toThrow();
    expect(() => normalizeRepositoryUrl('https://github.com/example-owner')).toThrow();
    expect(() => normalizeRepositoryUrl('https://github.com/example-owner/.git')).toThrow();
    expect(() => normalizeRepositoryUrl('https://github.com:8080/example-owner/example-repo')).toThrow();
    expect(() => normalizeRepositoryUrl('https://user:password@github.com/example-owner/example-repo')).toThrow();
    expect(() => normalizeRepositoryUrl('https://github.com/example-owner/example-repo?token=secret')).toThrow();
    expect(() => normalizeRepositoryUrl('https://github.com/example-owner/example-repo#fragment')).toThrow();

    const originalFetch = window.fetch;
    const fetchMock = jest.fn((url: string) => Promise.resolve({
      ok: true, text: () => Promise.resolve(url.includes('Library.cat') ? library : costs),
    }));
    window.fetch = fetchMock as typeof fetch;
    try {
      const result = await loadBattletomeCatalog('https://github.com/example-owner/example-repo', Faction.SCE);
      expect(result.battletome.units).toHaveLength(4);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/example-owner/example-repo/main/Stormcast%20Eternals.cat',
        expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/example-owner/example-repo/main/Stormcast%20Eternals%20-%20Library.cat',
        expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) }),
      );
    } finally {
      window.fetch = originalFetch;
    }
  });

  it('reports HTTP failures instead of importing an empty battletome', async () => {
    const originalFetch = window.fetch;
    window.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 404 })) as typeof fetch;
    try {
      await expect(loadBattletomeCatalog('https://example.test/', Faction.SCE)).rejects.toThrow('HTTP 404');
    } finally {
      window.fetch = originalFetch;
    }
  });

  it('times out stalled catalogue requests', async () => {
    const originalFetch = window.fetch;
    jest.useFakeTimers();
    window.fetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as typeof fetch;
    try {
      const request = loadBattletomeCatalog('https://example.test/', Faction.SCE);
      jest.advanceTimersByTime(30000);
      await expect(request).rejects.toThrow('timed out');
    } finally {
      window.fetch = originalFetch;
      jest.useRealTimers();
    }
  });

  it('aborts in-flight catalogue requests when cancelled', async () => {
    const originalFetch = window.fetch;
    window.fetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as typeof fetch;
    try {
      const controller = new AbortController();
      const request = loadBattletomeCatalog('https://example.test/', Faction.SCE, controller.signal);
      controller.abort();
      await expect(request).rejects.toThrow('aborted');
    } finally {
      window.fetch = originalFetch;
    }
  });
});
