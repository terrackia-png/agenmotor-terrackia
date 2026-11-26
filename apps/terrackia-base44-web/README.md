# Terrackia Base44 Web

This package contains the isolated dependency manifest and Vite configuration for the full Base44 frontend. The application source remains in the repository root (`src/`, `index.html`, Tailwind and Base44 config). It is intentionally separate from Agenmotor's root pnpm package and from the local approval console in `apps/terrackia-base44`.

## Correct local development flow

Run from the repository root, not from this package directory:

```powershell
base44 login
base44 link
base44 dev
```

`base44 login` and `base44 link` are one-time machine/clone setup steps. The Base44 CLI starts the local backend and invokes this package through `base44/config.jsonc` on `http://127.0.0.1:5174`. The app must already have been published once in the Base44 dashboard for its hosted app settings to load in local development.

The separate local approval console remains at `http://127.0.0.1:5173` and does not require Base44 login.

## Build

```powershell
npm --prefix apps/terrackia-base44-web install --no-audit --no-fund
npm --prefix apps/terrackia-base44-web run build
```

Stripe dependencies are intentionally absent; the imported UI source has no Stripe imports.
