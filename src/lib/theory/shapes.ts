/** One entry per string, low E to high E: fret number, or null when not played. */
export type Fingering = Array<number | null>;

/** Common standard-tuning shapes, low E to high E ("x" = not played). */
const SHAPES: Record<string, Record<string, string>> = {
  Major: { C: 'x32010', A: 'x02220', G: '320003', E: '022100', D: 'xx0232', F: '133211', B: 'x24442' },
  Minor: { Am: 'x02210', Em: '022000', Dm: 'xx0231', Bm: 'x24432', 'F#m': '244222', Cm: 'x35543' },
  '7ths': { A7: 'x02020', B7: 'x21202', C7: 'x32310', D7: 'xx0212', E7: '020100', G7: '320001', Am7: 'x02010', Em7: '022030', Cmaj7: 'x32000', Fmaj7: 'xx3210' },
  'Color & power': { Asus2: 'x02200', Dsus4: 'xx0233', Cadd9: 'x32030', 'D/F#': '200232', E5: '022xxx', A5: 'x022xx' },
};

export const CHORD_SHAPES = Object.entries(SHAPES).map(([group, shapes]) => ({
  group,
  shapes: Object.entries(shapes).map(([symbol, shape]) => ({
    symbol,
    fingering: [...shape].map((c): number | null => (c === 'x' ? null : Number(c))),
  })),
}));
