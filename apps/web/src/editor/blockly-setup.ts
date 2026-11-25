import * as Blockly from 'blockly/core';
import * as En from 'blockly/msg/en';
import { BLOCK_DEFINITIONS, BLOCK_STYLES, CATEGORY_STYLES } from '@fabric/core';
import { dialogs } from '../components/dialogs';

let ready = false;

/** One-time Blockly setup: language, Fabric's blocks, and our own dialogs instead of browser popups. */
export function setupBlockly(): void {
  if (ready) return;
  ready = true;
  Blockly.setLocale(En as unknown as Record<string, string>);
  Blockly.defineBlocksWithJsonArray(BLOCK_DEFINITIONS);
  Blockly.dialog.setAlert(
    (message, callback) => void dialogs.alert(message).then(() => callback?.()),
  );
  Blockly.dialog.setConfirm((message, callback) => void dialogs.confirm(message).then(callback));
  Blockly.dialog.setPrompt(
    (message, defaultValue, callback) => void dialogs.prompt(message, defaultValue).then(callback),
  );
}

export const fabricTheme = Blockly.Theme.defineTheme('fabric', {
  name: 'fabric',
  base: Blockly.Themes.Classic,
  blockStyles: BLOCK_STYLES,
  categoryStyles: CATEGORY_STYLES,
  componentStyles: {
    workspaceBackgroundColour: '#f9f9fc',
    toolboxBackgroundColour: '#ffffff',
    toolboxForegroundColour: '#575e75',
    flyoutBackgroundColour: '#f2f2f7',
    flyoutForegroundColour: '#575e75',
    flyoutOpacity: 1,
    scrollbarColour: '#cecdce',
    insertionMarkerColour: '#000000',
    insertionMarkerOpacity: 0.2,
    cursorColour: '#5b3cc4',
  },
  fontStyle: {
    family: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    weight: '500',
    size: 12,
  },
  startHats: true,
});

export { Blockly };
