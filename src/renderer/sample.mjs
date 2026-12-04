import { createBlock, createDocument } from '../core/screenplay.mjs';

export function createSample() {
  return createDocument({
    title: 'The Quiet Hour',
    author: 'ScriptMind sample',
    blocks: [
      ['scene', 'INT. ROADSIDE DINER – NIGHT'],
      ['action', 'A coffee pot ticks on the warmer. Outside, rain softens the neon into a red smear. MIRA sits at the far end of the counter, a folded road map beside her cup.'],
      ['action', 'The jukebox goes quiet. Behind the counter, ELI turns a page of the newspaper he’s been reading all night.'],
      ['character', 'MIRA'],
      ['dialogue', 'What time does the last bus come through?'],
      ['character', 'ELI'],
      ['parenthetical', '(without looking up)'],
      ['dialogue', 'Depends what you mean by last.'],
      ['character', 'MIRA'],
      ['dialogue', 'The one that stops.'],
      ['action', 'Eli folds the paper. His keys are already on the counter.'],
      ['note', 'Hold on Mira for a beat before we leave the diner.'],
      ['transition', 'CUT TO:'],
      ['scene', 'EXT. HIGHWAY 6 – CONTINUOUS'],
      ['action', 'Headlights surface in the rain. A bus slows beside the shelter, making the shallow water glitter.'],
      ['timestamp', '02:14 A.M.'],
      ['scene', 'INT. BUS – LATER'],
      ['action', 'Mira presses a fingertip into the fog on the window. There’s no map for this part of the road.'],
    ].map(([type, text]) => createBlock(type, text)),
  });
}
