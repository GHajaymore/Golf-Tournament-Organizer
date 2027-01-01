/** The words of drawn markup, its tags taken out. React escapes every "<" in text, so each one here opens a tag. `between`: what stands where a tag was. */
export const withoutTags = (html: string, between = ""): string =>
  html
    .split("<")
    .map((part, i) => (i === 0 ? part : part.slice(part.indexOf(">") + 1)))
    .join(between);
