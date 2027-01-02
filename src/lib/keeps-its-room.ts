/** A ref, new at every drawing: what stands here never gets shorter, so a page read at its end is not pulled up under the hand. */
export const keepsItsRoom = () => (el: HTMLElement | null) => {
  if (el) el.style.minHeight = `${Math.ceil(el.getBoundingClientRect().height)}px`;
};
