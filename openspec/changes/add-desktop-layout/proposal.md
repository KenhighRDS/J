## Why

On a computer J looked like the phone app: one narrow column in the middle of the screen and a tab bar along the
bottom. The owner asked for a real desktop interface.

## What Changes

- From 1024 px wide, the bottom tab bar becomes a menu down the left side (logo and name at the top, the signal pages,
  then Settings and Admin at the bottom). Phones and tablets keep the bottom bar.
- Pages get more room on a computer: lists and settings up to 768 px, detail pages 672 px, Admin 896 px (TJR 1024 px,
  Clips 1152 px). Live signals and open stock picks show two to a row.
- Sheets (amount, questions, updates) open as a centred dialog on a computer instead of sliding up from the bottom.
- Page titles get more space above them on a computer.

## Capabilities

### New Capabilities
- `app-layout`: how the member app's frame and menu adapt from phone to computer.

### Modified Capabilities

## Impact

- `src/components/Shell.tsx`, `src/components/ui.tsx` (PageTitle, Sheet), page containers in `src/routes/*.tsx`,
  `src/routes/admin/AdminLayout.tsx`. No data or server changes. The guest app and the Android app are unchanged.
