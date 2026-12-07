/**
 * Letters typed between Ctrl K and the palette's input taking focus. The dialog takes a moment to
 * mount and animate in; without this, a fast typist's first letters go nowhere.
 */
let typed = '';
export const typedAhead = {
  add: (key: string) => void (typed += key),
  take: () => {
    const t = typed;
    typed = '';
    return t;
  },
};
