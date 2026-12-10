// TSW-02: the output sizes the server reads must be the ones the app's contract.json declares and serves: the master (served), the
// mirror (read by the layout) and the legacy OUTPUTS table agree, 9:16 first and 16:9 last (1920 x 1080, 12 Mbps).
import { CONTRACT_MASTER } from './contract.master';
import { CONTRACT_MIRROR } from './contract.mirror';
import { OUTPUTS } from '../../contract/edit.contract';
import { RATIOS } from '../layout/ai.edit.layout.constants';
import { ratioFrames } from '../layout/ai.edit.layout';
import { RENDER_RATIOS } from '@gitroom/nestjs-libraries/dtos/ai-video-edits/ai.video.edit.render.report.dto';

const master = CONTRACT_MASTER.outputs as Record<string, { width: number; height: number; bitrate: number; safe: unknown }>;

describe('contract outputs: 16:9', () => {
  it('lists 9:16, 4:5, 1:1 and 16:9 in that order everywhere', () => {
    const order = ['9:16', '4:5', '1:1', '16:9'];
    expect(Object.keys(master)).toEqual(order);
    expect(Object.keys(CONTRACT_MIRROR.outputs)).toEqual(order);
    expect(Object.keys(OUTPUTS)).toEqual(order);
    expect([...RATIOS]).toEqual(order);
    expect(RENDER_RATIOS).toEqual(order);
  });

  it('declares the 16:9 output exactly as the app does', () => {
    const want = { width: 1920, height: 1080, bitrate: 12000000, safe: { x0: 0.04, x1: 0.96, y0: 0.06, y1: 0.94 } };
    expect(master['16:9']).toEqual(want);
    expect(OUTPUTS['16:9']).toEqual(want);
    expect(CONTRACT_MIRROR.outputs['16:9']).toEqual({ width: 1920, height: 1080, safe: want.safe });
  });

  it('keeps the master, the mirror and OUTPUTS equal for every ratio, and the contract version', () => {
    for (const r of Object.keys(master)) {
      expect(OUTPUTS[r as keyof typeof OUTPUTS]).toEqual(master[r]);
      expect(CONTRACT_MIRROR.outputs[r]).toEqual({ width: master[r].width, height: master[r].height, safe: master[r].safe });
    }
    expect(CONTRACT_MASTER.contract_version).toBe(2);
    expect(CONTRACT_MIRROR.contract_version).toBe(2);
  });

  it('leaves the frames of 9:16, 4:5 and 1:1 as they were and cuts 16:9 as a full-width top strip', () => {
    const f = ratioFrames(1080, 2400);
    expect(f['9:16'].crop_h).toBe(1920);
    expect(f['4:5'].crop_h).toBe(1350);
    expect(f['1:1'].crop_h).toBe(1080);
    expect(f['16:9']).toEqual({ crop_h: 607, out_w: 1920, out_h: 1080, safe: { x0: 0.04, x1: 0.96, y0: 0.06, y1: 0.94 } });
    expect(ratioFrames(1920, 1080)['16:9'].crop_h).toBe(1080);
  });
});
