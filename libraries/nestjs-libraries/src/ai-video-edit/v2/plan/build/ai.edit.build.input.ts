// AI edit flow v2 (TS2-13, guide Steps 16-24): what a build reads, assembled from the stored plan inputs and the variation answer. The picture rounds
// (which pictures does this plan keep, so which assets does the phone measure) and the plan itself (TS2-14) both start from it.
import { LayoutEventLog, cutPointsOf, punchTimes } from '../../layout/ai.edit.layout';
import { VariationAnswer } from '../../variation/ai.edit.variation';
import { planInputsOf } from '../ai.edit.plan.inputs';
import { BuildInput, buildOptionsOf } from './ai.edit.build';
import { Decision, Shrink } from './ai.edit.build.types';
import { CandidatesLog } from '../../trace/ai.edit.candidates';

// `log` (diagnosis trace, TSD-04): the `build_options` row of buildOptionsOf; it changes nothing.
export const buildInputOf = (
  inputs: NonNullable<ReturnType<typeof planInputsOf>>,
  variation: VariationAnswer,
  switches: { [name: string]: boolean | string[] | undefined } | undefined,
  ecOn: string[],
  shrink: Shrink = {},
  log?: CandidatesLog
): BuildInput => ({
  decisions: { palette: variation.palette, color_names: variation.color_names, items: variation.items as unknown as Decision[] },
  eventlog: inputs.eventlog as unknown as LayoutEventLog,
  words: inputs.sub.words,
  cutPoints: cutPointsOf(inputs.cuts, inputs.tm),
  jumpCutPoints: punchTimes(inputs.cuts, inputs.tm),
  options: buildOptionsOf(switches, ecOn, shrink, log),
});
