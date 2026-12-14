# jp-ongaku mobile design brief (round 1)

## Product
jp-ongaku is a single-user app for learning Japanese through songs. You import a song with synced lyrics (LRC) and a YouTube video. The app tokenizes the lyrics and builds SRS cards from them: vocab, cloze, listening, grammar and typed recall. It also has a "Stage" karaoke mode with shadowing and a mic meter.

Stack: Vite + React 18 SPA (web/src), Bun + Hono API (server/), SQLite. Routing is hash-based (App.tsx). All styling lives in one file, web/src/styles.css (4.2k lines, CSS custom-property tokens at the top).

## Constraints from the owner
- **Device:** a Pixel 7 Pro, portrait, about 412×915 CSS px, Chrome Android with gesture navigation.
- **Access:** the app runs on the owner's MacBook and the phone opens it over Tailscale as a plain website (`bun start` on :5272). No PWA, no install, no deploy, no offline. Assume full connectivity.
- **Priority:** Review first, then the song screens (SongView and Stage). Settings is an admin panel: it must be reachable on the phone, nothing more. Today, Library and Progress just need to work well.
- **Freedom:** a full phone redesign is welcome. Reorganize and reflow anything, even a separate mobile path. But functionality stays essentially the same. "Be smart, be measured."
- **Brand:** keep the existing identity. Dark forest chrome, paper canvas, one loud lime, cards outlined in ink with a hard offset shadow. Fonts: Bricolage Grotesque (display), Plus Jakarta Sans (body), JetBrains Mono (utility), Zen Maru Gothic (Japanese).

## Current UI (desktop-first; nothing is designed below 900px)
- **Shell:** a sticky 236px sidebar, with a slot that views portal into (e.g. SongView's section spine). A ⌘K command palette; many SongView actions exist only there (romaji toggle, AI explain, re-time, offset, title reading, AI notes). At ≤900px the sidebar turns into a wrapping top row, and the rail cards and the ⌘K button are hidden.
- **Review (web/src/views/Review.tsx, review/*):**
  - **Header:** a sticky forest header with n/N, song tag, kind, progress bar and Quit.
  - **Card types:**
    - Listening: a YouTube clip at maxWidth 420, plus a Replay button.
    - Cloze: a 4-choice grid. Tapping a choice answers immediately; there is no reveal button.
    - Meaning: a grid of choices.
    - Typed answer: a form.
    - Show answer → 4 grade buttons (Again, Hard, Good, Easy).
  - **After a miss:** the grade row locks to "Again". Reason chips (why you missed) appear after the 2nd lapse.
  - **Other controls:** ghost buttons for Hear it, memory hook (AI mnemonic) and Retire. A mastery column.
  - **Keys:** space/enter, 1-4, H/R. There is NO undo of a grade.
- **SongView (SongView.tsx, song/*):**
  - **Sticky stage-bar:** the 210px video, meta, a click-only scrub, controls (Play, Stage, Study). During tap-sync it holds the Tap/Save/Cancel controls.
  - **Above the body:** an analysis bar, a notice, and inline editors (change video, timings, offset).
  - **Body:** a 2-col grid of the lyrics pane (verse heads with "Mark section done", lines of word chunks) and the WordGarden (the song's vocabulary).
  - **Word details:** clicking a chunk opens an inline detail card under the line (ChunkDetail or WordPanel, with "Add to deck").
- **Stage (Stage.tsx, stage/*):**
  - **Layout:** a fixed fullscreen overlay. Previous/now/next lines (the now line has ruby, romaji and English). A bottom "band" with literal and grammar columns. A ShadowMeter that uses the mic.
  - **Transport:** prev line, play, next line, loop, English toggle, leave.
  - **Words:** hovering a word pauses playback and opens a popover; clicking pins it. The popover is min(860px, 94vw) and contains a 380px kanji column.
- **YouTubePlayer:** IFrame API with playsinline=1. It calls playVideo() programmatically from app buttons.

## First mockups (by the orchestrator)
Rendered PNG: /Users/emanuelfarauanu/.claude/projects/-Users-emanuelfarauanu-CODE-jp-ongaku/aa915844-92dd-4e17-bb5a-feb82e5d618b/tool-results/mcp-t3-code-blob-1797264712583-e0cb4l.png
HTML source: /private/tmp/claude-501/-Users-emanuelfarauanu-CODE-jp-ongaku/aa915844-92dd-4e17-bb5a-feb82e5d618b/scratchpad/mobile-mock.html

Six screens:
1. **Today:** a bottom tab bar (Today, Songs, a fat centre Review button with the due count, Progress, More). Settings is under More.
2. **Review question:** a compact header, the card fills the screen, a full-width "Show answer" in the bottom dock.
3. **Review revealed:** a 2×2 grade grid in the dock.
4. **Song lyrics:** a sticky mini-player (96px thumb, title, play, draggable scrub), Lyrics/Words/Study tabs, section chips, lyrics with the current line highlighted, and a ⋯ button that opens the ⌘K commands.
5. **Song word tapped:** a bottom sheet with the word, reading, POS, gloss, kanji, mastery, Play line, and Add to deck.
6. **Stage:** stacked lines, a folded literal/grammar band, a big transport bar. Tapping a word opens the same sheet.

## The orchestrator's own critique so far (attack these too, don't just agree)
- **Double tap:** "Show answer" and the grade buttons share the same thumb spot. A quick double tap reveals and then grades. With no undo, that silently corrupts the schedule. Fix options: an input lock of about 350ms after reveal; Again moved away from the reveal spot; an undo-last-grade toast; or several of these.
- **Keyboard:** the soft keyboard covers about 40% of the screen on typed cards. Candidates: `interactive-widget=resizes-content` in the viewport meta, and a dock that stays above the keyboard.
- **YouTube on Android:**
  - Programmatic playVideo() from a parent-page button may fail until the user has tapped the iframe itself once. That would affect listening cards, Stage and the mini-player. This is the riskiest unknown and needs an on-device spike.
  - YouTube asks that embedded players be at least 200×200, so a 96px mini-player thumbnail may misbehave.
- **Mic:** getUserMedia needs a secure context, so the plain http:// Tailscale URL breaks the mic meter. `tailscale serve` gives HTTPS.
- **⌘K:** a ⋯ FAB on top of content is weak. A per-view ⋯ in the header that lists that view's registered commands (the same data that feeds ⌘K) may be better.
- **Chrome stack:** on SongView the mini-player, tabs, chips and bottom nav take about 250px of 915. Options: merge the section chips into the scrub track as tappable section markers; hide the nav on scroll.
- **Safe areas:** use 100dvh and env(safe-area-inset-bottom) for the docks and the nav.
