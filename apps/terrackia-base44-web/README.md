# Terrackia Base44 Web

This isolated package builds the full Base44 UI whose source remains in the repository root (`src/`, `index.html`, Tailwind and Base44 config). It does not replace the separate local approval bridge in `apps/terrackia-base44`.

## Run

```powershell
npm install
npm run dev
```

## Production build

```powershell
npm run build
```

The package keeps the Agenmotor root package and pnpm lockfile independent. Stripe dependencies were intentionally removed; the current UI source has no Stripe imports.
