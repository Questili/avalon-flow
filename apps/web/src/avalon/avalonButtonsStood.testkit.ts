// A card's buttons take no press until they have stood half a second (`avalonCardPress.ts`), and a
// test presses them as they come. The page's own clock runs behind a press's, so they already have.
const clock = performance.now.bind(performance);
performance.now = () => clock() - 1000;
