# AutoKey Express Job Manager

A mobile-first, offline-capable booking and customer manager. Customer and booking records are stored in this browser's IndexedDB; there is no account, backend, or external data service.

## Run locally

1. Install Node.js 20 or newer.
2. From this folder, run `npm install`.
3. Run `npm run dev` and open the local URL printed by Vite.
4. Run `npm run build` to type-check and create the production app in `dist`.
5. To preview that build, run `npm run preview`.

The development server is for local testing. To install on an iPhone, deploy the production build to a site served over HTTPS (or use localhost during development on a device with a suitable local setup).

## Publish on GitHub Pages

The included GitHub Actions workflow builds and publishes the app to `https://<github-username>.github.io/autokeyexpressbooking/` whenever code is pushed to the `main` branch.

1. Make the `autokeyexpressbooking` repository **public** and push this project to its `main` branch.
2. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
3. Open the **Actions** tab and wait for **Deploy to GitHub Pages** to finish. GitHub will show the live URL in the workflow deployment.
4. Open that HTTPS URL in iPhone Safari while online, import your JSON backup, and add the app to the Home Screen.

Only the app files are published. Customer and booking data remain in the browser's local IndexedDB and are not uploaded to GitHub Pages. When moving from another URL, export a backup first: browser data is isolated by site address.

## Install on iPhone

The first visit must happen while the iPhone is connected to the internet so Safari can download the application and its offline cache. Open the HTTPS app URL in Safari, tap **Share → Add to Home Screen**, then launch it from the new Home Screen icon. The installed app opens in standalone mode and its booking features work offline.

Offline caching takes effect after the first successful load. If the site is updated, open it online once to receive the new version. Back up your records regularly: app data is local to the browser on that device and clearing Safari website data can erase it.

## Data and backups

- IndexedDB database: `autokey-express` (schema version 3), with customer, booking, tool-pickup, and settings stores.
- Rescheduled bookings retain the previous appointment date and time in their history.
- Active bookings marked as needing a tool create a separate, color-highlighted pickup record. Pickup records are rebuilt from booking data when restoring a backup.
- **Settings → Export JSON backup** saves customers and bookings in a restorable backup.
- **Settings → Restore from backup** replaces current customer and booking data after confirmation.
- **Settings → Export bookings to CSV** downloads a spreadsheet-compatible booking list.

## Implemented

Dashboard and revenue summaries; booking create/edit/status/delete with optional customer names and phone numbers; swipe-revealed booking status actions; customer profiles and vehicle history; optional vehicle year (2000 onward), make-dependent model dropdowns, and custom entries; four price-range shortcuts that fill the lower bound, a single-price dropdown, and an optional editable custom agreed price; optional service addresses with shortcuts for Dukkan (1270 Finch Ave W. Unit 5), Ev (28 Eugenia Court), and Eski Dukkan (12 Milford Ave); half-hour appointment time selections from 9:00 AM through 10:00 PM with an optional before/after preference; month/week/day calendar; searchable and filterable bookings; reports by status, source, and service; JSON backup/restore; CSV export; PWA manifest, icons, and service-worker caching.

## Current limitations

- Data is not synchronized between browsers or devices. Export and move backups manually.
- There is no authentication or encryption layer; protect access to the iPhone itself.
- Reports group completed revenue using the booking's appointment date.
