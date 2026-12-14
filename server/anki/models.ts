import type { AnkiModelSpec } from './types';
import { ANKI_ID_FIELD } from './types';

/**
 * The three note types jp-ongaku exports to Anki.
 *
 * Every model keeps the stable id in its first field so the client can write
 * and read it without a per-model mapping. The id is never rendered: only the
 * fields below it appear in the templates.
 */

const CSS = `
.card {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif;
  font-size: 20px;
  line-height: 1.65;
  text-align: center;
  color: #222;
  background-color: #fafafa;
  max-width: 36rem;
  margin: 0 auto;
  padding: 1.25rem 1rem;
}
.jp { font-size: 2rem; line-height: 1.9; }
ruby { ruby-position: over; }
rt { font-size: 0.55em; color: #666; font-weight: 400; }
.reading, .romaji { font-size: 0.95rem; color: #666; margin-top: 0.2rem; }
.romaji { font-style: italic; }
.divider { border: 0; border-top: 1px solid #d9d9d9; max-width: 18rem; margin: 1.1rem auto; }
.section { margin: 0.8rem auto; max-width: 32rem; text-align: left; }
.label {
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #777;
  margin-bottom: 0.15rem;
}
.meaning { font-size: 1.05rem; }
.meta { font-size: 0.9rem; color: #666; }
.pattern { font-size: 1.4rem; font-weight: 600; margin-bottom: 0.55rem; }
.example { font-size: 1.65rem; }
.lyric-text { font-size: 1.4rem; margin-bottom: 0.2rem; }
.translation { color: #444; margin-top: 0.15rem; }
.notes { color: #444; }
.nightMode .card, .nightMode.card, .card.nightMode, .night_mode .card, .night_mode.card, .card.night_mode { color: #e8e8e8; background-color: #1b1b1b; }
.nightMode rt, .nightMode .reading, .nightMode .romaji, .nightMode .meta, .nightMode .label, .night_mode rt, .night_mode .reading, .night_mode .romaji, .night_mode .meta, .night_mode .label { color: #aaa; }
.nightMode .translation, .nightMode .notes, .night_mode .translation, .night_mode .notes { color: #cfcfcf; }
.nightMode .divider, .night_mode .divider { border-top-color: #444; }
@media (max-width: 480px) {
  .card { font-size: 18px; padding: 1rem 0.75rem; }
  .jp { font-size: 1.75rem; }
  .example { font-size: 1.5rem; }
}
`.trim();

export const VOCAB_MODEL: AnkiModelSpec = {
  name: 'jp-ongaku Vocab',
  fields: [
    ANKI_ID_FIELD,
    'Word',
    'Reading',
    'Romaji',
    'Meanings',
    'POS',
    'JLPT',
    'Lyric',
    'LyricRomaji',
    'LyricTranslation',
  ],
  css: CSS,
  templates: [
    {
      name: 'Card 1',
      front: `<div class="jp">{{furigana:Word}}</div>
{{#Romaji}}<div class="romaji">{{Romaji}}</div>{{/Romaji}}`,
      back: `<div class="jp">{{furigana:Word}}</div>
<div class="reading">{{Reading}}</div>
{{#Romaji}}<div class="romaji">{{Romaji}}</div>{{/Romaji}}
<hr id="answer" class="divider">
<div class="section">
  <div class="label">Meaning</div>
  <div class="meaning">{{Meanings}}</div>
</div>
{{#POS}}
<div class="section">
  <div class="label">Part of speech</div>
  <div class="meta">{{POS}}</div>
</div>
{{/POS}}
{{#JLPT}}
<div class="section">
  <div class="label">JLPT</div>
  <div class="meta">{{JLPT}}</div>
</div>
{{/JLPT}}
{{#Lyric}}
<div class="section">
  <div class="label">In this song</div>
  <div class="jp lyric-text">{{furigana:Lyric}}</div>
  {{#LyricRomaji}}<div class="romaji">{{LyricRomaji}}</div>{{/LyricRomaji}}
  {{#LyricTranslation}}<div class="translation">{{LyricTranslation}}</div>{{/LyricTranslation}}
</div>
{{/Lyric}}`,
    },
  ],
};

export const LINE_MODEL: AnkiModelSpec = {
  name: 'jp-ongaku Line',
  fields: [
    ANKI_ID_FIELD,
    'Line',
    'Romaji',
    'Translation',
    'Literal',
    'Notes',
  ],
  css: CSS,
  templates: [
    {
      name: 'Card 1',
      front: `<div class="jp">{{furigana:Line}}</div>
{{#Romaji}}<div class="romaji">{{Romaji}}</div>{{/Romaji}}`,
      back: `<div class="jp">{{furigana:Line}}</div>
{{#Romaji}}<div class="romaji">{{Romaji}}</div>{{/Romaji}}
<hr id="answer" class="divider">
<div class="section">
  <div class="label">Translation</div>
  <div class="translation">{{Translation}}</div>
</div>
{{#Literal}}
<div class="section">
  <div class="label">Literal gloss</div>
  <div class="translation">{{Literal}}</div>
</div>
{{/Literal}}
{{#Notes}}
<div class="section">
  <div class="label">Notes</div>
  <div class="notes">{{Notes}}</div>
</div>
{{/Notes}}`,
    },
  ],
};

export const GRAMMAR_MODEL: AnkiModelSpec = {
  name: 'jp-ongaku Grammar',
  fields: [
    ANKI_ID_FIELD,
    'Pattern',
    'Example',
    'ExampleRomaji',
    'Explanation',
    'Translation',
  ],
  css: CSS,
  templates: [
    {
      name: 'Card 1',
      front: `<div class="pattern">{{Pattern}}</div>
<div class="jp example">{{furigana:Example}}</div>
{{#ExampleRomaji}}<div class="romaji">{{ExampleRomaji}}</div>{{/ExampleRomaji}}`,
      back: `<div class="pattern">{{Pattern}}</div>
<div class="jp example">{{furigana:Example}}</div>
{{#ExampleRomaji}}<div class="romaji">{{ExampleRomaji}}</div>{{/ExampleRomaji}}
<hr id="answer" class="divider">
<div class="section">
  <div class="label">Explanation</div>
  <div class="translation">{{Explanation}}</div>
</div>
<div class="section">
  <div class="label">Translation</div>
  <div class="translation">{{Translation}}</div>
</div>`,
    },
  ],
};

export const ANKI_MODELS: AnkiModelSpec[] = [VOCAB_MODEL, LINE_MODEL, GRAMMAR_MODEL];
