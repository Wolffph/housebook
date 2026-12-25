/** What buttons and fields do. Each module registers its own handlers; events.js calls them. */

/** Handler by data-act, gets the button */
export const ACTIONS = {};
/** Names of the actions that offer “Undo” afterwards */
export const UNDOABLE = new Set();
/** Handler by field id, called on every keystroke or choice; gets the field */
export const INPUTS = {};
/** Handler by field id or name, called once a value is final */
export const CHANGES = {};

export const registerActions = handlers => Object.assign(ACTIONS, handlers);
export function registerUndoable(handlers) {
  registerActions(handlers);
  Object.keys(handlers).forEach(name => UNDOABLE.add(name));
}
export const registerInputs = handlers => Object.assign(INPUTS, handlers);
export const registerChanges = handlers => Object.assign(CHANGES, handlers);
