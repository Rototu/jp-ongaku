import { expect, test } from 'bun:test';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Card } from '../shared/types';
import { ReviewCard } from '../web/src/views/review/ReviewCard';

const nothing = () => {};
const listening: Card = {
  id: 1,
  kind: 'listening',
  songId: null,
  songTitle: null,
  front: { prompt: 'What is this line saying?', audio: { youtubeId: 'x', startMs: 0, endMs: 1000 } },
  back: { answer: '夜を歩く', furigana: [{ text: '夜', ruby: 'よる' }, { text: 'を', ruby: '' }, { text: '歩', ruby: 'ある' }, { text: 'く', ruby: '' }] },
  srs: { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, dueAt: '', leech: false, suspended: false },
};
const html = (props: Partial<ComponentProps<typeof ReviewCard>>) =>
  renderToStaticMarkup(
    <ReviewCard
      card={listening} turn={0} prompt="" line={null} breakdown={null} onWord={nothing} revealed={false}
      lyricShown={false} onShowLyric={nothing} selfGraded={false} peek={null} onPeek={nothing} onPlayer={nothing}
      playClip={nothing} mnemonic={null} glosses={[]} grading={null} {...props}
    >{null}</ReviewCard>,
  );

test('a listening card offers its lyric before the answer, and shows it with readings', () => {
  expect(html({})).toContain('Show the Japanese');
  expect(html({})).not.toContain('夜');
  const shown = html({ lyricShown: true });
  expect(shown).toContain('夜');
  expect(shown).toContain('<rt>よる</rt>');
  expect(shown).not.toContain('Show the Japanese');
});

test('other cards do not offer it', () => {
  expect(html({ card: { ...listening, kind: 'vocab', front: { prompt: '', jp: '夜' } } })).not.toContain('Show the Japanese');
});
