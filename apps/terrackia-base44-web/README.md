# Terrackia Base44 Web

This isolated package builds the full Base44 UI whose source remains in the repository root (`src/`, `index.html`, Tailwind and Base44 config). It does not replace the separate local approval bridge in `apps/terrackia-base44`.

## Run

```powershell
npm install
npm run dev
```

La interfaz web Base44 queda disponible en `http://127.0.0.1:5174`. La consola local de aprobaciones permanece en `http://127.0.0.1:5173`.

## Production build

```powershell
npm run build
```

The package keeps the Agenmotor root package and pnpm lockfile independent. Stripe dependencies were intentionally removed; the current UI source has no Stripe imports.
