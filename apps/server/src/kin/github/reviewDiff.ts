// Only redundant headers of regular text patches: keep modes (a symlink's too), renames and
// binary identities.
export const reviewText = (text: string) =>
  text.replace(
    /^(diff --git [^\n]+\n(?:new file mode \d+\n|deleted file mode \d+\n)?)index [a-f0-9]+\.\.[a-f0-9]+(?: 100(?:644|755))?\n--- [^\n]+\n\+\+\+ [^\n]+\n(?=@@ )/gm,
    "$1",
  );
