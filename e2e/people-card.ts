/**
 * WHERE A ROW OF PEOPLE IS DRAWN AS A CARD: the windows `src/components/people-table.css` names, up to 700px, and 821px to 999px,
 * where the console's side menu stands beside the list. One copy, for the specs that measure a row at a width.
 */
export const cardAt = (width: number): boolean => width <= 700 || (width >= 821 && width <= 999);
