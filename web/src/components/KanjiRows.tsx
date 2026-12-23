import { useEffect, useRef, useState } from 'react';
import { api, type ApiError, type KanjiInfo } from '../lib/api';
import { RubyText } from './RubyText';

const NONE: KanjiInfo[] = [];

/**
 * Every kanji in a word, from KANJIDIC2, with its memory hooks.
 *
 * `/lookup` already answers for each character of the term, so 目覚めたら costs
 * one request and comes back with both 目 and 覚 — a word is not explained by
 * its first character alone. Cached per word, so asking again is free.
 *
 * The hooks are written by the model the first time a character is met and
 * cached against the character itself, so the second word containing it is
 * free too. They arrive after the readings do, which is why they are merged in
 * separately rather than waited for: readings should never be held back behind
 * a model request.
 */
export function useKanji(term: string | null): { rows: KanjiInfo[]; writing: Set<string> } {
  const [kanji, setKanji] = useState<Record<string, KanjiInfo[]>>({});
  /** Characters whose hooks are being written right now, for the waiting note. */
  const [writing, setWriting] = useState<Set<string>>(new Set());
  /** Set once the server says no model is configured, so we stop asking. */
  const noMnemonics = useRef(false);

  useEffect(() => {
    if (!term || term in kanji || !/[一-龯]/.test(term)) return;
    let cancelled = false;
    void api
      .lookup(term)
      .then(async (res) => {
        if (!cancelled) setKanji((prev) => ({ ...prev, [term]: res.kanji }));

        const missing = res.kanji.filter((info) => !info.mnemonic).map((info) => info.char);
        if (missing.length === 0 || noMnemonics.current) return;
        // Marked per character rather than per word, so the row itself can say
        // that its hook is on the way — and so it still says so if the word was
        // closed and reopened before the answer lands.
        setWriting((prev) => new Set([...prev, ...missing]));
        try {
          const { mnemonics } = await api.kanjiMnemonics(missing);
          // Merged whichever word is showing by now: the hooks belong to the
          // characters, and the request has been paid for.
          setKanji((prev) => ({
            ...prev,
            [term]: (prev[term] ?? res.kanji).map((info) =>
              mnemonics[info.char] ? { ...info, mnemonic: mnemonics[info.char] } : info,
            ),
          }));
        } catch (err) {
          // 409 is "no AI provider configured". Nothing will change mid-session,
          // so stop asking rather than failing once per word.
          if ((err as ApiError).status === 409) noMnemonics.current = true;
        } finally {
          setWriting((prev) => {
            const next = new Set(prev);
            for (const char of missing) next.delete(char);
            return next;
          });
        }
      })
      .catch(() => {
        if (!cancelled) setKanji((prev) => ({ ...prev, [term]: [] }));
      });
    return () => {
      cancelled = true;
    };
  }, [term, kanji]);

  return { rows: (term && kanji[term]) || NONE, writing };
}

/** One row per character: its meanings, readings and the hook for its meaning. */
export function KanjiRows({
  rows,
  writing,
  allWriting = false,
}: {
  rows: KanjiInfo[];
  writing: Set<string>;
  /** A pass over the whole song is running, so any missing hook is on its way. */
  allWriting?: boolean;
}) {
  return (
    <>
      {rows.map((info) => (
        <div className="kanji-row" key={info.char}>
          <span className="glyph">{info.char}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="cap">{info.meanings.slice(0, 3).join(' · ')}</div>
            {/* The readings are the content; "on" and "kun" only say
                which is which, so they are labels and read like it. */}
            <div className="yomi">
              {info.on.length > 0 && (
                <span>
                  <span className="lbl">on</span>
                  {info.on.slice(0, 3).join('、')}
                </span>
              )}
              {info.kun.length > 0 && (
                <span>
                  <span className="lbl">kun</span>
                  {info.kun.slice(0, 3).join('、')}
                </span>
              )}
              {info.strokes ? <span className="lbl">{info.strokes} strokes</span> : null}
            </div>
            {/* Only the meaning hook is shown. The sound hook is written around a
                single reading, so beside a character with several it reads as a
                rule when it is an example — and it costs more room than the
                readings themselves. */}
            {info.mnemonic && (
              <div className="mnemo">
                <div>
                  <span className="lbl">means</span>
                  <RubyText text={info.mnemonic.meaning} />
                </div>
              </div>
            )}
            {!info.mnemonic && (writing.has(info.char) || allWriting) && (
              <div className="mnemo waiting">
                <span className="blip" />
                writing a hook for this one…
              </div>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
