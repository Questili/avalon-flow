export const digitsOf = (text: string) => text.replace(/\D+/g, "");

/**
 * The digits a phone number is known by, when that is what was typed. People and phones write one
 * number with or without its country, its spaces and its leading zero.
 */
export const phoneTyped = (text: string) => {
  const digits = digitsOf(text);
  return digits.length >= 7 && /^[\d\s()+./-]+$/.test(text) ? digits.slice(-9) : undefined;
};

/** SQL for whether a phone kept in `column` holds the digits bound as `digits`. */
export const ringsIn = (column: string, digits: string) =>
  `instr(${["' '", "'-'", "'.'", "'/'", "'('", "')'"].reduce(
    (text, mark) => `replace(${text}, ${mark}, '')`,
    column,
  )}, ${digits}) > 0`;
