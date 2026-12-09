import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { BookChatText } from '@/app/reader/components/notebook/BookChat';

describe('BookChatText', () => {
  test('renders inline and block-delimited math without leaking delimiters', () => {
    const html = renderToStaticMarkup(
      <BookChatText
        text={
          'For $h$ and $\\epsilon$, use this bound.\n\n$$\\operatorname{err}(h)\\leq\\epsilon$$'
        }
      />,
    );
    expect(html).toContain('class="katex"');
    expect(html.match(/class="katex"/g)).toHaveLength(3);
    expect(html).not.toContain('$h$');
    expect(html).not.toContain('$\\epsilon$');
  });

  test('normalizes legacy parenthesized LaTeX without touching page citations', () => {
    const html = renderToStaticMarkup(
      <BookChatText text={'Accuracy (\\epsilon) is defined in the book (p. 6).'} />,
    );
    expect(html).toContain('class="katex"');
    expect(html).toContain('(p. 6).');
  });
});
