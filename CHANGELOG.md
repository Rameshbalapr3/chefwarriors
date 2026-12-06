# Version history

## 1.5.0 — 6 December 2026

- Added `Online App` payment method across Billing, Orders filter, Bill Edit, and Sales Reports.
- Added Cash Received & Change calculator inside Billing adjustments, GSTIN on bills, and optional KOT auto-printing.
- Added Staff & Access directory (list, enable/disable, password reset, admin/cashier creation, self password change) and Admin Audit Trail viewer.
- Improved TVS RP 3230 3-inch (`80 mm`) thermal receipt width (`70mm` safe print area) and faster print dispatch + `2s` remote print queue polling.
- Improved laptop (`1280×720` / `1366×768`) window sizing and responsive layouts across Billing, Menu, Orders, Sales Reports, Expenses, and Settings.
- Improved Cloud POS concurrency (optimistic revision locking, paginated order history, cloud audit logging, and Web retry re-queueing for failed print jobs).

## 1.4.0 — 28 November 2026

- Faster Save & Print: cart clears immediately; print preview is optional via View / retry.
- Thermal receipt fit for 58mm and 80mm (TOTAL column no longer clips; tighter 58mm columns).
- Daily bill numbers reset like tokens and display as CW-0001 (stored uniquely per day for cloud sync).
- Sales shows day-wise bill number ranges (CW-0001–CW-0015) plus CSV export.
- Expenses: edit existing rows, Yesterday shortcut, faster web↔desktop sync.
- Web/phone Save & Print keeps working when desktop sync is dirty; print queue polls every ~5s and stamps the shop bill printer.
- Cloud sync heals duplicate legacy invoice references (409) so remote print is not blocked.

## 1.2.0 — 11 October 2026

- Added authenticated same-machine browser access at http://127.0.0.1:17373, sharing desktop SQLite data and real printer jobs.
- Removed the browser demo fallback and scheduled cleanup of retired demo storage.
- Updated touch layouts, menu management, order history, sales reports, settings and bill/KOT previews.
- Added date/status filters, reporting exports, availability controls, product choices and receipt-preview zoom.
- Browser and desktop sessions are separate; backup and restore remain desktop-only.
- Existing shop data, staff accounts and order history are retained.

## 1.1.1 — 11 October 2026

- Simplified the billing screen to focus on adding items, adjusting quantity, choosing payment and saving/printing the bill.
- Moved sales summaries out of the cashier billing screen and collapsed optional discounts, tax details, cash tender and kitchen notes until requested.
- Kept the current Chef Warriors logo, dark interface and yellow accents.

## 1.1.0 — 11 October 2026

- Replaced the sample menu with 76 entries in 17 categories from the client's four menu cards.
- Added portions, bucket contents, combo contents and required choices; separate configurations can coexist in one cart.
- Added The Chef Warriors logo, yellow/red/black styling, tagline, address and phone number.
- Included selected combo details in customer bills and price-free KOTs.
- Added one-time desktop catalogue migration with a consistent safety backup; retained accounts, historical sales, invoice numbering and configured printers/tax.
- Cleared old browser demonstration records once while retaining a localStorage copy.
- Included the checkout visibility fix for short desktop windows.

Install this update over the existing app using the same Windows account. Close the running app first. No uninstall or new admin account is required. The installer remains unsigned; physical printer acceptance is still required.

## 1.0.0

Initial browser demonstration and offline desktop POS, with sample menu data.
