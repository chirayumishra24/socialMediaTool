/**
 * Props that make a non-button element (a card or chip that holds its own
 * buttons, so it cannot itself be a <button>) reachable and operable by
 * keyboard: focusable, announced as a button, activated by Enter or Space.
 *
 * Keys pressed on a nested control are ignored, so Enter on an inner
 * "delete" button does not also open the card.
 */
export function clickableProps(onActivate) {
  return {
    role: "button",
    tabIndex: 0,
    onClick: onActivate,
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onActivate(e);
      }
    },
  };
}
