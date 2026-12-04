import { useStore } from './store';
import { RolloutsSection } from './rollouts/RolloutsSection';
import { TeamPanel } from './inputs/TeamPanel';
import { LicensesPanel } from './inputs/LicensesPanel';
import { EnvPanel } from './inputs/EnvPanel';
import { CopilotPanel } from './inputs/CopilotPanel';
import { CommercePanel } from './inputs/CommercePanel';
import { ItemsPanel } from './inputs/ItemsPanel';
import { ScheduleGrid } from './grid/ScheduleGrid';
import { Dashboard } from './dashboard/Dashboard';
import { ExplainDrawer } from './explain/ExplainDrawer';
import { SettingsPanel } from './settings/SettingsPanel';
import { JsonFileButton } from './JsonFileButton';
import { CollapseAllButton } from './CollapseAllButton';
import { Warnings } from './Warnings';
import { CatalogPinBanner, PriceBanner } from './CatalogBanner';
import {
  ErrorBanner,
  QuarantinedOverridesBanner,
  RejectedEstimateBanner,
} from './RecoveryBanners';
import {
  downloadJson,
  explainError,
  isoDateStamp,
  parseEstimateJson,
} from '../model/persistence';
import { exportXlsx } from '../export/xlsx';

declare const __BUILD_DATE__: string;

export function App() {
  const estimate = useStore((s) => s.estimate);
  const config = useStore((s) => s.config);
  const overrides = useStore((s) => s.overrides);
  const result = useStore((s) => s.result);
  const update = useStore((s) => s.update);
  const reset = useStore((s) => s.reset);

  const fileName = estimate.meta.name.trim() || 'estimate';

  return (
    <>
      <header className="app-header">
        <h1>D365 F&amp;SCM Cost Estimator</h1>
        <input
          className="estimate-name"
          type="text"
          placeholder="Estimate name"
          value={estimate.meta.name}
          onChange={(ev) =>
            update((e) => ({ ...e, meta: { ...e.meta, name: ev.target.value } }))
          }
        />
        <nav>
          <a href="#inputs">Inputs</a>
          <a href="#rollouts">Rollouts</a>
          <a href="#schedule">Environment plan</a>
          <a href="#estimate">Estimate</a>
          <a href="#settings">Settings</a>
        </nav>
        <div className="spacer" />
        <button
          title="Download this estimate as a JSON file — the durable save you can reopen or share"
          onClick={() => downloadJson(`${fileName} ${isoDateStamp()}.estimate.json`, estimate)}
        >
          Save JSON
        </button>
        <JsonFileButton
          label="Open JSON"
          tooltip="Open a previously saved estimate JSON file. It replaces what's on screen, so you are asked to confirm first."
          confirmMessage={
            'Opening a file replaces the values currently in the estimator. ' +
            'They will be lost unless you have saved them with Save JSON.\n\nOpen a file anyway?'
          }
          onText={(text) => update(() => parseEstimateJson(text, overrides))}
          onError={(err) => alert(`Not a valid estimate file:\n${explainError(err)}`)}
        />
        <button
          className="primary"
          title="Download a multi-sheet Excel workbook: Inputs, Schedule, Worksheet, Report, By Environment, Assumptions"
          onClick={() => exportXlsx(estimate, config, result)}
        >
          Export .xlsx
        </button>
        <button
          title="Start a blank estimate with default timeline and settings"
          onClick={() => {
            if (confirm('Start a new estimate? Unsaved changes are kept in this browser only.'))
              reset();
          }}
        >
          New
        </button>
      </header>
      <QuarantinedOverridesBanner />
      <RejectedEstimateBanner />
      <ErrorBanner />
      <PriceBanner />
      <CatalogPinBanner />
      <div className="banner info">
        Have you tried the new Copilot Cowork skill that helps you populate this? It
        interviews you through the discovery questions and produces an estimate JSON you
        open here with <strong>Open JSON</strong>.{' '}
        <a
          href="https://github.com/dodiggitydag/d365-cost-estimator/tree/master/cowork"
          target="_blank"
          rel="noreferrer"
        >
          Get the skill
        </a>
      </div>
      <main className="page">
        <section id="inputs">
          <h2>
            Inputs
            <CollapseAllButton selector="#inputs .panel-col > details.section" />
          </h2>
          <Warnings warnings={result.inputWarnings} title="Check the inputs" />
          <div className="panels-grid">
            <div className="panel-col">
              <TeamPanel />
              <CopilotPanel />
              <ItemsPanel />
            </div>
            <div className="panel-col">
              <LicensesPanel />
              <CommercePanel />
            </div>
            <div className="panel-col">
              <EnvPanel />
            </div>
          </div>
        </section>
        <section id="rollouts">
          <h2>Rollout waves</h2>
          <RolloutsSection />
        </section>
        <section id="schedule">
          <h2>Environment plan</h2>
          <ScheduleGrid />
        </section>
        <section id="estimate">
          <h2>Estimate</h2>
          <Dashboard />
        </section>
        <section id="settings">
          <h2>Settings</h2>
          <SettingsPanel />
        </section>
      </main>
      <footer className="footer">
        Open source (MIT) · built {__BUILD_DATE__} · prices are cited per line — click any
        figure for its explanation · not affiliated with Microsoft · Microsoft licensing
        guidance:{' '}
        <a
          href="https://www.microsoft.com/licensing/guidance/Dynamics-365"
          target="_blank"
          rel="noreferrer"
        >
          Dynamics 365
        </a>
        {' · '}
        <a
          href="https://www.microsoft.com/licensing/guidance/Power-Platform"
          target="_blank"
          rel="noreferrer"
        >
          Power Platform
        </a>
        {' · '}
        <a
          href="https://www.microsoft.com/licensing/guidance/Microsoft-Copilot-Studio"
          target="_blank"
          rel="noreferrer"
        >
          Copilot Studio
        </a>
      </footer>
      <ExplainDrawer />
    </>
  );
}
