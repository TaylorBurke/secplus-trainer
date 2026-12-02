# Themes

The app's colours live in one theme file, imported at the top of `src/index.css`:

```css
@import './themes/teal.css';
```

To change the whole look, point that import at another file in `src/themes/` and rebuild. Components only use token utilities (`bg-surface`, `text-text-muted`, `text-accent`, ...), so nothing else needs to change.

| File         | Look                           | Status         |
| ------------ | ------------------------------ | -------------- |
| `teal.css`   | Teal accent on blue-black      | Active         |
| `amber.css`  | Amber accent on warm graphite  | Kept for later |
| `indigo.css` | Periwinkle accent on deep navy | Kept for later |

## Adding a theme

Copy an existing file and change the values. Every theme must define the same 11 `--color-*` tokens, and its text, muted text and accent must reach 4.5:1 contrast (WCAG AA) on the background and both surfaces. `scripts/themes.test.ts` checks both.

Type sizes, spacing and radii are not part of a theme; they stay in `src/index.css`.
