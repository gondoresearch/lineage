<script lang="ts">
  import { onMount } from 'svelte';
  import Filters from './components/Filters.svelte';
  import ChooseNewPassword from './components/ChooseNewPassword.svelte';
  import Login from './components/Login.svelte';
  import SidePanel from './components/SidePanel.svelte';
  import Toast from './components/Toast.svelte';
  import { fetchVersion } from './api/client';
  import { app, applyTheme, checkSession, logOut, openForm, routeFromHash, saveView, savedTheme, startPolling, undoLast, type Theme } from './state.svelte';
  import Settings from './views/Settings.svelte';
  import StatusBoard from './views/StatusBoard.svelte';
  import Timeline from './views/Timeline.svelte';

  // The dependencies view (and dagre, its layout library) is loaded when first opened.
  let dependencies: Promise<typeof import('./views/Dependencies.svelte')> | null = null;
  const loadDependencies = () => (dependencies ??= import('./views/Dependencies.svelte'));

  const LABELS = { timeline: 'Timeline', status: 'Status', deps: 'Dependencies', settings: 'Settings' } as const;
  const THEMES: Theme[] = ['auto', 'light', 'dark'];
  const THEME_LABEL = { auto: 'Theme: auto', light: 'Theme: light', dark: 'Theme: dark' } as const;
  const initialTheme = savedTheme();
  let theme = $state<Theme>(initialTheme);
  applyTheme(initialTheme);
  function cycleTheme() {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    applyTheme(theme);
  }

  onMount(() => {
    routeFromHash();
    window.addEventListener('hashchange', routeFromHash);
    checkSession();
    fetchVersion().then(
      (v) => {
        app.version = v;
      },
      () => {},
    );
    const stop = startPolling();
    return () => {
      stop();
      window.removeEventListener('hashchange', routeFromHash);
    };
  });

  // Remember the timeline toolbar choices per user, whenever they change.
  $effect(() => saveView());
</script>

{#if app.user === undefined}
  <p class="muted checking">Loading…</p>
{:else if app.user === null}
  <Login />
{:else if app.mustChange}
  <ChooseNewPassword />
{:else}
<div class="shell">
  <header class="toolbar">
    <span class="brand"><img src="/logo.svg" alt="" width="22" height="22" />lineage
      {#if app.version}<span class="version" title="lineage version">v{app.version}</span>{/if}
    </span>
    <nav>
      {#each Object.entries(LABELS) as [id, label]}
        <a href="#/{id}" class:active={app.view === id}>{label}</a>
      {/each}
    </nav>
    <div class="tools">
      <button onclick={() => openForm('projects')} disabled={!app.ws}>Add project</button>
      <button onclick={() => openForm('groups')} disabled={!app.ws}>Add group</button>
      <button onclick={undoLast} title="Undo the last change">Undo</button>
      <button onclick={cycleTheme} title="Switch between following the system, light and dark">{THEME_LABEL[theme]}</button>
      <span class="user" title="Logged in as {app.user}">{app.user}</span>
      <button onclick={logOut}>Log out</button>
    </div>
  </header>

  {#if app.error}
    <div class="banner" role="alert">
      {#each app.error.split('\n') as line}<div>{line}</div>{/each}
    </div>
  {/if}

  {#if app.ws && app.view !== 'settings'}
    <Filters />
  {/if}

  <div class="body">
    <main>
      {#if !app.ws}
        {#if !app.error}<p class="muted">Loading…</p>{/if}
      {:else if app.view === 'timeline'}
        <Timeline ws={app.ws} />
      {:else if app.view === 'status'}
        <StatusBoard ws={app.ws} />
      {:else if app.view === 'deps'}
        {#await loadDependencies()}
          <p class="muted">Loading…</p>
        {:then { default: Dependencies }}
          <Dependencies ws={app.ws} />
        {:catch e}
          <p class="muted">Could not load the dependencies view ({e}).</p>
        {/await}
      {:else}
        <Settings ws={app.ws} />
      {/if}
    </main>
    <SidePanel />
  </div>
</div>

<Toast />
{/if}
