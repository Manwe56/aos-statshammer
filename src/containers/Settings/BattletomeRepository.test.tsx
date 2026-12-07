import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { Provider } from 'react-redux';
import { combineReducers, createStore } from 'redux';
import { battletomesStore, configStore, notificationsStore } from 'store/slices';
import { unit1 } from 'tests/selectors/utils/testUnits';
import { Faction } from 'types/army';
import { loadBattletomeCatalog } from 'utils/battletomeCatalog';

import BattletomeRepository from './BattletomeRepository';

jest.mock('nanoid', () => ({ nanoid: () => 'test-id' }));
jest.mock('utils/battletomeCatalog', () => ({
  ...jest.requireActual('utils/battletomeCatalog'),
  loadBattletomeCatalog: jest.fn(),
}));

it('saves an optional URL and only imports reviewed results after confirmation', async () => {
  const store = createStore(combineReducers({
    battletomes: battletomesStore.reducer,
    config: configStore.reducer,
    notifications: notificationsStore.reducer,
  }));
  store.dispatch(battletomesStore.actions.addBattletome({
    battletome: { faction: Faction.SCE, label: 'Existing', units: [unit1] },
  }));
  const loader = loadBattletomeCatalog as jest.Mock;
  loader.mockImplementation(async (_url: string, faction: Faction) => {
    if (faction !== Faction.SCE) throw new Error('HTTP 404');
    return {
      battletome: { faction, label: 'Repository', units: [unit1] },
      warnings: ['Skipped example'],
    };
  });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<Provider store={store}><BattletomeRepository /></Provider>, container);
  });
  const button = (text: string) => Array.from(container.querySelectorAll('button'))
    .find((element) => element.textContent?.trim() === text)!;
  expect(store.getState().config.btRepositoryUrl).toBe('');
  expect(button('Load battletomes').disabled).toBe(true);
  expect(loader).not.toHaveBeenCalled();

  const input = container.querySelector<HTMLInputElement>('input')!;
  act(() => {
    input.value = 'https://example.test/catalogs';
    Simulate.change(input);
  });
  act(() => { Simulate.click(button('Save URL')); });
  expect(store.getState().config.btRepositoryUrl).toBe('https://example.test/catalogs/');
  expect(loader).not.toHaveBeenCalled();
  await act(async () => { Simulate.click(button('Load battletomes')); });
  expect(loader).toHaveBeenCalledWith('https://example.test/catalogs/', Faction.SCE, expect.any(AbortSignal));
  expect(container.textContent).toContain('Skipped example');
  expect(container.textContent).toContain('HTTP 404');
  expect(store.getState().battletomes.battletomes[0].label).toBe('Existing');

  act(() => { Simulate.click(button('Import loaded battletomes')); });
  expect(store.getState().battletomes.battletomes[0].label).toBe('Existing');
  expect(confirm.mock.calls[0][0]).toContain(Faction.SCE);
  expect(confirm.mock.calls[0][0]).toContain('1 unit(s)');
  expect(confirm.mock.calls[0][0]).toContain('faction(s) could not be loaded');
  act(() => { Simulate.click(button('Import loaded battletomes')); });
  expect(store.getState().battletomes.battletomes[0].label).toBe('Repository');
  expect(container.textContent).toContain('HTTP 404');
  expect(container.textContent).toContain('Skipped example');
  expect(store.getState().notifications[0].variant).toBe('warning');
  act(() => {
    input.value = 'https://user:password@example.test/';
    Simulate.change(input);
  });
  act(() => { Simulate.click(button('Save URL')); });
  expect(container.textContent).toContain('without credentials');
  expect(store.getState().config.btRepositoryUrl).toBe('https://example.test/catalogs/');
  act(() => {
    input.value = '';
    Simulate.change(input);
  });
  act(() => { Simulate.click(button('Save URL')); });
  expect(store.getState().config.btRepositoryUrl).toBe('');
  expect(button('Load battletomes').disabled).toBe(true);
  act(() => { ReactDOM.unmountComponentAtNode(container); });
  container.remove();
  confirm.mockRestore();
  loader.mockReset();
});

it('converts a GitHub repository URL when saving it', () => {
  const store = createStore(combineReducers({
    battletomes: battletomesStore.reducer,
    config: configStore.reducer,
    notifications: notificationsStore.reducer,
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<Provider store={store}><BattletomeRepository /></Provider>, container);
  });
  const input = container.querySelector<HTMLInputElement>('input')!;
  act(() => {
    input.value = 'https://github.com/example-owner/example-repo';
    Simulate.change(input);
  });
  const save = Array.from(container.querySelectorAll('button'))
    .find((button) => button.textContent?.trim() === 'Save URL')!;
  act(() => { Simulate.click(save); });
  expect(store.getState().config.btRepositoryUrl)
    .toBe('https://raw.githubusercontent.com/example-owner/example-repo/main/');
  expect(input.value).toBe('https://raw.githubusercontent.com/example-owner/example-repo/main/');
  expect(loadBattletomeCatalog).not.toHaveBeenCalled();
  act(() => { ReactDOM.unmountComponentAtNode(container); });
  container.remove();
});

it('cancels pending loads without importing or requesting more factions', async () => {
  const store = createStore(combineReducers({
    battletomes: battletomesStore.reducer,
    config: configStore.reducer,
    notifications: notificationsStore.reducer,
  }));
  store.dispatch(configStore.actions.updateBtRepositoryUrl({ url: 'https://example.test/catalogs/' }));
  const loader = loadBattletomeCatalog as jest.Mock;
  loader.mockImplementation((_url: string, _faction: Faction, signal: AbortSignal) =>
    new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<Provider store={store}><BattletomeRepository /></Provider>, container);
  });
  const button = (text: string) => Array.from(container.querySelectorAll('button'))
    .find((element) => element.textContent?.trim() === text)!;
  act(() => { Simulate.click(button('Load battletomes')); });
  expect(loader).toHaveBeenCalledTimes(4);
  await act(async () => { Simulate.click(button('Cancel loading')); });
  expect(loader).toHaveBeenCalledTimes(4);
  expect(store.getState().battletomes.battletomes).toEqual([]);
  expect(button('Load battletomes').disabled).toBe(false);
  expect(container.textContent).not.toContain('Import loaded battletomes');
  act(() => { ReactDOM.unmountComponentAtNode(container); });
  container.remove();
  loader.mockReset();
});

it('loads, parses and imports a raw catalogue through Settings', async () => {
  const store = createStore(combineReducers({
    battletomes: battletomesStore.reducer,
    config: configStore.reducer,
    notifications: notificationsStore.reducer,
  }));
  store.dispatch(configStore.actions.updateBtRepositoryUrl({ url: 'https://example.test/catalogs/' }));
  const loader = loadBattletomeCatalog as jest.Mock;
  loader.mockImplementation(jest.requireActual('utils/battletomeCatalog').loadBattletomeCatalog);
  const originalFetch = window.fetch;
  window.fetch = jest.fn((url: string) => {
    if (!url.includes('Stormcast%20Eternals')) return Promise.resolve({ ok: false, status: 404 });
    const text = url.includes('Library.cat')
      ? `<catalogue><selectionEntry name="Example" type="unit">
        <characteristic name="Health">2</characteristic><characteristic name="Save">4+</characteristic>
        <selectionEntry type="model" defaultAmount="2"><selectionEntries><selectionEntry type="upgrade">
          <profile name="Blade" typeName="Melee Weapon">
            <characteristic name="Atk">2</characteristic><characteristic name="Hit">3+</characteristic>
            <characteristic name="Wnd">4+</characteristic><characteristic name="Rnd">1</characteristic>
            <characteristic name="Dmg">1</characteristic>
          </profile>
        </selectionEntry></selectionEntries></selectionEntry>
      </selectionEntry></catalogue>`
      : '<catalogue><entryLink name="Example"><cost value="100" /></entryLink></catalogue>';
    return Promise.resolve({ ok: true, text: async () => text });
  }) as typeof fetch;
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { ReactDOM.render(<Provider store={store}><BattletomeRepository /></Provider>, container); });
  const button = (text: string) => Array.from(container.querySelectorAll('button'))
    .find((element) => element.textContent?.trim() === text)!;
  await act(async () => { Simulate.click(button('Load battletomes')); });
  expect(store.getState().battletomes.battletomes).toEqual([]);
  act(() => { Simulate.click(button('Import loaded battletomes')); });
  expect(store.getState().battletomes.battletomes).toMatchObject([{
    faction: Faction.SCE,
    units: [{ name: 'Example', points: 100, models: 2, weapon_profiles: [{ name: 'Blade' }] }],
  }]);
  act(() => { ReactDOM.unmountComponentAtNode(container); });
  container.remove();
  confirm.mockRestore();
  window.fetch = originalFetch;
  loader.mockReset();
});
