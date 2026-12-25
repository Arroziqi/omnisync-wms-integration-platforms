const REPO_URL = 'https://github.com/Arroziqi/omnisync-wms-integration-platforms';

/** Shown on every dashboard page of the static demo build. */
export function DemoBanner() {
  return (
    <div className="demo-banner" role="note">
      <span>
        <strong>Demo.</strong> Sample data running in your browser: no backend, no real stores.
        Reloading resets it.
      </span>
      <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
        View the code on GitHub
      </a>
      <style jsx global>{`
        .demo-shell {
          --demo-banner-height: 44px;
        }
        .demo-banner {
          position: sticky;
          top: 0;
          z-index: 90;
          min-height: var(--demo-banner-height);
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: center;
          gap: 4px 16px;
          padding: 8px 16px;
          background: #f59e0b;
          color: #1c1303;
          font-size: 0.88rem;
          line-height: 1.35;
          text-align: center;
        }
        .demo-banner a {
          color: inherit;
          font-weight: 700;
          text-decoration: underline;
        }
      `}</style>
    </div>
  );
}
