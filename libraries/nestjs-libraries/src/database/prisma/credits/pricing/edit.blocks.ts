// AI video editing: the one rule that turns the length of a recording into the blocks an AI edit is
// charged for. The charge, the quote and every preview call it, so they can never disagree.
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';

// Started blocks of the recording (a block is `video.blockSeconds`), at least 1, with the silent tolerance of
// `video.toleranceRatio` per block (R5, R6): count = max(1, ceil((seconds - blockSeconds * toleranceRatio) / blockSeconds)).
// A length that is not a positive finite number is still the one block every edit costs.
export const editBlocks = (seconds: number) => {
  const { blockSeconds, toleranceRatio } = PRICING.video;
  return Number.isFinite(seconds) && seconds > 0
    ? Math.max(1, Math.ceil((seconds - blockSeconds * toleranceRatio) / blockSeconds))
    : 1;
};
