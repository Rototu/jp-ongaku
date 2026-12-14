/** First field of every jp-ongaku note type; holds the stable id. */
export const ANKI_ID_FIELD = 'jpOngakuId';
/** Tag on every exported note, so a later read-back only touches our notes. */
export const ANKI_TAG = 'jp-ongaku';

export interface AnkiModelSpec {
  /** e.g. 'jp-ongaku Vocab'. */
  name: string;
  /** Field names in order. fields[0] is always ANKI_ID_FIELD. */
  fields: string[];
  css: string;
  templates: { name: string; front: string; back: string }[];
}

export interface AnkiNoteSpec {
  /** Stable id, `<kind>-<songId>-<hash12>`; written to ANKI_ID_FIELD by the client. */
  id: string;
  /** Full deck path, e.g. 'jp-ongaku::YOASOBI – 夜に駆ける::Vocab'. */
  deck: string;
  /** AnkiModelSpec.name. */
  model: string;
  /** Every field of the model except ANKI_ID_FIELD, keyed by field name, HTML-ready. */
  fields: Record<string, string>;
  /** Includes ANKI_TAG and `jp-ongaku::song-<songId>`; no whitespace inside any tag. */
  tags: string[];
}

export interface AnkiPack {
  models: AnkiModelSpec[];
  notes: AnkiNoteSpec[];
}

export interface AnkiExportResult {
  added: number;
  updated: number;
  decks: string[];
}
