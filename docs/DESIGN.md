# MedSathi design system
Look: a paper prescription card — calm, utility first. Reference screen: Today (`Main.dc.html`).
Tokens: `web/src/styles/tokens.css` and `mobile/src/theme.ts` (keep identical; use tokens, never raw colours).
Mockups (private canvas): https://claude.ai/artifact/RMMtXewFJz7zpHHohwsemr
Only Today is on this design so far; Medicines, Assistant and Dashboard mockups are out of date — do not copy them.

## Colour, type, themes
- `bg` canvas; `surface` (white) only for primary interactive surfaces and inputs; `tint` for grouping and emphasis.
- One accent (teal): main actions and current location. `taken`/`due`/`missed`: dose status only. Refills and warnings use ink.
- Light, dark, high contrast. Web: `data-theme`, `data-contrast="high"` on `<html>`.
- Contrast: text ≥ 4.5:1 (≥ 7:1 high contrast); borders and focus ≥ 3:1.
- Atkinson Hyperlegible 400/700 only. Sizes 18 (minimum) / 22 / 28 / 40 / 56. Times and doses: tabular numbers.
- Text scale 1–2: layouts must wrap and scroll; no fixed-height text containers.
- Spacing 4 8 12 16 24 32 48. Radius 8. No shadows. Touch ≥ 48; primary ≥ 52; main action 60.

## Components
- Primary button: accent fill; one per screen. Secondary: transparent, 1px `border`.
- Next-dose slip: the one white panel on Today; time (56), then medicine and dose, then actions; 1px rule between.
- Lists: full-width rows split by 1px `line`, time in a fixed left column. No boxes inside panels.
- Dose status = words + colour, with a plain inline icon for taken, missed and due. Missed row also gets `tint`.
- Notices (refill, medical warning): bold ink heading on canvas or `tint`. Warnings add "Ask your doctor or pharmacist" and a source.
- Approval screen: numbered steps, "Why:" on each, "Nothing is saved until you say yes", buttons name the effect.
- Charts: always a table with the numbers; bars are decorative (`aria-hidden`).
- Bottom nav: Today, Medicines, Assistant, Settings — words only; current has a top bar, tint and bold.

## Do / don't
- Do write plainly: "Mark as taken", "Yes, set 3 reminders". Left-align.
- Don't use gradients, glass, glows, shadows, cards in cards, icon circles, taglines, faint grey text or emoji.
- Don't state or invent medical facts in UI copy; quote the source.
