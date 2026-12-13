const gsmBasic = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");
const gsmExtended = new Set("\f^{}\\[~]|€");

export function measureSms(message: string) {
  let septets = 0;
  let unicode = false;
  for (const character of message) {
    if (gsmBasic.has(character)) septets++;
    else if (gsmExtended.has(character)) septets += 2;
    else unicode = true;
  }
  const units = unicode ? message.length : septets;
  const singleLimit = unicode ? 70 : 160;
  const partLimit = unicode ? 67 : 153;
  // An escape or surrogate pair cannot be split across concatenated segments.
  let segments = units ? 1 : 0;
  if (units > singleLimit) {
    let part = 0;
    for (const character of message) {
      const width = unicode ? character.length : gsmExtended.has(character) ? 2 : 1;
      if (part + width > partLimit) {
        segments++;
        part = 0;
      }
      part += width;
    }
  }
  return { encoding: unicode ? 'unicode' as const : 'text' as const, units, singleLimit, segments };
}
