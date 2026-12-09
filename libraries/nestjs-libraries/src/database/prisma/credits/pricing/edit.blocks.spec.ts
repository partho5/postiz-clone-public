// AI video editing: an AI edit is charged per started 3 minutes of the recording, with a silent 15 % tolerance per
// block (R5, R6), at least one block. Needs no database.
import { editBlocks } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/edit.blocks';
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';

describe('credits.ai-charging: editBlocks', () => {
  it.each([
    [0.5, 1],
    [1, 1],
    [180, 1],
    [207, 1],
    [208, 2],
    [360, 2],
    [387, 2],
    [388, 3],
    [567, 3],
    [568, 4],
    [600, 4],
  ])('turns %p seconds into %p blocks', (seconds, blocks) => {
    expect(editBlocks(seconds)).toBe(blocks);
  });

  it('takes the block and the tolerance from the pricing file', () => {
    const { blockSeconds, toleranceRatio } = PRICING.video;
    for (let block = 1; block <= 20; block++) {
      const edge = block * blockSeconds + blockSeconds * toleranceRatio;
      expect(editBlocks(edge)).toBe(block);
      expect(editBlocks(edge + 1)).toBe(block + 1);
    }
  });

  it('is never less than one block', () => {
    expect(editBlocks(0)).toBe(1);
    expect(editBlocks(-30)).toBe(1);
    expect(editBlocks(NaN)).toBe(1);
    expect(editBlocks(-Infinity)).toBe(1);
  });
});
