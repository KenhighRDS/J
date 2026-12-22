## ADDED Requirements

### Requirement: Desktop menu
On screens 1024 px wide or more the app SHALL show its main menu as a column down the left side, with the same
entries as the phone's bottom bar, and SHALL not show the bottom bar. Narrower screens SHALL keep the bottom bar.

#### Scenario: Computer
- **WHEN** a member opens J in a browser window 1440 px wide
- **THEN** the menu sits on the left with Settings and Admin at its foot, the page fills the rest, and there is no
  bottom bar

#### Scenario: Phone
- **WHEN** the same member opens J on a 360 px phone
- **THEN** the bottom bar shows as before and there is no side menu

### Requirement: Collapsible desktop menu
The desktop side menu SHALL fold down to its icons and open again from a button at its foot, and the browser SHALL
remember the choice. Folded, each entry SHALL keep its name as its accessible name and tooltip.

#### Scenario: Fold the menu
- **WHEN** a member presses "Collapse" at the foot of the side menu and reloads the page
- **THEN** the menu shows only icons, about 72 px wide, the page takes the room, and "Expand the menu" opens it again

### Requirement: Pages use a computer's width
On screens 1024 px wide or more, list and settings pages SHALL be up to 768 px wide, detail pages up to 672 px, and
the Admin area up to 896 px (wider for TJR and Clips), and sheets SHALL open as a centred dialog.

#### Scenario: Settings on a computer
- **WHEN** a member opens Settings at 1440 px
- **THEN** the settings list is 768 px wide beside the menu, not a 448 px phone column
