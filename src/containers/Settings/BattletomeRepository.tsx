import { Button, TextField, Typography } from '@material-ui/core';
import { makeStyles } from '@material-ui/core/styles';
import React, { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { battletomesStore, configStore, notificationsStore } from 'store/slices';
import { Faction } from 'types/army';
import type { IStore } from 'types/store';
import { ICatalogResult, loadBattletomeCatalog, normalizeRepositoryUrl } from 'utils/battletomeCatalog';

type TLoadResult = { faction: Faction; result?: ICatalogResult; error?: string };

const useStyles = makeStyles((theme) => ({
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(2),
    marginTop: theme.spacing(2),
  },
  details: {
    marginTop: theme.spacing(2),
  },
}));

const BattletomeRepository = () => {
  const classes = useStyles();
  const dispatch = useDispatch();
  const savedUrl = useSelector((state: IStore) => state.config.btRepositoryUrl || '');
  const existing = useSelector((state: IStore) => state.battletomes.battletomes);
  const [url, setUrl] = useState(savedUrl);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<TLoadResult[]>([]);
  const [imported, setImported] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => () => { activeRequest.current?.abort(); }, []);

  const save = () => {
    try {
      const normalized = url.trim() ? normalizeRepositoryUrl(url) : '';
      dispatch(configStore.actions.updateBtRepositoryUrl({ url: normalized }));
      setUrl(normalized);
      setError('');
      setResults([]);
      setImported(false);
      dispatch(notificationsStore.actions.addNotification({ message: 'BT repository URL saved', variant: 'success' }));
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Invalid repository URL');
    }
  };

  const load = async () => {
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setResults([]);
    setImported(false);
    const factions = Object.values(Faction).filter((faction) => faction !== Faction.List && faction !== Faction.All);
    const loaded: TLoadResult[] = new Array(factions.length);
    let next = 0;
    const worker = async () => {
      while (!controller.signal.aborted && next < factions.length) {
        const index = next++;
        const faction = factions[index];
        try {
          loaded[index] = { faction, result: await loadBattletomeCatalog(savedUrl, faction, controller.signal) };
        } catch (exception) {
          if (controller.signal.aborted) return;
          loaded[index] = {
            faction,
            error: exception instanceof Error ? exception.message : 'Could not load catalogue',
          };
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(4, factions.length) }, worker));
      if (controller.signal.aborted) return;
      setResults(loaded);
      const battletomes = loaded.flatMap((item) => item.result ? [item.result.battletome] : []);
      if (!battletomes.length) {
        dispatch(notificationsStore.actions.addNotification({
          message: 'No battletomes were loaded. Check the repository URL and the details below.',
          variant: 'error',
        }));
        return;
      }
      const warnings = loaded.reduce((count, item) => count + (item.result?.warnings.length || 0), 0);
      dispatch(notificationsStore.actions.addNotification({
        message: `Loaded ${battletomes.length} battletome(s). Review the details before importing.`,
        variant: warnings || loaded.some((item) => item.error) ? 'warning' : 'success',
      }));
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  };

  const cancel = () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setLoading(false);
    dispatch(notificationsStore.actions.addNotification({ message: 'Repository loading cancelled', variant: 'info' }));
  };

  const importLoaded = () => {
    const battletomes = results.flatMap((item) => item.result ? [item.result.battletome] : []);
    const warnings = results.reduce((count, item) => count + (item.result?.warnings.length || 0), 0);
    const failures = results.filter((item) => item.error).length;
    const overwritten = battletomes.filter((army) => existing.some((item) => item.faction === army.faction));
    const message = [
      `Import ${battletomes.length} battletome(s)?`,
      overwritten.length ? `Existing battletomes will be replaced: ${overwritten.map((army) => army.faction).join(', ')}.` : '',
      warnings ? `${warnings} unit(s) could not be parsed and will be omitted.` : '',
      failures ? `${failures} faction(s) could not be loaded and will remain unchanged.` : '',
    ].filter(Boolean).join('\n\n');
    if (!window.confirm(message)) return;
    dispatch(battletomesStore.actions.importBattletomes({ battletomes }));
    setImported(true);
    dispatch(notificationsStore.actions.addNotification({
      message: `Imported ${battletomes.length} battletome(s)`,
      variant: warnings || failures ? 'warning' : 'success',
    }));
  };

  return (
    <>
      <Typography variant="h6" gutterBottom>BT repository</Typography>
      <Typography variant="body2" color="textSecondary" paragraph>
        Optionally provide a GitHub repository URL or a raw directory containing faction catalogue files.
        GitHub repository URLs use the main branch. The browser must be able to access the files without
        credentials and the server must allow cross-origin requests. No data is loaded until you choose
        Load battletomes.
      </Typography>
      <TextField
        fullWidth
        label="BT repository URL"
        value={url}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => { setUrl(event.target.value); setError(''); }}
        error={Boolean(error)}
        helperText={error || 'For another branch or a subdirectory, use its raw directory URL.'}
        disabled={loading}
      />
      <div className={classes.actions}>
        <Button variant="outlined" onClick={save} disabled={loading || url === savedUrl}>Save URL</Button>
        <Button variant="contained" color="primary" onClick={load} disabled={loading || !savedUrl || url !== savedUrl}>
          {loading ? 'Loading battletomes...' : 'Load battletomes'}
        </Button>
        {loading && <Button variant="outlined" onClick={cancel}>Cancel loading</Button>}
        {!imported && results.some((item) => item.result) && (
          <Button variant="contained" color="secondary" onClick={importLoaded} disabled={loading || url !== savedUrl}>
            Import loaded battletomes
          </Button>
        )}
      </div>
      {results.length > 0 && (
        <details className={classes.details}>
          <summary>Repository load details</summary>
          <ul>
            {results.map((item) => (
              <li key={item.faction}>
                {item.faction}: {item.error || `${item.result?.battletome.units.length} unit profile(s)`}
                {Boolean(item.result?.warnings.length) && (
                  <ul>{item.result?.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
};

export default BattletomeRepository;
