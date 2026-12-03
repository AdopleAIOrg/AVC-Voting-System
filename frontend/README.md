# AVC Election frontend

JavaScript React frontend for the AVC election staff panels and voting terminal.

## Run locally

1. Install Node.js 22.12 or newer.
2. From this directory, install the locked dependencies:

   ```powershell
   npm.cmd ci
   ```

3. Copy `.env.example` to `.env.local` if you need to override the API URL.
   By default, Vite proxies `/api` to `http://127.0.0.1:8765`.
4. Start the Vite development server:

   ```powershell
   npm.cmd run dev
   ```

The dev server binds to `127.0.0.1:5172`.

## Structure

- `src/app/` holds routing, role guards, and app setup.
- `src/features/` holds the screens and styles for each workflow. Admin,
  auth, booth, entry, monitor, and auditor are separate features.
- `src/api/` holds the shared HTTP client and all server endpoint modules.
  Screen components use these modules; most cached server data uses React Query.
- `src/assets/images/` and `src/assets/audio/` hold static media.
- `src/components/ui/` and `src/layouts/` hold UI shared across workflows.
- `src/styles/` holds the CSS entry point, design tokens, and shared styles.
  Feature CSS is imported from here in a deliberate order.
- `src/i18n/`, `src/stores/`, and `src/utils/` hold translations, client state,
  and shared helpers. Access tokens stay in memory; server data uses React Query.

The project uses JavaScript by project choice. The shared component and API
boundaries follow the React SOP without changing the language.

## Checks

```powershell
npm.cmd run lint
npm.cmd run test
npm.cmd run lint:css
npm.cmd run build
```
